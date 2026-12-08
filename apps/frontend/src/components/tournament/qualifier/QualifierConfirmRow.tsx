import { BG_ROOT, TEXT_MUTED, WIN_BASE } from '../../../ui';
import { btnGhost, btnPrimary, confirmRow, hint } from './styles';

// 決勝進出者の確定 / 確定の取り消し。予選が終わってから決勝トーナメントに移るための一手。

export interface QualifierConfirmRowProps {
  /** 閲覧画面に出している予選の呼び名 (「予選リーグ」「BOT対戦予選」) */
  stageName: string;
  confirmed: boolean;
  /** 定員を超えている人数。0 より大きい間は確定できない */
  over?:     number;
  onConfirm: (confirmed: boolean) => void;
}

export function QualifierConfirmRow({ stageName, confirmed, over = 0, onConfirm }: QualifierConfirmRowProps) {
  if (confirmed) {
    return (
      <div style={confirmRow}>
        <span style={confirmedNote}>
          ✓ 確定済み — 閲覧画面は決勝トーナメント表になりました
        </span>
        <button style={btnGhost} onClick={() => onConfirm(false)}>確定を取り消す</button>
      </div>
    );
  }
  return (
    <div style={confirmRow}>
      <span style={{ ...hint, flex: 1, minWidth: 200 }}>
        閲覧画面には<strong>{stageName}の最終結果</strong>を出しています。
        上の決勝進出者でよければ確定してください。確定すると決勝トーナメント表に切り替わり、
        決勝の試合を準備できるようになります。
      </span>
      <button
        style={{ ...btnPrimary, ...(over > 0 ? btnMuted : null) }}
        disabled={over > 0}
        title={over > 0 ? `あと ${over} 名を削ってください` : undefined}
        onClick={() => onConfirm(true)}
      >
        この決勝進出者で確定 ▶
      </button>
    </div>
  );
}

const confirmedNote: React.CSSProperties = {
  fontSize: 12, flexShrink: 0, color: WIN_BASE, flex: 1, minWidth: 180,
};

const btnMuted: React.CSSProperties = {
  background: BG_ROOT, color: TEXT_MUTED, cursor: 'not-allowed',
};
