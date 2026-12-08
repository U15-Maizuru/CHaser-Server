import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalogDir, ensureCatalogDir } from '../programCatalog.js';
import {
  addMapCatalogEntry, ensureMapCatalogDir, getMapCatalogEntry, listMapCatalogEntries, mapCatalogDir,
} from '../mapCatalog.js';
import { buildZip } from '../test/buildZip.js';
import { replayDir } from '../log/ReplayLog.js';
import { buildTournamentBundle } from './bundle.js';
import { readZip } from './zip.js';
import { BUNDLE_ZIP_LIMITS } from './bundleFormat.js';
import { captureResult, confirmResult } from './progress.js';
import { collectMapIds, rewriteDefinitionMapIds, rewriteStateMapIds } from './mapRefs.js';
import {
  deleteTournament, ensureTournamentDir, loadTournament, saveState, scanTournaments,
  tournamentRootDir,
} from './TournamentStore.js';
import { importFromZip } from './importer.js';

// 中断した大会を別の PC で続きから運営するための「バックアップ」。
// 別の PC は、大会・プログラム・マップの各ライブラリを空にして ID が変わる状況で模す。

const ID = 'backup-cup';

function dirOf(): string {
  return path.join(tournamentRootDir(), ID);
}

function mapBody(name: string, turn: number): string {
  return ['N:' + name, `T:${turn}`, 'S:3,3', 'D:0,0,0', 'D:0,3,2', 'D:0,0,0', 'C:0,0', 'H:2,2'].join('\n');
}

/** マップをライブラリへ登録して ID を返す (addMapCatalogEntry は渡したファイルを rename する) */
function addMap(name: string, turn: number): string {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'u15-backup-map-')), `${name}.map`);
  fs.writeFileSync(tmp, mapBody(name, turn));
  return addMapCatalogEntry(name, tmp)!.id;
}

function writeTournament(def: unknown): void {
  fs.mkdirSync(path.join(dirOf(), 'programs'), { recursive: true });
  fs.writeFileSync(path.join(dirOf(), 'tournament.json'), JSON.stringify(def, null, 2));
  fs.writeFileSync(path.join(dirOf(), 'programs', 'a.py'), 'print("A")');
}

function defWith(mapId: string) {
  return {
    id: ID,
    name: 'バックアップ杯',
    format: 'single-elimination',
    match: { doubleMode: true },
    stage: { map: { catalogId: mapId } },
    participants: [
      { id: 'p1', name: 'A', seed: 1, program: { file: 'programs/a.py' } },
      { id: 'p2', name: 'B', seed: 2, program: { builtin: 'cpu' } },
      { id: 'p3', name: 'C', seed: 3, program: { builtin: 'cpu' } },
      { id: 'p4', name: 'D', seed: 4, program: { builtin: 'cpu' } },
    ],
  };
}

/** 準決勝1を確定させ、準決勝2のマップだけ運営が差し替えた状態にする */
function playOneMatchAndOverrideMap(overrideMapId: string): void {
  const loaded = loadTournament(ID)!;
  saveState({
    ...loaded.state,
    matches: confirmResult(captureResult(loaded.state.matches, 'SF1', {
      roundResults: [], set: null, decidedBy: 'wins', winnerSide: 0, capturedAt: 1,
    }), 'SF1', {}),
    decisions: { ...loaded.state.decisions, matchMaps: { SF2: overrideMapId } },
  });
}

/** 別の PC を模す: 大会・プログラム・マップのライブラリを空にする (ID が採番し直しになる) */
function moveToAnotherPc(): void {
  deleteTournament(ID);
  fs.rmSync(catalogDir(), { recursive: true, force: true });
  fs.rmSync(mapCatalogDir(), { recursive: true, force: true });
  ensureCatalogDir();
  ensureMapCatalogDir();
}

const doneIds = (matches: { id: string; status: string }[]) =>
  matches.filter(m => m.status === 'done').map(m => m.id);

describe('mapRefs', () => {
  it('定義と進行状態のマップ ID を、出現するすべての場所から拾って付け替える', () => {
    writeTournament({
      ...defWith('m-all'),
      format: 'group-then-bracket',
      stage: {
        groupCount: 2, advancePerGroup: 1,
        map: { catalogId: 'm-all', bracketStages: ['m-b0', null] },
        groupMaps: ['m-g0', 'random'],
      },
      participants: Array.from({ length: 4 }, (_, i) => ({
        id: `p${i + 1}`, name: `P${i + 1}`, seed: i + 1, program: { builtin: 'cpu' },
      })),
    });
    const loaded = loadTournament(ID)!;
    const state = {
      ...loaded.state,
      matches: loaded.state.matches.map((m, i) => (i === 0 ? { ...m, rematchMapCatalogId: 'm-rematch' } : m)),
      decisions: {
        ...loaded.state.decisions,
        stageMaps: { '1': 'm-stage', '2': null },
        matchMaps: { SF1: 'm-match' },
        decidedRoundRobinMaps: { '*': 'm-rr' },
      },
    };

    expect(collectMapIds(loaded.def, state).sort()).toEqual(
      ['m-all', 'm-b0', 'm-g0', 'm-match', 'm-rematch', 'm-rr', 'm-stage'],
    );

    const def2 = rewriteDefinitionMapIds(loaded.def, id => `new-${id}`);
    const st2  = rewriteStateMapIds(state, id => `new-${id}`);
    const after = collectMapIds(def2, st2);
    expect(after.every(id => id.startsWith('new-'))).toBe(true);
    expect(after).toHaveLength(7);
    // ID ではない 'random' と null は触らない
    expect((def2.stage as { groupMaps: unknown[] }).groupMaps).toEqual(['new-m-g0', 'random']);
    expect(st2.decisions.stageMaps['2']).toBeNull();
    fs.rmSync(tournamentRootDir(), { recursive: true, force: true });
  });
});

const REPLAY_IN_MATCH  = 'replay-bk-in-match-round0.json';
const REPLAY_UNRELATED = 'replay-bk-unrelated-round0.json';
const REPLAY_BODY = JSON.stringify({
  version: 1, recordedAt: '2026-01-01T00:00:00.000Z', roomId: 'local', round: 0, mapName: 'm',
  playerNames: ['A', 'B'], size: { x: 1, y: 1 },
  frames: [{ field: [[0]], teamPos: [{ x: 0, y: 0 }, { x: 0, y: 0 }], teamScore: [0, 0], turnCount: 1, leaveItems: 0 }],
  result: { winner: 0, reason: 0, playerNames: ['A', 'B'], finalScore: [0, 0], remainingTurns: 0 },
});

/** 準決勝1を、リプレイ付きの1ゲームで確定させる */
function playOneMatchWithReplay(): void {
  const loaded = loadTournament(ID)!;
  const game = {
    round: 0, winner: 0, reason: 0, scores: [1, 0], remainingTurns: 0,
    strikeBonus: [0, 0], sweepBonus: [0, 0], playerNames: ['A', 'B'], replayFile: REPLAY_IN_MATCH,
  };
  saveState({
    ...loaded.state,
    matches: confirmResult(captureResult(loaded.state.matches, 'SF1', {
      roundResults: [game as never], set: null, decidedBy: 'wins', winnerSide: 0, capturedAt: 1,
    }), 'SF1', {}),
  });
}

describe('大会のバックアップ — リプレイ', () => {
  beforeEach(() => {
    ensureTournamentDir(); ensureCatalogDir(); ensureMapCatalogDir();
    fs.mkdirSync(replayDir(), { recursive: true });
    for (const f of [REPLAY_IN_MATCH, REPLAY_UNRELATED]) fs.writeFileSync(path.join(replayDir(), f), REPLAY_BODY);
  });

  afterEach(() => {
    fs.rmSync(tournamentRootDir(), { recursive: true, force: true });
    fs.rmSync(catalogDir(), { recursive: true, force: true });
    fs.rmSync(mapCatalogDir(), { recursive: true, force: true });
    for (const f of [REPLAY_IN_MATCH, REPLAY_UNRELATED]) fs.rmSync(path.join(replayDir(), f), { force: true });
  });

  const names = (zip: Buffer) =>
    readZip(zip, BUNDLE_ZIP_LIMITS).map(e => e.name).filter(n => n.startsWith('replays/'));

  it('選ばなければ入れない', () => {
    writeTournament(defWith(addMap('基本', 100)));
    playOneMatchWithReplay();
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true });
    expect(names(zip)).toEqual([]);
  });

  it('選ぶと、確定した試合が指しているリプレイだけを入れる (関係ないリプレイは入れない)', () => {
    writeTournament(defWith(addMap('基本', 100)));
    playOneMatchWithReplay();
    const { zip, skipped } = buildTournamentBundle(loadTournament(ID)!, { progress: true, replays: true });
    expect(names(zip)).toEqual([`replays/${REPLAY_IN_MATCH}`]);
    expect(skipped).toEqual([]);
  });

  it('進行状態の無い書き出し (配布用) には、選んでも入れない', () => {
    writeTournament(defWith(addMap('基本', 100)));
    playOneMatchWithReplay();
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { replays: true });
    expect(names(zip)).toEqual([]);
  });

  it('取り込むと別の PC のリプレイ置き場へ入り、試合の結果からたどれる', () => {
    writeTournament(defWith(addMap('基本', 100)));
    playOneMatchWithReplay();
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true, replays: true });

    moveToAnotherPc();
    fs.rmSync(path.join(replayDir(), REPLAY_IN_MATCH));
    importFromZip(zip);

    expect(fs.existsSync(path.join(replayDir(), REPLAY_IN_MATCH))).toBe(true);
    // 同梱のリプレイは大会フォルダには残らない (置き場だけにある)
    expect(fs.existsSync(path.join(dirOf(), 'replays'))).toBe(false);
    const sf1 = loadTournament(ID)!.state.matches.find(m => m.id === 'SF1')!;
    expect(sf1.result?.roundResults[0]?.replayFile).toBe(REPLAY_IN_MATCH);
  });

  it('見つからないリプレイは入れず、理由を知らせる (バックアップ自体は成功する)', () => {
    writeTournament(defWith(addMap('基本', 100)));
    playOneMatchWithReplay();
    fs.rmSync(path.join(replayDir(), REPLAY_IN_MATCH));
    const { zip, skipped } = buildTournamentBundle(loadTournament(ID)!, { progress: true, replays: true });
    expect(names(zip)).toEqual([]);
    expect(skipped.some(s => s.includes('リプレイ') && s.includes('見つからず'))).toBe(true);
  });

  it('既にある同名のリプレイは上書きしない', () => {
    writeTournament(defWith(addMap('基本', 100)));
    playOneMatchWithReplay();
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true, replays: true });
    moveToAnotherPc();
    fs.writeFileSync(path.join(replayDir(), REPLAY_IN_MATCH), 'ローカルの中身');
    importFromZip(zip);
    expect(fs.readFileSync(path.join(replayDir(), REPLAY_IN_MATCH), 'utf-8')).toBe('ローカルの中身');
  });
});

describe('大会のバックアップ', () => {
  beforeEach(() => {
    ensureTournamentDir();
    ensureCatalogDir();
    ensureMapCatalogDir();
  });

  afterEach(() => {
    fs.rmSync(tournamentRootDir(), { recursive: true, force: true });
    fs.rmSync(catalogDir(), { recursive: true, force: true });
    fs.rmSync(mapCatalogDir(), { recursive: true, force: true });
  });

  it('確定した結果と、差し替えたマップが、別の PC で続きから使える', () => {
    const base  = addMap('基本', 100);
    const other = addMap('差し替え', 80);
    writeTournament(defWith(base));
    playOneMatchAndOverrideMap(other);

    const { zip, skipped } = buildTournamentBundle(loadTournament(ID)!, { progress: true });
    expect(skipped).toEqual([]);

    moveToAnotherPc();
    expect(listMapCatalogEntries()).toEqual([]);

    const result = importFromZip(zip);
    expect(result.id).toBe(ID);
    expect(result.summary.progress[0]).toBe(1);

    const loaded = loadTournament(ID)!;
    expect(doneIds(loaded.state.matches)).toEqual(['SF1']);
    expect(loaded.state.startedAt).toBe(loadTournament(ID)!.state.startedAt);

    // マップの ID はこの PC で採番し直されている。元の ID のままだと、その試合は黙って別のマップになる
    const newBase  = loaded.def.stage.map.catalogId!;
    const newOther = loaded.state.decisions.matchMaps['SF2']!;
    expect(newBase).not.toBe(base);
    expect(newOther).not.toBe(other);
    expect(fs.readFileSync(getMapCatalogEntry(newBase)!.mapPath, 'utf-8')).toBe(mapBody('基本', 100));
    expect(fs.readFileSync(getMapCatalogEntry(newOther)!.mapPath, 'utf-8')).toBe(mapBody('差し替え', 80));
  });

  it('プログラムの実体も同梱され、移動先で割り当て直される', () => {
    writeTournament(defWith(addMap('基本', 100)));
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true });
    moveToAnotherPc();
    importFromZip(zip);

    const loaded = loadTournament(ID)!;
    expect(Object.keys(loaded.state.programs)).toEqual(['p1']);
  });

  it('同じバックアップを取り込み直しても、マップは増えない', () => {
    writeTournament(defWith(addMap('基本', 100)));
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true });
    moveToAnotherPc();

    importFromZip(zip);
    const first = listMapCatalogEntries().map(e => e.id);
    importFromZip(zip);
    expect(listMapCatalogEntries().map(e => e.id)).toEqual(first);
  });

  it('対戦中だった試合は、読んだだけの人にも「対戦中」と見えないよう ready に戻して書き出す', () => {
    writeTournament(defWith(addMap('基本', 100)));
    const loaded = loadTournament(ID)!;
    saveState({
      ...loaded.state,
      matches: loaded.state.matches.map(m => (m.id === 'SF1' ? { ...m, status: 'in_progress' as const } : m)),
    });
    expect(loadTournament(ID)!.state.matches.find(m => m.id === 'SF1')!.status).toBe('in_progress');

    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true });
    const state = JSON.parse(readZip(zip).find(e => e.name === 'state.json')!.data.toString('utf-8')) as
      { matches: { id: string; status: string }[]; programs: unknown };
    expect(state.matches.find(m => m.id === 'SF1')!.status).toBe('ready');
    // プログラムの割り当てはこの PC のライブラリ ID なので持って行かない
    expect(state.programs).toEqual({});
  });

  it('配布用 (進行なし) でもマップは同梱し、state.json は入れない', () => {
    writeTournament(defWith(addMap('基本', 100)));
    playOneMatchAndOverrideMap(addMap('差し替え', 80));

    const names = readZip(buildTournamentBundle(loadTournament(ID)!).zip).map(e => e.name).sort();
    expect(names).toEqual(['maps/index.json', 'maps/m1.map', 'programs/p1.py', 'tournament.json']);
  });

  it('ライブラリに無いマップは同梱せず、理由を返す', () => {
    writeTournament(defWith('消されたマップのID'));
    const { zip, skipped } = buildTournamentBundle(loadTournament(ID)!, { progress: true });
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toContain('見つかりません');
    expect(readZip(zip).some(e => e.name.startsWith('maps/'))).toBe(false);
  });

  it('大会フォルダだけをコピーしてマップが無いとき、スキャンで知らせる (黙って既定のマップにしない)', () => {
    const base = addMap('基本', 100);
    writeTournament(defWith(base));
    expect(scanTournaments().errors).toEqual([]);

    // 別の PC を模す: 大会フォルダは残し、マップライブラリだけ空にする
    fs.rmSync(mapCatalogDir(), { recursive: true, force: true });
    ensureMapCatalogDir();

    const { imported, errors } = scanTournaments();
    expect(imported.map(t => t.id)).toEqual([ID]); // 大会そのものは読み込める
    expect(errors).toHaveLength(1);
    expect(errors[0]!.id).toBe(ID);
    expect(errors[0]!.message).toContain('map-catalog');
  });

  it('新しい版のアプリで書き出されたファイルは、取り込みを断る', () => {
    writeTournament(defWith(addMap('基本', 100)));
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true });
    const entries = readZip(zip).map(e => ({
      name: e.name,
      body: e.name === 'bundle.json' ? JSON.stringify({ version: 99, kind: 'backup' }) : e.data,
    }));

    moveToAnotherPc();
    expect(() => importFromZip(buildZip(entries))).toThrow(/新しい版/);
    expect(fs.existsSync(dirOf())).toBe(false);
  });

  it('進行状態が定義と噛み合わないときは取り込みを失敗させ、元の大会を壊さない', () => {
    const base = addMap('基本', 100);
    writeTournament(defWith(base));
    playOneMatchAndOverrideMap(addMap('差し替え', 80));
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true });

    // 参加者を1人入れ替える → 進行状態の骨組みと定義が食い違い、loadTournament は作り直してしまう
    const broken = readZip(zip).map(e => {
      if (e.name !== 'tournament.json') return { name: e.name, body: e.data };
      const def = JSON.parse(e.data.toString('utf-8')) as { participants: { id: string }[] };
      def.participants[3]!.id = 'p9';
      return { name: e.name, body: JSON.stringify(def) };
    });

    // いまこの PC には、1試合進んだ元の大会がある
    expect(doneIds(loadTournament(ID)!.state.matches)).toEqual(['SF1']);
    expect(() => importFromZip(buildZip(broken))).toThrow(/復元できませんでした/);

    // 失敗しても、元の大会はそのまま (定義も進行状態も)
    const after = loadTournament(ID)!;
    expect(after.def.participants.map(p => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(doneIds(after.state.matches)).toEqual(['SF1']);
  });

  it('同じ大会を上書きするとき、上書きされた進行状態を取り出せるよう残す', () => {
    writeTournament(defWith(addMap('基本', 100)));
    const { zip } = buildTournamentBundle(loadTournament(ID)!, { progress: true });

    playOneMatchAndOverrideMap(addMap('差し替え', 80)); // 取り込み先の方が進んでいる
    importFromZip(zip);

    expect(doneIds(loadTournament(ID)!.state.matches)).toEqual([]);
    const kept = fs.readdirSync(dirOf()).filter(f => f.startsWith('state.json.before-import-'));
    expect(kept).toHaveLength(1);
    const old = JSON.parse(fs.readFileSync(path.join(dirOf(), kept[0]!), 'utf-8')) as
      { matches: { id: string; status: string }[] };
    expect(doneIds(old.matches)).toEqual(['SF1']);
  });
});
