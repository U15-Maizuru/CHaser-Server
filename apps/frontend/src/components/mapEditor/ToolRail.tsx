import { useEffect, useRef } from 'react';
import { BG_CARD, BORDER_COLOR, COOL_COLOR, COOL_PALE, RADIUS_SM, TEXT_MUTED, Checkbox } from '../../ui';
import {
  BOARD_COLOR, drawBlockFallback, drawFloorFallback, drawItemFallback, drawPlayerFallback, drawTexture,
} from '../../lib/boardDraw';
import type { Textures } from '../../lib/boardDraw';
import type { Tool } from './editableMap';

// マップエディタの左端に縦に並ぶ道具 (消しゴム / ブロック / アイテム / 開始位置) と対称配置の切り替え。

const TOOLS: Tool[] = ['nothing', 'block', 'item', 'startCool', 'startHot'];

const TOOL_LABELS: Record<Tool, string> = {
  nothing:   '消しゴム',
  block:     'ブロック',
  item:      'アイテム',
  startCool: '開始位置 (COOL)',
  startHot:  '開始位置 (HOT)',
};

const RAIL_ICON = 22;

export interface ToolRailProps {
  tex:         Textures;
  tool:        Tool;
  onTool:      (tool: Tool) => void;
  symmetry:    boolean;
  onSymmetry:  (symmetry: boolean) => void;
}

export function ToolRail({ tex, tool, onTool, symmetry, onSymmetry }: ToolRailProps) {
  return (
    <div style={s.rail}>
      {TOOLS.map(t => (
        <RailToolBtn key={t} active={tool === t} title={TOOL_LABELS[t]} onClick={() => onTool(t)}>
          <RailIcon tex={tex} tool={t} />
        </RailToolBtn>
      ))}
      <hr style={s.railSep} />
      <label style={s.railSym} title="対称配置">
        <Checkbox checked={symmetry} onChange={e => onSymmetry(e.target.checked)} />
        対称
      </label>
    </div>
  );
}

/** 消しゴム/ブロック/アイテム/開始位置を、盤面と同じテクスチャ (無ければ同じフォールバック図形) で描く */
function RailIcon({ tex, tool }: { tex: Textures; tool: Tool }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const S = RAIL_ICON;
    ctx.clearRect(0, 0, S, S);
    switch (tool) {
      case 'nothing':
        if (!drawTexture(ctx, tex, 'Floor', 0, 0, S)) drawFloorFallback(ctx, 0, 0, S);
        break;
      case 'block':
        if (!drawTexture(ctx, tex, 'Block', 0, 0, S)) drawBlockFallback(ctx, 0, 0, S);
        break;
      case 'item':
        if (!drawTexture(ctx, tex, 'Item', 0, 0, S)) drawItemFallback(ctx, 0, 0, S);
        break;
      case 'startCool':
        if (!drawTexture(ctx, tex, 'Cool', 0, 0, S)) drawPlayerFallback(ctx, 0, 0, BOARD_COLOR.cool, S);
        break;
      case 'startHot':
        if (!drawTexture(ctx, tex, 'Hot', 0, 0, S)) drawPlayerFallback(ctx, 0, 0, BOARD_COLOR.hot, S);
        break;
    }
  }, [tex, tool]);
  return <canvas ref={ref} width={RAIL_ICON} height={RAIL_ICON} style={s.railIcon} />;
}

function RailToolBtn({
  active, onClick, title, children,
}: { active: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button
      title={title}
      aria-label={title}
      style={{ ...s.railBtn, ...(active ? s.railBtnActive : {}) }}
      onClick={onClick}
    >{children}</button>
  );
}

const s: Record<string, React.CSSProperties> = {
  rail: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
    padding: '2px 4px', flexShrink: 0,
  },
  railBtn: {
    width: 34, height: 34, border: `1px solid ${BORDER_COLOR}`, borderRadius: RADIUS_SM,
    background: BG_CARD, cursor: 'pointer', padding: 0, overflow: 'hidden',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  railBtnActive: { border: `1px solid ${COOL_COLOR}`, background: COOL_PALE },
  railIcon: { display: 'block', imageRendering: 'pixelated', borderRadius: 4 },
  railSep: { width: '100%', border: 'none', borderTop: `1px solid ${BORDER_COLOR}`, margin: '2px 0' },
  railSym: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
    fontSize: 9, color: TEXT_MUTED, cursor: 'pointer',
  },
};
