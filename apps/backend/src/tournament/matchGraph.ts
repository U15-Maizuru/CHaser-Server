// 大会定義から試合グラフを組み立て、group-rank の枠を解決する文脈を作る。
// 保存済みの運営の判断 (decisions) のうち、今の定義と噛み合わなくなったものを捨てるのもここ。

import type { LeaguePoints, OperatorDecisions, TournamentDefinition, TournamentMatch } from '@u15/ws-types';
import {
  DEFAULT_LEAGUE_POINTS, advancePerGroupOf, hasQualifying, leagueRulesOf, ruleSetOf, orderBySeed,
} from '@u15/ws-types';
import { buildBracket } from './bracket.js';
import { buildLeague } from './league.js';
import { buildBotStage } from './botStage.js';
import { assignGroups, buildGroupStage } from './groupStage.js';
import { resolveMatches, type ResolveContext } from './progress.js';
import { qualifierKey } from './qualifiers.js';
import { type StandingsRankBy } from './standings.js';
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
  const fresh = contextOf(def, {}, [], false);
  // 決勝トーナメントの先攻/後攻は、1ゲーム制のときだけ大会ごとに決定的なコイントスで決める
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
    case 'group-then-bracket': {
      const built = buildGroupStage(def.participants, {
        groupCount:        stage.groupCount,
        advancePerGroup:   stage.advancePerGroup,
        doubleRoundRobin:  stage.league.doubleRoundRobin,
        thirdPlaceMatch:   stage.thirdPlaceMatch,
        balanceGroupSides: !stage.qualifyingDoubleMode,
        bracketSideSeed,
        groupScheduleMode: stage.groupScheduleMode,
      });
      return resolveMatches(built, Date.now(), fresh);
    }
    case 'bot-then-bracket': {
      const built = buildBotStage(def.participants, {
        advanceCount:    stage.advanceCount,
        participantSide: stage.bot.participantSide,
        thirdPlaceMatch: stage.thirdPlaceMatch,
        bracketSideSeed,
      });
      return resolveMatches(built, Date.now(), fresh);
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

// ── group-rank の解決文脈 ──────────────────────────────────────────────────
//
// 「どのリーグに誰がいるか」「勝ち点は何点か」「運営が誰を差し替えたか」の3つ。
// 組み立てをここ1箇所に閉じて、呼ぶ側が文脈を作り分けないようにする
// (作り分けると、片方の経路だけ手動指定が効かないといった事故になる)。

/**
 * その予選グループに属する参加者 id (エントリー順)。予選を持たない形式では空。
 *
 * BOT対戦予選は1グループなので「全参加者が入った配列1つ」を返す。BOT 自身は
 * エントリーではないので入れない — 入れると順位表に BOT の行が立ってしまう。
 */
export function groupsOf(def: TournamentDefinition): string[][] {
  if (def.stage.format === 'bot-then-bracket') {
    return [orderBySeed(def.participants).map(p => p.id)];
  }
  if (def.stage.format !== 'group-then-bracket') return [];
  return assignGroups(def.participants, def.stage.groupCount).map(g => g.map(p => p.id));
}

/**
 * 順位の付け方。予選リーグは公式ルールの勝ち点制、BOT対戦予選はポイント制
 * (舞鶴大会ルールは 'total-points'、交流大会ルールは得点式が違うので 'koryu-bot-score')
 */
export function rankByOf(def: TournamentDefinition): StandingsRankBy {
  if (def.stage.format !== 'bot-then-bracket') return 'league-points';
  return ruleSetOf(def) === 'koryu' ? 'koryu-bot-score' : 'total-points';
}

export function contextOf(
  def: TournamentDefinition,
  overrides: Record<string, string | null>,
  exclusions: readonly string[] = [],
  started = true,
): ResolveContext {
  if (!hasQualifying(def.stage.format)) return { started };
  return {
    groups:              groupsOf(def),
    leaguePoints:        leaguePointsOf(def),
    qualifierOverrides:  overrides,
    rankBy:              rankByOf(def),
    qualifierExclusions: exclusions,
    started,
  };
}

/** 順位表に使う勝ち点。持たない形式 (BOT対戦予選) では既定値でよい (ポイント制で並べるため) */
export function leaguePointsOf(def: TournamentDefinition): LeaguePoints {
  return leagueRulesOf(def.stage)?.points ?? DEFAULT_LEAGUE_POINTS;
}

export function resolveContextOf(loaded: LoadedTournament): ResolveContext {
  const { qualifiers, exclusions } = loaded.state.decisions;
  return contextOf(loaded.def, qualifiers, exclusions, loaded.state.startedAt !== null);
}

/**
 * 今の定義から見て意味を失った手動指定を捨てる。
 *
 * 参加者を入れ替えた・リーグ分けを変えた古い state.json を読んだとき、存在しない人を
 * 指したままにすると armMatch が「参加者が見つかりません」で落ちる — しかも本番の
 * 対戦直前に落ちる。読み込みの時点で黙って落としておく。
 */
export function sanitizeDecisions(
  def: TournamentDefinition, decisions: OperatorDecisions,
): OperatorDecisions {
  const decidedRoundRobinMaps = sanitizeDecidedRoundRobinMaps(def, decisions.decidedRoundRobinMaps);

  if (!hasQualifying(def.stage.format)) {
    return {
      ...decisions, qualifiers: {}, exclusions: [], qualifiersConfirmed: false, decidedRoundRobinMaps,
    };
  }

  const groups = groupsOf(def);
  const ids    = new Set(def.participants.map(p => p.id));

  const qualifiers: Record<string, string | null> = {};
  for (let g = 0; g < groups.length; g++) {
    for (let rank = 1; rank <= advancePerGroupOf(def.stage); rank++) {
      const key = qualifierKey(g, rank);
      const v   = decisions.qualifiers[key];
      if (typeof v === 'string' && groups[g]!.includes(v)) qualifiers[key] = v;
    }
  }

  return {
    ...decisions,
    qualifiers,
    exclusions: decisions.exclusions.filter(id => ids.has(id)),
    decidedRoundRobinMaps,
  };
}

/**
 * group-then-bracket で groupCount が減ったときに孤立した決定値を捨てる。
 * `'*'` (全リーグ共通のランダムマップ) は groupCount に関係なく常に残す。
 */
function sanitizeDecidedRoundRobinMaps(
  def: TournamentDefinition, decided: Record<string, string>,
): Record<string, string> {
  if (def.stage.format !== 'group-then-bracket') return decided;
  const { groupCount } = def.stage;

  const result: Record<string, string> = {};
  for (const [key, catalogId] of Object.entries(decided)) {
    if (key === '*') { result[key] = catalogId; continue; }
    const g = Number(key);
    if (Number.isInteger(g) && g >= 0 && g < groupCount) result[key] = catalogId;
  }
  return result;
}

/** その大会の回戦数。試合グラフから数えるので league (節) でも破綻しない */
export function stageCountOf(matches: TournamentMatch[]): number {
  return matches.reduce((max, m) => Math.max(max, m.stage + 1), 0);
}

/** 運営BOT の表示名。未指定なら既定名 */
export function botDisplayName(bot: { name: string | null }): string {
  return bot.name ?? '運営BOT';
}
