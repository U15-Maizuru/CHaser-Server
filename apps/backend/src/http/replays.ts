import fs from 'node:fs';
import path from 'node:path';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import { summarizeReplay, type ReplayListItem } from '@u15/ws-types';
import { badRequest, json } from '../network/httpUtil.js';
import { deleteReplayFiles, readReplayFile, replayDir, REPLAY_FILE_PATTERN } from '../log/ReplayLog.js';

// リプレイの一覧・取得・削除。作るのは対戦の終了時だけ (log/ReplayLog.ts)。

/** 一覧に出す件数の上限 */
const MAX_LISTED = 200;

/** 処理したら true。false なら router が後続のルートを試す */
export function handleReplayRequest(
  req: IncomingMessage, res: ServerResponse, url: URL,
): boolean {
  if (req.method !== 'GET' && req.method !== 'DELETE') return false;

  // /api/replays → GET: 新しい順の要約 / DELETE: すべて削除
  if (url.pathname === '/api/replays') {
    if (req.method === 'GET') json(res, 200, { replays: listReplays() });
    else                      json(res, 200, { deleted: deleteReplayFiles() });
    return true;
  }

  // /api/replays/:file → GET: リプレイ本体 / DELETE: 1件削除
  const file = fileOf(url);
  if (file === undefined) return false;
  // パスの組み立てに使うので、決まった形の名前だけを通す (../ などを入れさせない)
  if (file === null) { badRequest(res, '不正なファイル名です'); return true; }

  if (req.method === 'GET') {
    const record = readReplayFile(file);
    if (!record) json(res, 404, { error: 'リプレイが見つかりません' });
    else         json(res, 200, record);
  } else {
    const deleted = deleteReplayFiles(file);
    if (deleted === 0) json(res, 404, { error: 'リプレイが見つかりません' });
    else               json(res, 200, { deleted });
  }
  return true;
}

/** `/api/replays/:file` のファイル名。このルートでなければ undefined、名前の形が違えば null */
function fileOf(url: URL): string | null | undefined {
  const m = url.pathname.match(/^\/api\/replays\/(.+)$/);
  if (!m) return undefined;
  const file = decodeURIComponent(m[1]!);
  return REPLAY_FILE_PATTERN.test(file) ? file : null;
}

/**
 * 一覧の要約のキャッシュ (ファイル名 → 更新時刻と要約)。
 *
 * 要約を作るには中身 (1ゲーム約 130KB の JSON) を読むしかないので、一覧を開くたびに
 * 全件を読み直すと、溜まるほど重くなる。リプレイは書いたあと変わらないので、
 * 更新時刻が同じなら前回の要約を使う。消えたファイルのぶんは次の一覧で落とす。
 */
const summaryCache = new Map<string, { mtimeMs: number; item: ReplayListItem | null }>();

function listReplays(): ReplayListItem[] {
  const dir = replayDir();
  if (!fs.existsSync(dir)) return [];
  // ファイル名が日時で始まるので、名前の降順 = 新しい順
  const files = fs.readdirSync(dir)
    .filter(f => REPLAY_FILE_PATTERN.test(f))
    .sort().reverse()
    .slice(0, MAX_LISTED);

  const items: ReplayListItem[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    let mtimeMs: number;
    try { mtimeMs = fs.statSync(path.join(dir, file)).mtimeMs; } catch { continue; }
    seen.add(file);
    let cached = summaryCache.get(file);
    if (!cached || cached.mtimeMs !== mtimeMs) {
      const record = readReplayFile(file);
      // 壊れたファイルも「読めない」と覚えておき、毎回読み直さない
      cached = { mtimeMs, item: record ? summarizeReplay(file, record) : null };
      summaryCache.set(file, cached);
    }
    if (cached.item) items.push(cached.item);
  }
  for (const file of summaryCache.keys()) if (!seen.has(file)) summaryCache.delete(file);
  return items;
}
