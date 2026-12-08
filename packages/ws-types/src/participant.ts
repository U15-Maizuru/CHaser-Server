// 参加アプリ (CHaser Client) とサーバーの通信の約束 (約束2)。
//
// **このファイルは単独で読めるように、他のファイルを import しない。** 参加アプリはこのファイルを
// そのまま写して使い、どのコミットから写したかを記録する。変えるときはここを先に直す。
//
// 参加アプリは `PARTICIPANT_WS_PATH` の WebSocket に繋ぎ、JSON のメッセージを1つずつ送り合う。
// 観戦・運営の入口 (`/`) とは別で、ここでは下の `AppToServer` だけを受け付ける。
//
// 1ゲームの流れ:
//   app → hello            server → welcome            (繋いだとき1回)
//   server → call          app → ready                 (呼び出し。運営が始めるまで ready を送り直してよい)
//   server → locked                                    (運営がゲームを始めた。プログラムは確定)
//   server → turn          app → command ('gr')        (自分の番)
//   server → response      app → command ('wu' など)   (周囲の情報。続けて行動を送る)
//   server → response                                  (行動の結果。返事は要らない)
//   ... (turn から繰り返す。response の先頭が 0 ならゲームは終わり)
//   server → result                                    (ゲームの結果)
//
// 大会運営の内部の構造 (回戦・組み合わせ・レーン) はここに出さない。運営の仕組みを変えても、
// この約束を変えずに済むようにするため。

/** 通信の版。互換が壊れたときだけ上げる (アプリの版とは別の番号) */
export const PARTICIPANT_PROTOCOL_VERSION = 1;

/** 参加アプリ専用の WebSocket の入口 */
export const PARTICIPANT_WS_PATH = '/participant';

/** 1つのメッセージの最大の長さ (文字数)。超えたら切断する */
export const PARTICIPANT_MAX_MESSAGE_CHARS = 4096;

/** 先攻 (サーバーのポート 2009 側、COOL) か後攻 (2010 側、HOT) か */
export type ParticipantSide = 'first' | 'second';

/** 使うプログラムの名前とハッシュ。作戦表そのものは送らない */
export interface AppProgram {
  /** 参加者が付けた名前 (ファイル名など)。表示に使う */
  name: string;
  /** プログラムの中身の SHA-256 (16進の小文字)。あとで同じプログラムだったかを確かめるため */
  hash: string;
}

/** 決着の理由 (公式ルールの勝利条件)。fouled は通信の失敗・不正な命令・時間切れ */
export type ResultReason = 'score' | 'trapped' | 'confined' | 'attack' | 'collision' | 'fouled';

export type RejectReason =
  /** 通信の版が合わない */
  | 'version'
  /** 参加コードが違う (発行されていない・取り消された) */
  | 'code'
  /** 同じ参加コードで、すでに繋がっている */
  | 'busy'
  /** 約束に無いメッセージ・長すぎるメッセージ */
  | 'invalid';

// --- 参加アプリ → サーバー ---

export type AppToServer =
  | { type: 'hello'; protocol: number; code: string; app: string }
  /** 呼び出し (`call`) に、使うプログラムを答える。`locked` までは送り直して変えてよい */
  | { type: 'ready'; callId: string; program: AppProgram }
  /** 1手。`gr` / `wu` `wd` `wl` `wr` / `pu` … / `lu` … / `su` … (CHaser の命令コード) */
  | { type: 'command'; callId: string; command: string };

// --- サーバー → 参加アプリ ---

export type ServerToApp =
  /** 参加コードを受け付けた。name は大会・練習会での参加者の名前 */
  | { type: 'welcome'; name: string; protocol: number }
  /** 断った。この後サーバーは切断する */
  | { type: 'rejected'; reason: RejectReason; message: string }
  /**
   * ゲームへの呼び出し。callId はこのゲームだけの識別子。
   * game は試合の何ゲーム目か (0 / 1)。1ゲームで決着する試合では常に 0
   */
  | { type: 'call'; callId: string; game: 0 | 1; side: ParticipantSide; vsBot: boolean }
  /** 呼び出しの取り消し (運営が組み合わせを変えた・中断した) */
  | { type: 'cancel'; callId: string }
  /** 運営がゲームを始めた。これ以降 ready は受け付けない */
  | { type: 'locked'; callId: string; program: AppProgram }
  /** 自分の番。`command` で `gr` を送る */
  | { type: 'turn'; callId: string }
  /** 10個の整数 (先頭 = 継続フラグ、続く9個 = 周囲9マス)。先頭が 0 ならゲームは終わり */
  | { type: 'response'; callId: string; values: number[] }
  /** ゲームの結果。outcome は参加者から見た勝敗、scores は [自分, 相手] のアイテム数 */
  | { type: 'result'; callId: string; outcome: 'win' | 'lose' | 'draw'; reason: ResultReason; scores: [number, number] }
  | { type: 'error'; message: string };

/** 受け取った JSON が AppToServer の形かを確かめる (サーバーは信用しない入力として扱う) */
export function parseAppToServer(raw: string): AppToServer | null {
  if (raw.length > PARTICIPANT_MAX_MESSAGE_CHARS) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Record<string, unknown>;
  const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
  switch (m['type']) {
    case 'hello':
      return typeof m['protocol'] === 'number' && str(m['code'], 64) && str(m['app'], 64)
        ? { type: 'hello', protocol: m['protocol'], code: m['code'], app: m['app'] }
        : null;
    case 'ready': {
      const p = m['program'] as Record<string, unknown> | null | undefined;
      if (!str(m['callId'], 64) || typeof p !== 'object' || p === null) return null;
      if (!str(p['name'], 100) || !str(p['hash'], 64) || !/^[0-9a-f]{64}$/.test(p['hash'])) return null;
      return { type: 'ready', callId: m['callId'], program: { name: p['name'], hash: p['hash'] } };
    }
    case 'command':
      return str(m['callId'], 64) && str(m['command'], 8)
        ? { type: 'command', callId: m['callId'], command: m['command'] }
        : null;
    default:
      return null;
  }
}

// --- 参加の案内のリンク (印刷する紙の QR) ---
//
// `chaser-client://join?address=<サーバーのアドレス>&code=<参加コード>`。参加アプリはこの形式のリンクを
// 開ける (OS に登録する) ので、QR を読み取って開くと、アドレスと参加コードが入った状態で起動する。
// 入力欄にこのリンクを貼り付けても同じ。

export const PARTICIPANT_LINK_SCHEME = 'chaser-client';

export function participantJoinLink(address: string, code: string): string {
  const q = new URLSearchParams({ address, code });
  return `${PARTICIPANT_LINK_SCHEME}://join?${q.toString()}`;
}

/** リンクからアドレスと参加コードを取り出す。この形式でなければ null */
export function parseParticipantJoinLink(text: string): { address: string; code: string } | null {
  const t = text.trim();
  if (!t.toLowerCase().startsWith(`${PARTICIPANT_LINK_SCHEME}://join`)) return null;
  const query = t.slice(t.indexOf('?') + 1);
  if (query === t) return null;
  const q = new URLSearchParams(query);
  const address = q.get('address')?.trim() ?? '';
  const code = q.get('code')?.trim() ?? '';
  return address && code ? { address, code } : null;
}
