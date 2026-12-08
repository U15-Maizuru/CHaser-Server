import { describe, expect, it } from 'vitest';
import { GameSession } from '../game/Game.js';
import { createRandomMap } from '../game/GameSystem.js';
import { Action, MapObject, Reason, Rote } from '../game/types.js';
import { DemoBrain, DemoClient } from './DemoClient.js';

const { BLOCK: B, ITEM: I, TARGET: T } = MapObject;
const O = MapObject.NOTHING;
// 揺らぎを止める (wander にも当たらない値)
const steady = () => 0.5;

/** 9マス (row-major: 0=左上 … 4=自分 … 8=右下) */
const grid = (...cells: MapObject[]) => cells;

describe('DemoBrain', () => {
  it('ブロックや盤外 (ブロックとして届く) には歩かない', () => {
    for (const style of ['careful', 'bold'] as const) {
      const brain = new DemoBrain(style, steady);
      // 開いているのは右だけ
      expect(brain.decide(grid(O, B, O, B, O, O, O, B, O))).toEqual({ action: Action.WALK, rote: Rote.RIGHT });
    }
  });

  it('隣に相手がいれば、ブロックを置く', () => {
    const brain = new DemoBrain('careful', steady);
    expect(brain.decide(grid(O, O, O, O, O, O, O, T, O))).toEqual({ action: Action.PUT, rote: Rote.DOWN });
  });

  it('隣のアイテムは、取ったあとに抜け道があれば取る', () => {
    const brain = new DemoBrain('careful', steady);
    // 左にアイテム。左上が空いているので取っても閉じ込められない
    expect(brain.decide(grid(O, B, B, I, O, B, B, O, B))).toEqual({ action: Action.WALK, rote: Rote.LEFT });
  });

  it('慎重派は、取ると閉じ込められるかもしれないアイテムは取らない', () => {
    const brain = new DemoBrain('careful', steady);
    // 上にアイテム。その左右がブロックで、先は見えていない。取ると今いるマスもブロックになる
    const move = brain.decide(grid(B, I, B, O, O, O, O, O, O));
    expect(move.action).toBe(Action.WALK);
    expect(move.rote).not.toBe(Rote.UP);
  });

  it('見えている相手の隣で手番を渡さない (次の相手の手番でブロックを置かれる)', () => {
    const brain = new DemoBrain('bold', steady);
    // 相手は右上。上へ行っても右へ行っても相手の隣になる
    const move = brain.decide(grid(O, O, T, O, O, O, O, O, O));
    expect(move.action).toBe(Action.WALK);
    expect([Rote.DOWN, Rote.LEFT]).toContain(move.rote);
  });

  it('ときどき前を調べ、見えたアイテムへ向かう', () => {
    const brain = new DemoBrain('careful', steady);
    const empty = grid(O, O, O, O, O, O, O, O, O);
    let move = brain.decide(empty);
    for (let i = 0; i < 10 && move.action === Action.WALK; i++) {
      brain.observe(empty);
      move = brain.decide(empty);
    }
    expect(move.action).toBe(Action.LOOK);
    // 調べた範囲の真ん中 (2マス先) にアイテム
    brain.observe(grid(O, O, O, O, I, O, O, O, O));
    expect(brain.decide(empty)).toEqual({ action: Action.WALK, rote: move.rote });
  });
});

describe('DemoClient — 実際の盤面で対戦させる', () => {
  // ランダムなマップで何度も戦わせ、自分からブロックへ突っ込む負け方 (衝突) と
  // 反則 (切断扱い) が一度も起きないことを確かめる。閉じ込め・一撃は対戦の結果として起こりうる
  it('慎重派 対 積極派 を 100 回戦わせても、衝突と反則で負けることはない', async () => {
    for (let i = 0; i < 100; i++) {
      const cool = i % 2 === 0 ? new DemoClient(0, 'careful') : new DemoClient(0, 'bold');
      const hot  = i % 2 === 0 ? new DemoClient(1, 'bold')    : new DemoClient(1, 'careful');
      const result = await new GameSession().run([cool, hot], createRandomMap());
      expect([Reason.COLLISION, Reason.FOULED]).not.toContain(result.status.reason);
    }
  }, 60_000);

  it('観戦画面に性格を出さないよう、選手名はどちらも「デモ」', () => {
    expect(new DemoClient(0, 'careful').name).toBe('デモ');
    expect(new DemoClient(1, 'bold').name).toBe('デモ');
  });
});
