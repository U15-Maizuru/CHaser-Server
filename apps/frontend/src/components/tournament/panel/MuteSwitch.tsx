import { Button } from '../../../ui';

// 運営パネルのヘッダーに常に出す消音スイッチ。
//
// 観戦画面 (会場のスピーカー) の音を、BGM も SE もまとめて消す / 戻す。**設定ダイアログの
// SE ミュートと BGM ミュートは別々の設定**だが、本番中の運営が欲しいのは「いま全部止める」
// 1 つなので、ここでは両方をまとめて切り替える。設定ダイアログは開く手間がかかり、
// タブの奥に置くと本番中に探すことになる。
//
// 片方だけが消音の状態 (設定ダイアログで個別に切った場合) は「一部消音」と見せる。
// 押すと全部を消音に倒す (「消音のつもりで押したのに片方だけ鳴り続ける」を作らない)。

export interface PanelAudio {
  muted:    boolean;   // SE
  bgmMuted: boolean;
  /** SE と BGM を同じ値にする */
  onChange: (muted: boolean) => void;
}

export function MuteSwitch({ muted, bgmMuted, onChange }: PanelAudio) {
  const all  = muted && bgmMuted;
  const some = muted || bgmMuted;
  const label = all ? '消音中' : some ? '一部消音' : '音あり';
  const title = all
    ? '観戦画面の音 (BGM・効果音) を消しています。押すと戻します'
    : some
      ? `${muted ? '効果音' : 'BGM'}だけ消しています。押すと BGM・効果音をすべて消します`
      : '観戦画面の音 (BGM・効果音) をまとめて消します';
  return (
    <Button
      size="sm" variant="choice" selected={all} noShrink
      aria-pressed={all} title={title} data-testid="mute-switch" data-state={all ? 'muted' : some ? 'partial' : 'on'}
      onClick={() => onChange(!all)}
      // 「音あり / 一部消音 / 消音中」で幅が変わると、隣の大会名ごと横にずれる
      style={{ minWidth: 92 }}
    >
      ♪ {label}
    </Button>
  );
}
