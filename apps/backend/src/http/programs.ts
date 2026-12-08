import fs from 'node:fs';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import { handleUpload, json, withJsonBody } from '../network/httpUtil.js';
import {
  addCatalogEntry,
  catalogDir,
  deleteCatalogEntry,
  ensureCatalogDir,
  listCatalogEntries,
  setDemoEnabled,
} from '../programCatalog.js';
import { BLCH_EXTENSION, isBlchPath, readBlchFile } from '../blch.js';

const PROGRAM_EXTENSIONS = ['.py', '.exe'];
/** プログラムライブラリには Blockly CHaser のファイルも置ける (program.js を動かす) */
const CATALOG_EXTENSIONS = [...PROGRAM_EXTENSIONS, BLCH_EXTENSION];
const MAX_PROGRAM_BYTES  = 512 * 1024;

/** 処理したら true。false なら router が後続のルートを試す */
export function handleProgramRequest(
  req: IncomingMessage, res: ServerResponse, url: URL,
): boolean {
  // POST /api/programs → プログラムライブラリへの新規アップロード (room/slot に非依存)
  if (req.method === 'POST' && url.pathname === '/api/programs') {
    ensureCatalogDir();
    handleUpload(req, res, catalogDir(), CATALOG_EXTENSIONS, MAX_PROGRAM_BYTES, (outPath, originalFilename) => {
      // 動かせない .blch (古い版で保存したもの・対応していない版) は、登録する前に断る
      if (isBlchPath(outPath)) {
        const r = readBlchFile(outPath);
        if (!r.ok) {
          fs.unlinkSync(outPath);
          return { error: r.reason };
        }
      }
      const entry = addCatalogEntry(originalFilename, outPath);
      return { serverPath: entry.programPath, entry };
    });
    return true;
  }

  // GET /api/programs → プログラムライブラリの一覧
  if (req.method === 'GET' && url.pathname === '/api/programs') {
    json(res, 200, { entries: listCatalogEntries() });
    return true;
  }

  const idMatch = url.pathname.match(/^\/api\/programs\/([^/]+)$/);
  if (!idMatch) return false;
  const id = idMatch[1]!;

  // PATCH /api/programs/:id → デモ対象フラグの更新 body: { demoEnabled: boolean }
  if (req.method === 'PATCH') {
    withJsonBody(req, res, (body) => {
      const entry = setDemoEnabled(id, Boolean((body as { demoEnabled?: boolean }).demoEnabled));
      if (!entry) { json(res, 404, { error: 'プログラムが見つかりません' }); return; }
      json(res, 200, { entry });
    });
    return true;
  }

  // DELETE /api/programs/:id → プログラムライブラリからの削除
  if (req.method === 'DELETE') {
    deleteCatalogEntry(id);
    res.writeHead(204);
    res.end();
    return true;
  }

  return false;
}
