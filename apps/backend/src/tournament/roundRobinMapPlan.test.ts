import { describe, expect, it } from 'vitest';
import type {
  StageRules, TournamentDefinition, TournamentMatch, TournamentState,
} from '@u15/ws-types';
import { DEFAULT_LEAGUE_POINTS } from '@u15/ws-types';
import { type LoadedTournament } from './TournamentStore.js';
import { roundRobinMapPlanFor } from './stageMaps.js';

// roundRobinMapPlanFor はリーグ戦 (総当たり) の試合のマップ方針を決める純関数。
// 「リーグ内で違うマップを使ってはいけない」という制約のため、対戦カードごとではなく
// 大会全体でしか解決しない。

function match(over: Partial<TournamentMatch> = {}): TournamentMatch {
  return {
    id: 'M1', stage: 0, label: '第1節 第1試合', order: 0,
    slotA: { kind: 'participant', participantId: 'p1' },
    slotB: { kind: 'participant', participantId: 'p2' },
    resolvedA: 'p1', resolvedB: 'p2', byeA: false, byeB: false,
    status: 'ready',
    ...over,
  };
}

function loaded(stage: StageRules): LoadedTournament {
  const def: TournamentDefinition = {
    formatVersion: 1, id: 'cup', name: '大会',
    match: { doubleMode: true }, stage, participants: [],
  };
  return { def, state: {} as TournamentState };
}

const LEAGUE = { points: DEFAULT_LEAGUE_POINTS, doubleRoundRobin: false };

describe('roundRobinMapPlanFor', () => {
  describe('league', () => {
    it('固定マップがあれば fixed', () => {
      const l = loaded({ format: 'league', map: { catalogId: 'cup-map', bracketStages: [] }, league: LEAGUE });
      expect(roundRobinMapPlanFor(l, match())).toEqual({ kind: 'fixed', catalogId: 'cup-map' });
    });

    it('固定マップが無ければ random (大会全体で共有する \'*\')', () => {
      const l = loaded({ format: 'league', map: { catalogId: null, bracketStages: [] }, league: LEAGUE });
      expect(roundRobinMapPlanFor(l, match())).toEqual({ kind: 'random', decisionKey: '*' });
    });
  });

  describe('single-elimination は対象外', () => {
    it('トーナメント (勝ち上がり) の試合は null', () => {
      const l = loaded({ format: 'single-elimination', map: { catalogId: null, bracketStages: [] }, thirdPlaceMatch: false });
      expect(roundRobinMapPlanFor(l, match())).toBeNull();
    });
  });
});
