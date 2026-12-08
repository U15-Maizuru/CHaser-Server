import fs from 'node:fs';
import path from 'node:path';
import { isReplayRecord, REPLAY_VERSION, type ReplayFrame, type ReplayRecord, type ScanInfo } from '@u15/ws-types';
import type { GameResult, GameSession } from '../game/Game.js';
import type { GameState } from '../game/GameLogic.js';
import { toGameEndPayload, toSnapshot } from '../game/snapshot.js';

/**
 * リプレイの保存先。ゲームログ (DEFAULT_LOG_DIR) とは別の場所に置く。
 * ログは人が読む記録で保存先を設定から変えられるが、こちらはアプリが読み戻すデータなので
 * 場所を固定し、HTTP (http/replays.ts) も同じ場所を見る。
 */
export function replayDir(): string {
  return path.resolve('server/replays');
}

export const REPLAY_FILE_PATTERN = /^replay-[A-Za-z0-9_-]+\.json$/;

/** 書き終えたあとのファイル名。ゲームが終わるまで、または書けなかったときは null */
export interface ReplayRecorder {
  file: string | null;
}

export interface ReplayMeta {
  roomId:      string;
  /** ゲーム番号 (0|1) */
  round:       number;
  mapName:     string;
  playerNames: [string, string];
}

/**
 * セッションの `stateUpdate` を集め、ゲームが終わった時点で1ファイルに書き出す。
 *
 * 途中で打ち切られたゲーム (gameEnd が来ない) は書かない。結果の無い記録は
 * 一覧に出しても何の勝負だったか分からず、リプレイ窓の表示も決められないため。
 * 書き込みの失敗はゲームの進行を止めない (ログだけ出す)。
 */
export function recordReplay(
  session: GameSession, meta: ReplayMeta, dir = replayDir(),
): ReplayRecorder {
  const recorder: ReplayRecorder = { file: null };
  const frames: ReplayFrame[] = [];
  let size = { x: 0, y: 0 };

  session.on('stateUpdate', (state: GameState, scan?: ScanInfo | null) => {
    const { playerNames: _n, size: s, ...frame } = toSnapshot(state, meta.playerNames, scan ?? null);
    size = s;
    frames.push(frame);
  });

  session.on('gameEnd', (result: GameResult) => {
    const record: ReplayRecord = {
      version:     REPLAY_VERSION,
      recordedAt:  new Date().toISOString(),
      roomId:      meta.roomId,
      round:       meta.round,
      mapName:     meta.mapName,
      playerNames: meta.playerNames,
      size,
      frames,
      result:      toGameEndPayload(result, meta.playerNames),
    };
    try {
      fs.mkdirSync(dir, { recursive: true });
      const name = replayFileName(record);
      fs.writeFileSync(path.join(dir, name), JSON.stringify(record), 'utf8');
      recorder.file = name;
    } catch (e) {
      console.error('[replay] 保存に失敗:', e);
    }
  });

  return recorder;
}

/** 保存されたリプレイを読む。無い・壊れている・古い形式のときは null。名前の形は呼び出し側が確かめる */
export function readReplayFile(file: string, dir = replayDir()): ReplayRecord | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    return isReplayRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * リプレイを消す。file を省くと保存されているものをすべて消す。
 * 消した件数を返す (指定したファイルが無ければ 0)。
 * 消すのは REPLAY_FILE_PATTERN に合う名前だけ — ディレクトリに紛れた別のファイルには触らない。
 */
export function deleteReplayFiles(file?: string, dir = replayDir()): number {
  if (!fs.existsSync(dir)) return 0;
  const targets = file === undefined
    ? fs.readdirSync(dir).filter(f => REPLAY_FILE_PATTERN.test(f))
    : REPLAY_FILE_PATTERN.test(file) && fs.existsSync(path.join(dir, file)) ? [file] : [];
  let deleted = 0;
  for (const f of targets) {
    try { fs.unlinkSync(path.join(dir, f)); deleted++; } catch { /* 開いている等で消せないものは残す */ }
  }
  return deleted;
}

/** 日時 + 部屋 + ゲーム番号。複数の部屋で同時に始まっても部屋名で区別がつく (openGameLog と同じ理由) */
export function replayFileName(record: Pick<ReplayRecord, 'recordedAt' | 'roomId' | 'round'>): string {
  const timestamp = record.recordedAt.replace(/[:.]/g, '-');
  const safeRoom  = record.roomId.replace(/[^A-Za-z0-9_-]/g, '_');
  return `replay-${timestamp}-${safeRoom}-round${record.round}.json`;
}
