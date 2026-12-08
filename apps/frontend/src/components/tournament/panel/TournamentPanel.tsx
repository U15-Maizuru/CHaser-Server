import { useEffect, useState } from 'react';
import type {
  AnnouncementState, CatalogEntry, MapCatalogEntry, TournamentStatePayload, TournamentSummary,
} from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { fetchMapEntries, fetchProgramEntries, fetchTournaments } from '../../../lib/api';
import { NextActionCard, type RoomControl } from './NextActionCard';
import { DisplayTab, displayPinned } from './DisplayTab';
import { LibraryTab, type LibraryTabProps } from './LibraryTab';
import { ProgressTab, type MatchReplayControl } from './ProgressTab';
import { SettingsTab } from './SettingsTab';
import { MuteSwitch, type PanelAudio } from './MuteSwitch';
import { ResultConfirmDialog } from './ResultConfirmDialog';
import {
  FONT_UI, TEXT_PRIMARY, TEXT_SECONDARY, Callout, EmptyState, Tabs, type TabDef,
} from '../../../ui';

// 運営パネル。上に「今やること」を固定し、その下をタブで切り替える。
//
// 大会を最後まで進めるだけなら上の1枚しか見なくてよく、タブは
//   大会 … 運営する大会を選ぶ・作る・書き出す (結果・大会データ)
//   進行 … 参加アプリの接続、決勝進出者の確認、試合の一覧と巻き戻し
//   表示 … 観戦画面に出すもの (アナウンス・表・名簿・表の見せ方)
//   設定 … 回戦ごとのマップ・同時に行う試合数・オートプレイ
// と、運営の関心ごとに分ける。観戦画面の表示に関わる操作は「表示」に集める。

type PanelTab = 'library' | 'progress' | 'display' | 'settings';

export interface TournamentPanelProps {
  state:      TournamentStatePayload | null;
  httpBase:   string;
  commands:   TournamentCommands;
  lastError:  string | null;
  clearError: () => void;
  /** 観戦画面に出す運営アナウンス (大会ではなくルームの状態なので commands とは別に受ける) */
  announcement:    AnnouncementState;
  setAnnouncement: (patch: Partial<AnnouncementState>) => void;
  /** 観戦画面の音。渡すとヘッダーに消音スイッチが出る */
  audio?:          PanelAudio;
  /** 観戦画面へ映すマップ (いま映している ID と、映す・外す操作)。渡すと「表示」タブに出る */
  mapPreview?:     { id: string | null; set: (id: string | null) => void };
  /** 対戦の部屋の操作 (ゲームスタートなど)。渡すと「今やること」から押せる */
  room?:           RoomControl;
  /** 確定した試合のゲームをリプレイする。渡すと「進行」タブの試合カードにボタンが出る */
  replay?:         MatchReplayControl;
  /**
   * 参加コードの接続状況と案内するアドレス。渡すと「大会」タブの行に「参加コード...」(確認・印刷、
   * 運営開始前の受付) が、「進行」タブの上に運営中の接続状況の1行が出る
   */
  appCodes?:       LibraryTabProps['appCodes'];
}

export function TournamentPanel({
  state, httpBase, commands, lastError, clearError, announcement, setAnnouncement, audio, mapPreview, room, replay,
  appCodes,
}: TournamentPanelProps) {
  const [summaries,  setSummaries]  = useState<TournamentSummary[]>([]);
  const [scanErrors, setScanErrors] = useState<{ id: string; message: string }[]>([]);
  const [programs,   setPrograms]   = useState<CatalogEntry[]>([]);
  const [maps,       setMaps]       = useState<MapCatalogEntry[]>([]);
  // 大会を選ぶ前は「大会」タブしか意味を持たないので、そこから始める
  const [tab, setTab] = useState<PanelTab>('library');

  // どれも取れなければ空のまま (オフラインなら一覧は空・未提出の割り当てや回戦ごとのマップを選べないだけ)
  const refresh = async () => {
    const [tournaments, programList, mapList] = await Promise.all([
      fetchTournaments(httpBase), fetchProgramEntries(httpBase), fetchMapEntries(httpBase),
    ]);
    setSummaries(tournaments.imported);
    setScanErrors(tournaments.errors);
    setPrograms(programList);
    setMaps(mapList);
  };

  useEffect(() => { void refresh(); }, [httpBase, state?.tournamentId]);

  // 大会を選んだら進行へ、終了したら大会一覧へ。運営の視線を追わせない
  useEffect(() => { setTab(state ? 'progress' : 'library'); }, [state?.tournamentId]);

  const awaiting = state?.matches.find(m => m.status === 'awaiting_confirm') ?? null;

  const tabs: TabDef<PanelTab>[] = [
    { id: 'library',  label: '大会' },
    { id: 'progress', label: '進行', ...(state ? {} : { disabledReason: '大会を選ぶと使えます' }) },
    {
      id: 'display', label: '表示',
      ...(state
        ? (displayPinned(state, announcement, mapPreview?.id ?? null)
            ? { marked: true, markTitle: '観戦画面に指定中の表示があります' } : {})
        : { disabledReason: '大会を選ぶと使えます' }),
    },
    { id: 'settings', label: '設定', ...(state ? {} : { disabledReason: '大会を選ぶと使えます' }) },
  ];

  return (
    <div style={s.root}>
      {(state || audio) && (
        <div style={s.head}>
          <div style={s.title}>{state?.name ?? '大会運営'}</div>
          {audio && <MuteSwitch {...audio} />}
        </div>
      )}

      {lastError && <Callout tone="error" onDismiss={clearError}>{lastError}</Callout>}

      <NextActionCard
        state={state} commands={commands} programs={programs} httpBase={httpBase} {...(room ? { room } : {})}
      />

      <Tabs tabs={tabs} active={tab} onSelect={setTab} />

      <div style={s.body}>
        {tab === 'library' && (
          <LibraryTab
            state={state}
            summaries={summaries}
            scanErrors={scanErrors}
            httpBase={httpBase}
            commands={commands}
            refresh={refresh}
            {...(appCodes ? { appCodes } : {})}
          />
        )}
        {tab === 'progress' && (state
          ? (
            <ProgressTab
              state={state} commands={commands}
              {...(replay ? { replay } : {})}
              {...(appCodes ? { appStatuses: appCodes.statuses } : {})}
            />
          )
          : <EmptyState>大会を選ぶと進行状況が出ます。</EmptyState>)}
        {tab === 'display' && (state
          ? (
            <DisplayTab
              state={state} commands={commands}
              announcement={announcement} setAnnouncement={setAnnouncement}
              {...(mapPreview ? { mapPreview: { ...mapPreview, maps } } : {})}
            />
          )
          : <EmptyState>大会を選ぶと観戦画面の表示を切り替えられます。</EmptyState>)}
        {tab === 'settings' && (state
          ? <SettingsTab state={state} maps={maps} commands={commands} />
          : <EmptyState>大会を選ぶと設定できます。</EmptyState>)}
      </div>

      {state && awaiting && (
        <ResultConfirmDialog
          match={awaiting}
          participants={state.participants}
          // 予選リーグの試合は引き分けをそのまま確定できる。1つの大会に予選と決勝が
          // 同居するので、形式ではなくその試合が予選かどうかで決める
          isLeague={awaiting.group !== undefined || state.stage.format === 'league'}
          httpBase={httpBase}
          // 回戦ごとのマップも「固定マップ運用」— リセットしても引き直されないので
          // 同点の再試合では別マップを選ばせる (バックエンドの discardResult と同じ判定)
          requireMapChangeOnRematch={
            (state.stageMaps[awaiting.stage] ?? state.stage.map.catalogId) !== null
          }
          ruleSet={state.ruleSet}
          onConfirm={(winnerSide, note) => commands.confirm(awaiting.id, winnerSide, note)}
          onAcknowledgeTie={() => commands.acknowledgeTie(awaiting.id)}
          onRematch={mapId => commands.discard(awaiting.id, mapId)}
          onWalkover={winnerSide => commands.walkover(awaiting.id, winnerSide)}
        />
      )}
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  root: {
    display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, height: '100%',
    fontFamily: FONT_UI, color: TEXT_PRIMARY,
  },
  head:  { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
  title: {
    flex: 1, minWidth: 0,
    fontSize: 13, fontWeight: 700, color: TEXT_SECONDARY,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  // タブの中身だけがスクロールする。「今やること」は常に見えている必要がある
  body: {
    flex: 1, minHeight: 0, minWidth: 0, overflowY: 'auto',
    display: 'flex', flexDirection: 'column', gap: 12,
  },
};
