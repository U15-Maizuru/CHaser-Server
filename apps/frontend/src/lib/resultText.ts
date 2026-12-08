import type { GameEndPayload } from '@u15/ws-types';
import { isBlunder, Reason } from '@u15/ws-types';

// 決着の文言。描画から切り離してテストできるようここに置く。

/**
 * 勝因 (原本の ResultLabel 相当): 決着理由を必ず表示する。
 *
 * 表記は競技ルールの勝利条件に合わせる (TRAPPED = 閉じ込め)。FOULED は競技ルールでは
 * 「中断」だが、フッターのリセットボタン (対戦中は「中断」) と紛れるため画面上は
 * 「通信エラー」と表示する。
 */
export function reasonLabel(reason: Reason): string {
  switch (reason) {
    case Reason.SCORE:     return 'アイテム数';
    case Reason.TRAPPED:   return '閉じ込め';
    case Reason.CONFINED:  return '自縛';
    case Reason.ATTACK:    return 'アタック';
    case Reason.COLLISION: return '衝突';
    case Reason.FOULED:    return '通信エラー';
    default:               return '';
  }
}

/**
 * 決着の文言を「見出し」と「理由」に分けたもの。下端の結果ピルは1行に、観戦画面の決着の帯は
 * 2段 (見出しを大きく) にするので、組み立ての元をここに1つだけ置く。
 *
 * 反則決着 (自縛/衝突/通信エラー) でも敗者視点の LOSE 表記にはせず、常に勝者視点の文言にする
 * (相手の反則で勝った、という言い回し)。winnerName が null なら引き分け。
 */
export function resultLines(gameEnd: GameEndPayload, winnerName: string | null): { headline: string; reason: string } {
  const label = reasonLabel(gameEnd.reason);
  if (winnerName === null) return { headline: '🤝 引き分け', reason: label };
  return {
    headline: `${winnerName} の勝ち！`,
    reason:   isBlunder(gameEnd.reason) ? `相手の反則: ${label}` : label,
  };
}

/** 勝者側にのみ表示する「勝ち」テキスト (1行) */
export function winnerText(gameEnd: GameEndPayload, winnerName: string): string {
  const { headline, reason } = resultLines(gameEnd, winnerName);
  return `${headline} (${reason})`;
}

export function drawText(gameEnd: GameEndPayload): string {
  const { headline, reason } = resultLines(gameEnd, null);
  return `${headline} (${reason})`;
}
