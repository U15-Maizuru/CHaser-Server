// WebSocket プロトコルの基本型と enum。バックエンド・フロントエンド共用。
// Do NOT duplicate these in apps/backend or apps/frontend.
//
// このファイルは他のどのモジュールも import しない (依存の根)。enum は実行時オブジェクト
// として実体化されるため、scoring.ts のようにここから値を参照するモジュールと index.ts が
// 相互参照になると初期化順の事故を招く。それを構造的に避けるために分離してある。

export interface Point { x: number; y: number }

// ゲーム開始時のカウントダウン秒数 (フロント表示・バックエンドのターン開始待機の両方で使う単一情報源)
export const START_COUNTDOWN_SECONDS = 3;

// 観戦画面の場面転換 (暗転→明転) 1回ぶんの長さ (ミリ秒)。BGM のクロスフェードも同じ長さで揃える。
// 待機画面→対戦画面では、暗転が閉じきって対戦画面がマウントされるまでにこの長さがかかる
// (そこから明転しながら見えてくる)。開始カウントダウンは対戦画面がマウントされた瞬間に始まるので、
// バックエンドの実際の開始待機 (ServerManager の startDelayMs) も同じ長さだけ伸ばして、
// 観客側では画面が出てから新たに START_COUNTDOWN_SECONDS で 0 になるようにする。
// フロント・バックエンドの両方が参照する単一情報源
export const SCENE_FADE_MS = 800;

/** SE の場面キー。値がそのまま音源のファイル名 (拡張子なし)。
 * フロントの同梱アセット名・server/sounds の差し替えファイル名・アップロード先の判定で共通して使う。
 *
 * **並びは、試合の中で鳴る順 (準備完了 → カウントダウン → 開始 → アイテム → 決着 → 表彰)。**
 * 設定画面の SE タブはこの順にそのまま並べるので、場面を足すときは鳴る位置に差し込むこと
 * (末尾に足すと、画面の並びだけ試合の流れとずれる)。 */
export const SOUND_KEYS = [
  'players-ready', 'countdown', 'game-start', 'item-cool', 'item-hot',
  'end-score', 'end-decisive', 'end-blunder', 'award-fanfare',
] as const;

export type SoundKey = typeof SOUND_KEYS[number];

// Protocol enums (values must match the game engine integers)
export enum MapObject {
  NOTHING = 0,
  TARGET  = 1,
  BLOCK   = 2,
  ITEM    = 3,
}

/** アラウンドデータの1桁目。ゲームを続けるか終わるかをクライアントへ伝えるワイヤ値 */
export enum ConnectingStatus {
  FINISHED = 0,
  CONTINUE = 1,
}

export enum Winner {
  COOL     = 0,
  HOT      = 1,
  DRAW     = 2,
  CONTINUE = 3,
  NONE     = 4,
}

export enum Reason {
  SCORE     = 0,
  TRAPPED   = 1,
  CONFINED  = 2,
  ATTACK    = 3,
  COLLISION = 4,
  FOULED    = 5,
  NONE      = 6,
}

export enum Action {
  WALK    = 0,
  LOOK    = 1,
  SEARCH  = 2,
  PUT     = 3,
  GETREADY = 4,
  UNKNOWN = 5,
}

export enum Rote {
  UP      = 0,
  DOWN    = 1,
  RIGHT   = 2,
  LEFT    = 3,
  UNKNOWN = 4,
}

// --- Game state ---

/**
 * 直近に実行された LOOK / SEARCH が調べた範囲。盤面演出専用のデータで、
 * ゲームロジックには影響しない。マスの座標はサーバー側で確定させて送るため、
 * フロントは探索範囲の幾何を知らなくてよい。
 */
export interface ScanInfo {
  team:   0 | 1;
  action: Action.LOOK | Action.SEARCH;
  rote:   Rote;
  /**
   * 9要素。自機から近い順に並ぶ (SEARCH は 1 マスずつ、LOOK は 3 マスずつが同じ距離の帯)。
   * クライアントに返る AroundData の順序 (絶対座標 row-major) とは別物。
   * 盤外の座標も含むので描画側で境界チェックすること
   */
  cells:  Point[];
}

export interface GameStateSnapshot {
  field: MapObject[][];
  size: Point;
  teamPos: [Point, Point];
  teamScore: [number, number];
  turnCount: number;
  leaveItems: number;
  playerNames: [string, string];
  /** このターンに LOOK/SEARCH が行われた場合のみ非 null */
  lastScan?: ScanInfo | null;
}

export interface TurnStartPayload {
  turn: number;
  player: number;
}

export interface ScoreData {
  teamScore: [number, number];
  leaveItems: number;
}

export interface GameEndPayload {
  winner: Winner;
  reason: Reason;
  playerNames: [string, string];
  finalScore: [number, number];
  /** 決着した瞬間の残りターン数。時間切れ決着では 0、それ以外の決着ではその時点の残数 */
  remainingTurns: number;
}

// --- 2ゲーム制: ゲーム結果 ---

export interface RoundResult {
  round:          0 | 1;
  winner:         Winner;
  reason:         Reason;
  /** 各プレイヤーの取得アイテム数 (COOL, HOT の順) */
  scores:         [number, number];
  remainingTurns: number;
  /**
   * 「一撃」— アタック/閉じ込めで勝った側への加点、自滅(自縛/衝突/通信エラー)で
   * 負けた側への罰点。決着理由は排他なので、1ゲームでどちらか一方だけが入る。
   * 係数と計算は scoring.ts の calculateBonusBreakdown にある
   */
  strikeBonus:    [number, number];
  /** 「総取り」— 勝者に、決着時点の残アイテム数に応じたボーナス (scoring.ts 参照) */
  sweepBonus:     [number, number];
  /** ゲーム開始時のプレイヤー名 */
  playerNames:    [string, string];
  /**
   * このゲームのリプレイ (server/replays のファイル名)。記録できなかったゲームと、
   * リプレイ機能より前のゲームには無い。大会の試合結果はこの RoundResult をそのまま持つので、
   * 試合カードの「リプレイ」ボタンとバックアップへの同梱は、これをたどる
   */
  replayFile?:    string;
}

// --- Server lifecycle ---

/**
 * スロットの種類。'demo-careful' / 'demo-bold' は大会の前に見せるデモ対戦用の CPU
 * (慎重派 / 積極派)。'cpu' (隣のアイテム以外はランダムに歩く) とは別物で、大会の内蔵CPU には使わない。
 * 'app' は参加アプリ (参加コードで繋いだ参加者の PC) を呼び出す (`AppConfig`)
 */
export type ClientType  = 'tcp' | 'cpu' | 'process' | 'manual' | 'demo-careful' | 'demo-bold' | 'app';
export type ClientState = 'waiting' | 'connected' | 'ready';
export type ServerPhase = 'setup' | 'playing' | 'finished';

export interface ClientStatusPayload {
  type:   ClientType;
  state:  ClientState;
  name:   string;
  ip:     string;
  port:   number;
  error?: string;
  /** 'app' のとき: 呼び出す参加コード */
  appCode?: string;
  /** 'app' のとき: 参加アプリが答えた、このゲームで使うプログラムの名前 */
  program?: string;
}

export interface ServerStatusPayload {
  phase:        ServerPhase;
  localIP:      string;
  clients:      [ClientStatusPayload, ClientStatusPayload];
  doubleMode:   boolean;
  repeatMode:   boolean;
  demoMode:     boolean;
  currentRound: 0 | 1;
  roundResults: RoundResult[];
  darkMode:     boolean;
  /** 現在のマップがどのソース由来か (選択状態そのもの)。全コントロール窓で共有される */
  mapSource:    MapSourceInfo;
  /** 観戦画面の表示・音声設定。コントロールパネルが決め、全観戦画面 (Electron / ブラウザ) に配信される */
  displayPrefs: DisplayPrefs;
  /**
   * マップ管理画面から運営が手動で対戦画面に出しているプレビュー (マップライブラリの id)。
   * 対戦設定 (mapSource) には影響しない、一時的な表示切り替え専用の状態。永続化しない。
   */
  previewMapId: string | null;
  /** 観戦画面に出す運営アナウンス (休憩・再開時刻の案内など) */
  announcement: AnnouncementState;
}

/**
 * 試合の合間に観戦画面へ出す運営アナウンス。
 *
 * **文面と「今出しているか」を分けて持つ。** 休憩のたびに同じ文面を打ち直さずに済むよう、
 * `visible` を false に戻しても `title`/`body` は残す (文面だけディスクに永続化し、
 * `visible` は永続化しない — アプリを開き直した直後にアナウンスが出ていては困る)。
 *
 * 大会運営専用ではなく ServerManager が持つ一時状態 (previewMapId と同じ層)。
 * 観戦画面は待機中 (対戦カードを組む前・結果を確定したあと) にだけこれを出す。
 */
export interface AnnouncementState {
  /** 見出し (「休憩」など)。空なら見出しを出さない */
  title:   string;
  /** 本文 (「10分間の休憩にします」など)。改行はそのまま行として出る */
  body:    string;
  /** 今、観戦画面に出しているか */
  visible: boolean;
}

export const NO_ANNOUNCEMENT: Readonly<AnnouncementState> = {
  title:   '',
  body:    '',
  visible: false,
};

/**
 * 得点計算・勝敗判定のルールセット。
 *
 * `'maizuru'` (既定) は舞鶴大会の公式ルール (アイテム数×10+ボーナス、2ゲーム制は
 * 勝利数→合計ポイントでタイブレーク)。`'koryu'` は交流大会のルール
 * (予選はアイテム数×3±残りターン数、決勝トーナメントの引き分けは獲得アイテム数の
 * 合計でタイブレークし、特定の反則負けは獲得アイテム数を0/マイナスに読み替える) で、
 * 舞鶴大会ルールのボーナス制度は使わない。実体は `koryuScoring.ts` に分離してある。
 *
 * 大会運営 (`TournamentDefinition.ruleSet`) だけでなく、大会に紐付かない単発対戦の
 * 得点表示 (`SoloScoringMode` 経由) にも使う共通の型なので、依存を持たない
 * このファイルに置いている。
 */
export type RuleSet = 'maizuru' | 'koryu';

/**
 * 大会に紐付かない単発対戦の得点表示モード。交流大会ルールは予選 (BOT対戦) と
 * 決勝トーナメントで得点式が違う (koryuScoring.ts) ため、大会側のように
 * armedMatchId から判定できない単発対戦では、どちらの式で見せるかを利用者が選ぶ。
 */
export type SoloScoringMode = 'maizuru' | 'koryu' | 'koryu-bot';

/**
 * 観戦画面 (display window / ブラウザ観戦) の表示・音まわりの設定。
 * コントロールパネルが送り、サーバーが真実を持つ (`ServerStatusPayload.displayPrefs`)。
 * ブラウザ観戦は control ウィンドウと `localStorage` を共有しない別端末になりうるため、
 * これらをクライアント側だけに置くと観戦画面に反映されない (SE/BGM ミュートだけは
 * ブラウザ観戦者が自分の端末用に上書きできる — フロントエンド側のローカル設定で行う)。
 */
export interface DisplayPrefs {
  muted:          boolean; // SE ミュート
  bgmMuted:       boolean; // BGM ミュート (SE 用の muted とは別)
  // 場面ごとに選ぶ BGM のファイル名 ('none' = 再生しない)。
  // サーバーに音源が置かれていなければ選択肢が無く、'none' のまま = 無音になる
  // 対戦中は2ゲーム制の1ゲーム目・2ゲーム目で分けられる。2ゲーム制でないときは常に bgmTrack0 を使う
  bgmTrack0:      string; // 対戦中 (1ゲーム目)
  bgmTrack1:      string; // 対戦中 (2ゲーム目)
  bgmTrackWait:   string; // 接続待ち・運営アナウンス・名簿
  /**
   * 大会の対戦表 (結果確定後にスコア・対戦表を出す画面。シーン名は standby)。ファイル名のほかに
   * `BGM_SAME_AS_WAIT` を取り、その間は bgmTrackWait と同じ曲を鳴らす
   * (この項目が無かった頃の動作。既存の設定を変えないための既定値)
   */
  bgmTrackStandby: string;
  bgmTrackResult: string; // ゲーム終了 (決着した盤面を見せている間)
  bgmTrackAward:  string; // 表彰
  bgmTrackOpening: string; // 大会のオープニング (流し始めてから)
  bgmTrackOpeningStill: string; // 大会のオープニングの静止画 (流す前)。既定は無音
  /**
   * 音量 (0-1)。BGM 全体・SE 全体 (マスター) と、場面・効果音ごとの個別音量。
   * **実際の音量 = 全体 × 個別** (`volumeOf`)。個別は未設定なら 1。
   * 個別のキーは BGM が上の `bgmTrack*` のキー名、SE が `SoundKey`
   * (「接続待ちと同じ」の対戦表の BGM は接続待ちのキーで引く)。曲ファイルではなく
   * **場面に対して**決める — 「表彰は小さめ」のように、会場での聞こえ方で決めるため
   */
  bgmVolume:      number;
  seVolume:       number;
  trackVolumes:   Record<string, number>;
  /**
   * BGM を場面ごとにループするか。キーは `trackVolumes` と同じ (BGM の `bgmTrack*`)。
   * 未設定ならループする (`loopsOf`)。ループしない場面は1回鳴らし終えたら、場面が変わるまで無音
   */
  trackLoops:     Record<string, boolean>;
  theme:          string; // 'Jewel' | 'Light' | 'Heavy' | 'RPG' | 'BCH'
  displayTitle:   string; // 観戦/表示画面のタイトル文字列
  // ダークモードで盤面を覆う幕の濃さ (0-1)。同じ濃さでも会場のプロジェクタ/照明では
  // 白く飛んだり真っ暗になったりするため、投影環境に合わせて調整できるようにしている
  veilAlpha:      number;
  /**
   * 大会運営に紐付かない単発対戦の得点表示モード。大会運営中の試合は
   * `TournamentStatePayload.ruleSet` (大会ごとの設定) が優先され、この値は使わない。
   */
  scoreDisplayMode: SoloScoringMode;
}

export const VEIL_ALPHA_MIN     = 0.2;
export const VEIL_ALPHA_MAX     = 0.95;
export const VEIL_ALPHA_DEFAULT = 0.55; // 視界と探索範囲だけが見える演出を保ちつつ、盤面全体の形は読める濃さ

/** 場面ごとの BGM を持つ DisplayPrefs のキー。曲の選択・個別音量・削除ファイルの掃除がこれで回る */
export const BGM_TRACK_KEYS = [
  'bgmTrackWait', 'bgmTrackStandby', 'bgmTrack0', 'bgmTrack1', 'bgmTrackResult', 'bgmTrackAward',
  'bgmTrackOpening', 'bgmTrackOpeningStill',
] as const;
export type BgmTrackKey = typeof BGM_TRACK_KEYS[number];

/**
 * 全体 (マスター) × 個別 の実際の音量 (0-1)。**音を鳴らす側はこれだけを通すこと** —
 * 値が未設定・NaN・範囲外でも 0-1 に収める (保存済みの設定が壊れていても無音や音割れにしない)。
 */
export function volumeOf(
  master: number | undefined, individual: Record<string, number> | undefined, key: string,
): number {
  const clamp = (v: number | undefined) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  return clamp(master) * clamp(individual?.[key]);
}

/** その場面の BGM をループするか。未設定・不正な値ならループする (これまでの動きのまま) */
export function loopsOf(loops: Record<string, boolean> | undefined, key: string): boolean {
  return loops?.[key] !== false;
}

/** `bgmTrackStandby` の値: 接続待ちの BGM と同じ曲を鳴らす。音源のファイル名 (mp3/wav) とは衝突しない */
export const BGM_SAME_AS_WAIT = 'same-as-wait';

export const DEFAULT_DISPLAY_PREFS: Readonly<DisplayPrefs> = {
  muted:          false,
  bgmMuted:       false,
  // 既定の割り当ては同梱の BGM (backend の assets/default-music、起動時に server/music へ複製される)。
  // ゲーム終了だけは曲を決めていないので無音。保存済みの設定があればそちらが優先される
  bgmTrack0:      'fight.mp3',
  bgmTrack1:      'space-battle.mp3',
  bgmTrackWait:   'calm-track-loop.mp3',
  bgmTrackStandby: 'menu-chill.mp3',
  bgmTrackResult: 'none',
  bgmTrackAward:  'transformansion-ending.mp3',
  bgmTrackOpening: 'peace-at-last.mp3',
  // 既定は無音。「流す」を押した瞬間に曲が始まることを開幕の合図にする
  bgmTrackOpeningStill: 'none',
  bgmVolume:      1,
  seVolume:       1,
  trackVolumes:   {},
  trackLoops:     {},
  theme:          'Jewel',
  displayTitle:   'CHaser Server',
  veilAlpha:      VEIL_ALPHA_DEFAULT,
  scoreDisplayMode: 'maizuru',
};

// --- Commands (Frontend → Backend) ---

/** スロットを 'app' にするときの設定 */
export interface AppConfig {
  /** 呼び出す参加アプリの参加コード */
  code:   string;
  /**
   * 相手が運営BOT か。参加アプリはこれで作戦表の「ボット戦」の欄を選ぶ。
   * 省略時は、相手のスロットが内蔵の CPU (cpu / デモ) なら true
   */
  vsBot?: boolean;
}

/**
 * 参加コード1つ。置き場所は2つある。
 *
 * - **大会の参加者のコード**: 大会データ (`ParticipantDef.code`) の、その参加者の行に入っている。
 *   参加者と一緒に作られ、一緒に消える。運営を始める前でも繋がれる (試合で呼び出すのは運営中の大会だけ)
 * - **練習会のコード**: 大会を組まないときに名前で発行するもの。大会データとは別のファイル
 */
export interface ParticipantCodeEntry {
  code:           string;
  /** 参加者の名前。参加アプリの画面と、対戦画面のプレイヤー名に出る */
  name:           string;
  /** 大会の参加者のコードなら、その大会と参加者。練習会のコードには無い */
  tournamentId?:  string;
  participantId?: string;
  /** 発行した時刻。練習会のコードだけが持つ */
  createdAt?:     string;
}

/** 参加コードの文字数 (区切りのハイフンを除く) */
export const PARTICIPANT_CODE_LENGTH = 8;

/** 参加コードに使う文字。読み間違えやすい文字 (0/O, 1/I/L) を除いてある */
export const PARTICIPANT_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** 正規化した参加コードとして正しい形か (文字数と使える文字) */
export function isParticipantCode(code: string): boolean {
  if (code.length !== PARTICIPANT_CODE_LENGTH) return false;
  return [...code].every(c => PARTICIPANT_CODE_ALPHABET.includes(c));
}

/** 入力された参加コードを比べられる形にする (大文字、区切りの空白・ハイフンを除く) */
export function normalizeParticipantCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

/** 参加コードの表示用の形 (4文字ずつハイフンで区切る)。入力はどちらの形でも受け付ける */
export function formatParticipantCode(code: string): string {
  return code.length === PARTICIPANT_CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** 参加コードと、その参加アプリが今繋がっているか */
export interface ParticipantCodeStatus extends ParticipantCodeEntry {
  connected: boolean;
}

/** サーバーで起動するプログラムの種類。'blch' は Blockly CHaser のファイル (中の program.js を動かす) */
export type ProgramType = 'python' | 'bot' | 'blch';

export interface ProcessConfig {
  programType:    ProgramType;
  programPath:    string;
  runtimeCommand: string;
  libPath?:       string;
}

// --- Program library (対戦用プログラムの保存先。lib.pyCHaser 等の import 用ヘルパー
// ("library" = /api/libs 系) とは無関係の別概念) ---

export interface CatalogEntry {
  id:             string;
  displayName:    string;
  programPath:    string;
  programType:    ProgramType;
  runtimeCommand: string;
  uploadedAt:     number;
  demoEnabled:    boolean; // デモモードのランダム対戦候補に含めるか
  /**
   * プログラムのソースから読み取った、そのプログラムが名乗るプレイヤー名
   * (= 対戦画面のスコアバーに出る名前)。大会エディタでプレイヤー名の初期値に使う。
   * ソースに書かれていなければ undefined。
   */
  declaredName?:  string;
}

/** 現在のマップの出どころ。'random' のときだけリセット・リピートで引き直す */
export type MapSourceKind = 'random' | 'catalog' | 'editor';

export interface MapSourceInfo {
  kind:         MapSourceKind;
  /** kind==='catalog' のとき: 選択中のマップライブラリのエントリ */
  catalogId?:   string;
  displayName?: string;
}

export interface MapParams {
  itemNum:  number;
  blockNum: number;
  turnNum:  number;
  mirror:   boolean;
  /** 省略時はバックエンド側で既定サイズ (15×17) を使用する */
  size?:    Point;
}

/**
 * ランダムマップ生成の既定パラメータ。
 *
 * バックエンドの生成関数 (GameSystem.createRandomMap)、ルームの初期マップ (MapManager)、
 * ステートレス生成の HTTP ルート、フロントエンドの入力欄の初期値がそれぞれ同じ数字を
 * 持っていて、片方だけ変えると「設定を送る前と後で盤面が違う」形で食い違う。
 */
export const DEFAULT_MAP_PARAMS: Readonly<Omit<MapParams, 'size'>> = {
  itemNum:  51,
  blockNum: 20,
  turnNum:  100,
  mirror:   true,
};

export interface InlineMapData {
  field:          number[][];
  size:           Point;
  turn:           number;
  teamFirstPoint: [Point, Point];
}

// --- Map library (アップロード/エディタ保存されたマップの永続カタログ。
// プログラムライブラリ (CatalogEntry) と同じグローバル共有の考え方) ---

export interface MapCatalogEntry {
  id:          string;
  displayName: string;
  mapPath:     string;
  uploadedAt:  number;
  size:        Point;
  turn:        number;
  blockCount:  number;
  itemCount:   number;
}

// --- Room / lobby ---

export interface RoomSummary {
  id:        string;
  phase:     ServerPhase;
  ports:     [number, number];
  createdAt: number;
}
