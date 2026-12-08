import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedDefaultMusicLibrary } from './musicLibrary.js';

let root: string;
let musicDir: string;
let defaultDir: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-music-'));
  musicDir = path.join(root, 'music');
  defaultDir = path.join(root, 'default');
  fs.mkdirSync(defaultDir);
  fs.writeFileSync(path.join(defaultDir, 'a.mp3'), 'A');
  fs.writeFileSync(path.join(defaultDir, 'b.mp3'), 'B');
  fs.writeFileSync(path.join(defaultDir, 'README.md'), 'not audio');
});

afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

const listed = () => fs.readdirSync(musicDir).filter(f => f.endsWith('.mp3')).sort();

describe('seedDefaultMusicLibrary', () => {
  it('同梱の曲だけを複製する (音源以外は入れない)', () => {
    expect(seedDefaultMusicLibrary(musicDir, defaultDir).sort()).toEqual(['a.mp3', 'b.mp3']);
    expect(listed()).toEqual(['a.mp3', 'b.mp3']);
    expect(fs.existsSync(path.join(musicDir, 'README.md'))).toBe(false);
  });

  it('2回呼んでも重複して複製しない', () => {
    seedDefaultMusicLibrary(musicDir, defaultDir);
    expect(seedDefaultMusicLibrary(musicDir, defaultDir)).toEqual([]);
  });

  it('削除済みの既定の曲を復活させない', () => {
    seedDefaultMusicLibrary(musicDir, defaultDir);
    fs.unlinkSync(path.join(musicDir, 'a.mp3'));

    seedDefaultMusicLibrary(musicDir, defaultDir);
    expect(listed()).toEqual(['b.mp3']);
  });

  it('同名の利用者のファイルを上書きしない', () => {
    fs.mkdirSync(musicDir);
    fs.writeFileSync(path.join(musicDir, 'a.mp3'), 'MINE');

    expect(seedDefaultMusicLibrary(musicDir, defaultDir)).toEqual(['b.mp3']);
    expect(fs.readFileSync(path.join(musicDir, 'a.mp3'), 'utf-8')).toBe('MINE');
  });

  it('あとから同梱の曲が増えたら、その分だけ複製する', () => {
    seedDefaultMusicLibrary(musicDir, defaultDir);
    fs.writeFileSync(path.join(defaultDir, 'c.mp3'), 'C');
    expect(seedDefaultMusicLibrary(musicDir, defaultDir)).toEqual(['c.mp3']);
  });
});
