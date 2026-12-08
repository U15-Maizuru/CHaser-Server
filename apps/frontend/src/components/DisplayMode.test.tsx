import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { DEFAULT_DISPLAY_PREFS, NO_ANNOUNCEMENT, Reason, Winner } from '@u15/ws-types';
import type { RoundResult, ServerStatusPayload, TournamentMatch, TournamentStatePayload } from '@u15/ws-types';
import { stageRulesFor } from '../test/tournamentFixture';
import { baseDisplayScene, bgmOf, displayScene } from './DisplayMode';
import { SetupWaiting } from './SetupWaiting';

// 第1ゲームの結果 (2ゲーム制のインターミッション)。点数の並びだけでは観客が2つの数字を
// 見比べないと勝敗が分からないので、勝った側を色で浮かせ・沈め、一文でも言い切る。

afterEach(() => cleanup());

function round(winner: Winner, scores: [number, number]): RoundResult {
  return {
    round: 0, winner, reason: Reason.SCORE, scores, remainingTurns: 10,
    strikeBonus: [0, 0], sweepBonus: [0, 0], playerNames: ['A', 'B'],
  };
}

function status(roundResults: RoundResult[]): ServerStatusPayload {
  return {
    phase: 'setup', localIP: '127.0.0.1',
    clients: [
      { type: 'cpu', state: 'ready', name: 'A', ip: '', port: 2009 },
      { type: 'cpu', state: 'ready', name: 'B', ip: '', port: 2010 },
    ],
    doubleMode: true, repeatMode: false, demoMode: false,
    currentRound: 1, roundResults, darkMode: false,
    mapSource: { kind: 'random' }, displayPrefs: DEFAULT_DISPLAY_PREFS,
    previewMapId: null, announcement: NO_ANNOUNCEMENT,
  };
}

describe('SetupWaiting の第1ゲームリキャップ', () => {
  it('勝った側の名前・得点を色で浮かせ、負けた側を沈める', () => {
    const serverStatus = status([round(Winner.COOL, [10, 5])]);
    render(
      <SetupWaiting
        serverStatus={serverStatus} displayTitle="U15 大会" theme="light" soloScoringMode="maizuru"
      />,
    );

    expect(screen.getByText('A の勝ち')).toBeInTheDocument();
    const [nameA, nameB] = within(screen.getByText('100pt').parentElement!)
      .getAllByText(/^(A|B)$/);
    expect(nameA!.style.color).not.toBe(nameB!.style.color);
    expect(screen.getByText('100pt').style.color).not.toBe(screen.getByText('50pt').style.color);
  });

  it('引き分けは「勝った」わけではないので、緑にはしない', () => {
    const serverStatus = status([round(Winner.DRAW, [8, 8])]);
    render(
      <SetupWaiting
        serverStatus={serverStatus} displayTitle="U15 大会" theme="light" soloScoringMode="maizuru"
      />,
    );

    expect(screen.getByText('引き分け')).toBeInTheDocument();
    expect(screen.queryByText(/の勝ち/)).toBeNull();
  });

  it('第1ゲーム中 (インターミッションでない) はリキャップを出さない', () => {
    const serverStatus = status([]);
    render(
      <SetupWaiting
        serverStatus={serverStatus} displayTitle="U15 大会" theme="light" soloScoringMode="maizuru"
      />,
    );

    expect(screen.queryByText('第1ゲームの結果')).toBeNull();
  });
});

describe('SetupWaiting の揃うまでの案内', () => {
  function waitingStatus(): ServerStatusPayload {
    const s = status([]);
    return {
      ...s, localIP: '192.168.1.20', currentRound: 0,
      clients: [
        { type: 'tcp', state: 'waiting', name: '', ip: '', port: 2009 },
        { type: 'app', state: 'waiting', name: 'たろう', ip: '', port: 2010, appCode: 'SECRET42' },
      ],
    };
  }
  const renderWith = (s: ServerStatusPayload) => render(
    <SetupWaiting serverStatus={s} displayTitle="U15 大会" theme="light" soloScoringMode="maizuru" />,
  );

  it('TCP の枠は、繋がるまで IP とポートを出す', () => {
    renderWith(waitingStatus());
    expect(screen.getByText('TCP の接続先')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.20')).toBeInTheDocument();
    expect(screen.getByText('2009')).toBeInTheDocument();
  });

  it('参加アプリの枠は宛先も参加コードも出さず、次にやることを頼む', () => {
    renderWith(waitingStatus());
    // 名前はカードの見出しに1回だけ (案内の中で繰り返さない)
    expect(screen.getAllByText(/たろう/)).toHaveLength(1);
    expect(screen.getByText('参加アプリを開いてください')).toBeInTheDocument();
    expect(screen.getByText('参加アプリ待ち')).toBeInTheDocument();
    expect(screen.getAllByText('192.168.1.20')).toHaveLength(1); // TCP の枠のぶんだけ
    expect(document.body.textContent).not.toContain('SECRET42');
  });

  it('呼び出したがプログラムが選ばれていない間は、選ぶよう頼む', () => {
    const s = waitingStatus();
    s.clients[1] = { ...s.clients[1], state: 'connected' };
    renderWith(s);
    expect(screen.getByText('プログラムを選んでください')).toBeInTheDocument();
    expect(screen.getByText('プログラム選択中')).toBeInTheDocument();
  });

  it('揃った枠には出さない', () => {
    const s = waitingStatus();
    s.clients[0] = { ...s.clients[0], state: 'ready', name: 'A' };
    s.clients[1] = { ...s.clients[1], state: 'ready' };
    renderWith(s);
    expect(screen.queryByText('TCP の接続先')).toBeNull();
    expect(screen.queryByText(/さん$/)).toBeNull();
    expect(screen.getAllByText('準備完了')).toHaveLength(2);
  });
});

function match(id: string, extra: Partial<TournamentMatch> = {}): TournamentMatch {
  return {
    id, stage: 0, order: 0, label: id,
    slotA: { kind: 'participant', participantId: 'p1' },
    slotB: { kind: 'participant', participantId: 'p2' },
    resolvedA: 'p1', resolvedB: 'p2', byeA: false, byeB: false,
    status: 'ready',
    ...extra,
  };
}

function tournamentState(matches: TournamentMatch[], armedMatchId: string | null): TournamentStatePayload {
  return {
    tournamentId: 'cup', name: 'テスト杯', ruleSet: 'maizuru',
    match: { doubleMode: true },
    stage: stageRulesFor('single-elimination'),
    participants: ['A', 'B'].map((name, i) => ({
      id: `p${i + 1}`, name, seed: i + 1,
      programCatalogId: null, builtinCpu: true, programName: '内蔵CPU',
    })),
    matches, standings: null, groups: null, qualifiers: null, qualifierCandidates: null,
    stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [], qualifiersConfirmed: false,
    displayView: 'auto', openingStartedAt: null, bracketView: 'auto', groupView: 'auto', autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    lanes: [{ roomId: 'room', primary: true, armedMatchId }],
    armedMatchId, boundRoomId: 'room', updatedAt: 0,
  };
}

// 両ゲームとも終わっている (awaiting_confirm) 間、armedMatchId は confirmResult まで
// 残ったまま。運営が「この結果で確定」を押すまでは盤面の結果画面 (result) を見せ続け、
// トーナメント表 (standby) には進めない — 運営が裁定で結果を変えるかもしれない間に、
// 確定済みのような表示を観客に見せないため
describe('baseDisplayScene — 確定待ちの試合の場面選択', () => {
  it('両ゲーム終了・確定待ち (awaiting_confirm) でも、運営が確定するまでは盤面の結果画面のまま', () => {
    const state = tournamentState([match('SF1', { status: 'awaiting_confirm' })], 'SF1');
    expect(baseDisplayScene('finished', state, 'bracket')).toBe('result');
  });

  it('確定して armedMatchId が外れれば、トーナメント表 (standby) へ切り替わる', () => {
    // 大会全体が終わっていない (award にならない) よう、確定待ちの試合をもう1つ残す
    const state = tournamentState(
      [match('SF1', { status: 'done' }), match('SF2', { status: 'ready' })], null,
    );
    expect(baseDisplayScene('finished', state, 'bracket')).toBe('standby');
  });

  it('大会に紐付いていなければ (tournament が無ければ)、これまでどおり盤面の結果画面のまま', () => {
    expect(baseDisplayScene('finished', null, 'bracket')).toBe('result');
  });

  // 同点は confirmResult できない (再試合か審判裁定が要る) ので、armedMatchId は
  // すぐには外れない。運営が「この結果で確定」で同点を認めた (tieAcknowledged) 時点で、
  // 再試合/裁定のどちらを選ぶかを待つ間もトーナメント表 (スコアと「引き分け」) へ進めてよい
  it('同点を「この結果で確定」で認めた (tieAcknowledged) ら、確定を待たずトーナメント表へ進める', () => {
    const state = tournamentState(
      [
        match('SF1', { status: 'awaiting_confirm', tieAcknowledged: true }),
        match('SF2', { status: 'ready' }),
      ],
      'SF1',
    );
    expect(baseDisplayScene('finished', state, 'bracket')).toBe('standby');
  });

  it('同点でもまだ認めていなければ (tieAcknowledged が無ければ)、盤面の結果画面のまま', () => {
    const state = tournamentState(
      [
        match('SF1', { status: 'awaiting_confirm' }),
        match('SF2', { status: 'ready' }),
      ],
      'SF1',
    );
    expect(baseDisplayScene('finished', state, 'bracket')).toBe('result');
  });
});

// 参加者一覧は運営が選んだときだけ、試合の合間 (待機・準備画面) に出る。
// 対戦中・結果表示・表彰には割り込まない
describe('displayScene — 参加者一覧', () => {
  const view = (matches: TournamentMatch[], armed: string | null, displayView: 'auto' | 'participants' | 'qualifiers') =>
    ({ ...tournamentState(matches, armed), displayView });
  const none = NO_ANNOUNCEMENT;

  it('大会の流れでは出ない (進行に合わせるままなら待機画面)', () => {
    expect(displayScene('setup', view([match('SF1')], null, 'auto'), 'bracket', null, none))
      .toBe('standby');
  });

  it('選ぶと、試合の合間 (待機・準備画面) を置き換える', () => {
    expect(displayScene('setup', view([match('SF1')], null, 'participants'), 'bracket', null, none))
      .toBe('list');
    expect(displayScene('setup', view([match('SF1', { status: 'armed' })], 'SF1', 'participants'), 'bracket', null, none))
      .toBe('list');
  });

  it('決勝進出者の一覧も同じ場面として出る', () => {
    expect(displayScene('setup', view([match('SF1')], null, 'qualifiers'), 'bracket', null, none))
      .toBe('list');
  });

  it('対戦中・結果表示には割り込まない', () => {
    const t = view([match('SF1', { status: 'armed' })], 'SF1', 'participants');
    expect(displayScene('playing', t, 'bracket', null, none)).toBe('playing');
    expect(displayScene('finished', t, 'bracket', null, none)).toBe('result');
  });

  it('アナウンスのほうが強い', () => {
    const announcement = { ...NO_ANNOUNCEMENT, visible: true, title: '休憩' };
    expect(displayScene('setup', view([match('SF1')], null, 'participants'), 'bracket', null, announcement))
      .toBe('announce');
  });
});

// オープニングは運営開始直後 (まだ1試合もしていない大会) に出る。名簿と同じく
// 試合の合間だけを置き換え、アナウンスには負ける。曲は専用の BGM
describe('displayScene — オープニング', () => {
  const opening = (matches: TournamentMatch[], armed: string | null, openingStartedAt: number | null = 1) =>
    ({ ...tournamentState(matches, armed), displayView: 'opening' as const, openingStartedAt });
  const none = NO_ANNOUNCEMENT;

  it('待機画面を置き換え、オープニングの BGM を鳴らす', () => {
    expect(displayScene('setup', opening([match('SF1')], null), 'bracket', null, none)).toBe('opening');
    expect(bgmOf({ ...DEFAULT_DISPLAY_PREFS, bgmTrackOpening: 'op.mp3' }, 'opening', 0).track).toBe('op.mp3');
  });

  it('流すまでは静止画で、曲は既定では鳴らさない。設定すれば鳴らせる', () => {
    expect(displayScene('setup', opening([match('SF1')], null, null), 'bracket', null, none)).toBe('opening-still');
    expect(bgmOf(DEFAULT_DISPLAY_PREFS, 'opening-still', 0).track).toBe('none');
    expect(bgmOf({ ...DEFAULT_DISPLAY_PREFS, bgmTrackOpeningStill: 'still.mp3' }, 'opening-still', 0).track)
      .toBe('still.mp3');
  });

  it('アナウンスのほうが強い', () => {
    const announcement = { ...NO_ANNOUNCEMENT, visible: true, title: '開会式' };
    expect(displayScene('setup', opening([match('SF1')], null), 'bracket', null, announcement))
      .toBe('announce');
  });
});
