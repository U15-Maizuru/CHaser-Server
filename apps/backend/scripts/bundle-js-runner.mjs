// 配布版用: Blockly の起動役 (src/assets/js-runner/launcher.mjs) を js-interpreter ごと1ファイルに束ね、
// copy-assets.mjs が写した dist/assets/js-runner/launcher.mjs を置き換える。
// dev (tsx) では src/assets の起動役が apps/backend/node_modules の js-interpreter を読むので、束ねなくてよい。
import { build } from 'esbuild';

await build({
  entryPoints: ['src/assets/js-runner/launcher.mjs'],
  outfile: 'dist/assets/js-runner/launcher.mjs',
  allowOverwrite: true,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // js-interpreter は CommonJS で require を使うので、ESM の中でも require を使えるようにする
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});
