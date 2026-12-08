// Blockly が生成した JavaScript (または普通の JS) を、JS-Interpreter の中で動かす起動役。
// Python 版の launcher.py と同じ約束で、審判と標準入出力の1行ずつでやり取りする。
//   Bot → 審判 : 命令コードの1行 (gr / wu / ll / sd / pr ...)
//   審判 → Bot : 10個の整数 (先頭=継続フラグ + 周囲9マス)。先頭が 0 ならゲーム終了 → プログラムをその場で終える
//
// 使い方: node launcher.mjs <提出されたファイル.js>
//
// 提出者のコードは JS-Interpreter の中 (自前の JS 実装の上) で動くので、Node の process / require / fs などは見えない。
// 公開するのは、Blockly の生成コードが使う関数だけ (Blockly CHaser の packages/runtime/src/runner.ts と同じ名前・同じ意味):
//   get_ready() / move_player(dir) / put_wall(dir) / look(dir) / search(dir)  → 周囲を9桁の数字列で返す
//   dir は "top" / "bottom" / "left" / "right"。変数 map_info / look_info / search_info は '000000000' で始まる
//   alert(text) → 標準エラーへ (ログ) / wait(秒) / prompt() / join() / highlightBlock() / valueNum()
// 出典: Blockly CHaser の packages/runtime/src/runner.ts の bindApi を、審判との通信に合わせて書き直したもの。MIT。

import fs from 'node:fs';
import readline from 'node:readline';
import Interpreter from 'js-interpreter';

const DIRS = { top: 'u', bottom: 'd', left: 'l', right: 'r' };
const STEPS_PER_TICK = 5000;

/** 標準エラーを出し切ってから終了する */
function exitAfterFlush(code) {
  process.stderr.write('', () => process.exit(code));
}

function die(message) {
  process.stderr.write(message + '\n', () => process.exit(1));
}

const botPath = process.argv[2];
if (!botPath) {
  die('usage: launcher.mjs <bot.js>');
}

// --- 審判との通信 ---
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let waitingForReply = null;
rl.on('line', (line) => {
  const resolve = waitingForReply;
  if (!resolve) return; // 要求していないときに来た行は無視する
  waitingForReply = null;
  resolve(line);
});
rl.on('close', () => exitAfterFlush(0)); // 審判が閉じた

/** 命令コードを送り、周囲9マスを9桁の数字列で返す。ゲームが終わっていたら、その場で終了する */
async function order(command) {
  const line = await new Promise((resolve) => {
    waitingForReply = resolve;
    process.stdout.write(command + '\n');
  });
  const values = line.trim().split(/\s+/).map(Number);
  if (values.length !== 10 || values.some((v) => Number.isNaN(v)) || values[0] === 0) {
    return exitAfterFlush(0);
  }
  return values.slice(1).join('');
}

function direction(value) {
  const key = value === undefined || value === null ? '' : String(value);
  if (!Object.prototype.hasOwnProperty.call(DIRS, key)) throw new Error('方向が正しくありません: ' + key);
  return DIRS[key];
}

// --- JS-Interpreter ---
let interp = null;
let busy = false; // 非同期の関数 (審判の返事待ち) を待っている間は、プログラムを進めない
let scheduled = false;

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setImmediate(tick);
}

function tick() {
  scheduled = false;
  try {
    let more = true;
    for (let i = 0; i < STEPS_PER_TICK && more && !busy; i++) more = interp.step();
    if (!more) return exitAfterFlush(0); // プログラムが最後まで終わった (止まった扱いになる)
    if (!busy) schedule();
  } catch (e) {
    die('<< Error ' + (e && e.message ? e.message : String(e)) + ' >>');
  }
}

function init(i, scope) {
  const native = (name, fn) => i.setProperty(scope, name, i.createNativeFunction(fn));
  // JS-Interpreter は、関数の宣言上の引数の数 (fn.length) で呼び出しを組み立てるので、残余引数 (...args) は使えない
  const run = (promise, callback) => {
    busy = true;
    promise.then(
      (value) => {
        busy = false;
        callback(value);
        schedule();
      },
      (e) => die('<< Error ' + (e && e.message ? e.message : String(e)) + ' >>'),
    );
  };
  const async0 = (name, fn) => i.setProperty(scope, name, i.createAsyncFunction((callback) => run(fn(), callback)));
  const async1 = (name, fn) => i.setProperty(scope, name, i.createAsyncFunction((a, callback) => run(fn(a), callback)));

  for (const name of ['map_info', 'look_info', 'search_info']) i.setProperty(scope, name, '000000000');

  native('alert', (text) => {
    process.stderr.write(String(text) + '\n');
  });
  native('highlightBlock', () => undefined);
  native('valueNum', (text) => +(text ? String(text) : ''));
  native('join', () => undefined);
  async1('prompt', async () => '');
  async1('wait', (seconds) => new Promise((r) => setTimeout(r, Math.max(0, Number(seconds) || 0) * 1000)));
  async0('get_ready', () => order('gr'));
  async1('move_player', (d) => order('w' + direction(d)));
  async1('put_wall', (d) => order('p' + direction(d)));
  async1('look', (d) => order('l' + direction(d)));
  async1('search', (d) => order('s' + direction(d)));
}

try {
  const code = fs.readFileSync(botPath, 'utf8');
  interp = new Interpreter(code, init);
} catch (e) {
  die('<< Error ' + (e && e.message ? e.message : String(e)) + ' >>');
}
if (interp) schedule();
