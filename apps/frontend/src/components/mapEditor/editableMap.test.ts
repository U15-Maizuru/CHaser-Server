import { describe, expect, it } from 'vitest';
import { MapObject } from '@u15/ws-types';
import { applyTool, defaultEditableMap } from './editableMap';

describe('applyTool', () => {
  it('対称配置なら点対称の位置にも同じものを置く', () => {
    const next = applyTool(defaultEditableMap, 'block', 2, 3, true)!;
    expect(next.field[3]![2]).toBe(MapObject.BLOCK);
    expect(next.field[17 - 1 - 3]![15 - 1 - 2]).toBe(MapObject.BLOCK);
  });

  it('対称配置でなければ選んだマスだけ', () => {
    const next = applyTool(defaultEditableMap, 'item', 2, 3, false)!;
    expect(next.field[3]![2]).toBe(MapObject.ITEM);
    expect(next.field[13]![12]).toBe(MapObject.NOTHING);
  });

  it('開始位置は相手の開始位置を対称に動かす', () => {
    const next = applyTool(defaultEditableMap, 'startHot', 10, 4, true)!;
    expect(next.teamFirstPoint[1]).toEqual({ x: 10, y: 4 });
    expect(next.teamFirstPoint[0]).toEqual({ x: 4, y: 12 });
  });

  it('元のマップは書き換えない', () => {
    applyTool(defaultEditableMap, 'block', 0, 0, true);
    expect(defaultEditableMap.field[0]![0]).toBe(MapObject.NOTHING);
  });

  it('盤面の外なら null', () => {
    expect(applyTool(defaultEditableMap, 'block', 15, 0, true)).toBeNull();
    expect(applyTool(defaultEditableMap, 'block', 0, -1, true)).toBeNull();
  });
});
