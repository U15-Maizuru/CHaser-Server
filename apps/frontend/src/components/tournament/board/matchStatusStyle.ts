import type { TournamentMatch } from '@u15/ws-types';
import type { CSSProperties } from 'react';
import {
  COOL_COLOR, GOLD_BASE, HOT_COLOR, TEXT_MUTED, TURN_BASE, WIN_BASE,
} from '../../../ui';

// 試合状態 (TournamentMatch['status']) の日本語ラベルと色。MatchCard (対戦1枚のカード) と
// MatchInfoCard (トーナメント表で対になる2枚のプレイヤーカードの間に挟む対戦カード) の
// どちらも同じ状態を表示するので、ラベル・色はここを唯一の情報源にする。

// **「確定」は結果の確定に使う語なので、対戦前の状態には使わない。** 大会運営には
// 「結果を確定する」「決勝進出者を確定する」があり、ready を「対戦確定」と呼ぶと
// トーナメント表で未実施のカードが済んだように読める (観戦画面にもそのまま出る)。
export const MATCH_STATUS_LABEL: Record<TournamentMatch['status'], string> = {
  pending:          '勝者待ち',
  ready:            '対戦カード決定',
  armed:            '準備完了',
  in_progress:      '対戦中',
  awaiting_confirm: '結果確認',
  done:             '試合終了',
};

export const MATCH_STATUS_COLOR: Record<TournamentMatch['status'], string> = {
  pending:          TEXT_MUTED,
  ready:            TURN_BASE,
  armed:            COOL_COLOR,
  in_progress:      HOT_COLOR,
  awaiting_confirm: GOLD_BASE,
  done:             WIN_BASE,
};

/**
 * 「これから行う試合」の枠を金色に脈打たせる共通アニメーション。MatchCard と PlayerCard の
 * 両方が `<style>{UPCOMING_KEYFRAMES}</style>` として使う。同じ @keyframes 名を2箇所が
 * 独自定義すると、内容がずれたときに気づきにくいのでここに集約する。
 */
export const UPCOMING_KEYFRAMES = `
@keyframes u15-upcoming {
  0%,100% { box-shadow: 0 0 0 2px ${GOLD_BASE}, 0 0 10px 2px rgba(221,170,34,0.35) }
  50%     { box-shadow: 0 0 0 3px ${GOLD_BASE}, 0 0 20px 6px rgba(221,170,34,0.65) }
}`;

// 試合を選べるカード (MatchCard / MatchInfoCard / PlayerCard) の共通の見た目と操作。

export const cardClickable: CSSProperties = { cursor: 'pointer' };

export const cardSelected: CSSProperties = {
  outline: `2px solid ${COOL_COLOR}`, outlineOffset: 1,
};

// 不戦の枠 (片側だけ不在 / 両側とも不在)。参加人数の都合で生じる、表の形を保つためだけの
// 空き枠なので完全に隠す。誰が勝ち上がったかは次の回戦のカードが解決済みの名前で示す。
// position (centeredBracketLayout の計算結果) は style プロップ経由でこの後に上書きされる
// ので、レイアウトの並びは崩れない
export const cardHidden: CSSProperties = {
  opacity: 0,
  pointerEvents: 'none',
};

/** 押せるカードをボタンとして振る舞わせる属性。押せないときは何も付けない */
export function selectableProps(
  clickable: boolean, onSelect: ((matchId: string) => void) | undefined, matchId: string,
) {
  return {
    onClick:  clickable ? () => onSelect!(matchId) : undefined,
    role:     clickable ? 'button' : undefined,
    tabIndex: clickable ? 0 : undefined,
  };
}
