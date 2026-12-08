import { useEffect, useState } from 'react';
import {
  formatParticipantCode as formatCode, needsParticipantCode, orderBySeed,
  type ParticipantCodeStatus, type ParticipantDef, type TournamentDefinition, type TournamentSummary,
} from '@u15/ws-types';
import {
  Button, Callout, Chip, ChipRow, ConnectionDot, Dialog, FONT_NUM, Select, TEXT_MUTED, TEXT_SECONDARY,
} from '../../../ui';
import { printParticipantCodes } from '../../../lib/participantCodePrint';

// 大会の参加者の参加コード (参加アプリで繋ぐ人のぶん) を確かめて印刷する。
//
// コードは大会データの参加者の行にあり、大会を保存すると付く。ここは見るだけで、発行も取り消しもしない。
// 運営を始める前でも開ける (前日に印刷しておける) よう、一覧ではなく大会データそのものから読む。
// 参加アプリは運営を始める前でも繋がれるので、受付で紙を配ったその場で、全員が繋がるかを確かめられる。
// 運営中は「進行」タブの上に接続状況の1行 (AppConnectionStrip) が出るので、ここを開き直さなくてよい。
//
// 大会によっては数十人になるので、接続状況で絞り込み・並べ替えられるようにする。人数は絞り込みの
// ボタンに出るので、「何人中何人」の1行はここには置かない (同じ数を2か所に出さない)。
// 既定の並びは配布順 (印刷する紙の順) — 受付で紙と照らし合わせるため。

type Filter = 'all' | 'missing' | 'connected';
/** status = 接続状況順 (まだの人が上)。同じ状況の中は配布順のまま */
type Order  = 'seed' | 'status';

export interface TournamentCodesDialogProps {
  httpBase:   string;
  tournament: TournamentSummary;
  /** 参加アプリの接続状況 (運営画面へ配られる参加コードの一覧) */
  statuses:   ParticipantCodeStatus[];
  /** 参加アプリに案内するアドレス */
  address:    string;
  onClose:    () => void;
}

export function TournamentCodesDialog({ httpBase, tournament, statuses, address, onClose }: TournamentCodesDialogProps) {
  const [rows, setRows]   = useState<ParticipantDef[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [order, setOrder]   = useState<Order>('seed');

  useEffect(() => {
    void (async () => {
      try {
        const res  = await fetch(`${httpBase}/api/tournament/${encodeURIComponent(tournament.id)}`);
        const body = await res.json() as { definition?: TournamentDefinition; error?: string };
        if (!res.ok || !body.definition) { setError(body.error ?? '大会データを読み込めませんでした'); return; }
        const def = body.definition;
        setRows(orderBySeed(def.participants).filter(p => needsParticipantCode(def.match, p)));
      } catch (e) {
        setError(`大会データを読み込めませんでした: ${(e as Error).message}`);
      }
    })();
  }, [httpBase, tournament.id]);

  const all = rows ?? [];
  const connectedIds = new Set(statuses.flatMap(s =>
    (s.connected && s.tournamentId === tournament.id && s.participantId ? [s.participantId] : [])));
  const printable = all.flatMap(p => (p.code
    ? [{ name: p.name, code: p.code, ...(p.affiliation ? { affiliation: p.affiliation } : {}) }]
    : []));
  /** コードがまだ付いていない人 (未接続の人とは別) */
  const noCode    = all.filter(p => !p.code).length;
  const connCount = all.filter(p => connectedIds.has(p.id)).length;
  const shown     = all
    .filter(p => filter === 'all' || (filter === 'connected') === connectedIds.has(p.id))
    // sort は安定なので、同じ接続状況の中では配布順のまま
    .sort((a, b) => (order === 'status'
      ? Number(connectedIds.has(a.id)) - Number(connectedIds.has(b.id)) : 0));

  return (
    <Dialog
      title={`参加コード — ${tournament.name}`}
      onClose={onClose}
      width={520}
      bodyStyle={s.body}
      footer={<>
        <Button onClick={() => void printParticipantCodes(printable, address)} disabled={printable.length === 0}>
          印刷...
        </Button>
        <Button onClick={onClose}>閉じる</Button>
      </>}
    >
      <Callout>
        参加アプリ (CHaser Client) で繋ぐ参加者のコードです。印刷した紙を本人に配ってください。
        参加アプリには アドレス <b style={s.mono}>{address}</b> と参加コードを入れてもらいます。
        繋がっている人は左の丸が塗りつぶされます (運営を始める前でも繋がるかを確かめられます)。
      </Callout>

      {noCode > 0 && (
        <Callout tone="warn">
          コードの無い参加者が {noCode} 人います。大会を「編集」して保存すると付きます
          (フォルダへ直接置いた大会では、保存するまで付きません)。
        </Callout>
      )}

      {error && <Callout tone="warn">{error}</Callout>}
      {rows === null && !error && <span style={s.hint}>読み込み中…</span>}
      {rows?.length === 0 && <span style={s.hint}>参加アプリで繋ぐ参加者はいません</span>}

      {all.length > 0 && (
        <div style={s.tools}>
          <ChipRow>
            <Chip selected={filter === 'all'} onClick={() => setFilter('all')}>すべて {all.length}</Chip>
            <Chip selected={filter === 'missing'} onClick={() => setFilter('missing')}>
              未接続 {all.length - connCount}
            </Chip>
            <Chip selected={filter === 'connected'} onClick={() => setFilter('connected')}>接続済み {connCount}</Chip>
          </ChipRow>
          {/* 片方だけに絞っているときは並べ替えても変わらないので出さない */}
          {filter === 'all' && (
            <Select
              aria-label="並び" value={order} style={{ marginLeft: 'auto' }}
              onChange={e => setOrder(e.target.value as Order)}
            >
              <option value="seed">配布順</option>
              <option value="status">接続状況順</option>
            </Select>
          )}
        </div>
      )}
      {all.length > 0 && shown.length === 0 && (
        <span style={s.hint}>{filter === 'missing' ? '全員が繋がっています' : 'まだ誰も繋がっていません'}</span>
      )}

      {/* 一覧が枠いっぱいになる人数では高さを固定する。絞り込みを切り替えたり、未接続だけを出している間に
          誰かが繋がったりするたびに、ダイアログの大きさが変わって画面が跳ねないように */}
      <div style={{ ...s.list, ...(all.length > 14 ? { height: s.list.maxHeight } : null) }}>
        {shown.map(p => (
          <div key={p.id} style={s.item} data-testid="tournament-code-row">
            <ConnectionDot connected={connectedIds.has(p.id)} />
            <span style={{ ...s.mono, width: 96 }}>{p.code ? formatCode(p.code) : '—'}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              {p.affiliation && <span style={s.aff}>{p.affiliation} </span>}
              {p.name}
            </span>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

const s: Record<string, React.CSSProperties> = {
  body: { display: 'flex', flexDirection: 'column', gap: 12 },
  hint: { fontSize: 12, color: TEXT_SECONDARY },
  tools: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  mono: { fontFamily: FONT_NUM, letterSpacing: 1 },
  list: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 320, overflowY: 'auto' },
  item: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 },
  aff:  { fontSize: 11, color: TEXT_MUTED },
};
