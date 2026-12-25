import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openGameLog, StableLog } from './StableLog.js';

let dir: string;
let cwd: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-log-'));
  cwd = process.cwd();
  process.chdir(dir); // 既定の保存先 (server/logs) を一時フォルダの中に向ける
});
afterEach(() => {
  process.chdir(cwd);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('ログを書けないとき', () => {
  it('指定の保存先を使えなければ、既定の保存先へ書く', () => {
    fs.writeFileSync('blocked', '');
    const log = openGameLog(path.join('blocked', 'logs'), 0);
    log.write('hello');

    const files = fs.readdirSync('server/logs');
    expect(files).toHaveLength(1);
    expect(fs.readFileSync(path.join('server/logs', files[0]!), 'utf8')).toContain('hello');
  });

  it('既定の保存先も使えなければ、書かないログを返す', () => {
    fs.writeFileSync('server', '');
    const log = openGameLog(path.join('server', 'x'), 0);
    expect(log.active).toBe(false);
    expect(() => log.write('x')).not.toThrow();
  });

  it('途中で保存先が消えても例外にしない', () => {
    fs.mkdirSync('logs');
    const log = new StableLog(path.join('logs', 'a.log'));
    fs.rmSync('logs', { recursive: true });
    expect(() => log.write('x')).not.toThrow();
    expect(log.active).toBe(false);
  });
});
