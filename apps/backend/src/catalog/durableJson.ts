import fs from 'node:fs';
import path from 'node:path';

// アプリが書き戻す JSON の読み書き。突然の電源断や強制終了で中身を失わないためのもの。

/**
 * ファイルを書き切ってから置き換える。書き込みの最中に落ちても、元の中身か新しい中身の
 * どちらかが残る (同じフォルダ内の rename は途中状態が見えない)。
 */
export function writeFileDurable(file: string, body: string): void {
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, body, 'utf-8');
      // 中身がディスクに届く前に rename だけが残ると、電源断で空のファイルになる
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch {
    // OneDrive 配下などで rename が一時的に拒否されても、保存そのものは失敗させない
    try { fs.rmSync(tmp, { force: true }); } catch { /* 残っても次の保存で上書きされる */ }
    fs.writeFileSync(file, body, 'utf-8');
  }
}

function backupPath(file: string): string {
  return `${file}.bak`;
}

/** JSON を保存し、同じ中身の控え (.bak) も残す。控えは本体を書き終えてから書く */
export function writeJsonWithBackup(file: string, data: unknown): void {
  const body = JSON.stringify(data, null, 2);
  writeFileDurable(file, body);
  try { writeFileDurable(backupPath(file), body); } catch { /* 控えは努力目標 */ }
}

/**
 * writeJsonWithBackup で保存した JSON を読む。無い・控えからも読めないときは null。
 *
 * 壊れていたら `<名前>.broken-<時刻>` へ退避し、控えの中身で書き直す。**呼び出し側が
 * 「空」とみなして上書きする前に退避する**ので、控えが無くても元の中身は調べられる。
 * ファイルが無いときは控えを見ない (消せば初期状態に戻せる)。
 */
export function readJsonWithBackup<T>(file: string, isValid: (v: unknown) => v is T): T | null {
  const parse = (text: string): T | null => {
    try {
      const v: unknown = JSON.parse(text);
      return isValid(v) ? v : null;
    } catch {
      return null;
    }
  };
  const readBackup = (): T | null => {
    try { return parse(fs.readFileSync(backupPath(file), 'utf-8')); } catch { return null; }
  };

  let text: string;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (e) {
    // 読めないだけ (ほかのプログラムが掴んでいる等) なら壊れているとは限らないので、退避はしない
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : readBackup();
  }
  const ok = parse(text);
  if (ok !== null) return ok;

  const restored = readBackup();
  console.error(`[storage] ${file} が壊れています。${restored ? '控えから復旧します' : '控えもありません'}`);
  try { fs.renameSync(file, `${file}.broken-${Date.now()}`); } catch { /* 退避できなくても復旧は続ける */ }
  if (restored !== null) {
    try { writeJsonWithBackup(file, restored); } catch { /* 次の保存で書かれる */ }
  }
  return restored;
}
