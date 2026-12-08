import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type {
  ResolvedParticipant, TournamentMatch, TournamentStatePayload,
} from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { NextActionCard } from './NextActionCard';

// 「今やること」は常に1枚だけ出る。運営はこのカードだけ見ていれば大会を進められる、
// というのがこの画面の要件なので、状況ごとに何が出るかをここで押さえる。

const participant = (id: string, over: Partial<ResolvedParticipant> = {}): ResolvedParticipant => ({
  id, name: id.toUpperCase(), seed: 1,
  programCatalogId: null, builtinCpu: true, programName: '内蔵CPU',
  ...over,
});

const match = (over: Partial<TournamentMatch> = {}): TournamentMatch => ({
  id: 'FINAL', stage: 0, label: '決勝', order: 0,
  slotA: { kind: 'participant', participantId: 'p1' },
  slotB: { kind: 'participant', participantId: 'p2' },
  resolvedA: 'p1', resolvedB: 'p2', byeA: false, byeB: false,
  status: 'ready',
  ...over,
});

function state(over: Partial<TournamentStatePayload> = {}): TournamentStatePayload {
  const base: TournamentStatePayload = {
    tournamentId: 'cup', name: 'テスト杯', ruleSet: 'maizuru',
    match: { doubleMode: false },
    stage: stageRulesFor('single-elimination'),
    participants: [participant('p1'), participant('p2')],
    matches: [match()],
    standings: null, groups: null, qualifiers: null, qualifierCandidates: null,
    qualifiersConfirmed: false,
    displayView: 'auto', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [],
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
    ...over,
  };
  // **主レーンの armedMatchId は payload の armedMatchId と常に同じ。**
  // バックエンドが同じ値から両方を組み立てるので、テストでもここを揃えておかないと
  // nextOperatorAction (レーンを見る) が「準備済み」を見落とす
  return over.lanes
    ? base
    : { ...base, lanes: [{ roomId: 'room', primary: true, armedMatchId: base.armedMatchId }] };
}

const commands = {
  arm: vi.fn(), armNext: vi.fn(), startLanes: vi.fn(), cancelArm: vi.fn(),
  confirmQualifiers: vi.fn(), assignProgram: vi.fn(), playOpening: vi.fn(),
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function show(s: TournamentStatePayload | null) {
  render(
    <NextActionCard
      state={s}
      commands={commands as unknown as TournamentCommands}
      programs={[{ id: 'lib-1', displayName: 'A のプログラム' } as never]}
    />,
  );
}

describe('NextActionCard', () => {
  it('観戦画面がオープニングの間は「オープニングを流す」を出す。流したあとは流し直せる', () => {
    show(state({ displayView: 'opening', openingStartedAt: null }));
    fireEvent.click(screen.getByText('▶ オープニングを流す'));
    expect(commands.playOpening).toHaveBeenCalled();
    cleanup();

    show(state({ displayView: 'opening', openingStartedAt: 1 }));
    expect(screen.getByText('頭から流し直す')).toBeInTheDocument();
    cleanup();

    show(state());
    expect(screen.queryByTestId('opening-row')).toBeNull();
  });

  it('大会を選ぶ前は大会の選択へ誘導する', () => {
    show(null);
    expect(screen.getByText('大会を選ぶ')).toBeInTheDocument();
  });

  it('未実施なら次の試合を準備するボタンを出す', () => {
    show(state());
    expect(screen.getByText('次の試合を準備する')).toBeInTheDocument();
    fireEvent.click(screen.getByText('この試合を準備 ▶'));
    expect(commands.arm).toHaveBeenCalledWith('FINAL');
  });

  it('確定待ちがあれば、準備より先に確定を促す', () => {
    show(state({ matches: [match({ status: 'awaiting_confirm' })] }));
    expect(screen.getByText('結果を確定する')).toBeInTheDocument();
    expect(screen.queryByText('この試合を準備 ▶')).not.toBeInTheDocument();
  });

  it('準備済みならフッターの「ゲームスタート」へ誘導する', () => {
    show(state({ matches: [match({ status: 'armed' })], armedMatchId: 'FINAL' }));
    expect(screen.getByText('ゲームを開始する')).toBeInTheDocument();
  });

  it('全部終われば大会終了を出す', () => {
    show(state({ matches: [match({ status: 'done' })] }));
    expect(screen.getByText('大会終了')).toBeInTheDocument();
  });

  it('出場者のプログラムが未登録なら、その場で割り当てさせる', () => {
    show(state({
      participants: [
        participant('p1', { builtinCpu: false, programName: null }),
        participant('p2'),
      ],
    }));
    expect(screen.getByText('プログラムを割り当てる')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('P1 のプログラム'), { target: { value: 'lib-1' } });
    expect(commands.assignProgram).toHaveBeenCalledWith('p1', 'lib-1');
  });

  // ── 並列実行 (BOT対戦予選を複数レーンで同時に走らせる) ──────────────────────
  //
  // 「この試合を準備」を押した瞬間に action は 'start' へ移るので、その1手で残りの
  // レーンへ配る入口を失わないことが要点。

  /** レーン n 本の BOT対戦予選。予選試合は3つとも未実施 */
  const parallel = (lanes: (string | null)[]) => state({
    stage: stageRulesFor('bot-then-bracket'),
    participants: [participant('p1'), participant('p2'), participant('p3'), participant('bot')],
    matches: [
      match({ id: 'Q1', group: 0, order: 0, resolvedA: 'p1', resolvedB: 'bot' }),
      match({ id: 'Q2', group: 0, order: 1, resolvedA: 'p2', resolvedB: 'bot' }),
      match({ id: 'Q3', group: 0, order: 2, resolvedA: 'p3', resolvedB: 'bot' }),
    ].map(m => (lanes.includes(m.id) ? { ...m, status: 'armed' as const } : m)),
    lanes: lanes.map((armedMatchId, i) => ({
      roomId: `room${i}`, primary: i === 0, armedMatchId,
    })),
    armedMatchId: lanes[0],
  });

  it('並列実行中は、1試合ずつではなくまとめて準備するほうを主役にする', () => {
    show(parallel([null, null, null]));
    fireEvent.click(screen.getByText('3試合をまとめて準備 ▶'));
    expect(commands.armNext).toHaveBeenCalled();
    // 1試合だけ準備する道も残す (押し間違いではないと分かる文言で)
    expect(screen.getByText('この試合だけ準備')).toBeInTheDocument();
  });

  it('1レーンだけ準備してしまっても、残りのレーンへ配り直せる', () => {
    show(parallel(['Q1', null, null]));
    expect(screen.getByText('ゲームを開始する')).toBeInTheDocument();
    fireEvent.click(screen.getByText('空いているレーンへ、あと2試合を準備 ▶'));
    expect(commands.armNext).toHaveBeenCalled();
  });

  it('準備済みの試合にはレーン番号を添える (観戦画面の分割表示と突き合わせるため)', () => {
    show(parallel(['Q1', 'Q2', null]));
    expect(screen.getByText('レーン1')).toBeInTheDocument();
    expect(screen.getByText('レーン2')).toBeInTheDocument();
    expect(screen.queryByText('レーン3')).not.toBeInTheDocument();
  });

  it('確定待ちが複数あることを、確定を促すときに知らせる', () => {
    show(state({
      matches: [
        match({ id: 'M1', status: 'awaiting_confirm' }),
        match({ id: 'M2', status: 'awaiting_confirm' }),
      ],
    }));
    expect(screen.getByText('（確定待ち 2 件。1件ずつ確定します）')).toBeInTheDocument();
  });

  it('予選が終わったら決勝進出者の確定を促す', () => {
    const groupMatch = match({ id: 'G1', group: 0, status: 'done' });
    show(state({
      stage:   stageRulesFor('group-then-bracket'),
      matches: [groupMatch, match({ id: 'FINAL', stage: 1, status: 'pending' })],
    }));
    expect(screen.getByText('決勝進出者を確定する')).toBeInTheDocument();
    fireEvent.click(screen.getByText('この決勝進出者で確定 ▶'));
    expect(commands.confirmQualifiers).toHaveBeenCalledWith(true);
  });

  it('BOT対戦予選で候補が定員を超えている間は確定ボタンを出さない', () => {
    // BotQualifierSection (進行タブ) 側の disabled={over > 0} を素通りして
    // 同点のボーダーを1人も削らずに確定できてしまっていた回帰を防ぐ
    const groupMatch = match({ id: 'G1', group: 0, status: 'done' });
    const candidate = (id: string, onBorder: boolean) => ({
      participantId: id, rank: 4, totalPoints: 100, strikePoints: 0, itemPoints: 100,
      items: 10, remainingTurns: 0, excluded: false, onBorder,
    });
    show(state({
      stage:   stageRulesFor('bot-then-bracket'),
      matches: [groupMatch, match({ id: 'FINAL', stage: 1, status: 'pending' })],
      qualifierCandidates: [
        candidate('p1', true), candidate('p2', true), candidate('p3', true),
        candidate('p4', true), candidate('p5', true),
      ],
    }));
    expect(screen.getByText('決勝進出者を確定する')).toBeInTheDocument();
    expect(screen.queryByText('この決勝進出者で確定 ▶')).not.toBeInTheDocument();
    expect(screen.getByText(/あと1名を削ってください/)).toBeInTheDocument();
  });
});

describe('NextActionCard — 開始の段 (運営パネルだけで進める)', () => {
  const confirmSpy = vi.hoisted(() => vi.fn(() => true));
  vi.mock('../../../lib/nativeDialog', () => ({ confirmDialog: confirmSpy, alertDialog: vi.fn() }));

  const armed = (double = false) => state({
    match: { doubleMode: double }, armedMatchId: 'FINAL', matches: [match({ status: 'armed' })],
  });
  const room = (over: Record<string, unknown> = {}) => ({
    status: {
      phase: 'setup', roundResults: [],
      clients: [{ state: 'ready' }, { state: 'ready' }],
      ...over,
    } as never,
    start: vi.fn(), nextRound: vi.fn(), reset: vi.fn(),
  });
  const showWith = (s: TournamentStatePayload, r: ReturnType<typeof room>) => render(
    <NextActionCard state={s} commands={commands as unknown as TournamentCommands} programs={[]} room={r} />,
  );

  it('両者の準備ができていれば「ゲームスタート」で開始できる', () => {
    const r = room();
    showWith(armed(), r);
    fireEvent.click(screen.getByText('ゲームスタート ▶'));
    expect(r.start).toHaveBeenCalled();
  });

  it('準備ができていない間は押せず、COOL/HOT の状態を出す', () => {
    showWith(armed(), room({ clients: [{ state: 'ready' }, { state: 'waiting' }] }));
    expect(screen.getByTestId('start-main')).toBeDisabled();
    expect(screen.getByTestId('start-clients')).toHaveTextContent('COOL: 準備OK');
    expect(screen.getByTestId('start-clients')).toHaveTextContent('HOT: 接続待ち');
  });

  it('開始前の「準備を取り消す」は部屋をリセットする (確認なし)', () => {
    const r = room();
    showWith(armed(), r);
    fireEvent.click(screen.getByText('準備を取り消す'));
    expect(confirmSpy).not.toHaveBeenCalled();
    // 大会側の準備は、リセットを受けたバックエンドが取り消す (cancelArmedInRoom)
    expect(r.reset).toHaveBeenCalled();
  });

  it('対戦中は主ボタンを押せない形で残し (位置をずらさない)、中断は確認してからリセットする', () => {
    const r = room({ phase: 'playing' });
    showWith(armed(), r);
    expect(screen.getByTestId('start-main')).toBeDisabled();
    expect(screen.getByTestId('start-main')).toHaveTextContent('対戦中');
    expect(screen.getByTestId('start-state')).toHaveTextContent('対戦中です');
    // 見出しも対戦の進み具合に合わせる (「ゲームを開始する」のままにしない)
    expect(screen.getByText('対戦中', { selector: 'div' })).toBeInTheDocument();
    expect(screen.queryByText('ゲームを開始する')).toBeNull();
    fireEvent.click(screen.getByText('対戦を中断'));
    expect(confirmSpy).toHaveBeenCalled();
    expect(r.reset).toHaveBeenCalled();
  });

  it('2ゲーム制で第1ゲームが終わったら「第2ゲームへ」', () => {
    const r = room({ phase: 'finished', roundResults: [{}] });
    showWith(armed(true), r);
    expect(screen.getByText('第2ゲームへ進む')).toBeInTheDocument();
    fireEvent.click(screen.getByText('第2ゲームへ ▶'));
    expect(r.nextRound).toHaveBeenCalled();
  });

  it('第2ゲームの開始前は「第2ゲームを開始」。取り消しは第1ゲームの結果を捨てるので確認する', () => {
    const r = room({ phase: 'setup', roundResults: [{}] });
    showWith(armed(true), r);
    fireEvent.click(screen.getByText('第2ゲームを開始 ▶'));
    expect(r.start).toHaveBeenCalled();
    fireEvent.click(screen.getByText('試合を中断'));
    expect(confirmSpy).toHaveBeenCalled();
  });

  it('部屋の操作を渡さなければ、従来どおりコントロール画面へ案内する', () => {
    render(<NextActionCard state={armed()} commands={commands as unknown as TournamentCommands} programs={[]} />);
    expect(screen.getByText(/コントロール画面の「ゲームスタート」で開始します/)).toBeInTheDocument();
    expect(screen.queryByTestId('start-main')).toBeNull();
  });
});

describe('NextActionCard — 進めるボタンと取り消しを離して置く', () => {
  const armedState = () => state({ armedMatchId: 'FINAL', matches: [match({ status: 'armed' })] });
  const roomOf = (phase = 'setup') => ({
    status: { phase, roundResults: [], clients: [{ state: 'ready' }, { state: 'ready' }] } as never,
    start: vi.fn(), nextRound: vi.fn(), reset: vi.fn(),
  });

  it('取り消し・中断は見出しの行にあり、主ボタンと同じ行・隣に並ばない', () => {
    render(<NextActionCard state={armedState()} commands={commands as unknown as TournamentCommands} programs={[]} room={roomOf()} />);
    const cancel = screen.getByTestId('start-cancel');
    const main   = screen.getByTestId('start-main');
    // 見出しと同じ親 (見出しの行) にいる
    expect(cancel.parentElement).toContainElement(screen.getByText('ゲームを開始する'));
    // 主ボタンとは別の親
    expect(cancel.parentElement).not.toBe(main.parentElement);
  });

  it('1ゲーム制の「先攻・後攻を入れ替える」も見出しの行に置く', () => {
    render(<NextActionCard state={state()} commands={commands as unknown as TournamentCommands} programs={[]} />);
    const swap = screen.getByText('先攻・後攻を入れ替える');
    expect(swap.parentElement).toContainElement(screen.getByText('次の試合を準備する'));
  });
});

describe('NextActionCard — 参加者が TCP でつなぐ大会', () => {
  // 参加者は TCP (プログラム未登録で構わない)。ポートは先攻 2009 / 後攻 2010 で固定
  const tcpState = (over: Partial<TournamentStatePayload> = {}) => state({
    match: { doubleMode: true, connection: 'tcp' },
    participants: [
      participant('p1', { builtinCpu: false, programName: null }),
      participant('p2', { builtinCpu: false, programName: null }),
    ],
    ...over,
  });
  const client = (over: Record<string, unknown> = {}) =>
    ({ type: 'tcp', state: 'waiting', name: '', ip: '', port: 2009, ...over });
  const roomOf = (status: Record<string, unknown>) => ({
    status: {
      phase: 'setup', roundResults: [], currentRound: 0,
      clients: [client({ port: 2009 }), client({ port: 2010 })],
      ...status,
    } as never,
    start: vi.fn(), nextRound: vi.fn(), reset: vi.fn(),
  });
  const render2 = (s: TournamentStatePayload, room: ReturnType<typeof roomOf>) => render(
    <NextActionCard state={s} commands={commands as unknown as TournamentCommands} programs={[]} room={room} />,
  );

  it('プログラムが未登録でも割り当てを求めず、準備の段に「誰がどのポートへ」を出す', () => {
    render2(tcpState(), roomOf({}));
    expect(screen.getByText('次の試合を準備する')).toBeInTheDocument();
    const seats = screen.getByTestId('tcp-seats');
    expect(seats).toHaveTextContent('COOL 2009 ← P1');
    expect(seats).toHaveTextContent('HOT 2010 ← P2');
  });

  it('第1ゲームの後は、第2ゲームでつなぎ直す先 (先後を入れ替えた割り当て) を出す', () => {
    const s = tcpState({ armedMatchId: 'FINAL', matches: [match({ status: 'armed' })] });
    render2(s, roomOf({ phase: 'finished', currentRound: 1, roundResults: [{}] }));
    const seats = screen.getByTestId('tcp-seats');
    expect(seats).toHaveAttribute('data-round', '1');
    expect(seats).toHaveTextContent('COOL 2009 ← P2');
    expect(seats).toHaveTextContent('HOT 2010 ← P1');
  });

  it('つないできた名前がプレイヤー名と違えば ⚠ を出す (同じなら出さない)', () => {
    const s = tcpState({ armedMatchId: 'FINAL', matches: [match({ status: 'armed' })] });
    render2(s, roomOf({
      clients: [
        client({ port: 2009, state: 'ready', name: 'P1' }),
        client({ port: 2010, state: 'ready', name: 'someone' }),
      ],
    }));
    const seats = screen.getByTestId('tcp-seats').children;
    expect(seats[0]).not.toHaveAttribute('data-mismatch');
    expect(seats[1]).toHaveAttribute('data-mismatch', 'true');
    expect(seats[1]).toHaveTextContent('⚠ 「someone」');
  });

  it('内蔵CPU の側はポートを案内しない (この PC で動かす)', () => {
    render2(tcpState({
      participants: [participant('p1', { builtinCpu: false }), participant('p2')],
    }), roomOf({}));
    expect(screen.getByTestId('tcp-seats')).toHaveTextContent('P2（この PC）');
  });

  it('登録したプログラムを起動する大会では出さない', () => {
    render2(state(), roomOf({}));
    expect(screen.queryByTestId('tcp-seats')).toBeNull();
  });
});
