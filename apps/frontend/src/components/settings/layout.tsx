import type { ReactNode } from 'react';
import type { DisplayPrefs } from '@u15/ws-types';
import { BORDER_COLOR, Button, COOL_COLOR, FONT_NUM, TEXT_MUTED, TEXT_SECONDARY } from '../../ui';

// 設定ダイアログの各タブが共有する行の部品と見た目。

export function Row({ label, children, labelWidth }: { label: string; children: ReactNode; labelWidth?: string }) {
  return (
    <tr>
      <td style={labelWidth ? { ...s.tdLabel, width: labelWidth } : s.tdLabel}>{label}</td>
      <td style={s.tdValue}>{children}</td>
    </tr>
  );
}

// BGM / SE タブは行の中身 (選曲・スライダー・ボタン) が横に長いので、ラベル列を細くして
// 値の列を広げる。2つのタブで同じ幅にして、値の開始位置をそろえる
export function AudioRow({ label, children }: { label: string; children: ReactNode }) {
  return <Row label={label} labelWidth="42%">{children}</Row>;
}

/** OS のファイル選択で決めるパス。手入力させず、選んだ結果だけを表示する */
export function PathPicker({ value, onPick, onChange }: {
  value: string;
  onPick: () => Promise<string | null | undefined> | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <div style={s.pathRow}>
      <span style={s.pathText} title={value}>{value || '(既定のまま)'}</span>
      <Button
        size="sm"
        noShrink
        onClick={async () => {
          const picked = await onPick();
          if (picked) onChange(picked);
        }}
      >
        選択
      </Button>
    </div>
  );
}

/** 場面ごとの音量を1つ書き換える patch。マップ全体を送るので、他の行の値は現在の値のまま残る */
export function trackVolumePatch(prefs: DisplayPrefs, key: string, volume: number): Partial<DisplayPrefs> {
  return { trackVolumes: { ...prefs.trackVolumes, [key]: volume } };
}

/** 場面ごとのループを1つ書き換える patch。trackVolumePatch と同じくマップ全体を送る */
export function trackLoopPatch(prefs: DisplayPrefs, key: string, loop: boolean): Partial<DisplayPrefs> {
  return { trackLoops: { ...prefs.trackLoops, [key]: loop } };
}

export const s: Record<string, React.CSSProperties> = {
  body:    { padding: '16px 20px' },
  table:   { width: '100%', borderCollapse: 'collapse' },
  tableAudio: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' },
  tdLabel: { padding: '8px 0', fontSize: 12, color: TEXT_SECONDARY, width: '55%' },
  tdValue: { padding: '8px 0' },

  matchBody:    { display: 'flex', flexDirection: 'column', gap: 18 },
  section:      { display: 'flex', flexDirection: 'column', gap: 8 },
  sectionLabel: { fontSize: 10, color: TEXT_MUTED, letterSpacing: 1 },
  hint:         { fontSize: 10, color: TEXT_MUTED, lineHeight: 1.6 },

  // 「対戦の設定」と「自動化」を視認できるように分ける見出しと区切り線
  groupLabel: { fontSize: 12, fontWeight: 700, color: TEXT_SECONDARY, letterSpacing: 0.5, marginBottom: -8 },
  divider:    { border: 'none', borderTop: `1px solid ${BORDER_COLOR}`, margin: 0, width: '100%' },

  demoRow:  { display: 'flex', alignItems: 'center', gap: 8 },
  numRow:   { display: 'flex', gap: 12, flexWrap: 'wrap' },
  numLabel: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: TEXT_SECONDARY },
  unit:     { fontSize: 10, color: TEXT_MUTED },

  sliderRow:  { display: 'flex', alignItems: 'center', gap: 8 },
  range:      { flex: 1, minWidth: 0, cursor: 'pointer', accentColor: COOL_COLOR },
  rangeValue: { fontSize: 11, color: TEXT_SECONDARY, fontFamily: FONT_NUM, width: 34, textAlign: 'right' },

  trackCol:     { display: 'flex', flexDirection: 'column', gap: 4 },
  trackRow:     { display: 'flex', alignItems: 'center', gap: 8 },
  volumeLoopRow: { display: 'flex', alignItems: 'center', gap: 10 },
  loopLabel:    { display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: TEXT_SECONDARY, flexShrink: 0, whiteSpace: 'nowrap' },
  resetRow:     { display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
  soundRow:     { display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'stretch' },
  soundActions: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  musicList: { display: 'flex', flexDirection: 'column', gap: 4 },
  musicRow:  { display: 'flex', alignItems: 'center', gap: 8 },
  musicName: {
    flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    fontSize: 11, color: TEXT_SECONDARY, fontFamily: FONT_NUM,
  },
  pathRow:   { display: 'flex', alignItems: 'center', gap: 6 },
  pathText: {
    flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    fontSize: 11, color: TEXT_SECONDARY, fontFamily: FONT_NUM,
    border: `1px solid ${BORDER_COLOR}`, borderRadius: 8, padding: '4px 8px',
  },
};
