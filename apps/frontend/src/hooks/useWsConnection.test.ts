import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameState } from './useGameState';
import { useLobby } from './useLobby';

/** 開閉をテストから操る WebSocket。close() の通知は本物と同じく遅れて届く */
class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen:    (() => void) | null = null;
  onclose:   (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(s: string): void { this.sent.push(s); }
  open(): void { this.readyState = 1; this.onopen?.(); }
  close(): void { this.readyState = 3; setTimeout(() => this.onclose?.(), 0); }
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;
const types = (s: FakeSocket) => s.sent.map(m => (JSON.parse(m) as { type: string }).type);

const HOOKS: [string, () => { isConnected: boolean }, string[]][] = [
  ['useGameState', () => useGameState('ws://x', 'r1'), ['join_room', 'participant_codes_request']],
  ['useLobby',     () => useLobby('ws://x'),           ['list_rooms']],
];

describe.each(HOOKS)('%s の接続', (_name, hook, greeting) => {
  it('繋がると最初のメッセージを送り、切れたら2秒後に繋ぎ直して送り直す', () => {
    const { result } = renderHook(hook);
    act(() => last().open());
    expect(result.current.isConnected).toBe(true);
    expect(types(last())).toEqual(greeting);

    act(() => { last().close(); vi.advanceTimersByTime(0); });
    expect(result.current.isConnected).toBe(false);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(FakeSocket.all).toHaveLength(2);
    act(() => last().open());
    expect(types(last())).toEqual(greeting);
  });

  it('画面を閉じたあとは繋ぎ直さない', () => {
    const { unmount } = renderHook(hook);
    act(() => last().open());
    unmount();
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.all).toHaveLength(1);
  });
});

it('部屋が変わると、新しい部屋へ入り直す', () => {
  const { result, rerender } = renderHook(({ room }) => useGameState('ws://x', room), { initialProps: { room: 'a' } });
  act(() => last().open());
  rerender({ room: 'b' });
  act(() => { last().open(); vi.advanceTimersByTime(10_000); });
  expect(FakeSocket.all).toHaveLength(2);
  expect(last().sent[0]).toContain('"roomId":"b"');
  expect(result.current.isConnected).toBe(true);
});
