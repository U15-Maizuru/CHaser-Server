import fs from 'node:fs';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import { handleUpload, json } from '../network/httpUtil.js';
import { handleAudioFile, listAudioFiles } from './audioFiles.js';
import { MUSIC_DIR, MUSIC_EXTENSIONS } from './paths.js';

const MAX_MUSIC_BYTES = 100 * 1024 * 1024;

/** 処理したら true。false なら router が後続のルートを試す */
export function handleMusicRequest(
  req: IncomingMessage, res: ServerResponse, url: URL,
): boolean {
  // POST /api/upload/music (BGM はグローバル共有)
  if (req.method === 'POST' && url.pathname === '/api/upload/music') {
    fs.mkdirSync(MUSIC_DIR, { recursive: true });
    handleUpload(req, res, MUSIC_DIR, MUSIC_EXTENSIONS, MAX_MUSIC_BYTES);
    return true;
  }

  // GET /api/music → 利用可能な BGM ファイル一覧
  if (req.method === 'GET' && url.pathname === '/api/music') {
    json(res, 200, { files: listAudioFiles(MUSIC_DIR, MUSIC_EXTENSIONS) });
    return true;
  }

  // GET /api/music/:filename → 再生用ストリーム / DELETE → ライブラリから削除
  const musicMatch = url.pathname.match(/^\/api\/music\/(.+)$/);
  if (musicMatch) return handleAudioFile(req, res, MUSIC_DIR, musicMatch[1]!);

  return false;
}
