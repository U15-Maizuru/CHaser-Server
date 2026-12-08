import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUSIC_DIR, MUSIC_EXTENSIONS } from './http/paths.js';
import { seedOnce } from './catalog/seedOnce.js';

// 既定で同梱する BGM。実行時ロケーションと同じ階層に assets/default-music を置く運用は
// assets/map-library (mapCatalog.ts) と同じ。
const DEFAULT_MUSIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'default-music');
const SEEDED_MARKER     = '.default-music-seeded.json';

/**
 * 同梱の BGM を BGM ライブラリ (server/music) へ複製する (一度だけ。削除した曲は復活させない — seedOnce)。
 * **すでに同名のファイルがあれば上書きしない** (利用者が同じ名前で入れた曲を壊さない)。
 *
 * 場面ごとの既定の割り当ては `DEFAULT_DISPLAY_PREFS` (ws-types) が持つ。保存済みの設定が
 * あればそちらが優先されるので、すでに運用している環境の選曲は変わらない。
 */
export function seedDefaultMusicLibrary(
  musicDir: string = MUSIC_DIR, defaultDir: string = DEFAULT_MUSIC_DIR,
): string[] {
  fs.mkdirSync(musicDir, { recursive: true });
  const copied: string[] = [];
  seedOnce(
    path.join(musicDir, SEEDED_MARKER), defaultDir,
    (filename, src) => {
      const dest = path.join(musicDir, filename);
      if (fs.existsSync(dest)) return;
      fs.copyFileSync(src, dest);
      copied.push(filename);
    },
    filename => MUSIC_EXTENSIONS.includes(path.extname(filename).toLowerCase()),
  );
  return copied;
}
