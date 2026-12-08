import { describe, expect, it } from 'vitest';
import {
  REPLAY_BASE_STEP_MS, clampReplayIndex, isReplaySpeed, replayMoverAt, replayStepIntervalMs,
} from './replay.js';

describe('replay の再生まわり', () => {
  it('スローほど間隔が伸び、早送りほど縮む', () => {
    expect(replayStepIntervalMs(1)).toBe(REPLAY_BASE_STEP_MS);
    expect(replayStepIntervalMs(0.5)).toBe(REPLAY_BASE_STEP_MS * 2);
    expect(replayStepIntervalMs(4)).toBe(REPLAY_BASE_STEP_MS / 4);
  });

  it('選べる速度だけを通す', () => {
    expect(isReplaySpeed(0.25)).toBe(true);
    expect(isReplaySpeed(3)).toBe(false);
    expect(isReplaySpeed('1')).toBe(false);
  });

  it('添字は両端に丸める', () => {
    expect(clampReplayIndex(-3, 5)).toBe(0);
    expect(clampReplayIndex(9, 5)).toBe(4);
    expect(clampReplayIndex(2.7, 5)).toBe(2);
    expect(clampReplayIndex(3, 0)).toBe(0);
  });

  it('動いた選手は COOL から交互。開始前は誰でもない', () => {
    expect([0, 1, 2, 3, 4].map(replayMoverAt)).toEqual([null, 0, 1, 0, 1]);
  });
});
