import fs from 'node:fs';
import path from 'node:path';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import { sanitizeFilename } from '../network/httpUtil.js';

// 音源フォルダ (BGM / SE の差し替え) に共通の一覧・配信・削除。

/** フォルダにある、拡張子が対象の音源ファイル名。フォルダが無ければ空 */
export function listAudioFiles(dir: string, extensions: readonly string[]): string[] {
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(f => extensions.includes(path.extname(f).toLowerCase()))
    : [];
}

/**
 * GET (再生用ストリーム) と DELETE (削除) を処理する。`rawName` は URL のまま (エンコード済み)。
 * 処理したら true。それ以外のメソッドは false を返し、router に後続のルートを試させる
 */
export function handleAudioFile(
  req: IncomingMessage, res: ServerResponse, dir: string, rawName: string,
): boolean {
  const filename = sanitizeFilename(decodeURIComponent(rawName));
  const filepath = path.join(dir, filename);

  if (req.method === 'DELETE') {
    if (filename && fs.existsSync(filepath)) fs.unlinkSync(filepath);
    res.writeHead(204);
    res.end();
    return true;
  }

  if (req.method === 'GET') {
    if (!filename || !fs.existsSync(filepath)) {
      res.writeHead(404);
      res.end('Not found');
      return true;
    }
    const ext = path.extname(filepath).toLowerCase();
    res.writeHead(200, { 'Content-Type': ext === '.wav' ? 'audio/wav' : 'audio/mpeg' });
    fs.createReadStream(filepath).pipe(res);
    return true;
  }

  return false;
}
