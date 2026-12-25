import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { app, dialog, type BrowserWindow } from 'electron';
import { decideOnBackendExit } from './backendExit';
import { killTree } from './killTree';

// バックエンド (Node のサーバー) の起動・見張り・終了。窓のことは main.ts が持つ。

const isDev = process.env['NODE_ENV'] === 'development';

let backendProcess: ChildProcess | null = null;
/** 予期しない終了のあと、バックエンドを起動し直した時刻 */
const backendRestarts: number[] = [];
let restartNoticeOpen = false;

/** dev/パッケージ版それぞれのバックエンド起動設定 (実行ファイル・引数・環境変数・作業ディレクトリ) */
function getBackendLaunchConfig(appPath: string): {
  exe: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string | undefined;
} {
  const backendEntry = isDev
    ? path.join(appPath, '../../../apps/backend/src/index.ts')
    : path.join(process.resourcesPath, 'backend/dist/index.js');

  if (isDev) {
    return {
      exe: 'node',
      args: [
        path.join(appPath, '../../../apps/backend/node_modules/tsx/dist/cli.cjs'),
        backendEntry,
      ],
      env: { ...process.env, U15_MODE: 'local' },
      // ワークスペースルート (プロセスの起動時 cwd) からの相対パス解決を前提にしているため未指定
      cwd: undefined,
    };
  }

  return {
    exe: process.execPath,
    args: [backendEntry],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      U15_MODE: 'local',
      U15_PYTHON_EXE: process.platform === 'win32'
        ? path.join(process.resourcesPath, 'python', 'python.exe')
        : path.join(process.resourcesPath, 'python', 'bin', 'python3'),
    },
    // インストール済みアプリはショートカット起動時の CWD が不定なため、
    // ユーザーデータ保存先を明示的に固定する
    cwd: app.getPath('userData'),
  };
}

/**
 * バックエンドを起動する。予期せず落ちたら起動し直す。
 * noticeParent は、起動し直したことを知らせる案内を付ける窓 (無ければ単独で出す)。
 */
export function startBackend(appPath: string, noticeParent: () => BrowserWindow | null): void {
  const { exe, args, env, cwd } = getBackendLaunchConfig(appPath);
  console.log('[main] backend entry:', args[args.length - 1]);

  const proc = spawn(exe, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
    cwd,
    // Windows には POSIX のプロセスグループが無く killTree() は taskkill /T で
    // 木ごと片付けるが、POSIX では killTree() が `process.kill(-pid, ...)` で
    // プロセスグループごと落とす前提のため、ここでグループ長にしておく必要がある
    detached: process.platform !== 'win32',
  });
  backendProcess = proc;
  proc.stdout?.on('data', (d: Buffer) =>
    console.log('[backend]', d.toString().trimEnd()),
  );
  proc.stderr?.on('data', (d: Buffer) =>
    console.error('[backend]', d.toString().trimEnd()),
  );
  proc.on('error', (e) => console.error('[backend] 起動に失敗:', e));
  proc.on('exit', (code) => {
    console.log('[backend] exit:', code);
    // stopBackend() で止めたときは、先に backendProcess が null になっている
    if (backendProcess !== proc) return;
    backendProcess = null;
    handleBackendExit(appPath, noticeParent, code);
  });
}

/** バックエンドが勝手に落ちた。起動し直して運営に知らせるか、無理なら理由を出して終了する */
function handleBackendExit(
  appPath: string, noticeParent: () => BrowserWindow | null, code: number | null,
): void {
  const action = decideOnBackendExit(code, backendRestarts, Date.now());
  if (action !== 'restart') {
    dialog.showErrorBox('サーバーを起動できません', action === 'port-in-use'
      ? 'ポート 8765 がほかのプログラムに使われています。\n'
        + 'ほかの CHaser Server を終了してから、もう一度起動してください。'
      : 'サーバーが繰り返し停止したため、アプリを終了します。\n'
        + '確定した試合の結果は保存されています。');
    app.exit(1);
    return;
  }

  backendRestarts.push(Date.now());
  startBackend(appPath, noticeParent);

  const options = {
    type: 'warning' as const,
    message: 'サーバーが停止したため、起動し直しました。',
    detail: '対戦中だった試合は最初からやり直しになります。\n'
      + '大会を運営していた場合は「大会運営」を開き、大会を選んで「運営開始」を押すと続きから進められます。',
  };
  // 1回目の案内が開いている間に続けて落ちても、案内を重ねない
  if (restartNoticeOpen) return;
  restartNoticeOpen = true;
  const parent = noticeParent();
  void (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options))
    .finally(() => { restartNoticeOpen = false; });
}

/**
 * バックエンドを木ごと終了させる。
 *
 * dev では tsx の CLI が実体のバックエンドを子プロセスとして起動するため、
 * `backendProcess.kill()` だけでは実体が残って 8765 を握り続ける。
 * 対戦プログラム (python 等) もバックエンドの子なので、木ごと落とせば一緒に片付く。
 */
export function stopBackend(): void {
  if (!backendProcess) return;
  killTree(backendProcess.pid);
  backendProcess = null;
}

// ── デフォルトルームの roomId を取得 ────────────────────────────────────────
// バックエンドが U15_MODE=local で起動すると roomId='local' が自動作成される。
// /api/default-room から取得して URL パラメータとして使う。
export async function fetchDefaultRoom(retries = 20): Promise<string> {
  for (let i = 0; i < retries; i++) {
    try {
      // main.ts の loadUrl と同じ理由で名前解決を介さない (localhost だと DNS に割り込まれて詰まりうる)
      const res  = await fetch('http://127.0.0.1:8765/api/default-room');
      const data = await res.json() as { roomId?: string };
      if (data.roomId) return data.roomId;
    } catch {
      // バックエンドがまだ起動していない場合は待機
    }
    await new Promise(r => setTimeout(r, 500));
  }
  return 'local'; // フォールバック
}
