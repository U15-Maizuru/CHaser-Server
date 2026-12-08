import { describe, expect, it } from 'vitest';
import { nameDisplayOf, nameLabelOf } from './tournamentDefinition';
import { boardLabelOf } from './tournamentPayload';

const p = { name: 'まいA', fullName: '舞鶴太郎', affiliation: '舞鶴中学校' };

describe('nameLabelOf (表に出す名前と所属)', () => {
  it('所属 + プレイヤー名: プレイヤー名を出し、所属を上に添える (氏名は出さない)', () => {
    expect(nameLabelOf(p, 'affiliation-player')).toEqual({ name: 'まいA', affiliation: '舞鶴中学校' });
  });

  it('所属 + 氏名: 氏名を出す', () => {
    expect(nameLabelOf(p, 'affiliation-full')).toEqual({ name: '舞鶴太郎', affiliation: '舞鶴中学校' });
  });

  it('所属 + 氏名 で氏名が未入力の人は、名前の欄をプレイヤー名で埋める', () => {
    expect(nameLabelOf({ name: 'まいA', affiliation: '舞鶴中学校' }, 'affiliation-full'))
      .toEqual({ name: 'まいA', affiliation: '舞鶴中学校' });
    expect(nameLabelOf({ name: 'まいA', fullName: '  ' }, 'affiliation-full').name).toBe('まいA');
  });

  it('プレイヤー名だけ: 所属も氏名も出さない', () => {
    expect(nameLabelOf(p, 'player')).toEqual({ name: 'まいA', affiliation: null });
  });

  it('所属が無い・空白だけなら null', () => {
    expect(nameLabelOf({ name: 'A' }, 'affiliation-player').affiliation).toBeNull();
    expect(nameLabelOf({ name: 'A', affiliation: '   ' }, 'affiliation-full').affiliation).toBeNull();
  });
});

describe('boardLabelOf (配信された参加者から読む)', () => {
  it('displayName / displayAffiliation があればそれを使う', () => {
    expect(boardLabelOf({ name: 'まいA', affiliation: '舞鶴中', displayName: '舞鶴太郎', displayAffiliation: '舞鶴中学校' }))
      .toEqual({ name: '舞鶴太郎', affiliation: '舞鶴中学校' });
  });

  it('displayName があって displayAffiliation が無いなら、所属は出さない (設定で消した場合)', () => {
    expect(boardLabelOf({ name: 'まいA', affiliation: '舞鶴中', displayName: 'まいA' }))
      .toEqual({ name: 'まいA', affiliation: null });
  });

  it('displayName が無い (古い配信・手組みのデータ) なら name / affiliation をそのまま使う', () => {
    expect(boardLabelOf({ name: 'まいA', affiliation: '舞鶴中' })).toEqual({ name: 'まいA', affiliation: '舞鶴中' });
    expect(boardLabelOf({ name: 'まいA' })).toEqual({ name: 'まいA', affiliation: null });
  });
});

describe('nameDisplayOf', () => {
  it('省略時は既存の大会と同じ見え方 (所属 + プレイヤー名)', () => {
    expect(nameDisplayOf({})).toBe('affiliation-player');
    expect(nameDisplayOf({ nameDisplay: 'player' })).toBe('player');
  });
});
