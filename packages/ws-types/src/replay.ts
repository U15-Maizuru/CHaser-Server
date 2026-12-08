import type { GameEndPayload, GameStateSnapshot, Point, Reason, Winner } from './protocol.js';

// リプレイ (ゲームの記録)。バックエンドが書き、フロントエンドのリプレイ窓が読む。
//
// **1コマ = 1手 (1選手の行動)。** 観戦画面に流れる `game_state` と同じ単位で記録する。
// 保存するのは行動列ではなく、各手のあとの盤面そのもの。行動列から盤面を作り直すには
// ゲーム規則 (applyMethod) をフロントエンドへ持ち込む必要があり、規則が両側に分かれると
// ズレるため。盤面は小さいので、全コマを持っても数百 KB に収まる。
// そのおかげでコマ戻し・シークも「配列の添字を動かすだけ」で済む。

export const REPLAY_VERSION = 1;

/** 1コマ。選手名と盤の大きさはゲーム中ずっと同じなので、コマごとには持たない */
export type ReplayFrame = Omit<GameStateSnapshot, 'playerNames' | 'size'>;

export interface ReplayRecord {
  version:     typeof REPLAY_VERSION;
  /** 記録した日時 (ISO 8601) */
  recordedAt:  string;
  roomId:      string;
  /** ゲーム番号 (0|1)。大会の「試合」ではない */
  round:       number;
  mapName:     string;
  playerNames: [string, string];
  size:        Point;
  /** frames[0] は開始前の盤面 (誰もまだ動いていない) */
  frames:      ReplayFrame[];
  result:      GameEndPayload;
}

/** 一覧に出す要約。ファイルの中身を全部運ばずに選べるようにする */
export interface ReplayListItem {
  file:        string;
  recordedAt:  string;
  roomId:      string;
  round:       number;
  mapName:     string;
  playerNames: [string, string];
  finalScore:  [number, number];
  winner:      Winner;
  reason:      Reason;
  /** 手数 (開始前の盤面は数えない) */
  moves:       number;
}

// --- 再生 ---
//
// 再生位置の持ち主はバックエンド (ルーム)。観戦画面 (盤面) と操作窓 (ボタン) は別のウィンドウで、
// 互いに直接は話せないため、どちらも ルームの `replay_state` を見て、操作は `replay_*` で頼む。

/** 選べる再生速度。1 未満がスロー */
export const REPLAY_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
export type ReplaySpeed = typeof REPLAY_SPEEDS[number];

/** 1倍速で次の1手へ進むまでの間隔 (ms) */
export const REPLAY_BASE_STEP_MS = 400;

export function replayStepIntervalMs(speed: ReplaySpeed): number {
  return Math.round(REPLAY_BASE_STEP_MS / speed);
}

export function isReplaySpeed(v: unknown): v is ReplaySpeed {
  return REPLAY_SPEEDS.includes(v as ReplaySpeed);
}

export function clampReplayIndex(index: number, frameCount: number): number {
  return Math.min(Math.max(Math.trunc(index), 0), Math.max(frameCount - 1, 0));
}

/**
 * 何手目で誰が動いたか。frames[0] は開始前 (null)。
 * 手は COOL → HOT の順に交互に来る (決着で途中までしか無くても同じ並び)。
 */
export function replayMoverAt(index: number): 0 | 1 | null {
  return index <= 0 ? null : ((index - 1) % 2 as 0 | 1);
}

/** ルームがいま再生しているリプレイの状態 (WS: replay_state)。active=false は再生していない */
export interface ReplayStatePayload {
  active:      boolean;
  file:        string | null;
  playerNames: [string, string] | null;
  /** 何コマ目か (0 = 開始前) */
  index:       number;
  /** 最後のコマの添字 = 手数 */
  last:        number;
  playing:     boolean;
  speed:       ReplaySpeed;
  /**
   * いまのコマに効果音を付けてよいか。**等速で再生して進んだコマだけ true。**
   * スロー・早送り・一時停止中のコマ送り/コマ戻し・シークでは false。
   * 判断をサーバーに置くのは、「再生して最後のコマに着いた」直後に再生が止まる
   * (playing=false になる) ため、観戦画面が playing と speed から推測すると終了音を取りこぼすから
   */
  sound:       boolean;
}

export const REPLAY_INACTIVE: ReplayStatePayload = {
  active: false, file: null, playerNames: null, index: 0, last: 0, playing: false, speed: 1, sound: false,
};

/** 範囲外の添字は両端へ丸める。フレームが空なら null */
export function replaySnapshotAt(record: ReplayRecord, index: number): GameStateSnapshot | null {
  if (record.frames.length === 0) return null;
  const frame = record.frames[clampReplayIndex(index, record.frames.length)]!;
  return { ...frame, size: record.size, playerNames: record.playerNames };
}

/** 一覧用の要約を作る */
export function summarizeReplay(file: string, record: ReplayRecord): ReplayListItem {
  return {
    file,
    recordedAt:  record.recordedAt,
    roomId:      record.roomId,
    round:       record.round,
    mapName:     record.mapName,
    playerNames: record.playerNames,
    finalScore:  record.result.finalScore,
    winner:      record.result.winner,
    reason:      record.result.reason,
    moves:       Math.max(record.frames.length - 1, 0),
  };
}

/** 読み込んだ JSON がリプレイとして使える形か。壊れた/古いファイルを画面に出さないための最低限の確認 */
export function isReplayRecord(value: unknown): value is ReplayRecord {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Partial<ReplayRecord>;
  return r.version === REPLAY_VERSION
    && Array.isArray(r.frames) && r.frames.length > 0
    && Array.isArray(r.playerNames) && typeof r.result === 'object' && r.result !== null
    && typeof r.size === 'object' && r.size !== null;
}
