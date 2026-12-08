import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import {
  formatParticipantCode,
  normalizeParticipantCode,
  PARTICIPANT_MAX_MESSAGE_CHARS,
  PARTICIPANT_PROTOCOL_VERSION,
  parseAppToServer,
  type AppToServer,
  type ParticipantCodeEntry,
  type ParticipantCodeStatus,
  type RejectReason,
  type ServerToApp,
} from '@u15/ws-types';
import type { ParticipantCodeStore } from './codeStore.js';

// 参加アプリ専用の WebSocket の入口 (`PARTICIPANT_WS_PATH`)。約束2 (`@u15/ws-types` の participant.ts)
// のメッセージだけを受け付け、参加コードごとに1本の接続を持つ。
//
// 観戦・運営の入口とは**別の WebSocketServer** にしてある。参加者の PC からの接続は信用しない入力なので、
// 運営のメッセージ (set_client など) が通る経路に乗せない。

const HELLO_TIMEOUT_MS = 10_000;

// 送ってよいメッセージの数 (持ち分)。正しい参加アプリは、サーバーから届いたメッセージ1つに
// 多くても1つしか返さない (call → ready、turn → command、response → command) ので、
// サーバーが送るたびに1つ増やし、受け取るたびに1つ減らす。それとは別に、呼び出しの間に
// ready を送り直せるよう、時間でも少し増やす。毎秒の上限にしないのは、ターンの表示時間を
// 0 にすると正しい参加アプリでも1秒に何百手も送るため
const CREDIT_MAX = 30;
const CREDIT_PER_SECOND = 5;

/** 参加コードで本人と確かめた、参加アプリとの接続1本 */
export class AppConnection extends EventEmitter {
  private credit = CREDIT_MAX;
  private refilledAt = Date.now();

  constructor(
    readonly code: string,
    readonly name: string,
    readonly ip:   string,
    private readonly ws: WebSocket,
  ) {
    super();
  }

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  send(msg: ServerToApp): void {
    if (!this.open) return;
    this.ws.send(JSON.stringify(msg));
    this.credit = Math.min(CREDIT_MAX, this.credit + 1);
  }

  /** ParticipantHub だけが呼ぶ。持ち分を使い切っていたら false */
  spend(): boolean {
    const now = Date.now();
    this.credit = Math.min(CREDIT_MAX, this.credit + ((now - this.refilledAt) / 1000) * CREDIT_PER_SECOND);
    this.refilledAt = now;
    this.credit -= 1;
    return this.credit >= 0;
  }

  close(): void {
    this.ws.close();
  }

  /** ParticipantHub だけが呼ぶ */
  deliver(msg: AppToServer): void {
    this.emit('message', msg);
  }
}

// Events emitted:
//   'change'        (繋がっている参加アプリが変わった)
//   'connected'     (conn: AppConnection)
//   'disconnected'  (conn: AppConnection)
export class ParticipantHub extends EventEmitter {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: PARTICIPANT_MAX_MESSAGE_CHARS * 4 });
  private readonly connections = new Map<string, AppConnection>();
  /** 保存してある大会の参加者のコード。大会データの中にあるので、大会運営から引かせてもらう */
  private tournamentCodes: () => ParticipantCodeEntry[] = () => [];

  constructor(
    /** 練習会のコード (名前で発行したもの) */
    readonly store: ParticipantCodeStore,
    private readonly opts: { helloTimeoutMs?: number } = {},
  ) {
    super();
    this.setMaxListeners(0); // 待っているスロットの数だけ聞き手がつく
    this.wss.on('connection', (ws, req) => this.accept(ws, req));
  }

  /** 大会の参加者のコードの引き先を配線する (index.ts) */
  setTournamentCodes(source: () => ParticipantCodeEntry[]): void {
    this.tournamentCodes = source;
  }

  /** 運営画面の一覧を配り直す (大会の運営を始めた・終えた) */
  refresh(): void {
    this.emit('change');
  }

  /** http サーバーの upgrade から、参加アプリの入口宛てのものだけを渡してもらう */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, ws => this.wss.emit('connection', ws, req));
  }

  /**
   * 受け付けるコード全部 (練習会のコード + 保存してある大会の参加者のコード)。
   * 大会のぶんは運営を始める前でも受け付ける (受付で繋がるかを確かめられるように)。
   * 繋がるだけで、試合で呼び出すのは運営中の大会のコードだけ
   */
  entries(): ParticipantCodeEntry[] {
    return [...this.store.list(), ...this.tournamentCodes()];
  }

  /** 入力された参加コードを探す (区切りや大文字小文字は問わない) */
  find(input: string): ParticipantCodeEntry | undefined {
    const code = normalizeParticipantCode(input);
    return this.entries().find(e => e.code === code);
  }

  connection(code: string): AppConnection | undefined {
    const c = this.connections.get(code);
    return c?.open ? c : undefined;
  }

  statuses(): ParticipantCodeStatus[] {
    return this.entries().map(e => ({ ...e, connected: this.connection(e.code) !== undefined }));
  }

  /** 参加コードを取り消したときなどに、その接続を切る */
  disconnect(code: string): void {
    this.connections.get(code)?.close();
  }

  close(): void {
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }

  private accept(ws: WebSocket, req: IncomingMessage): void {
    const ip = req.socket.remoteAddress ?? '';
    let conn: AppConnection | null = null;

    const reject = (reason: RejectReason, message: string): void => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'rejected', reason, message } satisfies ServerToApp));
      }
      ws.close();
    };

    const helloTimer = setTimeout(
      () => reject('invalid', '名乗り (hello) が届きませんでした'),
      this.opts.helloTimeoutMs ?? HELLO_TIMEOUT_MS,
    );

    ws.on('error', () => {});
    ws.on('message', (data) => {
      if (conn && !conn.spend()) {
        reject('invalid', 'メッセージが多すぎます');
        return;
      }

      const msg = parseAppToServer(data.toString());
      if (!msg) {
        reject('invalid', '約束にないメッセージです');
        return;
      }

      if (!conn) {
        if (msg.type !== 'hello') {
          reject('invalid', '最初に hello を送ってください');
          return;
        }
        clearTimeout(helloTimer);
        conn = this.hello(ws, ip, msg, reject);
        return;
      }
      if (msg.type === 'hello') {
        reject('invalid', 'hello は1回だけです');
        return;
      }
      conn.deliver(msg);
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (!conn) return;
      if (this.connections.get(conn.code) === conn) this.connections.delete(conn.code);
      conn.emit('close');
      this.emit('disconnected', conn);
      this.emit('change');
    });
  }

  private hello(
    ws: WebSocket, ip: string, msg: Extract<AppToServer, { type: 'hello' }>,
    reject: (reason: RejectReason, message: string) => void,
  ): AppConnection | null {
    if (msg.protocol !== PARTICIPANT_PROTOCOL_VERSION) {
      reject('version', msg.protocol > PARTICIPANT_PROTOCOL_VERSION
        ? 'サーバーが古いため繋げません。運営の人に伝えてください'
        : '参加アプリが古いため繋げません。参加アプリを新しくしてください');
      return null;
    }
    const entry = this.find(msg.code);
    if (!entry) {
      reject('code', '参加コードが違います');
      return null;
    }
    if (this.connection(entry.code)) {
      reject('busy', `参加コード ${formatParticipantCode(entry.code)} は、すでにほかの参加アプリが使っています`);
      return null;
    }

    const conn = new AppConnection(entry.code, entry.name, ip, ws);
    this.connections.set(entry.code, conn);
    conn.send({ type: 'welcome', name: entry.name, protocol: PARTICIPANT_PROTOCOL_VERSION });
    console.log(`[participant] ${entry.name} (${formatParticipantCode(entry.code)}) が繋がりました: ${ip}`);
    this.emit('connected', conn);
    this.emit('change');
    return conn;
  }
}
