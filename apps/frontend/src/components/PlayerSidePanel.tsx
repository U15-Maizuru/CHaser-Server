import { useEffect, useRef, useState } from 'react';
import type {
  GameStateSnapshot,
  RoundResult,
  ServerStatusPayload,
} from '@u15/ws-types';
import { ITEM_POINT, roundPointsFor } from '@u15/ws-types';
import {
  koryuLiveRoundScore, koryuRoundScore, MAIZURU_SCORING, setResultFor, type ScoringContext,
} from '../lib/koryuDisplay';
import {
  BG_CARD,
  COOL_COLOR, COOL_DARK, COOL_PALE,
  HOT_COLOR,  HOT_DARK,  HOT_PALE,
  WIN_BASE, WIN_PALE, WIN_LIGHT,
  PENALTY_COLOR,
  TEXT_MUTED, TEXT_PRIMARY, GOLD_BRIGHT,
  SHADOW_SM, BORDER_COLOR,
  RADIUS_SM, RADIUS_MD,
  FONT_UI, FONT_NUM,
  teamGradient,
} from '../ui';
import { buildDim, TEAM_BOX_PAD_H, type PanelDim } from '../lib/panelDim';
import { computeRoundRow, type RoundRowData } from '../lib/roundRow';
import { useFitCorrection } from '../hooks/useFitCorrection';



interface Props {
  side:         0 | 1;
  snapshot:     GameStateSnapshot | null;
  serverStatus: ServerStatusPayload | null;
  width:        number;
  maxHeight:    number;
  /** 得点計算のルールセット (大会に紐付いていなければ舞鶴大会ルール扱い) */
  scoring?:     ScoringContext;
}

export function PlayerSidePanel({
  side, snapshot, serverStatus, width, maxHeight, scoring = MAIZURU_SCORING,
}: Props) {
  const roundResults = serverStatus?.roundResults ?? [];
  const doubleMode   = serverStatus?.doubleMode   ?? false;

  // 探索専用の非表示コピーの ref。実測はこちらで行い、画面に見えているカードは
  // 探索の途中経過に触れさせない (詳細は下のコメント)。
  const probeRef = useRef<HTMLDivElement>(null);

  // 探索の上限。2ゲーム制は行数が多いぶん先に高さが埋まるが、明細行は1行1項目で縦に詰まって
  // いるため、幅基準の等倍 (correction=1) では縦に余ることがある。1ゲーム制は行が「明細3行」と
  // 「合計ポイント」だけでさらに大きく余るので、上限をより高く開く。いずれも buildDim の
  // clampNum の max と幅からの逆算で頭打ちになるため、上限を上げても青天井にはならない。
  const maxCorrection = doubleMode ? 1.6 : 2.2;

  // 中身がカードの実高さに収まる最大の拡大率を実測で求める (詳細は useFitCorrection)
  const key = `${Math.round(width / 5)}|${Math.round(maxHeight / 5)}|${doubleMode}|${roundResults.length}`;
  const { correction, settled } = useFitCorrection(probeRef, { key, maxHeight, maxCorrection });

  // 画面に見せる値は「収束した値」だけ。探索中は correction が 1 → 収まる値へ複数フレーム
  // かけて動くが、それをそのまま画面に出すと数フレーム揺れて見える。
  // 初回 (まだ一度も収束していない) だけは表示するものが無いので隠して待つが、2回目以降の
  // 再探索 (ラウンド決着で「総合」欄が増えるときなど) では、探索が終わるまで**前回の表示を
  // そのまま出し続け**、新しい値が決まった瞬間に一度だけ切り替える。対戦中の画面が探索の
  // たびに暗転するのを避けるため。
  const [displayCorrection, setDisplayCorrection] = useState<number | null>(null);
  useEffect(() => {
    if (settled) setDisplayCorrection(correction);
  }, [settled, correction]);

  const probeDim   = buildDim(width, correction);
  const displayDim = buildDim(width, displayCorrection ?? 1);

  const renderContent = (dim: PanelDim) => doubleMode ? (
    <DoubleModeContent
      side={side}
      snapshot={snapshot}
      serverStatus={serverStatus}
      roundResults={roundResults}
      dim={dim}
      scoring={scoring}
    />
  ) : (
    <SingleModeContent
      side={side} snapshot={snapshot} roundResults={roundResults} dim={dim} scoring={scoring}
    />
  );

  return (
    <>
      <div style={{ ...s.card, width: displayDim.cardW, opacity: displayCorrection === null ? 0 : 1 }}>
        {renderContent(displayDim)}
      </div>
      {/* 測定専用の非表示コピー。画面には出さないが、探索中も実際にレイアウトされている
          必要があるので display:none ではなく画面外配置 + visibility:hidden にする */}
      <div ref={probeRef} style={{ ...s.card, ...s.probe, width: probeDim.cardW }} aria-hidden="true">
        {renderContent(probeDim)}
      </div>
    </>
  );
}

// ── 得点の表示 ────────────────────────────────────────────────────────────────

/** ボーナス値の表示。加点は符号付き (+50pt)、減点はそのまま (-9pt)、未加算は 0pt */
function bonusText(n: number): string {
  return n > 0 ? `+${n}pt` : `${n}pt`;
}

/** ボーナス値の色: 加点=ミント / 減点=オレンジ (盤面の自滅演出と同色) / 0=グレー */
function bonusColor(n: number): string {
  if (n > 0) return WIN_BASE;
  if (n < 0) return PENALTY_COLOR;
  return TEXT_MUTED;
}

// ── SingleModeContent (2ゲーム制OFF: 自分側のプレイヤーだけを表示) ────────────────────

// 1ゲーム制では idxForSide(side, 0) === side なので、画面側 (side) がそのまま team-index になる。
// 2ゲーム制の DoubleModeContent と同じく「1パネル = 自分側のプログラム」に揃え、左右で同じ表を
// 二重に出さない。勝敗はフッターの結果ピル、獲得アイテム数は上部スコアバーが既に大きく出して
// いるため、このパネルは得点計算の内訳 (アイテム → 一撃 → 総取り → 合計ポイント) に絞る。
function SingleModeContent({ side, snapshot, roundResults, dim, scoring }: {
  side: 0 | 1; snapshot: GameStateSnapshot | null; roundResults: RoundResult[]; dim: PanelDim;
  scoring: ScoringContext;
}) {
  // 1ゲーム制で roundResults が2件以上になることはない (リピート/リセットのたびに
  // RoundController.resetForNewGame() で消え、2ゲーム制への切り替えは setup 中のみ)
  const rr       = roundResults.find(r => r.round === 0);
  const finished = rr !== undefined;
  const isKoryu = scoring.ruleSet === 'koryu';

  const items = rr ? rr.scores[side] : (snapshot?.teamScore[side] ?? 0);
  // ゲーム中は確定していない一撃/総取り (舞鶴大会) や反則調整 (交流大会) を除いた素の値を
  // ライブ表示し、決着後に確定値へ切り替える
  const totalPoints = rr
    ? (isKoryu ? koryuRoundScore(rr, side, scoring) : roundPointsFor(rr, side))
    : (isKoryu ? koryuLiveRoundScore(items, scoring) : items * ITEM_POINT);

  const base  = side === 0 ? COOL_COLOR : HOT_COLOR;
  const dark  = side === 0 ? COOL_DARK  : HOT_DARK;
  const label = side === 0 ? 'COOL' : 'HOT';

  return (
    <>
      <div style={{ ...s.teamBox, gap: dim.teamBoxGap, paddingBottom: dim.teamBoxPadB }}>
        {/* グラデヘッダー: 自分側のプレイヤー */}
        <div style={{
          ...s.teamHeader,
          gap: dim.headerGap,
          padding: `${dim.headerPadV}px ${dim.headerPadH}px`, marginBottom: dim.headerMarginB,
          background: teamGradient(base, dark),
        }}>
          <span style={{ ...s.teamLabel, fontSize: dim.labelFont }}>{label}</span>
        </div>

        {/* 得点の明細。舞鶴大会ルールは一撃/総取りが決着後に確定するので、ゲーム中も同じ3行を
            描いて高さを確保し、終了の瞬間に行が増えて下の合計ポイントがずれないようにする
            (2ゲーム制の RoundLedger と同じ方針)。未確定は「—」で示す。
            交流大会ルールは一撃/総取りの仕組みが無いので、アイテム数の行だけ出す。 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: dim.rowGap }}>
          <LedgerRow
            label={isKoryu ? 'アイテム数' : 'アイテム'}
            value={isKoryu ? `${items}個` : `${items * ITEM_POINT}pt`} color={base}
            labelFont={dim.ledgerLabelFont} valueFont={dim.ledgerValueFont} gap={dim.rowGap}
          />
          {!isKoryu && (
            <>
              <LedgerRow
                label="一撃"
                value={finished ? bonusText(rr.strikeBonus[side]) : '—'}
                color={finished ? bonusColor(rr.strikeBonus[side]) : TEXT_MUTED}
                highlight={finished && rr.strikeBonus[side] !== 0}
                labelFont={dim.ledgerLabelFont} valueFont={dim.ledgerValueFont} gap={dim.rowGap}
              />
              <LedgerRow
                label="総取り"
                value={finished ? bonusText(rr.sweepBonus[side]) : '—'}
                color={finished ? bonusColor(rr.sweepBonus[side]) : TEXT_MUTED}
                highlight={finished && rr.sweepBonus[side] !== 0}
                labelFont={dim.ledgerLabelFont} valueFont={dim.ledgerValueFont} gap={dim.rowGap}
              />
            </>
          )}
        </div>
      </div>

      {/* ── 合計 (このパネルの主役) ── */}
      <div style={{ ...s.totalSection, padding: `${dim.totalPadV}px ${dim.totalPadH}px` }}>
        <div style={{
          ...s.totalHeader,
          fontSize: dim.soloTotalLabelFont, marginBottom: dim.totalHeaderMarginB, paddingTop: dim.totalHeaderPadT,
        }}>{isKoryu ? '合計得点' : '合計ポイント'}</div>
        <div style={{ ...s.soloTotalValue, fontSize: dim.soloTotalValueFont }}>
          {isKoryu ? totalPoints : `${totalPoints}pt`}
        </div>
      </div>
    </>
  );
}

// ── DoubleModeContent (2ゲーム制ON: ゲームごとに明細を分け、自分側だけの成績を出す) ──────


function DoubleModeContent({ side, snapshot, serverStatus, roundResults, dim, scoring }: {
  side: 0 | 1; snapshot: GameStateSnapshot | null;
  serverStatus: ServerStatusPayload | null; roundResults: RoundResult[]; dim: PanelDim;
  scoring: ScoringContext;
}) {
  const isKoryu = scoring.ruleSet === 'koryu';
  const rows: [RoundRowData, RoundRowData] = [
    computeRoundRow(side, 0, roundResults, serverStatus, snapshot, scoring),
    computeRoundRow(side, 1, roundResults, serverStatus, snapshot, scoring),
  ];
  // 進行中ゲームの分も含めてライブ更新したいので、確定分だけを扱う computeSetResult の
  // totals ではなく行データから合算する。2ゲームとも確定した時点では totals と一致するため、
  // 下の勝者判定と食い違うことはない。
  const sideTotalPoints = rows[0].subtotal + rows[1].subtotal;

  // 競技ルール: 勝利数が多い方が勝者、同数なら合計 (舞鶴大会=合計ポイント / 交流大会=獲得アイテム数合計)。
  // 勝利数は確定したゲームだけを数える。
  const setResult = setResultFor(roundResults, scoring);
  const wins   = setResult.wins[side];
  const draws  = setResult.draws;
  const losses = roundResults.length - wins - draws;
  const winsText = `${wins}勝${losses}敗${draws > 0 ? `${draws}分` : ''}`;

  // 2ゲームとも終わってから、試合勝者のマークと「何で決まったか」の強調を出す
  const setComplete = serverStatus?.phase === 'finished' && roundResults.length >= 2;
  const isSetWinner = setComplete && setResult.winnerSide === side;
  const wonByWins   = isSetWinner && setResult.decidedBy === 'wins';
  const wonByPoints = isSetWinner && setResult.decidedBy === 'points';

  return (
    <>
      <RoundLedger row={rows[0]} dim={dim} isKoryu={isKoryu} />
      <RoundLedger row={rows[1]} dim={dim} isKoryu={isKoryu} />

      {/* ── 総合 (この画面側=このプログラム自身の2ゲームの成績) ── */}
      <div style={{
        ...s.totalSection,
        padding: `${dim.totalPadV}px ${dim.totalPadH}px`,
        // 枠は内側に描く (inset shadow)。外形の高さが変わらないので、パネルの
        // フォントサイズを決める二分探索の測定結果に影響しない。
        ...(isSetWinner ? { boxShadow: `inset 0 0 0 3px ${WIN_BASE}` } : null),
      }}>
        <div style={{
          ...s.totalHeader,
          fontSize: dim.totalHeaderFont, marginBottom: dim.totalHeaderMarginB, paddingTop: dim.totalHeaderPadT,
        }}>{isSetWinner ? '🏆 総合' : '⭐ 総合'}</div>

        {/* 勝敗数 = 勝者を決める第1基準。決め手になったときは枠で示す */}
        <div style={{
          ...s.winsBox,
          padding: `${dim.winsPadV}px 0`, marginBottom: dim.rowGap,
          ...(wonByWins ? { background: WIN_LIGHT, boxShadow: `inset 0 0 0 2px ${WIN_BASE}` } : null),
        }}>
          <span style={{ ...s.winsValue, fontSize: dim.winsFont }}>{winsText}</span>
        </div>

        {/* 合計 = 勝利数が並んだときの第2基準 (舞鶴大会=合計ポイント / 交流大会=獲得アイテム数合計) */}
        <div style={{
          ...s.totalPointsBox,
          padding: `${dim.winsPadV}px ${dim.rowGap}px`,
          ...(wonByPoints ? { background: WIN_LIGHT, boxShadow: `inset 0 0 0 2px ${WIN_BASE}` } : null),
        }}>
          <LedgerRow
            label="合計" value={isKoryu ? `${sideTotalPoints}` : `${sideTotalPoints}pt`} color={WIN_BASE}
            labelFont={dim.subLabelFont} valueFont={dim.subValueFont} gap={dim.rowGap}
          />
        </div>
      </div>
    </>
  );
}

function RoundLedger({ row, dim, isKoryu }: { row: RoundRowData; dim: PanelDim; isKoryu: boolean }) {
  const base = row.idx === 0 ? COOL_COLOR : HOT_COLOR;
  const dark = row.idx === 0 ? COOL_DARK  : HOT_DARK;
  const pale = row.idx === 0 ? COOL_PALE  : HOT_PALE;

  const blank    = row.status === 'pending';
  const finished = row.status === 'finished';
  const live     = row.status === 'live';
  // 一撃/総取りが確定するのは決着後だけ。ゲーム中は「—」で未確定を示す
  const bonusPlaceholder = blank ? '' : '—';

  return (
    <div style={{ ...s.teamBox, gap: dim.teamBoxGap, paddingBottom: dim.teamBoxPadB }}>
      {/* グラデヘッダー: 第何ゲームか + そのゲームのプレイヤー (COOL/HOT) + 勝敗 */}
      <div style={{
        ...s.teamHeader,
        gap: dim.headerGap,
        padding: `${dim.headerPadV}px ${dim.headerPadH}px`, marginBottom: dim.headerMarginB,
        background: teamGradient(base, dark),
      }}>
        <span style={{ ...s.roundNum, fontSize: dim.badgeFont, ...(live ? { opacity: 1 } : null) }}>第{row.round + 1}ゲーム</span>
        <span style={{ ...s.teamLabel, fontSize: dim.labelFont }}>{row.label}</span>
        {/* 進行中のゲームの目印。終わったゲームの WIN/LOSE バッジと同じ位置・同じ大きさで、
            2ゲーム制の第2ゲーム中に「いま見ているのはどっちか」が見出しだけで分かるようにする */}
        {live && (
          <span style={{
            ...s.outcomeBadge,
            fontSize: dim.badgeFont, padding: `${dim.badgePadV}px ${dim.badgePadH}px`,
            // 終わったゲームの WIN (白べた) / LOSE (半透明) と見分けがつくよう、黄色の背景にする
            background: GOLD_BRIGHT, color: TEXT_PRIMARY,
          }}>対戦中</span>
        )}
        {row.outcome && (
          <span style={{
            ...s.outcomeBadge,
            fontSize: dim.badgeFont, padding: `${dim.badgePadV}px ${dim.badgePadH}px`,
            // 勝ったゲームだけ白ベタで強く出し、勝利数の数え上げが目で追えるようにする
            background: row.outcome === 'WIN' ? '#fff' : 'rgba(255,255,255,0.25)',
            color:      row.outcome === 'WIN' ? base   : '#fff',
          }}>{row.outcome}</span>
        )}
      </div>

      {/* 明細は pending/live/finished のどの状態でも同じ行数を描画し、高さをゲーム開始前から
          確保しておく。そうしないと 未対戦→ゲーム中→終了 と状態が進むたびにこの行の高さが
          変わり、下に続く行や総合欄の表示位置がズレてしまう。
          pending 時は中身を空にし、「未対戦」バッジを中央に重ねて表示する。 */}
      <div style={{ position: 'relative' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: dim.rowGap }}>
          {/* 舞鶴大会ルール: アイテムは個数ではなくポイント (獲得数×10) で出す。下の一撃/総取りと
              単位がそろい、アイテム + 一撃 + 総取り = 小計 と足し算で読める。
              交流大会ルールは一撃/総取りの仕組みが無いので、アイテム数の行だけ出す
              (獲得数はアイテム数×3±残りターン数、または反則調整後の獲得アイテム数)。
              獲得数そのものは上部スコアバーが大きく表示している。 */}
          <LedgerRow
            label={blank ? '' : (isKoryu ? 'アイテム数' : 'アイテム')}
            value={blank ? '' : (isKoryu ? `${row.items}個` : `${row.items * ITEM_POINT}pt`)}
            color={base}
            labelFont={dim.ledgerLabelFont} valueFont={dim.ledgerValueFont} gap={dim.rowGap}
          />
          {!isKoryu && (
            <>
              <LedgerRow
                label={blank ? '' : '一撃'}
                value={finished ? bonusText(row.strikeBonus) : bonusPlaceholder}
                color={finished ? bonusColor(row.strikeBonus) : TEXT_MUTED}
                highlight={finished && row.strikeBonus !== 0}
                labelFont={dim.ledgerLabelFont} valueFont={dim.ledgerValueFont} gap={dim.rowGap}
              />
              <LedgerRow
                label={blank ? '' : '総取り'}
                value={finished ? bonusText(row.sweepBonus) : bonusPlaceholder}
                color={finished ? bonusColor(row.sweepBonus) : TEXT_MUTED}
                highlight={finished && row.sweepBonus !== 0}
                labelFont={dim.ledgerLabelFont} valueFont={dim.ledgerValueFont} gap={dim.rowGap}
              />
            </>
          )}

          <div style={{ ...s.ledgerDivider, margin: `${dim.dividerMargin}px 0` }} />

          <LedgerRow
            label={blank ? '' : (isKoryu ? '獲得数' : '小計')}
            value={blank ? '' : (isKoryu ? `${row.subtotal}` : `${row.subtotal}pt`)}
            color={base}
            labelFont={dim.subLabelFont} valueFont={dim.subValueFont} gap={dim.rowGap}
          />
        </div>
        {blank && (
          <div style={{
            position: 'absolute', inset: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <span style={{
              ...s.outcomeBadge, fontSize: dim.badgeFont,
              padding: `${dim.badgePadV}px ${dim.badgePadH}px`,
              background: pale, color: base,
            }}>未対戦</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ── LedgerRow (ラベル左・値右の明細1行) ────────────────────────────────────────

function LedgerRow({ label, value, color, labelFont, valueFont, gap, highlight = false }: {
  label: string; value: string; color: string;
  labelFont: number; valueFont: number; gap: number;
  /** 一撃/総取りが加点・減点として確定した行のラベルを、太字にして value と同じ色にする */
  highlight?: boolean;
}) {
  // 強調はラベルの太字と色合わせだけにとどめる (枠や地色を付けると目立ちすぎる)。
  // 字の太さだけなので行の高さも幅も動かず、ゲーム終了の瞬間に下の行がずれない。
  return (
    <div style={{ ...rowS.wrap, gap }}>
      {/* 空文字だと行送りが発生せず高さが潰れるため、非改行スペースで行の高さを確保する */}
      <span style={{
        ...rowS.label, fontSize: labelFont,
        ...(highlight ? { color, fontWeight: 700 } : null),
      }}>{label || ' '}</span>
      <span style={{ ...rowS.value, fontSize: valueFont, color }}>{value || ' '}</span>
    </div>
  );
}

const rowS: Record<string, React.CSSProperties> = {
  // fontSize/gap はレンダー時に dim (パネル幅連動) で上書きされる
  wrap: {
    display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
    minWidth: 0, width: '100%', lineHeight: 1.25,
  },
  label: {
    color: TEXT_MUTED, letterSpacing: '0.04em',
    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
  },
  value: {
    fontFamily: FONT_NUM, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0,
  },
};

// ── Styles ───────────────────────────────────────────────────────────────────
// width/padding/gap/fontSize の多くはレンダー時に dim (パネル幅連動) で上書きされる

const s: Record<string, React.CSSProperties> = {
  card: {
    display: 'flex', flexDirection: 'column', gap: 0,
    background: BG_CARD, borderRadius: RADIUS_MD, boxShadow: SHADOW_SM,
    flexShrink: 0,
    // 実測補正が効くまでの一瞬 (フルスケール描画時) に内容がはみ出ても下端が無言で消えないよう、
    // 縦方向は auto (必要なら軽くスクロール) にする。横方向は cardW を超えないよう hidden のまま。
    overflowX: 'hidden', overflowY: 'auto', fontFamily: FONT_UI,
    alignSelf: 'stretch',  // 親の高さに合わせて縦に伸びる
    // 初回表示だけ、収まる値が決まるまで隠してからふわっと現れる (2回目以降の再探索では
    // 前回表示をそのまま出し続けるので opacity は動かない。PlayerSidePanel 側を参照)
    transition: 'opacity 0.18s ease',
  },
  // 探索専用の非表示コピー。画面外に固定配置し、レイアウトフローと見た目の両方から外す
  probe: {
    position: 'fixed', top: 0, left: -9999, visibility: 'hidden', pointerEvents: 'none',
  },
  teamBox: {
    display: 'flex', flexDirection: 'column',
    padding: `0 ${TEAM_BOX_PAD_H}px`,
    borderBottom: `1px solid ${BORDER_COLOR}`,
  },
  teamHeader: {
    display: 'flex', alignItems: 'center',
    margin: `0 -${TEAM_BOX_PAD_H}px`,
    color: '#fff',
  },
  roundNum: { fontWeight: 600, opacity: 0.85, whiteSpace: 'nowrap' },
  teamLabel: { fontWeight: 700, letterSpacing: '0.08em', whiteSpace: 'nowrap' },
  outcomeBadge: {
    fontWeight: 700, whiteSpace: 'nowrap', letterSpacing: '0.04em',
    borderRadius: 99, marginLeft: 'auto',
  },
  ledgerDivider: { height: 1, background: BORDER_COLOR },
  totalSection: {
    background: WIN_PALE,
  },
  totalHeader: {
    fontWeight: 700, color: WIN_BASE,
    letterSpacing: '0.06em',
    // フォント差で見積り (LABEL_EM) をわずかに超えても「合計ポイント」を折り返させない
    whiteSpace: 'nowrap',
  },
  winsBox: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    borderRadius: RADIUS_SM,
  },
  winsValue: {
    fontWeight: 700, color: WIN_BASE, letterSpacing: '0.02em',
    whiteSpace: 'nowrap', lineHeight: 1.15,
  },
  totalPointsBox: { borderRadius: RADIUS_SM },
  // 1ゲーム制の合計ポイント (明細行を介さない単独の大きい数値)
  soloTotalValue: {
    fontFamily: FONT_NUM, fontWeight: 700, color: WIN_BASE,
    textAlign: 'center', lineHeight: 1.05,
    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
  },
};
