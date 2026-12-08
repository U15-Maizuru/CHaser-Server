import type { ClientStatusPayload } from '@u15/ws-types';

// 枠 (スロット) の状態のバッジの文言。運営画面のセットアップ (TeamSetupPanel) と観戦画面の待機画面
// (SetupWaiting) で同じ言い方にする。待っているもの (プログラム / 接続 / 参加アプリ) は繋ぎ方で違う。

const STATE_LABEL: Record<ClientStatusPayload['state'], string> = {
  waiting:   '接続待ち',
  connected: '接続中...',
  ready:     '準備完了',
};

/** まだ揃っていない枠が何を待っているか */
const WAITING_LABEL: Partial<Record<ClientStatusPayload['type'], string>> = {
  process: 'プログラム待ち',
  tcp:     '接続待ち',
  app:     '参加アプリ待ち',
};

/** 参加アプリは、繋がってからプログラムを選ぶ (呼び出しに答える) まで間がある */
const APP_LABEL: Partial<Record<ClientStatusPayload['state'], string>> = {
  waiting:   '参加アプリ待ち',
  connected: 'プログラム選択中',
};

export function slotStateLabel(client: Pick<ClientStatusPayload, 'type' | 'state'>): string {
  const { type, state } = client;
  return (type === 'app' ? APP_LABEL[state] : undefined)
    ?? (state === 'waiting' ? WAITING_LABEL[type] : undefined)
    ?? STATE_LABEL[state] ?? state;
}
