// 大会運営の共有型: サーバーが運営パネルと観戦画面へ配信する状態と、その表示の指定。

import type { RuleSet } from './protocol.js';
import {
  hasQualifying,
  type MatchRules, type ParticipantConnection, type StageRules, type TournamentFormat,
} from './tournamentDefinition.js';
import type { TournamentMatch } from './tournamentMatch.js';

// --- マップの案内 (運営が観戦画面に映す) ---

/** 大会で使う固定マップ1つと、その使い道 (「準決勝・決勝」「予選 Aリーグ」など) */
export interface TournamentMapUse {
  catalogId: string;
  uses:      string[];
}

/**
 * 運営が観戦画面に映せるマップ。**一度に映すのは1枚だけ** (複数をまとめて見せることはしない)。
 *
 * 毎回ランダム生成のマップは試合を準備するまで決まらないので、映せない (`randomUses` に
 * 使い道だけ載せる)。準備すると待機画面に小さく出る。まだ終わっていない試合だけが対象。
 */
export interface TournamentMapGuide {
  /**
   * 次の試合 (準備中ならその試合、なければ次に実施する試合) のマップ。
   * `catalogId` が null なら毎回ランダムで、まだ決まっていない。次の試合が無ければ next 自体が null
   */
  next:       { matchLabel: string; catalogId: string | null } | null;
  /** 大会で使う固定マップ。同じマップは1つにまとめ、使い道を並べる (実施順) */
  usages:     TournamentMapUse[];
  /** 毎回ランダムで決まる使い道 (映せない) */
  randomUses: string[];
}

// --- 配信ペイロード ---

export interface ResolvedParticipant {
  id:                string;
  name:              string;
  /** 氏名。未入力なら undefined (`ParticipantDef.fullName` を参照) */
  fullName?:         string;
  /** 所属。未入力なら undefined (`ParticipantDef.affiliation` を参照) */
  affiliation?:      string;
  /**
   * 表に出す名前と所属 (大会の `nameDisplay` で決まる。計算は `nameLabelOf` 1か所)。
   * **表は `name` / `affiliation` ではなく `boardLabelOf` を通して読むこと** — 直に読むと
   * 大会の設定が効かない。省略 (古い配信・テストの手組み) なら `name` / `affiliation` をそのまま使う
   */
  displayName?:        string;
  displayAffiliation?: string;
  seed:              number;
  /** プログラムライブラリのエントリ ID。未提出なら null */
  programCatalogId:  string | null;
  /** 内蔵 CPU を使う参加者 */
  builtinCpu:        boolean;
  /** 参加者ごとの繋ぎ方 (`ParticipantDef.connection`)。判定は `participantConnectionOf` を通す */
  connection?:       ParticipantConnection;
  /** 表示用のプログラム名 */
  programName:       string | null;
  /**
   * 運営BOT (bot-then-bracket)。エントリーではないので、順位表・エントリー一覧からは外すこと。
   * 配信ペイロードの participants にだけ現れる。
   */
  isBot?:            boolean;
}

export interface StandingRow {
  participantId: string;
  played:        number;
  wins:          number;
  draws:         number;
  losses:        number;
  /** 勝ち点 (leaguePoints による) */
  points:        number;
  /** 全試合の合計ポイント (競技ルールの「ポイント」) */
  totalPoints:   number;
  /** totalPoints の内訳: アイテムポイント (獲得アイテム数×10) */
  itemPoints:    number;
  /** totalPoints の内訳: 一撃ボーナス */
  strikePoints:  number;
  /** totalPoints の内訳: 総取りボーナス */
  sweepPoints:   number;
  /**
   * 全試合の獲得アイテム数の合計 (素の個数)。交流大会ルールの得点式 (アイテム数×3±残りターン数)
   * の根拠を運営・観客が確認できるよう、ルールセットによらず常に集計する。
   */
  items:          number;
  /** 全試合の残りターン数の合計。交流大会ルールの得点式の根拠を確認するため常に集計する */
  remainingTurns: number;
  rank:          number;
  /** タイブレークを尽くしても並び、同順位になった */
  tied:          boolean;
}

/**
 * BOT対戦予選の勝敗マーク。全参加者が同じ BOT と1試合だけ戦うので、
 * ○ (勝ち) / △ (引き分け) / × (負け) の1文字で足りる。
 * バックエンドの結果CSV出力とフロントエンドの進行画面 (BotStageBoard) の両方が使う —
 * 別々に書くと記号がずれる (実際に一方だけ ● のまま取り残されたことがある)。
 */
export function botResultMark(s: StandingRow): string {
  if (s.played === 0) return '';
  if (s.wins   > 0)   return '○';
  if (s.draws  > 0)   return '△';
  return '×';
}

/**
 * 観戦画面に何を出すか。
 *
 * `'auto'` は進行に追従する。運営が明示的に選んだときだけ固定され、
 * **運営席の画面 (?mode=tournament) の表示とは連動しない** —
 * 観客には見せずに手元だけで先の表を確認したい場面があるため。
 *
 * `'groups'` / `'bracket'` は予選のある形式だけ (予選表 / 決勝表を選ぶ)。
 * 名簿の2つ (`isListDisplayView`) は、大会の流れの中では自動で出ず、運営が任意のタイミングで
 * 出す。試合の間 (待機中) にだけ出て、次の試合を準備すると自動で `'auto'` に戻る
 * (アナウンスと同じ扱い)。
 * - `'participants'` (参加者一覧): **全形式**で選べる
 * - `'qualifiers'` (決勝進出者だけの一覧): 予選のある形式だけ
 *
 * `'opening'` (オープニング) は**全形式**で選べる。名簿と同じく試合の合間にだけ出て、
 * 「この試合を準備」で `'auto'` に戻る (`resetsOnArm`)。名簿と違うのは、
 * **まだ1試合もしていない大会を運営し始めたときだけ自動で出る**こと
 * (バックエンドの bind が初期値にする)。いきなり対戦表を出さず、開幕の演出から入るため。
 * 出た時点では静止画で、運営が「オープニングを流す」を押すと演出が流れる
 * (`TournamentStatePayload.openingStartedAt`)。開会式の進行に合わせて運営が合図するため。
 */
export type TournamentDisplayView =
  'auto' | 'groups' | 'bracket' | 'participants' | 'qualifiers' | 'opening';

/**
 * 観戦画面のトーナメント表の型 (勝ち上がりの表を持つ形式のみ)。
 *
 * - `'auto'`: 進行に合わせる。1回戦の試合が対戦待ちなら、その試合の山と決勝だけ。
 *   準々決勝以降なら準々決勝より前の回戦を落とす
 * - `'whole'`: 全体
 * - `'left'` / `'right'`: 左 / 右のブロック (その山と決勝だけ)。表の左右は表示位置で決まる
 * - `'quarter'`: 準々決勝から決勝まで (それより前の回戦は出さない)。
 *   回戦数が足りない (3回戦以下) ときは全体と同じになる
 *
 * **どの表 (予選表・決勝表・名簿) を出すかを決める `TournamentDisplayView` とは別軸**。
 * 運営席の画面の表示とは連動しない。回戦数が足りず型が成り立たないときは全体を出す。
 */
export type TournamentBracketView = 'auto' | 'whole' | 'left' | 'right' | 'quarter';

/**
 * 観戦画面の予選リーグ表で、どのリーグを出すか (予選リーグが2つ以上あるときのみ)。
 *
 * - `'auto'`: 進行に合わせる。たった今終わった試合のリーグがあればそのリーグだけ、
 *   無ければ全リーグを並べる
 * - `'all'`: 常に全リーグを並べる
 * - 数値: そのリーグ (`GroupStanding.group`) だけ。星取表と順位表 (スコア) を大きく出す
 *
 * **どの表を出すかの `TournamentDisplayView` とは別軸**。運営席の画面の表示とは連動しない。
 */
export type TournamentGroupView = 'auto' | 'all' | number;

/** 表 (予選表 / 決勝表) を運営が固定している指定か。進行に合わせた表示ではない */
export function isTableDisplayView(view: TournamentDisplayView): boolean {
  return view === 'groups' || view === 'bracket';
}

/**
 * その形式で選べる `TournamentDisplayView` か。**選べる指定の唯一の定義** —
 * バックエンドの拒否と、運営パネルの選択肢の出し分けが同じ規則で動く。
 * 参加者一覧はどの形式でも出せる。予選表・決勝表・決勝進出者は予選のある形式だけ。
 */
export function displayViewAvailable(format: TournamentFormat, view: TournamentDisplayView): boolean {
  return view === 'auto' || view === 'participants' || view === 'opening' || hasQualifying(format);
}

/** 名簿 (参加者一覧 / 決勝進出者) を出す指定か。試合の合間だけ出て、試合の準備で解ける */
export function isListDisplayView(view: TournamentDisplayView): boolean {
  return view === 'participants' || view === 'qualifiers';
}

/**
 * 「この試合を準備」で `'auto'` に戻す指定か (名簿とオープニング)。
 * どちらも試合の合間に運営が出すもので、残すと次の試合の待機画面でまた出てしまう。
 * 表の固定 (`isTableDisplayView`) は運営が意図して固定するものなので戻さない
 */
export function resetsOnArm(view: TournamentDisplayView): boolean {
  return isListDisplayView(view) || view === 'opening';
}

/**
 * 自動進行中に、勝ち上がりの試合が同点で終わったときの扱い。
 *
 * - `'pause'`  : 自動進行を止めて運営に返す (再試合か審判裁定かは運営が決める)
 * - `'random'` : 抽選で勝者を決めて、そのまま進める (無人運営向け)
 *
 * 予選リーグの引き分けは正当な結果なので、どちらでも影響しない。
 */
export type AutoPlayTieBreak = 'pause' | 'random';

/**
 * オートプレイ (自動進行) の状態。
 *
 * 運営が押していた「この試合を準備」→「ゲームスタート」→「結果を確定」を
 * バックエンドが順に代行する。**画面が切り替わるたびに数秒ずつ間を置く** —
 * 無人の展示で観客が結果を目で追えるようにするための機能なので、
 * 間を詰めると意味が無くなる (待機時間は AUTO_PLAY_DELAYS_MS)。
 */
export interface TournamentAutoPlay {
  enabled: boolean;
  /** 全試合が終わったら進行状態を作り直して繰り返す (デモモード) */
  loop:    boolean;
  /**
   * 次の試合を準備する前に、観戦画面へアナウンス画面を挟む。
   *
   * 自動進行中は試合ごとに運営が選べないので、**毎試合出すか出さないかの二択**にする
   * (手動運営では「次の試合を準備」か「アナウンス」かを試合ごとに選べる)。
   * 出す文面は手動運営と同じ `AnnouncementState` — 別に持つと運営が2か所を直すことになる。
   */
  announce: boolean;
  /** 勝ち上がりの同点で止まるか、抽選で決めて続けるか */
  tieBreak: AutoPlayTieBreak;
  /**
   * 自動進行が止まった理由。動いている間は null。
   *
   * 完走したとき (loop でない) と、運営の判断が要るとき (勝ち上がりの同点など) の
   * 両方で入る。**自動では決められないことを黙って決めない**ための出口。
   */
  stoppedReason: string | null;
}

/** 予選グループ1つぶんの順位表。bot-then-bracket では全参加者が入った1つだけ */
export interface GroupStanding {
  group:          number;
  /** 'A' / 'B' … */
  label:          string;
  /**
   * このリーグの参加者 (エントリー順 = 選手番号順)。
   * 星取表の行・列はこの並びで固定する — 順位順に並べ替えると試合のたびに行が動く。
   */
  participantIds: string[];
  /** 順位順 */
  standings:      StandingRow[];
}

/**
 * 決勝トーナメントの1枠。「Aリーグ1位」に誰が入るか。
 *
 * 自動判定 (auto) は順位表の位置から必ず決定的に埋まるので、決勝が詰まることはない。
 * 同点で怪しいところには tied / ambiguous の印を立て、運営が manual で差し替えられる。
 */
export interface QualifierSlot {
  group:  number;
  /** 1始まり。順位表の「位置」であって StandingRow.rank (同着で飛ぶ) とは別物 */
  rank:   number;
  /** 順位表から機械的に決めた人。予選が終わっていなければ null */
  autoParticipantId:   string | null;
  /** 運営が差し替えた人。差し替えていなければ null */
  manualParticipantId: string | null;
  /** 実際にこの枠へ入る人 (manual ?? auto) */
  participantId:       string | null;
  /** 順位表でこの順位が同着 */
  tied:      boolean;
  /** 同着が「上がる / 上がらない」の境目をまたいでいる = 運営が決めるべき */
  ambiguous: boolean;
  /** 予選がまだ終わっていない */
  pending:   boolean;
  /** 参加者が足りずこの枠が不戦になる */
  bye:       boolean;
}

/**
 * 決勝進出者の最終決定確認リストの1行 (予選のある形式)。
 *
 * 順位表の上位 `advancePerGroup` 人に、**その最下位と同順位で並んだ人を全員足した**もの。
 * 運営はここから `excluded` を立てて人数を合わせる — 「自動判定を差し替える」(QualifierSlot)
 * より、「多めに出して削る」方が同点の処理として直感的なので、BOT対戦予選ではこちらを使う。
 */
export interface QualifierCandidate {
  participantId: string;
  /** 順位表の順位 (同着で飛ぶ) */
  rank:         number;
  totalPoints:  number;
  /** 同点がどこで割れた/割れなかったのかを運営がその場で読めるよう内訳も配る */
  strikePoints: number;
  itemPoints:   number;
  /** 得点の根拠 (交流大会ルールのアイテム数×3±残りターン数) を確認できるよう、素の値も配る */
  items:          number;
  remainingTurns: number;
  /** 運営が確認リストから削除した。取り消せるよう、行自体はリストに残る */
  excluded:     boolean;
  /** 通過ラインと並び、タイブレークでも決着しなかった = 運営が決めるべき */
  onBorder:     boolean;
}

/**
 * 確認リスト (削除されていない候補) が定員を何人超えているか。0以下なら確定してよい。
 *
 * BOT対戦予選の確定ボタンは「進行」タブの `BotQualifierSection` と、「今やること」の
 * `NextActionCard` の両方に出る (前者は確認リストのすぐそば、後者はまず目に入る導線)。
 * 別々に数えると、片方だけを直したときにボタンの有効・無効がずれる。
 */
export function qualifierOverCount(
  candidates: QualifierCandidate[], advancePerGroup: number,
): number {
  return candidates.filter(c => !c.excluded).length - advancePerGroup;
}

export interface TournamentSummary {
  id:           string;
  name:         string;
  format:       TournamentFormat;
  participants: number;
  /** 参加アプリで繋ぐ参加者の数 (`needsParticipantCode`)。1人以上なら参加コードの画面を出す */
  appParticipants: number;
  /** 確定済みの試合数 / 全試合数 */
  progress:     [number, number];
  /** 現在どの部屋で運営中か */
  boundRoomId:  string | null;
}

/**
 * 対戦を実行する場所。**同時に走らせる試合の数だけ用意する。**
 *
 * lanes[0] が主レーンで、大会を bind したルームそのもの。副レーンは運営が並列数を
 * 指定したときに追加で作られるルームで、BOT対戦予選の予選試合だけを流す
 * (`canRunInSideLane`)。決勝トーナメントは勝ち上がりの依存があり、観客が見る主戦場でも
 * あるので必ず主レーンで1試合ずつ行う。
 */
export interface TournamentLane {
  /** このレーンの対戦を実行しているルーム。観戦画面はここへ join して盤面を受け取る */
  roomId:       string;
  /** 主レーンか (= 大会を bind したルーム) */
  primary:      boolean;
  /** このレーンで準備中・対戦中の試合。空いていれば null */
  armedMatchId: string | null;
}

export interface TournamentStatePayload {
  tournamentId: string;
  name:         string;
  /** 得点計算・勝敗判定のルールセット。対戦画面 (MainWindow/PlayerSidePanel) が
   *  得点の見せ方を出し分けるのに使う。TournamentDefinition.ruleSet の解決済み値 */
  ruleSet:      RuleSet;
  match:        MatchRules;
  stage:        StageRules;
  participants: ResolvedParticipant[];
  matches:      TournamentMatch[];
  /** league のときのみ。予選リーグの順位は groups[].standings 側に入る */
  standings:    StandingRow[] | null;
  /**
   * 予選のある形式のときのみ: 予選グループごとの順位表。
   * bot-then-bracket では要素1つ (全参加者が入った単一グループ)。
   */
  groups:       GroupStanding[] | null;
  /** 予選のある形式のときのみ: 決勝トーナメントの枠と、そこに入る人 */
  qualifiers:   QualifierSlot[] | null;
  /**
   * 予選のある形式のときのみ: 決勝進出者の最終決定確認リスト。
   * 予選が終わるまでは空配列 (順位が決まらないので候補を出しようがない)。
   */
  qualifierCandidates: QualifierCandidate[] | null;
  /**
   * 決勝進出者を運営が確定したか (予選のある形式のみ)。
   *
   * 予選が終わっても自動では決勝へ進まず、ここが true になるまで観戦画面は
   * 予選の最終結果を出し続ける。**予選が終わっていない間は必ず false** なので、
   * 予選の試合を取り消せば確定も自動で外れる。
   */
  qualifiersConfirmed: boolean;
  /** 観戦画面に出すもの (運営が指定。既定は進行に追従する 'auto') */
  displayView:  TournamentDisplayView;
  /**
   * オープニングを流し始めた時刻 (epoch ms)。null の間は静止画 (大会名だけのタイトル画面) で待つ。
   * `displayView` が `'opening'` のときだけ意味を持ち、オープニングを出し直すと null に戻る
   */
  openingStartedAt: number | null;
  /** 観戦画面のトーナメント表の型 (運営が指定。既定は進行に追従する 'auto') */
  bracketView:  TournamentBracketView;
  /** 観戦画面の予選リーグ表で出すリーグ (運営が指定。既定は進行に追従する 'auto') */
  groupView:    TournamentGroupView;
  /** 自動進行 (オートプレイ / デモモード) の状態 */
  autoPlay:     TournamentAutoPlay;
  /**
   * 回戦ごとの実効マップ。定義の MapPlan.bracketStages に運営中の差し替えを重ねた結果で、
   * null は「MapPlan.catalogId に従う」。UI 側で解決順を再現しなくてよい。
   *
   * **index は予選と決勝を通した stage 番号。** MapPlan.bracketStages が決勝T相対なのと違う。
   */
  stageMaps:    (string | null)[];
  /**
   * 3位決定戦の実効マップ。3位決定戦を持たない大会では null。
   *
   * 決勝と同じ stage を共有するため stageMaps だけでは書き分けられない — 個別に
   * 差し替えていなければ、決勝と同じ (= 対応する stageMaps の値) になる。
   */
  thirdPlaceMapId: string | null;
  /**
   * 運営が観戦画面へ映せるマップの案内 (`TournamentMapGuide`)。大会のマップは試合ごとに
   * 決まり方が違う (回戦ごと・リーグごと・3位決定戦だけ別・再試合で差し替え・毎回ランダム)
   * ので、**解決は backend が1か所で行って結果だけを配る** — UI で解決順を再現しない。
   */
  mapGuide:     TournamentMapGuide;
  /**
   * stage ごとの表示名 (index = stage)。「予選 第1節」「準決勝」など。
   * 節数の算出を frontend に二重定義しないよう、backend が試合グラフから組み立てて配る。
   */
  stageLabels:  string[];
  /**
   * 対戦を実行するレーン。並列実行していなければ要素1つ (主レーンだけ)。
   * 観戦画面はこれを見て画面を分割し、各レーンのルームから盤面を受け取る。
   */
  lanes:        TournamentLane[];
  /**
   * 主レーンで準備中・対戦中の試合。
   *
   * **副レーンのぶんは含まない。** 「今の主戦場は何か」を指す値で、待機画面の対戦カード・
   * トーナメント表の強調・得点表示の文脈がこれを見る。全レーンを見たいときは `lanes`。
   */
  armedMatchId: string | null;
  boundRoomId:  string;
  updatedAt:    number;
}

/** 配信された参加者から、表に出す名前と所属を読む (表はここを通すこと) */
export function boardLabelOf(
  p: Pick<ResolvedParticipant, 'name' | 'affiliation' | 'displayName' | 'displayAffiliation'>,
): { name: string; affiliation: string | null } {
  if (p.displayName === undefined) return { name: p.name, affiliation: p.affiliation ?? null };
  return { name: p.displayName, affiliation: p.displayAffiliation ?? null };
}
