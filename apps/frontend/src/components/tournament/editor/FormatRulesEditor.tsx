import type { CatalogEntry, MapCatalogEntry, ParticipantConnection, RuleSet } from '@u15/ws-types';
import {
  PARTICIPANT_CONNECTIONS, PARTICIPANT_CONNECTION_LABELS, hasQualifying,
} from '@u15/ws-types';
import {
  Button, Checkbox, ChipRow, Field, Hint, NumberInput, Section,
} from '../../../ui';
import { type DraftBot, type TournamentDraft } from './draft';
import { formStyles as s } from './formStyles';
import { MapFields } from './MapFields';
import { BotStageFields, GroupStageFields } from './QualifyingFields';

// 対戦のルール。**形式によって意味を持つ項目が違う**ので、出す欄も形式で分ける
// (StageRules の判別共用体と1対1に対応する)。

export interface FormatRulesEditorProps {
  draft:    TournamentDraft;
  programs: CatalogEntry[];
  maps:     MapCatalogEntry[];
  patch:    (p: Partial<TournamentDraft>) => void;
}

const CONNECTION_HINT: Record<ParticipantConnection, string> = {
  process: '提出されたプログラムを、試合のたびにこの PC で起動します。',
  tcp: '参加者が自分の PC から TCP でつなぎます。ポートは先攻・後攻でそれぞれ固定で、'
    + 'どちらへつなぐかは試合ごとに運営パネルが案内します。2ゲーム制の第2ゲームは反対側のポートへつなぎ直します。'
    + '運営BOT と内蔵CPU はこの PC で動かします。同時に複数の試合は行えません。',
  app: '参加者が自分の PC の参加アプリ (CHaser Client) で、参加コードを使ってつなぎます。'
    + '先攻・後攻・ボット戦で使うプログラムは、参加者が参加アプリの作戦表で選びます。'
    + '参加コードは保存すると1人ずつ付きます。大会の一覧の「参加コード...」で確かめて印刷できます。',
};

export function FormatRulesEditor({ draft, programs, maps, patch }: FormatRulesEditorProps) {
  const { format } = draft;
  const patchBot = (p: Partial<DraftBot>) => patch({ bot: { ...draft.bot, ...p } });

  return (
    <Section title="ルール">
      <Field label="ルールセット">
        <ChipRow>
          {([['maizuru', '標準 (舞鶴大会)'], ['koryu', '交流大会']] as [RuleSet, string][]).map(
            ([rs, text]) => (
              <Button
                key={rs} variant="choice" size="sm"
                selected={draft.ruleSet === rs}
                onClick={() => patch({ ruleSet: rs })}
              >
                {text}
              </Button>
            ))}
        </ChipRow>
      </Field>
      <Hint>
        {draft.ruleSet === 'koryu'
          ? '交流大会ルール: 予選(BOT対戦)はアイテム数×3±残りターン数で得点し、決勝トーナメントの'
            + '引き分けは2ゲームの獲得アイテム数合計で決着します。反則負け'
            + '(相手に上へブロックを置かれる/囲まれる)は獲得アイテム数0、'
            + '(自らブロックへ移動/自分を囲む/通信エラー)は0−残りターン数として扱い、'
            + '一撃・総取りボーナスは使いません。'
          : '標準ルール (舞鶴大会): アイテム数×10に一撃・総取りボーナスを加えた合計ポイントで得点します。'}
      </Hint>

      <Field label="対戦のさせ方">
        <ChipRow>
          {PARTICIPANT_CONNECTIONS.map(c => (
            <Button
              key={c} variant="choice" size="sm"
              selected={draft.connection === c}
              onClick={() => patch({ connection: c })}
            >
              {PARTICIPANT_CONNECTION_LABELS[c]}
            </Button>
          ))}
        </ChipRow>
      </Field>
      <Hint>
        {CONNECTION_HINT[draft.connection]}
        {' 参加者ごとに変えることもできます (参加者の欄)。'}
      </Hint>

      {hasQualifying(format) ? (
        <>
          <label style={s.check}>
            <Checkbox
              checked={draft.qualifyingDoubleMode}
              onChange={e => patch({ qualifyingDoubleMode: e.target.checked })}
            />
            <span>予選を2ゲーム制にする（先攻・後攻を入れ替えて2ゲームで1試合）</span>
          </label>

          {/* 手番は予選が1ゲーム制のときだけ意味を持つ。2ゲーム制は先後が入れ替わる。
              予選の設定なので、決勝トーナメントのチェックボックスより前に置く */}
          {format === 'bot-then-bracket' && !draft.qualifyingDoubleMode && (
            <>
              <Field label="参加者の手番">
                <ChipRow>
                  {([[0, '先攻'], [1, '後攻']] as [0 | 1, string][]).map(([side, text]) => (
                    <Button
                      key={side} variant="choice" size="sm"
                      selected={draft.bot.participantSide === side}
                      onClick={() => patchBot({ participantSide: side })}
                    >
                      {text}
                    </Button>
                  ))}
                </ChipRow>
              </Field>
              <Hint>
                BOT対戦予選を1ゲーム制で行うときの手番です。
                <strong>全参加者に同じ手番が当たります</strong> —
                参加者ごとに選べるものではなく、運営がどちらかに決めるものです。
              </Hint>
            </>
          )}

          <label style={s.check}>
            <Checkbox
              checked={draft.doubleMode}
              onChange={e => patch({ doubleMode: e.target.checked })}
            />
            <span>決勝トーナメントを2ゲーム制にする</span>
          </label>
          <Hint>
            公式ルールの試合形式です。外すと1ゲームで決着します。
            予選と決勝トーナメントで別々に選べます。
          </Hint>
        </>
      ) : (
        <>
          <label style={s.check}>
            <Checkbox
              checked={draft.doubleMode}
              onChange={e => patch({ doubleMode: e.target.checked })}
            />
            <span>2ゲーム制（先攻・後攻を入れ替えて2ゲームで1試合）</span>
          </label>
          <Hint>公式ルールの試合形式です。外すと1ゲームで決着します。</Hint>
        </>
      )}

      {format !== 'league' && (
        <label style={s.check}>
          <Checkbox
            checked={draft.thirdPlaceMatch}
            onChange={e => patch({ thirdPlaceMatch: e.target.checked })}
          />
          <span>3位決定戦を行う</span>
        </label>
      )}

      {format === 'group-then-bracket' && <GroupStageFields draft={draft} patch={patch} />}

      {format === 'bot-then-bracket' && (
        <BotStageFields draft={draft} programs={programs} maps={maps} patch={patch} />
      )}

      {/* 総当たりと勝ち点は「参加者どうしが戦うリーグ」のためのもの。
          BOT対戦予選は勝ち点で順位を付けないので出さない */}
      {(format === 'league' || format === 'group-then-bracket') && (
        <>
          <label style={s.check}>
            <Checkbox
              checked={draft.doubleRoundRobin}
              onChange={e => patch({ doubleRoundRobin: e.target.checked })}
            />
            <span>2回総当たりにする</span>
          </label>
          <Field label="勝ち点">
            <div style={s.points}>
              {(['win', 'draw', 'loss'] as const).map(k => (
                <label key={k} style={s.point}>
                  {k === 'win' ? '勝' : k === 'draw' ? '分' : '敗'}
                  <NumberInput
                    aria-label={`勝ち点 ${k}`} style={{ width: 56 }}
                    value={draft.leaguePoints[k]}
                    onChange={e => patch({
                      leaguePoints: { ...draft.leaguePoints, [k]: Number(e.target.value) || 0 },
                    })}
                  />
                </label>
              ))}
            </div>
          </Field>
        </>
      )}

      <MapFields draft={draft} maps={maps} patch={patch} />
    </Section>
  );
}
