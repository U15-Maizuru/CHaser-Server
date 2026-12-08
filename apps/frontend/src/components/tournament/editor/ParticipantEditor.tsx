import { useState } from 'react';
import type { CatalogEntry } from '@u15/ws-types';
import { NAME_DISPLAYS, NAME_DISPLAY_LABELS, type NameDisplay } from '@u15/ws-types';
import { fitSlots } from '../../../lib/bracketSlots';
import { BG_ROOT, Button, ChipRow, EmptyState, Field, Hint, Section } from '../../../ui';
import { autoGroupsOf, newParticipant, type DraftParticipant, type TournamentDraft } from './draft';
import { ParticipantRow } from './ParticipantRow';
import { withBulkAdded, withGroup, withMoved, withoutGroups, withProgramSelected } from './participantList';

// 参加者の名簿。**上から順が選手番号**で、番号の小さい方が第1ゲームで先攻になる。

export interface ParticipantEditorProps {
  draft:    TournamentDraft;
  programs: CatalogEntry[];
  patch:    (p: Partial<TournamentDraft>) => void;
}

// 表 (トーナメント表・リーグ表・結果確認・表彰) に出す名前の見え方。対戦画面と参加者一覧は
// この設定に関係なく、それぞれ「プレイヤー名だけ」「所属・氏名・プレイヤー名」で固定
const NAME_DISPLAY_HINT: Record<NameDisplay, string> = {
  'affiliation-player': '表にはプレイヤー名を出し、所属があればその上に小さく添えます。',
  'affiliation-full':   '表には氏名を出し、所属があればその上に小さく添えます。氏名を入れていない人はプレイヤー名を出します。',
  'player':             '表にはプレイヤー名だけを出します (所属・氏名は出しません)。',
};

export function ParticipantEditor({ draft, programs, patch }: ParticipantEditorProps) {
  const [bulk, setBulk]         = useState('');
  const [showBulk, setShowBulk] = useState(false);

  const { participants, format } = draft;
  const autoGroups = autoGroupsOf(draft);
  const tcp        = draft.connection === 'tcp';

  /** 参加者を差し替え、手動組み合わせなら配置も追従させる */
  const update = (next: DraftParticipant[]) => {
    patch({
      participants: next,
      ...(draft.manualBracket ? { slots: fitSlots(draft.slots, next.map(p => p.id)) } : {}),
    });
  };

  const addOne = () =>
    update([...participants, newParticipant(new Set(participants.map(p => p.id)), '')]);

  /** まとめて追加。読める行が1つも無ければ、入力欄はそのまま残す */
  const addBulk = () => {
    const next = withBulkAdded(participants, bulk);
    if (next.length === participants.length) return;
    update(next);
    setBulk('');
    setShowBulk(false);
  };

  return (
    <Section
      title={`参加者 (${participants.length}人)`}
      actions={
        <>
          {format === 'group-then-bracket' && (
            <Button size="sm" onClick={() => patch({ participants: withoutGroups(participants) })}>自動で振り分け直す</Button>
          )}
          <Button size="sm" onClick={addOne}>+ 1人追加</Button>
          <Button size="sm" onClick={() => setShowBulk(v => !v)}>まとめて追加</Button>
        </>
      }
    >
      <Hint>
        上から順が選手番号です。番号の小さい方が第1ゲームで先攻になります。
        {tcp
          ? 'プレイヤー名は必須です。参加者のプログラムが送ってくる名前と同じにしておくと、つないできたときに本人か確かめられます。'
          : 'プレイヤー名は必須です (プログラムに名前が書かれていれば自動で入ります)。'}
        氏名と所属 (学校名・チーム名) は<strong>任意</strong>で、同じ所属が何人いても構いません。
        氏名を入れなければ、参加者一覧にはプレイヤー名を出します。
        参加者一覧は所属・氏名・プレイヤー名を並べ、対戦画面はプレイヤー名だけです。
        表への出し方は、下の「表の名前」で選べます。
        {format === 'group-then-bracket'
          && ' 予選リーグは選手番号順に蛇行 (A,B,B,A…) で振り分けます。個別に変えられます。'}
      </Hint>

      <Field label="表の名前">
        <ChipRow>
          {NAME_DISPLAYS.map(m => (
            <Button
              key={m} variant="choice" size="sm"
              selected={draft.nameDisplay === m}
              onClick={() => patch({ nameDisplay: m })}
            >
              {NAME_DISPLAY_LABELS[m]}
            </Button>
          ))}
        </ChipRow>
      </Field>
      <Hint>{NAME_DISPLAY_HINT[draft.nameDisplay]}</Hint>

      {showBulk && (
        <div style={s.bulk}>
          <textarea
            style={s.textarea} value={bulk}
            aria-label="参加者をまとめて追加"
            placeholder={'1行に1プレイヤー（プレイヤー名,氏名,所属 の順）\n舞鶴A,舞鶴太郎,舞鶴中学校\n舞鶴B,舞鶴花子,舞鶴中学校\n東舞鶴C'}
            onChange={e => setBulk(e.target.value)}
          />
          <Button size="sm" onClick={addBulk}>この内容で追加</Button>
        </div>
      )}

      {participants.length === 0 && <EmptyState>参加者がまだいません</EmptyState>}

      {participants.map((p, i) => (
        <ParticipantRow
          key={p.key} index={i} count={participants.length} participant={p}
          draft={draft} programs={programs} autoGroup={autoGroups[i] ?? 0}
          onPatch={q => update(participants.map((x, j) => (j === i ? { ...x, ...q } : x)))}
          onSelectProgram={program => update(withProgramSelected(participants, i, program, programs))}
          onSetGroup={group => patch({ participants: withGroup(participants, i, group) })}
          onMove={delta => { const next = withMoved(participants, i, delta); if (next) update(next); }}
          onRemove={() => update(participants.filter((_, j) => j !== i))}
        />
      ))}
    </Section>
  );
}

const s: Record<string, React.CSSProperties> = {
  bulk: { display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' },
  textarea: {
    width: '100%', minHeight: 72, resize: 'vertical', boxSizing: 'border-box',
    padding: '5px 8px', background: BG_ROOT,
    border: '1px solid rgba(140,120,210,0.18)', borderRadius: 12, fontSize: 12,
  },
};
