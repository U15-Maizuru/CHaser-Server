import { EventEmitter } from 'node:events';
import {
  clampReplayIndex, REPLAY_INACTIVE, replaySnapshotAt, replayStepIntervalMs,
  type ReplayRecord, type ReplaySpeed, type ReplayStatePayload, type WsMessage,
} from '@u15/ws-types';

// Events emitted by ReplayPlayer:
//   'messages' (msgs: WsMessage[])  ルームの全画面へ流すもの。順序はそのまま守って流すこと

/**
 * ルームごとに1つ持つ、リプレイの再生役。
 *
 * 観戦画面は盤面、操作窓はボタン、と別ウィンドウに分かれるので、再生位置は
 * どちらにも持たせずここ (バックエンド) に置く。観戦画面にはライブの対戦と同じ
 * `game_state` / `game_end` で流すので、盤面の描画も決着演出も対戦中と同じコードが使える。
 *
 * 内部では**再生中の時間は setInterval ひとつだけ**で進める。速度を変えたら張り直す。
 */
export class ReplayPlayer extends EventEmitter {
  private record: ReplayRecord | null = null;
  private file:   string | null = null;
  private index   = 0;
  private playing = false;
  private speed:  ReplaySpeed = 1;
  private sound   = false;
  private timer:  ReturnType<typeof setInterval> | null = null;

  get active(): boolean { return this.record !== null; }

  getState(): ReplayStatePayload {
    if (!this.record) return { ...REPLAY_INACTIVE, speed: this.speed };
    return {
      active:      true,
      file:        this.file,
      playerNames: this.record.playerNames,
      index:       this.index,
      last:        this.record.frames.length - 1,
      playing:     this.playing,
      speed:       this.speed,
      sound:       this.sound,
    };
  }

  /** 開く。頭 (開始前) から、止めた状態で */
  load(record: ReplayRecord, file: string): void {
    this.stopTimer();
    this.record  = record;
    this.file    = file;
    this.index   = 0;
    this.playing = false;
    this.sound   = false;
    this.publish();
  }

  play(): void {
    if (!this.record || this.playing) return;
    // 最後まで見たあとの再生は頭から
    if (this.index >= this.record.frames.length - 1) this.index = 0;
    this.playing = true;
    this.sound   = false;
    this.startTimer();
    this.publish();
  }

  pause(): void {
    if (!this.record || !this.playing) return;
    this.halt();
    this.publish();
  }

  /** コマ送り/コマ戻し。再生中なら止める */
  step(delta: number): void {
    if (!this.record) return;
    this.halt();
    this.index = clampReplayIndex(this.index + Math.trunc(delta), this.record.frames.length);
    this.publish();
  }

  seek(index: number): void {
    if (!this.record) return;
    this.index = clampReplayIndex(index, this.record.frames.length);
    this.sound = false;
    this.publish();
  }

  setSpeed(speed: ReplaySpeed): void {
    this.speed = speed;
    if (this.playing) this.startTimer();
    this.sound = false;
    this.publish();
  }

  /** 閉じる。観戦画面は元の場面に戻る。再生していなければ何も流さない */
  close(): void {
    if (!this.record) return;
    this.stopTimer();
    this.record  = null;
    this.file    = null;
    this.index   = 0;
    this.playing = false;
    this.sound   = false;
    this.emit('messages', [{ type: 'replay_state', payload: this.getState() }] satisfies WsMessage[]);
  }

  /** 後から開いた窓へ、いまの状態を渡すためのメッセージ。再生していなければ空 */
  joinMessages(): WsMessage[] {
    return this.record ? this.buildMessages() : [];
  }

  private halt(): void {
    this.playing = false;
    this.sound   = false;
    this.stopTimer();
  }

  private startTimer(): void {
    this.stopTimer();
    this.timer = setInterval(() => this.tick(), replayStepIntervalMs(this.speed));
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private tick(): void {
    if (!this.record) return;
    this.index += 1;
    // 効果音は「等速で再生して進んだコマ」だけ。最後のコマに着いた回も true のまま流し、
    // 止める (playing=false) のはその同じメッセージの中 — 終了音を鳴らす側が取りこぼさない
    this.sound = this.speed === 1;
    if (this.index >= this.record.frames.length - 1) {
      this.index   = this.record.frames.length - 1;
      this.playing = false;
      this.stopTimer();
    }
    this.publish();
  }

  private publish(): void {
    this.emit('messages', this.buildMessages());
  }

  /**
   * replay_state → game_state → game_end の順。観戦画面は game_state で盤面を替えるとき
   * 直前の replay_state の sound を見て効果音を鳴らすか決めるので、状態を先に届ける。
   * game_end は最後のコマだけ (ライブの対戦と同じく決着を知らせる)。
   */
  private buildMessages(): WsMessage[] {
    const record = this.record!;
    const snap   = replaySnapshotAt(record, this.index)!;
    const msgs: WsMessage[] = [
      { type: 'replay_state', payload: this.getState() },
      { type: 'game_state',   payload: snap },
    ];
    if (this.index >= record.frames.length - 1) msgs.push({ type: 'game_end', payload: record.result });
    return msgs;
  }
}
