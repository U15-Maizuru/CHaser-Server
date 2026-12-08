import { useState } from 'react';
import type { ParticipantCodeStatus } from '@u15/ws-types';
import {
  BG_CARD, ConnectionDot, FONT_NUM, RADIUS_PILL, RADIUS_SM, STATE_READY, TEXT_SECONDARY, WARN_PALE, WARN_TEXT,
} from '../../../ui';

// 参加アプリが繋がっているかの要約 (運営中の「進行」タブの上)。
//
// 運営が知りたいのは「何人そろったか」と「誰がまだか」なので、繋がっている人の名前は出さない。
//   全員そろっている … 目立たない1行
//   欠けている       … 見出しの行 (何人中何人) と、まだの人の名札の行。多ければ数人ぶんだけ出して残りは畳む
//                      まだの人数は「N / M人」から読めるので、名札の行では繰り返さない
// コードの確認・印刷と、受付での一人ずつの確認は「大会」タブの「参加コード...」が受け持つ。

/** 畳んでいるときに出す名札の数。これより多いと「+N人」にまとめる */
const SHOWN = 6;

export function AppConnectionStrip({ tournamentId, statuses }: {
  tournamentId: string;
  /** 運営画面へ配られる参加コードの一覧 (全大会と練習会のぶん) */
  statuses:     ParticipantCodeStatus[];
}) {
  const [open, setOpen] = useState(false);
  const mine = statuses.filter(c => c.tournamentId === tournamentId);
  if (mine.length === 0) return null;

  const missing = mine.filter(c => !c.connected);
  const total   = mine.length;

  if (missing.length === 0) {
    return (
      <div style={s.ok} data-testid="app-connection" data-missing={0}>
        <ConnectionDot connected size={8} />
        <span>参加アプリ</span>
        <span style={s.okCount}>{total}人すべて接続</span>
      </div>
    );
  }

  const folded = !open && missing.length > SHOWN;
  const shown  = folded ? missing.slice(0, SHOWN) : missing;
  return (
    <div style={s.warn} data-testid="app-connection" data-missing={missing.length}>
      <div style={s.head}>
        <span style={s.title}>参加アプリの接続</span>
        <span style={s.count}>
          <b style={s.num}>{total - missing.length}</b> / {total}人
        </span>
        {/* 広げた一覧は内側でスクロールするので、畳むボタンは一覧の末尾ではなく見出しに置く */}
        {open && missing.length > SHOWN && (
          <button type="button" style={{ ...s.more, marginLeft: 'auto' }} onClick={() => setOpen(false)}>畳む</button>
        )}
      </div>
      {/* 並べるのはまだの人だけ。名札に接続の丸を付けると「全員の一覧に印を付けた」ように読めるので付けない */}
      <div style={{ ...s.tags, ...(folded ? null : s.tagsOpen) }}>
        <span style={s.tagsLabel}>未接続</span>
        {shown.map(c => (
          <span key={c.code} style={s.tag} title={c.name}>{c.name}</span>
        ))}
        {folded && (
          <button type="button" style={s.more} onClick={() => setOpen(true)}>+{missing.length - SHOWN}人</button>
        )}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  ok: {
    display: 'flex', alignItems: 'center', gap: 6,
    fontSize: 12, color: TEXT_SECONDARY, padding: '4px 10px',
  },
  okCount: { color: STATE_READY, fontWeight: 700 },
  warn: {
    display: 'flex', flexDirection: 'column', gap: 6,
    padding: '8px 10px', borderRadius: RADIUS_SM,
    background: WARN_PALE, border: '1px solid rgba(138,109,31,0.18)', color: WARN_TEXT,
  },
  head:  { display: 'flex', alignItems: 'baseline', gap: 10, fontSize: 12 },
  title: { fontWeight: 700 },
  count: { fontSize: 12 },
  num:   { fontFamily: FONT_NUM, fontSize: 15 },
  tags:  { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  // 参加者が数十人いて多くがまだのときでも、広げた一覧で下の試合の一覧を押し出しすぎないように (5行ほどで内側をスクロール。
  // 6行目の頭が覗く高さにして、続きがあることを見せる)
  tagsOpen: { maxHeight: 142, overflowY: 'auto' },
  tagsLabel: { fontSize: 11, fontWeight: 700, marginRight: 4 },
  tag: {
    // inline-flex だと text-overflow が効かない (中身が匿名のフレックス項目になる)
    display: 'inline-block', lineHeight: '18px',
    padding: '2px 9px', borderRadius: RADIUS_PILL, background: BG_CARD,
    border: '1px solid rgba(138,109,31,0.25)', fontSize: 12, color: WARN_TEXT, whiteSpace: 'nowrap',
    // 帯より長い名前は末尾を「…」にする (全文は title で見える)
    maxWidth: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', boxSizing: 'border-box',
  },
  more: {
    padding: '2px 9px', borderRadius: RADIUS_PILL, border: '1px dashed rgba(138,109,31,0.4)',
    background: 'transparent', color: WARN_TEXT, fontSize: 12, cursor: 'pointer',
  },
};
