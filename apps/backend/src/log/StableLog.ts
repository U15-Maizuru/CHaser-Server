import fs from 'node:fs';
import path from 'node:path';

/** ログの既定の保存先。指定が無いときにリポジトリ直下へ散らばらないようまとめる */
export const DEFAULT_LOG_DIR = 'server/logs';

/**
 * 1ゲームぶんのログ。**書けなくても例外を投げない** — 保存先のドライブが抜けた・容量が
 * 尽きたといった理由で対戦を止めないため。一度失敗したら、そのゲームではもう書かない
 * (応答しないネットワークドライブを毎ターン待つと、対戦の進みが遅れる)。
 */
export class StableLog {
  private filename: string;

  constructor(filename = '') {
    this.filename = filename;
    this.attempt(() => fs.writeFileSync(filename, '--Stable Log--\r\n', { encoding: 'utf8', flag: 'w' }));
  }

  /** ファイルに書けているか */
  get active(): boolean {
    return this.filename !== '';
  }

  write(str: string): void {
    this.attempt(() => fs.appendFileSync(this.filename, str, { encoding: 'utf8' }));
  }

  private attempt(fn: () => void): void {
    if (!this.filename) return;
    try {
      fn();
    } catch (e) {
      console.error(`[log] ${this.filename} に書けないため、このログを打ち切ります:`, (e as Error).message);
      this.filename = '';
    }
  }
}

/**
 * ゲームごとに一意なログファイルを開く (日時 + 部屋 + ゲーム番号)。保存先ディレクトリも用意する。
 * パスの組み立てをログ側に置くことで、ServerManager は「どこへ何という名前で書くか」を知らずに済む。
 * logDir に書けなければ既定の保存先へ書き、それも駄目なら書かないログを返す。
 *
 * **部屋の名前を必ず入れる。** 大会を並列実行すると複数の対戦が同時に始まるので、
 * 日時 (ミリ秒) とゲーム番号だけでは同じ名前になり、片方のログがもう片方に上書きされる。
 */
export function openGameLog(logDir: string, round: number, roomId = 'local'): StableLog {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeRoom  = roomId.replace(/[^A-Za-z0-9_-]/g, '_');
  const name      = `game-${timestamp}-${safeRoom}-round${round}.log`;

  for (const dir of new Set([logDir, DEFAULT_LOG_DIR])) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.error(`[log] 保存先 ${dir} を使えません:`, (e as Error).message);
      continue;
    }
    const log = new StableLog(path.join(dir, name));
    if (log.active) return log;
  }
  return new StableLog();
}
