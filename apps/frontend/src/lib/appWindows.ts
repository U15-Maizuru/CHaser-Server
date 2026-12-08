import type { AppMode } from './appMode';

// 別の画面 (?mode=...) を開く。Electron は専用ウィンドウ (main.ts が IPC で作る)、
// ブラウザは別タブで同じ画面を開く。どの入口も同じ分岐なので、ここに集める。

/**
 * ブラウザで、いまのページと同じ部屋の別の画面をタブで開く。
 * `target` はタブの名前で、同じ名前なら既に開いているタブを使い回す (二重に開かない)。
 */
function openInTab(roomId: string, mode: AppMode, target: string, params: Record<string, string | null> = {}): void {
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomId);
  url.searchParams.set('mode', mode);
  for (const [k, v] of Object.entries(params)) {
    if (v === null) url.searchParams.delete(k);
    else            url.searchParams.set(k, v);
  }
  window.open(url.toString(), target);
}

/** 大会運営。入口は ?mode=tournament の1つだけ */
export function openTournamentWindow(roomId: string): void {
  if (window.electronAPI) { void window.electronAPI.openTournamentWindow(); return; }
  openInTab(roomId, 'tournament', `tournament-${roomId}`);
}

/**
 * マップエディタ。room の対戦状態とは無関係なので、モーダルではなく独立ウィンドウ/タブで開く。
 * mapId 指定でそのライブラリマップを下敷きに、null なら白紙から
 */
export function openMapEditorWindow(roomId: string, mapId: string | null): void {
  if (window.electronAPI) { void window.electronAPI.openMapEditorWindow(mapId); return; }
  openInTab(roomId, 'mapEditor', `mapEditor-${roomId}-${mapId ?? 'new'}`, { mapId });
}

/**
 * リプレイの操作窓。コントロール画面のフッターと、大会運営の試合カードの両方から使う。
 * 開いても何も再生しない — 見るゲームは窓の中で選ぶか、呼び出し側が replay_load で先に頼む。
 */
export function openReplayWindow(roomId: string): void {
  if (window.electronAPI) { void window.electronAPI.openReplayWindow(); return; }
  openInTab(roomId, 'replay', `replay-${roomId}`);
}
