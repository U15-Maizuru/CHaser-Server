import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPLAY_BASE_STEP_MS, REPLAY_VERSION, Reason, Winner, type ReplayRecord, type WsMessage } from '@u15/ws-types';
import { ReplayPlayer } from './ReplayPlayer.js';

/** 開始前 + 3手 (frames は4コマ) の記録 */
function makeRecord(): ReplayRecord {
  const frame = (turnCount: number) => ({
    field: [[0]], teamPos: [{ x: 0, y: 0 }, { x: 0, y: 0 }] as [{ x: number; y: number }, { x: number; y: number }],
    teamScore: [0, 0] as [number, number], turnCount, leaveItems: 0,
  });
  return {
    version: REPLAY_VERSION, recordedAt: '2026-01-01T00:00:00.000Z', roomId: 'local', round: 0, mapName: 'm',
    playerNames: ['A', 'B'], size: { x: 1, y: 1 },
    frames: [frame(5), frame(4), frame(3), frame(2)],
    result: { winner: Winner.COOL, reason: Reason.SCORE, playerNames: ['A', 'B'], finalScore: [0, 0], remainingTurns: 2 },
  };
}

function track(p: ReplayPlayer) {
  const batches: WsMessage[][] = [];
  p.on('messages', (m: WsMessage[]) => batches.push(m));
  const states = () => batches.map(b => b[0]!.type === 'replay_state' ? b[0]!.payload : null);
  return { batches, states, last: () => batches[batches.length - 1]! };
}

describe('ReplayPlayer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('開くと頭から止まった状態。replay_state → game_state の順で流す', () => {
    const p = new ReplayPlayer(); const t = track(p);
    p.load(makeRecord(), 'f.json');
    expect(t.last().map(m => m.type)).toEqual(['replay_state', 'game_state']);
    expect(p.getState()).toMatchObject({ active: true, index: 0, last: 3, playing: false, sound: false });
  });

  it('等速で再生すると進み、最後のコマで止まる。最後のコマだけ game_end を流し、sound は true のまま', () => {
    const p = new ReplayPlayer(); const t = track(p);
    p.load(makeRecord(), 'f.json'); p.play();
    vi.advanceTimersByTime(REPLAY_BASE_STEP_MS * 3);
    expect(p.getState()).toMatchObject({ index: 3, playing: false, sound: true });
    expect(t.last().map(m => m.type)).toEqual(['replay_state', 'game_state', 'game_end']);
    // これ以上は進まない
    const n = t.batches.length;
    vi.advanceTimersByTime(REPLAY_BASE_STEP_MS * 5);
    expect(t.batches.length).toBe(n);
  });

  it('スロー・早送りでは sound=false。速度を変えると間隔が変わる', () => {
    const p = new ReplayPlayer();
    p.load(makeRecord(), 'f.json'); p.setSpeed(0.5); p.play();
    vi.advanceTimersByTime(REPLAY_BASE_STEP_MS * 2);
    expect(p.getState()).toMatchObject({ index: 1, sound: false });

    p.setSpeed(4);
    vi.advanceTimersByTime(REPLAY_BASE_STEP_MS / 4);
    expect(p.getState().index).toBe(2);
  });

  it('コマ送り・コマ戻し・シークは再生を止め、sound=false。両端で止まる', () => {
    const p = new ReplayPlayer();
    p.load(makeRecord(), 'f.json'); p.play();
    p.step(1);
    expect(p.getState()).toMatchObject({ index: 1, playing: false, sound: false });
    p.step(-5);
    expect(p.getState().index).toBe(0);
    p.seek(99);
    expect(p.getState().index).toBe(3);
  });

  it('最後まで見たあとの再生は頭から', () => {
    const p = new ReplayPlayer();
    p.load(makeRecord(), 'f.json'); p.seek(3); p.play();
    expect(p.getState()).toMatchObject({ index: 0, playing: true });
  });

  it('閉じると再生を止め、active=false を流す。開いていなければ何も流さない', () => {
    const p = new ReplayPlayer(); const t = track(p);
    p.close();
    expect(t.batches).toHaveLength(0);
    p.load(makeRecord(), 'f.json'); p.play(); p.close();
    expect(t.last().map(m => m.type)).toEqual(['replay_state']);
    expect(p.getState().active).toBe(false);
    const n = t.batches.length;
    vi.advanceTimersByTime(REPLAY_BASE_STEP_MS * 5);
    expect(t.batches.length).toBe(n); // タイマーは残っていない
  });

  it('後から開いた窓へは、再生中のときだけいまの状態を渡す', () => {
    const p = new ReplayPlayer();
    expect(p.joinMessages()).toEqual([]);
    p.load(makeRecord(), 'f.json'); p.step(2);
    expect(p.joinMessages().map(m => m.type)).toEqual(['replay_state', 'game_state']);
  });
});
