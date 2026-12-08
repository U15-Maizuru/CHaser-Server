import { useState } from 'react';
import { hasQualifying, NO_ANNOUNCEMENT } from '@u15/ws-types';
import { useGameState } from '../../hooks/useGameState';
import { lastConfirmedMatch } from '../../lib/tournamentResult';
import { openReplayWindow } from '../../lib/appWindows';
import { participantAddress } from '../../lib/participantCodePrint';
import { BracketView } from './board/BracketView';
import { QualifyingView } from './board/QualifyingView';
import { LeagueTable } from './board/LeagueTable';
import { QualifierPicker } from './qualifier/QualifierSection';
import { TournamentPanel } from './panel/TournamentPanel';
import {
  BG_CARD, BG_ROOT, BORDER_COLOR, FONT_UI, RADIUS_MD, SHADOW_MD,
  TEXT_MUTED, TEXT_PRIMARY, Button, Splash,
} from '../../ui';

// ?mode=tournament — 運営席の専用ウィンドウ。**大会運営の唯一の入口**。
// 左に全体のトーナメント表 / リーグ表、右に運営パネル。

export interface TournamentModeProps {
  wsUrl:    string;
  roomId:   string;
  httpBase: string;
}

export function TournamentMode({ wsUrl, roomId, httpBase }: TournamentModeProps) {
  const state = useGameState(wsUrl, roomId);
  const [selected, setSelected] = useState<string | null>(null);
  const t = state.tournamentState;
  const prefs = state.serverStatus?.displayPrefs;

  // 観戦画面 (TournamentStandby) と同じく、たった今確定した試合の勝者が上がった次の枠を
  // 金色にする。次の試合を準備するまでの間だけ (準備すると観戦画面は対戦表示へ移る)。
  // 予選の試合 (group あり) は決勝表の強調の対象外 — 予選表は QualifyingView が
  // 「直後はそのリーグだけを大きく見せる」表示に切り替えてしまうので、渡さない
  const lastConfirmed = t && !t.armedMatchId ? lastConfirmedMatch(t) : null;
  const bracketFinishedId = lastConfirmed && lastConfirmed.group === undefined
    ? lastConfirmed.id : null;

  if (!state.isConnected) {
    return <Splash title="大会運営" sub="バックエンドに接続中..." />;
  }

  return (
    <div style={s.root}>
      <div style={s.main}>
        <div style={s.board}>
          {!t ? (
            <div style={s.empty}>右のパネルで大会を選ぶと、ここに表が表示されます。</div>
          ) : hasQualifying(t.stage.format) ? (
            <QualifyingView
              state={t} interactive selectedId={selected} onSelect={setSelected}
              finishedMatchId={bracketFinishedId} showTabs maxScale={1.6}
            />
          ) : t.stage.format === 'league' ? (
            <LeagueTable
              matches={t.matches}
              participants={t.participants}
              standings={t.standings ?? []}
              upcomingMatchId={t.armedMatchId}
              interactive
              onSelect={setSelected}
              fit
              maxScale={1.6}
            />
          ) : (
            <BracketView
              matches={t.matches}
              participants={t.participants}
              format={t.stage.format}
              upcomingId={t.armedMatchId}
              finishedId={bracketFinishedId}
              interactive
              selectedId={selected}
              onSelect={setSelected}
              fit
              maxScale={1.6}
            />
          )}
        </div>

        {t && selected && (() => {
          const m = t.matches.find(x => x.id === selected);
          // 決勝トーナメントの1回戦を選んだら、その場で進出者を差し替えられるようにする。
          // 運営パネルの一覧と、表のカードと、どちらからでも直せるのが要件
          const swaps = [m?.slotA, m?.slotB].filter(
            (r): r is Extract<NonNullable<typeof m>['slotA'], { kind: 'group-rank' }> =>
              r?.kind === 'group-rank');

          return (
            <div style={s.selectedBar}>
              <span style={{ flex: 1, minWidth: 0 }}>選択中: {m?.label}</span>
              {swaps.map(r => (
                <QualifierPicker
                  key={`${r.group}:${r.rank}`}
                  state={t}
                  group={r.group}
                  rank={r.rank}
                  compact
                  onChange={(pid: string | null, cascade?: boolean) =>
                    state.tournament.setQualifier(r.group, r.rank, pid, cascade)}
                />
              ))}
              <Button variant="accent" size="sm" onClick={() => state.tournament.arm(selected)}>
                この試合を準備 ▶
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>解除</Button>
            </div>
          );
        })()}
      </div>

      <aside style={s.side}>
        <TournamentPanel
          state={t}
          httpBase={httpBase}
          commands={state.tournament}
          lastError={state.lastError}
          clearError={state.clearError}
          announcement={state.serverStatus?.announcement ?? NO_ANNOUNCEMENT}
          setAnnouncement={state.setAnnouncement}
          mapPreview={{ id: state.serverStatus?.previewMapId ?? null, set: state.previewMap }}
          // 試合カードのボタン: 観戦画面にそのゲームを出し、操作窓を開く
          replay={{
            open: file => { state.replayCommands.load(file); openReplayWindow(roomId); },
            disabled: state.serverStatus?.phase === 'playing',
          }}
          {...(state.serverStatus ? {
            room: {
              status: state.serverStatus,
              start: state.requestStart, nextRound: state.requestNextRound, reset: state.requestReset,
            },
            // 大会の参加者の参加コード (確かめる・印刷する)。接続の丸は配られる一覧から付ける
            appCodes: {
              statuses: state.participantCodes,
              address:  participantAddress(state.serverStatus.localIP, wsUrl),
            },
          } : {})}
          audio={prefs && {
            muted: prefs.muted, bgmMuted: prefs.bgmMuted,
            onChange: m => state.setDisplayPrefs({ muted: m, bgmMuted: m }),
          }}
        />
      </aside>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  root: {
    display: 'flex', height: '100vh', background: BG_ROOT,
    fontFamily: FONT_UI, color: TEXT_PRIMARY, overflow: 'hidden',
  },
  main: {
    flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column',
    padding: 16, gap: 12, overflow: 'hidden',
  },
  board: {
    // 高さの決まった箱にしておくこと (中の表がこの空きに合わせて自分で拡大・縮小する)
    flex: 1, minHeight: 0, background: BG_CARD, borderRadius: RADIUS_MD,
    border: `1px solid ${BORDER_COLOR}`, boxShadow: SHADOW_MD,
    padding: 12, overflow: 'hidden',
  },
  side: {
    width: 420, flexShrink: 0, padding: 16, overflow: 'hidden',
    borderLeft: `1px solid ${BORDER_COLOR}`,
  },
  selectedBar: {
    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
    background: BG_CARD, border: `1px solid ${BORDER_COLOR}`,
    borderRadius: RADIUS_MD, padding: '10px 14px', fontSize: 13,
  },
  empty: {
    height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
    color: TEXT_MUTED, fontSize: 13,
  },
};
