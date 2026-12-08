import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

// Blockly CHaser のプログラムファイル (.blch) を読む。形式の約束は CHaser-League の docs/blch-format.md。
//
// **動かすのは program.js だけ。** zip の中の program.py は手で差し替えられ、ブロックと違う中身に
// できるので使わない。program.js は JS-Interpreter の中で動き、CHaser の操作しかできない。

/** Blockly CHaser のファイルの拡張子 */
export const BLCH_EXTENSION = '.blch';

export function isBlchPath(file: string): boolean {
  return path.extname(file).toLowerCase() === BLCH_EXTENSION;
}

/** このサーバーが動かせる実行 API の版 */
const SUPPORTED_BLCH_API_VERSIONS: readonly number[] = [1];

export type BlchProgram =
  | { ok: true; js: string; name: string | undefined }
  | { ok: false; reason: string };

function readBlch(bytes: Uint8Array): BlchProgram {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    return { ok: false, reason: 'Blockly CHaser のファイルとして読めませんでした' };
  }
  const text = (name: string): string | undefined => {
    const f = files[name];
    return f ? new TextDecoder('utf-8').decode(f) : undefined;
  };
  let info: { apiVersion?: unknown; name?: unknown } = {};
  try {
    info = JSON.parse(text('info.json') ?? '{}') as typeof info;
  } catch {
    // 壊れた info.json は「保存し直してください」で扱う
  }
  const js = text('program.js');
  if (js === undefined || typeof info.apiVersion !== 'number') {
    return { ok: false, reason: '古い Blockly CHaser で保存したファイルです (program.js がありません)。Blockly CHaser で開いて保存し直してください' };
  }
  if (!SUPPORTED_BLCH_API_VERSIONS.includes(info.apiVersion)) {
    return { ok: false, reason: `このサーバーが対応していない版のファイルです (実行 API の版 ${info.apiVersion})。サーバーを新しくしてください` };
  }
  if (js.trim() === '') return { ok: false, reason: 'ブロックがありません' };
  const name = typeof info.name === 'string' && info.name.trim() !== '' ? info.name.trim() : undefined;
  return { ok: true, js, name };
}

export function readBlchFile(file: string): BlchProgram {
  try {
    return readBlch(fs.readFileSync(file));
  } catch {
    return { ok: false, reason: 'ファイルを読めませんでした' };
  }
}
