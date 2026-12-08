// 運営パネルと観戦画面へ配信する大会の状態を組み立てる。

import type {
  GroupStanding, ParticipantProgram, QualifierCandidate, QualifierSlot, ResolvedParticipant,
  TournamentAutoPlay, TournamentBracketView, TournamentDisplayView, TournamentGroupView,
  TournamentLane, TournamentStatePayload,
} from '@u15/ws-types';
import {
  BOT_PARTICIPANT_ID, advancePerGroupOf, hasQualifying, isGroupStageDone, nameDisplayOf,
  nameLabelOf, ruleSetOf, orderBySeed,
} from '@u15/ws-types';
import { getCatalogEntry } from '../programCatalog.js';
import { computeGroupStandings, computeQualifierCandidates, computeQualifiers } from './qualifiers.js';
import { computeStandings } from './standings.js';
import type { LoadedTournament } from './TournamentStore.js';
import { botDisplayName, groupsOf, leaguePointsOf, rankByOf } from './matchGraph.js';
import { buildMapGuide, mapForThirdPlace, resolveStageMaps, stageLabelsOf } from './stageMaps.js';

/**
 * 配信する参加者一覧。
 *
 * BOT対戦予選では**末尾に運営BOT を合成して足す**。BOT は `def.participants` に居ないので
 * エントリー数・順位表・決勝トーナメントからは自動的に外れるが、試合の slot は普通の
 * participant としてこの id を指す。おかげで armMatch・カード表示・CSV 書き出しは
 * BOT を知らないまま動く。
 */
export function resolveParticipants(loaded: LoadedTournament): ResolvedParticipant[] {
  const resolve = (
    id: string, name: string, program: ParticipantProgram, seed: number,
    affiliation?: string,
    fullName?: string,
  ): ResolvedParticipant => {
    const link  = loaded.state.programs[id];
    const entry = link ? getCatalogEntry(link.catalogId) : undefined;
    const cpu   = program?.kind === 'builtin';
    // 表に出す名前と所属は大会の nameDisplay で決まる。ここで1度だけ計算して配信する
    // (表の側が設定を知らなくてよい。運営BOT は所属も氏名も無いので名前のまま)
    const label = nameLabelOf(
      { name, ...(fullName !== undefined ? { fullName } : {}), ...(affiliation !== undefined ? { affiliation } : {}) },
      nameDisplayOf(loaded.def));
    return {
      id, name, seed,
      ...(affiliation !== undefined ? { affiliation } : {}),
      ...(fullName !== undefined ? { fullName } : {}),
      displayName: label.name,
      ...(label.affiliation !== null ? { displayAffiliation: label.affiliation } : {}),
      programCatalogId: entry?.id ?? null,
      builtinCpu:       cpu,
      programName:      cpu ? '内蔵CPU' : entry?.displayName ?? null,
    };
  };

  const ordered = orderBySeed(loaded.def.participants).map((p, i) => {
    const r = resolve(p.id, p.name, p.program, i + 1, p.affiliation, p.fullName);
    return p.connection ? { ...r, connection: p.connection } : r;
  });

  const botRules = loaded.def.stage.format === 'bot-then-bracket' ? loaded.def.stage.bot : null;
  if (!botRules) return ordered;

  // 運営BOT に所属は無い (エントリーではないので)
  // seed 0 = 選手番号を持たない。BOT は組み合わせ表に載る存在ではない
  const bot = resolve(BOT_PARTICIPANT_ID, botDisplayName(botRules), botRules.program, 0);
  return [...ordered, { ...bot, isBot: true }];
}

/** 予選グループごとの順位表。予選を持たない形式では null */
export function groupStandingsOf(loaded: LoadedTournament): GroupStanding[] | null {
  if (!hasQualifying(loaded.def.stage.format)) return null;
  return computeGroupStandings(
    groupsOf(loaded.def), loaded.state.matches, leaguePointsOf(loaded.def), rankByOf(loaded.def),
  );
}

/** 決勝トーナメントの枠と、そこに入る人。予選を持たない形式では null */
export function qualifiersOf(loaded: LoadedTournament): QualifierSlot[] | null {
  const groups = groupStandingsOf(loaded);
  if (!groups) return null;
  return computeQualifiers(
    groups, loaded.state.matches, advancePerGroupOf(loaded.def.stage),
    loaded.state.decisions.qualifiers, loaded.state.decisions.exclusions,
  );
}

/** 決勝進出者の最終決定確認リスト。予選を持たない形式では null */
function qualifierCandidatesOf(loaded: LoadedTournament): QualifierCandidate[] | null {
  const groups = groupStandingsOf(loaded);
  if (!groups) return null;
  return computeQualifierCandidates(
    groups, loaded.state.matches, advancePerGroupOf(loaded.def.stage),
    loaded.state.decisions.exclusions,
  );
}

/**
 * 決勝進出者が運営に確定されているか。
 *
 * **予選が終わっていない間は必ず false に倒す。** 予選の試合を1つ取り消せば確定も
 * 自動で外れるので、巻き戻しの経路 (reopen / discard / setQualifier / cascade) の
 * すべてでフラグを消して回る必要がなくなる。
 */
export function qualifiersConfirmedOf(loaded: LoadedTournament): boolean {
  if (!hasQualifying(loaded.def.stage.format)) return false;
  return loaded.state.decisions.qualifiersConfirmed && isGroupStageDone(loaded.state.matches);
}

export function buildStatePayload(
  loaded: LoadedTournament, boundRoomId: string, armedMatchId: string | null,
  displayView: TournamentDisplayView = 'auto',
  autoPlay: TournamentAutoPlay = {
    enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null,
  },
  // 並列実行していない大会 (と、レーンを気にしないテスト) のための既定値。
  // 主レーン1本 = bind した部屋そのもの
  lanes: TournamentLane[] = [{ roomId: boundRoomId, primary: true, armedMatchId }],
  bracketView: TournamentBracketView = 'auto',
  groupView: TournamentGroupView = 'auto',
  openingStartedAt: number | null = null,
): TournamentStatePayload {
  const participants = resolveParticipants(loaded);
  return {
    tournamentId: loaded.def.id,
    name:         loaded.def.name,
    ruleSet:      ruleSetOf(loaded.def),
    match:        loaded.def.match,
    stage:        loaded.def.stage,
    participants,
    matches:      loaded.state.matches,
    standings:    loaded.def.stage.format === 'league'
      ? computeStandings(
          participants.map(p => p.id), loaded.state.matches, loaded.def.stage.league.points)
      : null,
    groups:       groupStandingsOf(loaded),
    qualifiers:   qualifiersOf(loaded),
    qualifierCandidates: qualifierCandidatesOf(loaded),
    qualifiersConfirmed: qualifiersConfirmedOf(loaded),
    stageMaps:    resolveStageMaps(loaded),
    thirdPlaceMapId: mapForThirdPlace(loaded),
    mapGuide:     buildMapGuide(loaded, armedMatchId),
    stageLabels:  stageLabelsOf(loaded),
    displayView,
    openingStartedAt,
    bracketView,
    groupView,
    autoPlay,
    lanes,
    armedMatchId,
    boundRoomId,
    updatedAt:    loaded.state.updatedAt,
  };
}
