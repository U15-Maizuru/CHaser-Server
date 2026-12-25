// バックエンドが予期せず終了したときに、どうするかの判断。Electron の API には触れない純関数。

/** ポートが使われていて待ち受けられなかったときの終了コード。apps/backend/src/index.ts と同じ値にする */
export const EXIT_PORT_IN_USE = 98;

const WINDOW_MS    = 60_000;
const MAX_RESTARTS = 3;

export type BackendExitAction = 'restart' | 'port-in-use' | 'give-up';

/**
 * restarts は、これまでに起動し直した時刻 (ミリ秒)。
 * 起動してすぐ落ちる状態で延々と起動し直さないよう、短い間に続いたら諦める。
 */
export function decideOnBackendExit(code: number | null, restarts: number[], now: number): BackendExitAction {
  if (code === EXIT_PORT_IN_USE) return 'port-in-use';
  return restarts.filter(t => now - t < WINDOW_MS).length >= MAX_RESTARTS ? 'give-up' : 'restart';
}
