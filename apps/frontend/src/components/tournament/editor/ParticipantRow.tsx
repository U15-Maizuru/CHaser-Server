import type { CatalogEntry, ParticipantConnection } from '@u15/ws-types';
import { PARTICIPANT_CONNECTIONS, groupLabel } from '@u15/ws-types';
import { HOT_COLOR, TEXT_MUTED, Button, Select, TextInput } from '../../../ui';
import type { DraftParticipant, TournamentDraft } from './draft';

/** 参加者の欄で使う、繋ぎ方の短い名前 */
const CONNECTION_SHORT: Record<ParticipantConnection, string> = {
  process: 'サーバーで起動',
  tcp:     'TCP',
  app:     '参加アプリ',
};

interface ParticipantRowProps {
  /** 名簿の中の位置 (0 始まり)。表示する選手番号はこれ + 1 */
  index:           number;
  count:           number;
  participant:     DraftParticipant;
  draft:           TournamentDraft;
  programs:        CatalogEntry[];
  /** 予選リーグを自動で振り分けたときの、この人のリーグ */
  autoGroup:       number;
  onPatch:         (p: Partial<DraftParticipant>) => void;
  onSelectProgram: (program: string) => void;
  onSetGroup:      (group: number | undefined) => void;
  onMove:          (delta: number) => void;
  onRemove:        () => void;
}

// 名簿の1行。名前・氏名・所属・繋ぎ方・プログラム・予選リーグと、並べ替え・削除のボタン。
export function ParticipantRow({
  index: i, count, participant: p, draft, programs, autoGroup,
  onPatch, onSelectProgram, onSetGroup, onMove, onRemove,
}: ParticipantRowProps) {
  /** この参加者の繋ぎ方 (参加者ごとの指定がなければ大会の既定) */
  const connection = p.connection ?? draft.connection;
  return (
    <div style={s.row} data-testid="participant-row">
      <span style={s.seed}>{i + 1}</span>
      <TextInput
        value={p.name} aria-label={`参加者${i + 1} の名前`} placeholder="プレイヤー名"
        onChange={e => onPatch({ name: e.target.value })}
        style={{ flex: 1, minWidth: 0 }}
      />
      {/* 氏名・所属は任意。名前が空だと保存できないのに対し、こちらは空のままでよい */}
      <TextInput
        value={p.fullName} aria-label={`参加者${i + 1} の氏名`} placeholder="氏名（任意）"
        onChange={e => onPatch({ fullName: e.target.value })}
        style={{ flex: 1, minWidth: 0 }}
      />
      <TextInput
        value={p.affiliation} aria-label={`参加者${i + 1} の所属`} placeholder="所属（任意）"
        onChange={e => onPatch({ affiliation: e.target.value })}
        style={{ flex: 1, minWidth: 0 }}
      />
      <Select
        value={p.connection ?? ''} aria-label={`参加者${i + 1} の繋ぎ方`}
        onChange={e => onPatch({
          connection: e.target.value === '' ? undefined : e.target.value as ParticipantConnection,
        })}
        style={{ width: 120 }}
      >
        <option value="">既定 ({CONNECTION_SHORT[draft.connection]})</option>
        {PARTICIPANT_CONNECTIONS.map(c => <option key={c} value={c}>{CONNECTION_SHORT[c]}</option>)}
      </Select>
      {connection !== 'process' ? (
        // 参加者の PC からつなぐときは、プログラムは参加者の手元にある。選べるのは
        // 「つないでくる」か「内蔵CPU (サーバー側で動かす)」だけ。幅は揃えて列をずらさない
        <Select
          value={p.program === 'cpu' ? 'cpu' : ''} aria-label={`参加者${i + 1} のプログラム`}
          onChange={e => onPatch({ program: e.target.value })}
          style={{ width: 190 }}
        >
          <option value="">{connection === 'tcp' ? 'TCP でつなぐ' : '参加アプリでつなぐ'}</option>
          <option value="cpu">内蔵CPU</option>
        </Select>
      ) : (
        <Select
          value={p.program} aria-label={`参加者${i + 1} のプログラム`}
          onChange={e => onSelectProgram(e.target.value)}
          style={{ width: 190 }}
        >
          <option value="">未提出（当日割り当て）</option>
          <option value="cpu">内蔵CPU</option>
          {p.file && <option value="file">同梱: {p.file.file}</option>}
          {programs.map(pr => (
            <option key={pr.id} value={`lib:${pr.id}`}>{pr.displayName}</option>
          ))}
        </Select>
      )}
      {draft.format === 'group-then-bracket' && (
        <Select
          aria-label={`参加者${i + 1} の予選リーグ`}
          value={p.group ?? ''}
          onChange={e => onSetGroup(e.target.value === '' ? undefined : Number(e.target.value))}
          style={{ width: 84 }}
        >
          <option value="">自動（{groupLabel(autoGroup)}）</option>
          {Array.from({ length: draft.groupCount }, (_, g) => (
            <option key={g} value={g}>{groupLabel(g)}リーグ</option>
          ))}
        </Select>
      )}
      <Button
        variant="ghost" size="sm" aria-label={`参加者${i + 1} を上へ`}
        disabled={i === 0} onClick={() => onMove(-1)}
      >↑</Button>
      <Button
        variant="ghost" size="sm" aria-label={`参加者${i + 1} を下へ`}
        disabled={i === count - 1} onClick={() => onMove(1)}
      >↓</Button>
      <Button
        variant="ghost" size="sm" aria-label={`参加者${i + 1} を削除`}
        style={{ color: HOT_COLOR }}
        onClick={onRemove}
      >✕</Button>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  row:  { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
  seed: { width: 20, flexShrink: 0, fontSize: 11, color: TEXT_MUTED, textAlign: 'right' },
};
