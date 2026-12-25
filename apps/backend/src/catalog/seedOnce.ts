import fs from 'node:fs';
import path from 'node:path';
import { writeFileDurable } from './durableJson.js';

/**
 * 同梱のファイル (sourceDir) を、**一度だけ**利用者のライブラリへ入れる。
 *
 * 入れたかどうかは、ファイル名を記録した marker (markerPath) で判定する。ライブラリの中身を
 * 見ないのは、運営が既定のファイルを削除したあと、次回起動で復活させないため —
 * 中身だけを見ると「無い = 未導入」と誤判定して入れ直してしまう。
 *
 * 入れ方 (コピーするか、カタログへ登録するか) は install が決める。accept で対象を絞れる。
 * marker は、新しく記録したものがあるか、まだ無いときに書く。
 *
 * marker が壊れていたら、今ある同梱ファイルはすべて導入済みとみなす。marker は一度導入を
 * 終えてから書くものなので、入れ直すと同じものが二重に増え、削除したものも復活するため。
 */
export function seedOnce(
  markerPath: string,
  sourceDir:  string,
  install:    (filename: string, sourcePath: string) => void,
  accept:     (filename: string) => boolean = () => true,
): void {
  if (!fs.existsSync(sourceDir)) return;

  const bundled = fs.readdirSync(sourceDir).filter(accept);
  const known   = readMarker(markerPath);
  const seeded  = new Set<string>(known === 'broken' ? bundled : known);
  let changed = known === 'broken';
  for (const filename of bundled) {
    if (seeded.has(filename)) continue;
    install(filename, path.join(sourceDir, filename));
    seeded.add(filename);
    changed = true;
  }
  if (changed || !fs.existsSync(markerPath)) {
    writeFileDurable(markerPath, JSON.stringify([...seeded]));
  }
}

function readMarker(markerPath: string): string[] | 'broken' {
  if (!fs.existsSync(markerPath)) return [];
  try {
    const v: unknown = JSON.parse(fs.readFileSync(markerPath, 'utf-8'));
    return Array.isArray(v) ? v as string[] : 'broken';
  } catch {
    return 'broken';
  }
}
