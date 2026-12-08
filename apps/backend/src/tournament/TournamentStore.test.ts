import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NO_OPERATOR_DECISIONS } from '@u15/ws-types';
import { catalogDir, ensureCatalogDir, getCatalogEntry, listCatalogEntries } from '../programCatalog.js';
import { buildZip } from '../test/buildZip.js';
import {
  assignProgram, deleteTournament, ensureTournamentDir, loadTournament, resetTournamentState,
  saveState, scanTournaments, tournamentRootDir,
} from './TournamentStore.js';
import { importFromJson, importFromZip } from './importer.js';
import { buildMatches } from './matchGraph.js';
import { buildStatePayload, resolveParticipants } from './payload.js';
import { buildMapGuide } from './stageMaps.js';
import { parseTournamentDefinition } from './definition.js';
import { captureResult, confirmResult } from './progress.js';

const ID = 'test-cup';

function dirOf(id = ID): string {
  return path.join(tournamentRootDir(), id);
}

/** 大会フォルダを作り、tournament.json と programs/*.py を書く */
function writeTournament(def: unknown, programs: Record<string, string> = {}, id = ID): void {
  fs.mkdirSync(path.join(dirOf(id), 'programs'), { recursive: true });
  fs.writeFileSync(path.join(dirOf(id), 'tournament.json'), JSON.stringify(def, null, 2));
  for (const [name, body] of Object.entries(programs)) {
    fs.writeFileSync(path.join(dirOf(id), 'programs', name), body);
  }
}

const DEF_4 = {
  name: '4人トーナメント',
  format: 'single-elimination',
  match: { doubleMode: true },
  participants: [
    { id: 'p1', name: 'A', seed: 1, program: { file: 'programs/a.py' } },
    { id: 'p2', name: 'B', seed: 2, program: { builtin: 'cpu' } },
    { id: 'p3', name: 'C', seed: 3, program: null },
    { id: 'p4', name: 'D', seed: 4, program: { builtin: 'cpu' } },
  ],
};

describe('buildMapGuide (運営が観戦画面に映せるマップ)', () => {
  beforeEach(() => { ensureTournamentDir(); ensureCatalogDir(); });
  afterEach(() => {
    fs.rmSync(tournamentRootDir(), { recursive: true, force: true });
    fs.rmSync(catalogDir(), { recursive: true, force: true });
  });

  const guide = (def: unknown, tweak?: (l: NonNullable<ReturnType<typeof loadTournament>>) => void, armed: string | null = null) => {
    writeTournament(def);
    const loaded = loadTournament(ID)!;
    tweak?.(loaded);
    return buildMapGuide(loaded, armed);
  };

  it('回戦ごとのマップを、使い道つきで並べる (毎回ランダムの回戦は映せない側に入る)', () => {
    const g = guide({ ...DEF_4, stage: { map: { bracketStages: ['sf-map', null] } } });
    expect(g.usages).toEqual([{ catalogId: 'sf-map', uses: ['準決勝'] }]);
    expect(g.randomUses).toEqual(['決勝']);
  });

  it('同じマップは1つにまとめ、使い道を並べる (複数枚を重ねて出さない)', () => {
    const g = guide({ ...DEF_4, stage: { map: { catalogId: 'cup-map' } } });
    expect(g.usages).toEqual([{ catalogId: 'cup-map', uses: ['準決勝', '決勝'] }]);
    expect(g.randomUses).toEqual([]);
  });

  it('3位決定戦だけ別のマップを指定していれば、その使い道は別に出る', () => {
    const g = guide(
      { ...DEF_4, stage: { thirdPlaceMatch: true, map: { catalogId: 'cup-map' } } },
      // 新しいオブジェクトに差し替える。NO_OPERATOR_DECISIONS の中身は全大会で共有しているので、
      // 直接書き換えると後続のテストの大会にこのマップが混ざる
      l => { l.state.decisions = { ...l.state.decisions, matchMaps: { THIRD: 'third-map' } }; },
    );
    expect(g.usages).toEqual([
      { catalogId: 'cup-map', uses: ['準決勝', '決勝'] },
      { catalogId: 'third-map', uses: ['3位決定戦'] },
    ]);
  });

  it('再試合で差し替えたマップは、その試合の使い道に反映される (mapForMatch と同じ解決順)', () => {
    const g = guide(
      { ...DEF_4, stage: { map: { catalogId: 'cup-map' } } },
      l => { l.state.matches.find(m => m.id === 'SF1')!.rematchMapCatalogId = 'redo-map'; },
    );
    expect(g.usages.map(u => u.catalogId)).toEqual(['redo-map', 'cup-map']);
  });

  it('終わった試合のマップは外す', () => {
    const g = guide(
      { ...DEF_4, stage: { map: { bracketStages: ['sf-map', 'final-map'] } } },
      l => { for (const m of l.state.matches.filter(x => x.stage === 0)) m.status = 'done'; },
    );
    expect(g.usages).toEqual([{ catalogId: 'final-map', uses: ['決勝'] }]);
  });

  it('次の試合のマップ: 固定ならその catalogId、ランダムなら null', () => {
    const fixed = guide({ ...DEF_4, stage: { map: { catalogId: 'cup-map' } } });
    expect(fixed.next).toEqual({ matchLabel: expect.any(String), catalogId: 'cup-map' });

    const random = guide(DEF_4);
    expect(random.next?.catalogId).toBeNull();
  });

  it('準備中の試合があれば、次の試合ではなくその試合のマップを指す', () => {
    const g = guide(
      { ...DEF_4, stage: { map: { bracketStages: ['sf-map', 'final-map'] } } },
      undefined, 'SF2',
    );
    expect(g.next).toEqual({ matchLabel: expect.any(String), catalogId: 'sf-map' });
  });

  it('リーグ戦: 大会全体の固定マップ、または決定済みのランダムマップを映せる', () => {
    const fixed = guide({ ...DEF_4, format: 'league', stage: { map: { catalogId: 'league-map' } } });
    expect(fixed.usages).toEqual([{ catalogId: 'league-map', uses: ['リーグ戦'] }]);

    // ランダムは、最初の試合を準備して生成・保存されるまで決まらない (決まったら映せる)
    const random = guide({ ...DEF_4, format: 'league' });
    expect(random.usages).toEqual([]);
    expect(random.randomUses).toEqual(['リーグ戦']);

    const decided = guide({ ...DEF_4, format: 'league' }, l => {
      l.state.decisions = { ...l.state.decisions, decidedRoundRobinMaps: { '*': 'made-map' } };
    });
    expect(decided.usages).toEqual([{ catalogId: 'made-map', uses: ['リーグ戦'] }]);
    expect(decided.randomUses).toEqual([]);
  });

  it('次の試合が無ければ next は null', () => {
    const g = guide(DEF_4, l => { for (const m of l.state.matches) m.status = 'done'; });
    expect(g.next).toBeNull();
  });
});

describe('TournamentStore', () => {
  beforeEach(() => {
    ensureTournamentDir();
    ensureCatalogDir();
  });

  afterEach(() => {
    fs.rmSync(tournamentRootDir(), { recursive: true, force: true });
    fs.rmSync(catalogDir(), { recursive: true, force: true });
  });

  it('フォルダに置いた大会を読み込み、state.json を作る', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    const loaded = loadTournament(ID)!;

    expect(loaded.def.name).toBe('4人トーナメント');
    expect(loaded.state.matches).toHaveLength(3); // SF1 / SF2 / FINAL
    expect(fs.existsSync(path.join(dirOf(), 'state.json'))).toBe(true);
  });

  it('program.file はプログラムライブラリへ登録され、原本は消えない', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    const loaded = loadTournament(ID)!;

    // 原本が残っていること (addCatalogEntry の rename 副作用への回帰テスト)
    const original = path.join(dirOf(), 'programs', 'a.py');
    expect(fs.existsSync(original)).toBe(true);
    expect(fs.readFileSync(original, 'utf-8')).toBe('print(1)');

    const link = loaded.state.programs['p1']!;
    expect(link).toBeDefined();
    const entry = getCatalogEntry(link.catalogId)!;
    expect(fs.readFileSync(entry.programPath, 'utf-8')).toBe('print(1)');
  });

  it('大会プログラムはデモモードの抽選対象から外れる', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    loadTournament(ID);
    expect(listCatalogEntries().every(e => e.demoEnabled === false)).toBe(true);
  });

  it('再スキャンは冪等 (同じプログラムが二重登録されない)', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    loadTournament(ID);
    const first = listCatalogEntries();
    expect(first).toHaveLength(1);

    loadTournament(ID);
    loadTournament(ID);
    expect(listCatalogEntries()).toHaveLength(1);
    expect(listCatalogEntries()[0]!.id).toBe(first[0]!.id);
  });

  it('プログラムの中身が変われば登録し直す', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    const before = loadTournament(ID)!.state.programs['p1']!.catalogId;

    fs.writeFileSync(path.join(dirOf(), 'programs', 'a.py'), 'print(2)');
    const after = loadTournament(ID)!.state.programs['p1']!.catalogId;

    expect(after).not.toBe(before);
    expect(fs.readFileSync(getCatalogEntry(after)!.programPath, 'utf-8')).toBe('print(2)');
  });

  it('進行状態は再読み込みしても保たれる', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    const loaded = loadTournament(ID)!;

    const played = confirmResult(captureResult(loaded.state.matches, 'SF1', {
      roundResults: [], set: null, decidedBy: 'wins', winnerSide: 0, capturedAt: 1,
    }), 'SF1', {});
    saveState({ ...loaded.state, matches: played });

    const again = loadTournament(ID)!;
    expect(again.state.matches.find(m => m.id === 'SF1')!.status).toBe('done');
    expect(again.state.matches.find(m => m.id === 'FINAL')!.resolvedA).toBe('p1');
  });

  it('先攻・後攻を手動で入れ替えても、再読み込みで進行状態が消えない', () => {
    // fingerprint が slotA/slotB を順序込みで比較すると、運営の入れ替えが「定義変更」と
    // 誤判定され、再読み込み (再スキャン相当) のたびに試合グラフが作り直されて
    // 進行状態が消えてしまう。swapSides と同じやり方 (4フィールドをまとめて入れ替え) で
    // 再現し、それが起きないことを確認する
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    const loaded = loadTournament(ID)!;

    const sf1 = loaded.state.matches.find(m => m.id === 'SF1')!;
    const swapped = loaded.state.matches.map(m => (m.id === 'SF1' ? {
      ...m,
      slotA: m.slotB, slotB: m.slotA,
      resolvedA: m.resolvedB, resolvedB: m.resolvedA,
      byeA: m.byeB, byeB: m.byeA,
    } : m));
    saveState({ ...loaded.state, matches: swapped });

    const again = loadTournament(ID)!;
    const sf1Again = again.state.matches.find(m => m.id === 'SF1')!;
    expect(sf1Again.resolvedA).toBe(sf1.resolvedB);
    expect(sf1Again.resolvedB).toBe(sf1.resolvedA);
    // グラフ全体が作り直されたなら試合数が変わらなくても偶然の一致になりうるので、
    // 「定義が変わった」判定に落ちていない (=試合グラフを作り直していない) ことも別に見る
    expect(again.state.matches).toHaveLength(3);
  });

  it('1ゲーム制の決勝トーナメントは buildMatches を何度呼んでも同じ先攻・後攻になる', () => {
    // Math.random だと呼ぶたびに変わり、stateMatchesDefinition の再構築のたびに
    // 「定義が変わった」と誤判定されて進行状態が消える。sideCoin は定義 (id) と試合 id
    // だけで決まるので、同じ定義なら何度呼んでも同じ結果になるはず
    const def = parseTournamentDefinition(
      { ...DEF_4, match: { doubleMode: false } }, { fallbackId: ID },
    );
    const first  = buildMatches(def);
    const second = buildMatches(def);
    const slotsOf = (ms: typeof first) => ms.map(m => [m.id, JSON.stringify(m.slotA), JSON.stringify(m.slotB)]);
    expect(slotsOf(first)).toEqual(slotsOf(second));
  });

  it('state.json が壊れていれば定義から作り直す', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    loadTournament(ID);
    fs.writeFileSync(path.join(dirOf(), 'state.json'), '{ これはJSONではない');

    const loaded = loadTournament(ID)!;
    expect(loaded.state.matches).toHaveLength(3);
    expect(loaded.state.matches.every(m => m.status !== 'done')).toBe(true);
  });

  describe('突然の再起動への備え (state.json の保存)', () => {
    /** 1試合を確定させて保存する。進行の有無を見分ける目印にする */
    function playOneMatch(): void {
      const loaded = loadTournament(ID)!;
      saveState({
        ...loaded.state,
        matches: confirmResult(captureResult(loaded.state.matches, 'SF1', {
          roundResults: [], set: null, decidedBy: 'wins', winnerSide: 0, capturedAt: 1,
        }), 'SF1', {}),
      });
    }
    const stateFile = () => path.join(dirOf(), 'state.json');
    const doneCount = () => loadTournament(ID)!.state.matches.filter(m => m.status === 'done').length;

    it('保存は一時ファイル経由で、書き終えたら .tmp は残らない', () => {
      writeTournament(DEF_4, { 'a.py': 'print(1)' });
      loadTournament(ID);
      playOneMatch();
      expect(fs.existsSync(`${stateFile()}.tmp`)).toBe(false);
      expect(JSON.parse(fs.readFileSync(stateFile(), 'utf-8')).matches).toHaveLength(3);
    });

    it('state.json が途中で切れていても、直前の状態 (.bak) から進行を取り戻す', () => {
      writeTournament(DEF_4, { 'a.py': 'print(1)' });
      loadTournament(ID);
      playOneMatch();   // SF1 確定
      loadTournament(ID); // 2回目の保存で、SF1 確定済みの状態が .bak に控えられる
      expect(doneCount()).toBe(1);

      // 書き込み中に落ちたときの、途中で切れた JSON を再現する
      const good = fs.readFileSync(stateFile(), 'utf-8');
      fs.writeFileSync(stateFile(), good.slice(0, Math.floor(good.length / 2)));

      expect(doneCount()).toBe(1); // 作り直されず、確定した試合が残っている
    });

    it('壊れた state.json は消さずに退避する', () => {
      writeTournament(DEF_4, { 'a.py': 'print(1)' });
      loadTournament(ID);
      fs.writeFileSync(stateFile(), '{ 途中で切れた');

      loadTournament(ID);
      const kept = fs.readdirSync(dirOf()).filter(f => f.startsWith('state.json.broken-'));
      expect(kept).toHaveLength(1);
      expect(fs.readFileSync(path.join(dirOf(), kept[0]!), 'utf-8')).toBe('{ 途中で切れた');
    });

    it('state.json を消せばやり直しになる (古い .bak から復活しない)', () => {
      writeTournament(DEF_4, { 'a.py': 'print(1)' });
      loadTournament(ID);
      playOneMatch();
      loadTournament(ID);
      expect(doneCount()).toBe(1);

      fs.rmSync(stateFile());
      expect(doneCount()).toBe(0);
      expect(fs.existsSync(`${stateFile()}.bak`)).toBe(false);
    });
  });

  it('定義の参加者が入れ替わったら試合グラフを作り直す', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    loadTournament(ID);

    // p1 を別 id に差し替える → 古い state の slot 参照が無効になる
    const changed = {
      ...DEF_4,
      participants: [{ id: 'zz', name: 'Z', seed: 1, program: null }, ...DEF_4.participants.slice(1)],
    };
    writeTournament(changed);

    const loaded = loadTournament(ID)!;
    const ids = new Set(loaded.state.matches.flatMap(m =>
      [m.slotA, m.slotB].filter(r => r.kind === 'participant').map(r => (r as { participantId: string }).participantId)));
    expect(ids.has('p1')).toBe(false);
    expect(ids.has('zz')).toBe(true);
  });

  it('プログラムが見つからなくても読み込みは成功する', () => {
    writeTournament(DEF_4); // a.py を置かない
    const loaded = loadTournament(ID)!;
    expect(loaded.state.programs['p1']).toBeUndefined();
    expect(loaded.state.matches).toHaveLength(3);
  });

  describe('scanTournaments', () => {
    it('複数の大会を検出する', () => {
      writeTournament(DEF_4, {}, 'cup-a');
      writeTournament({ ...DEF_4, name: 'B杯' }, {}, 'cup-b');

      const { imported, errors } = scanTournaments();
      expect(errors).toEqual([]);
      expect(imported.map(s => s.id)).toEqual(['cup-a', 'cup-b']);
      expect(imported[1]!.name).toBe('B杯');
      expect(imported[0]!.participants).toBe(4);
      expect(imported[0]!.progress).toEqual([0, 3]);
    });

    it('壊れた定義はエラーとして返し、他の大会の検出は止めない', () => {
      writeTournament(DEF_4, {}, 'good');
      writeTournament({ name: 'ダメ', participants: [] }, {}, 'bad');

      const { imported, errors } = scanTournaments();
      expect(imported.map(s => s.id)).toEqual(['good']);
      expect(errors).toHaveLength(1);
      expect(errors[0]!.id).toBe('bad');
      expect(errors[0]!.message).toMatch(/participants が空/);
    });

    it('tournament.json の無いフォルダは無視する', () => {
      fs.mkdirSync(path.join(tournamentRootDir(), 'not-a-cup'), { recursive: true });
      expect(scanTournaments().imported).toEqual([]);
    });

    it('boundRoomOf で運営中の部屋を反映する', () => {
      writeTournament(DEF_4, {}, 'cup-a');
      const { imported } = scanTournaments(id => (id === 'cup-a' ? 'local' : null));
      expect(imported[0]!.boundRoomId).toBe('local');
    });
  });

  describe('importFromJson', () => {
    it('定義を取り込んでフォルダを作る', () => {
      const { id, summary } = importFromJson({ ...DEF_4, id: 'imported-cup' });
      expect(id).toBe('imported-cup');
      expect(summary.participants).toBe(4);
      expect(fs.existsSync(path.join(dirOf('imported-cup'), 'tournament.json'))).toBe(true);
    });

    it('不正な定義は例外になる', () => {
      expect(() => importFromJson({ name: 'x', participants: [] })).toThrow(/participants が空/);
    });

    it('フォルダ名に使えない id は弾く', () => {
      expect(() => importFromJson({ ...DEF_4, id: '../evil' })).toThrow(/フォルダ名に使えない/);
    });
  });

  describe('importFromZip', () => {
    it('ルート直下に tournament.json がある zip を取り込む', () => {
      const zip = buildZip([
        { name: 'tournament.json', body: JSON.stringify({ ...DEF_4, id: 'zip-cup' }) },
        { name: 'programs/a.py', body: 'print("zip")' },
      ]);
      const { id } = importFromZip(zip);

      expect(id).toBe('zip-cup');
      expect(fs.readFileSync(path.join(dirOf('zip-cup'), 'programs', 'a.py'), 'utf-8'))
        .toBe('print("zip")');

      const loaded = loadTournament('zip-cup')!;
      expect(loaded.state.programs['p1']).toBeDefined();
    });

    it('フォルダを1階層かぶせた zip も取り込める', () => {
      const zip = buildZip([
        { name: 'my-cup/tournament.json', body: JSON.stringify({ ...DEF_4, id: 'nested-cup' }) },
        { name: 'my-cup/programs/a.py', body: 'print("nested")' },
      ]);
      const { id } = importFromZip(zip);

      expect(id).toBe('nested-cup');
      expect(fs.readFileSync(path.join(dirOf('nested-cup'), 'programs', 'a.py'), 'utf-8'))
        .toBe('print("nested")');
    });

    it('id 省略時はフォルダ名を大会 id にする', () => {
      const def = { ...DEF_4 } as Record<string, unknown>;
      delete def['id'];
      const zip = buildZip([{ name: 'maizuru-cup/tournament.json', body: JSON.stringify(def) }]);
      expect(importFromZip(zip).id).toBe('maizuru-cup');
    });

    it('tournament.json が無ければエラー', () => {
      const zip = buildZip([{ name: 'programs/a.py', body: 'x' }]);
      expect(() => importFromZip(zip)).toThrow(/tournament.json が見つかりません/);
    });

    it('定義が不正なら本番フォルダを作らない', () => {
      const zip = buildZip([
        { name: 'tournament.json', body: JSON.stringify({ name: 'x', participants: [], id: 'broken-cup' }) },
      ]);
      expect(() => importFromZip(zip)).toThrow(/participants が空/);
      expect(fs.existsSync(dirOf('broken-cup'))).toBe(false);
    });

    it('許可外の拡張子は展開されない', () => {
      const zip = buildZip([
        { name: 'tournament.json', body: JSON.stringify({ ...DEF_4, id: 'safe-cup' }) },
        { name: 'evil.exe', body: 'MZ' },
      ]);
      importFromZip(zip);
      expect(fs.existsSync(path.join(dirOf('safe-cup'), 'evil.exe'))).toBe(false);
    });
  });

  it('resetTournamentState は進行だけ消してプログラム登録は残す', () => {
    writeTournament(DEF_4, { 'a.py': 'print(1)' });
    const loaded = loadTournament(ID)!;
    const catalogId = loaded.state.programs['p1']!.catalogId;

    saveState({
      ...loaded.state,
      matches: confirmResult(captureResult(loaded.state.matches, 'SF1', {
        roundResults: [], set: null, decidedBy: 'wins', winnerSide: 0, capturedAt: 1,
      }), 'SF1', {}),
    });

    const reset = resetTournamentState(ID)!;
    expect(reset.state.matches.every(m => m.status !== 'done')).toBe(true);
    expect(reset.state.programs['p1']!.catalogId).toBe(catalogId);
  });

  it('deleteTournament はフォルダごと消す', () => {
    writeTournament(DEF_4);
    deleteTournament(ID);
    expect(fs.existsSync(dirOf())).toBe(false);
  });

  it('パストラバーサルする id は読み書きできない', () => {
    expect(loadTournament('../../etc')).toBeNull();
    expect(loadTournament('a/b')).toBeNull();
  });

  describe('assignProgram', () => {
    it('未提出の参加者にライブラリのエントリを紐付ける', () => {
      writeTournament(DEF_4, { 'a.py': 'print(1)' });
      loadTournament(ID);
      const entry = listCatalogEntries()[0]!;

      const after = assignProgram(ID, 'p3', entry.id)!;
      expect(after.state.programs['p3']!.catalogId).toBe(entry.id);
    });

    it('null を渡すと紐付けを外す', () => {
      writeTournament(DEF_4, { 'a.py': 'print(1)' });
      loadTournament(ID);
      const entry = listCatalogEntries()[0]!;
      assignProgram(ID, 'p3', entry.id);

      const after = assignProgram(ID, 'p3', null)!;
      expect(after.state.programs['p3']).toBeUndefined();
    });

    it('存在しない participant / catalogId は null を返す', () => {
      writeTournament(DEF_4);
      loadTournament(ID);
      expect(assignProgram(ID, 'nope', null)).toBeNull();
      expect(assignProgram(ID, 'p3', 'no-such-entry')).toBeNull();
    });
  });

  describe('resolveParticipants / buildStatePayload', () => {
    it('seed 順に並び、プログラムの紐付け状況が分かる', () => {
      writeTournament(DEF_4, { 'a.py': 'print(1)' });
      const loaded = loadTournament(ID)!;
      const ps = resolveParticipants(loaded);

      expect(ps.map(p => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
      expect(ps.map(p => p.seed)).toEqual([1, 2, 3, 4]);
      expect(ps[0]!.programCatalogId).not.toBeNull();
      expect(ps[1]!.builtinCpu).toBe(true);
      expect(ps[1]!.programName).toBe('内蔵CPU');
      expect(ps[2]!.programCatalogId).toBeNull(); // 未提出
      expect(ps[2]!.programName).toBeNull();
    });

    it('表に出す名前と所属 (displayName / displayAffiliation) を大会の nameDisplay で決めて配信する', () => {
      const people = [
        { id: 'p1', name: 'まいA', fullName: '舞鶴太郎', affiliation: '舞鶴中学校', seed: 1, program: null },
        { id: 'p2', name: 'まいB', affiliation: '東舞鶴中学校', seed: 2, program: null },
        { id: 'p3', name: 'まいC', seed: 3, program: null },
        { id: 'p4', name: 'まいD', seed: 4, program: null },
      ];
      const shown = (nameDisplay?: string) => {
        writeTournament({ ...DEF_4, ...(nameDisplay ? { nameDisplay } : {}), participants: people });
        return resolveParticipants(loadTournament(ID)!)
          .map(p => [p.displayName, p.displayAffiliation ?? null]);
      };
      // 既定 = 所属 + プレイヤー名
      expect(shown()).toEqual([['まいA', '舞鶴中学校'], ['まいB', '東舞鶴中学校'], ['まいC', null], ['まいD', null]]);
      // 所属 + 氏名 (氏名が無い人はプレイヤー名で埋める)
      expect(shown('affiliation-full')).toEqual([['舞鶴太郎', '舞鶴中学校'], ['まいB', '東舞鶴中学校'], ['まいC', null], ['まいD', null]]);
      // プレイヤー名だけ
      expect(shown('player')).toEqual([['まいA', null], ['まいB', null], ['まいC', null], ['まいD', null]]);
    });

    it('元の name / affiliation / fullName は設定に関係なくそのまま配信する (CSV・参加者一覧用)', () => {
      writeTournament({ ...DEF_4, nameDisplay: 'player', participants: [
        { id: 'p1', name: 'まいA', fullName: '舞鶴太郎', affiliation: '舞鶴中学校', seed: 1, program: null },
        { id: 'p2', name: 'B', seed: 2, program: null },
        { id: 'p3', name: 'C', seed: 3, program: null },
        { id: 'p4', name: 'D', seed: 4, program: null },
      ] });
      const [first] = resolveParticipants(loadTournament(ID)!);
      expect(first).toMatchObject({ name: 'まいA', fullName: '舞鶴太郎', affiliation: '舞鶴中学校' });
    });

    it('buildStatePayload は mapGuide (運営が映せるマップの案内) を配信する', () => {
      writeTournament(DEF_4);
      const payload = buildStatePayload(loadTournament(ID)!, 'local', null);
      expect(payload.mapGuide).toEqual({
        next: { matchLabel: expect.any(String), catalogId: null },
        usages: [],
        randomUses: ['準決勝', '決勝'],
      });
    });

    it('トーナメントでは standings は null', () => {
      writeTournament(DEF_4);
      const payload = buildStatePayload(loadTournament(ID)!, 'local', null);
      expect(payload.standings).toBeNull();
      expect(payload.boundRoomId).toBe('local');
      expect(payload.matches).toHaveLength(3);
    });

    it('リーグでは standings が付く', () => {
      writeTournament({ ...DEF_4, format: 'league' });
      const payload = buildStatePayload(loadTournament(ID)!, 'local', null);
      expect(payload.standings).toHaveLength(4);
      expect(payload.matches).toHaveLength(6); // 4人総当たり
    });
  });
});

// ── 予選リーグ + 決勝トーナメント ──────────────────────────────────────────

describe('TournamentStore (予選リーグ + 決勝トーナメント)', () => {
  const GID = 'group-cup';

  /** 8人2リーグ×上位2。決勝トーナメントは準決勝2試合 + 決勝 */
  const DEF_GROUP = {
    name: '予選リーグ大会',
    format: 'group-then-bracket',
    match: { doubleMode: true },
    stage: { groupCount: 2, advancePerGroup: 2 },
    participants: Array.from({ length: 8 }, (_, i) => ({
      id: `p${i + 1}`, name: `T${i + 1}`, seed: i + 1, program: { builtin: 'cpu' },
    })),
  };

  beforeEach(() => {
    ensureCatalogDir();
    ensureTournamentDir();
    deleteTournament(GID);
  });

  afterEach(() => {
    deleteTournament(GID);
  });

  it('予選と決勝が1本の試合グラフになる', () => {
    writeTournament(DEF_GROUP, {}, GID);
    const loaded = loadTournament(GID)!;

    const groupMatches = loaded.state.matches.filter(m => m.group !== undefined);
    const bracket      = loaded.state.matches.filter(m => m.group === undefined);

    expect(groupMatches).toHaveLength(12);   // 各リーグ4人 = 6試合 × 2
    expect(bracket.map(m => m.id).sort()).toEqual(['FINAL', 'SF1', 'SF2']);
  });

  it('準決勝は予選が終わるまで pending', () => {
    writeTournament(DEF_GROUP, {}, GID);
    const loaded = loadTournament(GID)!;
    expect(loaded.state.matches.find(m => m.id === 'SF1')!.status).toBe('pending');
  });

  it('回戦ごとのマップは決勝トーナメント相対で書き、予選の節には効かない', () => {
    writeTournament({
      ...DEF_GROUP,
      stage: { ...DEF_GROUP.stage, map: { bracketStages: ['sf-map', 'final-map'] } },
    }, {}, GID);
    const loaded = loadTournament(GID)!;
    const payload = buildStatePayload(loaded, 'room', null);

    // 予選3節 + 決勝T2回戦。予選ぶんは常に null になる
    expect(payload.stageMaps).toEqual([null, null, null, 'sf-map', 'final-map']);
  });

  it('stage ごとの表示名を配信する (UI が節数を数え直さなくてよい)', () => {
    writeTournament(DEF_GROUP, {}, GID);
    const payload = buildStatePayload(loadTournament(GID)!, 'room', null);
    expect(payload.stageLabels).toEqual([
      '予選 第1節', '予選 第2節', '予選 第3節', '準決勝', '決勝',
    ]);
  });

  it('順次進行では節ラベルにリーグ名が付き、リーグ内の相対節番号になる', () => {
    writeTournament({
      ...DEF_GROUP,
      stage: { ...DEF_GROUP.stage, groupScheduleMode: 'sequential' },
    }, {}, GID);
    const payload = buildStatePayload(loadTournament(GID)!, 'room', null);
    expect(payload.stageLabels).toEqual([
      'Aリーグ 第1節', 'Aリーグ 第2節', 'Aリーグ 第3節',
      'Bリーグ 第1節', 'Bリーグ 第2節', 'Bリーグ 第3節',
      '準決勝', '決勝',
    ]);
  });

  it('リーグごとの順位表と決勝進出枠を配信する', () => {
    writeTournament(DEF_GROUP, {}, GID);
    const payload = buildStatePayload(loadTournament(GID)!, 'room', null);

    expect(payload.groups!.map(g => g.label)).toEqual(['A', 'B']);
    expect(payload.groups!.map(g => g.participantIds.length)).toEqual([4, 4]);
    expect(payload.qualifiers!).toHaveLength(4);
    expect(payload.qualifiers!.every(q => q.pending)).toBe(true);
    // 予選を持たない形式の口 (standings) は使わない
    expect(payload.standings).toBeNull();
  });

  it('リーグ分けを変えると進行状態を作り直す', () => {
    writeTournament(DEF_GROUP, {}, GID);
    const before = loadTournament(GID)!;
    const target = before.state.matches.find(m => m.group === 0)!;
    saveState({
      ...before.state,
      matches: captureResult(before.state.matches, target.id, {
        roundResults: [], set: null, decidedBy: 'walkover', winnerSide: 0, capturedAt: 1,
      }),
    });

    // p2 を A リーグへ移す
    writeTournament({
      ...DEF_GROUP,
      participants: DEF_GROUP.participants.map(p => (p.id === 'p2' ? { ...p, group: 0 } : p)),
    }, {}, GID);

    const after = loadTournament(GID)!;
    expect(after.state.matches.every(m => !m.result)).toBe(true);
  });

  it('存在しない人を指した手動指定は読み込み時に捨てる', () => {
    writeTournament(DEF_GROUP, {}, GID);
    const loaded = loadTournament(GID)!;
    saveState({
      ...loaded.state,
      decisions: { ...NO_OPERATOR_DECISIONS, qualifiers: { '0:1': 'nobody', '0:2': 'p1' } },
    });

    const after = loadTournament(GID)!;
    expect(after.state.decisions.qualifiers).toEqual({ '0:2': 'p1' });
  });
});

// ── 既存2形式の退行チェック ────────────────────────────────────────────────

describe('TournamentStore (既存形式に影響していないこと)', () => {
  beforeEach(() => {
    ensureCatalogDir();
    ensureTournamentDir();
    deleteTournament(ID);
  });
  afterEach(() => deleteTournament(ID));

  it('format 未指定はトーナメントのままで、予選の設定は試合グラフに現れない', () => {
    writeTournament({ ...DEF_4, format: undefined });
    const loaded = loadTournament(ID)!;

    expect(loaded.def.stage.format).toBe('single-elimination');
    expect(loaded.state.matches.every(m => m.group === undefined)).toBe(true);
    expect(loaded.state.matches.some(m => m.slotA.kind === 'group-rank')).toBe(false);
  });

  it('トーナメントの回戦ごとのマップはゲタ無しで解決される', () => {
    writeTournament({ ...DEF_4, stage: { map: { bracketStages: ['sf', 'final'] } } });
    const payload = buildStatePayload(loadTournament(ID)!, 'room', null);

    expect(payload.stageMaps).toEqual(['sf', 'final']);
    expect(payload.stageLabels).toEqual(['準決勝', '決勝']);
    expect(payload.groups).toBeNull();
    expect(payload.qualifiers).toBeNull();
  });

  it('リーグは standings を配信し、groups は使わない', () => {
    writeTournament({ ...DEF_4, format: 'league' });
    const payload = buildStatePayload(loadTournament(ID)!, 'room', null);

    expect(payload.standings).not.toBeNull();
    expect(payload.groups).toBeNull();
    // リーグの stage は回戦ではなく節。勝ち上がりの回戦名を当ててはいけない
    expect(payload.stageLabels).toEqual(['第1節', '第2節', '第3節']);
  });
});
