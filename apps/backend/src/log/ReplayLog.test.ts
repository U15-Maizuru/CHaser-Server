import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isReplayRecord, replaySnapshotAt, type ReplayRecord } from '@u15/ws-types';
import { GameSession } from '../game/Game.js';
import { BaseClient } from '../network/BaseClient.js';
import { Action, MapObject, Rote, type AroundData, type GameMap, type Method } from '../game/types.js';
import { deleteReplayFiles, recordReplay, replayFileName } from './ReplayLog.js';

class FixedClient extends BaseClient {
  constructor(private readonly method: Method) { super(); }
  async waitGetReady()                      { return true; }
  async waitReturnMethod(_a: AroundData)    { return this.method; }
  async waitEndSharp(_a: AroundData)        { return true; }
}

function makeMap(turn: number): GameMap {
  const size = { x: 5, y: 5 };
  return {
    field: Array.from({ length: size.y }, () => Array(size.x).fill(MapObject.NOTHING)),
    turn, name: 'test-map', size,
    teamFirstPoint: [{ x: 1, y: 2 }, { x: 3, y: 2 }],
    textureDirPath: '',
  };
}

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('recordReplay', () => {
  it('開始前の盤面 + 1手ごとの盤面 + 結果を1ファイルに書く', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-'));
    dirs.push(dir);

    const session = new GameSession();
    const recorder = recordReplay(session, { roomId: 'room/1', round: 0, mapName: 'test-map', playerNames: ['A', 'B'] }, dir);
    expect(recorder.file).toBeNull(); // ゲームが終わるまでは無い
    // 2ターン = COOL, HOT の2手 x 2
    await session.run(
      [new FixedClient({ team: 0, action: Action.LOOK, rote: Rote.UP }),
       new FixedClient({ team: 1, action: Action.LOOK, rote: Rote.UP })],
      makeMap(2),
    );

    const files = fs.readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^replay-.*-room_1-round0\.json$/);
    // 結果 (RoundResult) に持たせるファイル名は、実際に書いたファイルと同じ
    expect(recorder.file).toBe(files[0]);

    const record = JSON.parse(fs.readFileSync(path.join(dir, files[0]!), 'utf8')) as ReplayRecord;
    expect(isReplayRecord(record)).toBe(true);
    expect(record.frames).toHaveLength(1 + 4);
    expect(record.size).toEqual({ x: 5, y: 5 });
    expect(record.playerNames).toEqual(['A', 'B']);
    expect(record.result.finalScore).toEqual([0, 0]);

    // 1コマ目は開始前 (誰も動いていない)、LOOK の手には探索範囲が載る
    expect(record.frames[0]!.lastScan ?? null).toBeNull();
    expect(record.frames[1]!.lastScan).toBeTruthy();

    // 復元した盤面には選手名と盤の大きさが戻る
    const snap = replaySnapshotAt(record, 1)!;
    expect(snap.playerNames).toEqual(['A', 'B']);
    expect(snap.size).toEqual({ x: 5, y: 5 });
  });

  it('範囲外の添字は両端へ丸める', () => {
    const rec = { frames: [{ turnCount: 3 }, { turnCount: 2 }], size: { x: 1, y: 1 }, playerNames: ['a', 'b'] } as unknown as ReplayRecord;
    expect(replaySnapshotAt(rec, -5)!.turnCount).toBe(3);
    expect(replaySnapshotAt(rec, 99)!.turnCount).toBe(2);
    expect(replaySnapshotAt({ ...rec, frames: [] }, 0)).toBeNull();
  });

  it('ファイル名は部屋名を含み、使えない文字は _ にする', () => {
    expect(replayFileName({ recordedAt: '2026-01-02T03:04:05.678Z', roomId: 'a b', round: 1 }))
      .toBe('replay-2026-01-02T03-04-05-678Z-a_b-round1.json');
  });
});

describe('deleteReplayFiles', () => {
  function setup(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-del-'));
    dirs.push(dir);
    for (const f of ['replay-a-local-round0.json', 'replay-b-local-round1.json', 'memo.txt']) {
      fs.writeFileSync(path.join(dir, f), '{}');
    }
    return dir;
  }

  it('指定した1件だけを消す', () => {
    const dir = setup();
    expect(deleteReplayFiles('replay-a-local-round0.json', dir)).toBe(1);
    expect(fs.readdirSync(dir).sort()).toEqual(['memo.txt', 'replay-b-local-round1.json']);
  });

  it('file を省くとリプレイだけをすべて消し、ほかのファイルには触らない', () => {
    const dir = setup();
    expect(deleteReplayFiles(undefined, dir)).toBe(2);
    expect(fs.readdirSync(dir)).toEqual(['memo.txt']);
  });

  it('無いファイル・名前の形が違うもの (../ など) は消さず 0 を返す', () => {
    const dir = setup();
    expect(deleteReplayFiles('replay-zzz-local-round0.json', dir)).toBe(0);
    expect(deleteReplayFiles('memo.txt', dir)).toBe(0);
    expect(deleteReplayFiles('../memo.txt', dir)).toBe(0);
    expect(deleteReplayFiles(undefined, path.join(dir, 'none'))).toBe(0);
    expect(fs.readdirSync(dir)).toHaveLength(3);
  });
});
