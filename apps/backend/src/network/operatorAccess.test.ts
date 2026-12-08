import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FrontendMessage } from '@u15/ws-types';
import { WsServer } from './WsServer.js';
import { RoomManager } from '../RoomManager.js';
import { allowsHttp, isOperatorOrigin, isOwnAddress, judgeMessage } from './operatorAccess.js';

describe('運営 PC の判定', () => {
  it('ループバックと、この PC 自身のアドレスだけを運営 PC とみなす', () => {
    expect(isOwnAddress('127.0.0.1')).toBe(true);
    expect(isOwnAddress('::1')).toBe(true);
    expect(isOwnAddress('::ffff:127.0.0.1')).toBe(true);
    const own = Object.values(os.networkInterfaces()).flat().find(a => a && !a.internal && a.family === 'IPv4');
    if (own) expect(isOwnAddress(own.address)).toBe(true);
    expect(isOwnAddress('192.0.2.10')).toBe(false);   // 文書用のアドレス (どの PC にも付かない)
    expect(isOwnAddress(undefined)).toBe(false);
  });

  it('運営の画面の Origin (Electron・dev の Vite) は通し、他のサイトからの Origin は通さない', () => {
    expect(isOperatorOrigin(undefined)).toBe(true);
    expect(isOperatorOrigin('file://')).toBe(true);
    expect(isOperatorOrigin('null')).toBe(true);
    expect(isOperatorOrigin('http://127.0.0.1:5173')).toBe(true);
    expect(isOperatorOrigin('http://localhost:8765')).toBe(true);
    expect(isOperatorOrigin('http://[::1]:5173')).toBe(true);
    expect(isOperatorOrigin('https://example.com')).toBe(false);
    expect(isOperatorOrigin('http://192.0.2.10:8765')).toBe(false);
    expect(isOperatorOrigin('not a url')).toBe(false);
  });
});

describe('運営 PC 以外から届いたメッセージ', () => {
  const setCpu: FrontendMessage = { type: 'set_client', payload: { slot: 0, clientType: 'cpu' } };

  it('ローカルモードでは、観戦 (部屋に入る・一覧) だけを通す', () => {
    expect(judgeMessage('local', false, { type: 'join_room', payload: { roomId: 'local' } })).toBe('allow');
    expect(judgeMessage('local', false, { type: 'list_rooms' })).toBe('allow');
    expect(judgeMessage('local', false, setCpu)).toBe('deny');
    expect(judgeMessage('local', false, { type: 'request_start' })).toBe('deny');
  });

  it('web モードでは部屋の操作を通す', () => {
    expect(judgeMessage('web', false, setCpu)).toBe('allow');
    expect(judgeMessage('web', false, { type: 'create_room' })).toBe('allow');
  });

  it('運営 PC からはすべて通す', () => {
    expect(judgeMessage('local', true, setCpu)).toBe('allow');
    expect(judgeMessage('local', true, { type: 'request_start' })).toBe('allow');
  });
});

describe('運営 PC 以外からの HTTP', () => {
  it('読むだけなら通す', () => {
    expect(allowsHttp('local', false, 'GET', '/api/programs')).toBe(true);
    expect(allowsHttp('local', false, 'OPTIONS', '/api/programs')).toBe(true);
  });

  it('ローカルモードでは、書き換え (アップロード・削除など) をすべて断る', () => {
    expect(allowsHttp('local', false, 'POST', '/api/programs')).toBe(false);
    expect(allowsHttp('local', false, 'POST', '/api/maps')).toBe(false);
    expect(allowsHttp('local', false, 'DELETE', '/api/replays')).toBe(false);
    expect(allowsHttp('local', true,  'POST', '/api/programs')).toBe(true);
  });

  it('web モードでは、マップ以外の書き換え (サーバーでコードが動くもの・サーバー全体の持ち物) を断る', () => {
    expect(allowsHttp('web', false, 'POST', '/api/maps')).toBe(true);
    expect(allowsHttp('web', false, 'POST', '/api/maps/save-inline')).toBe(true);
    expect(allowsHttp('web', false, 'POST', '/api/programs')).toBe(false);
    expect(allowsHttp('web', false, 'POST', '/api/upload/library')).toBe(false);
    expect(allowsHttp('web', false, 'POST', '/api/upload/music')).toBe(false);
  });
});

// ── WsServer を通した確認 ─────────────────────────────────────────────────────
//
// テストの接続はすべて localhost から来るので、ヘッダーで「LAN の別の PC から」を装う。

const WS_PORT = 19971;
const ROOM_PORTS: [number, number] = [29811, 29812];
const AS_REMOTE = { 'x-test-remote': '1' };
const isOperatorForTest = (req: IncomingMessage) => req.headers['x-test-remote'] !== '1';

interface Peer {
  ws:      WebSocket;
  send:    (msg: unknown) => void;
  /** これまでに届いたメッセージ */
  inbox:   { type: string; payload?: unknown }[];
  waitFor: (type: string, timeout?: number) => Promise<{ type: string; payload?: unknown }>;
}

function connect(headers: Record<string, string> = {}): Promise<Peer> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${WS_PORT}`, { headers });
    const inbox: Peer['inbox'] = [];
    const waiters: { type: string; resolve: (m: Peer['inbox'][number]) => void }[] = [];
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as Peer['inbox'][number];
      inbox.push(msg);
      const i = waiters.findIndex(w => w.type === msg.type);
      if (i >= 0) waiters.splice(i, 1)[0]!.resolve(msg);
    });
    const waitFor = (type: string, timeout = 3000) => new Promise<Peer['inbox'][number]>((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`timeout: ${type}`)), timeout);
      waiters.push({ type, resolve: (m) => { clearTimeout(timer); res(m); } });
    });
    ws.once('open', () => resolve({ ws, send: (m) => ws.send(JSON.stringify(m)), inbox, waitFor }));
    ws.once('error', reject);
  });
}

describe('WsServer: 運営 PC 以外の接続', () => {
  let server: WsServer;
  let rm: RoomManager;

  beforeEach(() => {
    server = new WsServer(WS_PORT, { mode: 'local', isOperator: isOperatorForTest });
    rm = new RoomManager();
    server.setRoomManager(rm);
    rm.createRoom('local', ROOM_PORTS);
  });

  afterEach(async () => {
    rm.shutdown();
    await server.close();
  });

  it('ローカルモードでは、運営 PC 以外から枠を変えられない', async () => {
    const remote = await connect(AS_REMOTE);
    remote.send({ type: 'join_room', payload: { roomId: 'local' } });
    await remote.waitFor('room_joined');
    remote.send({ type: 'set_client', payload: { slot: 0, clientType: 'cpu' } });
    await remote.waitFor('error');
    expect(rm.getRoom('local')!.manager.getStatus().clients[0].type).not.toBe('cpu');
  });
});

describe('WsServer: 枠のプログラムの指定', () => {
  let server: WsServer;
  let rm: RoomManager;

  beforeEach(() => {
    server = new WsServer(WS_PORT, { mode: 'local', isOperator: isOperatorForTest });
    rm = new RoomManager();
    server.setRoomManager(rm);
    rm.createRoom('local', ROOM_PORTS);
  });

  afterEach(async () => {
    rm.shutdown();
    await server.close();
  });

  it('起動の中身 (実行ファイル・パス) を画面から受け取らない。ライブラリに無い ID は断る', async () => {
    const op = await connect();
    op.send({ type: 'join_room', payload: { roomId: 'local' } });
    await op.waitFor('room_joined');
    op.send({
      type: 'set_client',
      payload: {
        slot: 0, clientType: 'process',
        // 以前の形 (起動の中身をそのまま送る)。受け取らないので、何も起動しない
        processConfig: { programType: 'bot', programPath: 'x', runtimeCommand: 'calc.exe' },
        catalogId: 'no-such-program',
      },
    });
    const err = await op.waitFor('error');
    expect(JSON.stringify(err)).toContain('ライブラリ');
  });
});
