// 回戦・試合ごとに使うマップの決め方と、運営が観戦画面に映すマップの案内。
//
// 解決順は「試合の再試合指定 → 運営中の差し替え → 定義の回戦指定 → 大会全体の固定マップ」。
// 定義 (tournament.json) は配布物なので運営中は書き換えず、差し替えは state.json 側に持つ
// (プログラムの割り当て = programs と同じ二層構造)。

import type { TournamentMatch, TournamentMapGuide } from '@u15/ws-types';
import {
  compareByPlayOrder, groupLabel, groupStageCount, isByeMatch, isConsolationMatch, nextReadyMatch,
  isLeaguePointsMatch, stageLabel,
} from '@u15/ws-types';
import type { LoadedTournament } from './TournamentStore.js';
import { stageCountOf } from './matchGraph.js';

/**
 * 回戦ごとの実効マップ (index = stage)。null は「大会の設定に従う」。
 *
 * **index は予選と決勝を通した stage 番号で統一する。** 運営中の差し替え
 * (decisions.stageMaps) も mapForStage への引数もこの番号なので、ここで index 空間を
 * 分けると必ずズレる。予選の節ぶんのゲタを当てるのは、定義側 (MapPlan.bracketStages) の
 * 読み出しだけ — 作成画面は決勝トーナメントの回戦しか出さないので決勝T相対で書かれている。
 */
export function resolveStageMaps(loaded: LoadedTournament): (string | null)[] {
  const { def, state } = loaded;
  const count     = stageCountOf(state.matches);
  const authored  = def.stage.map.bracketStages;
  const overrides = state.decisions.stageMaps;
  const offset    = groupStageCount(state.matches);
  const botMap    = def.stage.format === 'bot-then-bracket' ? def.stage.bot.map : null;

  return Array.from({ length: count }, (_, stage) => {
    const o = overrides[String(stage)];
    if (o !== undefined) return o;
    const authoredIndex = stage - offset;
    // 予選の節。BOT対戦予選だけは「全参加者が同じマップで戦う」ための専用指定を持つ
    if (authoredIndex < 0) return botMap;
    return authored[authoredIndex] ?? null;
  });
}

/**
 * stage ごとの表示名 (index = stage)。節数の算出を frontend に二重定義しないよう、
 * 試合グラフから組み立てて配信ペイロードに載せる。
 */
export function stageLabelsOf(loaded: LoadedTournament): string[] {
  const { matches } = loaded.state;
  const stageRules = loaded.def.stage;
  const format = stageRules.format;
  const count  = stageCountOf(matches);

  // リーグは勝ち上がりが無いので、stage は回戦ではなく節
  if (format === 'league') {
    return Array.from({ length: count }, (_, stage) => `第${stage + 1}節`);
  }

  const offset = groupStageCount(matches);
  const bracketStages = count - offset;

  // 予選リーグの「順次進行」では、stage 番号がリーグごとに連結されている
  // (groupStage.ts) ので「予選 第N節」の通し番号だとリーグ2つめ以降がズレて見える。
  // その stage を持つ試合から所属リーグを引き、リーグ内の相対節番号を出す
  const qualifyingLabel = (stage: number): string => {
    if (format === 'bot-then-bracket') return 'BOT対戦予選';
    if (format === 'group-then-bracket' && stageRules.groupScheduleMode === 'sequential') {
      const group = matches.find(m => m.stage === stage && m.group !== undefined)?.group;
      if (group !== undefined) {
        const groupStart = matches
          .filter(m => m.group === group)
          .reduce((min, m) => Math.min(min, m.stage), Number.POSITIVE_INFINITY);
        return `${groupLabel(group)}リーグ 第${stage - groupStart + 1}節`;
      }
    }
    return `予選 第${stage + 1}節`;
  };

  return Array.from({ length: count }, (_, stage) => (
    stage >= offset ? stageLabel(stage - offset, bracketStages) : qualifyingLabel(stage)
  ));
}

/** その回戦のマップ (再試合の指定を除いた実効値)。null ならランダム生成のまま */
export function mapForStage(loaded: LoadedTournament, stage: number): string | null {
  return resolveStageMaps(loaded)[stage] ?? loaded.def.stage.map.catalogId;
}

/**
 * その試合で実際に使うマップ。null ならランダム生成のまま。
 *
 * 解決順は「再試合の指定 → 試合ごとの差し替え (3位決定戦のみ) → 回戦ごとのマップ」。
 * 3位決定戦は決勝と同じ stage を共有するので、回戦ごとの指定だけでは両者を書き分けられない。
 */
export function mapForMatch(loaded: LoadedTournament, match: TournamentMatch): string | null {
  const matchOverride = loaded.state.decisions.matchMaps[match.id];
  return match.rematchMapCatalogId ?? matchOverride ?? mapForStage(loaded, match.stage);
}

/**
 * 3位決定戦の実効マップ (差し替えの指定を除く)。3位決定戦を持たない大会では null。
 * 設定画面がここだけ別マップを選べるようにするための解決値
 * (回戦ごとの指定 = 決勝と同じマップ、を上書きしているかどうかは呼び出し側が見ればよい)。
 *
 * **`id === 'THIRD'` の決め打ちにしない。** 試合を敗者戦かどうかで見分ける
 * `isConsolationMatch` が既にある (matchCommands.setMatchMap の検証・frontend の表彰台
 * 導出でも使っている) ので、そちらに合わせて id の綴りに依存しないようにする。
 */
export function mapForThirdPlace(loaded: LoadedTournament): string | null {
  const third = loaded.state.matches.find(isConsolationMatch);
  if (!third) return null;
  return loaded.state.decisions.matchMaps[third.id] ?? mapForStage(loaded, third.stage);
}

// ── 総当たり (league / 予選リーグ) のマップ ─────────────────────────────────
//
// 上の「回戦ごとのマップ」とは別軸。あちらはトーナメント表の回戦専用で、予選の節には
// 触れない設計のまま (group-then-bracket の予選 stage は resolveStageMaps が常に null を
// 返す)。総当たりは「対戦カードごとに条件が変わってはいけない」ので、mapForStage/mapForMatch
// のような stage 単位ではなく、常にリーグ単位 (group) で解決する。

export type RoundRobinMapPlan =
  | { kind: 'fixed';  catalogId: string }
  | { kind: 'random'; decisionKey: string };

/**
 * 総当たり試合の実効マップ方針。対象外の試合 (勝ち上がり・BOT対戦予選) は null
 * (呼び出し側は null なら従来どおり mapForMatch/generateRandomMap に任せる)。
 *
 * `kind: 'random'` はまだ何も決まっていない、という意味。`decisionKey` はその状態を
 * `state.decisions.decidedRoundRobinMaps` に保存するときのキーで、初回に生成したマップを
 * 使い回すための手がかり (`matchCommands.resolveRandomRoundRobinMap` が使う)。
 */
export function roundRobinMapPlanFor(
  loaded: LoadedTournament, match: TournamentMatch,
): RoundRobinMapPlan | null {
  const { def } = loaded;
  if (!isLeaguePointsMatch(def.stage.format, match)) return null;

  if (def.stage.format === 'group-then-bracket' && match.group !== undefined) {
    const perGroup = def.stage.groupMaps[match.group] ?? null;
    if (perGroup === 'random') return { kind: 'random', decisionKey: String(match.group) };
    if (typeof perGroup === 'string') return { kind: 'fixed', catalogId: perGroup };
    // null → 大会全体の設定に従う (下へ)
  }
  const globalFixed = def.stage.map.catalogId;
  if (globalFixed) return { kind: 'fixed', catalogId: globalFixed };
  return { kind: 'random', decisionKey: '*' };
}

/**
 * その試合のマップの見込み。固定なら catalogId、毎回ランダム (まだ決まっていない) なら null。
 *
 * 解決順は準備時 (matchCommands.applyMapTo) と同じ: 総当たりはリーグ単位の方針
 * (`roundRobinMapPlanFor`、ランダムは決定済みならその catalogId)、それ以外は
 * 再試合の指定 → 試合ごとの差し替え → 回戦ごと → 大会全体 (`mapForMatch`)。
 * **applyMapTo を変えたらここも合わせること** (運営が映したマップと実際に使うマップがずれる)。
 */
function plannedMapOf(loaded: LoadedTournament, match: TournamentMatch): string | null {
  const rr = roundRobinMapPlanFor(loaded, match);
  if (rr) {
    return rr.kind === 'fixed'
      ? rr.catalogId
      : loaded.state.decisions.decidedRoundRobinMaps[rr.decisionKey] ?? null;
  }
  return mapForMatch(loaded, match);
}

/** マップの使い道の見出し (「準決勝」「予選 Aリーグ」「3位決定戦」…) */
function mapUseLabel(loaded: LoadedTournament, match: TournamentMatch, stageLabels: string[]): string {
  const format = loaded.def.stage.format;
  if (format === 'league') return 'リーグ戦';
  if (format === 'group-then-bracket' && match.group !== undefined) return `予選 ${groupLabel(match.group)}リーグ`;
  if (format === 'bot-then-bracket' && match.group !== undefined) return '予選 (BOT対戦)';
  if (isConsolationMatch(match)) return '3位決定戦';
  return stageLabels[match.stage] ?? match.label;
}

/**
 * 運営が観戦画面へ映せるマップの案内を作る。**対象は、まだ終わっていない試合 (不戦を除く)。**
 * 終わった試合のマップを今さら映す場面は無く、一覧が長くなるだけなので外す。
 */
export function buildMapGuide(
  loaded: LoadedTournament, armedMatchId: string | null,
): TournamentMapGuide {
  const stageLabels = stageLabelsOf(loaded);
  const live = [...loaded.state.matches]
    .filter(m => m.status !== 'done' && !isByeMatch(m))
    .sort(compareByPlayOrder);

  const usages: TournamentMapGuide['usages'] = [];
  const randomUses: string[] = [];
  for (const m of live) {
    const label = mapUseLabel(loaded, m, stageLabels);
    const id = plannedMapOf(loaded, m);
    if (id === null) {
      if (!randomUses.includes(label)) randomUses.push(label);
      continue;
    }
    const found = usages.find(u => u.catalogId === id);
    if (!found) usages.push({ catalogId: id, uses: [label] });
    else if (!found.uses.includes(label)) found.uses.push(label);
  }

  // 準備中の試合があればそれ、なければ次に実施する試合
  const armed = armedMatchId ? loaded.state.matches.find(m => m.id === armedMatchId) ?? null : null;
  const target = armed ?? nextReadyMatch(loaded.state.matches);
  return {
    next: target ? { matchLabel: target.label, catalogId: plannedMapOf(loaded, target) } : null,
    usages,
    randomUses,
  };
}
