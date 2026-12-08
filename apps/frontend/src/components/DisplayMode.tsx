import { useMemo } from 'react';
import type {
  AnnouncementState, BgmTrackKey, DisplayPrefs, ServerPhase, TournamentStatePayload,
} from '@u15/ws-types';
import {
  BGM_SAME_AS_WAIT, DEFAULT_DISPLAY_PREFS, isListDisplayView, loopsOf, NO_ANNOUNCEMENT, SCENE_FADE_MS, volumeOf,
} from '@u15/ws-types';
import { useGameState } from '../hooks/useGameState';
import { useMuteOverride } from '../hooks/useMuteOverride';
import { useGamePhaseSound } from '../hooks/useGamePhaseSound';
import { useStartCountdown } from '../hooks/useStartCountdown';
import { useBgm } from '../hooks/useBgm';
import { useSceneTransition } from '../hooks/useSceneTransition';
import { useFrozenTournamentState } from '../hooks/useFrozenTournamentState';
import { useCurrentMap } from '../hooks/useCurrentMap';
import { useMapCatalogPreview } from '../hooks/useMapCatalogPreview';
import { MainWindow } from './MainWindow';
import { MultiLaneDisplay } from './MultiLaneDisplay';
import { FitArea } from './FitArea';
import { MapPreview } from './MapPreview';
import { AnnouncementScreen } from './AnnouncementScreen';
import { displayQualifyingPhase } from './tournament/board/QualifyingView';
import type { QualifyingPhase } from './tournament/board/QualifyingView';
import { TournamentFinale } from './tournament/board/TournamentFinale';
import { TournamentStandby } from './tournament/board/TournamentStandby';
import { ParticipantListScreen } from './tournament/board/ParticipantListScreen';
import { OpeningScreen } from './tournament/board/OpeningScreen';
import { isTournamentComplete } from '../lib/tournamentResult';
import { scoringContextOf } from '../lib/koryuDisplay';
import { BG_ROOT, PENALTY_COLOR, Splash } from '../ui';
import { SetupWaiting } from './SetupWaiting';

// ── 観客に出している画面 ──────────────────────────────────────────────────────
//
// 対戦中 (playing) はどの場合も盤面が主役。それ以外は大会運営中かどうかと
// armedMatchId が分かれ目になる:
//
//   armed 無し … 運営を始めた直後 / 試合を確定した直後 → 表だけを大きく見せる
//   armed 有り … 「この試合を準備」以降 → 準備画面、対戦が終われば結果画面
//
// 確定しても phase は 'finished' のまま (バックエンドはルームに触れない) なので、
// armedMatchId を見ないと結果画面から抜けられない。最後の試合には次の arm も無い。
//
// 予選ありの大会では「予選表 / 決勝表 のどちらを出すか」を運営パネルが決める
// (運営席の表示とは連動しない)。全工程が終わったうえで決勝側を見ていれば表彰画面。

type DisplayScene =
  'award' | 'standby' | 'waiting' | 'playing' | 'result' | 'preview' | 'announce' | 'list'
  | 'opening-still' | 'opening' | 'lanes' | 'replay';

/** 並列実行中か (レーンが2本以上あり、どれかが対戦を抱えている) */
function isRunningParallel(t: TournamentStatePayload | null | undefined): boolean {
  return !!t && t.lanes.length > 1 && t.lanes.some(l => l.armedMatchId !== null);
}

export function displayScene(
  phase:         ServerPhase,
  tournament:    TournamentStatePayload | null | undefined,
  groupPhase:    QualifyingPhase,
  previewMapId:  string | null,
  announcement:  AnnouncementState,
): DisplayScene {
  // **並列実行中は分割画面がすべてに優先する。**
  //
  // このとき主レーンの phase / armedMatchId だけを見ても正しい場面にならない —
  // 主レーンが空いていて副レーンだけが戦っている、という状態が普通に起きるため。
  // 空き時間の割り込み (アナウンス・マッププレビュー) も、全レーンが空くまで出さない
  // (どこかで対戦が走っている間に観戦画面を差し替えると、その対戦が見えなくなる)
  if (isRunningParallel(tournament)) return 'lanes';

  const base = baseDisplayScene(phase, tournament, groupPhase);
  // 運営が出している割り込み (アナウンス / 手動マッププレビュー) は、対戦の空き時間
  // (waiting/standby) だけを置き換える。対戦中・結果表示・表彰中は割り込まない
  if (base !== 'waiting' && base !== 'standby') return base;
  // アナウンスのほうが強い。休憩の案内を出したいのに、消し忘れたプレビューが
  // 残っているせいで出ない、という取りこぼしを作らない。
  // 文面が空なら出さない (真っ白な画面になる)
  if (announcement.visible && (announcement.title !== '' || announcement.body !== '')) {
    return 'announce';
  }
  // 運営が名簿 (参加者一覧 / 決勝進出者) を選んでいる間。アナウンスの次に強く、
  // マッププレビューよりは強い (どちらも運営が明示して出すもの。
  // armMatch が 'auto' に戻すので次の試合には残らない)
  if (tournament && isListDisplayView(tournament.displayView)) return 'list';
  // オープニング (運営開始直後に自動で出る / 運営が出し直す)。名簿と同じ枠で、
  // 同じ displayView の値なので名簿と同時には立たない。運営が「流す」を押すまでは静止画
  if (tournament?.displayView === 'opening') {
    return tournament.openingStartedAt === null ? 'opening-still' : 'opening';
  }
  if (previewMapId) return 'preview';
  return base;
}

export function baseDisplayScene(
  phase:      ServerPhase,
  tournament: TournamentStatePayload | null | undefined,
  groupPhase: QualifyingPhase,
): Exclude<DisplayScene, 'preview'> {
  // 両ゲーム終了・確定待ち (awaiting_confirm) の間も armedMatchId は残ったままだが、
  // トーナメント表 (standby) へは進めない。運営が「この結果で確定」を押す前の状態を
  // 観客に見せると、運営が裁定で結果を変える可能性のある間に確定済みのような表示を
  // 出すことになる。確定を押すまでは盤面の結果画面 (result) を見せ続け、
  // armedMatchId が外れた瞬間 (= 確定した瞬間) にだけトーナメント表へ切り替える。
  //
  // ただし同点は確定できない (再試合か審判裁定が要る) ので、armedMatchId は
  // すぐには外れない。運営が「この結果で確定」で同点を認めた (tieAcknowledged) 時点で、
  // このあと再試合/裁定のどちらを選ぶかを待つ間も、トーナメント表 (スコアと「引き分け」)
  // へ進めてよい — 盤面に留め置く理由はもう無い
  if (tournament && phase !== 'playing') {
    if (groupPhase === 'bracket' && isTournamentComplete(tournament)) return 'award';
    if (!tournament.armedMatchId)                                     return 'standby';
    const armed = tournament.matches.find(m => m.id === tournament.armedMatchId);
    if (armed?.status === 'awaiting_confirm' && armed.tieAcknowledged) return 'standby';
  }
  if (phase === 'playing')  return 'playing';
  if (phase === 'finished') return 'result';
  return 'waiting';
}

// 場面ごとに鳴らす BGM。決着後 (result) を接続待ちと分けているのは、決着した盤面を
// 見せる時間と、次のプログラムを待つ時間とで会場の空気が違うため。
// 大会の対戦表 (standby = 結果確定後にスコア・対戦表を出す画面) は専用の曲を選べる。
// 既定は接続待ちと同じ曲 (BGM_SAME_AS_WAIT) — どちらも次の対戦を待つ場面で、
// 分ける必要が無い会場の設定を変えないため。
// playing だけは currentRound (2ゲーム制の1ゲーム目/2ゲーム目) も見て選ぶ
const BGM_KEY_OF_SCENE: Record<DisplayScene, (round: 0 | 1) => BgmTrackKey> = {
  award:   () => 'bgmTrackAward',
  standby: () => 'bgmTrackStandby',
  waiting: () => 'bgmTrackWait',
  playing: round => round === 1 ? 'bgmTrack1' : 'bgmTrack0',
  result:  () => 'bgmTrackResult',
  preview: () => 'bgmTrackWait',
  // 運営アナウンス中も「次の対戦を待つ場面」なので待機中と同じ曲
  announce: () => 'bgmTrackWait',
  list:    () => 'bgmTrackWait',
  // 静止画 (流す前) と流し始めてからで曲を分ける。静止画の既定は無音
  'opening-still': () => 'bgmTrackOpeningStill',
  opening: () => 'bgmTrackOpening',
  // 並列実行中は対戦曲。レーンごとに第1/第2ゲームがばらけるので、常に第1ゲームの曲にする
  lanes:   () => 'bgmTrack0',
  // 使わない (リプレイ中は BGM を流さない。DisplayMode 側で 'none' にする)
  replay:  () => 'bgmTrack0',
};

/**
 * 場面で鳴らす曲と、その実際の音量。「接続待ちと同じ」の対戦表は曲も音量も接続待ちのものを使う
 * (同じ曲を別の音量で鳴らす設定は選べない — 設定画面でも音量を固定して見せている)。
 */
export function bgmOf(
  p: DisplayPrefs, scene: DisplayScene, round: 0 | 1,
  /** 大会運営に紐付かない単体試合か */
  solo = false,
): { track: string; volume: number; loop: boolean } {
  let key = BGM_KEY_OF_SCENE[scene](round);
  // 単体試合の接続待ち・マッププレビューは常に無音 (設定項目にはしない — 選べるほどの違いではなく、
  // 設定画面がうるさくなる)。**アナウンス・名簿は対象外** — 運営が明示して出すもので、
  // その間まで無音にすると「出したのに何も起きない」になる。大会中の待機は solo ではないので鳴る
  if (solo && (scene === 'waiting' || scene === 'preview')) {
    return { track: 'none', volume: 0, loop: true };
  }
  // 「接続待ちと同じ」は曲も音量もループも接続待ちのものを使う
  if (key === 'bgmTrackStandby' && p.bgmTrackStandby === BGM_SAME_AS_WAIT) key = 'bgmTrackWait';
  return {
    track:  p[key],
    volume: volumeOf(p.bgmVolume, p.trackVolumes, key),
    loop:   loopsOf(p.trackLoops, key),
  };
}

// 画面の暗転はこの単位で判定する。playing と result は同じ MainWindow をそのまま出し続ける
// (盤面の上に結果を重ねるだけ) ので、両者の間に切り替えは無く暗転もしない。
type VisualGroup =
  'award' | 'standby' | 'waiting' | 'match' | 'preview' | 'announce' | 'list' | 'opening' | 'lanes';

function visualGroupOf(scene: DisplayScene): VisualGroup {
  // リプレイも盤面を出す場面。対戦と同じ MainWindow をそのまま使う
  if (scene === 'playing' || scene === 'result' || scene === 'replay') return 'match';
  // 静止画から流し始めるときは暗転を挟まない (同じ画面に動きが付くだけ)
  if (scene === 'opening-still') return 'opening';
  return scene;
}

export function DisplayMode({ wsUrl, roomId, httpBase }: { wsUrl: string; roomId: string; httpBase: string }) {
  const state   = useGameState(wsUrl, roomId);
  const { serverStatus, snapshot, turnInfo, gameEnd, isConnected, tournamentState, replay } = state;
  const prefs = serverStatus?.displayPrefs ?? DEFAULT_DISPLAY_PREFS;

  // 表示・BGM 選曲・タイトル等はコントロールパネルが決めて全観戦画面に配信する値をそのまま使う。
  // SE/BGM のミュートだけは、ブラウザで観戦している端末ごとに上書きできる (自分の音量として)。
  // 会場の Electron 表示ウィンドウ (プロジェクタ等) には上書き UI を出さない
  const isBrowserSpectator = !window.electronAPI;
  const { override: muteOverride, setOverride: setMuteOverride } = useMuteOverride();
  const effectiveMuted    = isBrowserSpectator && muteOverride !== null ? muteOverride : prefs.muted;
  const effectiveBgmMuted = isBrowserSpectator && muteOverride !== null ? muteOverride : prefs.bgmMuted;

  const phase = serverStatus?.phase ?? 'setup';
  // 大会中でなければ結果は使われない
  const groupView = displayQualifyingPhase(tournamentState);

  // 運営がマップ管理画面から手動プレビューを出しているか (ServerManager 側で対戦開始時に
  // 自動で null に戻る、永続化しない一時状態)
  const previewMapId = serverStatus?.previewMapId ?? null;

  // 運営が観戦画面へ出している休憩・再開時刻などの案内 (文面は残したまま出し入れできる)
  const announcement = serverStatus?.announcement ?? NO_ANNOUNCEMENT;

  // いま観客に出すべき画面。BGM の曲選び (BGM_OF_SCENE) と awarding 判定は、鳴らす音を
  // 即座に切り替えるためこの値をそのまま見る。描画だけは下の displayedGroup (暗転を挟んで
  // 遅れて切り替わる方) を見る — 条件を増やすと画面と音の食い違いが起きるので、
  // 「画面用に何を出すか」と「音用に何を鳴らすか」は常にこの scene 一つから決める
  // リプレイ中は他のどの場面よりも優先して盤面を出す (開く側が対戦中でないことを確かめている)
  const scene = replay.active
    ? 'replay'
    : displayScene(phase, tournamentState, groupView.phase, previewMapId, announcement);

  // リプレイ中は phase='setup' のままなので、盤面・効果音には「再生中 / 最後まで来た」を渡す
  const shownPhase: ServerPhase = replay.active ? (replay.index >= replay.last ? 'finished' : 'playing') : phase;
  const soundStatus = useMemo(
    () => (replay.active && serverStatus ? { ...serverStatus, phase: shownPhase } : serverStatus),
    [replay.active, serverStatus, shownPhase],
  );

  // 画面の切り替え自体は即座にせず、BGM のクロスフェードと同じ長さの暗転を挟む
  // (useSceneTransition のコメント参照)。以下の出し分けは displayedGroup だけを見る
  const currentGroup = visualGroupOf(scene);
  const { displayed: displayedGroup, curtain } = useSceneTransition(currentGroup);

  // 試合結果を確定した瞬間、tournamentState は (armedMatchId=null, 該当試合 status='done') に
  // 即座に更新される。この変化そのものは正しいが、暗転が閉じ切って画面を隠す前に
  // MainWindow が再描画されると、大会登録名からプログラム自己申告名への切り替わりや、
  // BOT予選の合計得点が決勝の獲得アイテム数表示に戻る切り替わりが暗転前に一瞬見えてしまう。
  // displayedGroup がまだ切り替わっていない (= 暗転が閉じていない) 間は、MainWindow に渡す
  // tournamentState (と、それに依存する得点表示の文脈) を直前の値のまま凍結する
  const replayScoring = useMemo(() => scoringContextOf(null, prefs.scoreDisplayMode), [prefs.scoreDisplayMode]);
  const tournamentForMatch = useFrozenTournamentState(tournamentState, currentGroup === displayedGroup);
  const scoring = useMemo(
    () => scoringContextOf(tournamentForMatch, prefs.scoreDisplayMode),
    [tournamentForMatch, prefs.scoreDisplayMode],
  );

  // 対戦画面がマウントされた瞬間 (暗転が閉じきった瞬間) から開始カウントダウンを進める。
  // ServerManager の startDelayMs 側に暗転ぶん (SCENE_FADE_MS) の余裕を足してあるので、
  // 最初の目盛り (1秒後) が来るより前に明転が終わり、観客には常に "3" から見える
  const countdown = useStartCountdown(displayedGroup === 'match' && !replay.active, turnInfo);

  // 並列実行中は SE を鳴らさない。N面ぶんの決着音・ターン音が重なると何も聞き取れず、
  // どれか1面だけ鳴らしても他の面と食い違って見える。音は BGM 1本に絞る
  useGamePhaseSound({
    httpBase, snapshot, serverStatus: soundStatus, gameEnd, turnInfo, countdown,
    awarding: scene === 'award',
    // リプレイは等速で再生して進んだコマだけ音を付ける (replay.sound をサーバーが決める)
    muted: effectiveMuted || (replay.active && !replay.sound), enabled: scene !== 'lanes',
    volumeFor: key => volumeOf(prefs.seVolume, prefs.trackVolumes, key),
  });
  // 対戦中の BGM は開始カウントダウンが終わってから鳴らす (カウント中は無音)。
  // 合図に turnInfo を使うのは、phase が playing になった時点ではまだカウント中で、
  // かつ **カウントの残り秒は effect で入るため最初の描画では null** になるから。
  // 残り秒で判定すると、その1描画のあいだだけ曲が鳴り出してしまう。
  const holdingBgm = scene === 'playing' && !turnInfo;
  const bgm = bgmOf(prefs, scene, serverStatus?.currentRound ?? 0, !tournamentState);
  useBgm(httpBase, holdingBgm || scene === 'replay' ? 'none' : bgm.track, effectiveBgmMuted, true, bgm.volume, bgm.loop);
  // 待機中にこれから戦うマップを見せる (対戦中は盤面そのものが出るので使わない)
  const { currentMap } = useCurrentMap(httpBase, roomId, isConnected, serverStatus);
  // 手動プレビュー中のマップ本体 (ライブラリの1件、room には触れない)
  const manualPreview = useMapCatalogPreview(httpBase, previewMapId);

  if (!isConnected) {
    return (
      <Splash title={prefs.displayTitle} sub="バックエンドに接続中...">
        {isBrowserSpectator && (
          <MuteToggle muted={effectiveMuted} onToggle={() => setMuteOverride(!effectiveMuted)} />
        )}
      </Splash>
    );
  }

  let content: React.ReactNode;
  if (displayedGroup === 'award' && tournamentState) {
    content = <TournamentFinale state={tournamentState} displayTitle={prefs.displayTitle} />;
  } else if (displayedGroup === 'standby' && tournamentState) {
    content = (
      <TournamentStandby
        state={tournamentState}
        displayTitle={prefs.displayTitle}
        groupPhase={groupView.phase}
        holdingGroupResult={groupView.holdingResult}
      />
    );
  } else if (displayedGroup === 'lanes' && tournamentState) {
    content = (
      <MultiLaneDisplay wsUrl={wsUrl} lanes={tournamentState.lanes} prefs={prefs} />
    );
  } else if (displayedGroup === 'opening' && tournamentState) {
    content = <OpeningScreen state={tournamentState} displayTitle={prefs.displayTitle} />;
  } else if (displayedGroup === 'list' && tournamentState) {
    content = <ParticipantListScreen state={tournamentState} displayTitle={prefs.displayTitle} />;
  } else if (displayedGroup === 'announce') {
    content = <AnnouncementScreen announcement={announcement} displayTitle={prefs.displayTitle} />;
  } else if (displayedGroup === 'preview') {
    content = manualPreview ? (
      <div style={previewRootStyle}>
        <FitArea maxScale={3}>
          <MapPreview map={manualPreview.data} theme={prefs.theme} flip={false} label={manualPreview.displayName} />
        </FitArea>
      </div>
    ) : null;
  } else if (displayedGroup === 'waiting') {
    content = (
      <SetupWaiting
        serverStatus={serverStatus}
        displayTitle={prefs.displayTitle}
        tournament={tournamentState}
        groupPhase={groupView.phase}
        currentMap={currentMap}
        theme={prefs.theme}
        soloScoringMode={prefs.scoreDisplayMode}
      />
    );
  } else {
    content = (
      <div style={{ height: '100vh' }}>
        <MainWindow
          snapshot={snapshot}
          turnInfo={turnInfo}
          gameEnd={gameEnd}
          serverStatus={serverStatus}
          isConnected={isConnected}
          phase={shownPhase}
          theme={prefs.theme}
          veilAlpha={prefs.veilAlpha}
          variant="display"
          countdown={countdown}
          displayTitle={prefs.displayTitle}
          scoring={replay.active ? replayScoring : scoring}
          // リプレイの選手名は記録に入っている。いま準備中の試合の名前で上書きしない
          tournament={replay.active ? null : tournamentForMatch}
        />
      </div>
    );
  }

  return (
    <>
      {content}
      {replay.active && <div style={replayFrameStyle} data-testid="replay-frame" />}
      <div style={{ ...curtainStyle, opacity: curtain }} />
      {/* 対戦中 (match) は盤面上部のプレイヤー名表示と重なるので出さない */}
      {isBrowserSpectator && displayedGroup !== 'match' && (
        <MuteToggle muted={effectiveMuted} onToggle={() => setMuteOverride(!effectiveMuted)} />
      )}
    </>
  );
}

/**
 * 「いま見ているのはリプレイ」と一目で分かる印。盤面の周りをオレンジの枠で囲む。
 * 対戦中の盤面と同じ MainWindow を使っているので、印が無いと生の対戦と見分けがつかない。
 * 文字の札は置かない — 左右のパネルも上のスコアバーも埋まっていて、どこに置いても何かに被る。
 * 何手目かなどは操作窓に出る。
 */
const REPLAY_COLOR = PENALTY_COLOR; // 自滅の罰点と同じオレンジ。盤面の青/赤/金とは被らない

const replayFrameStyle: React.CSSProperties = {
  position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 9000,
  boxShadow: `inset 0 0 0 6px ${REPLAY_COLOR}`,
};

/**
 * ブラウザ観戦者だけに出す、自分の端末用のミュート切り替え。会場の Electron 表示ウィンドウ
 * (プロジェクタ等、観客の目に触れる画面) には出さない — DisplayMode 側で isBrowserSpectator を見て出し分ける
 */
function MuteToggle({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} style={muteToggleStyle}>
      {muted ? 'ミュート解除' : 'ミュート'}
    </button>
  );
}

const muteToggleStyle: React.CSSProperties = {
  position: 'fixed', top: 12, right: 12, zIndex: 10000,
  padding: '6px 12px', borderRadius: 999, border: 'none',
  background: 'rgba(0, 0, 0, 0.55)', color: '#fff',
  fontSize: 12, fontWeight: 700, letterSpacing: '0.04em',
  cursor: 'pointer',
};

// 場面切り替えの暗転。displayedGroup が裏で入れ替わる間、画面全体を黒で覆う
const curtainStyle: React.CSSProperties = {
  position: 'fixed', inset: 0, background: '#000',
  transition: `opacity ${SCENE_FADE_MS}ms ease`,
  pointerEvents: 'none', zIndex: 9999,
};

// 手動プレビュー中。タイトルやチームカードは出さず、マップだけを画面いっぱいに表示する
const previewRootStyle: React.CSSProperties = {
  height: '100vh', boxSizing: 'border-box', padding: '20px 16px',
  background: BG_ROOT,
};
