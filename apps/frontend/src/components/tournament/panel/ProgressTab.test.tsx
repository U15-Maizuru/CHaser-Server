import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type {
  ResolvedParticipant, TournamentMatch, TournamentStatePayload,
} from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { ProgressTab, replayGames } from './ProgressTab';

// 試合一覧は**運営の作業リスト**。不戦の枠は対戦ではないので、ここには出さない。
// (人数の都合で表の形を保つためだけに存在する枠で、運営がすることは何も無い。
//  結果CSVのほうは記録なので「誰が不戦勝で上がったか」を残す — 役割が違う)

const participant = (id: string, seed: number): ResolvedParticipant => ({
  id, name: id.toUpperCase(), seed,
  programCatalogId: null, builtinCpu: true, programName: '内蔵CPU',
});

const match = (over: Partial<TournamentMatch>): TournamentMatch => ({
  id: 'X', stage: 0, label: '準々決勝 第1試合', order: 0, no: 1,
  slotA: { kind: 'participant', participantId: 'p1' },
  slotB: { kind: 'participant', participantId: 'p2' },
  resolvedA: 'p1', resolvedB: 'p2', byeA: false, byeB: false,
  status: 'ready',
  ...over,
});

/** 実戦1つ + 不戦2つ (5人トーナメントの1回戦にあたる形) */
function state(): TournamentStatePayload {
  return {
    tournamentId: 'cup', name: 'テスト杯', ruleSet: 'maizuru',
    match: { doubleMode: false },
    stage: stageRulesFor('single-elimination'),
    participants: [1, 2, 3, 4].map(i => participant(`p${i}`, i)),
    matches: [
      match({ id: 'QF1', label: '準々決勝 第1試合', order: 0, no: 1 }),
      match({
        id: 'QF2', label: '準々決勝', order: 1, no: 2,
        slotB: { kind: 'bye' }, resolvedB: null, byeB: true, status: 'done',
      }),
      match({
        id: 'QF3', label: '準々決勝', order: 2, no: 3,
        slotA: { kind: 'bye' }, resolvedA: null, byeA: true, status: 'done',
      }),
    ],
    standings: null, groups: null, qualifiers: null, qualifierCandidates: null,
    qualifiersConfirmed: false,
    displayView: 'auto', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [],
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
  };
}

const commands = {
  reopenMatch: vi.fn(), setMatchMap: vi.fn(), swapSides: vi.fn(),
} as unknown as TournamentCommands;

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('ProgressTab — 試合一覧', () => {
  it('不戦の枠は一覧に出さない', () => {
    render(<ProgressTab state={state()} commands={commands} />);
    expect(screen.getAllByText('準々決勝 第1試合')).not.toHaveLength(0);
    // 不戦の枠は回戦名だけのラベルを持つが、そもそも行が出ない
    expect(screen.queryByText('準々決勝')).toBeNull();
  });

  it('完了カウントにも不戦を数えない', () => {
    render(<ProgressTab state={state()} commands={commands} />);
    // 不戦2つは done だが、対戦は1つも終わっていない
    expect(screen.getByText('試合 (0/1 完了)')).toBeTruthy();
  });
});

describe('ProgressTab — 試合カードのリプレイボタン', () => {
  const game = (round: 0 | 1, replayFile?: string) => ({
    round, winner: 0, reason: 0, scores: [1, 0], remainingTurns: 0,
    strikeBonus: [0, 0], sweepBonus: [0, 0], playerNames: ['A', 'B'],
    ...(replayFile ? { replayFile } : {}),
  }) as never;

  const done = (games: unknown[]) => match({
    status: 'done',
    result: { roundResults: games as never, set: null, decidedBy: 'wins', winnerSide: 0, capturedAt: 1 },
  });

  const withMatch = (m: TournamentMatch): TournamentStatePayload =>
    ({ ...state(), matches: [m] });

  it('1ゲーム制は「リプレイ」。押すとそのファイルを開く', () => {
    const open = vi.fn();
    render(<ProgressTab state={withMatch(done([game(0, 'r0.json')]))} commands={commands}
      replay={{ open, disabled: false }} />);
    fireEvent.click(screen.getByText('▶ リプレイ'));
    expect(open).toHaveBeenCalledWith('r0.json');
  });

  it('2ゲーム制はゲームごとに出す', () => {
    const open = vi.fn();
    render(<ProgressTab state={withMatch(done([game(0, 'r0.json'), game(1, 'r1.json')]))}
      commands={commands} replay={{ open, disabled: false }} />);
    fireEvent.click(screen.getByText('▶ 第2ゲーム'));
    expect(open).toHaveBeenCalledWith('r1.json');
    expect(screen.getByText('▶ 第1ゲーム')).toBeTruthy();
  });

  it('リプレイが無いゲーム (記録できなかった・機能より前) にはボタンを出さない', () => {
    render(<ProgressTab state={withMatch(done([game(0)]))} commands={commands}
      replay={{ open: vi.fn(), disabled: false }} />);
    expect(screen.queryByText(/▶/)).toBeNull();
  });

  it('対戦中は押せない', () => {
    const open = vi.fn();
    render(<ProgressTab state={withMatch(done([game(0, 'r0.json')]))} commands={commands}
      replay={{ open, disabled: true }} />);
    fireEvent.click(screen.getByText('▶ リプレイ'));
    expect(open).not.toHaveBeenCalled();
  });

  it('replay を渡さなければ (リプレイを開けない画面では) ボタンを出さない', () => {
    render(<ProgressTab state={withMatch(done([game(0, 'r0.json')]))} commands={commands} />);
    expect(screen.queryByText(/▶/)).toBeNull();
  });

  it('replayGames: リプレイのあるゲームだけを、並び順で番号を振って返す', () => {
    expect(replayGames(done([game(0, 'a.json'), game(1)])).map(g => g.label)).toEqual(['第1ゲーム']);
    expect(replayGames(match({})).length).toBe(0);
  });
});
