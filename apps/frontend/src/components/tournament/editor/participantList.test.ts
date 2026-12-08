import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from '@u15/ws-types';
import { newParticipant } from './draft';
import { withBulkAdded, withGroup, withMoved, withProgramSelected, withoutGroups } from './participantList';

const one = (name: string) => newParticipant(new Set(), name);

describe('participantList', () => {
  it('まとめて追加は プレイヤー名, 氏名, 所属 の順に読み、名前の無い行を飛ばす', () => {
    const next = withBulkAdded([], '舞鶴A,舞鶴太郎,舞鶴中学校\n\n東舞鶴C\n ,氏名だけ');
    expect(next.map(p => [p.name, p.fullName, p.affiliation])).toEqual([
      ['舞鶴A', '舞鶴太郎', '舞鶴中学校'],
      ['東舞鶴C', '', ''],
    ]);
    expect(new Set(next.map(p => p.id)).size).toBe(2);
  });

  it('範囲の外へは動かさない', () => {
    const list = [one('a'), one('b')];
    expect(withMoved(list, 0, -1)).toBeNull();
    expect(withMoved(list, 0, 1)!.map(p => p.name)).toEqual(['b', 'a']);
  });

  it('プログラムに書かれた名前は、空欄か自動で入れた名前のときだけ入れる', () => {
    const programs = [
      { id: 'x', displayName: 'X', declaredName: 'エックス' },
      { id: 'y', displayName: 'Y' },
    ] as CatalogEntry[];
    const filled = withProgramSelected([one('')], 0, 'lib:x', programs);
    expect(filled[0]!.name).toBe('エックス');
    expect(withProgramSelected(filled, 0, 'lib:y', programs)[0]!.name).toBe('');
    expect(withProgramSelected([one('手書き')], 0, 'lib:x', programs)[0]!.name).toBe('手書き');
  });

  it('予選リーグの指定を付け外しできる', () => {
    const grouped = withGroup([one('a'), one('b')], 1, 2);
    expect(grouped.map(p => p.group)).toEqual([undefined, 2]);
    expect(withoutGroups(grouped).every(p => !('group' in p))).toBe(true);
  });
});
