import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useBgm } from './useBgm';

class FakeAudio {
  static instances: FakeAudio[] = [];
  loop = false;
  volume = 1;
  paused = true;
  ended = false;
  plays = 0;
  constructor(public src: string) { FakeAudio.instances.push(this); }
  play() { this.paused = false; this.plays++; return Promise.resolve(); }
  pause() { this.paused = true; }
}

beforeEach(() => { FakeAudio.instances = []; vi.stubGlobal('Audio', FakeAudio); vi.useFakeTimers(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('useBgm — ループ', () => {
  it('場面のループ設定をそのまま使い、鳴っている間に切り替えても追従する', () => {
    const { rerender } = renderHook(({ loop }) => useBgm('http://x', 'a.mp3', false, true, 1, loop), {
      initialProps: { loop: false },
    });
    const audio = FakeAudio.instances[0]!;
    expect(audio.loop).toBe(false);
    rerender({ loop: true });
    expect(audio.loop).toBe(true);
    expect(FakeAudio.instances).toHaveLength(1); // 曲は作り直さない
  });

  it('ループしない曲を鳴らし終えたあとは、ミュートを外しても頭から鳴らし直さない', () => {
    const { rerender } = renderHook(({ muted }) => useBgm('http://x', 'a.mp3', muted, true, 1, false), {
      initialProps: { muted: false },
    });
    const audio = FakeAudio.instances[0]!;
    expect(audio.plays).toBe(1);
    audio.paused = true;
    audio.ended  = true;
    rerender({ muted: true });
    rerender({ muted: false });
    expect(audio.plays).toBe(1);
  });
});
