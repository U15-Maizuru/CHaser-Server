import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { readBlchFile } from '../blch.js';
import { JS_RUNNER_PATH } from '../jsRunnerPath.js';

// プログラムライブラリの .blch を動かす。program.js を起動役 (assets/js-runner/launcher.mjs、
// CHaser-League の写し) で JS-Interpreter の中に入れ、起動役の標準入出力を、この部屋の TCP の枠へ
// 中継する。サーバーから見ると、ほかのプログラムと同じく TCP で繋いでくる1本になる。
//
// 起動役の約束: 起動役 → 命令コードの1行 / こちら → 10個の整数 (空白区切り)。'@' と '#' は使わない。
// TCP の約束: '@' → gr → 周囲 → 行動 → 周囲 → '#'。この差をここで埋める。

/**
 * .blch を起動し、TCP の枠 (127.0.0.1:port) へ繋ぐ。返すのは起動役のプロセス
 * (ProcessClient が終了と標準エラーを見張る)。読めない .blch なら例外
 */
export function startBlchProgram(blchPath: string, port: number): ChildProcess {
  const program = readBlchFile(blchPath);
  if (!program.ok) throw new Error(program.reason);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-blch-'));
  const jsFile = path.join(dir, 'program.js');
  fs.writeFileSync(jsFile, program.js, 'utf8');

  // Electron の配布版では process.execPath が Electron なので、Node として動かす
  const proc = spawn(process.execPath, [JS_RUNNER_PATH, jsFile], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
  });
  proc.on('close', () => fs.rm(dir, { recursive: true, force: true }, () => {}));
  proc.stdin?.on('error', () => {});

  const socket = net.connect({ host: '127.0.0.1', port });
  socket.on('error', () => proc.kill());
  socket.on('close', () => { if (proc.exitCode === null) proc.kill(); });
  proc.on('close', () => socket.end());
  socket.once('connect', () => socket.write(`${program.name ?? 'Blockly'}\r\n`));

  // 起動役は自分から gr を送ってくる。サーバーの '@' より先に送らないよう、1つずつ持っておく
  const commands: string[] = [];
  let state: 'waitTurn' | 'needReady' | 'waitAround' | 'needAction' | 'waitResult' = 'waitTurn';
  const pump = () => {
    if ((state === 'needReady' || state === 'needAction') && commands.length > 0) {
      socket.write(commands.shift() + '\r\n');
      state = state === 'needReady' ? 'waitAround' : 'waitResult';
    }
  };

  lines(proc.stdout!, (line) => {
    if (line.trim() === '') return;
    commands.push(line.trim());
    pump();
  });

  lines(socket, (raw) => {
    const line = raw.trim();
    if (line === '@') {
      state = 'needReady';
      pump();
      return;
    }
    if (!/^\d{10}$/.test(line)) return;
    if (state === 'waitResult') socket.write('#\r\n');
    proc.stdin?.write([...line].join(' ') + '\n');
    if (state === 'waitAround') {
      state = 'needAction';
      pump();
    } else {
      state = 'waitTurn';
    }
  });

  return proc;
}

function lines(stream: NodeJS.ReadableStream, onLine: (line: string) => void): void {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (d: string) => {
    rest += d;
    const parts = rest.split(/\r?\n/);
    rest = parts.pop() ?? '';
    for (const p of parts) onLine(p);
  });
}
