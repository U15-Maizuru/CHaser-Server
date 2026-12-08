import type {
  GroupStanding, ResolvedParticipant, StandingRow, TournamentMatch, TournamentStatePayload,
} from '@u15/ws-types';
import { stageRulesFor } from './tournamentFixture';

// 予選リーグ + 決勝トーナメントの状態の雛形。A リーグ (3人) と B リーグ (2人) の各1試合と、
// 両リーグの1位が当たる決勝だけを持つ。A リーグ2位は境目の同点 (要確認) にしてある。

export const participants: ResolvedParticipant[] = ['A', 'B', 'C', 'D', 'E'].map((name, i) => ({
  id: `p${i + 1}`, name, seed: i + 1,
  programCatalogId: null, builtinCpu: true, programName: '内蔵CPU',
}));

export function standing(participantId: string, rank: number, tied = false): StandingRow {
  return {
    participantId, played: 1, wins: 0, draws: 0, losses: 0,
    points: 0, totalPoints: 0, itemPoints: 0, strikePoints: 0, sweepPoints: 0,
    items: 0, remainingTurns: 0, rank, tied,
  };
}

export const groups: GroupStanding[] = [
  {
    group: 0, label: 'A', participantIds: ['p1', 'p4', 'p5'],
    standings: [standing('p1', 1), standing('p4', 2), standing('p5', 3)],
  },
  {
    group: 1, label: 'B', participantIds: ['p2', 'p3'],
    standings: [standing('p2', 1), standing('p3', 2)],
  },
];

function groupMatch(group: number, a: string, b: string, done = false): TournamentMatch {
  return {
    id: `G${group + 1}-D1M1`, stage: 0, order: group, label: `${group}リーグ 第1節`, group,
    slotA: { kind: 'participant', participantId: a },
    slotB: { kind: 'participant', participantId: b },
    resolvedA: a, resolvedB: b, byeA: false, byeB: false,
    status: done ? 'done' : 'ready',
    ...(done ? { result: {
      roundResults: [], set: null, decidedBy: 'walkover' as const,
      winnerSide: 0 as const, capturedAt: 1, confirmedAt: 1,
    } } : {}),
  };
}

export const FINAL: TournamentMatch = {
  id: 'FINAL', stage: 1, order: 0, label: '決勝',
  slotA: { kind: 'group-rank', group: 0, rank: 1 },
  slotB: { kind: 'group-rank', group: 1, rank: 1 },
  resolvedA: null, resolvedB: null, byeA: false, byeB: false, status: 'pending',
};

export function groupStageState(
  done = false,
  opts: { confirmed?: boolean; displayView?: TournamentStatePayload['displayView'] } = {},
): TournamentStatePayload {
  const q = (group: number, rank: number, id: string, ambiguous = false) => ({
    group, rank, autoParticipantId: id, manualParticipantId: null, participantId: id,
    tied: ambiguous, ambiguous, pending: !done, bye: false,
  });
  return {
    tournamentId: 'cup', name: '予選あり杯', ruleSet: 'maizuru',
    match: { doubleMode: false },
    stage: stageRulesFor('group-then-bracket'),
    participants,
    matches: [groupMatch(0, 'p1', 'p4', done), groupMatch(1, 'p2', 'p3', done), FINAL],
    standings: null,
    groups,
    qualifiers: [q(0, 1, 'p1'), q(0, 2, 'p4', true), q(1, 1, 'p2'), q(1, 2, 'p3')],
    qualifierCandidates: [],
    qualifiersConfirmed: opts.confirmed ?? false,
    stageMaps: [null, null], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: ['予選 第1節', '決勝'],
    displayView: opts.displayView ?? 'auto', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
  };
}
