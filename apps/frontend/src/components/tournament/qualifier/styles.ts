import type { CSSProperties } from 'react';
import {
  BG_CARD, BORDER_COLOR, FONT_UI, GOLD_BASE, RADIUS_SM,
  TEXT_PRIMARY, TEXT_SECONDARY, WARN_PALE, WARN_TEXT, WIN_BASE,
} from '../../../ui';

// 決勝進出者のセクション (QualifierSection / QualifierConfirmRow) が共有する見た目。

export const card: CSSProperties = {
  background: BG_CARD, border: `1px solid ${BORDER_COLOR}`,
  borderRadius: 12, padding: 14,
  display: 'flex', flexDirection: 'column', gap: 8,
  minWidth: 0, boxSizing: 'border-box', fontFamily: FONT_UI, color: TEXT_PRIMARY,
};

export const sectionTitle: CSSProperties = { fontSize: 14, fontWeight: 700 };

export const hint: CSSProperties = {
  margin: 0, fontSize: 11, color: TEXT_SECONDARY, lineHeight: 1.6, overflowWrap: 'anywhere',
};

// 運営パネルは細い窓でも使うので、入りきらなければボタンを下の行へ折り返す
export const confirmRow: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flexWrap: 'wrap',
  borderTop: `1px solid ${BORDER_COLOR}`, paddingTop: 10, marginTop: 2,
};

export const btnBase: CSSProperties = {
  border: 'none', borderRadius: 999, cursor: 'pointer',
  fontFamily: FONT_UI, fontWeight: 700, flexShrink: 0,
};

export const btnPrimary: CSSProperties = {
  ...btnBase, background: WIN_BASE, color: '#fff', fontSize: 12, padding: '8px 16px',
};

export const btnGhost: CSSProperties = {
  ...btnBase, background: 'transparent', color: TEXT_SECONDARY,
  border: `1px solid ${BORDER_COLOR}`, fontWeight: 400, fontSize: 11, padding: '5px 12px',
};

export const warnRow: CSSProperties = {
  background: WARN_PALE, border: `1px solid ${GOLD_BASE}`, color: WARN_TEXT,
  borderRadius: RADIUS_SM, padding: '6px 10px', fontSize: 11,
};
