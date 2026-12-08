import type { ReactNode } from 'react';
import type {
  CatalogEntry, ClientState, ServerStatusPayload, TournamentMatch, TournamentStatePayload,
} from '@u15/ws-types';
import {
  armedLaneMatchIds, canRunInSideLane, connectsByApp, connectsByTcp, connectsFromOwnPc, doubleModeFor,
  nextOperatorAction,
  nextReadyMatches, type OperatorAction,
} from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { MatchCard } from '../board/MatchCard';
import { OpeningPlayButton } from './OpeningPlayButton';
import { ResultExportButtons } from './ResultExportDialog';
import { confirmDialog } from '../../../lib/nativeDialog';
import {
  BG_HEADER, BORDER_COLOR, RADIUS_MD, SHADOW_MD, TEXT_MUTED, TEXT_PRIMARY, TEXT_SECONDARY, WARN_TEXT,
  Button, EmptyState, Hint, Select,
} from '../../../ui';

// 運営パネルの最上部に固定される「今やること」1枚。
//
// 状況に対して押すべきものは常に1つに定まる (nextOperatorAction)。設定や一覧を
// 探しに行かなくても、この1枚だけ見ていれば大会が最後まで進むのが要件。

/**
 * 対戦の部屋 (主レーン) の操作。コントロール画面のフッター (ゲームスタート / 第2ゲームへ /
 * リセット) と同じものを、「今やること」の開始の段から押せるようにする —
 * **大会のときは運営パネルだけで最後まで進められる**ように。コントロール画面のボタンも
 * そのまま使える (同じコマンドを送るだけなので、どちらから押しても同じ)。
 */
export interface RoomControl {
  status:    ServerStatusPayload;
  start:     () => void;
  nextRound: () => void;
  /** 準備の取り消し・対戦の中断 (コントロール画面の「リセット」)。大会側は準備を取り消す */
  reset:     () => void;
}

export interface NextActionCardProps {
  state:    TournamentStatePayload | null;
  commands: TournamentCommands;
  /** プログラム未登録の参加者に割り当てる候補 */
  programs: CatalogEntry[];
  /** 渡すと、開始の段でゲームスタートなどを押せる (渡さなければコントロール画面へ案内する) */
  room?:    RoomControl;
  /** 渡すと、大会が終わったときにここから結果を書き出せる */
  httpBase?: string;
}

export function NextActionCard({ state, commands, programs, room, httpBase }: NextActionCardProps) {
  if (!state) {
    return (
      <div style={s.card}>
        <div style={s.label}>大会を選ぶ</div>
        <EmptyState style={{ padding: 8 }}>
          下の「大会」タブで運営する大会を選んでください。
        </EmptyState>
      </div>
    );
  }

  const action = nextOperatorAction(state);
  return (
    <div style={s.card} data-testid="next-action" data-action={action.kind}>
      <div style={s.head}>
        <div style={s.label}>{headingOf(state, action, room)}</div>
        {sideActionOf(state, action, commands, room)}
      </div>
      {/* 観戦画面がオープニングの間だけ。開会式の合図で押すので、表示タブを開かなくても押せる所に置く */}
      {state.displayView === 'opening' && (
        <div style={s.openingRow} data-testid="opening-row">
          <span style={s.statusNote}>
            オープニング: {state.openingStartedAt === null ? '静止画' : '流した'}
          </span>
          <OpeningPlayButton state={state} commands={commands} />
        </div>
      )}
      <div style={s.body}>
        <Body state={state} action={action} commands={commands} programs={programs} room={room} httpBase={httpBase} />
      </div>
    </div>
  );
}

/*
 * **段が変わっても画面を動かさない。** 準備 → 開始 → 対戦中 → (第2ゲームへ) は運営が最も
 * 繰り返す流れなので、どの段も同じ形で組む (高さを固定して下端に寄せると、主ボタンが中身から
 * 離れて遠くなる — それはしない):
 *   見出しの行 (右に控えめな操作)  ① 試合カード  ② 状態の行 (高さ固定)  ③ 主ボタン
 * 説明はツールチップへ回し、出たり消えたりする文を置かない。
 *
 * **進めるボタンと、取り消し・中断を離して置く。** 主ボタンの真下に取り消しがあると、急いで
 * 押したときに取り違える。取り消し・中断は見出しの右 (主ボタンと中身を挟んだ反対側) に置き、
 * 赤の枠にして、進める緑の塗りと形・色でも分ける。準備の段の「先攻・後攻を入れ替える」も
 * 同じ場所 (主ボタンの近くに、押し間違えると困るものを置かない)。
 */

/** 1ゲーム制の試合だけ先攻・後攻を入れ替えられる (2ゲーム制は第2ゲームで自動的に入れ替わる。
 *  BOT対戦予選は全参加者が同一条件で測られるのが根拠なので除外) */
function swappableOf(state: TournamentStatePayload, match: TournamentMatch): boolean {
  return !doubleModeFor(state, match)
    && !(state.stage.format === 'bot-then-bracket' && match.group !== undefined);
}

/** 見出しの右に置く、控えめな操作 (無ければ null)。上の「離して置く」を参照 */
function sideActionOf(
  state: TournamentStatePayload, action: OperatorAction, commands: TournamentCommands, room?: RoomControl,
): ReactNode {
  if (action.kind === 'arm' && swappableOf(state, action.match)) {
    return (
      <Button
        size="sm" variant="ghost"
        title="1ゲーム制なので、先攻・後攻はこの試合ごとにランダムに決まっています。必要ならここで入れ替えられます"
        onClick={() => commands.swapSides(action.match.id)}
      >
        先攻・後攻を入れ替える
      </Button>
    );
  }
  if (action.kind !== 'start' || !room || state.lanes.length > 1) return null;

  const { phase, roundResults } = room.status;
  if (phase !== 'playing' && roundResults.length === 0) {
    // まだ何も始めていないので確認しない (失うものが無い)。部屋をリセットすると、バックエンドが
    // その部屋で準備中の試合も取り消す (TournamentOrchestrator.cancelArmedInRoom)
    return (
      <Button
        size="sm" variant="danger-outline" data-testid="start-cancel"
        onClick={room.reset}
      >
        準備を取り消す
      </Button>
    );
  }
  // 対戦が始まってからは部屋のリセットで足りる (statusBridge が対戦中の試合を未実施へ戻す)。
  // 対戦を失うので確認を挟む
  const playing = phase === 'playing';
  const message = playing
    ? '対戦を中断して、この試合の準備を取り消します。よろしいですか？'
    : '第1ゲームの結果を捨てて、この試合の準備を取り消します。よろしいですか？';
  return (
    <Button
      size="sm" variant="danger-outline" data-testid="start-cancel"
      onClick={() => { if (confirmDialog(message)) room.reset(); }}
    >
      {playing ? '対戦を中断' : '試合を中断'}
    </Button>
  );
}

const HEADING: Record<OperatorAction['kind'], string> = {
  'confirm':            '結果を確定する',
  'start':              'ゲームを開始する',
  'confirm-qualifiers': '決勝進出者を確定する',
  'arm':                '次の試合を準備する',
  'assign-programs':    'プログラムを割り当てる',
  'finished':           '大会終了',
  'idle':               '待機中',
};

/**
 * 見出し。開始の段だけは対戦の進み具合で言い換える — 同じ 'start' の間に
 * 「開始前 → 対戦中 → (2ゲーム制なら) 第2ゲームへ」と、運営がすることが変わるため
 */
function headingOf(state: TournamentStatePayload, action: OperatorAction, room?: RoomControl): string {
  if (action.kind !== 'start' || !room || state.lanes.length > 1) return HEADING[action.kind];
  const { phase, roundResults } = room.status;
  if (phase === 'playing') return '対戦中';
  if (phase === 'finished' && doubleModeFor(state, action.match) && roundResults.length === 1) return '第2ゲームへ進む';
  return HEADING.start;
}

/** 「今やること」の中に出す試合カード。1枚しか出さないので幅は親いっぱいに広げる */
function ActionMatchCard({ state, match }: {
  state: TournamentStatePayload;
  match: TournamentMatch;
}) {
  return (
    <MatchCard
      match={match}
      participants={state.participants}
      format={state.stage.format}
      style={{ width: '100%' }}
    />
  );
}

/**
 * 空いているレーンの数と、そこへ実際に配れる試合の数。
 *
 * **バックエンドの armNext と同じ述語 (canRunInSideLane) で、空きレーンの数を上限にして
 * 数える** — ここだけ独自条件にすると、押しても何も起きないボタンや、数が合わない案内ができる。
 */
function spareLanesOf(state: TournamentStatePayload): { idle: number; count: number } {
  const idle  = state.lanes.filter(l => l.armedMatchId === null).length;
  const count = nextReadyMatches(state.matches, idle, {
    busyIds: armedLaneMatchIds(state),
    canRun:  m => canRunInSideLane(state.stage.format, m),
  }).length;
  return { idle, count };
}

function Body({ state, action, commands, programs, room, httpBase }: {
  state:    TournamentStatePayload;
  action:   OperatorAction;
  commands: TournamentCommands;
  programs: CatalogEntry[];
  room?:    RoomControl;
  httpBase?: string;
}) {
  const card = (match: TournamentMatch) => <ActionMatchCard state={state} match={match} />;
  // 参加者の PC からつないでくる人がいる大会では、誰がどこへつなぐかを出す
  // (並列の段には出さない — レーンごとに部屋が違い、この行は主レーンしか見ていない)
  const fromOwnPc = state.lanes.length === 1
    && state.participants.some(p => connectsFromOwnPc(state.match, p));

  switch (action.kind) {
    case 'confirm': {
      // 並列実行では複数のレーンがほぼ同時に決着する。確定は1件ずつのダイアログなので、
      // **残りが何件あるか**を先に見せておかないと「終わったはずの試合が消えない」に見える
      const waiting = state.matches.filter(m => m.status === 'awaiting_confirm').length;
      return (
        <>
          <p style={s.note}>
            対戦が終わりました。結果を確認して確定してください。
            {waiting > 1 && <strong>（確定待ち {waiting} 件。1件ずつ確定します）</strong>}
          </p>
          {card(action.match)}
        </>
      );
    }

    case 'start':
      // 並列実行中は「どのレーンが何を抱えているか」をまとめて見せ、開始も1操作にする
      if (state.lanes.length > 1) return <LaneStart state={state} commands={commands} />;
      if (room) {
        return (
          <>
            {card(action.match)}
            {/* 第1ゲームの後は第2ゲームの割り当て (currentRound が 1 に進む) — つなぎ直す先 */}
            {fromOwnPc && <OwnPcSeats state={state} match={action.match} room={room} round={room.status.currentRound} live />}
            <StartControl room={room} doubleMode={doubleModeFor(state, action.match)} />
          </>
        );
      }
      return (
        <>
          <p style={s.note}>
            両者の割り当てが済みました。コントロール画面の「ゲームスタート」で開始します。
          </p>
          {card(action.match)}
        </>
      );

    case 'confirm-qualifiers':
      // action.over (BOT対戦予選だけ意味を持つ。nextOperatorAction が判定する) が
      // 0より大きい間はボタンを出さない。ここで無条件に出すと、BotQualifierSection 側の
      // disabled={over > 0} を素通りして、同点のボーダーを1人も削らずに確定できてしまう
      // (削る手段はそちらにしか無い)
      return (
        <>
          <p style={s.note}>
            予選が終わりました。下の「決勝進出者」を確認し、確定すると決勝トーナメントへ進みます。
            確定するまで観戦画面には予選の最終結果が出続けます。
          </p>
          {action.over > 0 ? (
            <Hint>
              同点で並んでいます。「進行」タブの「決勝進出者」から、あと{action.over}名を削ってください。
            </Hint>
          ) : (
            <Button variant="primary" onClick={() => commands.confirmQualifiers(true)}>
              この決勝進出者で確定 ▶
            </Button>
          )}
        </>
      );

    case 'arm': {
      // 並列実行中に配れる予選試合があるなら、**まとめて配るほうを主役にする**。
      // 逆にすると「この試合を準備」を押した時点で action が 'start' へ移り、残りの
      // レーンへ配る入口をその画面から失う (1レーンだけで走らせることになる)
      const spare = spareLanesOf(state);
      const bulk  = state.lanes.length > 1 && spare.count > 1;
      return (
        <>
          {card(action.match)}
          {/* 開始の段と同じ行を同じ順に置く (準備を押しても下の行が動かないように)。
              準備前に出すのは、参加者へ先にポートを伝えておけるようにするため */}
          {fromOwnPc && room && <OwnPcSeats state={state} match={action.match} room={room} round={0} live={false} />}
          <div style={s.statusRow}>
            <span style={s.statusNote}>
              {fromOwnPc
                ? '準備すると、先攻・後攻のポートで接続を待ちます'
                : '準備すると、両者のプログラムを COOL / HOT に割り当てます'}
            </span>
          </div>
          {bulk && (
            <>
              <Button variant="primary" onClick={() => commands.armNext()}>
                {spare.count}試合をまとめて準備 ▶
              </Button>
              <Hint>
                次に実施する予選試合を、空いている{spare.idle}レーンへ一度に配ります。
              </Hint>
            </>
          )}
          <Button
            variant={bulk ? 'secondary' : 'primary'}
            onClick={() => commands.arm(action.match.id)}
          >
            {bulk ? 'この試合だけ準備' : 'この試合を準備 ▶'}
          </Button>
        </>
      );
    }

    case 'assign-programs':
      return (
        <>
          <p style={s.note}>
            次の試合の出場者にプログラムが登録されていません。
            当日届いたプログラムを「プログラム管理」で追加してから割り当ててください。
          </p>
          {card(action.match)}
          {action.participants.map(p => (
            <div key={p.id} style={s.assign}>
              <span style={s.assignName}>{p.isBot ? `🤖 ${p.name}` : p.name}</span>
              <Select
                defaultValue=""
                aria-label={`${p.name} のプログラム`}
                onChange={e => e.target.value && commands.assignProgram(p.id, e.target.value)}
                style={{ flex: 1, minWidth: 0 }}
              >
                <option value="">プログラムを選ぶ…</option>
                {programs.map(pr => (
                  <option key={pr.id} value={pr.id}>{pr.displayName}</option>
                ))}
              </Select>
            </div>
          ))}
        </>
      );

    case 'finished':
      // 結果を書き出すのはこの瞬間がいちばん多いので、タブを探させずにここへ出す
      // (運営を終えた後は「大会」タブの大会の行の「結果...」から)
      return (
        <>
          <p style={s.note}>全ての試合が終了しました 🎉 記録・表彰用の結果を書き出せます。</p>
          {httpBase && (
            <ResultExportButtons httpBase={httpBase} tournamentId={state.tournamentId} format={state.stage.format} />
          )}
        </>
      );

    case 'idle':
      return <p style={s.note}>{action.reason}</p>;
  }
}

const CLIENT_STATE_LABEL: Record<ClientState, string> = {
  waiting:   '接続待ち',
  connected: '接続済み',
  ready:     '準備OK',
};

/** 前後の空白だけ無視して比べる (サーバーは改行などの制御文字を落としてから名前を持つ) */
const sameName = (a: string, b: string) => a.trim() === b.trim();

/**
 * 参加者が自分の PC からつなぐ大会の「誰がどうつなぐか」。参加アプリの人は呼び出しに答えたかを、
 * TCP の人はどのポートへつなぐかを出す (運営BOT・内蔵 CPU はこの PC で動かす)。
 *
 * TCP の**ポートは先攻 (COOL)・後攻 (HOT) で固定**で、参加者のほうが試合ごと・ゲームごとに
 * つなぐ先を変える。2ゲーム制の第2ゲームは先後が入れ替わるので、第1ゲームの後は
 * 反対側のポートへつなぎ直す — `round` (= 部屋の currentRound) でその割り当てを出す。
 *
 * `live` (開始の段) なら、つないできた名前をプレイヤー名と照らし、違えば ⚠ を出す。
 * 止めはしない (名前の書き方の揺れで試合を止めると運営が困る) — 運営が見て判断する。
 * 準備の段の部屋の状態は前の試合の残りなので照らさない。
 *
 * 状態の行と同じ高さの1行に収める (段が変わっても下の主ボタンを動かさない)。
 */
function OwnPcSeats({ state, match, room, round, live }: {
  state: TournamentStatePayload;
  match: TournamentMatch;
  room:  RoomControl;
  round: 0 | 1;
  live:  boolean;
}) {
  const ids = round === 0 ? [match.resolvedA, match.resolvedB] : [match.resolvedB, match.resolvedA];
  return (
    <div style={s.statusRow} data-testid="tcp-seats" data-round={round}>
      {(['COOL', 'HOT'] as const).map((side, i) => {
        const p      = state.participants.find(x => x.id === ids[i]);
        const client = room.status.clients[i];
        const port   = client?.port;
        if (!p) return <span key={side} style={s.seat}><b>{side}</b> 未定</span>;

        if (connectsByApp(state.match, p)) {
          // 参加アプリ: 呼び出しに答えたか、どのプログラムで出るか
          const app   = live && client?.type === 'app' ? client : null;
          const label = !app ? '参加アプリ'
            : app.state === 'ready' ? `準備完了${app.program ? `（${app.program}）` : ''}`
            : app.state === 'connected' ? 'プログラムを選んでいます'
            : '参加アプリの接続待ち';
          return (
            <span key={side} style={s.seat} title={`${p.name} さんは参加アプリでつなぎます`}>
              <b>{side}</b> {p.name}：{label}
            </span>
          );
        }
        if (!connectsByTcp(state.match, p)) {
          return (
            <span key={side} style={s.seat} title={`${p.name} はこの PC で動かします`}>
              <b>{side}</b> {p.name}（この PC）
            </span>
          );
        }
        const received = live && client && client.state !== 'waiting' && client.type === 'tcp' ? client.name : null;
        const mismatch = received !== null && !sameName(received, p.name);
        const title = [
          `${p.name} さんは ${port ?? '?'} 番ポートへつなぎます`,
          received !== null && `つないできた名前: ${received}`,
          mismatch && 'プレイヤー名と違います。本人か確かめてください',
        ].filter(Boolean).join('\n');
        return (
          <span
            key={side} title={title} data-mismatch={mismatch || undefined}
            style={{ ...s.seat, ...(mismatch ? s.seatWarn : null) }}
          >
            <b>{side} {port ?? '?'}</b> ← {p.name}{mismatch && ` ⚠ 「${received}」`}
          </span>
        );
      })}
    </div>
  );
}

/**
 * 準備済みの試合を進める段。**その時に押すべき主ボタンは常に1つ** (運営の流れの順):
 *   開始前 → 「ゲームスタート」 / 第1ゲーム後 (2ゲーム制) → 「第2ゲームへ」 /
 *   第2ゲームの開始前 → 「第2ゲームを開始」 / 対戦中 → 主ボタンなし
 * 取り消し・中断は見出しの右 (`sideActionOf`)。対戦が終わると「結果を確定する」の段へ移る。
 */
function StartControl({ room, doubleMode }: { room: RoomControl; doubleMode: boolean }) {
  const { phase, roundResults, clients } = room.status;
  const played   = roundResults.length;
  const allReady = clients.every(c => c.state === 'ready');
  const second   = doubleMode && played === 1;

  const playing  = phase === 'playing';
  const between  = phase === 'finished' && second;   // 2ゲーム制の第1ゲームが終わった

  // ① 状態の行 (高さ固定)。開始前は COOL/HOT の接続状態、対戦中・ゲームの合間は一言
  const statusRow = playing || between ? (
    <span style={s.statusNote}>
      {playing
        ? `${doubleMode ? `第${played + 1}ゲームの` : ''}対戦中です (終わると結果の確定へ)`
        : '第1ゲームが終わりました'}
    </span>
  ) : (
    (['COOL', 'HOT'] as const).map((side, i) => {
      const st = clients[i]?.state ?? 'waiting';
      return (
        <span key={side} style={{ ...s.client, ...(st === 'ready' ? s.clientReady : null) }}>
          {side}: {CLIENT_STATE_LABEL[st]}
        </span>
      );
    })
  );

  // ② 主ボタン。**対戦中も消さずに押せない形で残す** (消すと位置がずれ、次に出る場所が読めない)
  const main = playing ? (
    <Button variant="primary" disabled data-testid="start-main">対戦中…</Button>
  ) : between ? (
    <Button variant="primary" onClick={room.nextRound} data-testid="start-main">第2ゲームへ ▶</Button>
  ) : (
    <Button
      variant="primary" disabled={!allReady} onClick={room.start} data-testid="start-main"
      title={allReady ? undefined : '両者の準備ができると押せます'}
    >
      {second ? '第2ゲームを開始 ▶' : 'ゲームスタート ▶'}
    </Button>
  );

  return (
    <>
      <div
        style={s.statusRow}
        data-testid={playing || between ? 'start-state' : 'start-clients'}
        data-state={playing ? 'playing' : between ? 'between' : 'before'}
      >
        {statusRow}
      </div>
      {main}
    </>
  );
}

/**
 * 並列実行中の「ゲームを開始する」。どのレーンが何を抱えているかを並べ、開始は1操作にする。
 *
 * **副レーンにはコントロール画面が無い** (窓は主レーンの部屋にしか開かない) ので、
 * 並列実行中の「ゲームスタート」はここが唯一の入口になる。
 */
function LaneStart({ state, commands }: {
  state:    TournamentStatePayload;
  commands: TournamentCommands;
}) {
  const spare   = spareLanesOf(state);
  const running = state.matches.some(m => m.status === 'in_progress');
  // **レーン番号を添える。** 観戦画面の分割表示が「レーン1〜N」で並ぶので、
  // 番号が無いと「レーン2が止まっている」をどの試合のことか言い当てられない
  const armed = state.lanes
    .map((l, i) => ({ lane: i + 1, match: state.matches.find(m => m.id === l.armedMatchId) }))
    .filter((x): x is { lane: number; match: TournamentMatch } => x.match !== undefined);

  return (
    <>
      <p style={s.note}>
        {armed.length}試合ぶんの割り当てが済みました。
        同時に行う試合には<strong>コントロール画面がありません</strong>ので、
        開始はこのボタンから行います。
      </p>
      {armed.map(({ lane, match }) => (
        <div key={match.id} style={s.laneRow}>
          <span style={s.laneTag}>レーン{lane}</span>
          <div style={s.laneCard}><ActionMatchCard state={state} match={match} /></div>
        </div>
      ))}
      <Button variant="primary" onClick={() => commands.startLanes()}>
        準備できた試合をまとめて開始 ▶
      </Button>
      {/* 1試合ずつ準備してしまった運営が、残りのレーンを空けたまま始めなくて済むように。
          ここに出さないと、いったん準備した時点で配り直す入口が無くなる。
          **走り出したあとは出さない** — 「まとめて開始」は準備済みのレーンを全部
          押しにいくので、対戦中のレーンへもう一度スタートを投げることになる */}
      {spare.count > 0 && !running && (
        <>
          <Button variant="accent" onClick={() => commands.armNext()}>
            空いているレーンへ、あと{spare.count}試合を準備 ▶
          </Button>
          <Hint>
            レーンが{spare.idle}本空いています。開始前なら追加で配れます。
          </Hint>
        </>
      )}
    </>
  );
}

const s: Record<string, React.CSSProperties> = {
  card: {
    background: BG_HEADER, border: `1px solid ${BORDER_COLOR}`,
    borderRadius: RADIUS_MD, boxShadow: SHADOW_MD, padding: 14,
    display: 'flex', flexDirection: 'column', gap: 8,
    minWidth: 0, boxSizing: 'border-box', flexShrink: 0,
  },
  label: {
    fontSize: 11, letterSpacing: '0.06em', color: TEXT_SECONDARY, fontWeight: 700,
  },
  note: { margin: 0, fontSize: 12, lineHeight: 1.7, color: TEXT_PRIMARY },
  laneRow: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
  // 観戦画面の分割表示の「レーン1」と同じ呼び名。番号で画面と試合を結ぶ
  laneTag: {
    width: 46, flexShrink: 0, fontSize: 10, fontWeight: 700, letterSpacing: '0.06em',
    color: TEXT_MUTED,
  },
  laneCard: { flex: 1, minWidth: 0 },
  assign: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: 12 },
  client: {
    fontSize: 11, fontWeight: 700, color: TEXT_MUTED, minWidth: 118, textAlign: 'center',
    // clientReady が borderColor だけ上書きするので一括指定にしない (外したとき枠が黒に戻る)
    boxSizing: 'border-box', borderWidth: 1, borderStyle: 'solid', borderColor: BORDER_COLOR,
    borderRadius: 99, padding: '2px 10px',
  },
  clientReady: { color: TEXT_PRIMARY, borderColor: TEXT_SECONDARY },
  // TCP の「誰がどのポートへ」。2人ぶんを半分ずつ。長い名前は省略して行の高さを保つ (全文はツールチップ)
  seat: {
    flex: 1, minWidth: 0, fontSize: 11, color: TEXT_PRIMARY,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  seatWarn: { color: WARN_TEXT, fontWeight: 700 },
  openingRow: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    padding: '6px 10px', borderRadius: 8, background: BG_HEADER,
  },
  // 見出しの行。右の控えめな操作の有無で高さが変わらないよう、ボタンぶんの高さを常に取る
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 28 },
  body: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 },
  // 状態の行は中身 (接続状態 / 一言) が変わっても高さを変えない
  statusRow: { display: 'flex', alignItems: 'center', gap: 8, height: 26, minWidth: 0 },
  statusNote: {
    fontSize: 12, color: TEXT_PRIMARY,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  assignName: {
    width: 110, flexShrink: 0, color: TEXT_SECONDARY,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
};
