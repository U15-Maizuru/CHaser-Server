import { BaseClient } from '../network/BaseClient.js';
import { Action, type AroundData, MapObject, type Method, Rote, Team } from '../game/types.js';

// 大会の最初に観客へ見せるデモ対戦用の CPU。
//
// 狙いは「中学生が少し工夫して書いたプログラム」くらいの強さ。ランダムウォーク (ComClient) だと
// アイテムを取った直後に自分のブロックで閉じ込められて数ターンで終わり、ゲームの面白さが
// 伝わらない。一方で上手すぎると、そのあとの大会で参加者のプログラムが見劣りする。だから:
//
//   - 参加者と同じく、毎ターン届く 9マスと look/search の結果しか使わない (盤面全体は見ない)
//   - 地図は作らない。覚えるのは「通った回数」「さっき見えた物」「狙っているアイテム」だけ
//   - 最短経路や相手の先読みはしない。1手ごとに、隣の4マスへ点数を付けて選ぶだけ
//
// 2つの性格を持つ。運営が COOL / HOT に別々に置き、違う動きを見せる:
//   慎重派 (careful) … look で前をよく見てアイテムを集める。相手には近づかない
//   積極派 (bold)    … search で遠くまで見て、相手を見つけたら寄っていく。少し危ない取り方もする
//
// どちらも、隣に相手がいればブロックを置く (一撃)。相手の隣で手番を渡す動きはしない
// (次の相手の手番でブロックを置かれる)。

export type DemoStyle = 'careful' | 'bold';

interface StyleRules {
  /** 前を調べる手 */
  scan:          Action.LOOK | Action.SEARCH;
  /** 調べたあと、次に調べるまで歩く手数 */
  scanCooldown:  number;
  /** 相手を見つけたら寄っていくか (false なら離れる) */
  chaseEnemy:    boolean;
  /** 抜け道が見えていないアイテムでも、先が見えていなければ賭けて取るか */
  gambleUnknown: boolean;
  /** 最善でない安全な手を選ぶ確率 (毎回同じ動きにしない) */
  wander:        number;
}

const DEMO_STYLES: Record<DemoStyle, StyleRules> = {
  careful: {
    scan: Action.LOOK, scanCooldown: 3,
    chaseEnemy: false, gambleUnknown: false, wander: 0.08,
  },
  bold: {
    scan: Action.SEARCH, scanCooldown: 5,
    chaseEnemy: true, gambleUnknown: true, wander: 0.12,
  },
};

interface Vec { x: number; y: number }

const DIRS: readonly { rote: Rote; v: Vec }[] = [
  { rote: Rote.UP,    v: { x:  0, y: -1 } },
  { rote: Rote.RIGHT, v: { x:  1, y:  0 } },
  { rote: Rote.DOWN,  v: { x:  0, y:  1 } },
  { rote: Rote.LEFT,  v: { x: -1, y:  0 } },
];

/** 自機中心の 9マス (row-major: 0=左上 … 4=自分 … 8=右下) の添字 */
const at = (dx: number, dy: number) => (dy + 1) * 3 + (dx + 1);
const key = (p: Vec) => `${p.x},${p.y}`;
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const dist = (a: Vec, b: Vec) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const vecOf = (rote: Rote) => DIRS.find(d => d.rote === rote)!.v;
const open = (o: MapObject | undefined) => o === MapObject.NOTHING || o === MapObject.ITEM;

/** 狙ったアイテム・見かけた相手を、この手数より古ければ忘れる */
const TARGET_TTL = 20;
const ENEMY_TTL  = 6;

/**
 * 1手ずつの判断。位置は開始地点を (0,0) とした相対座標で持つ (自分の歩いた量から求まる)。
 * 盤外はアラウンドデータでブロックとして届くので、そこへは歩かない = 位置の推定がずれない。
 */
export class DemoBrain {
  private readonly rules: StyleRules;
  private pos: Vec = { x: 0, y: 0 };
  private heading: Rote;
  private readonly visits = new Map<string, number>();
  /** 最後に見えた中身。抜け道の判定に使うだけで、経路は探さない */
  private readonly seen = new Map<string, MapObject>();
  private target: Vec | null = null;
  private targetAge = 0;
  private enemy: Vec | null = null;
  private enemyAge = 0;
  private sinceScan = 0;
  private last: { action: Action; rote: Rote } | null = null;

  constructor(style: DemoStyle, private readonly rng: () => number = Math.random) {
    this.rules   = DEMO_STYLES[style];
    this.heading = DIRS[Math.floor(rng() * DIRS.length)]!.rote;
    this.visits.set(key(this.pos), 1);
  }

  /** 手番の初めに届く自機中心の 9マスから、次の手を決める */
  decide(around: readonly MapObject[]): { action: Action; rote: Rote } {
    this.targetAge++;
    this.enemyAge++;
    this.record3x3(around);
    if (this.target && (this.targetAge > TARGET_TTL || this.seen.get(key(this.target)) !== MapObject.ITEM)) {
      this.target = null;
    }
    if (this.enemy && this.enemyAge > ENEMY_TTL) this.enemy = null;
    const enemyNow = this.enemyAge === 0 ? this.enemy : null;

    // 隣に相手がいれば、迷わずブロックを置く
    for (const d of DIRS) {
      if (around[at(d.v.x, d.v.y)] === MapObject.TARGET) return this.remember(Action.PUT, d.rote);
    }

    const moves = DIRS.flatMap(d => {
      const score = this.scoreMove(around, d, enemyNow);
      return score === null ? [] : [{ rote: d.rote, ...score }];
    });
    const safe = moves.filter(m => m.safe);
    const pool = safe.length > 0 ? safe : moves;
    if (pool.length === 0) {
      // 4方向とも塞がっている (もう負けている)。何か返すだけ
      return this.remember(Action.PUT, this.heading);
    }

    pool.sort((a, b) => b.score - a.score);
    const best = pool[0]!;
    const choice = this.rng() < this.rules.wander
      ? pool[Math.floor(this.rng() * pool.length)]!
      : best;

    // 目の前にアイテムも狙いも無ければ、ときどき行く先を調べる (1手使う)
    const itemNextToMe = DIRS.some(d => around[at(d.v.x, d.v.y)] === MapObject.ITEM);
    if (!itemNextToMe && !this.target && this.sinceScan >= this.rules.scanCooldown) {
      this.sinceScan = 0;
      return this.remember(this.rules.scan, choice.rote);
    }

    this.sinceScan++;
    const v = vecOf(choice.rote);
    this.pos = add(this.pos, v);
    this.heading = choice.rote;
    this.visits.set(key(this.pos), (this.visits.get(key(this.pos)) ?? 0) + 1);
    if (this.target && dist(this.pos, this.target) === 0) this.target = null;
    return this.remember(Action.WALK, choice.rote);
  }

  /** 行動の結果として届く 9マス (walk なら移動先の周り、look/search なら調べた範囲) を覚える */
  observe(after: readonly MapObject[]): void {
    const last = this.last;
    if (!last) return;
    const v = vecOf(last.rote);
    if (last.action === Action.LOOK) {
      const center = add(this.pos, { x: v.x * 2, y: v.y * 2 });
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) this.see(add(center, { x: dx, y: dy }), after[at(dx, dy)]);
      }
    } else if (last.action === Action.SEARCH) {
      for (let i = 0; i < 9; i++) this.see(add(this.pos, { x: v.x * (i + 1), y: v.y * (i + 1) }), after[i]);
    } else if (last.action === Action.WALK) {
      this.record3x3(after);
    }
  }

  private remember(action: Action, rote: Rote) {
    this.last = { action, rote };
    return this.last;
  }

  private record3x3(around: readonly MapObject[]): void {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        this.see(add(this.pos, { x: dx, y: dy }), around[at(dx, dy)]);
      }
    }
  }

  private see(p: Vec, o: MapObject | undefined): void {
    if (o === undefined) return;
    if (o === MapObject.TARGET) {
      this.enemy = p;
      this.enemyAge = 0;
      // 相手の下のマスの中身は分からないので、覚えている値はそのまま
      return;
    }
    this.seen.set(key(p), o);
    // 見えたアイテムは、今の狙いより近ければ狙いを替える
    if (o === MapObject.ITEM && (!this.target || dist(this.pos, p) < dist(this.pos, this.target))) {
      this.target = p;
      this.targetAge = 0;
    }
  }

  /**
   * 隣のマスへ歩く手の点数。歩けないマスなら null。
   * safe=false は「歩けるが危ない」(相手の隣で手番を渡す / 取ると閉じ込められるアイテム)
   */
  private scoreMove(
    around: readonly MapObject[], d: { rote: Rote; v: Vec }, enemyNow: Vec | null,
  ): { score: number; safe: boolean } | null {
    const cell = around[at(d.v.x, d.v.y)];
    if (!open(cell)) return null;
    const next  = add(this.pos, d.v);
    const isItem = cell === MapObject.ITEM;
    let score = 0;
    let safe  = true;

    // アイテムを取ると、いま立っているマスがブロックになる。取った先に抜け道があるか
    const perp  = { x: d.v.y, y: d.v.x };
    const sides = [at(d.v.x + perp.x, d.v.y + perp.y), at(d.v.x - perp.x, d.v.y - perp.y)]
      .filter(i => open(around[i])).length;
    const beyond = this.seen.get(key(add(next, d.v)));
    if (isItem) {
      score += 10;
      const exits = sides + (open(beyond) ? 1 : 0);
      if (exits === 0) {
        if (beyond === undefined && this.rules.gambleUnknown) score -= 4;
        else safe = false;
      }
    } else if (sides === 0 && beyond === MapObject.BLOCK) {
      score -= 3; // 行き止まり (戻れはするが、無駄足)
    }

    // 相手の隣で手番を渡すと、ブロックを置かれて負ける
    if (enemyNow && dist(next, enemyNow) === 1) safe = false;

    if (d.rote === this.heading) score += 2;
    score -= 1.5 * (this.visits.get(key(next)) ?? 0);
    if (this.target && dist(next, this.target) < dist(this.pos, this.target)) score += 5;
    if (this.enemy) {
      const closer = dist(next, this.enemy) < dist(this.pos, this.enemy);
      if (this.rules.chaseEnemy && closer) score += 4;
      if (!this.rules.chaseEnemy && !closer) score += 3;
    }
    score += this.rng() * 1.5;
    return { score, safe };
  }
}

/** デモ用 CPU のクライアント。中身は DemoBrain。ゲームごとに作り直されるので記憶も毎回まっさら */
export class DemoClient extends BaseClient {
  /**
   * 選手名。性格は観戦画面には出さず、どちらも同じ名前にする (性格の違いは動きで見せる)。
   * 運営が見分けるのはセットアップ画面のスロットの種類 (「デモ (慎重派)」など) のほう
   */
  static readonly DISPLAY_NAME = 'デモ';
  static readonly DISPLAY_IP   = 'ローカル';

  private readonly team:  Team;
  private readonly brain: DemoBrain;

  constructor(slot: 0 | 1, style: DemoStyle) {
    super();
    this.team  = slot === 0 ? Team.COOL : Team.HOT;
    this.brain = new DemoBrain(style);
    this.name  = DemoClient.DISPLAY_NAME;
    this.ip    = DemoClient.DISPLAY_IP;
  }

  startup(): void {
    this.emit('connected');
    this.emit('ready');
  }

  async waitGetReady(): Promise<boolean> {
    return true;
  }

  async waitReturnMethod(around: AroundData): Promise<Method> {
    return { team: this.team, ...this.brain.decide(around.data) };
  }

  async waitEndSharp(around: AroundData): Promise<boolean> {
    this.brain.observe(around.data);
    return true;
  }
}
