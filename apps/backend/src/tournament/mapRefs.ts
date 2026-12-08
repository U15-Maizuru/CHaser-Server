import type { MapPlan, StageRules, TournamentDefinition, TournamentState } from '@u15/ws-types';

// 大会が握っているマップライブラリの ID を、すべて拾う・付け替える。
//
// マップの ID は PC ごとに採番される (mapCatalog は randomUUID) ので、別の PC へ大会を
// 持って行くときは「実体を同梱し、移動先で登録して、新しい ID へ付け替える」ことになる。
// 付け替え漏れがあると、その試合だけ黙って既定のマップで行われてしまう
// (見つからない ID は黙って無視される決まり — definition.ts)。
//
// **ID を持つ場所をここ1か所に集める。** 書き出し (拾う) と取り込み (付け替える) で
// 同じ一覧を使わないと、片方だけ新しい場所を知らずに漏れる。
//
//   定義 (tournament.json)
//     stage.map.catalogId / stage.map.bracketStages[]
//     stage.groupMaps[]      … group-then-bracket。'random' は ID ではない
//     stage.bot.map          … bot-then-bracket
//   進行状態 (state.json)
//     decisions.stageMaps / matchMaps / decidedRoundRobinMaps の値
//     matches[].rematchMapCatalogId

type Rewrite = (id: string) => string;

const RANDOM = 'random';

function rewriteNullable(v: string | null, fn: Rewrite): string | null {
  return v === null ? null : fn(v);
}

function rewritePlan(plan: MapPlan, fn: Rewrite): MapPlan {
  return {
    ...plan,
    catalogId:     rewriteNullable(plan.catalogId, fn),
    bracketStages: plan.bracketStages.map(id => rewriteNullable(id, fn)),
  };
}

function mapValues<T>(rec: Record<string, T>, f: (v: T) => T): Record<string, T> {
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, f(v)]));
}

/** 定義の中のマップ ID を fn で付け替えた複製を返す */
export function rewriteDefinitionMapIds(def: TournamentDefinition, fn: Rewrite): TournamentDefinition {
  const stage = def.stage;
  const map   = rewritePlan(stage.map, fn);

  let next: StageRules;
  switch (stage.format) {
    case 'group-then-bracket':
      next = {
        ...stage, map,
        groupMaps: stage.groupMaps.map(id => (id === null || id === RANDOM ? id : fn(id))),
      };
      break;
    case 'bot-then-bracket':
      next = { ...stage, map, bot: { ...stage.bot, map: rewriteNullable(stage.bot.map, fn) } };
      break;
    default:
      next = { ...stage, map };
  }
  return { ...def, stage: next };
}

/** 進行状態の中のマップ ID を fn で付け替えた複製を返す */
export function rewriteStateMapIds(state: TournamentState, fn: Rewrite): TournamentState {
  const d = state.decisions;
  return {
    ...state,
    decisions: {
      ...d,
      stageMaps:             mapValues(d.stageMaps, v => rewriteNullable(v, fn)),
      matchMaps:             mapValues(d.matchMaps, fn),
      decidedRoundRobinMaps: mapValues(d.decidedRoundRobinMaps, fn),
    },
    matches: state.matches.map(m =>
      m.rematchMapCatalogId === undefined ? m : { ...m, rematchMapCatalogId: fn(m.rematchMapCatalogId) }),
  };
}

/** 大会が参照しているマップ ID を、出現順・重複なしで返す */
export function collectMapIds(def: TournamentDefinition, state: TournamentState | null): string[] {
  const seen = new Set<string>();
  const note = (id: string): string => { seen.add(id); return id; };
  rewriteDefinitionMapIds(def, note);
  if (state) rewriteStateMapIds(state, note);
  return [...seen];
}
