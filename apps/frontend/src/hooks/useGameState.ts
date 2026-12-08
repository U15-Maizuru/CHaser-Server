import { useRef, useState } from 'react';
import { REPLAY_INACTIVE } from '@u15/ws-types';
import { useWsConnection } from './useWsConnection';
import type {
  AppConfig,
  ClientType,
  DisplayPrefs,
  GameEndPayload,
  GameStateSnapshot,
  InlineMapData,
  LobbyMessage,
  MapParams,
  ParticipantCodeStatus,
  ReplaySpeed,
  ReplayStatePayload,
  ServerStatusPayload,
  TurnStartPayload,
  WsMessage,
} from '@u15/ws-types';

/** リプレイの操作。再生位置の持ち主はバックエンド (観戦画面の盤面もそこから届く) */
export interface ReplayCommands {
  load:     (file: string) => void;
  play:     () => void;
  pause:    () => void;
  /** delta 手ぶん動く (負でコマ戻し)。再生中なら止まる */
  step:     (delta: number) => void;
  seek:     (index: number) => void;
  setSpeed: (speed: ReplaySpeed) => void;
  close:    () => void;
}

export interface GameStateHook {
  /** この部屋でいま再生しているリプレイ。再生していなければ active=false */
  replay:       ReplayStatePayload;
  snapshot:     GameStateSnapshot   | null;
  turnInfo:     TurnStartPayload    | null;
  gameEnd:      GameEndPayload      | null;
  serverStatus: ServerStatusPayload | null;
  isConnected:  boolean;
  manualRequest: { slot: 0 | 1; aroundData: number[] } | null;
  /** サーバーが操作を断った理由 (表示したら clearError で消す) */
  lastError:    string | null;
  clearError:   () => void;
  // Commands
  setClient:        (slot: 0 | 1, type: ClientType, catalogId?: string, appConfig?: AppConfig) => void;
  /**
   * 参加コードの一覧 (全ルーム共通) と、その発行・取り消し
   */
  participantCodes: ParticipantCodeStatus[];
  issueParticipantCodes:  (names: string[]) => void;
  revokeParticipantCode:  (code: string) => void;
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
  replayCommands:   ReplayCommands;
}

export function useGameState(wsUrl: string, roomId: string): GameStateHook {
  const [snapshot,      setSnapshot]      = useState<GameStateSnapshot   | null>(null);
  const [turnInfo,      setTurnInfo]      = useState<TurnStartPayload    | null>(null);
  const [gameEnd,       setGameEnd]       = useState<GameEndPayload      | null>(null);
  const [serverStatus,  setServerStatus]  = useState<ServerStatusPayload | null>(null);
  const [manualRequest, setManualRequest] = useState<{ slot: 0 | 1; aroundData: number[] } | null>(null);
  const [lastError,     setLastError]     = useState<string | null>(null);
  const [replay,        setReplay]        = useState<ReplayStatePayload>(REPLAY_INACTIVE);
  const [participantCodes, setParticipantCodes] = useState<ParticipantCodeStatus[]>([]);
  // server_status の処理から最新の値を見る。リプレイ中は phase='setup' のまま盤面を出しているので、
  // setup への戻りと取り違えて盤面を消してはいけない
  const replayActiveRef = useRef(false);

  const { isConnected, send } = useWsConnection<WsMessage | LobbyMessage>(wsUrl, [
    { type: 'join_room', payload: { roomId } },
    { type: 'participant_codes_request' },
  ], (msg) => {
    switch (msg.type) {
      // ロビー向けメッセージ。ルーム参加後のこのフックでは扱わない (呼び出し側の
      // ロビー画面が別途 WebSocket を張って処理する)
      case 'room_joined':
      case 'room_list':
      case 'room_created':
        break;
      // 操作が断られた理由などが届く (黙って消さず UI に見せる)
      case 'error':
        setLastError(msg.payload.message);
        break;
      case 'server_status':
        setServerStatus(msg.payload);
        if (msg.payload.phase === 'setup' && !replayActiveRef.current) {
          setSnapshot(null);
          setTurnInfo(null);
          setGameEnd(null);
        }
        break;
      case 'game_state':
        setSnapshot(msg.payload);
        setGameEnd(null);
        break;
      case 'replay_state':
        replayActiveRef.current = msg.payload.active;
        setReplay(msg.payload);
        // 閉じたら盤面と決着を消し、観戦画面を元の場面へ戻す
        if (!msg.payload.active) {
          setSnapshot(null);
          setGameEnd(null);
        }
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
      case 'participant_codes':
        setParticipantCodes(msg.payload.entries);
        break;
    }
  });

  return {
    snapshot,
    replay,
    turnInfo,
    gameEnd,
    serverStatus,
    isConnected,
    manualRequest,
    lastError,
    clearError:       ()                           => setLastError(null),
    setClient:        (slot, type, catalogId, appConfig) => send({ type: 'set_client', payload: { slot, clientType: type, catalogId, appConfig } }),
    participantCodes,
    issueParticipantCodes:  (names) => send({ type: 'participant_codes_issue', payload: { names } }),
    revokeParticipantCode:  (code)  => send({ type: 'participant_codes_revoke', payload: { code } }),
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
    replayCommands: {
      load:     (file)  => send({ type: 'replay_load',      payload: { file } }),
      play:     ()      => send({ type: 'replay_play' }),
      pause:    ()      => send({ type: 'replay_pause' }),
      step:     (delta) => send({ type: 'replay_step',      payload: { delta } }),
      seek:     (index) => send({ type: 'replay_seek',      payload: { index } }),
      setSpeed: (speed) => send({ type: 'replay_set_speed', payload: { speed } }),
      close:    ()      => send({ type: 'replay_close' }),
    },
  };
}
