import { useState } from 'react';
import type {
  ParticipantCodeStatus, TournamentFormat, TournamentStatePayload, TournamentSummary,
} from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { alertDialog, confirmDialog } from '../../../lib/nativeDialog';
import { deleteTournament } from '../../../lib/api';
import { LibraryBrowser } from '../../LibraryBrowser';
import { TournamentEditorDialog } from '../editor/TournamentEditorDialog';
import { DataExportDialog } from './DataExportDialog';
import { ResultExportDialog } from './ResultExportDialog';
import { TournamentCodesDialog } from './TournamentCodesDialog';
import {
  BG_ROOT, BORDER_COLOR, FONT_NUM, TEXT_MUTED, TEXT_PRIMARY, TEXT_SECONDARY, WIN_BASE,
  Button, ButtonLabel, Callout, Hint, Section,
} from '../../../ui';

// 運営する大会を選ぶ・作る・書き出す。bind の前後どちらでも使う。
//
// **大会の行にいつも出すのは「運営開始 / 運営を終了」だけ。** 当日いちばん押すボタンで、
// ほかの操作 (編集・参加コード・結果・大会データ・削除) を並べると行が埋まり、押し間違えも増える。
// 行を押すと、その大会の操作が性質ごとの組 (準備 / 書き出し) に分かれて広がる。
// 広がるのは一度に1行だけ。削除は組の外の右下に置き、いちばん奥にする。

const FORMAT_LABEL: Record<TournamentFormat, string> = {
  'single-elimination': 'トーナメント',
  'league':             'リーグ',
  'group-then-bracket': '予選リーグ + 決勝トーナメント',
  'bot-then-bracket':   'BOT対戦予選 + 決勝トーナメント',
};

export interface LibraryTabProps {
  state:      TournamentStatePayload | null;
  summaries:  TournamentSummary[];
  scanErrors: { id: string; message: string }[];
  httpBase:   string;
  commands:   TournamentCommands;
  refresh:    () => Promise<void>;
  /** 参加コードの画面に要るもの (接続状況と案内するアドレス)。無ければ「参加コード...」を出さない */
  appCodes?:  { statuses: ParticipantCodeStatus[]; address: string };
}

export function LibraryTab({
  state, summaries, scanErrors, httpBase, commands, refresh, appCodes,
}: LibraryTabProps) {
  /** ファイルの取り込み中 */
  const [busy, setBusy] = useState(false);
  /** 作成・編集ダイアログ。'new' なら新規、大会 id なら編集 */
  const [editing, setEditing] = useState<string | null>(null);
  /** 操作を広げている大会の行 */
  const [openId, setOpenId] = useState<string | null>(null);
  /** 開いているダイアログと、その大会の id (一覧の更新に追従させるため、要約そのものは持たない) */
  const [dialog, setDialog] = useState<{ kind: 'data' | 'result' | 'codes'; id: string } | null>(null);
  const dialogTarget = dialog ? summaries.find(t => t.id === dialog.id) ?? null : null;

  const upload = async (file: File) => {
    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res  = await fetch(`${httpBase}/api/tournament/upload`, { method: 'POST', body: fd });
      const body = await res.json() as { error?: string };
      if (body.error) alertDialog(`取り込みに失敗しました:\n${body.error}`);
      commands.rescan();
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (t: TournamentSummary) => {
    // 上書き保存すると進行状態を作り直すので、実施済みの試合があれば断りを入れる
    if (t.progress[0] > 0 && !confirmDialog(
      `「${t.name}」は ${t.progress[0]} 試合が確定済みです。\n`
      + '編集して上書き保存すると、進行状態は最初からやり直しになります。続けますか？')) {
      return;
    }
    setEditing(t.id);
  };

  const handleDelete = (t: TournamentSummary) => {
    const ok = confirmDialog(
      `「${t.name}」をライブラリから削除します。\n`
      + '進行状態・参加プログラムを含めて完全に削除され、元に戻せません。よろしいですか？',
    );
    if (!ok) return;
    void deleteTournament(httpBase, t.id).then(refresh);
  };

  return (
    <>
      <Section
        title="大会データ"
        actions={
          <>
            <Button size="sm" variant="accent" onClick={() => setEditing('new')}>+ 新規作成</Button>
            <Button size="sm" onClick={() => { commands.rescan(); void refresh(); }}>再スキャン</Button>
            <ButtonLabel size="sm" style={{ cursor: busy ? 'wait' : 'pointer' }}>
              {busy ? '取り込み中…' : 'ファイルを読み込む'}
              <input
                type="file" accept=".zip,.json" style={{ display: 'none' }} disabled={busy}
                onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }}
              />
            </ButtonLabel>
          </>
        }
      >
        {/* 長い1段落だと当日に読まれない。することごとに1行にして、詳しい話はマニュアル (14章) に任せる */}
        <Hint>
          <span style={s.howto}>作る … [+ 新規作成]、または .zip / .json を[ファイルを読み込む]</span>
          <span style={s.howto}>そのほか … 大会の行を押すと、編集・参加コード・書き出し・削除</span>
        </Hint>

        {scanErrors.map(e => (
          <Callout key={e.id} tone="warn">{e.id}: {e.message}</Callout>
        ))}

        <LibraryBrowser
          entries={summaries.map(t => ({ ...t, displayName: t.name }))}
          placeholder="大会名で検索"
          emptyText="大会データがありません"
        >
          {t => {
            const active    = state?.tournamentId === t.id;
            // この部屋で既に別の大会を運営中なら、bind すると必ず断られる —
            // 断られてから気づかせるのではなく、ボタンの時点で押せなくしておく
            const roomBusy  = !!state && !active;
            const open      = openId === t.id;
            const running   = !!t.boundRoomId;
            return (
              <div key={t.id} style={{ ...s.row, ...(open ? s.rowOpen : null) }} data-testid="tournament-row">
                <div style={s.rowHead}>
                  <button
                    type="button" style={s.toggle} aria-expanded={open}
                    title={open ? '操作を畳む' : 'この大会の操作を出す'}
                    onClick={() => setOpenId(open ? null : t.id)}
                  >
                    <span style={s.caret}>{open ? '▾' : '▸'}</span>
                    <span style={s.rowText}>
                      <span style={s.nameLine}>
                        <span style={s.name} title={t.name}>{t.name}</span>
                        {active
                          ? <span style={s.badgeActive}>運営中</span>
                          : running && <span style={s.badgeElsewhere}>別の部屋で運営中</span>}
                      </span>
                      <span style={s.meta}>
                        {FORMAT_LABEL[t.format]} ・ {t.participants}人 ・ {t.progress[0]}/{t.progress[1]} 試合完了
                      </span>
                    </span>
                  </button>
                  {active ? (
                    <Button size="sm" variant="danger" noShrink onClick={commands.unbind}>
                      運営を終了
                    </Button>
                  ) : (
                    <Button
                      size="sm" variant="accent" noShrink
                      disabled={roomBusy || running}
                      title={
                        roomBusy ? '先にいまの大会の運営を終了してください'
                          : running ? '別の部屋で運営中です'
                          : undefined
                      }
                      onClick={() => commands.bind(t.id)}
                    >
                      運営開始
                    </Button>
                  )}
                </div>

                {open && (
                  <div style={s.detail}>
                    <div style={s.group}>
                      <span style={s.groupLabel}>準備</span>
                      <Button
                        size="sm" noShrink disabled={running}
                        title={running ? '運営中の大会は編集できません' : '内容を編集する'}
                        onClick={() => startEdit(t)}
                      >
                        編集
                      </Button>
                      {appCodes && t.appParticipants > 0 && (
                        <Button
                          size="sm" noShrink
                          title="参加アプリで繋ぐ参加者の参加コードを確かめて印刷する"
                          onClick={() => setDialog({ kind: 'codes', id: t.id })}
                        >
                          参加コード...
                        </Button>
                      )}
                    </div>
                    <div style={s.group}>
                      <span style={s.groupLabel}>書き出し</span>
                      <Button
                        size="sm" noShrink
                        title="記録・表彰用の結果 (試合CSV・順位CSV・JSON)。運営を終えた大会でも書き出せます"
                        onClick={() => setDialog({ kind: 'result', id: t.id })}
                      >
                        結果...
                      </Button>
                      <Button
                        size="sm" noShrink
                        title="「ファイルを読み込む」で読み込める .zip (最初から / 続きから を選べます)"
                        onClick={() => setDialog({ kind: 'data', id: t.id })}
                      >
                        大会データ...
                      </Button>
                    </div>
                    {/* **塗らない。** 元に戻せない操作を目立たせると、行を広げたときにいちばん
                        目を引くのが削除になる。赤い文字と枠だけにして、組の外の右下へ下げる */}
                    <div style={s.danger}>
                      <Button
                        size="sm" variant="danger-outline" noShrink disabled={running}
                        title={running ? '運営中の大会は削除できません' : '大会データを削除する'}
                        onClick={() => handleDelete(t)}
                      >
                        削除
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          }}
        </LibraryBrowser>
      </Section>

      {editing && (
        <TournamentEditorDialog
          httpBase={httpBase}
          editId={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); commands.rescan(); void refresh(); }}
        />
      )}

      {dialog?.kind === 'data' && dialogTarget && (
        <DataExportDialog httpBase={httpBase} tournament={dialogTarget} onClose={() => setDialog(null)} />
      )}

      {dialog?.kind === 'result' && dialogTarget && (
        <ResultExportDialog httpBase={httpBase} tournament={dialogTarget} onClose={() => setDialog(null)} />
      )}

      {dialog?.kind === 'codes' && appCodes && dialogTarget && (
        <TournamentCodesDialog
          httpBase={httpBase}
          tournament={dialogTarget}
          statuses={appCodes.statuses}
          address={appCodes.address}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

const s: Record<string, React.CSSProperties> = {
  howto: { display: 'block' },
  row: {
    display: 'flex', flexDirection: 'column',
    border: `1px solid ${BORDER_COLOR}`, borderRadius: 6,
  },
  rowOpen: { background: BG_ROOT },
  rowHead: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px 6px 4px' },
  // 行の左側 (名前と補足) 全体を押せる場所にする。右の「運営開始」とは別のボタン
  toggle: {
    flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-start', gap: 4,
    border: 'none', background: 'none', padding: '2px 4px', textAlign: 'left', cursor: 'pointer',
  },
  caret:   { width: 16, flexShrink: 0, fontSize: 14, color: TEXT_SECONDARY, lineHeight: '18px' },
  rowText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 },
  nameLine: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
  name: {
    fontSize: 12, fontFamily: FONT_NUM, color: TEXT_PRIMARY, minWidth: 0,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  meta:   { fontSize: 10, color: TEXT_MUTED, lineHeight: 1.5 },
  detail: {
    display: 'flex', flexDirection: 'column', gap: 6,
    padding: '8px 10px 10px 32px', borderTop: `1px solid ${BORDER_COLOR}`,
  },
  group:      { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  groupLabel: { width: 56, flexShrink: 0, fontSize: 11, fontWeight: 700, color: TEXT_SECONDARY },
  danger:     { display: 'flex', justifyContent: 'flex-end' },
  badgeActive: {
    fontSize: 10, fontWeight: 700, color: '#fff', background: WIN_BASE,
    borderRadius: 99, padding: '1px 8px', flexShrink: 0,
  },
  badgeElsewhere: {
    fontSize: 10, fontWeight: 700, color: TEXT_MUTED, background: 'transparent',
    border: `1px solid ${TEXT_MUTED}`, borderRadius: 99, padding: '1px 8px', flexShrink: 0,
  },
};
