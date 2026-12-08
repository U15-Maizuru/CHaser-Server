// 大会運営の共有型: 試合グラフ (試合・枠の参照・試合の状態と結果)。
//
// TournamentMatch の `match` は公式用語の「試合」を指し、`SetResult` の set と同じ粒度。
// ブラケット上のノードとして自然な語なのでこちらを使う。
// 回戦・節に `round` を使うと RoundResult.round (ゲーム番号 0|1) と同名で別軸になるため、
// `stage` という別名にしている。

import type { RoundResult } from './protocol.js';
import type { SetResult } from './scoring.js';
import { hasBotStage, type TournamentFormat } from './tournamentDefinition.js';
import { groupLabel } from './tournamentPairing.js';

export type MatchSlotRef =
  | { kind: 'participant'; participantId: string }
  | { kind: 'winner-of';   matchId: string }
  | { kind: 'loser-of';    matchId: string }   // 3位決定戦
  | { kind: 'group-rank';  group: number; rank: number }   // 予選リーグの N 位 (1始まり)
  | { kind: 'bye' };

/**
 * まだ相手が決まっていない枠の表示名 (「Aリーグ 1位」)。
 * 決まりようのある枠 (participant / winner-of など) は null を返す。
 *
 * BOT対戦予選は1グループしかないので「Aリーグ」と名乗る意味が無い。format を渡せば
 * 「予選 1位」になる (省略するとリーグ名を付ける)。
 */
export function slotPlaceholder(ref: MatchSlotRef, format?: TournamentFormat): string | null {
  if (ref.kind !== 'group-rank') return null;
  return format !== undefined && hasBotStage(format)
    ? `予選 ${ref.rank}位`
    : `${groupLabel(ref.group)}リーグ ${ref.rank}位`;
}

export type MatchStatus =
  | 'pending'           // 対戦相手がまだ確定していない
  | 'ready'             // 両者確定。arm できる
  | 'armed'             // スロットへ割り当て済み。運営が「ゲームスタート」を押すのを待っている
  | 'in_progress'       // 対戦中
  | 'awaiting_confirm'  // 全ゲーム終了。運営の確定待ち
  | 'done';             // 確定済み

/** 試合の決着理由。SetResult['decidedBy'] を包含し、運営裁定ぶんを足した別 union */
export type MatchDecidedBy = 'wins' | 'points' | 'walkover' | 'manual';

export interface TournamentMatchResult {
  /** 実施したゲーム (1 or 2)。既存のゲーム結果型をそのまま持つ */
  roundResults: RoundResult[];
  /** computeSetResult() の戻りを丸ごと保持する (改変しない) */
  set:          SetResult | null;
  decidedBy:    MatchDecidedBy;
  /** 勝者の side。両者棄権なら null */
  winnerSide:   0 | 1 | null;
  /** 手動決着の理由 (審判裁定 / 抽選 など) */
  note?:        string;
  /** 全ゲーム終了を検知した時刻 */
  capturedAt:   number;
  /** 運営が確定した時刻 */
  confirmedAt?: number;
}

export interface TournamentMatch {
  id:        string;   // 'R1M1' / 'SF1' / 'FINAL' / 'THIRD' / 'L-D1M2' / 'G1-D1M2'
  stage:     number;   // トーナメント: 回戦 (0始まり)  リーグ: 節 (0始まり)
  label:     string;   // '1回戦 第1試合' / '準決勝' / '3位決定戦' / '第2節 第1試合'
  order:     number;   // 同一 stage 内の表示順 (表の上から下)
  /**
   * 試合番号 (1始まり)。**表示順 (`order`) とは別物。**
   *
   * 決勝トーナメントでは「そのカードの**弱いほうの選手**が弱い順」に振る
   * (8人なら 第1試合=1位-8位、第2試合=2位-7位、…、第4試合=4位-5位)。
   * 実施はこの番号の昇順 = 最も弱い選手を含むカードから。3位決定戦が決勝より先に
   * なるのも、3位決定戦のほうが弱い選手を含むことから自動的に決まる。
   *
   * **ただし「大会開始時に両者が決まっているカード」が先。** 不戦で上がった者どうしの
   * カードと、下の回戦の勝者を待つカードが同じ段に混ざるとき (bye は1回戦にしか無いので
   * 実質2回戦だけ) は前者から番号を振る — そうしないと直前に戦った選手が連戦になる。
   * 番号の付け方は bracket.ts の `matchNumbers` に1箇所だけ置いてある。
   *
   * 省略時は `order + 1` (予選リーグなど、表を持たない形式)。
   */
  no?:       number;
  /**
   * 予選の試合だけが持つ予選グループ番号 (0始まり)。
   * 決勝トーナメントの試合と、予選を持たない形式の試合は undefined。
   *
   * 「その試合がどの順位表に効くか」「group-rank 参照がどの試合に依存するか」
   * 「同点を引き分けのまま確定してよいか」の3つがこの1つで決まる。
   *
   * **bot-then-bracket も group を持つ (常に 0)。** BOT対戦予選を「1グループの予選」として
   * 既存の予選機構 (group-rank / stage のゲタ / 巻き戻しの依存追跡) にそのまま乗せるため。
   */
  group?:    number;
  slotA:     MatchSlotRef;   // side 0 (第1ゲームの COOL = 先攻)
  slotB:     MatchSlotRef;   // side 1 (第1ゲームの HOT  = 後攻)
  resolvedA: string | null;  // 確定した participantId。bye/未確定なら null
  resolvedB: string | null;
  byeA:      boolean;
  byeB:      boolean;
  status:    MatchStatus;
  result?:   TournamentMatchResult;
  /** 同点再試合で運営が選び直したマップ。次の arm で loadMap する */
  rematchMapCatalogId?: string;
  /**
   * 同点によるやり直しで、まだ再試合が行われていない。
   *
   * discardResult が同点の結果を捨てたときだけ立ち、次の captureResult (対戦成立) か
   * clearFrom (別の巻き戻し) で消える。`status` は他の未実施の試合と同じ 'ready' に
   * 戻ってしまうため、これが無いと「同点で再試合になった」ことが表からもう分からない。
   */
  rematchPending?: boolean;
  /**
   * 同点 (winnerSide が null) の結果を、運営が「この結果で確定」で認めた。
   *
   * 決勝トーナメントの同点はそのまま confirmResult できない (再試合するか勝者を指定する
   * 必要がある) が、対戦は終わっているので観客にはスコアと「引き分け」を見せてよい。
   * このフラグが立った時点で armedMatchId はまだ残っているが、対戦表示画面は盤面の
   * 結果画面からトーナメント表へ進めてよい、という合図に使う (DisplayMode.tsx 参照)。
   * discardResult / clearFrom (巻き戻し) で結果ごと消える。
   */
  tieAcknowledged?: boolean;
}

/**
 * 敗者同士の試合 (3位決定戦)。
 *
 * 勝者戦 (決勝) と同じ stage に置かれるが、参照するのは前の stage の敗者なので
 * 依存関係は無く、どちらを先に実施してもよい。実施順は compareByPlayOrder が決める
 * (通常は試合番号で決まり、`no` を持たない形式でだけこの述語が効く)。
 */
export function isConsolationMatch(m: TournamentMatch): boolean {
  return m.slotA.kind === 'loser-of' || m.slotB.kind === 'loser-of';
}

/**
 * **実施順の唯一の定義。** stage → 試合番号 (`no`) の昇順。
 *
 * `no` は「そのカードの弱いほうの選手が弱い順」に振ってある (`bracket.ts` の
 * `matchNumbers`)。**3位決定戦が決勝より先に実施される**のもここで決まる —
 * 3位決定戦のほうが弱い選手を含むので `no` が小さい (THIRD は 0)。
 *
 * **`order` を使わないこと。** それは「同一 stage 内の表示順」で、トーナメント表の
 * 縦の並び (決勝が上・3位決定戦が下) を決めるもの。実施順と表示順は別物。
 *
 * 試合一覧 (運営パネル)・結果CSV・次の試合の選定 (`nextReadyMatch`) は
 * すべてこれを通すこと。**別々に並べ替えを書くと必ずズレる。**
 *
 * `no` を持たない試合 (予選リーグなど、表を持たない形式) は
 * 「敗者戦が先 → order の昇順」に落とす。
 */
export function compareByPlayOrder(a: TournamentMatch, b: TournamentMatch): number {
  if (a.stage !== b.stage) return a.stage - b.stage;
  if (a.no !== undefined && b.no !== undefined) return a.no - b.no;
  const ca = isConsolationMatch(a) ? 0 : 1;
  const cb = isConsolationMatch(b) ? 0 : 1;
  if (ca !== cb) return ca - cb;
  return a.order - b.order;
}
