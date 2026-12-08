import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import type { FrontendMessage } from '@u15/ws-types';

// 運営の操作を受け付ける相手の判定。
//
// 8765 (観戦・運営の入口と HTTP) は会場の LAN に開いている。観戦画面を別の PC で開けるように
// するためで、参加者の PC からも届く。運営の画面 (Electron の窓) はすべて運営 PC 自身から
// 127.0.0.1 / localhost で繋ぐので、**接続元が運営 PC かどうか**で運営の操作を分ける。

export type ServerMode = 'local' | 'web';

/** 運営 PC の判定の差し替え口 (テスト用)。省略時は環境変数と isOperatorRequest */
export interface AccessOptions {
  mode?:       ServerMode;
  isOperator?: (req: IncomingMessage) => boolean;
}

export function serverModeFromEnv(): ServerMode {
  return process.env['U15_MODE'] === 'web' ? 'web' : 'local';
}

/** この PC 自身のアドレスか (ループバック、またはこの PC の NIC に付いているアドレス) */
export function isOwnAddress(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
  if (a === '::1' || a.startsWith('127.')) return true;
  // 会場で Wi-Fi に繋ぎ直すとアドレスが変わるので、覚えておかずに毎回調べる
  return Object.values(os.networkInterfaces()).some(list => list?.some(info => info.address === a));
}

/**
 * ブラウザが付ける Origin が運営の画面のものか。
 *
 * 接続元が運営 PC でも、運営 PC のブラウザで開いた**よそのサイト**が localhost:8765 へ
 * 送ってくることがある (WebSocket と multipart の POST は CORS で止まらない)。それを Origin で断る。
 * Origin が無いのはブラウザ以外 (Node など)。'file://' と 'null' は file:// から読む Electron の配布版
 * (WebSocket は 'file://'、fetch は 'null' を付ける)。
 */
export function isOperatorOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === 'file://' || origin === 'null') return true;
  let url: URL;
  try { url = new URL(origin); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  return host === 'localhost' || isOwnAddress(host);
}

export function isOperatorRequest(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  return isOwnAddress(req.socket.remoteAddress) && isOperatorOrigin(Array.isArray(origin) ? origin[0] : origin);
}

/** allow = 処理する / deny = 断って理由を返す */
export type MessageVerdict = 'allow' | 'deny';

export const OPERATOR_ONLY_MESSAGE = 'この操作は運営の PC からだけできます';

export function judgeMessage(mode: ServerMode, operator: boolean, msg: FrontendMessage): MessageVerdict {
  if (operator) return 'allow';
  if (msg.type === 'join_room' || msg.type === 'list_rooms') return 'allow';
  if (mode === 'local') return 'deny';
  // web モード: 部屋の操作は誰でもできる (ロビーで部屋を作った人がその部屋の運営)
  return 'allow';
}

/** 運営 PC 以外からの HTTP を受け付けるか */
export function allowsHttp(mode: ServerMode, operator: boolean, method: string | undefined, pathname: string): boolean {
  if (operator || method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (mode === 'local') return false;
  // web モード: マップはただのデータなので、部屋の利用者も足せる。それ以外の書き換え
  // (プログラム・ライブラリ・音源・リプレイ) は、サーバーでコードが動くか、
  // ほかの部屋とも共有するサーバー全体の持ち物なので、運営 PC だけ
  return pathname === '/api/maps' || pathname.startsWith('/api/maps/');
}
