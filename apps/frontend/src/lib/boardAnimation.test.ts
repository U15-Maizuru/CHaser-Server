import { describe, expect, it } from 'vitest';
import { Action, MapObject, type GameStateSnapshot, type Point, type ScanInfo } from '@u15/ws-types';
import { BoardAnimation } from './boardAnimation';

const N = MapObject.NOTHING;
const B = MapObject.BLOCK;
const I = MapObject.ITEM;

/** 3x3 盤面の snapshot。turnCount は残りターン数なので、ゲーム中は減っていく */
function snap(
  field: MapObject[][], teamPos: [Point, Point], turnCount: number, lastScan: ScanInfo | null = null,
): GameStateSnapshot {
  return {
    field, size: { x: 3, y: 3 }, teamPos, turnCount, lastScan,
    teamScore: [0, 0], leaveItems: 0, playerNames: ['a', 'b'],
  };
}

const empty = (): MapObject[][] => [[N, N, N], [N, N, N], [N, N, N]];
const scan: ScanInfo = {
  team: 0, action: Action.SEARCH, rote: 0 as ScanInfo['rote'], cells: [{ x: 1, y: 0 }],
};

describe('BoardAnimation', () => {
  it('初回は即時配置し、隣接1マスの移動だけ歩いて追いつく', () => {
    const a = new BoardAnimation([{ x: 0, y: 0 }, { x: 2, y: 2 }]);
    a.receive(snap(empty(), [{ x: 0, y: 0 }, { x: 2, y: 2 }], 100), 0);
    expect(a.isActive()).toBe(false);

    a.receive(snap(empty(), [{ x: 1, y: 0 }, { x: 0, y: 0 }], 99), 1000);
    // プレイヤー1 は2マス以上離れたのでワープ、プレイヤー0 はまだ元の位置
    expect(a.positions).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
    expect(a.isActive()).toBe(true);
    expect(a.step(10_000)).toBe(false);
    expect(a.positions[0]).toEqual({ x: 1, y: 0 });
  });

  it('ブロックの出現とアイテムの消滅を拾い、終わったら畳む', () => {
    const a = new BoardAnimation([{ x: 0, y: 0 }, { x: 2, y: 2 }]);
    const before = empty();
    before[1]![1] = I;
    a.receive(snap(before, [{ x: 0, y: 0 }, { x: 2, y: 2 }], 100), 0);

    const after = empty();
    after[0]![2] = B;
    a.receive(snap(after, [{ x: 0, y: 0 }, { x: 2, y: 2 }], 99), 1000);
    expect([...a.blockStates.keys()]).toEqual(['2,0']);
    expect([...a.itemStates.keys()]).toEqual(['1,1']);
    expect(a.blockStates.get('2,0')!.alpha).toBe(0);
    expect(a.itemStates.get('1,1')!.alpha).toBe(1);

    expect(a.step(10_000)).toBe(false);
    expect(a.blockStates.size).toBe(0);
    expect(a.itemStates.size).toBe(0);
  });

  it('新しいゲームに切り替わった (残りターンが増えた) ときは差分を演出にせず、探索範囲も消す', () => {
    const a = new BoardAnimation([{ x: 0, y: 0 }, { x: 2, y: 2 }]);
    a.receive(snap(empty(), [{ x: 0, y: 0 }, { x: 2, y: 2 }], 50, scan), 0);
    a.receive(snap(empty(), [{ x: 0, y: 0 }, { x: 2, y: 2 }], 49, scan), 100);
    expect(a.scans).toHaveLength(1);

    const next = empty();
    next[0]![0] = B;
    a.receive(snap(next, [{ x: 0, y: 0 }, { x: 2, y: 2 }], 100), 200);
    expect(a.blockStates.size).toBe(0);
    expect(a.scans).toHaveLength(0);
  });

  it('ダーク幕はワイプが終わると次のゲームまで上がったまま', () => {
    const a = new BoardAnimation([{ x: 0, y: 0 }, { x: 2, y: 2 }]);
    expect(a.endRound(false, 0)).toBe(false);
    expect(a.endRound(true, 0)).toBe(true);
    expect(a.wipeProgress(400)).toBeCloseTo(0.5);
    a.step(10_000);
    expect(a.veilLifted).toBe(true);
    expect(a.endRound(true, 20_000)).toBe(false);
    a.startRound();
    expect(a.veilLifted).toBe(false);
  });

  it('決着のインパクトは終わると 1 のまま止まり、出た瞬間に探索範囲を消す', () => {
    const a = new BoardAnimation([{ x: 0, y: 0 }, { x: 2, y: 2 }]);
    a.receive(snap(empty(), [{ x: 0, y: 0 }, { x: 2, y: 2 }], 50), 0);
    a.receive(snap(empty(), [{ x: 0, y: 0 }, { x: 2, y: 2 }], 49, scan), 100);
    a.setDecisive(true, 1000);
    expect(a.scans).toHaveLength(0);
    expect(a.decisiveRatio(1250)).toBeCloseTo(0.5);
    expect(a.step(10_000)).toBe(false);
    expect(a.decisiveRatio(10_000)).toBe(1);
  });
});
