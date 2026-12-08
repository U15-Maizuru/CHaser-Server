import fs from 'node:fs';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import type { ParticipantDef, ParticipantProgram, TournamentDefinition } from '@u15/ws-types';
import { BOT_PARTICIPANT_ID } from '@u15/ws-types';
import { getCatalogEntry } from '../programCatalog.js';
import { getMapCatalogEntry } from '../mapCatalog.js';
import { replayDir, REPLAY_FILE_PATTERN } from '../log/ReplayLog.js';
import { DEFAULT_ZIP_LIMITS, writeZip, type ZipWriteEntry } from './zip.js';
import { tournamentRootDir, type LoadedTournament } from './TournamentStore.js';
import { botDisplayName } from './matchGraph.js';
import { collectMapIds } from './mapRefs.js';
import {
  BUNDLE_REPLAY_DIR, BUNDLE_VERSION, BUNDLE_ZIP_LIMITS, type BundledMap, type BundleManifest,
} from './bundleFormat.js';

// 大会データそのものの書き出し。「そのまま /api/tournament/upload に食わせれば
// 別の PC で即運営できる .zip」を作るのが目的で、結果の書き出し (exporter.ts) とは別物。
//
//   <大会名>.zip
//   ├ tournament.json   … 定義。program は programs/ を指すよう書き換える
//   ├ programs/*.py     … 参加者のプログラムの実体
//   ├ maps/*.map        … 大会が使うマップの実体
//   ├ maps/index.json   … 元の PC でのマップ ID と、ファイル・表示名の対応
//   ├ state.json        … (バックアップのときだけ) 進行状態
//   └ bundle.json       … (バックアップのときだけ) 形式のバージョン
//
// 既定では state.json を入れない。移動先ではまっさらな大会として始まる
// (配布用。プログラムの割り当てはこの PC のライブラリ ID を握っているので持って行けない)。
//
// **バックアップ (`progress: true`)** は、中断した大会を別の PC で続きから運営するためのもの。
// 確定した結果・運営の裁定・選手番号の振り直しを持って行く。持って行かないもの:
//   - プログラムの割り当て (programs): 同梱の programs/*.py から移動先で作り直す
//   - 対戦中だった試合の盤面: その試合は最初からやり直す (bind が ready に戻す既存の挙動)
// マップの ID は PC ごとに違うので、実体を同梱して取り込み時に付け替える (mapRefs.ts)。

/** 取り込み側 (extractZip) が受け付ける拡張子。ここを外れる実体は同梱しても捨てられる */
const BUNDLABLE_EXT = '.py';

export interface BundleOptions {
  /** true なら進行状態も入れる (中断した大会を別の PC で続けるとき) */
  progress?: boolean;
  /**
   * true なら各試合のリプレイも入れる (progress のときだけ意味を持つ)。
   * 軽くしたい普通のバックアップでは入れず、見返したいときだけ選ぶ
   */
  replays?: boolean;
}

export interface BundleResult {
  zip: Buffer;
  /** 同梱できなかったプログラムの理由 (参加者ごとに日本語一文) */
  skipped: string[];
}

/** プログラムの実体の在処と、tournament.json に残す表示名 */
interface ProgramSource {
  srcPath:      string;
  displayName?: string;
}

/**
 * 参加者のプログラムの実体を探す。
 *
 * 定義に program.file が書いてある大会 (フォルダ/zip 由来) と、作成 UI で
 * ライブラリから割り当てただけの大会 (state.programs 由来) の両方を拾う。
 * 後者を拾わないと、画面で作った大会が「参加者だけの空の .zip」になってしまう。
 */
function findProgram(
  loaded: LoadedTournament, id: string, program: ParticipantProgram,
): ProgramSource | null {
  if (program?.kind === 'file') {
    const src: ProgramSource = {
      srcPath: path.join(tournamentRootDir(), loaded.def.id, program.file),
    };
    if (program.displayName !== undefined) src.displayName = program.displayName;
    return src;
  }

  const assigned = loaded.state.programs[id];
  if (!assigned) return null;

  const entry = getCatalogEntry(assigned.catalogId);
  if (!entry) return null;
  return { srcPath: entry.programPath, displayName: entry.displayName };
}

/** 参加者 id を ZIP のファイル名に使える形へ落とす (id は slugify 由来で任意の文字が入りうる) */
function safeBaseName(participantId: string, index: number, taken: Set<string>): string {
  const cleaned = participantId.replace(/[^A-Za-z0-9._-]/g, '');
  let base = cleaned === '' ? `p${index + 1}` : cleaned;
  let n    = 2;
  while (taken.has(base)) base = `${cleaned === '' ? `p${index + 1}` : cleaned}-${n++}`;
  taken.add(base);
  return base;
}

/** 大会データを .zip に固める。取り込み直せない実体は同梱せず、理由を skipped に積む */
export function buildTournamentBundle(
  loaded: LoadedTournament, opts: BundleOptions = {},
): BundleResult {
  const skipped: string[]        = [];
  const files:   ZipWriteEntry[] = [];
  const taken    = new Set<string>();

  /**
   * プログラム1つぶんを同梱し、tournament.json に残す指定を返す。
   * 運営BOT (bot-then-bracket) も参加者と全く同じ扱いなので、この1関数を共用する。
   */
  const bundleProgram = (
    id: string, name: string, program: ParticipantProgram, index: number,
  ): ParticipantProgram => {
    // 組み込み CPU は実体を持たないのでそのまま運べる
    if (program?.kind === 'builtin') return program;

    const found = findProgram(loaded, id, program);
    if (!found) return null;

    const ext = path.extname(found.srcPath).toLowerCase();
    if (ext !== BUNDLABLE_EXT) {
      // .exe を ZIP から展開しないのは取り込み側の防御線 (zip.ts の allowedExtensions)。
      // 同梱しても捨てられるだけなので、ここで断って運営に知らせる
      skipped.push(`${name}: ${ext} のプログラムは同梱できません (移動先で割り当て直してください)`);
      return null;
    }

    let data: Buffer;
    try {
      data = fs.readFileSync(found.srcPath);
    } catch {
      skipped.push(`${name}: プログラムの実体が見つかりませんでした`);
      return null;
    }

    // 自分の importer が弾く .zip を作らない
    if (data.length > DEFAULT_ZIP_LIMITS.maxEntryBytes) {
      skipped.push(
        `${name}: プログラムが大きすぎます (上限 ${DEFAULT_ZIP_LIMITS.maxEntryBytes / 1024}KB)`,
      );
      return null;
    }

    const file = `programs/${safeBaseName(id, index, taken)}${BUNDLABLE_EXT}`;
    files.push({ name: file, data });
    return found.displayName === undefined
      ? { kind: 'file', file }
      : { kind: 'file', file, displayName: found.displayName };
  };

  const bundled: ParticipantDef[] = loaded.def.participants.map((p, i) => ({
    ...p,
    program: bundleProgram(p.id, p.name, p.program, i),
  }));

  // マップ ID はこの PC のライブラリでしか通じないので、ID はそのまま残し、実体を maps/ に同梱する。
  // 取り込み側が登録して新しい ID へ付け替える (mapRefs.ts)。
  const def: TournamentDefinition = { ...loaded.def, participants: bundled };

  if (def.stage.format === 'bot-then-bracket') {
    const bot = def.stage.bot;
    def.stage = {
      ...def.stage,
      bot: {
        ...bot,
        program: bundleProgram(
          BOT_PARTICIPANT_ID, botDisplayName(bot), bot.program, loaded.def.participants.length,
        ),
      },
    };
  }

  // バックアップのときは、進行状態が指すマップ (裁定で差し替えたもの・固定したランダムマップ) も要る。
  // 対戦中だった試合は取り込み後の bind で ready に戻るが、読んだだけの人にも
  // 「対戦中」と見えないよう、ここで戻しておく
  const state = opts.progress
    ? {
        ...loaded.state,
        programs: {},
        matches: loaded.state.matches.map(m =>
          (m.status === 'armed' || m.status === 'in_progress') ? { ...m, status: 'ready' as const } : m),
      }
    : null;

  const bundledMaps: BundledMap[] = [];
  const mapFiles:    ZipWriteEntry[] = [];
  for (const id of collectMapIds(loaded.def, state)) {
    const entry = getMapCatalogEntry(id);
    let data: Buffer | null = null;
    if (entry) {
      try { data = fs.readFileSync(entry.mapPath); } catch { data = null; }
    }
    if (!entry || !data) {
      skipped.push(`マップ (${id.slice(0, 8)}…) がライブラリに見つかりませんでした (移動先では既定のマップになります)`);
      continue;
    }
    if (data.length > DEFAULT_ZIP_LIMITS.maxEntryBytes) {
      skipped.push(`マップ「${entry.displayName}」が大きすぎて同梱できませんでした`);
      continue;
    }
    const file = `maps/m${bundledMaps.length + 1}.map`;
    bundledMaps.push({ id, file, displayName: entry.displayName });
    mapFiles.push({ name: file, data });
  }

  const out: ZipWriteEntry[] = [
    { name: 'tournament.json', data: Buffer.from(JSON.stringify(def, null, 2), 'utf-8') },
    ...files,
    ...mapFiles,
  ];
  if (bundledMaps.length > 0) {
    out.push({ name: 'maps/index.json', data: Buffer.from(JSON.stringify(bundledMaps, null, 2), 'utf-8') });
  }

  if (state) {
    // 全試合のゲーム内訳を持つので、人が読む前提の整形はしない
    const body = Buffer.from(JSON.stringify(state), 'utf-8');
    if (body.length > BUNDLE_ZIP_LIMITS.maxEntryBytes) {
      throw new Error('進行状態が大きすぎて書き出せません');
    }
    const manifest: BundleManifest = {
      version: BUNDLE_VERSION, kind: 'backup', exportedAt: new Date().toISOString(),
    };
    out.push(
      { name: 'state.json',  data: body },
      { name: 'bundle.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8') },
    );
  }

  if (state && opts.replays) out.push(...bundleReplays(state, skipped));

  return { zip: writeZip(out), skipped };
}

/**
 * 確定した試合のゲームが指しているリプレイを zip の replays/ へ入れる。
 * 見つからない・大きすぎるものは入れず、理由を skipped に積む (バックアップ自体は成功させる)。
 */
function bundleReplays(state: { matches: LoadedTournament['state']['matches'] }, skipped: string[]): ZipWriteEntry[] {
  const names = new Set<string>();
  for (const m of state.matches) {
    for (const rr of m.result?.roundResults ?? []) {
      if (rr.replayFile && REPLAY_FILE_PATTERN.test(rr.replayFile)) names.add(rr.replayFile);
    }
  }

  const entries: ZipWriteEntry[] = [];
  let missing = 0;
  for (const name of names) {
    let data: Buffer;
    try {
      data = fs.readFileSync(path.join(replayDir(), name));
    } catch {
      missing++;
      continue;
    }
    if (data.length > BUNDLE_ZIP_LIMITS.maxEntryBytes) {
      skipped.push(`リプレイ ${name} が大きすぎて同梱できませんでした`);
      continue;
    }
    entries.push({ name: `${BUNDLE_REPLAY_DIR}/${name}`, data });
  }
  if (missing > 0) skipped.push(`リプレイ ${missing} 件が見つからず (削除済みなど)、同梱できませんでした`);
  return entries;
}
