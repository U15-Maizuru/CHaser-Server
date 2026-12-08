import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type {
  ResolvedParticipant, TournamentFormat, TournamentStatePayload,
} from '@u15/ws-types';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { ParticipantListScreen } from './ParticipantListScreen';

afterEach(() => cleanup());

function person(i: number, extra: Partial<ResolvedParticipant> = {}): ResolvedParticipant {
  return {
    id: `p${i}`, name: `選手${i}`, seed: i,
    programCatalogId: null, builtinCpu: true, programName: '内蔵CPU', ...extra,
  };
}

function state(format: TournamentFormat, participants: ResolvedParticipant[]): TournamentStatePayload {
  return {
    tournamentId: 'cup', name: 'テスト杯',
    match: { doubleMode: false }, stage: stageRulesFor(format),
    participants, matches: [], standings: null, groups: null, qualifiers: null,
    stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [],
    qualifiersConfirmed: false,
    displayView: 'participants', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
  };
}

describe('ParticipantListScreen', () => {
  it.each(['single-elimination', 'league'] as const)(
    '%s: 参加者全員を1枚にまとめて出す', format => {
      const people = [1, 2, 3, 4, 5].map(i => person(i));
      render(<ParticipantListScreen state={state(format, people)} displayTitle="U15 大会" />);

      expect(screen.getByText('テスト杯')).toBeInTheDocument();
      expect(screen.getByText('参加者一覧')).toBeInTheDocument();
      expect(screen.getByText('5名')).toBeInTheDocument();
      for (const p of people) expect(screen.getByText(p.name)).toBeInTheDocument();
    });

  it('所属・氏名・プレイヤー名を並べて出す', () => {
    const people = [person(1, { affiliation: '舞鶴中', fullName: '舞鶴太郎' }), person(2)];
    render(<ParticipantListScreen state={state('single-elimination', people)} displayTitle="U15 大会" />);
    expect(screen.getByText('舞鶴中')).toBeInTheDocument();
    expect(screen.getByText('舞鶴太郎')).toBeInTheDocument();
    expect(screen.getByText('選手1')).toBeInTheDocument();
  });

  it('氏名が未入力の人はプレイヤー名を氏名の欄に出す (同じ名前を2度出さない)', () => {
    const people = [person(1, { fullName: '舞鶴太郎' }), person(2)];
    render(<ParticipantListScreen state={state('single-elimination', people)} displayTitle="U15 大会" />);
    expect(screen.getAllByText('選手2')).toHaveLength(1);
  });
});
