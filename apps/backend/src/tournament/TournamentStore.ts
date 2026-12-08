import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type {
  ParticipantProgram, TournamentDefinition, TournamentMatch, TournamentState, TournamentSummary,
} from '@u15/ws-types';
import { BOT_PARTICIPANT_ID, NO_OPERATOR_DECISIONS, needsParticipantCode } from '@u15/ws-types';
import { addCatalogEntry, getCatalogEntry, setDemoEnabled } from '../programCatalog.js';
import { withSeedOrder } from './seedShuffle.js';
import { resolveMatches } from './progress.js';
import { DefinitionError, parseTournamentDefinition } from './definition.js';
import { listMapCatalogEntries } from '../mapCatalog.js';
import { collectMapIds } from './mapRefs.js';
import { botDisplayName, buildMatches, contextOf, sanitizeDecisions } from './matchGraph.js';

// 大会データの永続化。program-catalog / map-catalog と同じ「同期 fs + JSON」方式。
//
// 「定義」と「進行状態」を分けているのが要点:
//   tournament.json … 人が書く。アプリは読むだけで絶対に書き戻さない
//   state.json      … アプリが書く進行状態。消せば大会をやり直せる
//
// ルームは30分 TTL で消えるため、大会データをルームに紐づけて保存してはいけない。

const ROOT = () => path.resolve('server/tournament');

export function tournamentRootDir(): string {
  return ROOT();
}

export function ensureTournamentDir(): void {
  fs.mkdirSync(ROOT(), { recursive: true });
}

export function dirOf(id: string): string {
  return path.join(ROOT(), id);
}

export function defPath(id: string): string {
  return path.join(dirOf(id), 'tournament.json');
}

function statePath(id: string): string {
  return path.join(dirOf(id), 'state.json');
}

/** 大会 id として使えるフォルダ名か (パストラバーサル防止) */
export function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9._\-]+$/.test(id) && id !== '.' && id !== '..';
}

function sha256(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** 試合グラフの骨組みを1本の文字列にする (結果は含めない) */
function slotKey(ref: TournamentMatch['slotA']): string {
  switch (ref.kind) {
    case 'participant': return `p:${ref.participantId}`;
    case 'winner-of':   return `w:${ref.matchId}`;
    case 'loser-of':    return `l:${ref.matchId}`;
    case 'group-rank':  return `g:${ref.group}:${ref.rank}`;
    case 'bye':         return 'bye';
  }
}

/**
 * slotA/slotB は**順不同の集合**として比較する。
 *
 * 運営が先攻・後攻を入れ替えても (swapSides)、定義 (tournament.json) には書き戻らず
 * state.json 側だけが変わる。それを「定義が変わった」と誤判定すると
 * stateMatchesDefinition が false を返し、再スキャン/再起動のたびに進行状態が消える。
 * 2つの参照を順序込みで比較すると誤判定するので、集合として突き合わせる
 * (どちらが slotA/slotB になっても同じ組み合わせなら一致とみなす)。
 */
function fingerprint(matches: TournamentMatch[]): string {
  return matches
    .map(m => [
      m.id, m.stage, m.order, m.group ?? '-',
      [slotKey(m.slotA), slotKey(m.slotB)].sort().join(','),
    ].join('|'))
    .sort()
    .join('\n');
}

/**
 * 保存済みの進行状態が今の定義とまだ噛み合っているか。
 *
 * 定義から組み直したグラフと骨組み (id / 回戦 / 順序 / 予選グループ / 両スロットの参照先) を
 * 突き合わせる。participant id だけの比較では「参加者はそのままでルールだけ変えた上書き」—
 * リーグ分けの入れ替えや進出人数の変更 — を検知できない。
 */
function stateMatchesDefinition(def: TournamentDefinition, state: TournamentState): boolean {
  if (state.matches.length === 0) return false;
  return fingerprint(state.matches) === fingerprint(buildMatches(def));
}

// ── プログラムライブラリへの取り込み ──────────────────────────────────────

/**
 * 参加プログラムをプログラムライブラリへ登録する。
 *
 * addCatalogEntry は渡したパスを rename する (元ファイルが消える) ので、大会フォルダの
 * 原本を直接渡してはいけない。必ず一時ファイルへコピーしてから渡す。
 */
function registerProgram(srcPath: string, displayName: string): string {
  const tmp = path.join(os.tmpdir(), `u15-tp-${randomUUID()}${path.extname(srcPath)}`);
  fs.copyFileSync(srcPath, tmp);
  const entry = addCatalogEntry(displayName, tmp);
  // 大会用プログラムがデモモードのランダム抽選に混ざらないようにする
  setDemoEnabled(entry.id, false);
  return entry.id;
}

/** 定義の program.file を読み、必要なぶんだけライブラリへ登録し直す (再スキャンで冪等) */
function syncPrograms(
  def: TournamentDefinition, prev: TournamentState['programs'],
): { programs: TournamentState['programs']; errors: string[] } {
  const programs: TournamentState['programs'] = { ...prev };
  const errors: string[] = [];

  // 運営BOT は participants に居ないが、実体を持つ点は参加者と全く同じなので同じ経路で登録する
  const bot = def.stage.format === 'bot-then-bracket' ? def.stage.bot : null;
  const entries: { id: string; name: string; program: ParticipantProgram }[] = [
    ...def.participants.map(p => ({ id: p.id, name: p.name, program: p.program })),
    ...(bot ? [{ id: BOT_PARTICIPANT_ID, name: botDisplayName(bot), program: bot.program }] : []),
  ];

  for (const p of entries) {
    if (!p.program || p.program.kind !== 'file') continue;

    const src = path.join(dirOf(def.id), p.program.file);
    if (!fs.existsSync(src)) {
      errors.push(`${p.name}: プログラム "${p.program.file}" が見つかりません`);
      delete programs[p.id];
      continue;
    }

    const hash    = sha256(src);
    const current = programs[p.id];
    if (current && current.sha256 === hash && getCatalogEntry(current.catalogId)) {
      continue; // 変わっていないので何もしない
    }

    const displayName = p.program.displayName ?? `${p.name} (${path.basename(p.program.file)})`;
    programs[p.id] = { catalogId: registerProgram(src, displayName), sha256: hash };
  }

  return { programs, errors };
}

// ── 読み書き ──────────────────────────────────────────────────────────────

export interface LoadedTournament {
  def:   TournamentDefinition;
  state: TournamentState;
}

/** 直前に正常だった state.json の控え。本体が壊れたときの復旧元 */
function stateBackupPath(id: string): string {
  return `${statePath(id)}.bak`;
}

/** state.json として読める中身か。読めれば正規化した状態を返し、読めなければ null */
export function parseState(file: string, id: string): TournamentState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as TournamentState;
    if (!Array.isArray(raw.matches)) return null;
    return {
      ...raw,
      tournamentId: id,
      startedAt:    raw.startedAt ?? null,
      programs:     raw.programs ?? {},
      decisions:    { ...NO_OPERATOR_DECISIONS, ...raw.decisions },
    };
  } catch {
    return null;
  }
}

/**
 * 進行状態を保存する。**突然の再起動 (電源断・強制終了) で state.json が途中で切れないこと**が要点。
 *
 * 直接上書きすると、書き込みの最中に落ちたとき半端な JSON が残る。読み込み側は
 * 「壊れている → 定義から作り直す」ので、運営が気づかないまま進行が全部消えてしまう。
 * そこで ①一時ファイルへ書き切ってから rename で置き換える (同じフォルダ内の rename は
 * 途中状態が見えない) ②置き換える前の正常な state.json を .bak に控える。
 */
export function saveState(state: TournamentState): void {
  const dir  = dirOf(state.tournamentId);
  const file = statePath(state.tournamentId);
  const tmp  = `${file}.tmp`;
  fs.mkdirSync(dir, { recursive: true });

  // 壊れた state.json を控えにしてしまうと、良い控えを失う。正常なときだけ控える
  if (parseState(file, state.tournamentId)) {
    try { fs.copyFileSync(file, stateBackupPath(state.tournamentId)); } catch { /* 控えは努力目標 */ }
  }

  const body = JSON.stringify(state, null, 2);
  try {
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, file);
  } catch {
    // OneDrive 配下などで rename が一時的に拒否されても、保存そのものは失敗させない
    try { fs.rmSync(tmp, { force: true }); } catch { /* 残っても次の保存で上書きされる */ }
    fs.writeFileSync(file, body);
  }
}

/**
 * 進行状態を読む。無ければ null (未作成)。
 *
 * state.json が壊れていたら、**消さずに `state.json.broken-<時刻>` へ退避**してから
 * .bak (直前の正常な状態) で復旧する。どちらも読めなければ null で、呼び出し側が
 * 定義から作り直す。退避しておけば、作り直しで上書きされても中身は後から調べられる。
 *
 * 「state.json を消せば大会をやり直せる」は守る: 無いときは .bak を見に行かない。
 */
function readState(id: string): TournamentState | null {
  const file = statePath(id);
  if (!fs.existsSync(file)) {
    // 運営が消した = やり直し。古い控えが後の破損で息を吹き返さないよう一緒に捨てる
    try { fs.rmSync(stateBackupPath(id), { force: true }); } catch { /* 無くてよい */ }
    return null;
  }

  const ok = parseState(file, id);
  if (ok) return ok;

  try { fs.renameSync(file, `${file}.broken-${Date.now()}`); } catch { /* 退避できなくても復旧は続ける */ }
  return parseState(stateBackupPath(id), id);
}

function readDefinition(id: string): TournamentDefinition {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(defPath(id), 'utf-8'));
  } catch (e) {
    throw new DefinitionError(`tournament.json を JSON として読めません: ${(e as Error).message}`);
  }
  return parseTournamentDefinition(raw, { fallbackId: id });
}

/**
 * 大会を読み込む。state.json が無い/壊れている/定義と噛み合わない場合は
 * 定義から試合グラフを作り直す (進行はリセットされるが読み込みは必ず成功する)。
 *
 * 大会が存在しなければ null。**定義が不正な場合は DefinitionError を投げる** —
 * 「participants が空です」のような原因を運営に見せるため、ここで握りつぶさない。
 */
export function loadTournament(id: string): LoadedTournament | null {
  if (!isSafeId(id) || !fs.existsSync(defPath(id))) return null;

  const rawDef = readDefinition(id);
  const prev   = readState(id);
  const { programs } = syncPrograms(rawDef, prev?.programs ?? {});

  // デモモードが振り直した選手番号を重ねる。**返す def は常にこの重ねたもの** —
  // 組み合わせを読む所 (buildMatches / groupsOf / 参加者の表示順) がどこも同じ並びを見るため
  let def   = withSeedOrder(rawDef, prev?.seedOrder);
  let state: TournamentState;
  if (prev && stateMatchesDefinition(def, prev)) {
    const decisions = sanitizeDecisions(def, prev.decisions);
    const startedAt = prev.startedAt ?? null;
    state = {
      ...prev,
      startedAt,
      programs,
      decisions,
      matches: resolveMatches(
        prev.matches, Date.now(),
        contextOf(def, decisions.qualifiers, decisions.exclusions, startedAt !== null),
      ),
    };
  } else {
    // 定義と噛み合わない = 作り直し。振り直した並びも捨てて、定義のままの並びから組む
    def   = rawDef;
    state = {
      tournamentId: id,
      startedAt:    null,
      matches:      buildMatches(def),
      programs,
      decisions:    NO_OPERATOR_DECISIONS,
      updatedAt:    Date.now(),
    };
  }

  saveState(state);
  return { def, state };
}

export interface ScanResult {
  imported: TournamentSummary[];
  errors:   { id: string; message: string }[];
}

/** server/tournament/ 配下を走査して取り込む */
export function scanTournaments(boundRoomOf?: (id: string) => string | null): ScanResult {
  ensureTournamentDir();
  const imported: TournamentSummary[] = [];
  const errors: ScanResult['errors']  = [];
  // マップライブラリの ID 一覧は1回だけ読む (大会ごとに読み直さない)
  const knownMaps = new Set(listMapCatalogEntries().map(e => e.id));

  for (const id of tournamentFolderIds()) {
    try {
      const loaded = loadTournament(id);
      if (!loaded) continue; // 定義ファイルが無い (上でチェック済みだが念のため)
      imported.push(toSummary(loaded, boundRoomOf?.(id) ?? null));

      // 大会フォルダだけを別の PC へコピーすると、マップ (別の場所のライブラリ) が付いてこない。
      // 見つからない ID は黙って既定のマップになるので、黙らせずに知らせる
      const missing = collectMapIds(loaded.def, loaded.state).filter(id => !knownMaps.has(id));
      if (missing.length > 0) {
        errors.push({
          id,
          message: `使っているマップ ${missing.length} 件がこの PC のライブラリにありません `
            + '(その試合は既定のマップで行われます)。別の PC からフォルダをコピーしたなら、'
            + 'server/map-catalog も一緒にコピーするか、元の PC の「大会データ...」で書き出して読み込んでください',
        });
      }
    } catch (e) {
      // 1つの大会が壊れていても他の検出は止めない。原因はそのまま運営に見せる
      const message = e instanceof DefinitionError ? e.message : (e as Error).message;
      errors.push({ id, message });
    }
  }

  imported.sort((a, b) => a.id.localeCompare(b.id));
  return { imported, errors };
}

/** 大会として数えるフォルダ (scanTournaments と readAllDefinitions が同じ基準で数える) */
function tournamentFolderIds(): string[] {
  if (!fs.existsSync(ROOT())) return [];
  return fs.readdirSync(ROOT(), { withFileTypes: true })
    .filter(e => e.isDirectory() && isSafeId(e.name) && fs.existsSync(defPath(e.name)))
    .map(e => e.name);
}

/** readAllDefinitions の読み置き。tournament.json の更新時刻と大きさが変わったら読み直す */
const definitionCache = new Map<string, { mtimeMs: number; size: number; def: TournamentDefinition }>();

/**
 * 保存してある大会の定義を全部読む (読むだけ。loadTournament と違って state.json を書かない)。
 * 読めない大会は飛ばす (scanTournaments が運営に見せる)。参加アプリの入口が、運営を始める前の
 * 大会の参加コードも受け付けるために使う。
 *
 * 参加アプリが繋がる・切れるたびに呼ばれる (受付では人数ぶん続けて来る) ので、変わっていない
 * ファイルは読み置きを返す。取り込み・編集・手で置き換えたフォルダも、更新時刻で拾い直す
 */
export function readAllDefinitions(): TournamentDefinition[] {
  // 置き場 (ROOT) ごと変わっても取り違えないよう、ファイルの絶対パスで引く
  const files = new Map(tournamentFolderIds().map(id => [defPath(id), id]));
  for (const file of definitionCache.keys()) if (!files.has(file)) definitionCache.delete(file);
  return [...files].flatMap(([file, id]) => {
    try {
      const { mtimeMs, size } = fs.statSync(file);
      const hit = definitionCache.get(file);
      if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return [hit.def];
      const def = readDefinition(id);
      definitionCache.set(file, { mtimeMs, size, def });
      return [def];
    } catch {
      definitionCache.delete(file);
      return [];
    }
  });
}

export function toSummary(loaded: LoadedTournament, boundRoomId: string | null): TournamentSummary {
  const total = loaded.state.matches.length;
  const done  = loaded.state.matches.filter(m => m.status === 'done').length;
  return {
    id:           loaded.def.id,
    name:         loaded.def.name,
    format:       loaded.def.stage.format,
    participants: loaded.def.participants.length,
    appParticipants: loaded.def.participants.filter(p => needsParticipantCode(loaded.def.match, p)).length,
    progress:     [done, total],
    boundRoomId,
  };
}

/** 進行状態だけを初期化する (定義とプログラム登録は残す) */
export function resetTournamentState(id: string): LoadedTournament | null {
  const loaded = loadTournament(id);
  if (!loaded) return null;
  const state: TournamentState = {
    tournamentId: id,
    // 進行だけでなく「運営を開始した」も取り消す (bye も未対戦に戻る)
    startedAt:    null,
    matches:      buildMatches(loaded.def),
    // loaded.def は振り直した並びを重ねた定義なので、並びも持ち越す。
    // 落とすと次の読み込みで定義から組んだ骨組みと食い違い、進行状態が消える
    seedOrder:    loaded.state.seedOrder ?? null,
    programs:     loaded.state.programs,
    decisions:    NO_OPERATOR_DECISIONS,
    updatedAt:    Date.now(),
  };
  saveState(state);
  return { def: loaded.def, state };
}

export function deleteTournament(id: string): void {
  if (!isSafeId(id)) return;
  fs.rmSync(dirOf(id), { recursive: true, force: true });
}

export type RenameResult = 'ok' | 'invalid' | 'not-found' | 'exists';

/**
 * 大会 id を変える (= フォルダ名を変える)。
 *
 * **作り直しではなく移動にすること。** 新しい id で取り込んで古いのを消す作り方だと、
 * 同梱プログラム (programs/*.py) と進行状態が付いてこず、`program.kind === 'file'` の
 * 参加者が「プログラムが見つかりません」になる。
 *
 * state.json の中の tournamentId は次の loadTournament が id で上書きするので、
 * ここでは触らない。
 */
export function renameTournament(oldId: string, newId: string): RenameResult {
  if (!isSafeId(oldId) || !isSafeId(newId)) return 'invalid';
  if (oldId === newId) return 'ok';
  if (!fs.existsSync(defPath(oldId))) return 'not-found';
  if (fs.existsSync(dirOf(newId))) return 'exists';

  fs.renameSync(dirOf(oldId), dirOf(newId));
  return 'ok';
}

/** 未提出だった参加者 (BOT対戦予選では運営BOT も) に、プログラムライブラリのエントリを紐付ける */
export function assignProgram(
  id: string, participantId: string, catalogId: string | null,
): LoadedTournament | null {
  const loaded = loadTournament(id);
  if (!loaded) return null;

  const isBot = participantId === BOT_PARTICIPANT_ID
    && loaded.def.stage.format === 'bot-then-bracket';
  if (!isBot && !loaded.def.participants.some(p => p.id === participantId)) return null;

  const programs = { ...loaded.state.programs };
  if (catalogId === null) {
    delete programs[participantId];
  } else {
    const entry = getCatalogEntry(catalogId);
    if (!entry) return null;
    programs[participantId] = { catalogId, sha256: '' };
  }

  const state = { ...loaded.state, programs, updatedAt: Date.now() };
  saveState(state);
  return { def: loaded.def, state };
}
