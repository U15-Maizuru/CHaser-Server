import { useCallback, useEffect, useRef, useState } from 'react';
import { countObj, MapObject } from '@u15/ws-types';
import type { Point } from '@u15/ws-types';
import { useTextures } from '../hooks/useTextures';
import { MAP_SIZES, useMapGenParams } from '../hooks/useMapGenParams';
import {
  BG_ROOT, BG_CARD, BORDER_COLOR, 
  TEXT_SECONDARY, TEXT_MUTED, WIN_BASE, RADIUS_SM,
  Button, Dialog, NumberInput, Select, TextInput,
} from '../ui';
import { generateRandomMap } from '../lib/api';
import {
  
  drawStaticBoard, EDITOR_GRID_COLOR,
} from '../lib/boardDraw';
import { alertDialog, confirmDiscardEdits } from '../lib/nativeDialog';
import { applyTool, cloneEditableMap, emptyField, type EditableMap, type Tool } from './mapEditor/editableMap';
import { ToolRail } from './mapEditor/ToolRail';

interface PanelProps {
  initialMap:      EditableMap;
  /** 既存マップを編集するときの元の名前。省略時 (新規作成) は空欄から始める */
  initialName?:    string;
  theme:           string;
  httpBase:        string;
  /** 省略時は「適用して閉じる」を出さない (対戦設定と無関係にマップ管理から開いたとき) */
  onApply?:        (map: EditableMap) => void;
  /** 成功なら null、失敗なら画面に出すエラーメッセージを返すこと (lib/api.ts の uploadFile と同じ形) */
  onSaveToLibrary: (map: EditableMap, displayName: string) => Promise<string | null>;
  onDownload:      (map: EditableMap, displayName: string) => Promise<string | null>;
  /** 常に無条件で閉じる (確認は Panel 自身が持つ dirty で行う)。呼び出し元で二重に確認しないこと */
  onClose:         () => void;
  onDirtyChange?:  (dirty: boolean) => void;
  /**
   * true: マップ名/保存/DL/閉じるを上部のツールバーに出す (独立ウィンドウ用)。
   * 省略時: サイドパネル下部に出す (モーダル用)。
   */
  topBar?: boolean;
}

const CELL = 28;

/**
 * マップエディタの中身 (盤面・ツールバー・生成パラメータ)。
 *
 * 対戦設定のモーダル (`MapEditorDialog`) とマップ管理の独立ウィンドウ (`MapEditorMode`)
 * の両方から使う。room・対戦設定への依存は一切持たず、`onApply` の有無だけで
 * 「対戦に適用できるか」を切り替える。
 */
export function MapEditorPanel({
  initialMap, initialName, theme, httpBase, onApply, onSaveToLibrary, onDownload, onClose, onDirtyChange,
  topBar = false,
}: PanelProps) {
  const [map,      setMap]      = useState<EditableMap>(() => cloneEditableMap(initialMap));
  const [tool,     setTool]     = useState<Tool>('nothing');
  const [symmetry, setSymmetry] = useState(true);
  const [name,     setName]     = useState(initialName ?? '');
  const [generating, setGenerating] = useState(false);
  const [dirty, setDirtyState] = useState(false);
  // ダウンロードは保存先ダイアログ自体がフィードバックになるので、ここで出すのは
  // ライブラリ保存だけでよい (「ダウンロードしました」は横幅にも入り切らなかった)
  const [saved, setSaved] = useState(false);
  const dragging = useRef(false);
  // 生成パラメータはマップ列の「ランダム生成」と同じものを使う (設定の二重管理を避ける)
  const { params: gen, update: setGen } = useMapGenParams();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tex = useTextures(theme);

  const W = map.size.x * CELL;
  const H = map.size.y * CELL;

  const setDirty = (v: boolean) => { setDirtyState(v); onDirtyChange?.(v); };

  // ライブラリ保存の成功をボタン脇に一瞬だけ出す。「押しても何も起きたか分からない」を防ぐため
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(t);
  }, [saved]);

  // ── Draw ────────────────────────────────────────────────────────────────────
  // 編集中は反転しない (エディタは常に COOL 視点)。マスの当たりを見せるためグリッドを引く。
  const draw = useCallback(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    drawStaticBoard(ctx, {
      field: map.field, size: map.size, teamFirstPoint: map.teamFirstPoint,
      textures: tex, cell: CELL, gridColor: EDITOR_GRID_COLOR,
    });
  }, [map, tex, W, H]);

  useEffect(() => { draw(); }, [draw]);

  // ── Edit ────────────────────────────────────────────────────────────────────
  // ドラッグ中は描画を待たずに移動イベントが続くので、直前の状態 (prev) から書き換える
  const applyToolAt = (px: number, py: number) => {
    const col = Math.floor(px / CELL);
    const row = Math.floor(py / CELL);
    if (col < 0 || col >= map.size.x || row < 0 || row >= map.size.y) return;

    setDirty(true);
    setMap(prev => applyTool(prev, tool, col, row, symmetry) ?? prev);
  };

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    dragging.current = true;
    const rect = canvasRef.current!.getBoundingClientRect();
    applyToolAt(e.clientX - rect.left, e.clientY - rect.top);
  };
  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragging.current) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    applyToolAt(e.clientX - rect.left, e.clientY - rect.top);
  };
  const onMouseUp = () => { dragging.current = false; };

  // ── Random generate ──────────────────────────────────────────────────────
  // 実際の生成アルゴリズムはバックエンド (GameSystem.createRandomMap) 側の一箇所のみに存在させ、
  // フロントエンドはここで再実装しない (挙動の重複・drift を防ぐため)。
  const handleRandom = async () => {
    const sz = MAP_SIZES[gen.sizeIdx] ?? MAP_SIZES[0];
    const size: Point = { x: sz.x, y: sz.y };
    setGenerating(true);
    try {
      const data = await generateRandomMap(httpBase, {
        size, blockNum: gen.blockNum, itemNum: gen.itemNum, turnNum: map.turn, mirror: symmetry,
      });
      if (data) {
        setDirty(true);
        setMap({
          field: data.field as MapObject[][], size: data.size,
          turn: data.turn, teamFirstPoint: data.teamFirstPoint,
        });
      }
    } finally {
      setGenerating(false);
    }
  };

  // ── Clear ─────────────────────────────────────────────────────────────────
  const handleClear = () => {
    setDirty(true);
    setMap(prev => ({ ...prev, field: emptyField(prev.size.x, prev.size.y) }));
  };

  // ── Save / Close ──────────────────────────────────────────────────────────
  const handleApply = () => {
    // 適用は「破棄」ではないので dirty の確認はしない
    onApply?.(map);
    onClose();
  };
  const handleCloseClick = () => {
    if (!confirmDiscardEdits(dirty)) return;
    setDirty(false); // window.close() が beforeunload をもう一度発火させても再確認させない
    onClose();
  };
  // Electron は window.prompt を実装していないため、名前はダイアログ内の入力欄で受け取る
  const trimmedName = name.trim();
  const handleSaveToLibrary = async () => {
    if (!trimmedName) return;
    const error = await onSaveToLibrary(map, trimmedName);
    if (error) { alertDialog(error); return; }
    setDirty(false); // ライブラリに保存した時点で「編集内容が消える」リスクは無くなる
    setSaved(true);
  };
  const handleDownload = async () => {
    if (!trimmedName) return;
    const error = await onDownload(map, trimmedName);
    if (error) alertDialog(error);
    // 成功時は保存先ダイアログ自体がフィードバックになるので、ここでは何も出さない
  };

  const blocks = countObj(map.field, MapObject.BLOCK);
  const items  = countObj(map.field, MapObject.ITEM);

  const nameField = (
    <>
      <TextInput
        value={name}
        onChange={e => setName(e.target.value)}
        placeholder="保存・DL 用の名前"
        style={topBar ? s.topBarInput : undefined}
      />
      <Button size="sm" disabled={!trimmedName} onClick={handleSaveToLibrary} noShrink={topBar}>
        ライブラリに保存
      </Button>
      <Button size="sm" disabled={!trimmedName} onClick={handleDownload} noShrink={topBar}>
        ダウンロード
      </Button>
      {saved && <span style={s.saveStatus}>✓ 保存しました</span>}
    </>
  );

  const rail = (
    <ToolRail tex={tex} tool={tool} onTool={setTool} symmetry={symmetry} onSymmetry={setSymmetry} />
  );

  const canvasArea = (
    <div style={s.canvasWrap}>
      <canvas
        ref={canvasRef}
        width={W} height={H}
        style={s.canvas}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
      />
    </div>
  );

  const sidePanel = (
    <div style={s.side}>
      <Label>フィールドサイズ</Label>
      <Select value={gen.sizeIdx} onChange={e => setGen({ sizeIdx: Number(e.target.value) })}>
        {MAP_SIZES.map((sz, i) => <option key={i} value={i}>{sz.label}</option>)}
      </Select>
      <Button size="sm" onClick={handleRandom} disabled={generating}>
        {generating ? '生成中...' : 'ランダム生成'}
      </Button>
      <span style={s.hint}>サイズはランダム生成でのみ反映されます</span>

      <Divider />

      <Label>ターン数</Label>
      <NumberInput
        min={10} max={500} step={10}
        value={map.turn}
        onChange={e => { setDirty(true); setMap(prev => ({ ...prev, turn: Number(e.target.value) })); }}
      />

      <Divider />

      <Label>オブジェクト数</Label>
      <div style={s.countRow}><span style={s.countLabel}>ブロック</span><span>{blocks}</span></div>
      <div style={s.countRow}><span style={s.countLabel}>アイテム</span><span>{items}</span></div>

      <Divider />

      <Button size="sm" onClick={handleClear}>全消し</Button>

      {!topBar && (
        <>
          <Divider />
          {/* ランダム生成・編集したマップを残す手段。名前が無いと保存先が決まらない */}
          <Label>マップ名</Label>
          {nameField}

          {onApply && (
            <>
              <Divider />
              <Button variant="primary" size="md" onClick={handleApply}>適用して閉じる</Button>
            </>
          )}
          <Button size="sm" onClick={handleCloseClick}>{onApply ? 'キャンセル' : '閉じる'}</Button>
        </>
      )}
    </div>
  );

  if (topBar) {
    return (
      <div style={s.page}>
        <div style={s.topBar}>
          <span style={s.brand}>マップエディタ</span>
          {nameField}
          <Button size="sm" variant="ghost" onClick={handleCloseClick} style={s.topBarClose}>閉じる</Button>
        </div>
        <div style={s.caption}>編集内容は自動保存されません。閉じる前に「ライブラリに保存」してください。</div>
        <div style={s.body}>
          {rail}
          {canvasArea}
          {sidePanel}
        </div>
      </div>
    );
  }

  return (
    <div style={s.body}>
      {rail}
      {canvasArea}
      {sidePanel}
    </div>
  );
}

interface DialogWrapperProps {
  initialMap:      EditableMap;
  initialName?:    string;
  theme:           string;
  httpBase:        string;
  onApply?:        (map: EditableMap) => void;
  onSaveToLibrary: (map: EditableMap, displayName: string) => Promise<string | null>;
  onDownload:      (map: EditableMap, displayName: string) => Promise<string | null>;
  onClose:         () => void;
}

/** 対戦設定から開くモーダル版。中身は {@link MapEditorPanel} を薄く包むだけ */
export function MapEditorDialog({ onClose, ...panelProps }: DialogWrapperProps) {
  const [dirty, setDirty] = useState(false);

  const guardedClose = () => {
    if (!confirmDiscardEdits(dirty)) return;
    onClose();
  };

  return (
    <Dialog title="マップエディタ" onClose={guardedClose} maxHeight="95vh" bodyStyle={s.dialogBody}>
      <MapEditorPanel {...panelProps} onClose={onClose} onDirtyChange={setDirty} />
    </Dialog>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 10, color: TEXT_MUTED, letterSpacing: 1, marginBottom: 4 }}>{children}</div>;
}
function Divider() {
  return <hr style={{ border: 'none', borderTop: `1px solid ${BORDER_COLOR}`, margin: '8px 0' }} />;
}
const s: Record<string, React.CSSProperties> = {
  page: { display: 'flex', flexDirection: 'column', minHeight: '100%', background: BG_ROOT },
  topBar: {
    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
    padding: '10px 14px', borderBottom: `1px solid ${BORDER_COLOR}`, background: BG_CARD,
  },
  brand: { fontSize: 13, fontWeight: 800, marginRight: 4 },
  topBarInput: { width: 220 },
  topBarClose: { marginLeft: 'auto' },
  caption: { padding: '4px 14px 0', fontSize: 10, color: TEXT_MUTED, background: BG_CARD },
  // alignItems 省略時の既定値 stretch だと、サイドバーの方が丈が高いとき canvas の CSS 上の
  // 高さが描画バッファ (width/height 属性) より伸びてしまい、クリック位置の割り出しが縦方向にずれる。
  body: { display: 'flex', alignItems: 'flex-start', gap: 12, padding: 12, background: BG_ROOT },
  canvasWrap: { display: 'flex' },
  canvas: {
    display: 'block', cursor: 'crosshair', imageRendering: 'pixelated',
    border: `1px solid ${BORDER_COLOR}`, borderRadius: RADIUS_SM,
  },
  side:  { display: 'flex', flexDirection: 'column', gap: 6, width: 150, flexShrink: 0 },
  hint: { fontSize: 9, lineHeight: 1.5, color: TEXT_MUTED },
  saveStatus: { fontSize: 10, fontWeight: 700, color: WIN_BASE },
  countRow:   { display: 'flex', justifyContent: 'space-between', fontSize: 12 },
  countLabel: { color: TEXT_SECONDARY },
  dialogBody: { padding: 0 },
};
