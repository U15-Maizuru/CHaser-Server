import { useEffect, useRef, useState } from 'react';
import type { GameEndPayload } from '@u15/ws-types';
import { resultLines } from '../lib/resultText';
import { COOL_COLOR, COOL_DARK, FONT_UI, HOT_COLOR, HOT_DARK, WIN_BASE, teamGradient } from '../ui';

/** 帯を出しておく長さ。決着演出 (DECISIVE_MS) が落ち着いて、会場が結果を読み終える程度 */
const RESULT_BANNER_MS = 3500;
const FADE_MS = 400;

interface Props {
  gameEnd:     GameEndPayload | null;
  /** 勝者の名前。引き分けなら null */
  winnerName:  string | null;
  /** 勝者の側 (0=COOL / 1=HOT)。帯の色に使う。引き分けなら null */
  winnerTeam:  0 | 1 | null;
}

/**
 * 観戦画面の盤面に重ねる、決着の帯。
 *
 * 下端の結果ピルだけだと、会場でいちばん見せたい瞬間が画面でいちばん小さい文字になる。
 * かといってフッターを大きくすると、その瞬間に盤面が縮んで動いてしまう。そこで盤面の上に
 * 一時的に重ね、RESULT_BANNER_MS で消す (下の決着演出 — 王冠・敗者の印 — はそのあと全部見える。
 * 結果ピルは残る)。
 *
 * 出すのは「決着していない → した」に変わった瞬間だけ。決着後に窓を開き直したときや、
 * 再描画のたびには出さない。
 */
export function ResultBanner({ gameEnd, winnerName, winnerTeam }: Props) {
  const [visible, setVisible] = useState(false);
  const prev = useRef<GameEndPayload | null>(gameEnd);

  useEffect(() => {
    const appeared = !prev.current && gameEnd;
    prev.current = gameEnd;
    if (!gameEnd) { setVisible(false); return; }
    if (!appeared) return;
    setVisible(true);
    const id = setTimeout(() => setVisible(false), RESULT_BANNER_MS);
    return () => clearTimeout(id);
  }, [gameEnd]);

  if (!gameEnd) return null;
  const { headline, reason } = resultLines(gameEnd, winnerName);
  const background = winnerTeam === 0 ? teamGradient(COOL_COLOR, COOL_DARK)
                   : winnerTeam === 1 ? teamGradient(HOT_COLOR, HOT_DARK)
                   : WIN_BASE;

  return (
    <div style={{ ...s.layer, opacity: visible ? 1 : 0 }} data-testid="result-banner" aria-hidden={!visible}>
      <div style={{ ...s.band, background }}>
        <div style={s.headline}>{headline}</div>
        {reason && <div style={s.reason}>{reason}</div>}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  layer: {
    position: 'absolute', inset: 0, pointerEvents: 'none',
    display: 'flex', alignItems: 'center',
    transition: `opacity ${FADE_MS}ms ease`,
  },
  band: {
    width: '100%', padding: '2.4vh 16px', textAlign: 'center', color: '#fff',
    fontFamily: FONT_UI, boxShadow: '0 6px 28px rgba(0,0,0,0.35)',
  },
  headline: {
    fontSize: 'clamp(1.6rem, 6vh, 4.5rem)', fontWeight: 800, lineHeight: 1.2,
    textShadow: '0 2px 10px rgba(0,0,0,0.3)', overflowWrap: 'anywhere',
  },
  reason: { fontSize: 'clamp(0.9rem, 2.8vh, 2rem)', fontWeight: 700, opacity: 0.92, marginTop: '0.6vh' },
};
