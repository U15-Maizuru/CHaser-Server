import { useState } from 'react';
import { useWsConnection } from './useWsConnection';
import type {
  ClientType,
  DisplayPrefs,
  GameEndPayload,
  GameStateSnapshot,
  InlineMapData,
  LobbyMessage,
  MapParams,
  ServerStatusPayload,
  TurnStartPayload,
  WsMessage,
} from '@u15/ws-types';

export interface GameStateHook {
  snapshot:     GameStateSnapshot   | null;
  turnInfo:     TurnStartPayload    | null;
  gameEnd:      GameEndPayload      | null;
  serverStatus: ServerStatusPayload | null;
  isConnected:  boolean;
  manualRequest: { slot: 0 | 1; aroundData: number[] } | null;
  // Commands
  setClient:        (slot: 0 | 1, type: ClientType, catalogId?: string) => void;
  deleteProgram:    (slot: 0 | 1) => void;
  requestStart:     () => void;
  requestReset:     () => void;
  requestNextRound: () => void;
  setDoubleMode:    (enabled: boolean) => void;
  setRepeatMode:    (enabled: boolean) => void;
  requestRepeat:    () => void;
  setDemoMode:      (enabled: boolean) => void;
  setDarkMode:      (enabled: boolean) => void;
  setDisplayPrefs:  (patch: Partial<DisplayPrefs>) => void;
  setTurnDelay:     (ms: number) => void;
  setTcpTimeout:    (ms: number) => void;
  setPorts:         (ports: [number, number]) => void;
  setLogDir:        (dir: string) => void;
  setPythonCommand: (command: string) => void;
  sendManualAction: (slot: 0 | 1, action: number, rote: number) => void;
  loadMap:          (catalogId: string) => void;
  setMapParams:     (params: MapParams) => void;
  loadMapData:      (data: InlineMapData) => void;
  previewMap:       (mapId: string | null) => void;
}

export function useGameState(wsUrl: string, roomId: string): GameStateHook {
  const [snapshot,      setSnapshot]      = useState<GameStateSnapshot   | null>(null);
  const [turnInfo,      setTurnInfo]      = useState<TurnStartPayload    | null>(null);
  const [gameEnd,       setGameEnd]       = useState<GameEndPayload      | null>(null);
  const [serverStatus,  setServerStatus]  = useState<ServerStatusPayload | null>(null);
  const [manualRequest, setManualRequest] = useState<{ slot: 0 | 1; aroundData: number[] } | null>(null);

  const { isConnected, send } = useWsConnection<WsMessage | LobbyMessage>(wsUrl, [
    { type: 'join_room', payload: { roomId } },
  ], (msg) => {
    switch (msg.type) {
      // ロビー向けメッセージ。ルーム参加後のこのフックでは扱わない (呼び出し側の
      // ロビー画面が別途 WebSocket を張って処理する)
      case 'room_joined':
      case 'room_list':
      case 'room_created':
        break;
      case 'server_status':
        setServerStatus(msg.payload);
        if (msg.payload.phase === 'setup') {
          setSnapshot(null);
          setTurnInfo(null);
          setGameEnd(null);
        }
        break;
      case 'game_state':
        setSnapshot(msg.payload);
        setGameEnd(null);
        break;
      case 'turn_start':
        setTurnInfo(msg.payload);
        break;
      // スコアは game_state (snapshot) 経由で伝わるため、通知のみで状態更新は不要
      case 'score_update':
        break;
      case 'manual_request':
        setManualRequest(msg.payload);
        break;
      case 'game_end':
        setGameEnd(msg.payload);
        break;
    }
  });

  return {
    snapshot,
    turnInfo,
    gameEnd,
    serverStatus,
    isConnected,
    manualRequest,
    setClient:        (slot, type, catalogId) => send({ type: 'set_client', payload: { slot, clientType: type, catalogId } }),
    deleteProgram:    (slot)                       => send({ type: 'delete_program',    payload: { slot } }),
    requestStart:     ()                           => send({ type: 'request_start' }),
    requestReset:     ()                           => send({ type: 'request_reset' }),
    requestNextRound: ()                           => send({ type: 'request_next_round' }),
    setDoubleMode:    (enabled)                    => send({ type: 'set_double_mode',   payload: { enabled } }),
    setRepeatMode:    (enabled)                    => send({ type: 'set_repeat_mode',   payload: { enabled } }),
    requestRepeat:    ()                           => send({ type: 'request_repeat' }),
    setDemoMode:      (enabled)                    => send({ type: 'set_demo_mode',     payload: { enabled } }),
    setDarkMode:      (enabled)                    => send({ type: 'set_dark_mode',     payload: { enabled } }),
    setDisplayPrefs:  (patch)                      => send({ type: 'set_display_prefs', payload: patch }),
    setTurnDelay:     (ms)                         => send({ type: 'set_turn_delay',    payload: { ms } }),
    setTcpTimeout:    (ms)                         => send({ type: 'set_tcp_timeout',   payload: { ms } }),
    setPorts:         (ports)                      => send({ type: 'set_ports',         payload: { ports } }),
    setLogDir:        (dir)                        => send({ type: 'set_log_dir',       payload: { dir } }),
    setPythonCommand: (command)                    => send({ type: 'set_python_command', payload: { command } }),
    sendManualAction: (slot, action, rote)         => send({ type: 'manual_action',     payload: { slot, action, rote } }),
    loadMap:          (catalogId)                  => send({ type: 'load_map',          payload: { catalogId } }),
    setMapParams:     (params)                     => send({ type: 'set_map_params',    payload: params }),
    loadMapData:      (data)                       => send({ type: 'load_map_data',     payload: data }),
    previewMap:       (mapId)                      => send({ type: 'preview_map',       payload: { mapId } }),
  };
}
