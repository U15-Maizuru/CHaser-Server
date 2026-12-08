import type { CSSProperties } from 'react';
import { BG_ROOT, FONT_UI, TEXT_PRIMARY, TEXT_SECONDARY } from '../../../ui';

// 観戦画面に全画面で出す大会の画面 (待機・参加者一覧・表彰) の骨格。
// 上段の見出しは自然な高さ、下段の figure が残りの高さを全部もらい、中で fit が図を最大化する。

export const screenFrame = {
  root: {
    height: '100vh', display: 'flex', flexDirection: 'column',
    alignItems: 'stretch', justifyContent: 'center',
    background: BG_ROOT, fontFamily: FONT_UI, gap: 16, padding: '20px 16px',
    boxSizing: 'border-box', overflow: 'hidden',
  },
  titleWrap: {
    textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8,
    alignItems: 'center', flexShrink: 0,
  },
  eyebrow: { fontSize: 14, color: TEXT_SECONDARY, letterSpacing: '0.1em' },
  title:   { fontSize: 34, fontWeight: 800, letterSpacing: '0.05em', color: TEXT_PRIMARY },
  sub:     { fontSize: 16, color: TEXT_SECONDARY },
  figure:  { flex: 1, minHeight: 0, width: '100%' },
} satisfies Record<string, CSSProperties>;
