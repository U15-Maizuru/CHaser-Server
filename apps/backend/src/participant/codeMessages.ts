import { normalizeParticipantCode, type FrontendMessage, type WsMessage } from '@u15/ws-types';
import type { ParticipantHub } from './ParticipantHub.js';

// 運営画面からの参加コードの操作 (participant_codes_*)。部屋に属さない操作なので、
// どの部屋に入っている運営画面からでも同じ一覧を扱う。結果は運営の画面へ participant_codes で配る。

export interface CodeMessageDeps {
  /** 運営の画面へ配る (参加コードが入るので、観戦の接続には送らない) */
  broadcast:    (msg: WsMessage) => void;
  reply:        (msg: WsMessage) => void;
  sendError:    (message: string) => void;
}

export function codesMessage(hub: ParticipantHub): WsMessage {
  return { type: 'participant_codes', payload: { entries: hub.statuses() } };
}

/** 参加コードの操作なら処理して true。該当しなければ false */
export function handleCodeMessage(hub: ParticipantHub, msg: FrontendMessage, deps: CodeMessageDeps): boolean {
  switch (msg.type) {
    case 'participant_codes_request':
      deps.reply(codesMessage(hub));
      return true;

    case 'participant_codes_issue':
      hub.store.issue(msg.payload.names);
      deps.broadcast(codesMessage(hub));
      return true;

    case 'participant_codes_revoke':
      if (hub.store.revoke(msg.payload.code)) hub.disconnect(normalizeParticipantCode(msg.payload.code));
      deps.broadcast(codesMessage(hub));
      return true;

    default:
      return false;
  }
}
