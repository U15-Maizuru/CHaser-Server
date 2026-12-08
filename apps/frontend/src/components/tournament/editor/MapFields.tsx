import type { MapCatalogEntry, TournamentFormat } from '@u15/ws-types';
import { groupLabel, stageLabel } from '@u15/ws-types';
import { Field, Hint, Select } from '../../../ui';
import { bracketStageCount, type TournamentDraft } from './draft';
import { formStyles as s } from './formStyles';

// 大会で使うマップの欄。大会全体の固定マップと、リーグごと・回戦ごとの指定。

interface MapFieldsProps {
  draft: TournamentDraft;
  maps:  MapCatalogEntry[];
  patch: (p: Partial<TournamentDraft>) => void;
}

export function MapFields({ draft, maps, patch }: MapFieldsProps) {
  const { format } = draft;
  return (
    <>
      <Field label="固定マップ">
        <Select
          aria-label="固定マップ" value={draft.mapCatalogId}
          onChange={e => patch({ mapCatalogId: e.target.value })}
        >
          <option value="">{randomMapLabel(format)}</option>
          {maps.map(m => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </Select>
      </Field>
      <Hint>
        固定マップにすると全試合が同じマップになります。同点で再試合になったときは
        運営が別のマップを選び直す必要があります。
        {(format === 'league' || format === 'group-then-bracket') && (
          ' 総当たりは合計ポイントで順位を比べるため、ランダム生成でも対戦カードごとには'
          + '引き直さず、同じマップを使い回します。'
        )}
      </Hint>

      <GroupMaps draft={draft} maps={maps} patch={patch} />
      <StageMaps draft={draft} maps={maps} patch={patch} />
    </>
  );
}

/** 「固定マップ」欄の空欄 (ランダム生成) の説明文。形式によって挙動が違うため出し分ける */
function randomMapLabel(format: TournamentFormat): string {
  if (format === 'league') return '大会全体で1回だけランダム生成';
  if (format === 'group-then-bracket') return '予選は1回だけランダム生成（下のリーグごとの指定が優先されます）';
  return '毎回ランダム生成';
}

/**
 * リーグごとのマップ (group-then-bracket のみ)。
 *
 * 「リーグ内で違うマップを使うと合計ポイントの比較が壊れる」ため、対戦カードごとの指定は
 * 無く、リーグ単位でしか選べない。何も指定しなければ大会全体の設定 (固定マップ、
 * 無ければ全リーグ共通の1つのランダムマップ) に従う。
 */
function GroupMaps({ draft, maps, patch }: MapFieldsProps) {
  if (draft.format !== 'group-then-bracket') return null;

  const setAt = (group: number, value: string) => {
    const next = Array.from(
      { length: Math.max(draft.groupMaps.length, group + 1) },
      (_, i) => draft.groupMaps[i] ?? '');
    next[group] = value;
    patch({ groupMaps: next });
  };

  return (
    <>
      <div style={s.subTitle}>リーグごとのマップ</div>
      {Array.from({ length: draft.groupCount }, (_, group) => {
        const label = `${groupLabel(group)}リーグ`;
        return (
          <Field key={group} label={label}>
            <Select
              aria-label={`${label} のマップ`}
              value={draft.groupMaps[group] ?? ''}
              onChange={e => setAt(group, e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            >
              <option value="">
                大会の設定に従う（{draft.mapCatalogId === '' ? '全リーグ共通のランダムマップ' : '固定マップ'}）
              </option>
              <option value="random">このリーグだけランダム生成に固定</option>
              {maps.map(m => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </Select>
          </Field>
        );
      })}
      <Hint>
        同じリーグ内は必ず同じマップで戦います(合計ポイントの比較を公平にするため)。
        「大会の設定に従う」のまま何も指定しなければ、全リーグが共通の1つのランダムマップを使います。
      </Hint>
    </>
  );
}

/** 回戦ごとのマップ (勝ち上がりがある形式のみ)。index は決勝トーナメント相対 */
function StageMaps({ draft, maps, patch }: MapFieldsProps) {
  const count = bracketStageCount(draft);
  if (draft.format === 'league' || count === 0) return null;

  const setAt = (stage: number, value: string) => {
    const next = Array.from(
      { length: Math.max(draft.stageMaps.length, stage + 1) },
      (_, i) => draft.stageMaps[i] ?? '');
    next[stage] = value;
    patch({ stageMaps: next });
  };

  return (
    <>
      <div style={s.subTitle}>回戦ごとのマップ</div>
      {Array.from({ length: count }, (_, stage) => {
        const label = stageLabel(stage, count);
        return (
          <Field key={stage} label={label}>
            <Select
              aria-label={`${label} のマップ`}
              value={draft.stageMaps[stage] ?? ''}
              onChange={e => setAt(stage, e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
            >
              <option value="">
                上の設定に従う（{draft.mapCatalogId === '' ? '毎回ランダム生成' : '固定マップ'}）
              </option>
              {maps.map(m => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </Select>
          </Field>
        );
      })}
      <Hint>
        回戦ごとに違うマップで戦わせたいときに指定します。大会中でも運営パネルから差し替えられます。
        {draft.thirdPlaceMatch && ' 3位決定戦は決勝と同じ回戦なので、決勝と同じマップになります。'}
      </Hint>
    </>
  );
}
