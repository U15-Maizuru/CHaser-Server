// WebSocket でやりとりするメッセージの union。
// protocol.ts / replay.ts の型を参照するので、依存の順は protocol → replay → messages。

import type {
  AnnouncementState,
  AppConfig,
  ClientType,
  DisplayPrefs,
  GameEndPayload,
  GameStateSnapshot,
  InlineMapData,
  MapParams,
  ParticipantCodeStatus,
  RoomSummary,
  ScoreData,
  ServerStatusPayload,
  TurnStartPayload,
} from './protocol.js';
import type { ReplaySpeed, ReplayStatePayload } from './replay.js';

// --- Commands (Frontend → Backend) ---

export type FrontendMessage =
  // process のプログラムはライブラリの ID で指す。起動の中身 (実行ファイル・パス) はサーバーが
  // ライブラリから組み立て、画面からは受け取らない
  | { type: 'set_client';        payload: { slot: 0 | 1; clientType: ClientType; catalogId?: string; appConfig?: AppConfig } }
  // --- 参加コード (参加アプリで繋ぐ参加者の本人確認)。運営 PC の画面だけが扱い、結果は participant_codes で運営の画面に配る ---
  | { type: 'participant_codes_request' }
  /** 名前ごとに1つ発行する */
  | { type: 'participant_codes_issue';    payload: { names: string[] } }
  /** コードを取り消す。繋がっていれば切断する */
  | { type: 'participant_codes_revoke';   payload: { code: string } }
  | { type: 'delete_program';    payload: { slot: 0 | 1 } }
  | { type: 'request_start' }
  | { type: 'request_reset' }
  | { type: 'load_map';          payload: { catalogId: string } }
  | { type: 'set_map_params';    payload: MapParams }
  | { type: 'load_map_data';     payload: InlineMapData }
  /** マップ管理画面からの手動プレビュー。対戦設定 (load_map) には影響しない。null で解除 */
  | { type: 'preview_map';       payload: { mapId: string | null } }
  | { type: 'set_double_mode';   payload: { enabled: boolean } }
  | { type: 'set_repeat_mode';   payload: { enabled: boolean } }
  | { type: 'set_demo_mode';     payload: { enabled: boolean } }
  | { type: 'set_turn_delay';    payload: { ms: number } }
  | { type: 'set_tcp_timeout';   payload: { ms: number } }
  | { type: 'set_ports';         payload: { ports: [number, number] } }
  | { type: 'set_log_dir';       payload: { dir: string } }
  | { type: 'set_python_command'; payload: { command: string } }
  | { type: 'request_next_round' }
  | { type: 'request_repeat' }
  | { type: 'set_dark_mode';     payload: { enabled: boolean } }
  | { type: 'set_display_prefs'; payload: Partial<DisplayPrefs> }
  /**
   * 観戦画面に出す運営アナウンス。文面 (title/body) と表示 (visible) を別々に送れる
   * ように差分で受ける — 出したまま文面だけ直す・文面を残したまま消す、の両方をするため
   */
  | { type: 'set_announcement';  payload: Partial<AnnouncementState> }
  | { type: 'manual_action';     payload: { slot: 0 | 1; action: number; rote: number } }
  // --- リプレイ (観戦画面に盤面を出す。操作は別の窓から送る) ---
  /** 保存されたゲームを開く。対戦中は断られる */
  | { type: 'replay_load';       payload: { file: string } }
  | { type: 'replay_play' }
  | { type: 'replay_pause' }
  /** delta 手ぶん動く (負ならコマ戻し)。再生中なら止まる */
  | { type: 'replay_step';       payload: { delta: number } }
  | { type: 'replay_seek';       payload: { index: number } }
  | { type: 'replay_set_speed';  payload: { speed: ReplaySpeed } }
  /** リプレイを閉じて観戦画面を元に戻す */
  | { type: 'replay_close' }
  | { type: 'create_room' }
  | { type: 'join_room';         payload: { roomId: string } }
  | { type: 'list_rooms' }
  | { type: 'destroy_room' };

// --- Room / lobby ---

export type LobbyMessage =
  | { type: 'room_created'; payload: { roomId: string; ports: [number, number] } }
  | { type: 'room_joined';  payload: { roomId: string; ports: [number, number] } }
  | { type: 'room_list';    payload: { rooms: RoomSummary[] } }
  | { type: 'error';        payload: { message: string } };

// --- Messages (Backend → Frontend) ---

export type WsMessage =
  | { type: 'game_state';    payload: GameStateSnapshot }
  | { type: 'turn_start';    payload: TurnStartPayload }
  | { type: 'score_update';  payload: ScoreData }
  | { type: 'game_end';      payload: GameEndPayload }
  | { type: 'server_status'; payload: ServerStatusPayload }
  | { type: 'participant_codes'; payload: { entries: ParticipantCodeStatus[] } }
  | { type: 'manual_request'; payload: { slot: 0 | 1; aroundData: number[] } }
  /** 順序の約束: 同じ操作で盤面も動くときは replay_state → game_state → game_end の順で届く */
  | { type: 'replay_state';     payload: ReplayStatePayload };
