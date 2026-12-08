import { DEFAULT_ZIP_LIMITS } from './zip.js';

// 大会データ .zip (bundle.ts が書き、TournamentStore.importFromZip が読む) の形式の定義。
// 書き手と読み手の両方が使うので、どちらにも属さないここに置く
// (bundle.ts は TournamentStore を import しているので、そこへ置くと循環する)。

/** バックアップファイルの形式のバージョン。読めない新しい版は取り込み側が断る */
export const BUNDLE_VERSION = 1;

/** bundle.json。バックアップ (進行状態つき) のときだけ入る */
export interface BundleManifest {
  version:    number;
  kind:       'backup';
  exportedAt: string;
}

/** maps/index.json の1行 */
export interface BundledMap {
  /** 書き出した PC でのマップライブラリ ID (tournament.json / state.json の中ではこれで参照している) */
  id:          string;
  file:        string;
  displayName: string;
}

/**
 * 取り込みで受け付ける大きさ。進行状態 (state.json) は全試合のゲーム内訳を持つので、
 * プログラム1本ぶんの既定の上限 (512KB) では足りなくなりうる。
 */
export const BUNDLE_ZIP_LIMITS = {
  ...DEFAULT_ZIP_LIMITS,
  maxEntryBytes: 2 * 1024 * 1024,
  // リプレイ (replays/*.json) を同梱すると、1ゲームにつき1ファイル増える。
  // 既定の 200 件 / 20MB ではすぐ超えて、書き出せても取り込めない zip になる
  maxEntries:    2000,
  maxTotalBytes: 512 * 1024 * 1024,
};

/** バックアップに同梱するリプレイの置き場 (zip の中) */
export const BUNDLE_REPLAY_DIR = 'replays';

/** 取り込みで展開する拡張子。.map はマップの実体 */
export const BUNDLE_EXTENSIONS = ['.json', '.py', '.txt', '.md', '.map'];
