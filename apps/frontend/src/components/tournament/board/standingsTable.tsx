import type { CSSProperties } from 'react';
import {
  BG_CARD, BORDER_COLOR, FONT_NUM, GOLD_LIGHT, RADIUS_SM, TEXT_SECONDARY,
} from '../../../ui';

// 順位表 (リーグ表) の見た目。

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

// 1位の行
export const rowTop: CSSProperties = { background: GOLD_LIGHT };
