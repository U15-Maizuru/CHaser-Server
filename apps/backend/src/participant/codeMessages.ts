import { normalizeParticipantCode, type FrontendMessage, type WsMessage } from '@u15/ws-types';
import type { ParticipantHub } from './ParticipantHub.js';

// 運営画面からの参加コードの操作 (participant_codes_*)。部屋に属さない操作なので、
// どの部屋に入っている運営画面からでも同じ一覧を扱う。結果は運営の画面へ participant_codes で配る。
//
// 発行・取り消しができるのは練習会のコードだけ。大会の参加者のコードは大会データの中にあり、
// 大会を保存するときに付く (tournament/participantCodes.ts)。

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

    case 'participant_codes_issue': {
      // 大会の参加者のコードと重ねない (同じコードが2人を指すと、呼び出し先が決まらない)。
      // 一覧は発行の前に1回だけ作る (コードを1つ作るたびに全大会を引き直さない)
      const taken = new Set(hub.entries().map(e => e.code));
      hub.store.issue(msg.payload.names, code => taken.has(code));
      deps.broadcast(codesMessage(hub));
      return true;
    }

    case 'participant_codes_revoke':
      if (hub.store.revoke(msg.payload.code)) hub.disconnect(normalizeParticipantCode(msg.payload.code));
      deps.broadcast(codesMessage(hub));
      return true;

    default:
      return false;
  }
}
