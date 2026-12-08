import { useMemo } from 'react';
import type {
  ClientStatusPayload, InlineMapData, RoundResult, ServerStatusPayload, SoloScoringMode, TournamentStatePayload,
} from '@u15/ws-types';
import { hasQualifying, idxForSide, roundWonBy, Winner } from '@u15/ws-types';
import { FitArea } from './FitArea';
import { slotStateLabel } from '../lib/slotStateLabel';
import { MapPreview } from './MapPreview';
import { BracketView } from './tournament/board/BracketView';
import { QualifyingView } from './tournament/board/QualifyingView';
import type { QualifyingPhase } from './tournament/board/QualifyingView';
import { LeagueTable } from './tournament/board/LeagueTable';
import { armedMatchNames } from '../lib/tournamentResult';
import { roundDisplayScore, scoringContextOf, type ScoringContext } from '../lib/koryuDisplay';
import {
  BG_ROOT,
  TURN_BASE, TURN_LIGHT, TURN_PALE,
  WIN_BASE, WIN_LIGHT, WIN_PALE,
  TEXT_PRIMARY, TEXT_SECONDARY, TEXT_MUTED,
  SHADOW_MD, SHADOW_SM,
  RADIUS_MD, RADIUS_LG,
  FONT_UI, FONT_NUM,
  TEAM_PALETTE, teamGradient, winLoseTextStyle,
} from '../ui';

// 観戦画面の待機画面 (対戦の合間・接続待ち)。DisplayMode が場面を決め、ここは中身だけを描く。

/**
 * 参加アプリの枠で、揃うまで参加者に頼むこと。
 * 繋ぐのは受付の1回だけ (アドレスと参加コードは配った紙にある) なので、試合の前に枠が揃わないのは
 * 「アプリを閉じている」か「作戦表に無い場面で、プログラムを選んでいない」かのどちらか
 */
// 行の区切りは文の切れ目で決めておく (成り行きで折り返すと「選んでく / ださい」のように割れる)
const APP_REQUEST: Partial<Record<ClientStatusPayload['state'], string[]>> = {
  waiting:   ['参加アプリを開いてください'],
  connected: ['参加アプリで', 'プログラムを選んでください'],
};

function stateBadgeStyle(state: string): React.CSSProperties {
  switch (state) {
    case 'ready':     return { background: WIN_LIGHT,   color: WIN_BASE };
    case 'connected': return { background: TURN_LIGHT,  color: TURN_BASE };
    default:          return { background: '#e8e4f0',   color: TEXT_MUTED };
  }
}


/** 第1ゲームのリキャップに出す得点の文字列。舞鶴大会は pt 表示、交流大会は素の数値 */
function recapScore(rr: RoundResult, side: 0 | 1, ctx: ScoringContext): string {
  const value = roundDisplayScore(rr, side, ctx);
  return ctx.ruleSet === 'koryu' ? `${value}` : `${value}pt`;
}

export function SetupWaiting({
  serverStatus, displayTitle, tournament, groupPhase, currentMap, theme, soloScoringMode,
}: {
  serverStatus: ServerStatusPayload | null;
  displayTitle: string;
  /** 大会運営中なら、待機中にトーナメント表 / リーグ表を見せる */
  tournament?: TournamentStatePayload | null;
  /** 予選ありのとき、いま出すもの */
  groupPhase?: QualifyingPhase;
  /** これから戦うマップ。取得前は null */
  currentMap?: InlineMapData | null;
  theme: string;
  /** 大会に紐付かないとき (tournament が null) に使う得点表示モード */
  soloScoringMode: SoloScoringMode;
}) {
  const clients      = serverStatus?.clients;
  const doubleMode   = serverStatus?.doubleMode ?? false;
  const currentRound = serverStatus?.currentRound ?? 0;
  const roundResults = serverStatus?.roundResults ?? [];
  const scoring      = scoringContextOf(tournament, soloScoringMode);

  // 2ゲーム制の第1ゲームと第2ゲームの間 (プログラム再接続待ち)。この間 snapshot は破棄されるが
  // roundResults は ServerStatusPayload に残るので、ここから第1ゲームの結果を再構成できる。
  const intermission = doubleMode && roundResults.length === 1 ? roundResults[0] : null;

  // 大会運営中は TCP 自己申告名でなく大会登録名を優先する (MainWindow と同じ規則)。
  // これから待つゲーム (currentRound) と、リキャップが指す第1ゲーム (常に round 0) とで
  // COOL/HOT の中身が違う (swapSlotConfigs) ため、round ごとに引き直す
  const tournamentNames = useMemo(
    () => armedMatchNames(tournament, currentRound),
    [tournament, currentRound],
  );
  const recapRound = intermission?.round ?? 0;
  const recapNames = useMemo(
    () => intermission ? armedMatchNames(tournament, recapRound) : null,
    [tournament, intermission, recapRound],
  );
  const recapDisplayNames = intermission ? (recapNames ?? intermission.playerNames) : null;

  // 第1ゲームの勝者 (引き分けなら null)。点数の並びだけでは見比べないと勝敗が分からないので、
  // 勝った側を色で浮かせ、負けた側を沈める (winLoseTextStyle)
  const gameWinnerSide: 0 | 1 | null = intermission && intermission.winner !== Winner.DRAW
    ? (roundWonBy(intermission, 0) ? 0 : 1)
    : null;

  // カードの左右は MainWindow と同じく idxForSide で決める。そうしないと swapSlotConfigs 後の
  // 待機画面だけプログラムの左右が入れ替わって見え、第2ゲームが始まるとまた元に戻ってしまう。
  // 第1ゲーム前 (currentRound=0) は恒等写像なので COOL が左・HOT が右になる。
  const leftIdx  = idxForSide(0, currentRound);
  const rightIdx = idxForSide(1, currentRound);

  // 第2ゲームは先攻・後攻が入れ替わるぶん盤面も180°反転する (MainWindow と同じ条件)。
  // 待機中のプレビューも反転させておかないと、開始した瞬間に向きが変わって見える。
  const flip = doubleMode && currentRound === 1;

  // 参加者の手元で揃える枠は、揃うまで「だれが・何をするか」をカードに出す。揃ったら消す。
  // - TCP: 先攻・後攻 (= ポート) が試合ごとに変わるので、宛先を出す。観戦画面を見ながら
  //   繋いでもらえば、運営が IP とポートを読み上げずに済む
  // - 参加アプリ: 宛先は出さない (繋ぐのは受付の1回だけで、配った紙にある)。代わりに次にやることを頼む。
  //   だれに頼むかはすぐ上の名前で分かるので、案内の中で名前を繰り返さない
  // 参加コードはどちらにも出さない — スクリーンは誰にでも見える
  const localIP = serverStatus?.localIP ?? '';
  const noteFor = (c: ClientStatusPayload): CardNote | null => {
    if (c.type === 'tcp' && c.state === 'waiting' && localIP) {
      return { kind: 'address', host: localIP, port: String(c.port) };
    }
    const request = c.type === 'app' ? APP_REQUEST[c.state] : undefined;
    if (request) return { kind: 'request', lines: request };
    return null;
  };

  // 対戦カードの並びと勝ち上がり表は、画面の残りを分け合って**どちらも**空きいっぱいに拡大する。
  // 片方を自然な大きさのまま置くと、第1ゲームの結果が出ている間だけ勝ち上がり表が潰れてしまう。
  //
  // リキャップ (終わったゲーム) と対戦カード (これから始まるゲーム) は文で説明せず、
  // 大小・色の沈み/浮き・枠の有無で読み分けさせる。リキャップは「済んだ記録」なので
  // 小さく沈んだ色調の付箋のように、対戦カードは「これからの主役」なので一段大きく
  // 金枠 (= このアプリ全体で「次に行う」を表す色) で囲む
  const leftName  = clients ? tournamentNames?.[leftIdx]  ?? (clients[leftIdx].name  || '---') : '---';
  const rightName = clients ? tournamentNames?.[rightIdx] ?? (clients[rightIdx].name || '---') : '---';
  const leftNote  = clients ? noteFor(clients[leftIdx])  : null;
  const rightNote = clients ? noteFor(clients[rightIdx]) : null;
  // 案内を出す間はカードを広げる (IP や頼む文が窮屈にならないように)。左右の幅は揃えたままにする —
  // 片方だけ広げると中央のマップがずれる
  const wideCards = !!(leftNote || rightNote);

  const teamsRow = (
    <div style={sw.teams}>
      {clients && (
        <TeamCard
          idx={leftIdx} client={clients[leftIdx]}
          name={leftName} note={leftNote} wide={wideCards}
          large={!!intermission}
        />
      )}
      {/* マップ名・ターン数/アイテム数・盤面反転バッジは省く (compact) —
          運営はコントロールパネルで同じ情報を確認できるうえ、この画面は縦の余白が
          リキャップと取り合いになる。手動プレビュー (画面いっぱいに使う) では出したままにする */}
      {currentMap
        ? <MapPreview map={currentMap} theme={theme} flip={flip} label="" compact />
        : <div style={{ ...sw.vs, ...(intermission ? sw.vsLg : null) }}>VS</div>}
      {clients && (
        <TeamCard
          idx={rightIdx} client={clients[rightIdx]}
          name={rightName} note={rightNote} wide={wideCards}
          large={!!intermission}
        />
      )}
    </div>
  );

  const meeting = (
    <div style={{ ...sw.meeting, ...(intermission ? sw.meetingGapWide : null) }}>
      {/* 第1ゲームの結果 (2ゲーム制のインターミッション中のみ)。小さな付箋として上に置く —
          TournamentStandby の「たった今終わった試合」カードとは違い、ここでは主役ではない */}
      {intermission && (
        <div style={sw.recap}>
          <div style={sw.recapHead}>
            <span style={sw.recapTitle}>第1ゲームの結果</span>
            {/* 点数の並びだけでは、観客が2つの数字を見比べないと勝敗が分からない。
                一文で結果を言い切る (引き分けは「勝った」わけではないので地の色のまま) */}
            <span style={{
              ...sw.recapWinner,
              ...(intermission.winner === Winner.DRAW ? sw.recapWinnerDraw : null),
            }}>
              {intermission.winner === Winner.DRAW
                ? '引き分け'
                : `${recapDisplayNames![gameWinnerSide!]} の勝ち`}
            </span>
          </div>
          <div style={sw.recapDivider} />
          <div style={sw.recapRow}>
            <span style={{ ...sw.recapName, ...winLoseTextStyle(gameWinnerSide, 0) }}>
              {recapDisplayNames![idxForSide(0, intermission.round)]}
            </span>
            <span style={{ ...sw.recapScore, ...winLoseTextStyle(gameWinnerSide, 0) }}>
              {recapScore(intermission, 0, scoring)}
            </span>
            <span style={sw.recapDash}>—</span>
            <span style={{ ...sw.recapScore, ...winLoseTextStyle(gameWinnerSide, 1) }}>
              {recapScore(intermission, 1, scoring)}
            </span>
            <span style={{ ...sw.recapName, ...winLoseTextStyle(gameWinnerSide, 1) }}>
              {recapDisplayNames![idxForSide(1, intermission.round)]}
            </span>
          </div>
        </div>
      )}

      {/* これから戦うカード。リキャップと見分けがつくよう、インターミッション中だけ
          金枠のフレームに収めて主役として浮かせる (フレーム無しの通常時と地続きにしない)。
          枠の中にも「第◯ゲーム」を小さく置く — リキャップの見出し (第1ゲームの結果) と
          対になる位置 (マップの真上) に置くことで、対戦カード・マップがどちらのゲームの
          ものかを、文で説明せずカードの構造の対称性だけで読み取れるようにする */}
      {intermission ? (
        <div style={sw.teamsFrame}>
          <div style={sw.teamsFrameLabel}>{`第${currentRound + 1}ゲーム`}</div>
          {teamsRow}
        </div>
      ) : teamsRow}
    </div>
  );

  return (
    <div style={sw.root}>
      {/* タイトル */}
      <div style={sw.titleWrap}>
        <div style={sw.title}>{displayTitle}</div>
        <div style={sw.sub}>
          {/* インターミッション中は「第◯ゲーム」を下の金枠側 (マップの真上) で言うので、
              ここでは重ねて言わない (第1ゲーム開始前など、金枠がまだ無い間だけここで言う) */}
          {doubleMode && !intermission ? `第${currentRound + 1}ゲーム — ` : ''}対戦開始をお待ちください
        </div>
      </div>

      {/* リキャップが出ている間は勝ち上がり表を出さない (下の分岐) ので、その分の高さを
          そのままリキャップ側に渡せる。第1ゲームの結果は観客に見せたい情報の主役で、
          縮んだ勝ち上がり表と場所を取り合わせる理由が無い */}
      <FitArea
        maxScale={1.4}
        style={!tournament || intermission ? sw.meetingAreaAlone : sw.meetingArea}
      >
        {meeting}
      </FitArea>

      {/* 大会運営中は勝ち上がりを観客に見せる (待機中の間だけ)。
          第1ゲームの結果を見せている間は出さない (上の理由) */}
      {tournament && !intermission && (
        <div style={sw.bracket}>
          {hasQualifying(tournament.stage.format) ? (
            <QualifyingView
              state={tournament} phase={groupPhase} bracketView={tournament.bracketView}
              groupView={tournament.groupView}
            />
          ) : tournament.stage.format === 'league' ? (
            <LeagueTable
              matches={tournament.matches}
              participants={tournament.participants}
              standings={tournament.standings ?? []}
              upcomingMatchId={tournament.armedMatchId}
              fit
            />
          ) : (
            <BracketView
              matches={tournament.matches}
              participants={tournament.participants}
              upcomingId={tournament.armedMatchId}
              focusId={tournament.armedMatchId}
              view={tournament.bracketView}
              fit
            />
          )}
        </div>
      )}
    </div>
  );
}

/** 揃うまでカードに出す案内。TCP は宛先、参加アプリは次にやること */
type CardNote =
  | { kind: 'address'; host: string; port: string }
  | { kind: 'request'; lines: string[] };

function TeamCard({
  idx, name, client, note, wide = false, large = false,
}: {
  idx: 0 | 1; name: string; client: ClientStatusPayload; note: CardNote | null;
  /** 案内を出している間 (どちらかの枠で) の広いカード */
  wide?: boolean; large?: boolean;
}) {
  const { label, color, dark, pale } = TEAM_PALETTE[idx];
  const { state } = client;
  const badge = stateBadgeStyle(state);
  return (
    <div style={{ ...tc.card, ...(large ? tc.cardLg : null), ...(wide ? tc.cardWide : null), background: pale }}>
      <div style={{ ...tc.header, ...(large ? tc.headerLg : null), background: teamGradient(color, dark) }}>
        {label}
      </div>
      <div style={{ ...tc.name, ...(large ? tc.nameLg : null), color: dark }}>{name}</div>
      <div style={{ ...tc.badge, ...(large ? tc.badgeLg : null), ...badge }}>{slotStateLabel(client)}</div>
      {note?.kind === 'address' && (
        <div style={{ ...tc.address, borderColor: color }}>
          <div style={tc.addressTitle}>TCP の接続先</div>
          <div style={{ ...tc.addressHost, color: dark }}>{note.host}</div>
          <div style={tc.addressPort}>ポート <span style={{ ...tc.addressPortNum, color: dark }}>{note.port}</span></div>
        </div>
      )}
      {note?.kind === 'request' && (
        <div style={{ ...tc.address, borderColor: color }}>
          {note.lines.map(line => <div key={line} style={tc.requestText}>{line}</div>)}
        </div>
      )}
      {/* 相手の枠だけ案内が出ているときは、同じ大きさの空きを取ってカードの高さを揃える。
          高さが違うと、横並びのカードが中央揃えでずれて見える */}
      {!note && wide && <div style={{ ...tc.address, visibility: 'hidden' }} aria-hidden />}
    </div>
  );
}

// ── スタイル ──────────────────────────────────────────────────────────────────

const sw: Record<string, React.CSSProperties> = {
  root: {
    // 画面から出さない縦フレックス。中の2つの領域が、割り当てられた高さに合わせて自分で拡大・縮小する
    height: '100vh', display: 'flex', flexDirection: 'column',
    alignItems: 'stretch', justifyContent: 'center',
    background: BG_ROOT, fontFamily: FONT_UI, gap: 16, padding: '20px 16px',
    boxSizing: 'border-box', overflow: 'hidden',
  },
  // 対戦カード + マップ。大会運営中は画面を勝ち上がり表と分け合う
  meeting: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20,
  },
  // リキャップ (済んだゲーム) と対戦カード (次のゲーム) の間の余白を広く取る。
  // 隙間の大きさそのものを「別の場面」の合図にする — 文で「次は」と言わずに済む
  meetingGapWide: { gap: 40 },
  meetingArea:      { flex: '0 0 45%' },
  // 勝ち上がり表と場所を分け合わない場合 (大会に紐付かない / リキャップ表示中)。
  // 残りの高さを丸ごと渡す
  meetingAreaAlone: { flex: 1 },
  // 待機中に見せる勝ち上がり表。残りの高さを渡し、その中で図を最大化させる
  bracket: {
    flex: 1, minHeight: 0, width: '100%',
  },
  titleWrap: { textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8, flexShrink: 0 },
  title: { fontSize: 38, fontWeight: 800, letterSpacing: '0.05em', color: TEXT_PRIMARY },
  sub:   { fontSize: 16, color: TEXT_SECONDARY },
  teams: { display: 'flex', alignItems: 'center', gap: 32, flexShrink: 0 },
  vs: {
    fontSize: 28, fontWeight: 800, color: TEXT_MUTED,
    fontFamily: FONT_NUM, letterSpacing: '0.1em',
  },
  // インターミッション中は下のプレイヤーカードも一段大きくするので、VS も釣り合わせる
  vsLg: { fontSize: 34 },

  // これから戦うカードを収める枠。**インターミッション中だけ**使う。
  //
  // 金 (GOLD_BASE) は「準備完了だが運営の対応待ち」(結果確認・同点裁定) を表す色として
  // このアプリ全体で使っており、ここに使うと観客に「運営の対応待ち」の誤信号になりかねない。
  // カードの中身の COOL/HOT バッジがすでに「準備完了」を緑 (WIN) で示しているので、枠の色は
  // 状態を表す必要が無い。代わりに、この画面の「対戦カード」自体が使う中立の紫
  // (MATCH_STATUS_COLOR の ready = TURN_BASE、「対戦カード決定」= 対戦の準備が整った状態) を
  // 枠にも使い、上の緑カード (済んだ記録) と対になる「もう1枚のカード」として並べる
  teamsFrame: {
    padding: '24px 32px', borderRadius: RADIUS_LG,
    border: `2px solid ${TURN_LIGHT}`, background: TURN_PALE, boxShadow: SHADOW_MD,
  },
  // 枠の見出し。リキャップの見出し (recapTitle) と全く同じ大きさ・色にそろえる —
  // 同じ「カードの見出し」の形にすることで、2枚が対の関係だと伝わる
  teamsFrameLabel: {
    textAlign: 'center', fontSize: 14, fontWeight: 600, color: TEXT_SECONDARY,
    marginBottom: 14,
  },

  // 第1ゲームの結果 (2ゲーム制のインターミッション)。TournamentStandby の
  // 「たった今終わった試合」カード (matchResultCard) と同じ緑の骨格 (決着済みの色) に
  // 揃える — 振り返りとして観客がきちんと読める大きさ・濃さのまま出す。
  // 下の対戦カード (金枠) との違いは大きさではなく枠の色と並び順で付ける
  recap: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
    padding: '14px 32px 20px',
    background: WIN_PALE, border: `2px solid ${WIN_LIGHT}`,
    borderRadius: RADIUS_MD, boxShadow: SHADOW_SM,
  },
  recapHead: { display: 'flex', alignItems: 'center', gap: 14 },
  recapTitle: { fontSize: 14, fontWeight: 600, color: TEXT_SECONDARY },
  recapDivider: { width: '100%', borderTop: `1px solid ${WIN_LIGHT}` },
  recapRow:   { display: 'flex', alignItems: 'baseline', gap: 16 },
  // 左右で幅を揃えて初めて中央の score/dash が動かない。狭すぎると読めないので
  // 160px 確保しつつ、それでも収まらない名前は省略せず折り返す (文字が切り捨てられないように)
  recapName:  {
    fontSize: 20, fontWeight: 700, color: TEXT_SECONDARY, textAlign: 'center',
    width: 160, flexShrink: 0, lineHeight: 1.25, wordBreak: 'break-word',
  },
  recapScore: { fontSize: 30, fontWeight: 800, color: TEXT_SECONDARY, fontFamily: FONT_NUM },
  recapDash:  { fontSize: 20, color: TEXT_MUTED },
  // 「勝った」という結論そのものが観客に一番伝えたい情報なので、点数の内訳より小さくしすぎない
  recapWinner: { fontSize: 24, fontWeight: 800, color: WIN_BASE },
  // 引き分けは「勝った」わけではないので、勝者と同じ緑にはしない
  recapWinnerDraw: { color: TEXT_PRIMARY },
};

const tc: Record<string, React.CSSProperties> = {
  // 左右で幅を揃えないと、名前の長さでカードの幅が変わって中央のマップがズレる
  card: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
    padding: '0 0 20px',
    borderRadius: RADIUS_MD, overflow: 'hidden',
    boxShadow: SHADOW_MD, width: 220, flexShrink: 0,
  },
  header: {
    width: '100%', textAlign: 'center',
    color: '#fff', fontWeight: 800, fontSize: 20,
    padding: '14px 0', letterSpacing: '0.1em',
    marginBottom: 4,
  },
  name:  {
    width: '100%', boxSizing: 'border-box', padding: '0 12px',
    fontSize: 22, fontWeight: 800, textAlign: 'center',
    minHeight: 32, letterSpacing: '0.02em', wordBreak: 'break-word',
  },
  badge: {
    fontWeight: 700, fontSize: 12,
    padding: '5px 18px', borderRadius: 99, letterSpacing: '0.06em',
  },
  // 宛先を出している間のカード。IP (最長 15 文字) の左右に余白が残る幅にする
  cardWide: { width: 300 },
  // 繋ぐ宛先。IP とポートを分けて縦に置く — 1行にするとカードに収まらない
  address: {
    width: 'calc(100% - 32px)', boxSizing: 'border-box',
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4,
    // TCP の宛先 (3行) と参加アプリの頼みごと (1〜2行) とで高さを揃える
    minHeight: 108,
    padding: '10px 16px 12px', borderRadius: RADIUS_MD,
    border: '2px dashed', background: '#fff',
  },
  addressTitle:   { fontSize: 11, fontWeight: 600, color: TEXT_SECONDARY },
  addressHost:    { fontSize: 20, fontWeight: 800, fontFamily: FONT_NUM },
  addressPort:    { fontSize: 12, color: TEXT_SECONDARY },
  addressPortNum: { fontSize: 18, fontWeight: 800, fontFamily: FONT_NUM },
  requestText:    { fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY, textAlign: 'center' },

  // インターミッション中 (金枠フレームの中) だけ使う一段大きいサイズ。
  // リキャップの付箋より確実に大きくして、「こちらが主役」を大きさだけで伝える
  cardLg:   { width: 250 },
  headerLg: { fontSize: 23, padding: '16px 0' },
  nameLg:   { fontSize: 25 },
  badgeLg:  { fontSize: 13, padding: '6px 20px' },
};
