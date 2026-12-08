import { useRef, useState } from 'react';
import { REPLAY_INACTIVE } from '@u15/ws-types';
import { useWsConnection } from './useWsConnection';
import type {
  AnnouncementState,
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
  AutoPlayTieBreak,
  TournamentBracketView,
  TournamentDisplayView,
  TournamentGroupView,
  TournamentStatePayload,
  TurnStartPayload,
  WsMessage,
} from '@u15/ws-types';

/** 大会運営の操作。サーバーが受け付けなければ error メッセージで理由が返る */
export interface TournamentCommands {
  bind:     (tournamentId: string) => void;
  unbind:   () => void;
  arm:      (matchId: string) => void;
  confirm:  (matchId: string, winnerSide?: 0 | 1, note?: string) => void;
  /** 同点の結果を「この結果で確定」でいったん認める (勝者は決めない — TournamentMatch.tieAcknowledged を立てるだけ) */
  acknowledgeTie: (matchId: string) => void;
  discard:  (matchId: string, rematchMapCatalogId?: string) => void;
  reopen:   (matchId: string, cascade?: boolean) => void;
  walkover: (matchId: string, winnerSide: 0 | 1 | null) => void;
  assignProgram: (participantId: string, catalogId: string | null) => void;
  /** 回戦ごとのマップ差し替え。null は「大会の設定に従う」 */
  setStageMap: (stage: number, mapCatalogId: string | null) => void;
  /** 3位決定戦だけのマップ差し替え。決勝と同じ回戦を共有するため別に持つ。null は「決勝と同じ」 */
  setMatchMap: (matchId: string, mapCatalogId: string | null) => void;
  /** 先攻・後攻の入れ替え。ready の試合だけに効く (armMatch を押す前まで) */
  swapSides: (matchId: string) => void;
  /** 決勝進出者の手動差し替え。participantId: null は「自動判定に戻す」 */
  setQualifier: (
    group: number, rank: number, participantId: string | null, cascade?: boolean,
  ) => void;
  /** 最終決定確認リストからの削除 / 取り消し。削除した人を除いた順位で進出者が決まる */
  excludeQualifier: (participantId: string, excluded: boolean, cascade?: boolean) => void;
  /** 決勝進出者の確定 / 確定の取り消し。確定するまで観戦画面は予選の結果を出し続ける */
  confirmQualifiers: (confirmed: boolean) => void;
  /** 観戦画面に出すものの切り替え (運営席の表示とは連動しない) */
  setDisplayView: (view: TournamentDisplayView) => void;
  /** オープニングの静止画から演出を流す (流したあとなら頭から流し直す) */
  playOpening: () => void;
  setBracketView: (view: TournamentBracketView) => void;
  setGroupView: (view: TournamentGroupView) => void;
  /**
   * 自動進行の切り替え。`loop` / `announce` を省略するとサーバー側の今の設定を保つ
   * (「自動で進める」「繰り返す」「アナウンスを挟む」を別々のボタンにしても互いを巻き戻さない)
   */
  setAutoPlay: (
    enabled: boolean, loop?: boolean, announce?: boolean, tieBreak?: AutoPlayTieBreak,
  ) => void;
  /**
   * 同時に走らせる試合の数 (レーン数)。1 なら1試合ずつ順に実行する。
   *
   * 2 以上にできるのは BOT対戦予選のある大会だけで、どのレーンも空いているときだけ変えられる。
   * 増やしたぶんは専用のルームと待ち受けポートを取るので、断られる理由は error で返る
   */
  setLaneCount: (count: number) => void;
  /** 空いているレーンへ、次に実施すべき試合をまとめて配る */
  armNext:  () => void;
  /**
   * 準備済みのレーンをまとめて開始する。副レーンにはコントロール窓が無いので、
   * 並列実行中の「ゲームスタート」はこれで押す
   */
  startLanes: () => void;
  /** 準備を取り消す (開始前の試合)。matchId を省くと準備中のレーンをすべて */
  cancelArm:  (matchId?: string) => void;
  rescan:   () => void;
}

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
  /** この部屋で運営中の大会。紐付いていなければ null */
  tournamentState: TournamentStatePayload | null;
  /** サーバーが操作を断った理由 (表示したら clearError で消す) */
  lastError:    string | null;
  clearError:   () => void;
  // Commands
  setClient:        (slot: 0 | 1, type: ClientType, catalogId?: string, appConfig?: AppConfig) => void;
  /**
   * 参加コードの一覧 (全ルーム共通。練習会のコードと、保存してある大会の参加者のコード) と、
   * 練習会のコードの操作 (大会の参加者のコードは大会データの中にあり、保存すると付く)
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
  /** 観戦画面に出す運営アナウンス。差分で送る (文面だけ・表示だけ、どちらも直せる) */
  setAnnouncement:  (patch: Partial<AnnouncementState>) => void;
  tournament:       TournamentCommands;
  replayCommands:   ReplayCommands;
}

export function useGameState(wsUrl: string, roomId: string): GameStateHook {
  const [snapshot,      setSnapshot]      = useState<GameStateSnapshot   | null>(null);
  const [turnInfo,      setTurnInfo]      = useState<TurnStartPayload    | null>(null);
  const [gameEnd,       setGameEnd]       = useState<GameEndPayload      | null>(null);
  const [serverStatus,  setServerStatus]  = useState<ServerStatusPayload | null>(null);
  const [manualRequest, setManualRequest] = useState<{ slot: 0 | 1; aroundData: number[] } | null>(null);
  const [tournamentState, setTournamentState] = useState<TournamentStatePayload | null>(null);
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
      // 大会運営の操作が断られた理由などが届く (黙って消さず UI に見せる)
      case 'error':
        setLastError(msg.payload.message);
        break;
      case 'tournament_state':
        setTournamentState(msg.payload);
        // 状態の更新は必ず成功した操作の結果として届く (失敗は 'error' だけで tournament_state
        // は届かない)。前の操作の失敗理由を出しっぱなしにしないよう、ここで消してよい
        setLastError(null);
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
    tournamentState,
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
    setAnnouncement:  (patch)                      => send({ type: 'set_announcement',  payload: patch }),
    replayCommands: {
      load:     (file)  => send({ type: 'replay_load',      payload: { file } }),
      play:     ()      => send({ type: 'replay_play' }),
      pause:    ()      => send({ type: 'replay_pause' }),
      step:     (delta) => send({ type: 'replay_step',      payload: { delta } }),
      seek:     (index) => send({ type: 'replay_seek',      payload: { index } }),
      setSpeed: (speed) => send({ type: 'replay_set_speed', payload: { speed } }),
      close:    ()      => send({ type: 'replay_close' }),
    },
    tournament: {
      bind:     (tournamentId)        => send({ type: 'tournament_bind',           payload: { tournamentId } }),
      unbind:   ()                    => send({ type: 'tournament_unbind' }),
      arm:      (matchId)             => send({ type: 'tournament_arm_match',      payload: { matchId } }),
      confirm:  (matchId, winnerSide, note) =>
        send({ type: 'tournament_confirm_result', payload: { matchId, winnerSide, note } }),
      acknowledgeTie: (matchId) =>
        send({ type: 'tournament_acknowledge_tie', payload: { matchId } }),
      discard:  (matchId, rematchMapCatalogId) =>
        send({ type: 'tournament_discard_result', payload: { matchId, rematchMapCatalogId } }),
      reopen:   (matchId, cascade)    => send({ type: 'tournament_reopen_match',   payload: { matchId, cascade } }),
      walkover: (matchId, winnerSide) => send({ type: 'tournament_set_walkover',   payload: { matchId, winnerSide } }),
      assignProgram: (participantId, catalogId) =>
        send({ type: 'tournament_assign_program', payload: { participantId, catalogId } }),
      setStageMap: (stage, mapCatalogId) =>
        send({ type: 'tournament_set_stage_map', payload: { stage, mapCatalogId } }),
      setMatchMap: (matchId, mapCatalogId) =>
        send({ type: 'tournament_set_match_map', payload: { matchId, mapCatalogId } }),
      swapSides: (matchId) => send({ type: 'tournament_swap_sides', payload: { matchId } }),
      setQualifier: (group, rank, participantId, cascade) =>
        send({ type: 'tournament_set_qualifier', payload: { group, rank, participantId, cascade } }),
      excludeQualifier: (participantId, excluded, cascade) =>
        send({ type: 'tournament_exclude_qualifier', payload: { participantId, excluded, cascade } }),
      confirmQualifiers: (confirmed) =>
        send({ type: 'tournament_confirm_qualifiers', payload: { confirmed } }),
      setDisplayView: (view) =>
        send({ type: 'tournament_set_display_view', payload: { view } }),
      playOpening: () => send({ type: 'tournament_play_opening' }),
      setBracketView: (view) =>
        send({ type: 'tournament_set_bracket_view', payload: { view } }),
      setGroupView: (view) =>
        send({ type: 'tournament_set_group_view', payload: { view } }),
      setAutoPlay: (enabled, loop, announce, tieBreak) =>
        send({ type: 'tournament_set_auto_play', payload: { enabled, loop, announce, tieBreak } }),
      setLaneCount: (count) =>
        send({ type: 'tournament_set_lane_count', payload: { count } }),
      armNext:  ()                    => send({ type: 'tournament_arm_next' }),
      startLanes: ()                  => send({ type: 'tournament_start_lanes' }),
      cancelArm:  (matchId)           => send({ type: 'tournament_cancel_arm', payload: matchId ? { matchId } : {} }),
      rescan:   ()                    => send({ type: 'tournament_rescan' }),
    },
  };
}
