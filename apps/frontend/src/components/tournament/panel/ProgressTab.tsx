import type { ParticipantCodeStatus, TournamentMatch, TournamentStatePayload } from '@u15/ws-types';
import { compareByPlayOrder, hasQualifying, isByeMatch } from '@u15/ws-types';
import { AppConnectionStrip } from './AppConnectionStrip';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { confirmDialog } from '../../../lib/nativeDialog';
import { BotQualifierSection } from '../qualifier/BotQualifierSection';
import { QualifierSection } from '../qualifier/QualifierSection';
import { MatchCard } from '../board/MatchCard';
import { Button, Hint, Section } from '../../../ui';

// 大会の進み具合。参加アプリの接続、決勝進出者の確認、試合の一覧と巻き戻し — 運営中に見るものだけ。
// 結果の書き出しは運営を終えた後にも要るので「大会」タブの大会の行にある (終了直後は「今やること」にも出る)。

/** 確定した試合のゲームを観戦画面でリプレイする。渡さなければボタンは出ない */
export interface MatchReplayControl {
  open:     (file: string) => void;
  /** 対戦中は開けない (盤面を取り合う) */
  disabled: boolean;
}

export interface ProgressTabProps {
  state:    TournamentStatePayload;
  commands: TournamentCommands;
  replay?:  MatchReplayControl;
  /** 参加アプリの接続状況。渡すと、参加アプリで繋ぐ参加者がいる大会では上に1行出る */
  appStatuses?: ParticipantCodeStatus[];
}

export function ProgressTab({ state, commands, replay, appStatuses }: ProgressTabProps) {
  // 不戦の枠は対戦ではないので一覧にも完了カウントにも入れない。
  // 人数の都合で表の形を保つためだけに存在する枠で、運営がすることは何も無い
  const played = state.matches.filter(m => !isByeMatch(m));
  const done   = played.filter(m => m.status === 'done').length;

  return (
    <>
      {appStatuses && <AppConnectionStrip tournamentId={state.tournamentId} statuses={appStatuses} />}

      {/* 決勝進出者。予選リーグは枠ごとの差し替え、BOT対戦予選は確認リストからの削除。
          同点の決め方が違うので UI ごと分ける (詳しくは各コンポーネントの冒頭) */}
      {state.stage.format === 'bot-then-bracket' ? (
        <BotQualifierSection
          state={state}
          onExclude={commands.excludeQualifier}
          onConfirm={commands.confirmQualifiers}
        />
      ) : hasQualifying(state.stage.format) && (
        <QualifierSection
          state={state}
          onChange={commands.setQualifier}
          onConfirm={commands.confirmQualifiers}
        />
      )}

      <Section title={`試合 (${done}/${played.length} 完了)`}>
        <Hint>
          確定した結果は取り消せます。取り消すとその試合より後の結果も一緒に消えるので、
          聞かれたら内容を確認してから進めてください。
        </Hint>
        {[...played].sort(compareByPlayOrder).map(m => (
          <MatchRow key={m.id} state={state} match={m} commands={commands} replay={replay} />
        ))}
      </Section>
    </>
  );
}

function MatchRow({ state, match, commands, replay }: {
  state:    TournamentStatePayload;
  match:    TournamentMatch;
  commands: TournamentCommands;
  replay?:  MatchReplayControl;
}) {
  // bye による不戦勝は巻き戻しても同じ結果に組み直されるので、取り消す意味が無い
  const canReopen = match.status === 'done' && !(match.byeA || match.byeB);

  const reopen = () => {
    if (!confirmDialog(
      `「${match.label}」の結果を取り消します。\n`
      + 'この試合より後の結果も一緒に取り消されます。よろしいですか？')) return;
    commands.reopen(match.id, true);
  };

  return (
    <div style={s.row}>
      <MatchCard
        match={match}
        participants={state.participants}
        format={state.stage.format}
        style={{ flex: 1, minWidth: 0 }}
      />
      <div style={s.actions}>
        {replay && replayGames(match).map(g => (
          <Button
            key={g.file} size="sm" noShrink disabled={replay.disabled}
            title={replay.disabled
              ? '対戦中はリプレイを開けません'
              : `${g.title}を観戦画面でリプレイする (操作窓が開きます)`}
            onClick={() => replay.open(g.file)}
          >
            ▶ {g.label}
          </Button>
        ))}
        {canReopen && <Button size="sm" noShrink onClick={reopen}>取り消す</Button>}
      </div>
    </div>
  );
}

/**
 * 試合のゲームのうち、リプレイが残っているもの。1ゲーム制は「リプレイ」、2ゲーム制は
 * 「第1ゲーム / 第2ゲーム」(どちらのゲームかは RoundResult.round でなく並び順 = 実施順)。
 * 記録できなかったゲーム・機能より前のゲームには replayFile が無いので出さない。
 */
export function replayGames(match: TournamentMatch): { file: string; label: string; title: string }[] {
  const games = match.result?.roundResults ?? [];
  return games.flatMap((g, i) => {
    if (!g.replayFile) return [];
    return games.length === 1
      ? [{ file: g.replayFile, label: 'リプレイ',          title: 'この試合' }]
      : [{ file: g.replayFile, label: `第${i + 1}ゲーム`, title: `第${i + 1}ゲーム` }];
  });
}

const s: Record<string, React.CSSProperties> = {
  row:     { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
  actions: { display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 },
};
