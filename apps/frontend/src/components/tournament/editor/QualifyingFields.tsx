import { Field, Hint, NumberInput, Select } from '../../../ui';
import { clampInt, type TournamentDraft } from './draft';

// 予選を持つ形式 (予選リーグ = group-then-bracket) だけの欄。

/** 予選リーグの数・進出人数・進行順序 */
export function GroupStageFields({ draft, patch }: {
  draft: TournamentDraft;
  patch: (p: Partial<TournamentDraft>) => void;
}) {
  return (
    <>
      <Field label="予選リーグ数">
        <NumberInput
          min={2} max={4} aria-label="予選リーグ数" value={draft.groupCount}
          onChange={e => patch({ groupCount: clampInt(e.target.value, 2, 4, 2) })}
        />
      </Field>
      <Field label="各リーグの進出人数">
        <NumberInput
          min={1} max={4} aria-label="各リーグの進出人数" value={draft.advanceCount}
          onChange={e => patch({ advanceCount: clampInt(e.target.value, 1, 4, 2) })}
        />
      </Field>
      <Hint>
        予選は各リーグの総当たり。上位 {draft.advanceCount} 名ずつ、
        合計 {draft.groupCount * draft.advanceCount} 名が決勝トーナメントへ進みます。
        同点で順位が決まらないときは、運営画面で進出者を選び直せます。
      </Hint>

      <Field label="複数リーグの進行順序">
        <Select
          aria-label="複数リーグの進行順序" value={draft.groupScheduleMode}
          onChange={e => patch({
            groupScheduleMode: e.target.value === 'sequential' ? 'sequential' : 'parallel',
          })}
          style={{ flex: 1, minWidth: 0 }}
        >
          <option value="parallel">並行進行 (全リーグが節ごとに横並びで進む)</option>
          <option value="sequential">順次進行 (1リーグずつ終わらせてから次へ)</option>
        </Select>
      </Field>
      <Hint>
        並行進行なら特定のリーグの参加者だけが先に試合をこなす偏りが起きません。
        順次進行は1つのリーグを先に運営したいときに使います。
      </Hint>
    </>
  );
}
