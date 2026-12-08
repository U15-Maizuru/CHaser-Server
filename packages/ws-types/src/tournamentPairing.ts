// 大会運営の共有型: 組み合わせの配置 (純関数)。
//
// 試合グラフの組み立て本体は apps/backend/src/tournament/bracket.ts にあるが、
// 「1回戦をどう並べるか」の規則だけはここに置いて frontend と共有する。
// 大会データ作成 UI の組み合わせ編集が、サーバーが自動生成するのと寸分違わぬ並びを
// 初期値として見せる必要があるため (二重定義するとズレて必ず事故になる)。

/**
 * 標準シード順の位置並び。order(1)=[1], order(2n)=interleave(order(n), 2n+1-order(n))。
 * size=8 なら [1,8,4,5,2,7,3,6] — 第1シードと第2シードが決勝まで当たらない配置になる。
 */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    const next: number[] = [];
    for (const s of order) next.push(s, n + 1 - s);
    order = next;
  }
  return order;
}

/** カードの順だけを反転する。カードの中 (先攻・後攻) は動かさない */
function reverseCards<T>(slots: T[]): T[] {
  const out: T[] = [];
  for (let i = slots.length - 2; i >= 0; i -= 2) out.push(slots[i]!, slots[i + 1]!);
  return out;
}

/**
 * 1回戦の並びを、中央収束型のトーナメント表に描くとおりの順 (どのブロックも上から下) に直す。
 *
 * **向かい合うブロック同士は線対称ではなく点対称** (180°回転)。第1シードが左上なら
 * 第2シードは右上ではなく右下に来る。**これは最上位の左右だけでなく、その下の
 * サブブロック同士にも再帰的に効く** — 各ブロックの中でも、上のサブブロックは
 * 一番強いシードが上に、下のサブブロックは一番強いシードが下に来る。
 *
 * `seedOrder` が返すのは線対称の並びなので、各ブロックの下半分のカードの順を
 * 再帰的に反転する。反転はそのブロックの中の鏡像でしかないので、
 * **誰と誰が当たるかは一切変わらない** (カードの対 (0,1)(2,3)… は反転しても同じ
 * 組み合わせのまま入れ替わるだけ)。動くのは表の中での位置と試合番号だけ。
 *
 * これを通したあとの配列は「表の上から下」そのものなので、バランス取り
 * (`balanceBracketHalves`) はどのブロックでも「配列の前半 = 表示上の上」として
 * 同じ規則で書ける。
 */
export function pointSymmetricBracketOrder<T>(slots: T[]): T[] {
  const half = slots.length / 2;
  // 2枠 = 1カード。回転しても自分自身なので、ここで止める
  if (slots.length < 4 || !Number.isInteger(half)) return slots;
  const upper = pointSymmetricBracketOrder(slots.slice(0, half));
  const lower = pointSymmetricBracketOrder(slots.slice(half));
  return [...upper, ...reverseCards(lower)];
}

/**
 * 1回戦の並びのバランスを取る。**ブロックごとに再帰的に**、実参加者が少ないほうを
 * 後ろへ回す。`pointSymmetricBracketOrder` を通した並びでは配列の順 = 表の上から下
 * なので、「後ろ」は表の右山・同じ山の中なら下にあたる。
 *
 * 標準シード順は bye を上位シードの対面へ入れるため、bye の数によっては表の左半分だけが
 * 1人少なくなる (7人なら 左3/右4、3人なら 左1/右2)。表は左山から順に実施するので、
 * 空いているほうを先に消化する形になって見た目にも進行にも締まりがない。同じことが
 * 山の中の小ブロックでも起きるので、最上位だけでなく各階層で揃える。
 *
 * 入れ替えは**そのブロック内の鏡像**なので、誰と誰が当たるかは一切変わらない。
 * シード配置の性質 (第1シードと第2シードが決勝まで当たらない、bye は上位シードから得る) は
 * 完全に保たれ、上の階層から見た人数も変わらない — 動くのは表の中での位置と試合番号だけ。
 *
 * **運営が手で組んだ並び (`TournamentDefinition.bracket.slots`) には適用しないこと** —
 * 実行委員会が決めた組み合わせを勝手に鏡像にすることになる。
 */
export function balanceBracketHalves<T>(slots: T[], isEmpty: (slot: T) => boolean): T[] {
  const half = slots.length / 2;
  // 2枠 = 1カード。この中の入れ替えは先攻・後攻の話なのでここでは触らない
  if (slots.length < 4 || !Number.isInteger(half)) return slots;

  // 先に各ブロックの中を整える。中を鏡像にしても人数は変わらないので、
  // このブロックの左右判定は後から行っても結果は同じ
  const left  = balanceBracketHalves(slots.slice(0, half), isEmpty);
  const right = balanceBracketHalves(slots.slice(half), isEmpty);

  const filled = (list: T[]) => list.filter(s => !isEmpty(s)).length;
  return filled(left) < filled(right) ? [...right, ...left] : [...left, ...right];
}

/** 参加者数を収める最小の2の冪。これにより bye 同士のカードが構造的に発生しない */
export function bracketSizeFor(n: number): number {
  let size = 1;
  while (size < n) size *= 2;
  return Math.max(size, 1);
}

/** 回戦の数 (= 決勝までの stage 数)。size=8 なら 3 (1回戦・準決勝・決勝) */
export function stageCountFor(participantCount: number): number {
  const size = bracketSizeFor(participantCount);
  return size < 2 ? 0 : Math.log2(size);
}

/**
 * 回戦の名前。後ろから数えて決勝・準決勝・準々決勝、それ以前は「N回戦」。
 *
 * 試合グラフの組み立て (backend/tournament/bracket.ts) と、大会データ作成 UI の
 * 「回戦ごとのマップ」欄が同じ名前を出す必要があるのでここに置く。
 */
export function stageLabel(stage: number, totalStages: number): string {
  const fromLast = totalStages - 1 - stage;
  if (fromLast === 0) return '決勝';
  if (fromLast === 1) return '準決勝';
  if (fromLast === 2) return '準々決勝';
  return `${stage + 1}回戦`;
}

// --- 予選リーグの振り分け (純関数) ---
//
// seedOrder と同じ理由でここに置く。大会データ作成 UI が「自動で振り分け直す」で見せる並びは、
// サーバーが tournament.json の group 省略時に作るのと寸分違わぬものでなければならない。

/** 予選リーグの名前。0 → 'A', 1 → 'B' … 26個を超えたら 'AA' のように桁を増やす */
export function groupLabel(group: number): string {
  let n = Math.max(0, Math.trunc(group));
  let s = '';
  for (;;) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
    if (n < 0) return s;
  }
}

/**
 * 選手番号順に蛇行 (snake) 配分する。返り値の index = 選手番号-1、値 = リーグ番号。
 *
 * 4人2リーグなら [A, B, B, A] — 端から順に折り返すことで、強い順に並んでいる名簿を
 * そのまま流し込んでも上位がどちらか一方のリーグへ偏らない。
 *
 * **人数が割り切れないときは前のリーグを多くする。** 蛇行の順番だけで決めると
 * 5人3リーグで [A,B,C,C,B] = 1人/2人/2人 のように後ろが多くなることがあるため、
 * 先に各リーグの定員 (前から順に1人ずつ多く配る) を決めておき、蛇行で当たった
 * リーグが定員に達していたら、まだ空きのある一番前のリーグへ回す。
 */
export function autoGroupAssign(count: number, groupCount: number): number[] {
  const g = Math.max(1, Math.trunc(groupCount));
  const n = Math.max(0, count);

  // 定員: 余りは前のリーグから1人ずつ
  const capacity = Array.from({ length: g }, (_, k) =>
    Math.floor(n / g) + (k < n % g ? 1 : 0));
  const filled = new Array<number>(g).fill(0);

  return Array.from({ length: n }, (_, i) => {
    const cycle = Math.floor(i / g);
    const pos   = i % g;
    const snake = cycle % 2 === 0 ? pos : g - 1 - pos;

    const target = filled[snake]! < capacity[snake]!
      ? snake
      : filled.findIndex((c, k) => c < capacity[k]!);
    filled[target]!++;
    return target;
  });
}
