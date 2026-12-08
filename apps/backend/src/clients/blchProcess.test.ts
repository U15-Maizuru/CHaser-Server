import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { ConnectingStatus, MapObject } from '@u15/ws-types';
import { Action, Rote } from '../game/types.js';
import { ProcessClient } from './ProcessClient.js';

const TEST_PORT = 19994;
const AROUND = { connect: ConnectingStatus.CONTINUE, data: Array<MapObject>(9).fill(MapObject.NOTHING) };

function writeBlch(js: string, name = 'ブロック君'): string {
  const enc = new TextEncoder();
  const file = path.join(os.tmpdir(), `u15-blch-test-${Date.now()}-${Math.random().toString(36).slice(2)}.blch`);
  fs.writeFileSync(file, zipSync({
    'program.json': enc.encode('{}'),
    'program.js': enc.encode(js),
    // program.py は動かさない (中身が違っても関係ない)
    'program.py': enc.encode('import os\nos.system("echo should-not-run")\n'),
    'info.json': enc.encode(JSON.stringify({ savedAt: 'x', version: '3.0.0', apiVersion: 1, name })),
  }));
  return file;
}

describe('ProcessClient で .blch を動かす', () => {
  let client: ProcessClient | null = null;
  const files: string[] = [];
  afterEach(() => {
    client?.close();
    client = null;
    for (const f of files.splice(0)) fs.rmSync(f, { force: true });
  });

  it('program.js が TCP の枠に繋いで名乗り、@ → gr → 周囲 → 行動 → 周囲 → # の順に進む', async () => {
    const file = writeBlch('while (!false) {\n  map_info = get_ready();\n  look_info = look("left");\n}\n');
    files.push(file);
    client = new ProcessClient(5000);
    await client.listen(TEST_PORT);
    await client.startProgram(TEST_PORT, 'blch', file, 'node');
    expect(client.name).toBe('ブロック君');

    for (let turn = 0; turn < 3; turn++) {
      expect(await client.waitGetReady()).toBe(true);
      const method = await client.waitReturnMethod(AROUND);
      expect([method.action, method.rote]).toEqual([Action.LOOK, Rote.LEFT]);
      expect(await client.waitEndSharp(AROUND)).toBe(true);
    }
  }, 20_000);

  it('program.js の無い古い .blch は、起動せずに理由つきで断る', async () => {
    const enc = new TextEncoder();
    const file = path.join(os.tmpdir(), `u15-blch-old-${Date.now()}.blch`);
    fs.writeFileSync(file, zipSync({ 'program.json': enc.encode('{}'), 'info.json': enc.encode('{}') }));
    files.push(file);
    client = new ProcessClient(1000);
    await client.listen(TEST_PORT);
    await expect(client.startProgram(TEST_PORT, 'blch', file, 'node')).rejects.toThrow(/保存し直して/);
  });
});
