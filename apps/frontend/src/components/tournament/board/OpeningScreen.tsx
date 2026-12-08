import { useEffect, useState } from 'react';
import type { TournamentStatePayload } from '@u15/ws-types';
import { FitArea } from '../../FitArea';
import { ParticipantListScreen } from './ParticipantListScreen';
import { FONT_UI, GOLD_BASE, GOLD_LIGHT, TEXT_MUTED, TEXT_PRIMARY, TEXT_SECONDARY } from '../../../ui';

// 大会のオープニング。まだ1試合もしていない大会を運営し始めたとき、観戦画面に
// いきなり対戦表を出さず、開幕の画面から入る (displayView === 'opening')。
//
//   ⓪ 静止画    … 大会名だけのタイトル画面。運営が「オープニングを流す」を押すまで動かない
//   ① タイトル  … 押した瞬間、静止画のまま光が走り、「まもなく開幕」が消える
//   ② 参加者一覧 … 表示タブの「参加者一覧」と同じ画面に切り替え、1行ずつ出して止まる
//
// 流し始めるのは運営の合図 (`openingStartedAt`)。開会式の進み具合は会場ごとに違うので、
// 画面が出た時点で勝手に流すと、挨拶の途中で演出が終わってしまう。
// 名簿の見せ方を別に作らないのは、運営が後で「参加者一覧」を出し直したときに
// 同じ画面が出るようにするため。
// ②のまま、運営が終える (「この試合を準備」/ 表示タブで「進行に合わせる」) まで出し続ける。
// 組み合わせの表はオープニングには含めない — 終えたあとの待機画面がそのまま表を出す。
//
// ⓪→① は同じ組版のまま動きだけを足す (静止画が消えて組み直されるように見せない)。
// 配色は待機画面・参加者一覧と同じ明るい地。①から②、②から待機画面へ切り替わったときに、
// 別の画面に飛んだように見えないようにする。

type Step = 'still' | 'title' | 'entry';

/** ①の長さ */
const TITLE_MS = 3500;
/** ②で1行ぶん遅らせる間隔の上限と、1枚のカードを出し切るまでの上限 (大人数でも間延びさせない) */
const ROW_STEP_MAX_MS = 110;
const ROWS_SPREAD_MAX_MS = 2800;
/** ②で最初の行が出るまで (見出しとカードの枠を先に見せる) */
const ROWS_START_MS = 1100;
/** ②で複数のカード (リーグ) を少しずつずらす間隔 */
const CARD_STEP_MS = 200;

/**
 * 流し始めてから elapsed ms 経ったときの段。
 * 観戦画面を途中で開き直した (再読み込みした) ときも、流し終えていれば②から出す。
 * 出場者がいなければ①のまま止まる
 */
export function stepAt(elapsed: number, hasEntrants: boolean): Exclude<Step, 'still'> {
  return hasEntrants && elapsed >= TITLE_MS ? 'entry' : 'title';
}

/** 待機画面の地 (BG_ROOT) と同じ明るさのまま、中央だけ少し明るくして舞台らしくする */
const STAGE_BG = 'radial-gradient(ellipse at 50% 38%, #ffffff 0%, #f6f1ff 48%, #fbeef6 100%)';

const KEYFRAMES = `
@keyframes u15-op-fade { from { opacity: 0 } to { opacity: 1 } }
@keyframes u15-op-out  { from { opacity: 1 } to { opacity: 0 } }
@keyframes u15-op-line { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes u15-op-shine { from { background-position: 150% 0 } to { background-position: -50% 0 } }
@keyframes u15-op-rise {
  from { opacity: 0; transform: translateY(24px) }
  to   { opacity: 1; transform: none }
}`;

// ② の演出。参加者一覧の画面 (ParticipantListScreen → EntryCardsBoard) には手を入れず、
// あちらが付けている data-* の印と並び順の CSS 変数 (--c: カード, --i: 行) を外から掴む。
// 表示タブから参加者一覧を出したときは、この CSS が無いので今までどおり一度に出る。
//
// 華美にしないため、動きはどれも一度きりで止まる (繰り返す光や揺れは付けない)。
// 金は「番号が出た瞬間」「見出しの線」「出そろったあとの一筋」の3か所だけ。
const LIST_CSS = `
@keyframes u15-op-card {
  from { opacity: 0; transform: translateY(18px) scale(0.985) }
  to   { opacity: 1; transform: none }
}
@keyframes u15-op-row {
  from { opacity: 0; transform: translateX(-16px) }
  to   { opacity: 1; transform: none }
}
@keyframes u15-op-no {
  0%, 35% { background: ${GOLD_BASE}; color: #fff; box-shadow: 0 0 0 4px rgba(221,170,34,0.25) }
  100%    { background: ${GOLD_LIGHT}; color: ${GOLD_BASE}; box-shadow: 0 0 0 0 rgba(221,170,34,0) }
}
@keyframes u15-op-underline {
  0%   { transform: scaleX(0); opacity: 1 }
  60%  { transform: scaleX(1); opacity: 1 }
  100% { transform: scaleX(1); opacity: 0 }
}
@keyframes u15-op-sweep {
  from { transform: translateX(-130%) skewX(-18deg) }
  to   { transform: translateX(430%) skewX(-18deg) }
}
.u15-op-list [data-list-head] { animation: u15-op-rise 0.8s cubic-bezier(.2,.8,.3,1) 0.1s both }
.u15-op-list [data-entry-card] {
  position: relative; overflow: hidden;
  animation: u15-op-card 0.8s cubic-bezier(.2,.8,.3,1) calc(0.45s + var(--c) * ${CARD_STEP_MS}ms) both;
}
.u15-op-list [data-entry-head] { position: relative }
.u15-op-list [data-entry-head]::after {
  content: ''; position: absolute; left: 0; right: 0; bottom: -2px; height: 2px;
  background: ${GOLD_BASE}; transform-origin: left;
  animation: u15-op-underline 1.4s ease calc(0.8s + var(--c) * ${CARD_STEP_MS}ms) both;
}
.u15-op-list [data-entry-row] {
  animation: u15-op-row 0.6s cubic-bezier(.2,.8,.3,1)
    calc(${ROWS_START_MS}ms + var(--c) * ${CARD_STEP_MS}ms + var(--i) * var(--op-step)) both;
}
.u15-op-list [data-entry-no] {
  animation: u15-op-no 1.2s ease
    calc(${ROWS_START_MS}ms + var(--c) * ${CARD_STEP_MS}ms + var(--i) * var(--op-step)) both;
}
.u15-op-list [data-entry-card]::after {
  content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 30%; pointer-events: none;
  background: linear-gradient(100deg, transparent, rgba(255,243,204,0.7), transparent);
  animation: u15-op-sweep 1.6s ease-in-out calc(var(--op-shine) + var(--c) * ${CARD_STEP_MS}ms) both;
}`;

/** ②の1行ぶんの遅れ。人数の多いカードでも ROWS_SPREAD_MAX_MS で出し切る */
export function rowStepMs(maxRows: number): number {
  return maxRows <= 1 ? 0 : Math.min(ROW_STEP_MAX_MS, ROWS_SPREAD_MAX_MS / (maxRows - 1));
}

export interface OpeningScreenProps {
  state:        TournamentStatePayload;
  displayTitle: string;
}

export function OpeningScreen({ state, displayTitle }: OpeningScreenProps) {
  const startedAt = state.openingStartedAt;
  // 運営BOT はエントリーではないので出さない
  const entrants = state.participants.filter(p => !p.isBot);
  const hasEntrants = entrants.length > 0;

  const [step, setStep] = useState<Step>('still');
  // 流し始めた時刻が変わるたびに頭から (「流し直す」)。null に戻れば静止画へ
  useEffect(() => {
    if (startedAt === null) { setStep('still'); return; }
    // 別の PC の時計とずれていても負にはしない
    const elapsed = Math.max(0, Date.now() - startedAt);
    setStep(stepAt(elapsed, hasEntrants));
    if (!hasEntrants || elapsed >= TITLE_MS) return;
    const timer = setTimeout(() => setStep('entry'), TITLE_MS - elapsed);
    return () => clearTimeout(timer);
    // 参加者の並びが変わっても流し直さない (合図は startedAt だけ)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAt]);

  const playing = step === 'title';

  if (step === 'entry') {
    // 1枚のカードに並ぶ人数の最大 (リーグ分けがあればリーグごと、無ければ全員で1枚)
    const groups  = state.groups ?? [];
    const maxRows = groups.length > 0
      ? Math.max(...groups.map(g => g.participantIds.length))
      : entrants.length;
    const stepMs  = rowStepMs(maxRows);
    const vars = {
      '--op-step':  `${stepMs}ms`,
      // 最後の行が出そろってから、カードの上に光を一筋だけ通す
      '--op-shine': `${ROWS_START_MS + stepMs * Math.max(0, maxRows - 1) + 900}ms`,
    } as React.CSSProperties;
    return (
      <div
        className="u15-op-list" data-testid="opening" data-step={step}
        style={{ ...vars, animation: 'u15-op-fade 0.5s ease both' }}
      >
        <style>{KEYFRAMES + LIST_CSS}</style>
        <ParticipantListScreen state={state} displayTitle={displayTitle} />
      </div>
    );
  }

  return (
    <div style={s.root} data-testid="opening" data-step={step}>
      <style>{KEYFRAMES}</style>

      {(
        // 大会名は折り返さず、1行のまま画面幅に合わせて縮める (長い名前が語の途中で割れないように)
        <FitArea maxScale={1.6} style={s.fill}>
          <div style={s.center}>
            <div style={s.eyebrow}>{displayTitle}</div>
            <div style={{ ...s.bigTitle, ...(playing ? s.bigTitlePlaying : null) }}>{state.name}</div>
            <div style={{ ...s.line, ...(playing ? { animation: 'u15-op-line 1.4s cubic-bezier(.3,.7,.2,1) both' } : null) }} />
            {/* 静止画のときだけの一言。流し始めたら消す (「まもなく」ではなくなる) */}
            <div style={{ ...s.soon, ...(playing ? { animation: 'u15-op-out 0.8s ease both' } : null) }}>
              まもなく開幕
            </div>
          </div>
        </FitArea>
      )}

    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  root: {
    height: '100vh', display: 'flex', flexDirection: 'column',
    alignItems: 'stretch', justifyContent: 'center',
    fontFamily: FONT_UI, gap: 16, padding: '20px 16px',
    boxSizing: 'border-box', overflow: 'hidden',
    background: STAGE_BG, color: TEXT_PRIMARY,
  },

  // ① タイトル
  fill: { flex: 1, minHeight: 0 },
  center: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22, textAlign: 'center',
    padding: '0 32px',
  },
  eyebrow:  { fontSize: 22, color: TEXT_SECONDARY, letterSpacing: '0.2em' },
  bigTitle: {
    fontSize: 64, fontWeight: 900, color: TEXT_PRIMARY, lineHeight: 1.2, whiteSpace: 'nowrap',
    letterSpacing: '0.04em', textShadow: '0 6px 28px rgba(153,102,221,0.22)',
  },
  // 流し始めた瞬間、文字の上を金の光が1回走る。
  // 影はここでは外す — 文字で切り抜いた背景の下に影があると、透けて文字が濁る
  bigTitlePlaying: {
    textShadow: 'none',
    color: 'transparent', WebkitBackgroundClip: 'text', backgroundClip: 'text',
    backgroundImage: `linear-gradient(100deg, ${TEXT_PRIMARY} 40%, ${GOLD_BASE} 50%, ${TEXT_PRIMARY} 60%)`,
    backgroundSize: '250% 100%',
    animation: 'u15-op-shine 1.6s ease-in-out 0.2s both',
  },
  line: {
    width: '100%', minWidth: 480, height: 3, borderRadius: 2,
    background: `linear-gradient(90deg, transparent, ${GOLD_BASE}, transparent)`,
    transformOrigin: 'center',
  },
  soon:    { marginTop: 28, fontSize: 18, color: TEXT_MUTED, letterSpacing: '0.5em' },
};
