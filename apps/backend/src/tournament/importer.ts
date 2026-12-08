// 大会データの取り込み (tournament.json 単体 / 大会データの .zip)。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TournamentState, TournamentSummary } from '@u15/ws-types';
import { fillParticipantCodes } from './participantCodes.js';
import { DefinitionError, parseTournamentDefinition } from './definition.js';
import { extractZip } from './zip.js';
import { isReplayRecord } from '@u15/ws-types';
import { replayDir, REPLAY_FILE_PATTERN } from '../log/ReplayLog.js';
import { addMapCatalogEntryOnce } from '../mapCatalog.js';
import { rewriteDefinitionMapIds, rewriteStateMapIds } from './mapRefs.js';
import {
  BUNDLE_EXTENSIONS, BUNDLE_REPLAY_DIR, BUNDLE_VERSION, BUNDLE_ZIP_LIMITS, type BundledMap,
  type BundleManifest,
} from './bundleFormat.js';
import { defPath, dirOf, isSafeId, type LoadedTournament, loadTournament, parseState, toSummary } from './TournamentStore.js';

export interface ImportResult {
  id:      string;
  summary: TournamentSummary;
}

/** .json を直接取り込む (プログラムは別途ライブラリから紐付ける運用) */
export function importFromJson(raw: unknown, suggestedId?: string): ImportResult {
  const fallback = suggestedId && isSafeId(suggestedId) ? suggestedId : `cup-${Date.now()}`;
  const parsed = parseTournamentDefinition(raw, { fallbackId: fallback });
  // 参加アプリで繋ぐ参加者に参加コードを付ける (取り込みのときだけ。participantCodes.ts)
  const def = fillParticipantCodes(raw, parsed) ?? parsed;
  if (!isSafeId(def.id)) {
    throw new DefinitionError(`id "${def.id}" にはフォルダ名に使えない文字が含まれています`);
  }

  fs.mkdirSync(dirOf(def.id), { recursive: true });
  fs.writeFileSync(defPath(def.id), JSON.stringify(raw, null, 2));

  const loaded = loadTournament(def.id);
  if (!loaded) throw new DefinitionError('取り込んだ大会を読み込めませんでした');
  return { id: def.id, summary: toSummary(loaded, null) };
}

/**
 * .zip (tournament.json + programs/*.py) を取り込む。
 *
 * アーカイブのルート直下でも、フォルダを1階層かぶせた形でも受け付ける
 * (Windows のエクスプローラーで「送る > 圧縮」するとフォルダごと入るため)。
 */
export function importFromZip(
  buf: Buffer,
  suggestedId?: string,
  guard?: (id: string) => void,
): ImportResult {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-tz-'));
  // 上書きする大会の元の中身。取り込みに失敗したら元に戻すためと、
  // 上書きされた進行状態を後から取り出せるようにするために、置き換える前に退避しておく
  let backup: string | null = null;
  try {
    extractZip(buf, staging, { allowedExtensions: BUNDLE_EXTENSIONS, limits: BUNDLE_ZIP_LIMITS });

    const root = findDefinitionRoot(staging);
    if (!root) {
      throw new DefinitionError('ZIP の中に tournament.json が見つかりません');
    }

    const manifest = readBundleManifest(root);
    const raw = JSON.parse(fs.readFileSync(path.join(root, 'tournament.json'), 'utf-8')) as unknown;
    const fallback = suggestedId && isSafeId(suggestedId)
      ? suggestedId
      : path.basename(root) !== path.basename(staging) && isSafeId(path.basename(root))
        ? path.basename(root)
        : `cup-${Date.now()}`;

    let def = parseTournamentDefinition(raw, { fallbackId: fallback });
    if (!isSafeId(def.id)) {
      throw new DefinitionError(`id "${def.id}" にはフォルダ名に使えない文字が含まれています`);
    }
    guard?.(def.id);

    // 参加アプリで繋ぐ参加者に参加コードを付ける (書き出しにはコードが入っているので、
    // 付くのは手で作った zip などコードの無い参加者だけ)
    const filled = fillParticipantCodes(raw, def);
    if (filled) {
      def = filled;
      fs.writeFileSync(path.join(root, 'tournament.json'), JSON.stringify(raw, null, 2));
    }

    // 同梱のマップをこの PC のライブラリへ登録し、定義と進行状態の中の ID を付け替える。
    // 置き換え前に済ませる (登録できなかった・読めなかったときに、元の大会を壊さない)
    const remap   = registerBundledMaps(root);
    const rewrite = (id: string): string => remap.get(id) ?? id;
    const bundledState = manifest ? readBundledState(root) : null;
    if (remap.size > 0) {
      fs.writeFileSync(
        path.join(root, 'tournament.json'),
        JSON.stringify(rewriteDefinitionMapIds(def, rewrite), null, 2),
      );
    }
    if (bundledState) {
      fs.writeFileSync(path.join(root, 'state.json'), JSON.stringify(rewriteStateMapIds(bundledState, rewrite)));
    }
    // リプレイは大会フォルダではなくリプレイの置き場へ入れる。置くのは検証を通ってから
    const bundledReplays = readBundledReplays(root);
    fs.rmSync(path.join(root, BUNDLE_REPLAY_DIR), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'maps'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'bundle.json'), { force: true });

    // 検証を通ってから初めて本番の場所へ置く (壊れたデータを残さない)
    const dest = dirOf(def.id);
    if (fs.existsSync(dest)) {
      backup = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-tb-'));
      copyDirSync(dest, backup);
    }
    fs.rmSync(dest, { recursive: true, force: true });
    copyDirSync(root, dest);

    let loaded: LoadedTournament | null;
    try {
      loaded = loadTournament(def.id);
      if (!loaded) throw new DefinitionError('取り込んだ大会を読み込めませんでした');

      // **進行状態つきのバックアップの取り込みは、黙って作り直されたら失敗として扱う。** loadTournament は
      // 定義と噛み合わない進行状態を捨てて作り直す (読み込みを必ず成功させるため) ので、
      // 放っておくと「取り込めた」と見えて、確定済みの結果だけが消えている
      if (bundledState) {
        const want = bundledState.matches.filter(m => m.status === 'done').length;
        const got  = loaded.state.matches.filter(m => m.status === 'done').length;
        if (got !== want) {
          throw new DefinitionError(
            `進行状態を復元できませんでした (確定済み ${want} 試合のうち ${got} 試合だけが残りました)`,
          );
        }
      }
    } catch (e) {
      // 取り込み前の状態へ戻す
      fs.rmSync(dest, { recursive: true, force: true });
      if (backup) copyDirSync(backup, dest);
      throw e;
    }

    // 上書きした大会に進行状態があったなら、取り出せるよう残す
    // (同じ大会を持ち回ると、古い方で新しい進行を潰す事故が起きうる)
    const replaced = backup ? path.join(backup, 'state.json') : null;
    if (replaced && fs.existsSync(replaced)) {
      fs.copyFileSync(replaced, path.join(dest, `state.json.before-import-${Date.now()}`));
    }
    installReplays(bundledReplays);
    return { id: def.id, summary: toSummary(loaded, null) };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
    if (backup) fs.rmSync(backup, { recursive: true, force: true });
  }
}

/** zip に同梱されていたリプレイ (置き場へ入れる前の、名前と中身) */
interface BundledReplay { name: string; data: Buffer }

/**
 * 同梱のリプレイを読む。名前の形が違うもの・リプレイとして読めないものは黙って捨てる
 * (取り込み全体は止めない — 試合の結果と違い、無くても大会は続けられる)。
 */
function readBundledReplays(root: string): BundledReplay[] {
  const dir = path.join(root, BUNDLE_REPLAY_DIR);
  if (!fs.existsSync(dir)) return [];
  const out: BundledReplay[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!REPLAY_FILE_PATTERN.test(name)) continue;
    const data = fs.readFileSync(path.join(dir, name));
    try {
      if (!isReplayRecord(JSON.parse(data.toString('utf-8')))) continue;
    } catch { continue; }
    out.push({ name, data });
  }
  return out;
}

/** リプレイを置き場へ入れる。同じ名前が既にあれば同じゲームなので触らない */
function installReplays(replays: BundledReplay[]): void {
  if (replays.length === 0) return;
  const dir = replayDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const r of replays) {
    const dest = path.join(dir, r.name);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, r.data);
  }
}

/** bundle.json を読む。無ければバックアップではない (null)。読めない新しい版は断る */
function readBundleManifest(root: string): BundleManifest | null {
  const file = path.join(root, 'bundle.json');
  if (!fs.existsSync(file)) return null;

  let m: Partial<BundleManifest>;
  try {
    m = JSON.parse(fs.readFileSync(file, 'utf-8')) as Partial<BundleManifest>;
  } catch {
    throw new DefinitionError('bundle.json を読めません');
  }
  if (typeof m.version !== 'number') throw new DefinitionError('bundle.json に version がありません');
  if (m.version > BUNDLE_VERSION) {
    throw new DefinitionError(
      `このファイルは新しい版のアプリで書き出されています (形式 v${m.version})。アプリを更新してください`,
    );
  }
  return m as BundleManifest;
}

/** バックアップの state.json を読む。壊れていたら取り込みを断る (黙って捨てると進行が消える) */
function readBundledState(root: string): TournamentState | null {
  const file = path.join(root, 'state.json');
  if (!fs.existsSync(file)) return null;
  const state = parseState(file, '');
  if (!state) throw new DefinitionError('state.json (進行状態) を読めません');
  return state;
}

/**
 * maps/ の実体をマップライブラリへ登録し、書き出し元の ID → この PC での ID の対応を返す。
 * 同じ中身のマップが既にあれば、それを使う (取り込みのたびに増やさない)。
 */
function registerBundledMaps(root: string): Map<string, string> {
  const remap = new Map<string, string>();
  const indexPath = path.join(root, 'maps', 'index.json');
  if (!fs.existsSync(indexPath)) return remap;

  let index: BundledMap[];
  try {
    index = JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as BundledMap[];
  } catch {
    throw new DefinitionError('maps/index.json を読めません');
  }
  if (!Array.isArray(index)) throw new DefinitionError('maps/index.json の形式が不正です');

  for (const m of index) {
    // index.json は外から来るので、展開先の外を指すファイル名は受け付けない
    if (typeof m?.id !== 'string' || typeof m.file !== 'string' || !/^maps\/[A-Za-z0-9._-]+\.map$/.test(m.file)) continue;
    const src = path.join(root, m.file);
    if (!fs.existsSync(src)) continue;
    const entry = addMapCatalogEntryOnce(typeof m.displayName === 'string' ? m.displayName : m.id, src);
    if (entry) remap.set(m.id, entry.id);
  }
  return remap;
}

/**
 * ディレクトリを再帰的にコピーする。
 *
 * fs.cpSync は使わない — Node 22.23 (Windows) でこの経路 (一時ディレクトリ →
 * OneDrive 配下のワークスペース) を渡すとセグメンテーションフォルトでプロセスごと落ちる。
 * readdir/mkdir/copyFile だけで組めば安定して動く。
 */
function copyDirSync(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to   = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirSync(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

/** tournament.json のあるディレクトリを、直下と1階層下から探す */
function findDefinitionRoot(staging: string): string | null {
  if (fs.existsSync(path.join(staging, 'tournament.json'))) return staging;
  for (const e of fs.readdirSync(staging, { withFileTypes: true })) {
    if (e.isDirectory() && fs.existsSync(path.join(staging, e.name, 'tournament.json'))) {
      return path.join(staging, e.name);
    }
  }
  return null;
}
