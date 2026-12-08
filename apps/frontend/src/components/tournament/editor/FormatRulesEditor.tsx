import type { MapCatalogEntry, ParticipantConnection } from '@u15/ws-types';
import {
  PARTICIPANT_CONNECTIONS, PARTICIPANT_CONNECTION_LABELS, hasQualifying,
} from '@u15/ws-types';
import {
  Button, Checkbox, ChipRow, Field, Hint, NumberInput, Section,
} from '../../../ui';
import { type TournamentDraft } from './draft';
import { formStyles as s } from './formStyles';
import { MapFields } from './MapFields';
import { GroupStageFields } from './QualifyingFields';

// 対戦のルール。**形式によって意味を持つ項目が違う**ので、出す欄も形式で分ける
// (StageRules の判別共用体と1対1に対応する)。

export interface FormatRulesEditorProps {
  draft:    TournamentDraft;
  maps:     MapCatalogEntry[];
  patch:    (p: Partial<TournamentDraft>) => void;
}

const CONNECTION_HINT: Record<ParticipantConnection, string> = {
  process: '提出されたプログラムを、試合のたびにこの PC で起動します。',
  tcp: '参加者が自分の PC から TCP でつなぎます。ポートは先攻・後攻でそれぞれ固定で、'
    + 'どちらへつなぐかは試合ごとに運営パネルが案内します。2ゲーム制の第2ゲームは反対側のポートへつなぎ直します。'
    + '内蔵CPU はこの PC で動かします。同時に複数の試合は行えません。',
  app: '参加者が自分の PC の参加アプリ (CHaser Client) で、参加コードを使ってつなぎます。'
    + '先攻・後攻・ボット戦で使うプログラムは、参加者が参加アプリの作戦表で選びます。'
    + '参加コードは保存すると1人ずつ付きます。大会の一覧の「参加コード...」で確かめて印刷できます。',
};

export function FormatRulesEditor({ draft, maps, patch }: FormatRulesEditorProps) {
  const { format } = draft;

  return (
    <Section title="ルール">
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
