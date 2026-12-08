import { describe, expect, it } from 'vitest';
import { BGM_SAME_AS_WAIT, DEFAULT_DISPLAY_PREFS, type DisplayPrefs } from '@u15/ws-types';
import { bgmOf } from './DisplayMode';

const prefs = (p: Partial<DisplayPrefs> = {}): DisplayPrefs => ({
  ...DEFAULT_DISPLAY_PREFS,
  bgmTrackWait: 'wait.mp3', bgmTrackStandby: BGM_SAME_AS_WAIT, bgmTrack0: 'battle.mp3',
  ...p,
});

describe('bgmOf — 単体試合の接続待ちは無音', () => {
  it('単体試合の接続待ち・マッププレビューは無音', () => {
    expect(bgmOf(prefs(), 'waiting', 0, true).track).toBe('none');
    expect(bgmOf(prefs(), 'preview', 0, true).track).toBe('none');
  });

  it('大会中 (solo でない) の接続待ちは設定どおり鳴る', () => {
    expect(bgmOf(prefs(), 'waiting', 0, false).track).toBe('wait.mp3');
    expect(bgmOf(prefs(), 'preview', 0, false).track).toBe('wait.mp3');
  });

  it('単体試合でも、運営が出したアナウンス・名簿と、対戦中・結果は鳴る', () => {
    expect(bgmOf(prefs(), 'announce', 0, true).track).toBe('wait.mp3');
    expect(bgmOf(prefs(), 'list', 0, true).track).toBe('wait.mp3');
    expect(bgmOf(prefs(), 'playing', 0, true).track).toBe('battle.mp3');
  });

  it('対戦表の BGM が「接続待ちと同じ」なら曲も音量もループも接続待ちのもの', () => {
    const p = prefs({
      trackVolumes: { bgmTrackWait: 0.4, bgmTrackStandby: 0.9 },
      trackLoops:   { bgmTrackWait: false, bgmTrackStandby: true },
    });
    expect(bgmOf(p, 'standby', 0, false)).toEqual({ track: 'wait.mp3', volume: 0.4, loop: false });
  });

  it('ループは場面ごとに選べ、未設定ならループする (これまでの動きのまま)', () => {
    const p = prefs({ trackLoops: { bgmTrackAward: false } });
    expect(bgmOf(p, 'award', 0, false).loop).toBe(false);
    expect(bgmOf(p, 'playing', 0, false).loop).toBe(true);
  });
});
