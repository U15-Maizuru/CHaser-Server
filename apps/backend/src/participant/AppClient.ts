import { randomUUID } from 'node:crypto';
import { Reason, Winner, type AppProgram, type ParticipantSide, type ResultReason } from '@u15/ws-types';
import { methodFromString } from '../game/GameSystem.js';
import { Action, type AroundData, type GameStatus, type Method, Rote, Team } from '../game/types.js';
import { BaseClient } from '../network/BaseClient.js';
import type { AppConnection, ParticipantHub } from './ParticipantHub.js';

// スロットの 'app' — 参加アプリを1ゲームぶん呼び出して、1手ずつやり取りする。
// 参加者のプログラムは参加者の PC で動き、ここに届くのは命令コードだけ。
//
// ゲームが始まる (startup = locked) までは、参加アプリが切れても繋ぎ直しを待つ。始まった後に
// 切れたら TCP と同じく通信の失敗 (isDisconnected) として扱う。

const UNKNOWN_METHOD: Method = { team: Team.UNKNOWN, action: Action.UNKNOWN, rote: Rote.UNKNOWN };
/** 読まれていない命令の上限。超えたら切断する (正しい参加アプリは1つずつしか送らない) */
const MAX_QUEUED_COMMANDS = 10;

const REASONS: Record<number, ResultReason> = {
  [Reason.SCORE]:     'score',
  [Reason.TRAPPED]:   'trapped',
  [Reason.CONFINED]:  'confined',
  [Reason.ATTACK]:    'attack',
  [Reason.COLLISION]: 'collision',
  [Reason.FOULED]:    'fouled',
};

export interface AppCall {
  game:  0 | 1;
  side:  ParticipantSide;
  vsBot: boolean;
}

// Events emitted:
//   'connected'  (参加アプリが繋がり、呼び出した)
//   'ready'      (使うプログラムの答えが届いた。送り直しのたびに出る)
//   'waiting'    (ゲームの前に参加アプリが切れた。繋ぎ直しを待つ)
export class AppClient extends BaseClient {
  readonly callId = randomUUID();
  private conn: AppConnection | null = null;
  private programAnswer: AppProgram | null = null;
  private locked = false;
  private closed = false;
  private queue: string[] = [];
  private pendingRead: ((command: string | null) => void) | null = null;
  private readonly onHubConnected = (c: AppConnection): void => {
    if (c.code === this.code && !this.conn) this.attach(c);
  };

  constructor(
    private readonly hub:  ParticipantHub,
    readonly code:         string,
    private readonly call: AppCall,
    private timeout = 10_000,
  ) {
    super();
    this.name = hub.find(code)?.name ?? '';
  }

  /** 使うプログラムの名前。答えが届くまでは null */
  get program(): AppProgram | null {
    return this.programAnswer;
  }

  get connected(): boolean {
    return this.conn !== null;
  }

  updateTimeout(ms: number): void {
    this.timeout = ms;
  }

  /** 呼び出しを始める。繋がっていなければ、繋がるのを待ってから呼び出す */
  start(): void {
    const c = this.hub.connection(this.code);
    if (c) this.attach(c);
    else this.hub.on('connected', this.onHubConnected);
  }

  /** ゲームが始まった。これ以降プログラムは変えられない */
  override startup(): void {
    this.locked = true;
    if (this.conn && this.programAnswer) {
      this.conn.send({ type: 'locked', callId: this.callId, program: this.programAnswer });
    } else {
      this.isDisconnected = true;
    }
  }

  async waitGetReady(): Promise<boolean> {
    if (!this.send({ type: 'turn', callId: this.callId })) return false;
    return (await this.readCommand()) === 'gr';
  }

  async waitReturnMethod(around: AroundData): Promise<Method> {
    if (!this.sendAround(around)) return { ...UNKNOWN_METHOD };
    const command = await this.readCommand();
    if (!command) return { ...UNKNOWN_METHOD };
    return { ...methodFromString(command), team: Team.UNKNOWN };
  }

  /** 行動の結果を送る。CHaser の TCP では '#' の返事を待つが、参加アプリには返事を求めない */
  async waitEndSharp(around: AroundData): Promise<boolean> {
    return this.sendAround(around);
  }

  /** ゲームの結果を知らせる。mySlot は自分が先攻 (0) か後攻 (1) か */
  notifyResult(status: GameStatus, scores: [number, number], mySlot: 0 | 1): void {
    const other = mySlot === 0 ? 1 : 0;
    const outcome = status.winner === Winner.DRAW ? 'draw' : status.winner === mySlot ? 'win' : 'lose';
    this.conn?.send({
      type: 'result', callId: this.callId, outcome,
      reason: REASONS[status.reason] ?? 'fouled',
      scores: [scores[mySlot], scores[other]],
    });
  }

  /** 呼び出しを終える。ゲームの前なら参加アプリに取り消しを知らせる */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.hub.off('connected', this.onHubConnected);
    if (this.conn && !this.locked) this.conn.send({ type: 'cancel', callId: this.callId });
    this.detach();
    this.resolvePending(null);
  }

  override forceDisconnect(): void {
    this.isDisconnected = true;
    this.resolvePending(null);
  }

  private attach(c: AppConnection): void {
    this.hub.off('connected', this.onHubConnected);
    this.conn = c;
    this.ip = c.ip;
    this.name = c.name;
    c.on('message', this.onMessage);
    c.once('close', this.onClose);
    c.send({ type: 'call', callId: this.callId, ...this.call });
    this.emit('connected');
  }

  private detach(): void {
    if (!this.conn) return;
    this.conn.off('message', this.onMessage);
    this.conn.off('close', this.onClose);
    this.conn = null;
  }

  private readonly onMessage = (msg: { type: string; callId?: string; command?: string; program?: AppProgram }): void => {
    if (msg.callId !== this.callId) return; // 前のゲームの呼び出しへの返事
    if (msg.type === 'ready' && msg.program) {
      if (this.locked) return;
      this.programAnswer = msg.program;
      this.emit('ready');
      return;
    }
    if (msg.type === 'command' && msg.command !== undefined) {
      if (!this.locked) return;
      this.queue.push(msg.command);
      if (this.queue.length > MAX_QUEUED_COMMANDS) {
        this.conn?.send({ type: 'error', message: '命令が多すぎます' });
        this.conn?.close();
        return;
      }
      this.flush();
    }
  };

  private readonly onClose = (): void => {
    this.detach();
    if (this.locked) {
      this.isDisconnected = true;
      this.resolvePending(null);
      return;
    }
    // ゲームの前なら繋ぎ直しを待つ。プログラムの答えもやり直してもらう
    this.programAnswer = null;
    if (!this.closed) {
      this.hub.on('connected', this.onHubConnected);
      this.emit('waiting');
    }
  };

  private send(msg: Parameters<AppConnection['send']>[0]): boolean {
    if (this.isDisconnected || !this.conn) return false;
    this.conn.send(msg);
    return true;
  }

  private sendAround(around: AroundData): boolean {
    return this.send({ type: 'response', callId: this.callId, values: [around.connect, ...around.data] });
  }

  private flush(): void {
    if (!this.pendingRead || this.queue.length === 0) return;
    const command = this.queue.shift()!;
    this.resolvePending(command);
  }

  private resolvePending(command: string | null): void {
    const resolve = this.pendingRead;
    this.pendingRead = null;
    resolve?.(command);
  }

  private readCommand(): Promise<string | null> {
    if (this.isDisconnected) return Promise.resolve(null);
    if (this.queue.length > 0) return Promise.resolve(this.queue.shift()!);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingRead = null;
        this.isDisconnected = true;
        resolve(null);
      }, this.timeout);
      this.pendingRead = (command) => {
        clearTimeout(timer);
        if (command === null) this.isDisconnected = true;
        resolve(command);
      };
    });
  }
}
