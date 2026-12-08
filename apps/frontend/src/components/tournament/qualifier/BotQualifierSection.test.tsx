import { afterEach, describe, expect, it, vi } from 'vitest';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type {
  StageRules,
  QualifierCandidate, ResolvedParticipant, RuleSet, TournamentStatePayload,
} from '@u15/ws-types';
import { BotQualifierSection } from './BotQualifierSection';

// 決勝進出者の「最終決定確認リスト」。要点は3つ:
//   ① ボーダーが同点なら定員より多く並び、その旨を出す
//   ② 人数が合うまで確定させない
//   ③ 削除は取り消せる (行はリストに残る)

afterEach(() => cleanup());

const participants: ResolvedParticipant[] = ['A', 'B', 'C', 'D', 'E'].map((name, i) => ({
  id: `p${i + 1}`, name, seed: i + 1,
  programCatalogId: null, builtinCpu: true, programName: '内蔵CPU',
}));

function candidate(
  id: string, rank: number, opts: Partial<QualifierCandidate> = {},
): QualifierCandidate {
  return {
    participantId: id, rank, totalPoints: 100, strikePoints: 0, itemPoints: 100,
    items: 100, remainingTurns: 0,
    excluded: false, onBorder: false, ...opts,
  };
}

function state(
  candidates: QualifierCandidate[], confirmed = false, ruleSet: RuleSet = 'maizuru',
): TournamentStatePayload {
  return {
    tournamentId: 'cup', name: 'BOT予選杯', ruleSet,
    match: { doubleMode: false },
    stage: { ...stageRulesFor('bot-then-bracket'), advanceCount: 2 } as StageRules,
    participants,
    matches: [],
    standings: null, groups: null, qualifiers: null,
    qualifierCandidates: candidates,
    qualifiersConfirmed: confirmed,
    stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [],
    displayView: 'auto', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
  };
}

describe('BotQualifierSection', () => {
  it('予選が終わるまでは確認リストを出さない', () => {
    render(<BotQualifierSection state={state([])} onExclude={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByTestId('bot-qualifier-waiting')).toBeInTheDocument();
    expect(screen.queryByText('この決勝進出者で確定 ▶')).not.toBeInTheDocument();
  });

  it('定員ちょうどならそのまま確定できる', () => {
    const onConfirm = vi.fn();
    render(
      <BotQualifierSection
        state={state([candidate('p1', 1), candidate('p2', 2)])}
        onExclude={vi.fn()} onConfirm={onConfirm}
      />,
    );
    expect(screen.queryByTestId('bot-qualifier-over')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('この決勝進出者で確定 ▶'));
    expect(onConfirm).toHaveBeenCalledWith(true);
  });

  it('ボーダー同点で定員を超えていたら、あと何人削るかを出して確定を止める', () => {
    const onConfirm = vi.fn();
    render(
      <BotQualifierSection
        state={state([
          candidate('p1', 1),
          candidate('p2', 2, { onBorder: true }),
          candidate('p3', 2, { onBorder: true }),
        ])}
        onExclude={vi.fn()} onConfirm={onConfirm}
      />,
    );

    expect(screen.getByTestId('bot-qualifier-over').textContent).toContain('あと');
    expect(screen.getAllByText('同点')).toHaveLength(2);

    const btn = screen.getByText('この決勝進出者で確定 ▶');
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('削除ボタンで excluded を立てる', () => {
    const onExclude = vi.fn();
    render(
      <BotQualifierSection
        state={state([candidate('p1', 1), candidate('p2', 2)])}
        onExclude={onExclude} onConfirm={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText('B を削除'));
    expect(onExclude).toHaveBeenCalledWith('p2', true);
  });

  it('削除済みの行は残り、「戻す」で取り消せる', () => {
    const onExclude = vi.fn();
    render(
      <BotQualifierSection
        state={state([
          candidate('p1', 1), candidate('p3', 3),
          candidate('p2', 2, { excluded: true }),
        ])}
        onExclude={onExclude} onConfirm={vi.fn()}
      />,
    );

    // 削除済みも行としては見える (取り消せるように)
    expect(screen.getByText('B')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('B を戻す'));
    expect(onExclude).toHaveBeenCalledWith('p2', false);
  });

  it('同点の内訳 (一撃 / アイテム) を出す', () => {
    render(
      <BotQualifierSection
        state={state([
          candidate('p1', 1, { totalPoints: 150, strikePoints: 50, itemPoints: 100 }),
          candidate('p2', 2, { totalPoints: 150, strikePoints: 0,  itemPoints: 100 }),
        ])}
        onExclude={vi.fn()} onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByText('一撃')).toBeInTheDocument();
    expect(screen.getByText('50')).toBeInTheDocument();
  });

  it('交流大会ルールでは得点の内訳としてアイテム数・残りターン数を出す (一撃/アイテムポイントは出さない)', () => {
    render(
      <BotQualifierSection
        state={state([
          candidate('p1', 1, { totalPoints: 27, items: 5, remainingTurns: 12 }),
          candidate('p2', 2, { totalPoints: -3, items: 3, remainingTurns: 12 }),
        ], false, 'koryu')}
        onExclude={vi.fn()} onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByText('得点')).toBeInTheDocument();
    expect(screen.getByText('アイテム数')).toBeInTheDocument();
    expect(screen.getByText('残りターン')).toBeInTheDocument();
    expect(screen.queryByText('一撃')).not.toBeInTheDocument();
    expect(screen.getByText('27')).toBeInTheDocument();
    expect(screen.getByText('-3')).toBeInTheDocument();
    expect(screen.getAllByText('12')).toHaveLength(2);
  });

  it('確定済みなら取り消しだけを出す', () => {
    const onConfirm = vi.fn();
    render(
      <BotQualifierSection
        state={state([candidate('p1', 1), candidate('p2', 2)], true)}
        onExclude={vi.fn()} onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByText('確定を取り消す'));
    expect(onConfirm).toHaveBeenCalledWith(false);
  });
});
