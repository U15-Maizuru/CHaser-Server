// 運営パネルと観戦画面へ配信する大会の状態を組み立てる。

import type {
  ParticipantProgram, ResolvedParticipant,
  TournamentAutoPlay, TournamentBracketView, TournamentDisplayView,
  TournamentLane, TournamentStatePayload,
} from '@u15/ws-types';
import { nameDisplayOf, nameLabelOf, orderBySeed } from '@u15/ws-types';
import { getCatalogEntry } from '../programCatalog.js';
import { computeStandings } from './standings.js';
import type { LoadedTournament } from './TournamentStore.js';
import { buildMapGuide, mapForThirdPlace, resolveStageMaps, stageLabelsOf } from './stageMaps.js';

/** 配信する参加者一覧 (選手番号順) */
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
    // (表の側が設定を知らなくてよい)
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

  return orderBySeed(loaded.def.participants).map((p, i) => {
    const r = resolve(p.id, p.name, p.program, i + 1, p.affiliation, p.fullName);
    return p.connection ? { ...r, connection: p.connection } : r;
  });
}

export function buildStatePayload(
  loaded: LoadedTournament, boundRoomId: string, armedMatchId: string | null,
  displayView: TournamentDisplayView = 'auto',
  autoPlay: TournamentAutoPlay = {
    enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null,
  },
  // 主レーン1本 = bind した部屋そのもの
  lanes: TournamentLane[] = [{ roomId: boundRoomId, primary: true, armedMatchId }],
  bracketView: TournamentBracketView = 'auto',
  openingStartedAt: number | null = null,
): TournamentStatePayload {
  const participants = resolveParticipants(loaded);
  return {
    tournamentId: loaded.def.id,
    name:         loaded.def.name,
    match:        loaded.def.match,
    stage:        loaded.def.stage,
    participants,
    matches:      loaded.state.matches,
    standings:    loaded.def.stage.format === 'league'
      ? computeStandings(
          participants.map(p => p.id), loaded.state.matches, loaded.def.stage.league.points)
      : null,
    stageMaps:    resolveStageMaps(loaded),
    thirdPlaceMapId: mapForThirdPlace(loaded),
    mapGuide:     buildMapGuide(loaded, armedMatchId),
    stageLabels:  stageLabelsOf(loaded),
    displayView,
    openingStartedAt,
    bracketView,
    autoPlay,
    lanes,
    armedMatchId,
    boundRoomId,
    updatedAt:    loaded.state.updatedAt,
  };
}
