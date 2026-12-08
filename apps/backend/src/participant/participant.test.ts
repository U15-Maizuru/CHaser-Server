import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PARTICIPANT_PROTOCOL_VERSION, PARTICIPANT_WS_PATH,
  type AppToServer, type FrontendMessage, type ServerStatusPayload, type ServerToApp, type WsMessage,
} from '@u15/ws-types';
import { WsServer } from '../network/WsServer.js';
import { RoomManager } from '../RoomManager.js';
import { ParticipantHub } from './ParticipantHub.js';
import { formatParticipantCode as formatCode, normalizeParticipantCode as normalizeCode } from '@u15/ws-types';
import { ParticipantCodeStore } from './codeStore.js';

const WS_PORT = 19981;
const ROOM_PORTS: [number, number] = [29801, 29802];
const HASH = 'a'.repeat(64);

/** 届いたメッセージを順にためて、条件に合うものを待てる WebSocket */
interface Peer<T> {
  ws:   WebSocket;
  send: (msg: unknown) => void;
  wait: (pred: (m: T) => boolean, timeout?: number) => Promise<T>;
  closed: Promise<void>;
}

function connect<T extends { type: string }>(url: string): Promise<Peer<T>> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const buf: T[] = [];
    const waiters: { pred: (m: T) => boolean; resolve: (m: T) => void }[] = [];
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as T;
      const i = waiters.findIndex(w => w.pred(msg));
      if (i >= 0) waiters.splice(i, 1)[0]!.resolve(msg);
      else buf.push(msg);
    });
    const closed = new Promise<void>(r => ws.once('close', () => r()));
    const wait = (pred: (m: T) => boolean, timeout = 5000): Promise<T> => {
      const i = buf.findIndex(pred);
      if (i >= 0) return Promise.resolve(buf.splice(i, 1)[0]!);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('timeout')), timeout);
        waiters.push({ pred, resolve: (m) => { clearTimeout(timer); res(m); } });
      });
    };
    ws.once('open', () => resolve({ ws, send: (m) => ws.send(JSON.stringify(m)), wait, closed }));
    ws.once('error', reject);
  });
}

const appUrl = `ws://localhost:${WS_PORT}${PARTICIPANT_WS_PATH}`;

describe('参加コード', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-codes-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('発行したコードは保存され、表記の揺れ (小文字・ハイフン・空白) があっても見つかる', () => {
    const file = path.join(dir, 'codes.json');
    const [e] = new ParticipantCodeStore(file).issue(['たろう', '  ']);
    expect(e!.code).toMatch(/^[A-Z2-9]{8}$/);
    const again = new ParticipantCodeStore(file);
    expect(again.list()).toHaveLength(1);
    expect(new ParticipantHub(again).find(` ${formatCode(e!.code).toLowerCase()} `)?.name).toBe('たろう');
    expect(normalizeCode('ab-cd ef')).toBe('ABCDEF');
  });

  it('大会の参加者ぶんの行 (大会データへ移す前の形の名残) は読み込まない', () => {
    const file = path.join(dir, 'codes.json');
    fs.writeFileSync(file, JSON.stringify({ entries: [
      { code: 'AAAA2222', name: '練習', createdAt: '2026-01-01' },
      { code: 'BBBB3333', name: '大会', tournamentId: 't1', participantId: 'p1', createdAt: '2026-01-01' },
    ] }));
    expect(new ParticipantCodeStore(file).list().map(e => e.name)).toEqual(['練習']);
  });
});

describe('参加アプリの入口と、スロット app', () => {
  let dir: string;
  let server: WsServer;
  let rm: RoomManager;
  let hub: ParticipantHub;
  let code: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-participant-'));
    const store = new ParticipantCodeStore(path.join(dir, 'codes.json'));
    code = store.issue(['たろう'])[0]!.code;
    server = new WsServer(WS_PORT);
    rm = new RoomManager();
    hub = new ParticipantHub(store, { helloTimeoutMs: 500 });
    rm.appHub = hub;
    server.setParticipantHub(hub);
    server.setRoomManager(rm);
    rm.createRoom('local', ROOM_PORTS);
  });

  afterEach(async () => {
    rm.shutdown();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const hello = (p: Peer<ServerToApp>, c = code, protocol = PARTICIPANT_PROTOCOL_VERSION) =>
    p.send({ type: 'hello', protocol, code: c, app: 'test' } satisfies AppToServer);

  it('正しい参加コードなら welcome で名前が返る。違うコード・古い版・二重接続は理由つきで断る', async () => {
    const a = await connect<ServerToApp>(appUrl);
    hello(a, formatCode(code).toLowerCase());
    expect(await a.wait(m => m.type === 'welcome')).toMatchObject({ name: 'たろう' });

    const busy = await connect<ServerToApp>(appUrl);
    hello(busy);
    expect(await busy.wait(m => m.type === 'rejected')).toMatchObject({ reason: 'busy' });

    const wrong = await connect<ServerToApp>(appUrl);
    hello(wrong, 'ZZZZZZZZ');
    expect(await wrong.wait(m => m.type === 'rejected')).toMatchObject({ reason: 'code' });

    const old = await connect<ServerToApp>(appUrl);
    hello(old, code, PARTICIPANT_PROTOCOL_VERSION + 1);
    expect(await old.wait(m => m.type === 'rejected')).toMatchObject({ reason: 'version' });
    a.ws.close();
  });

  it('運営のメッセージは参加アプリの入口では通らない。名乗らなければ切られる', async () => {
    const a = await connect<ServerToApp>(appUrl);
    a.send({ type: 'set_client', payload: { slot: 0, clientType: 'cpu' } });
    expect(await a.wait(m => m.type === 'rejected')).toMatchObject({ reason: 'invalid' });

    const silent = await connect<ServerToApp>(appUrl);
    await silent.closed;
  });

  it('呼び出し → ready → 運営が開始 → 1手ずつ中継 → 結果、まで通る', async () => {
    const op = await connect<WsMessage & { type: string }>(`ws://localhost:${WS_PORT}`);
    const opSend = (m: FrontendMessage) => op.send(m);
    opSend({ type: 'join_room', payload: { roomId: 'local' } });
    opSend({ type: 'set_turn_delay', payload: { ms: 0 } });
    opSend({ type: 'set_double_mode', payload: { enabled: false } });
    opSend({ type: 'set_client', payload: { slot: 1, clientType: 'cpu' } });
    opSend({ type: 'set_client', payload: { slot: 0, clientType: 'app', appConfig: { code } } });

    // 参加アプリは、呼び出しより後に繋いでも呼び出される
    const app = await connect<ServerToApp>(appUrl);
    hello(app);
    const call = await app.wait(m => m.type === 'call');
    expect(call).toMatchObject({ game: 0, side: 'first', vsBot: true });
    const callId = (call as { callId: string }).callId;

    app.send({ type: 'ready', callId, program: { name: 'つよいやつ', hash: HASH } } satisfies AppToServer);
    const isReady = (m: { type: string; payload?: unknown }) =>
      m.type === 'server_status' && (m.payload as ServerStatusPayload).clients[0].state === 'ready';
    const status = (await op.wait(isReady)).payload as ServerStatusPayload;
    expect(status.clients[0]).toMatchObject({ type: 'app', name: 'たろう', program: 'つよいやつ', appCode: code });

    opSend({ type: 'request_start' });
    expect(await app.wait(m => m.type === 'locked')).toMatchObject({ callId, program: { name: 'つよいやつ' } });

    // その場で周りを調べるだけのプログラム (動かないので負けないことが多いが、勝敗は問わない)
    for (;;) {
      const m = await app.wait(x => x.type === 'turn' || x.type === 'result' || x.type === 'response', 15000);
      if (m.type === 'result') {
        expect(m.callId).toBe(callId);
        expect(['win', 'lose', 'draw']).toContain(m.outcome);
        break;
      }
      if (m.type === 'turn') {
        app.send({ type: 'command', callId, command: 'gr' });
        const around = await app.wait(x => x.type === 'response');
        if (around.type === 'response' && around.values[0] === 0) continue; // 決着の知らせ
        app.send({ type: 'command', callId, command: 'su' });
      }
    }
    app.ws.close();
  }, 30_000);

  /** その場で調べ続けるだけで、1ゲームを最後まで進める */
  async function playOut(app: Peer<ServerToApp>, callId: string): Promise<void> {
    for (;;) {
      const m = await app.wait(x => 'callId' in x && x.callId === callId && ['turn', 'result'].includes(x.type), 15000);
      if (m.type === 'result') return;
      app.send({ type: 'command', callId, command: 'gr' });
      const around = await app.wait(x => x.type === 'response');
      if (around.type === 'response' && around.values[0] === 0) continue;
      app.send({ type: 'command', callId, command: 'su' });
      await app.wait(x => x.type === 'response');
    }
  }

  it('ゲームの前に切れたら繋ぎ直しを待ち、2ゲーム制の第2ゲームは後攻として呼び出し直す', async () => {
    const op = await connect<WsMessage & { type: string }>(`ws://localhost:${WS_PORT}`);
    const opSend = (m: FrontendMessage) => op.send(m);
    const slot0 = (pred: (c: ServerStatusPayload['clients'][0]) => boolean) =>
      (m: { type: string; payload?: unknown }) => m.type === 'server_status' && pred((m.payload as ServerStatusPayload).clients[0]);
    opSend({ type: 'join_room', payload: { roomId: 'local' } });
    opSend({ type: 'set_turn_delay', payload: { ms: 0 } });
    opSend({ type: 'set_double_mode', payload: { enabled: true } });
    opSend({ type: 'set_client', payload: { slot: 1, clientType: 'cpu' } });
    opSend({ type: 'set_client', payload: { slot: 0, clientType: 'app', appConfig: { code } } });

    const first = await connect<ServerToApp>(appUrl);
    hello(first);
    const call1 = await first.wait(m => m.type === 'call') as Extract<ServerToApp, { type: 'call' }>;
    first.send({ type: 'ready', callId: call1.callId, program: { name: 'A', hash: HASH } });
    await op.wait(slot0(c => c.state === 'ready'));
    first.ws.close();
    await op.wait(slot0(c => c.state === 'waiting'));

    const app = await connect<ServerToApp>(appUrl);
    hello(app);
    const call = await app.wait(m => m.type === 'call') as Extract<ServerToApp, { type: 'call' }>;
    expect(call).toMatchObject({ callId: call1.callId, game: 0, side: 'first' });
    app.send({ type: 'ready', callId: call.callId, program: { name: 'B', hash: HASH } });
    await op.wait(slot0(c => c.state === 'ready' && c.program === 'B'));
    opSend({ type: 'request_start' });
    await playOut(app, call.callId);

    // 第2ゲーム: 先後を入れ替えて呼び出し直す (参加アプリは後攻の欄のプログラムを選ぶ)
    await op.wait(m => m.type === 'server_status' && (m.payload as ServerStatusPayload).phase === 'finished');
    opSend({ type: 'request_next_round' });
    const call2 = await app.wait(m => m.type === 'call') as Extract<ServerToApp, { type: 'call' }>;
    expect(call2).toMatchObject({ game: 1, side: 'second', vsBot: true });
    expect(call2.callId).not.toBe(call.callId);
    app.ws.close();
  }, 40_000);
});
