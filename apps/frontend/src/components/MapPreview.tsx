import type { InlineMapData } from '@u15/ws-types';
import { MapObject } from '@u15/ws-types';
import { useTextures } from '../hooks/useTextures';
import { countObj } from '@u15/ws-types';
import { BOARD_COLOR } from '../lib/boardDraw';
import type { TextureKey } from '../hooks/useTextures';
import { MapThumbnail } from './MapThumbnail';
import {
  BG_CARD, BORDER_COLOR, RADIUS_MD, SHADOW_SM,
  TEXT_PRIMARY, TEXT_SECONDARY,
  TURN_BASE, TURN_LIGHT,
  FONT_NUM,
} from '../ui';

/**
 * これから戦うマップ。第2ゲーム前は対戦画面と同じ向き (反転) で見せる。
 *
 * `compact` はマップ名・数字の説明・凡例・盤面反転バッジを省いて盤面だけにする。
 * 運営席のコントロールパネルで同じ情報を確認できる場面 (SetupWaiting) で、
 * 縦に余裕が無いときに使う。画面いっぱいに映すとき (運営が映したマップ) は付けたままにする —
 * 観客はこの画面でマップの見方を知る (サイズ・ターン数・アイテム数・ブロック数、凡例)。
 */
export function MapPreview({ map, theme, flip, label, compact = false }: {
  map: InlineMapData; theme: string; flip: boolean; label: string; compact?: boolean;
}) {
  const tex = useTextures(theme);
  // 15×17 のマップでプレイヤーカードと釣り合う大きさ
  const cellSize = Math.max(4, Math.min(12, Math.floor(200 / Math.max(map.size.x, map.size.y))));
  const itemCount  = countObj(map.field as MapObject[][], MapObject.ITEM);
  const blockCount = countObj(map.field as MapObject[][], MapObject.BLOCK);
  return (
    <div style={mp.card}>
      {!compact && <div style={mp.name}>{label}</div>}
      <MapThumbnail
        field={map.field as MapObject[][]}
        size={map.size}
        teamFirstPoint={map.teamFirstPoint}
        textures={tex}
        cellSize={cellSize}
        flip={flip}
      />
      {!compact && (
        <div style={mp.meta} data-testid="map-meta">
          サイズ {map.size.x}×{map.size.y} ・ ターン {map.turn} ・ アイテム {itemCount} ・ ブロック {blockCount}
        </div>
      )}
      {!compact && <Legend tex={tex} />}
      {!compact && flip && <div style={mp.flip}>盤面反転</div>}
    </div>
  );
}

/**
 * 凡例。盤面と同じ絵 (テーマのテクスチャ) を床の上に置いて見せる。絵が読めていない間や
 * テーマに無い場合は、盤面の描画 (drawStaticBoard) が使うのと同じ色の四角で代える。
 */
function Legend({ tex }: { tex: Partial<Record<TextureKey, HTMLImageElement>> }) {
  const items: { key: TextureKey; color: string; label: string }[] = [
    { key: 'Block', color: BOARD_COLOR.block, label: 'ブロック' },
    { key: 'Item',  color: BOARD_COLOR.item,  label: 'アイテム' },
    { key: 'Cool',  color: BOARD_COLOR.cool,  label: 'COOL のスタート' },
    { key: 'Hot',   color: BOARD_COLOR.hot,   label: 'HOT のスタート' },
  ];
  return (
    <div style={mp.legend} data-testid="map-legend">
      {items.map(({ key, color, label }) => (
        <span key={key} style={mp.legendItem}>
          <span
            style={{
              ...mp.swatch,
              backgroundColor: tex[key] ? BOARD_COLOR.floor : color,
              ...(tex.Floor ? { backgroundImage: `url(${tex.Floor.src})`, backgroundSize: 'cover' } : null),
            }}
          >
            {tex[key] && <img src={tex[key]!.src} alt="" style={mp.swatchImg} />}
          </span>
          {label}
        </span>
      ))}
    </div>
  );
}

const mp: Record<string, React.CSSProperties> = {
  legend: {
    display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '4px 14px',
    fontSize: 11, color: TEXT_SECONDARY,
  },
  legendItem: { display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' },
  swatch: {
    width: 16, height: 16, borderRadius: 3, overflow: 'hidden', flexShrink: 0,
    display: 'inline-flex', border: `1px solid ${BORDER_COLOR}`,
  },
  swatchImg: { width: '100%', height: '100%', display: 'block' },
  card: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
    padding: '14px 18px', background: BG_CARD,
    borderRadius: RADIUS_MD, boxShadow: SHADOW_SM,
  },
  name: {
    fontSize: 14, fontWeight: 700, color: TEXT_PRIMARY,
    maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  meta: { fontSize: 11, color: TEXT_SECONDARY, fontFamily: FONT_NUM },
  flip: {
    fontSize: 11, fontWeight: 700, color: TURN_BASE, background: TURN_LIGHT,
    borderRadius: 99, padding: '3px 10px',
  },
};
