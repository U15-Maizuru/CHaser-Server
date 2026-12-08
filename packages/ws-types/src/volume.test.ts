import { describe, expect, it } from 'vitest';
import { volumeOf } from './protocol';

describe('volumeOf (全体 × 個別)', () => {
  it('全体と個別の積', () => {
    expect(volumeOf(0.5, { a: 0.5 }, 'a')).toBeCloseTo(0.25);
  });

  it('個別が未設定なら全体だけ (= 1 倍)', () => {
    expect(volumeOf(0.8, {}, 'a')).toBeCloseTo(0.8);
    expect(volumeOf(0.8, undefined, 'a')).toBeCloseTo(0.8);
  });

  it('全体が未設定でも鳴る (古い保存設定に項目が無い場合)', () => {
    expect(volumeOf(undefined, { a: 0.5 }, 'a')).toBeCloseTo(0.5);
    expect(volumeOf(undefined, undefined, 'a')).toBe(1);
  });

  it('範囲外・NaN は 0-1 に収める (壊れた設定で音割れ・無音にしない)', () => {
    expect(volumeOf(2, { a: 3 }, 'a')).toBe(1);
    expect(volumeOf(-1, {}, 'a')).toBe(0);
    expect(volumeOf(NaN, { a: NaN }, 'a')).toBe(1);
  });

  it('0 は無音', () => {
    expect(volumeOf(1, { a: 0 }, 'a')).toBe(0);
  });
});
