import { describe, expect, it } from 'vitest';
import { DEFAULT_DISPLAY_PREFS, type DisplayPrefs } from '@u15/ws-types';
import { bgmOf } from './DisplayMode';

const prefs = (p: Partial<DisplayPrefs> = {}): DisplayPrefs => ({
  ...DEFAULT_DISPLAY_PREFS,
  bgmTrackWait: 'wait.mp3', bgmTrack0: 'battle.mp3', bgmTrack1: 'battle2.mp3', bgmTrackResult: 'result.mp3',
  ...p,
});

describe('bgmOf', () => {
  it('待機中・プレビューは接続待ちの曲', () => {
    expect(bgmOf(prefs(), 'waiting', 0).track).toBe('wait.mp3');
    expect(bgmOf(prefs(), 'preview', 0).track).toBe('wait.mp3');
  });

  it('対戦中はゲームごとに曲を選び、決着後は結果の曲', () => {
    expect(bgmOf(prefs(), 'playing', 0).track).toBe('battle.mp3');
    expect(bgmOf(prefs(), 'playing', 1).track).toBe('battle2.mp3');
    expect(bgmOf(prefs(), 'result', 0).track).toBe('result.mp3');
  });

  it('ループは場面ごとに選べ、未設定ならループする', () => {
    const p = prefs({ trackLoops: { bgmTrackResult: false } });
    expect(bgmOf(p, 'result', 0).loop).toBe(false);
    expect(bgmOf(p, 'playing', 0).loop).toBe(true);
  });
});
