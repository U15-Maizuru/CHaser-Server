import type { CSSProperties, ReactNode } from 'react';
import {
  BG_CARD, BORDER_COLOR, COOL_PALE, FONT_NUM, GOLD_BASE, GOLD_LIGHT,
  RADIUS_SM, TEXT_MUTED, TEXT_PRIMARY, TEXT_SECONDARY,
} from '../../../ui';

// 順位表 (リーグ表 / BOT対戦予選の表) が共有する見た目と、決勝進出の凡例。

export const tableTitle: CSSProperties = { fontSize: 14, fontWeight: 700, color: TEXT_PRIMARY };

export const table: CSSProperties = {
  borderCollapse: 'collapse', fontSize: 12, background: BG_CARD,
  borderRadius: RADIUS_SM, minWidth: 'max-content',
};

export const th: CSSProperties = {
  padding: '6px 10px', fontSize: 10, fontWeight: 700, color: TEXT_SECONDARY,
  borderBottom: `1px solid ${BORDER_COLOR}`, textAlign: 'center', whiteSpace: 'nowrap',
};

export const td: CSSProperties = {
  padding: '6px 10px', borderBottom: `1px solid ${BORDER_COLOR}`,
  textAlign: 'center', whiteSpace: 'nowrap',
};

export const tdNum: CSSProperties = { ...td, fontFamily: FONT_NUM };

// 決勝トーナメントへ上がる行 (予選なしのリーグでは1位のみ)
export const rowTop: CSSProperties = { background: GOLD_LIGHT };

// 通過ライン。ここから下は上がれない、を1本の線で示す
export const cutLine: CSSProperties = { borderBottom: `2px solid ${GOLD_BASE}` };

// 表の下に添える注記
export const tableNote: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6,
  fontSize: 10, color: TEXT_MUTED, background: COOL_PALE,
  borderRadius: 8, padding: '6px 10px', alignSelf: 'flex-start',
};

/** rowTop の行が何を意味するかの凡例 */
export function AdvanceLegend({ count, children }: { count: number; children?: ReactNode }) {
  return (
    <div style={tableNote}>
      <span style={advanceSwatch} />上位 {count} 名が決勝トーナメントへ進出
      {children}
    </div>
  );
}

const advanceSwatch: CSSProperties = {
  display: 'inline-block', width: 12, height: 12, borderRadius: 2,
  background: GOLD_LIGHT, borderBottom: `2px solid ${GOLD_BASE}`, boxSizing: 'border-box',
};
