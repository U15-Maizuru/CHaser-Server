import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ResolvedParticipant, TournamentFormat, TournamentStatePayload } from '@u15/ws-types';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { OpeningScreen, rowStepMs, stepAt } from './OpeningScreen';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function person(i: number, extra: Partial<ResolvedParticipant> = {}): ResolvedParticipant {
  return {
    id: `p${i}`, name: `選手${i}`, seed: i,
    programCatalogId: null, builtinCpu: true, programName: '内蔵CPU', ...extra,
  };
}

function state(format: TournamentFormat, participants: ResolvedParticipant[]): TournamentStatePayload {
  return {
    tournamentId: 'cup', name: 'テスト杯', ruleSet: 'maizuru',
    match: { doubleMode: false }, stage: stageRulesFor(format),
    participants, matches: [], standings: null, groups: null, qualifiers: null,
    qualifierCandidates: null, stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [],
    qualifiersConfirmed: false,
    displayView: 'opening', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
  };
}

const step = () => screen.getByTestId('opening').dataset.step;
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('OpeningScreen', () => {
  it('運営が流すまでは静止画のまま動かない', () => {
    const people = [1, 2, 3, 4].map(i => person(i));
    render(<OpeningScreen state={state('single-elimination', people)} displayTitle="U15 大会" />);
    expect(step()).toBe('still');
    expect(screen.getByText('テスト杯')).toBeInTheDocument();
    expect(screen.getByText('まもなく開幕')).toBeInTheDocument();
    advance(60_000);
    expect(step()).toBe('still');
  });

  it('流すと タイトル → 参加者一覧 と進み、参加者一覧のまま止まる', () => {
    const people = [1, 2, 3, 4].map(i => person(i));
    const base = state('single-elimination', people);
    const { rerender } = render(<OpeningScreen state={base} displayTitle="U15 大会" />);

    rerender(<OpeningScreen state={{ ...base, openingStartedAt: Date.now() }} displayTitle="U15 大会" />);
    expect(step()).toBe('title');
    advance(3500);
    expect(step()).toBe('entry');
    expect(screen.getByText('参加者一覧')).toBeInTheDocument();
    for (const p of people) expect(screen.getByText(p.name)).toBeInTheDocument();
    advance(600_000);
    expect(step()).toBe('entry');

    // 出し直す (null に戻る) と静止画へ
    rerender(<OpeningScreen state={base} displayTitle="U15 大会" />);
    expect(step()).toBe('still');
  });

  it('流し終えたあとに観戦画面を開いたときは、参加者一覧から出す', () => {
    const people = [1, 2, 3, 4].map(i => person(i));
    const s = { ...state('single-elimination', people), openingStartedAt: Date.now() - 600_000 };
    render(<OpeningScreen state={s} displayTitle="U15 大会" />);
    expect(step()).toBe('entry');
  });

  it('出場者がいなければタイトルのまま止まる', () => {
    // 運営BOT はエントリーではないので数えない
    const people = [person(1, { name: '運営BOT', isBot: true })];
    const s = { ...state('bot-then-bracket', people), openingStartedAt: Date.now() - 600_000 };
    render(<OpeningScreen state={s} displayTitle="U15 大会" />);
    expect(step()).toBe('title');
    expect(stepAt(600_000, false)).toBe('title');
  });

  it('参加者一覧を1行ずつ出す間隔は、大人数でも出し切るまでの時間に上限がある', () => {
    expect(rowStepMs(1)).toBe(0);
    expect(rowStepMs(8)).toBe(110);
    expect(rowStepMs(64) * 63).toBeLessThanOrEqual(2800);
  });
});
