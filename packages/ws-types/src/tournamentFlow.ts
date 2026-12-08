import type { TournamentMatch } from './tournamentMatch.js';
import type { ResolvedParticipant, TournamentStatePayload } from './tournamentPayload.js';
import { connectsFromOwnPc } from './tournamentDefinition.js';
import { compareByPlayOrder } from './tournamentMatch.js';

// 試合グラフから「今どうなっているか」を読み取る述語。
//
// バックエンドの進行管理・自動進行と、運営パネルの「今やること」が同じ規則で動くよう、
// 判定はすべてここに置く。状態を持たず、試合の配列だけを見る。

/**
 * 不戦の枠か (片側でも不在で、対戦が行われない/行われなかった)。
 *
 * **これは「試合」ではない。** 人数の都合で表の形を保つためだけに存在する枠なので、
 * 運営パネルの試合一覧・完了カウント・試合番号のいずれからも外す。
 * トーナメント表でもカードごと隠している (`MatchInfoCard` / `PlayerCard`)。
 *
 * 一方**結果CSVには残す** — あちらは記録なので「誰が不戦勝で上がったか」は要る。
 */
export function isByeMatch(m: TournamentMatch): boolean {
  return m.byeA || m.byeB;
}

/**
 * 各参加者が**実際に対戦した**試合数。不戦勝 (bye・運営裁定) は数えない。
 *
 * 「消化試合数の少ない人がいるカードを先に」の材料 (`nextReadyMatch`)。
 */
export function playedCountOf(matches: TournamentMatch[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of matches) {
    if (m.status !== 'done' || !m.result || m.result.decidedBy === 'walkover') continue;
    for (const id of [m.resolvedA, m.resolvedB]) {
      if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * 次に実施すべき試合。
 *
 * 1. **回戦順** — 表は下の段から
 * 2. **消化試合数の少ない人がいるカードを先に** — カードの2人のうち少ないほう (`min`) で比較
 * 3. **実施順 (`compareByPlayOrder`) — 試合番号の昇順**
 *
 * 3 は `compareByPlayOrder` に委ねる — 実施順の定義はそこ1箇所だけに置く。
 * 試合番号は「そのカードの**弱いほうの選手**が弱い順」なので、最も弱い選手を含む
 * カードから順に消化することになる (8人なら 1位-8位 → 2位-7位 → 3位-6位 → 4位-5位)。
 * 3位決定戦が決勝より先になるのも同じ規則から出る。
 *
 * **「大会開始時に両者が決まっているカードを先に」も番号の側に入っている** —
 * `nextReadyMatch` に鍵を足していないのはそのため。2 は `min` なので、勝ち上がり待ちの
 * カード (片方が 0 試合、もう片方が 1 試合) と開始時確定のカード (両方 0 試合) は
 * どちらも 0 で並び、決着は 3 に落ちる。
 *
 * 番号は表示位置 (`order`) とは別物なので、**進行は表の上から順とは限らない。**
 *
 * **2 を 3 に任せることはできない。** 番号は「シード上位が勝ち上がる」前提で振ってあり、
 * 実際の消化試合数の偏りとは別の軸。14人の準々決勝は上から 4人/3人/4人/3人 の
 * ブロックになるので、番号だけで決めると遅れている人を追い越す。
 *
 * リーグの試合は `no` を持たないので、組んだ順のまま。
 *
 * **消化試合数の差を1以内に収める規則ではない** — bye がある限り差2は構造的に起きる
 * (差の上界 = 初期位置の差 + 1)。
 */
export function nextReadyMatch(matches: TournamentMatch[]): TournamentMatch | null {
  return nextReadyMatches(matches, 1)[0] ?? null;
}

export interface NextReadyOptions {
  /** 別のレーンが実行中の試合。候補から外す */
  busyIds?: ReadonlySet<string>;
  /** そのレーンで実施してよい試合か。省略すると全て可 */
  canRun?:  (m: TournamentMatch) => boolean;
}

/**
 * 次に実施すべき試合を、実施順に最大 count 件。
 *
 * 並べ方は `nextReadyMatch` と同じ (回戦順 → 消化試合数の少ない人がいるカード →
 * 実施順)。実施順の定義は `compareByPlayOrder` の1箇所だけ、という決まりを保つため、
 * ここも並べ替えを自前で書かずにそれを通す。
 */
export function nextReadyMatches(
  matches: TournamentMatch[], count: number, opts: NextReadyOptions = {},
): TournamentMatch[] {
  const busyIds  = opts.busyIds ?? new Set<string>();
  const played   = playedCountOf(matches);
  const playedOf = (id: string | null) => (id === null ? 0 : played.get(id) ?? 0);
  /** そのカードで最も消化試合数が少ない人の消化数 */
  const behind = (m: TournamentMatch) => Math.min(playedOf(m.resolvedA), playedOf(m.resolvedB));

  return [...matches]
    // 不戦は「試合」ではないので案内しない。開始前 (startedAt が null) の大会では
    // まだ確定していないぶんが 'ready' で残るため、状態ではなく枠の形で弾く
    .filter(m => m.status === 'ready' && !isByeMatch(m) && !busyIds.has(m.id))
    .filter(m => opts.canRun?.(m) ?? true)
    .sort((a, b) => {
      if (a.stage !== b.stage) return a.stage - b.stage;
      const ba = behind(a), bb = behind(b);
      if (ba !== bb) return ba - bb;
      return compareByPlayOrder(a, b);
    })
    .slice(0, Math.max(0, count));
}

// ── 運営が次に押すもの ────────────────────────────────────────────────────────

/**
 * 運営が今やること。状況に対して常に1つだけ定まる。
 *
 * 運営パネルはこれをそのまま1枚のカードに描く。自動進行 (autoPlay.ts) は
 * ServerManager の進行状況も見て代行するので入口が別だが、判定の土台は共有している。
 */
export type OperatorAction =
  /** 対戦が終わった。結果を確認して確定する */
  | { kind: 'confirm';             match: TournamentMatch }
  /** 割り当て済み。フッターの「ゲームスタート」を押す */
  | { kind: 'start';               match: TournamentMatch }
  /** 次の試合を準備する */
  | { kind: 'arm';                 match: TournamentMatch }
  /** 次の試合の出場者にプログラムが割り当たっていない */
  | { kind: 'assign-programs';     match: TournamentMatch; participants: ResolvedParticipant[] }
  /** 全試合が終わった */
  | { kind: 'finished' }
  /** 運営の操作待ち (巻き戻した直後など)。理由をそのまま画面に出す */
  | { kind: 'idle';                reason: string };

/**
 * いずれかのレーンが抱えている試合 id。
 *
 * レーンは大会を bind したルーム1本なので 0〜1個。
 */
export function armedLaneMatchIds(state: TournamentStatePayload): Set<string> {
  return new Set(
    state.lanes.map(l => l.armedMatchId).filter((id): id is string => id !== null),
  );
}

export function nextOperatorAction(state: TournamentStatePayload): OperatorAction {
  const armedIds = armedLaneMatchIds(state);

  // ① 確定待ちが最優先。ここを飛ばすと次の試合を準備してしまう
  const awaiting = state.matches.find(m => m.status === 'awaiting_confirm');
  if (awaiting) return { kind: 'confirm', match: awaiting };

  // ② 準備済みならその試合を始める
  const armed = state.matches.find(m => armedIds.has(m.id));
  if (armed) return { kind: 'start', match: armed };

  // ③ 次の試合を準備する (他のレーンが走らせている試合は候補から外す)
  const next = nextReadyMatches(state.matches, 1, { busyIds: armedIds })[0];
  if (next) {
    const missing = unassignedOf(state, next);
    if (missing.length > 0) return { kind: 'assign-programs', match: next, participants: missing };
    return { kind: 'arm', match: next };
  }

  // ④ 全試合が終わった
  if (state.matches.every(m => m.status === 'done')) return { kind: 'finished' };

  return { kind: 'idle', reason: '実施できる試合がありません' };
}

/** プログラムの割り当てが要るのにまだ無い人 (自分の PC からつないでくる人は割り当てが要らない) */
function needsProgram(state: TournamentStatePayload, p: ResolvedParticipant): boolean {
  return !p.builtinCpu && p.programCatalogId === null && !connectsFromOwnPc(state.match, p);
}

/** その試合の出場者のうち、まだプログラムが決まっていない人 */
export function unassignedOf(
  state: TournamentStatePayload, match: TournamentMatch,
): ResolvedParticipant[] {
  return [match.resolvedA, match.resolvedB]
    .map(id => state.participants.find(p => p.id === id))
    .filter((p): p is ResolvedParticipant => p !== undefined && needsProgram(state, p));
}

/** まだプログラムが決まっていない参加者 */
export function allUnassigned(state: TournamentStatePayload): ResolvedParticipant[] {
  return state.participants.filter(p => needsProgram(state, p));
}

