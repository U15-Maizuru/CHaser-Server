import type { QualifierSlot, TournamentStatePayload } from '@u15/ws-types';
import { groupLabel, hasBotStage } from '@u15/ws-types';
import { confirmDialog } from '../../../lib/nativeDialog';
import { QualifierConfirmRow } from './QualifierConfirmRow';
import { card, hint, sectionTitle, warnRow } from './styles';
import {
  BG_CARD, BORDER_COLOR, FONT_UI, GOLD_BASE, 
  TEXT_MUTED, WIN_BASE,
} from '../../../ui';

// 決勝トーナメントの進出者。
//
// 自動判定は順位表の位置から必ず決定的に枠を埋めるので、放っておいても決勝は始められる。
// ここが要るのは、公式ルールの同点処理 (勝ち点 → 合計ポイント → 直接対決) でも並びが
// 決まらなかったときに、運営が最終的に決め直すため。あやしい枠には印を出す。

export type SetQualifier = (participantId: string | null, cascade?: boolean) => void;

/** 枠の呼び名。BOT対戦予選は1グループしか無いのでリーグ名を付けない */
function slotLabelOf(state: TournamentStatePayload, group: number, rank: number): string {
  return hasBotStage(state.stage.format)
    ? `予選 ${rank}位`
    : `${groupLabel(group)}リーグ ${rank}位`;
}

/** その枠に入れられる候補 (同じ予選リーグの参加者)。既に別の枠に入っている人は除く */
function candidatesFor(
  state: TournamentStatePayload, group: number, rank: number,
): { id: string; name: string }[] {
  const g = state.groups?.find(x => x.group === group);
  if (!g) return [];
  const taken = new Set(
    (state.qualifiers ?? [])
      .filter(q => !(q.group === group && q.rank === rank))
      .map(q => q.participantId)
      .filter((id): id is string => id !== null),
  );
  return g.participantIds
    .filter(id => !taken.has(id))
    .map(id => ({ id, name: state.participants.find(p => p.id === id)?.name ?? id }));
}

/** その枠を使う1回戦が、もう動いてしまっているか */
function lockedBy(state: TournamentStatePayload, group: number, rank: number) {
  const m = state.matches.find(x =>
    [x.slotA, x.slotB].some(r => r.kind === 'group-rank' && r.group === group && r.rank === rank));
  if (!m) return null;
  if (m.status === 'pending' || m.status === 'ready') return null;
  if (m.status === 'done' && (m.byeA || m.byeB)) return null;   // 不戦は巻き戻しても失うものが無い
  return m;
}

function noteOf(slot: QualifierSlot): { text: string; tone: 'warn' | 'info' | 'ok' } {
  if (slot.bye)       return { text: '不戦 (人数不足)', tone: 'info' };
  if (slot.pending)   return { text: '予選の結果待ち', tone: 'info' };
  if (slot.manualParticipantId) return { text: '手動で変更', tone: 'warn' };
  if (slot.ambiguous) return { text: '同点 — 要確認', tone: 'warn' };
  if (slot.tied)      return { text: '同着', tone: 'info' };
  return { text: '自動', tone: 'ok' };
}

export interface QualifierPickerProps {
  state:    TournamentStatePayload;
  group:    number;
  rank:     number;
  onChange: SetQualifier;
  compact?: boolean;
}

/** 枠1つぶんのプルダウン。運営パネルと、トーナメント表の選択バーの両方で使う */
export function QualifierPicker({
  state, group, rank, onChange, compact = false,
}: QualifierPickerProps) {
  const slot = state.qualifiers?.find(q => q.group === group && q.rank === rank);
  if (!slot || slot.bye) return null;

  const locked = lockedBy(state, group, rank);

  const change = (value: string) => {
    const pid = value === '' ? null : value;
    if (locked) {
      const ok = confirmDialog(
        `「${locked.label}」は実施済みです。\n変更するとその結果は取り消されます。続けますか？`,
      );
      if (!ok) return;
      onChange(pid, true);
      return;
    }
    onChange(pid);
  };

  return (
    <select
      style={{ ...select, ...(compact ? selectCompact : null) }}
      aria-label={slotLabelOf(state, group, rank)}
      value={slot.manualParticipantId ?? ''}
      onChange={e => change(e.target.value)}
    >
      <option value="">
        自動{slot.autoParticipantId
          ? `（${state.participants.find(p => p.id === slot.autoParticipantId)?.name ?? '—'}）`
          : '（結果待ち）'}
      </option>
      {candidatesFor(state, group, rank).map(c => (
        <option key={c.id} value={c.id}>{c.name}</option>
      ))}
    </select>
  );
}

export interface QualifierSectionProps {
  state:    TournamentStatePayload;
  onChange: (group: number, rank: number, participantId: string | null, cascade?: boolean) => void;
  /** 確定 / 確定の取り消し。渡さなければ確定操作を出さない */
  onConfirm?: (confirmed: boolean) => void;
}

export function QualifierSection({ state, onChange, onConfirm }: QualifierSectionProps) {
  const slots = state.qualifiers ?? [];
  if (slots.length === 0) return null;

  const anyAmbiguous = slots.some(s => s.ambiguous);
  // 予選が終わっていない = まだ確定できない。枠の pending がそのまま指標になる
  const waiting   = slots.some(s => s.pending);
  const confirmed = state.qualifiersConfirmed;

  return (
    <section style={card}>
      <div style={sectionTitle}>決勝進出者</div>
      <p style={hint}>
        予選の順位から自動で決まります。同点で決められないときはここで選び直してください
        （トーナメント表のカードからも変更できます）。
      </p>
      {anyAmbiguous && (
        <div style={warnRow}>
          ⚠ 勝ち点・合計ポイント・直接対決まで並んだ枠があります。運営で決めてください。
        </div>
      )}

      {slots.map(s => {
        const note = noteOf(s);
        return (
          <div key={`${s.group}:${s.rank}`} style={row}>
            <span style={slotLabel}>{slotLabelOf(state, s.group, s.rank)}</span>
            {s.bye ? (
              <span style={{ ...noteText, color: TEXT_MUTED, flex: 1 }}>不戦 (人数不足)</span>
            ) : (
              <QualifierPicker
                state={state} group={s.group} rank={s.rank}
                onChange={(pid, cascade) => onChange(s.group, s.rank, pid, cascade)}
              />
            )}
            <span style={{
              ...noteText,
              color: note.tone === 'warn' ? GOLD_BASE : note.tone === 'ok' ? WIN_BASE : TEXT_MUTED,
            }}>
              {note.text}
            </span>
          </div>
        );
      })}

      {/* 確定 — 予選が終わってから決勝トーナメントに移るための一手 */}
      {onConfirm && (waiting ? (
        <p style={hint} data-testid="qualifier-waiting">
          予選リーグが全部終わると、ここで決勝進出者を確定できます。
        </p>
      ) : (
        <QualifierConfirmRow stageName="予選リーグ" confirmed={confirmed} onConfirm={onConfirm} />
      ))}
    </section>
  );
}

const row: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, minWidth: 0,
};

const slotLabel: React.CSSProperties = { width: 96, flexShrink: 0, fontWeight: 600 };

const noteText: React.CSSProperties = { fontSize: 10, flexShrink: 0, minWidth: 64 };

const select: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 8, flex: 1, minWidth: 0,
  border: `1px solid ${BORDER_COLOR}`, background: BG_CARD, fontFamily: FONT_UI,
};

const selectCompact: React.CSSProperties = { flex: 'none', maxWidth: 160 };

