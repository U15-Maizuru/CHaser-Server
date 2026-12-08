// preload が contextBridge で公開する API の形。
//
// preload (実装側) と apps/frontend/src/types/electron.d.ts (利用側) の両方がこの型を参照する。
// 両側に別々に書くと、片方だけ変えても型エラーにならない。メソッドを増減するときはこのファイルを直す。
export interface ElectronAPI {
  openDirectory:   () => Promise<string | null>;
  openPythonExe:   () => Promise<string | null>;
  toggleDisplayFullscreen: () => Promise<boolean>;
  openManualWindow:        (slot: 0 | 1) => Promise<void>;
  openTournamentWindow:    () => Promise<void>;
  openReplayWindow:        () => Promise<void>;
  /** mapId 指定でそのライブラリマップを下敷きに、null なら白紙から編集する */
  openMapEditorWindow:     (mapId: string | null) => Promise<void>;
  /** window.confirm/alert を閉じたあと、そのウィンドウのキーボード入力を復帰させる */
  refocusWindow:           () => Promise<void>;
}
