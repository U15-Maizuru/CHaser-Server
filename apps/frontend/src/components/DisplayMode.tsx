import { useMemo } from 'react';
import type {
  AnnouncementState, BgmTrackKey, DisplayPrefs, ServerPhase,
} from '@u15/ws-types';
import {
  DEFAULT_DISPLAY_PREFS, loopsOf, NO_ANNOUNCEMENT, SCENE_FADE_MS, volumeOf,
} from '@u15/ws-types';
import { useGameState } from '../hooks/useGameState';
import { useMuteOverride } from '../hooks/useMuteOverride';
import { useGamePhaseSound } from '../hooks/useGamePhaseSound';
import { useStartCountdown } from '../hooks/useStartCountdown';
import { useBgm } from '../hooks/useBgm';
import { useSceneTransition } from '../hooks/useSceneTransition';
import { useCurrentMap } from '../hooks/useCurrentMap';
import { useMapCatalogPreview } from '../hooks/useMapCatalogPreview';
import { MainWindow } from './MainWindow';
import { FitArea } from './FitArea';
import { MapPreview } from './MapPreview';
import { BG_ROOT, PENALTY_COLOR, Splash } from '../ui';
import { SetupWaiting } from './SetupWaiting';
import { AnnouncementScreen } from './AnnouncementScreen';

// ── 観客に出している画面 ──────────────────────────────────────────────────────
//
// 対戦中 (playing) と決着後 (result) は盤面が主役。それ以外の待機中は、運営が出している
// 割り込み (アナウンス / 手動マッププレビュー) があればそれを、無ければ接続待ちの画面を出す。

type DisplayScene = 'waiting' | 'playing' | 'result' | 'preview' | 'announce' | 'replay';

export function displayScene(
  phase:         ServerPhase,
  previewMapId:  string | null,
  announcement:  AnnouncementState,
): DisplayScene {
  const base = baseDisplayScene(phase);
  // 運営が出している割り込み (アナウンス / 手動マッププレビュー) は、対戦の空き時間
  // (waiting) だけを置き換える。対戦中・結果表示には割り込まない
  if (base !== 'waiting') return base;
  // アナウンスのほうが強い。休憩の案内を出したいのに、消し忘れたプレビューが
  // 残っているせいで出ない、という取りこぼしを作らない。
  // 文面が空なら出さない (真っ白な画面になる)
  if (announcement.visible && (announcement.title !== '' || announcement.body !== '')) {
    return 'announce';
  }
  if (previewMapId) return 'preview';
  return base;
}

export function baseDisplayScene(phase: ServerPhase): 'waiting' | 'playing' | 'result' {
  if (phase === 'playing')  return 'playing';
  if (phase === 'finished') return 'result';
  return 'waiting';
}

// 場面ごとに鳴らす BGM。決着後 (result) を接続待ちと分けているのは、決着した盤面を
// 見せる時間と、次のプログラムを待つ時間とで会場の空気が違うため。
// playing だけは currentRound (2ゲーム制の1ゲーム目/2ゲーム目) も見て選ぶ
const BGM_KEY_OF_SCENE: Record<DisplayScene, (round: 0 | 1) => BgmTrackKey> = {
  waiting: () => 'bgmTrackWait',
  playing: round => round === 1 ? 'bgmTrack1' : 'bgmTrack0',
  result:  () => 'bgmTrackResult',
  preview: () => 'bgmTrackWait',
  // 運営アナウンス中も「次の対戦を待つ場面」なので待機中と同じ曲
  announce: () => 'bgmTrackWait',
  // 使わない (リプレイ中は BGM を流さない。DisplayMode 側で 'none' にする)
  replay:  () => 'bgmTrack0',
};

/** 場面で鳴らす曲と、その実際の音量・ループ */
export function bgmOf(
  p: DisplayPrefs, scene: DisplayScene, round: 0 | 1,
): { track: string; volume: number; loop: boolean } {
  const key = BGM_KEY_OF_SCENE[scene](round);
  return {
    track:  p[key],
    volume: volumeOf(p.bgmVolume, p.trackVolumes, key),
    loop:   loopsOf(p.trackLoops, key),
  };
}

// 画面の暗転はこの単位で判定する。playing と result は同じ MainWindow をそのまま出し続ける
// (盤面の上に結果を重ねるだけ) ので、両者の間に切り替えは無く暗転もしない。
type VisualGroup = 'waiting' | 'match' | 'preview' | 'announce';

function visualGroupOf(scene: DisplayScene): VisualGroup {
  // リプレイも盤面を出す場面。対戦と同じ MainWindow をそのまま使う
  if (scene === 'playing' || scene === 'result' || scene === 'replay') return 'match';
  return scene;
}

export function DisplayMode({ wsUrl, roomId, httpBase }: { wsUrl: string; roomId: string; httpBase: string }) {
  const state   = useGameState(wsUrl, roomId);
  const { serverStatus, snapshot, turnInfo, gameEnd, isConnected, replay } = state;
  const prefs = serverStatus?.displayPrefs ?? DEFAULT_DISPLAY_PREFS;

  // 表示・BGM 選曲・タイトル等はコントロールパネルが決めて全観戦画面に配信する値をそのまま使う。
  // SE/BGM のミュートだけは、ブラウザで観戦している端末ごとに上書きできる (自分の音量として)。
  // 会場の Electron 表示ウィンドウ (プロジェクタ等) には上書き UI を出さない
  const isBrowserSpectator = !window.electronAPI;
  const { override: muteOverride, setOverride: setMuteOverride } = useMuteOverride();
  const effectiveMuted    = isBrowserSpectator && muteOverride !== null ? muteOverride : prefs.muted;
  const effectiveBgmMuted = isBrowserSpectator && muteOverride !== null ? muteOverride : prefs.bgmMuted;

  const phase = serverStatus?.phase ?? 'setup';
  // 運営がマップ管理画面から手動プレビューを出しているか (ServerManager 側で対戦開始時に
  // 自動で null に戻る、永続化しない一時状態)
  const previewMapId = serverStatus?.previewMapId ?? null;

  // 運営が観戦画面へ出している休憩・再開時刻などの案内 (文面は残したまま出し入れできる)
  const announcement = serverStatus?.announcement ?? NO_ANNOUNCEMENT;

  // いま観客に出すべき画面。BGM の曲選び (BGM_KEY_OF_SCENE) は、鳴らす音を
  // 即座に切り替えるためこの値をそのまま見る。描画だけは下の displayedGroup (暗転を挟んで
  // 遅れて切り替わる方) を見る — 条件を増やすと画面と音の食い違いが起きるので、
  // 「画面用に何を出すか」と「音用に何を鳴らすか」は常にこの scene 一つから決める
  // リプレイ中は他のどの場面よりも優先して盤面を出す (開く側が対戦中でないことを確かめている)
  const scene = replay.active
    ? 'replay'
    : displayScene(phase, previewMapId, announcement);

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

  // 対戦画面がマウントされた瞬間 (暗転が閉じきった瞬間) から開始カウントダウンを進める。
  // ServerManager の startDelayMs 側に暗転ぶん (SCENE_FADE_MS) の余裕を足してあるので、
  // 最初の目盛り (1秒後) が来るより前に明転が終わり、観客には常に "3" から見える
  const countdown = useStartCountdown(displayedGroup === 'match' && !replay.active, turnInfo);

  useGamePhaseSound({
    httpBase, snapshot, serverStatus: soundStatus, gameEnd, turnInfo, countdown,
    // リプレイは等速で再生して進んだコマだけ音を付ける (replay.sound をサーバーが決める)
    muted: effectiveMuted || (replay.active && !replay.sound), enabled: true,
    volumeFor: key => volumeOf(prefs.seVolume, prefs.trackVolumes, key),
  });
  // 対戦中の BGM は開始カウントダウンが終わってから鳴らす (カウント中は無音)。
  // 合図に turnInfo を使うのは、phase が playing になった時点ではまだカウント中で、
  // かつ **カウントの残り秒は effect で入るため最初の描画では null** になるから。
  // 残り秒で判定すると、その1描画のあいだだけ曲が鳴り出してしまう。
  const holdingBgm = scene === 'playing' && !turnInfo;
  const bgm = bgmOf(prefs, scene, serverStatus?.currentRound ?? 0);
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
  if (displayedGroup === 'announce') {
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
        currentMap={currentMap}
        theme={prefs.theme}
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
