import { MapObject, mirrorPoint } from '@u15/ws-types';
import type { InlineMapData, Point } from '@u15/ws-types';

// マップエディタが編集するマップと、道具でマスを書き換える純関数。

export interface EditableMap {
  field: MapObject[][];
  size: Point;
  turn: number;
  teamFirstPoint: [Point, Point];
}

export type Tool = 'nothing' | 'block' | 'item' | 'startCool' | 'startHot';

export const defaultEditableMap: EditableMap = {
  field: Array.from({ length: 17 }, () => Array(15).fill(MapObject.NOTHING)),
  size:  { x: 15, y: 17 },
  turn:  100,
  teamFirstPoint: [{ x: 1, y: 8 }, { x: 13, y: 8 }],
};

/** EditableMap / InlineMapData の相互変換 (余分なフィールドを落として送る) */
export function toInlineMapData(map: EditableMap): InlineMapData {
  return { field: map.field, size: map.size, turn: map.turn, teamFirstPoint: map.teamFirstPoint };
}

/** 編集用の複製。field と開始位置は配列ごと複製し、元のマップと共有しない */
export function cloneEditableMap(map: EditableMap): EditableMap {
  return {
    ...map,
    field: map.field.map(r => [...r]),
    teamFirstPoint: [{ ...map.teamFirstPoint[0] }, { ...map.teamFirstPoint[1] }],
  };
}

export function emptyField(x: number, y: number): MapObject[][] {
  return Array.from({ length: y }, () => Array(x).fill(MapObject.NOTHING));
}

/**
 * (col, row) のマスに道具を使ったマップを返す。盤面の外なら null。
 * `symmetry` のときは点対称の位置にも同じものを置く (開始位置なら相手の開始位置を対称に動かす)。
 */
export function applyTool(
  map: EditableMap, tool: Tool, col: number, row: number, symmetry: boolean,
): EditableMap | null {
  if (col < 0 || col >= map.size.x || row < 0 || row >= map.size.y) return null;

  const next = cloneEditableMap(map);
  if (tool === 'startCool' || tool === 'startHot') {
    const idx = tool === 'startCool' ? 0 : 1;
    next.teamFirstPoint[idx] = { x: col, y: row };
    if (symmetry) {
      next.teamFirstPoint[1 - idx] = mirrorPoint({ x: col, y: row }, next.size);
    }
  } else {
    const obj =
      tool === 'block'   ? MapObject.BLOCK :
      tool === 'item'    ? MapObject.ITEM  :
      MapObject.NOTHING;
    next.field[row]![col] = obj;
    if (symmetry) {
      const mp = mirrorPoint({ x: col, y: row }, next.size);
      if (mp.x >= 0 && mp.x < next.size.x && mp.y >= 0 && mp.y < next.size.y) {
        next.field[mp.y]![mp.x] = obj;
      }
    }
  }
  return next;
}
