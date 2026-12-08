import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Blockly のプログラムを動かす起動役の場所。libTemplates.ts と同じく、このファイルの実行時の場所と
// 同じ階層の assets/ を見る (dev は src/assets、配布版は esbuild が束ねた dist/assets)。
// **このファイルは src/ の直下に置くこと** — 下の階層に置くと dev と配布版で assets の相対位置が変わる。
export const JS_RUNNER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'js-runner', 'launcher.mjs');
