import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClientStatusPayload, InlineMapData, MapCatalogEntry, SoundKey } from '@u15/ws-types';
import { DEFAULT_DISPLAY_PREFS, MapObject, NO_ANNOUNCEMENT } from '@u15/ws-types';
import { useGameState } from '../hooks/useGameState';
import { useMatchConfig } from '../hooks/useMatchConfig';
import { useMapGenParams, toMapParams } from '../hooks/useMapGenParams';
import { useCurrentMap } from '../hooks/useCurrentMap';
import { useFrozenTournamentState } from '../hooks/useFrozenTournamentState';
import { useEnvConfig } from '../hooks/useEnvConfig';
import { useGamePhaseSound } from '../hooks/useGamePhaseSound';
import { useStartCountdown } from '../hooks/useStartCountdown';
import { useControlServerSync } from '../hooks/useControlServerSync';
import {
  downloadMapFile, deleteMusicFile, deleteSoundFile, fetchCurrentMap, saveMapToLibrary, uploadMusic, uploadSound,
} from '../lib/api';
import { openMapEditorWindow, openReplayWindow, openTournamentWindow } from '../lib/appWindows';
import { scoringContextOf } from '../lib/koryuDisplay';
import { participantAddress } from '../lib/participantCodePrint';
import { Splash } from '../ui';
import { StartupDialog } from './StartupDialog';
import { MainWindow } from './MainWindow';
import { BottomBar } from './BottomBar';
import { SettingDialog } from './SettingDialog';
import { MapEditorDialog } from './MapEditorDialog';
import { defaultEditableMap, toInlineMapData, type EditableMap } from './mapEditor/editableMap';
import { MapLibraryDialog } from './MapLibraryDialog';
import { ProgramLibraryDialog } from './ProgramLibraryDialog';
import { ParticipantCodesDialog } from './ParticipantCodesDialog';

// コントロール窓。セットアップ (対戦の準備) と対戦中の盤面、フッターの操作、各種ダイアログを持つ。

export function ControlMode({ wsUrl, httpBase, roomId }: { wsUrl: string; httpBase: string; roomId: string }) {
  const state = useGameState(wsUrl, roomId);
  const { config: matchConfig, update: updateMatchConfig } = useMatchConfig();
  const { params: mapGenParams }               = useMapGenParams();
  const { envConfig, update: updateEnvConfig } = useEnvConfig();
  const { serverStatus, isConnected, gameEnd, snapshot } = state;
  const displayPrefs = serverStatus?.displayPrefs ?? DEFAULT_DISPLAY_PREFS;

  // 「接続中...」の全画面差し替えは初回接続前だけにする。一度繋がったあとの瞬断
  // (例: window.confirm() でレンダラーが一瞬ブロックされる間の再接続) のたびに
  // 全部差し替えると、開いていたダイアログ (マップ管理など) ごと消えて「一旦閉じる」
  // ように見えてしまう。再接続中かどうかは BottomBar の CONNECTED/DISCONNECTED
  // バッジで十分に伝わるので、初回接続後は UI を保ったまま裏で再接続させる。
  const hasConnectedOnce = useRef(false);
  if (isConnected) hasConnectedOnce.current = true;

  // コントロール窓には場面転換の暗転が無いので、phase の変化がそのままカウントダウン開始の合図
  const countdown = useStartCountdown(serverStatus?.phase === 'playing', state.turnInfo);

  // コントロール窓では SE を鳴らさない (観戦窓との二重再生を防ぐため)
  useGamePhaseSound({
    httpBase: httpBase,
    snapshot, serverStatus, gameEnd, turnInfo: state.turnInfo, countdown,
    awarding: false, muted: displayPrefs.muted, enabled: false,
  });

  const [showSettings,       setShowSettings]       = useState(false);
  const [showMapLibrary,     setShowMapLibrary]     = useState(false);
  const [showMapEditor,      setShowMapEditor]      = useState(false);
  const [showProgramLibrary, setShowProgramLibrary] = useState(false);
  const [showParticipantCodes, setShowParticipantCodes] = useState(false);
  const [editorSeed,         setEditorSeed]         = useState<EditableMap | null>(null);

  // 今出ているマップ (観戦窓の待機画面と同じフックを使う)
  const { currentMap, refresh: refreshCurrentMap } = useCurrentMap(
    httpBase, roomId, isConnected, serverStatus);

  const phase        = serverStatus?.phase ?? 'setup';
  const roundResults = serverStatus?.roundResults ?? [];
  // マップを差し替えてよいか (バックエンドの RoundController.canEditMap と同じ条件)
  const canEditMap   = phase === 'setup' && roundResults.length === 0;

  // 大会運営パネルで試合結果を確定すると、tournamentState は armedMatchId=null へ
  // 即座に更新される (DisplayMode.tsx のコメント参照)。コントロール窓には暗転が無く
  // MainWindow を出し続けるので、対策なしだと確定した瞬間にサイドパネルの合計得点が
  // BOT予選の得点式から決勝の獲得アイテム数式に切り替わって見えてしまう。setup 中
  // (次の試合の準備中) だけ tournamentState を追いかけ、対戦が始まったら (phase が
  // setup を離れたら) 結果確定を挟んでも次の setup に戻るまでその値を凍結する
  const tournamentForMatch = useFrozenTournamentState(state.tournamentState, phase === 'setup');

  // ターンごとに再レンダーされる MainWindow に渡す値なので、tournamentState/scoreDisplayMode
  // が変わらない限り armedMatchOf の再探索をしないよう memo する (MainWindow 側の
  // armedMatchNames と同じ方針)
  const scoring = useMemo(
    () => scoringContextOf(tournamentForMatch, displayPrefs.scoreDisplayMode),
    [tournamentForMatch, displayPrefs.scoreDisplayMode],
  );

  // 2ゲーム制/リピート/デモはサーバーが真実を持つ状態 (ServerStatusPayload) なので、
  // クライアントにキャッシュを持たず、そのまま表示してそのまま送る。ローカルに下書きを
  // 溜めると、コントロール窓を複数開いたときに互いの古い値で上書きし合う。

  // 手動操作コントローラー: スロットが「手動」に設定されたら独立ウィンドウを自動で開く
  useEffect(() => {
    serverStatus?.clients.forEach((c, i) => {
      if (c.type === 'manual') void window.electronAPI?.openManualWindow(i as 0 | 1);
    });
  }, [serverStatus?.clients]);

  const { commitMatchConfig } = useControlServerSync(state, { matchConfig, mapGenParams, envConfig, canEditMap });

  const handleApplyMapParams = () => {
    state.setMapParams(toMapParams(mapGenParams));
  };

  const handleUploadMusic = (file: File) => uploadMusic(httpBase, file);
  const handleDeleteMusic = (filename: string) => deleteMusicFile(httpBase, filename);
  const handleUploadSound = (key: SoundKey, file: File) => uploadSound(httpBase, key, file);
  const handleDeleteSound = (filename: string) => deleteSoundFile(httpBase, filename);

  const openMapEditor = async () => {
    const data = await fetchCurrentMap(httpBase, roomId);
    setEditorSeed(data
      ? { field: data.field as MapObject[][], size: data.size, turn: data.turn, teamFirstPoint: data.teamFirstPoint }
      : defaultEditableMap);
    setShowMapEditor(true);
  };

  const handleApplyMapEntry = (entry: MapCatalogEntry) => {
    state.loadMap(entry.id);
    void refreshCurrentMap();
  };

  const handleMapEditorApply = (map: EditableMap) => {
    state.loadMapData(toInlineMapData(map));
    void refreshCurrentMap();
  };

  // ランダム生成・エディタ由来のマップを残す手段。ライブラリ保存もダウンロードも
  // 「今出ているマップ」に対して働くので、エディタとマップ列の両方から同じものを使う。
  // 成功したかどうかは呼び出し元 (マップエディタ) が画面に出すので、そのまま返す。
  const saveMap = (data: InlineMapData, displayName: string) => saveMapToLibrary(httpBase, displayName, data);
  const downloadMap = (data: InlineMapData, displayName: string) => downloadMapFile(httpBase, displayName, data);

  if (!isConnected && !hasConnectedOnce.current) {
    return <Splash title={displayPrefs.displayTitle} sub="バックエンドに接続中..." />;
  }

  return (
    <>
      {showSettings && (
        <SettingDialog
          displayPrefs={displayPrefs}
          envConfig={envConfig}
          status={serverStatus ?? defaultStatus}
          matchConfig={matchConfig}
          darkMode={serverStatus?.darkMode ?? false}
          httpBase={httpBase}
          onSetDisplayPrefs={state.setDisplayPrefs}
          onSaveEnv={updateEnvConfig}
          onSetDarkMode={state.setDarkMode}
          onSetDoubleMode={state.setDoubleMode}
          onSetRepeatMode={state.setRepeatMode}
          onSetDemoMode={state.setDemoMode}
          onChangeMatchConfig={updateMatchConfig}
          onCommitMatchConfig={commitMatchConfig}
          onSetPorts={state.setPorts}
          onUploadMusic={handleUploadMusic}
          onDeleteMusic={handleDeleteMusic}
          onUploadSound={handleUploadSound}
          onDeleteSound={handleDeleteSound}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showMapLibrary && (
        <MapLibraryDialog
          httpBase={httpBase}
          onClose={() => setShowMapLibrary(false)}
          previewMapId={state.serverStatus?.previewMapId ?? null}
          onPreviewMap={state.previewMap}
          onOpenEditor={entry => openMapEditorWindow(roomId, entry?.id ?? null)}
        />
      )}

      {showMapEditor && editorSeed && (
        <MapEditorDialog
          initialMap={editorSeed}
          theme={displayPrefs.theme}
          httpBase={httpBase}
          onApply={handleMapEditorApply}
          onSaveToLibrary={(map, name) => saveMap(toInlineMapData(map), name)}
          onDownload={(map, name) => downloadMap(toInlineMapData(map), name)}
          onClose={() => setShowMapEditor(false)}
        />
      )}

      {showProgramLibrary && (
        <ProgramLibraryDialog
          httpBase={httpBase}
          onClose={() => setShowProgramLibrary(false)}
        />
      )}

      {showParticipantCodes && (
        <ParticipantCodesDialog
          entries={state.participantCodes}
          address={participantAddress((serverStatus ?? defaultStatus).localIP, wsUrl)}
          onIssue={state.issueParticipantCodes}
          onRevoke={state.revokeParticipantCode}
          onClose={() => setShowParticipantCodes(false)}
        />
      )}

      <div style={controlLayout}>
        <div style={controlContent}>
          {phase === 'setup' ? (
            <StartupDialog
              status={serverStatus ?? defaultStatus}
              httpBase={httpBase}
              roomId={roomId}
              displayTitle={displayPrefs.displayTitle}
              theme={displayPrefs.theme}
              currentMap={currentMap}
              canEditMap={canEditMap}
              onSetClient={state.setClient}
              participantCodes={state.participantCodes}
              onDeleteProgram={state.deleteProgram}
              onOpenLibraryManager={() => setShowProgramLibrary(true)}
              onApplyMapEntry={handleApplyMapEntry}
              onApplyMapParams={handleApplyMapParams}
              onOpenMapEditor={() => void openMapEditor()}
              onSaveCurrentMap={name => { if (currentMap) void saveMap(currentMap, name); }}
              onDownloadCurrentMap={name => { if (currentMap) void downloadMap(currentMap, name); }}
              onOpenMapLibrary={() => setShowMapLibrary(true)}
            />
          ) : (
            <MainWindow
              snapshot={state.snapshot}
              turnInfo={state.turnInfo}
              gameEnd={state.gameEnd}
              serverStatus={serverStatus}
              isConnected={isConnected}
              phase={phase}
              theme={displayPrefs.theme}
              veilAlpha={displayPrefs.veilAlpha}
              variant="control"
              countdown={countdown}
              displayTitle={displayPrefs.displayTitle}
              scoring={scoring}
              tournament={tournamentForMatch}
            />
          )}
        </div>

        <BottomBar
          isConnected={isConnected}
          status={serverStatus ?? defaultStatus}
          onStart={state.requestStart}
          onNextRound={state.requestNextRound}
          onRepeat={state.requestRepeat}
          onReset={state.requestReset}
          onOpenMapLibrary={() => setShowMapLibrary(true)}
          onOpenProgramLibrary={() => setShowProgramLibrary(true)}
          onOpenParticipantCodes={() => setShowParticipantCodes(true)}
          onOpenTournament={() => openTournamentWindow(roomId)}
          onOpenReplay={() => openReplayWindow(roomId)}
          tournamentName={state.tournamentState?.name ?? null}
          onOpenSettings={() => setShowSettings(true)}
          onToggleFullscreen={window.electronAPI
            ? () => void window.electronAPI?.toggleDisplayFullscreen()
            : undefined}
        />
      </div>
    </>
  );
}

const controlLayout: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', height: '100vh',
};

const controlContent: React.CSSProperties = {
  flex: 1, minHeight: 0, overflow: 'hidden',
};

const defaultStatus = {
  phase:        'setup' as const,
  localIP:      '...',
  clients: [
    { type: 'process' as const, state: 'waiting' as const, name: '', ip: '', port: 2009 },
    { type: 'process' as const, state: 'waiting' as const, name: '', ip: '', port: 2010 },
  ] as [ClientStatusPayload, ClientStatusPayload],
  doubleMode:   false,
  repeatMode:   false,
  demoMode:     false,
  currentRound: 0 as const,
  roundResults: [],
  darkMode:     false,
  mapSource:    { kind: 'random' as const },
  displayPrefs: DEFAULT_DISPLAY_PREFS,
  previewMapId: null,
  announcement: NO_ANNOUNCEMENT,
};
