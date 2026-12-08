import { useState } from 'react';
import type { ServerStatusPayload } from '@u15/ws-types';
import type { MatchConfig } from '../../hooks/useMatchConfig';
import { Button, Callout, Chip, ChipRow, NumberInput } from '../../ui';
import { confirmDialog } from '../../lib/nativeDialog';
import { s } from './layout';

// 設定ダイアログの「対戦」タブ。対戦ルール・接続ポート・進行の速さと、対戦の自動化。

export interface MatchTabProps {
  status:              ServerStatusPayload;
  matchConfig:         MatchConfig;
  onSetDoubleMode:     (enabled: boolean) => void;
  onSetRepeatMode:     (enabled: boolean) => void;
  onSetDemoMode:       (enabled: boolean) => void;
  onChangeMatchConfig: (patch: Partial<MatchConfig>) => void;
  onCommitMatchConfig: () => void;
  onSetPorts:          (ports: [number, number]) => void;
}

export function MatchTab({
  status, matchConfig,
  onSetDoubleMode, onSetRepeatMode, onSetDemoMode,
  onChangeMatchConfig, onCommitMatchConfig, onSetPorts,
}: MatchTabProps) {
  // ポートは ServerStatusPayload が真実を持つが、キー入力のたびに listen をやり直すと
  // 接続中のクライアントを巻き添えにするため、タブを開いた時点の値を下書きにして
  // blur で確定させる
  const [portsDraft, setPortsDraft] = useState<[number, number]>(
    [status.clients[0].port, status.clients[1].port]);

  // 対戦ルールを変更してよいか。バックエンドのゲート (ServerManager.set*Mode) は setup
  // フェーズのみを見るが、試合の途中 (2ゲーム制で roundResults が既にある setup) にルールが
  // 変わると同じ試合の2ゲームで条件が食い違うため、UI 側はサーバーより厳しく塞ぐ。
  const canEditRules  = status.phase === 'setup' && status.roundResults.length === 0;
  const rulesLockNote = status.phase !== 'setup'
    ? '対戦中は対戦ルールを変更できません。セットアップ画面に戻ると変更できます。'
    : '試合の途中（第2ゲーム待ち）は対戦ルールを変更できません（同じ試合の2ゲームで同じルールを使うため）。';

  // 未確定 (NaN・範囲外) なら送らずに黙って捨てる。値が現在と同じなら listen をやり直さない
  // (SlotManager.setPorts 側も同じ理由で変化のないスロットは触らない)
  const commitPorts = () => {
    const [cool, hot] = portsDraft;
    if (![cool, hot].every(p => Number.isInteger(p) && p >= 1 && p <= 65535)) return;
    if (cool === status.clients[0].port && hot === status.clients[1].port) return;
    onSetPorts(portsDraft);
  };

  const handleDemoToggle = (enabled: boolean) => {
    // ON にするとサーバーが両スロットのプログラムをライブラリから選び直す。
    // 取り返しはつくが驚きが大きいので確認する
    if (enabled && !confirmDialog(
      'デモモードを ON にすると、両プレイヤーのプログラムがライブラリ（デモ対象）から'
      + 'ランダムに選び直されます。現在の選択は失われます。よろしいですか？',
    )) return;
    onSetDemoMode(enabled);
  };

  return (
    <div style={s.matchBody}>
      <span style={s.hint}>このタブの項目は [保存] を待たず、操作した時点で反映されます。</span>

      {/* ── 対戦そのものの設定 (ルール・接続・進行速度) ── */}
      <div style={s.groupLabel}>対戦の設定</div>

      <section style={s.section}>
        <div style={s.sectionLabel}>対戦ルール</div>
        {!canEditRules && <Callout>{rulesLockNote}</Callout>}
        <ChipRow>
          <Chip
            selected={status.doubleMode}
            disabled={!canEditRules}
            onClick={() => onSetDoubleMode(!status.doubleMode)}
          >
            {status.doubleMode ? '✓ ' : ''}2ゲーム制
          </Chip>
        </ChipRow>
        <span style={s.hint}>
          公式ルールの試合形式（先攻・後攻を入れ替えた2ゲームで1試合）。
        </span>
      </section>

      <section style={s.section}>
        <div style={s.sectionLabel}>接続ポート (TCP)</div>
        {!canEditRules && <Callout>{rulesLockNote}</Callout>}
        <div style={s.numRow}>
          <label style={s.numLabel}>
            COOL
            <NumberInput
              min={1} max={65535} step={1}
              disabled={!canEditRules}
              value={portsDraft[0]}
              onChange={e => setPortsDraft([Number(e.target.value), portsDraft[1]])}
              onBlur={commitPorts}
            />
          </label>
          <label style={s.numLabel}>
            HOT
            <NumberInput
              min={1} max={65535} step={1}
              disabled={!canEditRules}
              value={portsDraft[1]}
              onChange={e => setPortsDraft([portsDraft[0], Number(e.target.value)])}
              onBlur={commitPorts}
            />
          </label>
        </div>
        <span style={s.hint}>
          「TCP接続」で待ち受けるポート番号です。変更すると接続をやり直すため、
          接続済みの相手は切断されます。
        </span>
      </section>

      {/* 進行パラメータは requestStart 時に値渡しで消費されるため、対戦中でも安全に編集できる */}
      <section style={s.section}>
        <div style={s.sectionLabel}>進行</div>
        <div style={s.numRow}>
          <label style={s.numLabel}>
            ターン表示
            <NumberInput
              min={0} max={10} step={0.1}
              value={(matchConfig.turnDelay / 1000).toFixed(1)}
              onChange={e => onChangeMatchConfig({ turnDelay: Math.round(Number(e.target.value) * 1000) })}
              onBlur={onCommitMatchConfig}
            />
            <span style={s.unit}>秒</span>
          </label>
          <label style={s.numLabel}>
            TCPタイムアウト
            <NumberInput
              min={1} max={60} step={1}
              value={matchConfig.timeout}
              onChange={e => onChangeMatchConfig({ timeout: Number(e.target.value) })}
              onBlur={onCommitMatchConfig}
            />
            <span style={s.unit}>秒</span>
          </label>
        </div>
        <span style={s.hint}>進行中のゲームには影響せず、次のゲームから反映されます。</span>
      </section>

      <hr style={s.divider} />

      {/* ── 対戦の設定ではなく、対戦の回し方 (自動化) ── */}
      <div style={s.groupLabel}>自動化</div>

      <section style={s.section}>
        {!canEditRules && <Callout>{rulesLockNote}</Callout>}
        <ChipRow>
          <Chip
            selected={status.repeatMode}
            disabled={!canEditRules}
            onClick={() => onSetRepeatMode(!status.repeatMode)}
          >
            {status.repeatMode ? '✓ ' : ''}リピート
          </Chip>
        </ChipRow>
        <span style={s.hint}>
          試合後に接続を保ったまま再戦できるようにします（「リピート」ボタンが出ます）。
        </span>

        {/* デモは設定項目ではなく操作。「開始する／止める」であることが伝わるようボタンにする */}
        <div style={s.demoRow}>
          <Button
            variant={status.demoMode ? 'danger' : 'accent'}
            size="sm"
            noShrink
            disabled={!canEditRules}
            onClick={() => handleDemoToggle(!status.demoMode)}
          >
            {status.demoMode ? '■ デモを停止' : '▶ デモを開始'}
          </Button>
          <span style={s.hint}>
            両者のプログラムをライブラリから自動選択し、無人で自動進行させます。
          </span>
        </div>
        {status.demoMode && (
          <span style={s.hint}>
            準備完了で自動開始します。止めるには「デモを停止」を押してください。
          </span>
        )}
      </section>
    </div>
  );
}
