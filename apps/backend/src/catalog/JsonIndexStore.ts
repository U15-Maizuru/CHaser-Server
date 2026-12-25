import fs from 'node:fs';
import path from 'node:path';
import { readJsonWithBackup, writeJsonWithBackup } from './durableJson.js';

/**
 * 「ディレクトリ + index.json」で永続化するカタログの土台。
 *
 * プログラムライブラリ (programCatalog) とマップライブラリ (mapCatalog) は、
 * 保存するエントリの中身が違うだけで、ディレクトリの用意・index.json の読み書き・
 * id での削除は同じことをしていた。同じ規則が2箇所にあると、片方だけ壊れた JSON への
 * 対処を変えるといった食い違いが起きるのでここに集約する。
 *
 * エントリ固有の処理 (ファイルのリネーム・パース・削除するファイルの決め方) は
 * 呼び出し側に残す。
 */
export class JsonIndexStore<T extends { id: string }> {
  readonly dir: string;
  private readonly indexPath: string;

  constructor(dir: string) {
    this.dir       = path.resolve(dir);
    this.indexPath = path.join(this.dir, 'index.json');
  }

  /** ディレクトリと空の index.json を用意する (既にあれば、無い場合の控えだけ作る) */
  ensureDir(): void {
    fs.mkdirSync(this.dir, { recursive: true });
    if (!fs.existsSync(this.indexPath)) this.write([]);
    else if (!fs.existsSync(`${this.indexPath}.bak`)) this.write(this.read());
  }

  /** index.json の中身。壊れていれば控えから復旧し、それもできなければ空として扱う */
  read(): T[] {
    return readJsonWithBackup(this.indexPath, (v): v is T[] => Array.isArray(v)) ?? [];
  }

  write(entries: T[]): void {
    writeJsonWithBackup(this.indexPath, entries);
  }

  find(id: string): T | undefined {
    return this.read().find(e => e.id === id);
  }

  add(entry: T): void {
    const entries = this.read();
    entries.push(entry);
    this.write(entries);
  }

  /**
   * id のエントリを index から外す。
   * 実体ファイルの削除は呼び出し側の責任なので、外したエントリを返す。
   */
  remove(id: string): T | undefined {
    const entries = this.read();
    const entry   = entries.find(e => e.id === id);
    if (!entry) return undefined;
    this.write(entries.filter(e => e.id !== id));
    return entry;
  }
}
