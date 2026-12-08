import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MapObject, type InlineMapData } from '@u15/ws-types';
import { MapPreview } from './MapPreview';

afterEach(() => cleanup());

const N = MapObject.NOTHING, B = MapObject.BLOCK, I = MapObject.ITEM;

// 4×3: ブロック 3、アイテム 2
const map = {
  size: { x: 4, y: 3 },
  turn: 150,
  teamFirstPoint: [{ x: 0, y: 0 }, { x: 3, y: 2 }],
  field: [
    [N, B, I, N],
    [B, N, N, I],
    [N, B, N, N],
  ],
} as unknown as InlineMapData;

describe('MapPreview (マップの説明)', () => {
  it('サイズ・ターン数・アイテム数・ブロック数を出す', () => {
    render(<MapPreview map={map} theme="Jewel" flip={false} label="決勝用マップ" />);
    expect(screen.getByText('決勝用マップ')).toBeInTheDocument();
    expect(screen.getByTestId('map-meta')).toHaveTextContent('サイズ 4×3 ・ ターン 150 ・ アイテム 2 ・ ブロック 3');
  });

  it('凡例 (ブロック / アイテム / COOL・HOT のスタート) を添える', () => {
    render(<MapPreview map={map} theme="Jewel" flip={false} label="x" />);
    const legend = screen.getByTestId('map-legend');
    for (const text of ['ブロック', 'アイテム', 'COOL のスタート', 'HOT のスタート']) {
      expect(legend).toHaveTextContent(text);
    }
  });

  it('compact では名前・数字・凡例を出さない (待機画面に小さく出す形)', () => {
    render(<MapPreview map={map} theme="Jewel" flip={false} label="x" compact />);
    expect(screen.queryByTestId('map-meta')).toBeNull();
    expect(screen.queryByTestId('map-legend')).toBeNull();
  });

  it('第2ゲームの向き (flip) では「盤面反転」と出す', () => {
    render(<MapPreview map={map} theme="Jewel" flip label="x" />);
    expect(screen.getByText('盤面反転')).toBeInTheDocument();
  });
});
