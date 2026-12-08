import type { ServerStatusPayload } from '@u15/ws-types';
import { confirmDialog } from '../lib/nativeDialog';
import {
  BG_CARD, BORDER_COLOR, RADIUS_PILL, TEXT_MUTED, TEXT_SECONDARY,
  Button, BUTTON_BAR_HEIGHT, ToolbarSep,
  WIN_BASE, DISCONNECTED_COLOR,
} from '../ui';

interface Props {
  isConnected:          boolean;
  status:               ServerStatusPayload;
  onStart:              () => void;
  onNextRound:          () => void;
  onRepeat:             () => void;
  onReset:              () => void;
  onOpenMapLibrary:     () => void;
  onOpenProgramLibrary: () => void;
  onOpenParticipantCodes: () => void;
  onOpenTournament:     () => void;
  onOpenReplay:         () => void;
  onOpenSettings:       () => void;
  /** 運営中の大会の名前。あるとフッターを大会運営中の形にする */
  tournamentName?:      string | null;
  onToggleFullscreen?:  () => void;  // Electron ローカル起動時のみ
}

// コントロール画面下部に常駐する操作バー (フェーズ問わず常時マウント)。
//
// 3つのクラスタで役割を分ける:
//   左   = その場面の作業 — 準備画面ではライブラリの整理とリセット、それ以外では中断・リセット
//   中央 = 「次の一手」   — 状況に応じて常に1つだけ排他的に表示する
//   右   = 常時使えるもの — 大会運営への入口 | 道具 (リプレイ・設定・全画面) と接続状態
//
// **壊す操作 (リセット・中断) は左に置く。** 進める主ボタン (中央) とも、何度でも押す道具 (右) とも
// 離しておくため。右に置いていた頃は「設定」「全画面」の隣で、押し間違えやすかった。
//
// **大会運営中は、対戦を進める・戻すボタンを出さない。** ゲームスタート・第2ゲームへ・中断は
// 運営パネルの「今やること」にある。同じ操作を2つの窓に置くと、運営がどちらを見ればよいか迷う。
// 中央は大会運営ウィンドウへの入口だけにして、窓を閉じてしまっても戻れるようにする。
export function BottomBar({
  isConnected, status,
  onStart, onNextRound, onRepeat, onReset,
  onOpenMapLibrary, onOpenProgramLibrary, onOpenParticipantCodes, onOpenTournament, onOpenReplay,
  onOpenSettings, onToggleFullscreen, tournamentName,
}: Props) {
  const allReady = status.clients.every(c => c.state === 'ready');
  const { phase, doubleMode, repeatMode, roundResults } = status;
  const operating = !!tournamentName;

  const showStart     = phase === 'setup';
  const showNextRound = phase === 'finished' && doubleMode && roundResults.length === 1;
  const matchFinished = phase === 'finished' && (!doubleMode || roundResults.length >= 2);
  const showRepeat    = matchFinished && repeatMode;

  // 対戦が完全に終わっていてリピートもしない場合、「セットアップに戻る」こそが次の一手なので
  // 中央に主ボタンとして出す。その場合は左のリセットを重複表示しない。
  const resetIsPrimary = matchFinished && !repeatMode;

  const handleSecondaryReset = () => {
    const message = phase === 'playing'
      ? '対戦を中断してセットアップに戻ります。よろしいですか？'
      : '対戦の設定をリセットしてセットアップに戻ります。よろしいですか？';
    // 進行中、または途中結果がある (2ゲーム制の試合放棄) 場合のみ確認する
    if ((phase === 'playing' || roundResults.length > 0) && !confirmDialog(message)) return;
    onReset();
  };

  const resetButton = !resetIsPrimary && (
    <Button
      // 対戦中の「中断」は進行中の対戦を捨てるので赤枠にする
      variant={phase === 'playing' ? 'danger-outline' : 'secondary'}
      title="対戦をリセットしてセットアップに戻る" onClick={handleSecondaryReset}
    >
      {phase === 'playing' ? '中断' : 'リセット'}
    </Button>
  );

  return (
    <div style={s.footer} data-testid="bottom-bar" data-phase={phase} data-operating={operating || undefined}>
      {/* 左: その場面の作業 */}
      <div style={s.leftCluster}>
        {operating ? (
          <span style={s.operating} title={tournamentName ?? undefined}>大会運営中: {tournamentName}</span>
        ) : phase === 'setup' ? (
          <>
            <Button onClick={onOpenMapLibrary}>マップ管理...</Button>
            <Button onClick={onOpenProgramLibrary}>プログラム管理...</Button>
            <Button onClick={onOpenParticipantCodes} title="練習会で配る参加コード (大会の参加コードは大会運営の「参加コード...」)">
              参加コード (練習会)...
            </Button>
            <ToolbarSep />
            {resetButton}
          </>
        ) : resetButton}
      </div>

      {/* 中央: 次の一手 */}
      <div style={s.startArea}>
        {operating ? (
          <div style={s.operatingCenter}>
            <Button variant="primary" onClick={onOpenTournament}>大会運営ウィンドウを開く</Button>
            <span style={s.hint}>対戦の操作は大会運営ウィンドウで行います</span>
          </div>
        ) : (
          <>
            {showStart && (
              <Button variant="primary" size="lg" disabled={!allReady} onClick={onStart}>
                ゲームスタート
              </Button>
            )}
            {showNextRound && (
              <Button variant="primary" size="lg" onClick={onNextRound}>第2ゲームへ ▶</Button>
            )}
            {showRepeat && (
              <Button variant="primary" size="lg" onClick={onRepeat}>もう一度対戦 ▶</Button>
            )}
            {resetIsPrimary && (
              <Button size="lg" onClick={onReset}>セットアップに戻る</Button>
            )}
          </>
        )}
      </div>

      {/* 右: フェーズに関係なく常に使えるもの */}
      <div style={s.rightCluster}>
        {!operating && (
          <>
            <Button onClick={onOpenTournament} title="大会運営ウィンドウを開く">大会運営...</Button>
            <ToolbarSep />
          </>
        )}
        <Button onClick={onOpenReplay} title="保存されたゲームを対戦表示で再生する (操作窓を開く)">リプレイ...</Button>
        <Button onClick={onOpenSettings}>設定</Button>
        {onToggleFullscreen && (
          <Button
            variant="icon"
            title="観戦画面を全画面化 (解除は観戦画面で ESC / F11)"
            onClick={onToggleFullscreen}
          >⛶</Button>
        )}
        <span style={{ ...s.badge, background: isConnected ? WIN_BASE : DISCONNECTED_COLOR }}>
          {isConnected ? '● CONNECTED' : '○ DISCONNECTED'}
        </span>
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  footer: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    gap: 20, padding: '12px 24px', flexWrap: 'wrap',
    background: BG_CARD, borderTop: `1px solid ${BORDER_COLOR}`,
  },
  // 左右のクラスタに flex:1 を与えることで、中央の「次の一手」が常に画面中央に来る
  leftCluster:  { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start' },
  rightCluster: { flex: 1, display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-end' },
  startArea:    { display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 },
  operatingCenter: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 },
  operating: {
    fontSize: 13, fontWeight: 700, color: TEXT_SECONDARY,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  hint: { fontSize: 11, color: TEXT_MUTED },
  badge: {
    height: BUTTON_BAR_HEIGHT, boxSizing: 'border-box', flexShrink: 0,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    padding: '0 10px', borderRadius: RADIUS_PILL,
    fontSize: 'clamp(0.5rem, 0.85vw, 0.85rem)', fontWeight: 600,
    letterSpacing: 1, color: '#fff', whiteSpace: 'nowrap',
  },
};
