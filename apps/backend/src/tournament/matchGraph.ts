// 大会定義から試合グラフを組み立て、それを解く文脈を作る。

import type { LeaguePoints, TournamentDefinition, TournamentMatch } from '@u15/ws-types';
import { DEFAULT_LEAGUE_POINTS, leagueRulesOf } from '@u15/ws-types';
import { buildBracket } from './bracket.js';
import { buildLeague } from './league.js';
import { resolveMatches, type ResolveContext } from './progress.js';
import type { LoadedTournament } from './TournamentStore.js';

// ── 試合グラフの構築 ────────────────────────────────────────────────────────

/**
 * 定義から試合グラフを組み立てる。**まだ運営を開始していない状態**で返す
 * (bye の不戦勝を確定させない — `TournamentState.startedAt` / `ResolveContext.started`)。
 * 開始のタイミングで確定させるのは `TournamentOrchestrator.bind`。
 */
export function buildMatches(def: TournamentDefinition): TournamentMatch[] {
  const stage = def.stage;
  // 全形式でこの1つを使う。started: false が「まだ運営を開始していない」を表す
  const fresh: ResolveContext = { started: false };
  // トーナメントの先攻/後攻は、1ゲーム制のときだけ大会ごとに決定的なコイントスで決める
  // (2ゲーム制は今まで通り無変更。第2ゲームで自動的に先後が入れ替わるため元々問題にならない)
  const bracketSideSeed = def.match.doubleMode ? undefined : def.id;

  switch (stage.format) {
    case 'league': {
      const opts: Parameters<typeof buildLeague>[1] = {
        doubleRoundRobin: stage.league.doubleRoundRobin,
        balanceSides:     !def.match.doubleMode,
      };
      if (def.schedule?.pairs) opts.pairs = def.schedule.pairs;
      return resolveMatches(buildLeague(def.participants, opts), Date.now(), fresh);
    }
    case 'single-elimination': {
      const opts: Parameters<typeof buildBracket>[1] = {
        thirdPlaceMatch: stage.thirdPlaceMatch, sideSeed: bracketSideSeed,
      };
      if (def.bracket?.slots) opts.slots = def.bracket.slots;
      return resolveMatches(buildBracket(def.participants, opts), Date.now(), fresh);
    }
  }
}

/** 順位表に使う勝ち点。持たない形式では既定値でよい (順位表を作らないため) */
export function leaguePointsOf(def: TournamentDefinition): LeaguePoints {
  return leagueRulesOf(def.stage)?.points ?? DEFAULT_LEAGUE_POINTS;
}

export function resolveContextOf(loaded: LoadedTournament): ResolveContext {
  return { started: loaded.state.startedAt !== null };
}

/** その大会の回戦数。試合グラフから数えるので league (節) でも破綻しない */
export function stageCountOf(matches: TournamentMatch[]): number {
  return matches.reduce((max, m) => Math.max(max, m.stage + 1), 0);
}
