import { useEffect, useRef } from 'react';
import { MapObject, VEIL_ALPHA_DEFAULT, VEIL_ALPHA_MIN, VEIL_ALPHA_MAX } from '@u15/ws-types';
import type { GameStateSnapshot, Point } from '@u15/ws-types';
import { useTextures, type TextureKey } from '../hooks/useTextures';
import type { DecisiveEffect } from '../lib/decisiveEffect';
import { BoardAnimation, progressOf, type CellAnimState } from '../lib/boardAnimation';
import {
  BOARD_COLOR, cellMapper, drawTexture,
  drawBlockFallback, drawFloorFallback, drawItemFallback, drawPlayerFallback,
} from '../lib/boardDraw';
import {
  SCAN_FADE_START, drawDecisiveLayer, drawScanLayer, drawVeilLayer, scanAlpha,
} from '../lib/boardLayers';

// 盤面の canvas。床 → オブジェクト → プレイヤー → 決着演出 → ダーク幕 → 探索範囲 の順に重ねる。
// 時間で進む演出の状態は lib/boardAnimation.ts、盤面の上に重ねるレイヤーは lib/boardLayers.ts。

const DEFAULT_CELL = 36;

const COLOR = BOARD_COLOR;

interface Props {
  snapshot: GameStateSnapshot;
  flip?:    boolean;
  theme?:   string;
  cellSize?: number;   // 外部からセルサイズを指定 (省略時は DEFAULT_CELL)
  darkMode?: boolean;  // true: 各プレイヤーの現在地周辺 (3x3) のみ明るく表示し、他は暗く覆う
  /** ダーク幕の濃さ (0-1)。会場のプロジェクタ/照明に合わせて設定から調整する */
  veilAlpha?: number;
  roundEnded?: boolean; // true: ゲームが終了した瞬間にダーク幕を上からワイプで解除する
  /** 決着演出 (全決着理由。勝者の 👑 と敗者の暗転を含む)。null なら何も描かない */
  decisive?: DecisiveEffect | null;
}

interface DrawContext {
  field:     MapObject[][];
  size:      Point;
  textures:  Partial<Record<TextureKey, HTMLImageElement>>;
  darkMode:  boolean;
  veilAlpha: number;
  flip:      boolean;
  CELL:      number;
  W:         number;
  H:         number;
}

export function GameBoardCanvas({
  snapshot, flip = false, theme = 'Jewel', cellSize = DEFAULT_CELL,
  darkMode = false, veilAlpha = VEIL_ALPHA_DEFAULT, roundEnded = false, decisive = null,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textures  = useTextures(theme);
  const { field, size, teamPos } = snapshot;
  const CELL = cellSize;

  const W = size.x * CELL;
  const H = size.y * CELL;

  // 古い localStorage や外部からの指定で範囲外の値が来ても、幕が消える/真っ黒になる事故は避ける
  const veil = Number.isFinite(veilAlpha)
    ? Math.max(VEIL_ALPHA_MIN, Math.min(VEIL_ALPHA_MAX, veilAlpha))
    : VEIL_ALPHA_DEFAULT;

  // rAF ループや複数の effect から常に最新の描画用データを読めるようにしておく
  const drawCtxRef = useRef<DrawContext>({ field, size, textures, darkMode, veilAlpha: veil, flip, CELL, W, H });
  drawCtxRef.current = { field, size, textures, darkMode, veilAlpha: veil, flip, CELL, W, H };

  const animRef = useRef<BoardAnimation | null>(null);
  animRef.current ??= new BoardAnimation(teamPos);
  const rafRef           = useRef<number | null>(null);
  const prevRoundEndedRef = useRef(false);

  // 決着演出の内容。インパクトの進行は BoardAnimation が持ち、内容はここが持ち続けるので、
  // インパクトが終わったあとも静止した状態で残る
  const decisiveRef   = useRef<DecisiveEffect | null>(decisive);
  decisiveRef.current = decisive;

  const drawFrame = (now: number = performance.now()) => {
    const canvas = canvasRef.current;
    const anim   = animRef.current;
    if (!canvas || !anim) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { field, size, textures, darkMode, veilAlpha, flip, CELL, W, H } = drawCtxRef.current;
    const positions = anim.positions;

    ctx.clearRect(0, 0, W, H);

    const { cx, cy } = cellMapper(size, CELL, flip);
    const drawImg = (key: TextureKey, x: number, y: number) =>
      drawTexture(ctx, textures, key, x, y, CELL);
    const drawBlock = (c: number, r: number) => {
      if (!drawImg('Block', cx(c), cy(r))) drawBlockFallback(ctx, cx(c), cy(r), CELL);
    };
    const drawItem = (c: number, r: number) => {
      if (!drawImg('Item', cx(c), cy(r))) drawItemFallback(ctx, cx(c), cy(r), CELL);
    };
    /** マスの中心を基準に大きさと濃さを変えて描く */
    const drawScaled = (c: number, r: number, st: CellAnimState, draw: (c: number, r: number) => void) => {
      const centerX = cx(c) + CELL / 2;
      const centerY = cy(r) + CELL / 2;
      ctx.save();
      ctx.globalAlpha = st.alpha;
      ctx.translate(centerX, centerY);
      ctx.scale(st.scale, st.scale);
      ctx.translate(-centerX, -centerY);
      draw(c, r);
      ctx.restore();
    };

    // レイヤー関数へ渡す共通の描画コンテキスト
    const layerBase = { ctx, cx, cy, CELL, size, positions, drawImg };

    // 1. Floor layer
    for (let r = 0; r < size.y; r++) {
      for (let c = 0; c < size.x; c++) {
        if (!drawImg('Floor', cx(c), cy(r))) drawFloorFallback(ctx, cx(c), cy(r), CELL);
      }
    }

    // 2. Map objects。出現中のブロックは膨らみながら現れる
    for (let r = 0; r < size.y; r++) {
      for (let c = 0; c < size.x; c++) {
        const cell = field[r]?.[c] ?? MapObject.NOTHING;
        if (cell === MapObject.BLOCK) {
          const pop = anim.blockStates.get(`${c},${r}`);
          if (pop) drawScaled(c, r, pop, drawBlock);
          else drawBlock(c, r);
        } else if (cell === MapObject.ITEM) {
          drawItem(c, r);
        }
      }
    }

    // 2b. アイテム取得フェードアウト (既に field 上は消えているが、まだアニメ中のマス)
    for (const [key, state] of anim.itemStates) {
      const [xs, ys] = key.split(',');
      drawScaled(Number(xs), Number(ys), state, drawItem);
    }

    // 3. Players (drawn on top)
    const playerKeys: TextureKey[] = ['Cool', 'Hot'];
    const playerColors             = [COLOR.cool, COLOR.hot];
    for (let t = 0; t < 2; t++) {
      const pos = positions[t];
      if (pos.x >= 0 && pos.y >= 0 && pos.x < size.x && pos.y < size.y) {
        if (!drawImg(playerKeys[t], cx(pos.x), cy(pos.y))) {
          drawPlayerFallback(ctx, cx(pos.x), cy(pos.y), playerColors[t], CELL);
        }
      }
    }

    // 3b. 決着演出
    drawDecisiveLayer(layerBase, decisiveRef.current, anim.decisiveRatio(now));

    // 4. ダークモードの幕。探索したマスは幕を打ち抜く
    const veiled = darkMode && !anim.veilLifted;
    const scans  = anim.scans.map(fx => ({ info: fx.info, ratio: progressOf(fx, now) }));
    if (veiled) {
      maskCanvasRef.current ??= document.createElement('canvas');
      drawVeilLayer(layerBase, {
        maskCanvas: maskCanvasRef.current,
        W, H, veilAlpha,
        wipeProgress: anim.wipeProgress(now),
        scans: scans.map(sc => ({ cells: sc.info.cells, alpha: scanAlpha(sc.ratio, SCAN_FADE_START) })),
      });
    }

    // 5. LOOK/SEARCH の探索範囲 (幕より後に描いて、枠を常に鮮明に出す)
    drawScanLayer(layerBase, scans, veiled);
  };

  // 演出が残っていれば rAF ループを開始する。複数のトリガー (snapshot 受信、ゲーム終了、決着)
  // から呼ばれるため、既に回っている場合は何もしない。
  const startLoopIfNeeded = () => {
    if (rafRef.current !== null || !animRef.current?.isActive()) return;
    const tick = () => {
      const now = performance.now();
      const active = animRef.current?.step(now) ?? false;
      drawFrame(now);
      rafRef.current = active ? requestAnimationFrame(tick) : null;
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  // snapshot (= 新しい game_state) を受信するたびに、演出を拾って描き直す
  useEffect(() => {
    const now = performance.now();
    animRef.current?.receive(snapshot, now);
    drawFrame(now);
    startLoopIfNeeded();
    // snapshot 全体の変化 (= 新しいターンの受信) だけをターン間隔の計測・アニメ判定のトリガーにしたい
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot]);

  // ゲーム終了 (roundEnded: false→true) の瞬間、表示中のダーク幕を上からワイプで解除する。
  // 次のゲームが始まる (roundEnded: true→false) と通常のダーク幕表示に戻す。
  useEffect(() => {
    const wasEnded = prevRoundEndedRef.current;
    prevRoundEndedRef.current = roundEnded;

    if (roundEnded && !wasEnded) {
      if (animRef.current?.endRound(drawCtxRef.current.darkMode, performance.now())) {
        drawFrame();
        startLoopIfNeeded();
      }
    } else if (!roundEnded && wasEnded) {
      animRef.current?.startRound();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundEnded]);

  // 決着した瞬間 (decisive: null→非null) にインパクト演出を開始する。演出が終わっても
  // decisive が残っている限り盤面には表示され続け、次のゲーム開始/リセットで decisive が
  // null に戻ると消える (= フッターの結果ピルとまったく同じライフサイクル)。
  useEffect(() => {
    animRef.current?.setDecisive(decisive !== null, performance.now());
    drawFrame();
    startLoopIfNeeded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decisive]);

  // ターン間隔の計測やアニメーション状態とは無関係な見た目の変化 (テーマ・盤面サイズ・反転・
  // ダークモード・幕の濃さ) は、現在の補間位置のまま即座に再描画する。幕の濃さは設定を
  // 操作しながら会場の見え方を確かめるため、ターンが進まなくても即反映される必要がある
  useEffect(() => {
    drawFrame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip, darkMode, veil, textures, CELL, W, H]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={W}
      height={H}
      style={{ display: 'block', imageRendering: 'pixelated' }}
    />
  );
}
