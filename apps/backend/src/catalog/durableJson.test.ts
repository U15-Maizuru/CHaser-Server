import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JsonIndexStore } from './JsonIndexStore.js';
import { seedOnce } from './seedOnce.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-durable-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('JsonIndexStore の破損からの復旧', () => {
  const index  = () => path.join(dir, 'index.json');
  const broken = () => fs.readdirSync(dir).filter(f => f.includes('.broken-'));

  function filled(): JsonIndexStore<{ id: string }> {
    const store = new JsonIndexStore<{ id: string }>(dir);
    store.ensureDir();
    for (const id of ['a', 'b', 'c']) store.add({ id });
    return store;
  }

  it.each(['[{"id":"a"', '', '{}'])('index.json が %j でも全件戻り、続けて登録しても失われない', (body) => {
    const store = filled();
    fs.writeFileSync(index(), body);

    store.add({ id: 'd' });

    expect(store.read().map(e => e.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(broken()).toHaveLength(1);
  });

  it('控えも無ければ空として扱うが、壊れた中身は退避して残す', () => {
    const store = filled();
    fs.writeFileSync(index(), '[{"id":"a"');
    fs.rmSync(`${index()}.bak`);

    store.add({ id: 'd' });

    expect(store.read().map(e => e.id)).toEqual(['d']);
    expect(fs.readFileSync(path.join(dir, broken()[0]!), 'utf-8')).toBe('[{"id":"a"');
  });

  it('index.json を消したら空に戻る (控えは使わない)', () => {
    const store = filled();
    fs.rmSync(index());
    store.ensureDir();
    expect(store.read()).toEqual([]);
  });

  it('控えの無い既存のライブラリには、起動時に控えを作る', () => {
    fs.writeFileSync(index(), '[{"id":"old"}]');
    const store = new JsonIndexStore<{ id: string }>(dir);
    store.ensureDir();
    fs.writeFileSync(index(), '[');
    expect(store.read().map(e => e.id)).toEqual(['old']);
  });
});

describe('seedOnce の記録が壊れているとき', () => {
  it('例外にせず、同梱ファイルを入れ直さない', () => {
    const source = path.join(dir, 'source');
    const marker = path.join(dir, 'seeded.json');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'x.map'), '');
    fs.writeFileSync(marker, '["x.m');
    const installed: string[] = [];

    seedOnce(marker, source, f => installed.push(f));
    expect(installed).toEqual([]);

    // 記録は直っているので、あとから同梱が増えればそれだけ入る
    fs.writeFileSync(path.join(source, 'y.map'), '');
    seedOnce(marker, source, f => installed.push(f));
    expect(installed).toEqual(['y.map']);
  });
});
