import type { CSSProperties } from 'react';
import { BORDER_COLOR, STATE_READY } from './tokens';

/** 繋がっているかの丸。繋がっていれば塗る (参加コードの一覧・接続状況の行で同じ形にそろえる) */
export function ConnectionDot({ connected, size = 10, style }: {
  connected: boolean;
  size?:     number;
  style?:    CSSProperties;
}) {
  return (
    <span
      title={connected ? '接続中' : '未接続'}
      data-connected={connected || undefined}
      style={{
        width: size, height: size, borderRadius: size / 2, flexShrink: 0, boxSizing: 'border-box',
        border: `1px solid ${STATE_READY}`, background: connected ? STATE_READY : 'transparent',
        ...style,
      }}
    />
  );
}

/** ボタンの並びの中の、性質の切れ目を示す縦線 */
export function ToolbarSep() {
  return <span style={{ width: 1, alignSelf: 'stretch', background: BORDER_COLOR, margin: '0 3px', flexShrink: 0 }} />;
}
