import { MapObject } from '@u15/ws-types';
import type { GameStateSnapshot, Point, ScanInfo } from '@u15/ws-types';
import { easeOutQuad } from './boardLayers';

// 盤面 canvas の、時間で進む演出の状態。canvas には触れず、受け取った snapshot と時刻から
// 「いまどこに何をどれだけ描くか」だけを決める。描画は GameBoardCanvas とレイヤー関数が行う。
//
// 演出の長さは直前の game_state 受信間隔を実測して決める。固定の長さにすると turnDelay 設定や
// CPU/プロセス側の思考時間によっては次のターン更新より長引いてしまうため。

const SAFETY_FACTOR = 0.8; // 実測間隔に掛ける係数 (次のターン更新前に確実に完了させるための余裕)
const MIN_WALK_MS   = 60;
const MAX_WALK_MS   = 260;

// LOOK/SEARCH の探索範囲演出。歩行アニメ (MAX_WALK_MS=260) より長めに出す:
// 観戦者が「どこを調べたか」を認識できる必要があるため、ターン間隔いっぱいまで使う。
const MIN_SCAN_MS = 220;
const MAX_SCAN_MS = 900;

const VEIL_WIPE_MS = 800; // ゲーム終了時にダーク幕が上から消えていくワイプ演出の所要時間

// 決着演出 (敗者の上にブロック / 周囲4マスの強調) のインパクト部分の長さ。
// これが終わったあとも、演出そのものは静止した状態で結果表示中ずっと残り続ける。
const DECISIVE_MS = 500;

interface Timed {
  start:    number;
  duration: number;
}

interface WalkAnim extends Timed {
  from: Point;
  to:   Point;
}

/** ブロックの出現・アイテムの消滅のように、1マスの大きさと濃さが変わる演出 */
interface CellAnim extends Timed {
  x: number;
  y: number;
}

export interface CellAnimState {
  scale: number;
  alpha: number;
}

export interface ScanFx extends Timed {
  info: ScanInfo;
}

/** 開始から now までの進行度 0..1 */
export function progressOf(anim: Timed, now: number): number {
  return Math.min(1, (now - anim.start) / anim.duration);
}

/**
 * セルの演出を進め、終わったものを取り除いた残りと、マスごとの大きさ・濃さを返す。
 * shape は easeOutQuad をかけた進行度から大きさ・濃さを決める。
 */
function stepCellAnims(
  anims: CellAnim[], now: number, shape: (eased: number) => CellAnimState,
): { rest: CellAnim[]; states: Map<string, CellAnimState> } {
  const states = new Map<string, CellAnimState>();
  const rest = anims.filter(a => {
    const ratio = (now - a.start) / a.duration;
    if (ratio >= 1) return false;
    states.set(`${a.x},${a.y}`, shape(easeOutQuad(Math.max(0, ratio))));
    return true;
  });
  return { rest, states };
}

// ブロックは小さく薄い状態から膨らんで現れ (scale: 0.35→1)、アイテムは縮みながら消える (scale: 1→0.6)
const blockPopShape = (e: number): CellAnimState => ({ scale: 0.35 + 0.65 * e, alpha: e });
const itemFadeShape = (e: number): CellAnimState => ({ scale: 1 - 0.4 * e, alpha: 1 - e });

export class BoardAnimation {
  /** プレイヤーを描く位置。歩行中はマスの間の小数になる */
  readonly positions: [Point, Point];
  /** 出現中のブロック ("x,y" → 大きさ・濃さ) */
  blockStates = new Map<string, CellAnimState>();
  /** 消滅中のアイテム。field の上では既に消えている */
  itemStates  = new Map<string, CellAnimState>();
  /** 表示中の探索範囲。プレイヤーごとに最大1件 (同じプレイヤーが連続で探索したときに重ならないように) */
  scans: ScanFx[] = [];
  /** ワイプ解除が終わり、次のゲームが始まるまでダーク幕を描かない */
  veilLifted = false;

  private walks: [WalkAnim | null, WalkAnim | null] = [null, null];
  private blockPops: CellAnim[] = [];
  private itemFades: CellAnim[] = [];
  private wipe: Timed | null = null;
  /** 決着演出の最初のインパクト (リング拡散・ブロックのポップイン)。終わると null に戻る */
  private decisiveImpact: Timed | null = null;

  private prevTargets: [Point, Point] | null = null;
  private prevField: MapObject[][] | null = null;
  private prevTurnCount: number | null = null;
  private lastSnapshotTime: number | null = null;

  constructor(teamPos: readonly [Point, Point]) {
    this.positions = [{ ...teamPos[0] }, { ...teamPos[1] }];
  }

  /**
   * 新しい game_state を受け取る。隣接1マス移動なら歩行を始め、それ以外 (初回配置・リセット・
   * ゲーム開始等のワープ) は即時配置する。前回の field との差分からブロックの出現と
   * アイテムの消滅を、lastScan から探索範囲を拾う。
   */
  receive(snapshot: GameStateSnapshot, now: number): void {
    const { field, size, teamPos } = snapshot;
    let duration     = MIN_WALK_MS;
    let scanDuration = MIN_SCAN_MS;
    if (this.lastSnapshotTime !== null) {
      const interval = now - this.lastSnapshotTime;
      duration     = Math.min(MAX_WALK_MS, Math.max(MIN_WALK_MS, interval * SAFETY_FACTOR));
      scanDuration = Math.min(MAX_SCAN_MS, Math.max(MIN_SCAN_MS, interval * SAFETY_FACTOR));
    }
    this.lastSnapshotTime = now;

    const prevTargets = this.prevTargets;
    for (let t = 0; t < 2; t++) {
      const to = teamPos[t];
      if (!prevTargets) {
        this.positions[t] = { x: to.x, y: to.y };
        this.walks[t] = null;
        continue;
      }
      const from = prevTargets[t];
      const dist = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
      if (dist === 1) {
        this.walks[t] = { from: { ...this.positions[t] }, to: { x: to.x, y: to.y }, start: now, duration };
      } else if (dist > 1) {
        this.positions[t] = { x: to.x, y: to.y };
        this.walks[t] = null;
      }
      // dist === 0: 移動なし、何もしない
    }
    this.prevTargets = [teamPos[0], teamPos[1]];

    // turnCount が増加した (= 新しいゲームが始まってマップが総入れ替えされた) 場合や
    // 初回・サイズ変更時は、差分を演出の対象にせず基準となるフィールドを更新するだけにする
    // (MainWindow.tsx のゲーム切り替え検知と同じ考え方)
    const prevField = this.prevField;
    const isReset =
      prevField === null ||
      prevField.length !== field.length ||
      (this.prevTurnCount !== null && snapshot.turnCount > this.prevTurnCount);

    if (!isReset) {
      for (let r = 0; r < size.y; r++) {
        for (let c = 0; c < size.x; c++) {
          const before = prevField[r]?.[c] ?? MapObject.NOTHING;
          const after  = field[r]?.[c] ?? MapObject.NOTHING;
          if (before === MapObject.NOTHING && after === MapObject.BLOCK) {
            this.blockPops.push({ x: c, y: r, start: now, duration });
          } else if (before === MapObject.ITEM && after !== MapObject.ITEM) {
            this.itemFades.push({ x: c, y: r, start: now, duration });
          }
        }
      }
    }
    // LOOK/SEARCH が行われたターンだけ lastScan が載る。ゲームの切り替え時は破棄する
    if (isReset) {
      this.scans = [];
    } else if (snapshot.lastScan) {
      const info = snapshot.lastScan;
      this.scans = [
        ...this.scans.filter(fx => fx.info.team !== info.team),
        { info, start: now, duration: scanDuration },
      ];
    }

    this.prevField     = field;
    this.prevTurnCount = snapshot.turnCount;
    this.stepCells(now);
  }

  /** ゲーム終了の瞬間。幕が出ていれば上からワイプで解除し始めて true を返す */
  endRound(darkMode: boolean, now: number): boolean {
    if (!darkMode || this.veilLifted) return false;
    this.wipe = { start: now, duration: VEIL_WIPE_MS };
    return true;
  }

  /** 次のゲームが始まった。ダーク幕を通常どおり描く状態に戻す */
  startRound(): void {
    this.wipe = null;
    this.veilLifted = false;
  }

  /**
   * 決着演出が出た (active) / 消えた。出た瞬間にインパクトを始める。探索範囲はダーク幕より後
   * (= 決着演出より後) に描くため、残しておくと決着演出に被るので消す。
   */
  setDecisive(active: boolean, now: number): void {
    this.decisiveImpact = active ? { start: now, duration: DECISIVE_MS } : null;
    if (active) this.scans = [];
  }

  /** ダーク幕の上端がどこまで下がったか 0..1 (0 なら全面を覆う) */
  wipeProgress(now: number): number {
    return this.wipe ? progressOf(this.wipe, now) : 0;
  }

  /** 決着演出のインパクトの進行度 0..1。インパクトが終わったあとは 1 */
  decisiveRatio(now: number): number {
    return this.decisiveImpact ? progressOf(this.decisiveImpact, now) : 1;
  }

  /** 進行中の演出が残っているか */
  isActive(): boolean {
    return !!this.walks[0] || !!this.walks[1] ||
      this.blockPops.length > 0 || this.itemFades.length > 0 || this.scans.length > 0 ||
      this.wipe !== null || this.decisiveImpact !== null;
  }

  /** now まで演出を進め、終わったものを畳む。まだ続く演出があれば true */
  step(now: number): boolean {
    for (let t = 0; t < 2; t++) {
      const walk = this.walks[t];
      if (!walk) continue;
      const ratio = progressOf(walk, now);
      const eased = easeOutQuad(ratio);
      this.positions[t] = {
        x: walk.from.x + (walk.to.x - walk.from.x) * eased,
        y: walk.from.y + (walk.to.y - walk.from.y) * eased,
      };
      if (ratio >= 1) this.walks[t] = null;
    }
    this.stepCells(now);

    if (this.wipe && progressOf(this.wipe, now) >= 1) {
      this.wipe = null;
      this.veilLifted = true;
    }
    // インパクトが終わっても決着演出そのものは呼び出し側が描き続け、静止した最終形として残る
    if (this.decisiveImpact && progressOf(this.decisiveImpact, now) >= 1) {
      this.decisiveImpact = null;
    }
    return this.isActive();
  }

  /** ブロック・アイテム・探索範囲を now まで進める */
  private stepCells(now: number): void {
    const blocks = stepCellAnims(this.blockPops, now, blockPopShape);
    this.blockPops   = blocks.rest;
    this.blockStates = blocks.states;
    const items = stepCellAnims(this.itemFades, now, itemFadeShape);
    this.itemFades  = items.rest;
    this.itemStates = items.states;
    this.scans = this.scans.filter(fx => now - fx.start < fx.duration);
  }
}
