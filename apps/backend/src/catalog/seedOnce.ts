import fs from 'node:fs';
import path from 'node:path';

/**
 * 同梱のファイル (sourceDir) を、**一度だけ**利用者のライブラリへ入れる。
 *
 * 入れたかどうかは、ファイル名を記録した marker (markerPath) で判定する。ライブラリの中身を
 * 見ないのは、運営が既定のファイルを削除したあと、次回起動で復活させないため —
 * 中身だけを見ると「無い = 未導入」と誤判定して入れ直してしまう。
 *
 * 入れ方 (コピーするか、カタログへ登録するか) は install が決める。accept で対象を絞れる。
 * marker は、新しく記録したものがあるか、まだ無いときに書く。
 */
export function seedOnce(
  markerPath: string,
  sourceDir:  string,
  install:    (filename: string, sourcePath: string) => void,
  accept:     (filename: string) => boolean = () => true,
): void {
  if (!fs.existsSync(sourceDir)) return;

  const seeded = new Set<string>(
    fs.existsSync(markerPath) ? JSON.parse(fs.readFileSync(markerPath, 'utf-8')) as string[] : [],
  );
  let changed = false;
  for (const filename of fs.readdirSync(sourceDir)) {
    if (!accept(filename) || seeded.has(filename)) continue;
    install(filename, path.join(sourceDir, filename));
    seeded.add(filename);
    changed = true;
  }
  if (changed || !fs.existsSync(markerPath)) {
    fs.writeFileSync(markerPath, JSON.stringify([...seeded]));
  }
}
