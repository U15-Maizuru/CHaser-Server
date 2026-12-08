import { describe, it, expect } from 'vitest';
import { leagueRulesOf } from '@u15/ws-types';
import { DefinitionError, parseTournamentDefinition } from './definition.js';

const OK = {
  name: 'テスト大会',
  participants: [
    { id: 'p1', name: 'A', seed: 1, program: { file: 'programs/a.py' } },
    { id: 'p2', name: 'B', seed: 2, program: { builtin: 'cpu' } },
  ],
};

function parse(raw: unknown, fallbackId = 'cup') {
  return parseTournamentDefinition(raw, { fallbackId });
}

describe('parseTournamentDefinition', () => {
  it('最小構成を読める', () => {
    const def = parse(OK);
    expect(def.id).toBe('cup');
    expect(def.name).toBe('テスト大会');
    expect(def.stage.format).toBe('single-elimination');
    expect(def.participants).toHaveLength(2);
    expect(def.participants[0]!.program).toEqual({ kind: 'file', file: 'programs/a.py' });
    expect(def.participants[1]!.program).toEqual({ kind: 'builtin', builtin: 'cpu' });
  });

  it('match / stage は既定値で埋まる', () => {
    const def = parse(OK);
    expect(def.match).toEqual({ doubleMode: true });
    expect(def.stage).toEqual({
      format:          'single-elimination',
      map:             { catalogId: null, bracketStages: [] },
      thirdPlaceMatch: false,
    });
  });

  it('形式が意味を持たない設定は捨てる', () => {
    // 他の形式の項目が書いてあっても、トーナメントには持ち込まない
    const def = parse({ ...OK, stage: { league: { doubleRoundRobin: true } } });
    expect(def.stage).not.toHaveProperty('league');
  });

  it('トップレベルに format が無くても stage.format を拾う (エディタ UI が送る形)', () => {
    const def = parse({ ...OK, stage: { format: 'league', league: { doubleRoundRobin: true } } });
    expect(def.stage.format).toBe('league');
  });

  describe('stage.map.bracketStages (回戦ごとのマップ)', () => {
    const withStages = (bracketStages: unknown) =>
      parse({ ...OK, stage: { map: { bracketStages } } }).stage.map.bracketStages;

    it('マップ ID と null の配列を読める', () => {
      expect(withStages(['m1', null, 'm2'])).toEqual(['m1', null, 'm2']);
    });

    it('空文字は「大会の設定に従う」(null) として扱う', () => {
      expect(withStages(['', 'm2'])).toEqual([null, 'm2']);
    });

    it('配列でなければエラー', () => {
      expect(() => withStages('m1')).toThrow(/bracketStages は配列/);
    });

    it('要素が文字列でも null でもなければエラー', () => {
      expect(() => withStages([1])).toThrow(/bracketStages\[0\]/);
    });
  });

  it('id 省略時はフォルダ名を使う', () => {
    expect(parse(OK, 'maizuru-2026').id).toBe('maizuru-2026');
  });

  it('participant の id 省略時は名前から作る', () => {
    const def = parse({ name: 'x', participants: [{ name: 'Team Alpha', program: null }] });
    expect(def.participants[0]!.id).toBe('team-alpha');
  });

  it('所属は任意。空文字・空白だけなら未入力に倒す', () => {
    const def = parse({
      name: 'x',
      participants: [
        { id: 'a', name: 'A', affiliation: ' 舞鶴中学校 ' },
        { id: 'b', name: 'B', affiliation: '   ' },
        { id: 'c', name: 'C' },
        // 名前と違い、所属は重複してよい (同じ学校から複数人出るのが普通)
        { id: 'd', name: 'D', affiliation: '舞鶴中学校' },
      ],
    });
    expect(def.participants[0]!.affiliation).toBe('舞鶴中学校');
    expect(def.participants[1]!.affiliation).toBeUndefined();
    expect(def.participants[2]!.affiliation).toBeUndefined();
    expect(def.participants[3]!.affiliation).toBe('舞鶴中学校');
  });

  it('氏名は任意。空文字・空白だけなら未入力に倒し、文字列以外は弾く', () => {
    const def = parse({
      name: 'x',
      participants: [
        { id: 'a', name: 'A', fullName: ' 舞鶴太郎 ' },
        { id: 'b', name: 'B', fullName: '   ' },
        { id: 'c', name: 'C' },
      ],
    });
    expect(def.participants[0]!.fullName).toBe('舞鶴太郎');
    expect(def.participants[1]!.fullName).toBeUndefined();
    expect(def.participants[2]!.fullName).toBeUndefined();
    expect(() => parse({ name: 'x', participants: [{ id: 'a', name: 'A', fullName: 1 }] }))
      .toThrow(/fullName/);
  });

  it('nameDisplay は省略すると既存の大会と同じ見え方 (所属 + プレイヤー名) になる', () => {
    const def = parse({ name: 'x', participants: [{ id: 'a', name: 'A' }] });
    expect(def.nameDisplay).toBe('affiliation-player');
  });

  it.each(['affiliation-player', 'affiliation-full', 'player'])('nameDisplay: %s を受け付ける', mode => {
    const def = parse({ name: 'x', nameDisplay: mode, participants: [{ id: 'a', name: 'A' }] });
    expect(def.nameDisplay).toBe(mode);
  });

  it('nameDisplay が未知の値なら、指定できる値を挙げて弾く', () => {
    expect(() => parse({ name: 'x', nameDisplay: 'both', participants: [{ id: 'a', name: 'A' }] }))
      .toThrow(/nameDisplay.*affiliation-player.*affiliation-full.*player/);
  });

  it('match.connection は省略すると書かない (登録したプログラムを起動する既存の大会と同じ)', () => {
    const def = parse({ name: 'x', participants: [{ id: 'a', name: 'A' }] });
    expect(def.match).toEqual({ doubleMode: true });
  });

  it.each(['process', 'tcp'])('match.connection: %s を受け付ける', c => {
    const def = parse({ name: 'x', match: { connection: c }, participants: [{ id: 'a', name: 'A' }] });
    expect(def.match.connection).toBe(c);
  });

  it('match.connection が未知の値なら、指定できる値を挙げて弾く', () => {
    expect(() => parse({ name: 'x', match: { connection: 'udp' }, participants: [{ id: 'a', name: 'A' }] }))
      .toThrow(/match\.connection.*process.*tcp/);
  });

  it('program: null (未提出) を許す', () => {
    const def = parse({ name: 'x', participants: [{ id: 'a', name: 'A', program: null }] });
    expect(def.participants[0]!.program).toBeNull();
  });

  it('program 省略も未提出として扱う', () => {
    const def = parse({ name: 'x', participants: [{ id: 'a', name: 'A' }] });
    expect(def.participants[0]!.program).toBeNull();
  });

  describe('エラー', () => {
    it('participants が無い', () => {
      expect(() => parse({ name: 'x' })).toThrow(DefinitionError);
      expect(() => parse({ name: 'x' })).toThrow(/participants は配列/);
    });

    it('participants が空', () => {
      expect(() => parse({ name: 'x', participants: [] })).toThrow(/participants が空/);
    });

    it('name が空', () => {
      expect(() => parse({ name: 'x', participants: [{ id: 'a', name: '' }] }))
        .toThrow(/participants\[0\]\.name/);
    });

    it('id の重複', () => {
      expect(() => parse({
        name: 'x',
        participants: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }],
      })).toThrow(/id "a" が重複/);
    });

    it('seed の重複', () => {
      expect(() => parse({
        name: 'x',
        participants: [{ id: 'a', name: 'A', seed: 1 }, { id: 'b', name: 'B', seed: 1 }],
      })).toThrow(/seed 1 が重複/);
    });

    it('seed が0以下', () => {
      expect(() => parse({ name: 'x', participants: [{ id: 'a', name: 'A', seed: 0 }] }))
        .toThrow(/seed は1以上の整数/);
    });

    it('未知の format', () => {
      expect(() => parse({ ...OK, format: 'swiss' })).toThrow(/format は/);
    });

    it('builtin が cpu 以外', () => {
      expect(() => parse({
        name: 'x', participants: [{ id: 'a', name: 'A', program: { builtin: 'gpu' } }],
      })).toThrow(/builtin は "cpu" のみ/);
    });

    it('program に file も builtin も無い', () => {
      expect(() => parse({
        name: 'x', participants: [{ id: 'a', name: 'A', program: { foo: 1 } }],
      })).toThrow(/file か builtin/);
    });

    it('program.file のパストラバーサルを弾く', () => {
      for (const file of ['../secret.py', '/etc/passwd', 'C:\\win.py', 'a/../../b.py']) {
        expect(() => parse({
          name: 'x', participants: [{ id: 'a', name: 'A', program: { file } }],
        })).toThrow(/相対パスで指定/);
      }
    });

    it('bracket.slots に未知の participant', () => {
      expect(() => parse({ ...OK, bracket: { slots: ['p1', 'p9'] } }))
        .toThrow(/"p9" に一致する participant がいません/);
    });

    it('schedule.pairs が同じ participant 同士', () => {
      expect(() => parse({ ...OK, format: 'league', schedule: { pairs: [['p1', 'p1']] } }))
        .toThrow(/同じ participant 同士/);
    });
  });

  it('bracket.slots の null (bye) は許す', () => {
    const def = parse({ ...OK, bracket: { slots: ['p1', null, 'p2', null] } });
    expect(def.bracket!.slots).toEqual(['p1', null, 'p2', null]);
  });

  it('league の schedule.pairs を読める', () => {
    const def = parse({ ...OK, format: 'league', schedule: { pairs: [['p1', 'p2']] } });
    expect(def.schedule!.pairs).toEqual([['p1', 'p2']]);
  });

  it('勝ち点を上書きできる', () => {
    const def = parse({
      ...OK, format: 'league', stage: { league: { points: { win: 2, draw: 1, loss: -1 } } },
    });
    expect(leagueRulesOf(def.stage)?.points).toEqual({ win: 2, draw: 1, loss: -1 });
  });
});
