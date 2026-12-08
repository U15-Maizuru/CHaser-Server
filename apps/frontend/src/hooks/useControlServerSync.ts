import { useEffect, useRef } from 'react';
import type { GameStateHook } from './useGameState';
import type { EnvConfig } from './useEnvConfig';
import type { MatchConfig } from './useMatchConfig';
import { toMapParams, type MapGenParams } from './useMapGenParams';

// コントロール窓が持っている設定のうち、サーバーが返してこない値 (ServerStatusPayload に
// 含まれない値) を、接続したときにサーバーへ送って同期させる。

export function useControlServerSync(
  state: GameStateHook,
  { matchConfig, mapGenParams, envConfig, canEditMap }: {
    matchConfig:  MatchConfig;
    mapGenParams: MapGenParams;
    envConfig:    EnvConfig;
    /** マップを差し替えてよいか (バックエンドの RoundController.canEditMap と同じ条件) */
    canEditMap:   boolean;
  },
): { commitMatchConfig: () => void } {
  const { isConnected, serverStatus } = state;

  // ターン表示時間 / TCP タイムアウトは ServerStatusPayload に含まれない (サーバーが
  // 返してこない) ため、接続後に一度だけ保存値を送って同期させる。以降は設定ダイアログ
  // 「対戦」タブでの明示的な編集時 (blur) にのみ送る。
  const didCommitMatchConfig = useRef(false);
  useEffect(() => {
    if (!isConnected) { didCommitMatchConfig.current = false; return; }
    if (didCommitMatchConfig.current) return;
    didCommitMatchConfig.current = true;
    state.setTurnDelay(matchConfig.turnDelay);
    state.setTcpTimeout(matchConfig.timeout * 1000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected]);

  const commitMatchConfig = () => {
    state.setTurnDelay(matchConfig.turnDelay);
    state.setTcpTimeout(matchConfig.timeout * 1000);
  };

  // マップ生成パラメータも ServerStatusPayload に含まれない。サーバーは受け取った値を
  // 覚えてリセット・リピート時の再生成にも使うので、送らないと初期マップだけが
  // ハードコードの既定値 (15×17 / ブロック20 / アイテム51 / ターン100) のままになる。
  // そのため接続後に一度だけ push する。
  //
  // 受け取ったサーバーはその場でマップを作り直すため、ライブラリ・エディタ由来の
  // マップが選ばれている間 (mapSource.kind !== 'random') は送らない。コントロール窓を
  // 後から開いたときに選択済みのマップを黙って捨ててしまうのを防ぐ。
  const didCommitMapParams = useRef(false);
  useEffect(() => {
    if (!isConnected) { didCommitMapParams.current = false; return; }
    if (didCommitMapParams.current) return;
    if (!serverStatus) return;
    // 対戦中・2ゲーム制で試合の途中のときは canEditMap ゲートで黙って捨てられるので、
    // 送れる状態になるまで待ってから一度だけ送る
    if (!canEditMap) return;
    if (serverStatus.mapSource.kind !== 'random') return;
    didCommitMapParams.current = true;
    state.setMapParams(toMapParams(mapGenParams));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, serverStatus, canEditMap]);

  // 環境設定 (ログ保存先・Pythonコマンド): Electron ローカル起動時のみ意味を持つ
  // (バックエンド側も U15_MODE!=='local' なら無視するが、そもそも空文字なら送らない)
  useEffect(() => {
    if (isConnected && envConfig.logDir) state.setLogDir(envConfig.logDir);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envConfig.logDir, isConnected]);

  useEffect(() => {
    if (isConnected && window.electronAPI) state.setPythonCommand(envConfig.pythonCommand);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envConfig.pythonCommand, isConnected]);

  return { commitMatchConfig };
}
