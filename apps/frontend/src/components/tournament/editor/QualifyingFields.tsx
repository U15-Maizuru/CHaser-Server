import type { CatalogEntry, MapCatalogEntry } from '@u15/ws-types';
import { Field, Hint, NumberInput, Select, TextInput } from '../../../ui';
import { clampInt, type DraftBot, type TournamentDraft } from './draft';
import { formStyles as s } from './formStyles';

// 予選を持つ形式だけの欄。予選リーグ (group-then-bracket) と BOT対戦予選 (bot-then-bracket)。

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

/** BOT対戦予選の BOT・予選のマップ・進出人数 */
export function BotStageFields({ draft, programs, maps, patch }: {
  draft:    TournamentDraft;
  programs: CatalogEntry[];
  maps:     MapCatalogEntry[];
  patch:    (p: Partial<TournamentDraft>) => void;
}) {
  const patchBot = (p: Partial<DraftBot>) => patch({ bot: { ...draft.bot, ...p } });

  return (
    <>
      <div style={s.subTitle}>BOT対戦予選</div>
      <Hint>
        {draft.ruleSet === 'koryu'
          ? '全参加者が同じ BOT・同じマップと1試合ずつ戦い、'
            + 'アイテム数×3±残りターン数の得点で順位を決めます（同点は運営が決めます）。'
          : '全参加者が同じ BOT・同じマップと1試合ずつ戦い、獲得ポイントで'
            + '順位を決めます（同点は 一撃ボーナス → アイテムポイント の順で比べ、'
            + 'それでも並んだら運営が決めます）。'}
      </Hint>

      <Field label="BOTのプログラム">
        <Select
          aria-label="BOTのプログラム" value={draft.bot.program}
          onChange={e => patchBot({ program: e.target.value })}
          style={{ flex: 1, minWidth: 0 }}
        >
          <option value="">未提出（当日割り当て）</option>
          <option value="cpu">内蔵CPU</option>
          {draft.bot.file && <option value="file">同梱: {draft.bot.file.file}</option>}
          {programs.map(pr => (
            <option key={pr.id} value={`lib:${pr.id}`}>{pr.displayName}</option>
          ))}
        </Select>
      </Field>

      <Field label="BOTの表示名">
        <TextInput
          aria-label="BOTの表示名" placeholder="運営BOT" value={draft.bot.name}
          onChange={e => patchBot({ name: e.target.value })}
          style={{ flex: 1, minWidth: 0 }}
        />
      </Field>

      <Field label="予選のマップ">
        <Select
          aria-label="BOT対戦予選のマップ" value={draft.bot.map}
          onChange={e => patchBot({ map: e.target.value })}
          style={{ flex: 1, minWidth: 0 }}
        >
          <option value="">下の固定マップに従う</option>
          {maps.map(m => <option key={m.id} value={m.id}>{m.displayName}</option>)}
        </Select>
      </Field>
      <Hint>
        予選は全員が同じマップで戦います。ここか下の「固定マップ」の
        <strong>どちらかは必ず指定してください</strong> —
        毎回ランダム生成では参加者ごとに条件が変わってしまいます。
      </Hint>

      <Field label="決勝トーナメント進出人数" labelWidth={150}>
        <NumberInput
          min={2} max={16} aria-label="決勝トーナメント進出人数" value={draft.advanceCount}
          onChange={e => patch({ advanceCount: clampInt(e.target.value, 2, 16, 4) })}
        />
      </Field>
      <Hint>予選の上位 {draft.advanceCount} 名が決勝トーナメントへ進みます。</Hint>
    </>
  );
}
