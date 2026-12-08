import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NO_ANNOUNCEMENT } from '@u15/ws-types';
import type { AnnouncementState, TournamentFormat, TournamentStatePayload } from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { DisplayTab, displayPinned } from './DisplayTab';

// 観戦画面の表示を切り替える専用タブ。ボタンが正しいコマンドを送ることと、形式ごとに
// 意味のある選択肢だけが並ぶこと、指定中の印が出ることを見る。

afterEach(() => cleanup());

function state(
  format: TournamentFormat, over: Partial<TournamentStatePayload> = {},
): TournamentStatePayload {
  return {
    tournamentId: 'cup', name: 'テスト杯',
    match: { doubleMode: false }, stage: stageRulesFor(format),
    participants: [], matches: [], standings: null, groups: null, qualifiers: null,
    stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [],
    qualifiersConfirmed: false,
    displayView: 'auto', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
    ...over,
  };
}

function setup(s: TournamentStatePayload, announcement: AnnouncementState = NO_ANNOUNCEMENT) {
  const commands = {
    setDisplayView: vi.fn(), setBracketView: vi.fn(),
  } as unknown as TournamentCommands;
  render(
    <DisplayTab state={s} commands={commands} announcement={announcement} setAnnouncement={vi.fn()} />,
  );
  return commands;
}

const button = (name: string) => screen.getByRole('button', { name });

describe('DisplayTab — 選択肢は形式に合うものだけ', () => {
  it('トーナメント: 進行 / オープニング / 参加者一覧 と トーナメントの型', () => {
    setup(state('single-elimination'));
    expect(button('進行に合わせる')).toBeTruthy();
    expect(button('オープニング')).toBeTruthy();
    expect(button('参加者一覧')).toBeTruthy();
    expect(button('準々決勝〜決勝')).toBeTruthy();
  });

  it('リーグ戦: 表の見せ方の節そのものが無い (切り出す表が無い)', () => {
    setup(state('league'));
    expect(screen.queryByText('表の見せ方')).toBeNull();
    expect(button('参加者一覧')).toBeTruthy();
  });
});

describe('DisplayTab — 操作', () => {
  it('ボタンが対応するコマンドを送る', () => {
    const c = setup(state('single-elimination'));
    fireEvent.click(button('参加者一覧'));
    fireEvent.click(button('左ブロック'));
    expect(c.setDisplayView).toHaveBeenCalledWith('participants');
    expect(c.setBracketView).toHaveBeenCalledWith('left');
  });

  it('「自動に戻す」はトーナメントの型を自動に戻す', () => {
    const c = setup(state('single-elimination', { bracketView: 'quarter' }));
    fireEvent.click(button('自動に戻す'));
    expect(c.setBracketView).toHaveBeenCalledWith('auto');
  });
});

describe('DisplayTab — 指定中の印', () => {
  it('何も指定していなければ「指定中」も「戻す」も出ない', () => {
    setup(state('single-elimination'));
    expect(screen.queryByText('指定中')).toBeNull();
    expect(screen.queryByRole('button', { name: '自動に戻す' })).toBeNull();
  });

  it('画面を指定していると、その節に「指定中」が出る', () => {
    setup(state('single-elimination', { displayView: 'participants' }));
    const section = screen.getByText('観戦画面の内容').closest('div')!.parentElement!;
    expect(within(section).getByText('指定中')).toBeTruthy();
  });

  it('表の見せ方を指定していると、その節に「指定中」と戻すボタンが出る', () => {
    setup(state('single-elimination', { bracketView: 'quarter' }));
    expect(screen.getByText('指定中')).toBeTruthy();
    expect(button('自動に戻す')).toBeTruthy();
  });
});

describe('displayPinned (タブの見出しの印)', () => {
  const s = state('single-elimination');
  it('何も指定していなければ false', () => {
    expect(displayPinned(s, NO_ANNOUNCEMENT)).toBe(false);
  });
  it.each([
    ['画面', { displayView: 'participants' as const }],
    ['トーナメント', { bracketView: 'left' as const }],
  ])('%sを指定していれば true', (_n, over) => {
    expect(displayPinned({ ...s, ...over }, NO_ANNOUNCEMENT)).toBe(true);
  });
  it('アナウンスを出していれば true', () => {
    expect(displayPinned(s, { ...NO_ANNOUNCEMENT, visible: true })).toBe(true);
  });
});
