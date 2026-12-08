import { useState } from 'react';
import type { AppConfig, CatalogEntry, ClientStatusPayload, ClientType, ParticipantCodeStatus } from '@u15/ws-types';
import { formatParticipantCode } from '@u15/ws-types';
import { slotStateLabel } from '../lib/slotStateLabel';
import { LibrarySection } from './LibrarySection';
import { ProgramLibrarySection } from './ProgramLibrarySection';
import {
  BG_CARD, BORDER_COLOR, TEXT_SECONDARY, TEXT_MUTED, TEXT_PRIMARY,
  STATE_READY, STATE_CONNECTED, STATE_WAITING,
  SHADOW_SM, RADIUS_MD,
  FONT_UI, FONT_NUM,
  ERROR_COLOR, teamGradient,
} from '../ui';

interface Props {
  slot:            0 | 1;
  label:           'COOL' | 'HOT';
  color:           string;
  bgColor:         string;
  darkColor:       string;
  info:            ClientStatusPayload;
  /** このPCの IP。TCP接続のとき、参加者に案内する接続先として大きく出す */
  localIP:         string;
  httpBase:             string;
  roomId:               string;
  /** catalogId: process のときに使うプログラムライブラリの ID */
  onSetType:            (type: ClientType, catalogId?: string, app?: AppConfig) => void;
  participantCodes:     ParticipantCodeStatus[];
  onDeleteProgram:      () => void;
  onOpenLibraryManager: () => void;
}

const TYPE_LABELS: { type: ClientType; label: string }[] = [
  { type: 'process', label: 'プログラム' },
  // 参加者の PC で動く参加アプリを、参加コードで呼び出す
  { type: 'app',     label: '参加アプリ' },
  { type: 'tcp',     label: 'TCP接続'   },
  { type: 'cpu',     label: 'CPU'        },
  { type: 'manual',  label: '手動操作'  },
  // 大会の前に見せるデモ対戦用。COOL と HOT に別々の性格を置くと違う動きを見せられる
  { type: 'demo-careful', label: 'デモ (慎重派)' },
  { type: 'demo-bold',    label: 'デモ (積極派)' },
];

export function TeamSetupPanel({ slot, label, color, bgColor, darkColor, info, localIP, httpBase, roomId, onSetType, participantCodes, onDeleteProgram, onOpenLibraryManager }: Props) {
  const [showError, setShowError] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<CatalogEntry | null>(null);

  const stateColor = info.state === 'ready'     ? STATE_READY
                   : info.state === 'connected' ? STATE_CONNECTED
                   : STATE_WAITING;

  const handleTypeChange = (type: ClientType) => {
    if (type !== 'process') {
      onSetType(type);
    } else {
      onSetType('process');
    }
  };

  const handleProgramSelected = (entry: CatalogEntry) => {
    onSetType('process', entry.id);
    setSelectedEntry(entry);
  };

  const handleDeleteProgram = () => {
    onDeleteProgram();
    setSelectedEntry(null);
  };

  const activeTypeBtn = { background: color, borderColor: color, color: '#fff' };

  return (
    <div style={s.panel}>
      <div style={{ ...s.header, background: teamGradient(color, darkColor) }}>
        {label}
      </div>
      <div style={{ ...s.body, background: bgColor }}>
        {/* 接続方法の切り替え */}
        <div style={s.typeRow}>
          {TYPE_LABELS.map(({ type, label: lbl }) => (
            <button
              key={type}
              style={{ ...s.typeBtn, ...(info.type === type ? activeTypeBtn : {}) }}
              onClick={() => handleTypeChange(type)}
            >
              {lbl}
            </button>
          ))}
        </div>

        {/* 対戦で使うプログラムの選択 */}
        {info.type === 'process' && (
          <div style={s.uploadSection}>
            <ProgramLibrarySection
              httpBase={httpBase}
              selectedEntry={selectedEntry}
              onSelect={handleProgramSelected}
              onOpenLibraryManager={onOpenLibraryManager}
            />
            {info.state === 'ready' && (
              <button style={s.resetBtn} onClick={handleDeleteProgram}>
                選択を解除
              </button>
            )}
          </div>
        )}

        {/* 呼び出す参加アプリ (参加コード)。繋がっている参加者を上に出す */}
        {info.type === 'app' && (
          <div style={s.uploadSection}>
            <select
              style={s.codeSelect}
              value={info.appCode ?? ''}
              onChange={e => { if (e.target.value) onSetType('app', undefined, { code: e.target.value }); }}
            >
              <option value="">参加者を選ぶ…</option>
              {/* 大会の参加者のコードは保存してある全大会のぶんが届くので、繋がっている人だけ出す
                  (練習会のコードは繋がっていなくても出す) */}
              {participantCodes
                .filter(c => c.connected || c.tournamentId === undefined || c.code === info.appCode)
                .sort((a, b) => Number(b.connected) - Number(a.connected))
                .map(c => (
                  <option key={c.code} value={c.code}>
                    {c.connected ? '● ' : '○ '}{c.name} ({formatParticipantCode(c.code)})
                  </option>
                ))}
            </select>
            {info.program && <div style={s.ipSmall}>使うプログラム: {info.program}</div>}
          </div>
        )}

        {/* 接続状態 */}
        <div style={s.statusRow}>
          <span style={{ ...s.badge, background: stateColor }}>
            {slotStateLabel(info)}
          </span>
          {info.state !== 'waiting' && info.name && (
            <span style={s.playerName}>{info.name}</span>
          )}
          {info.error && (
            <button style={s.errorBtn} onClick={() => setShowError(v => !v)}>
              ⚠ エラー {showError ? '▲' : '▼'}
            </button>
          )}
        </div>
        {/* TCP 接続: 参加者のプログラムを向ける宛先。当日はこれを読み上げて案内するので、
            画面上端の IP と小さなポート番号を突き合わせなくて済むよう、1か所に大きく出す */}
        {info.type === 'tcp' && (
          <div style={{ ...s.endpoint, borderColor: color }}>
            <span style={s.endpointLabel}>接続先</span>
            <span style={{ ...s.endpointValue, color: darkColor }}>{localIP} : {info.port}</span>
            <span style={s.endpointHint}>
              {info.state === 'ready' ? '接続しました' : '参加者のプログラムをこの宛先へ接続してください'}
            </span>
          </div>
        )}
        {info.ip && <div style={s.ipSmall}>{info.ip}</div>}
        {info.error && showError && (
          <pre style={s.errorDetail}>{info.error}</pre>
        )}

        {/* ライブラリの整理へ */}
        {info.type === 'process' && (
          <LibrarySection slot={slot} httpBase={httpBase} roomId={roomId} />
        )}
      </div>
    </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  panel: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    borderRadius: RADIUS_MD,
    overflow: 'hidden',
    boxShadow: SHADOW_SM,
    minWidth: 280,
    minHeight: 300,
    background: BG_CARD,
    fontFamily: FONT_UI,
  },
  header: {
    padding: '14px 18px',
    color: '#fff',
    fontWeight: 800,
    fontSize: 15,
    letterSpacing: '0.1em',
  },
  body: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    padding: '16px 18px',
  },
  typeRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 6 },
  codeSelect: { width: '100%', padding: '6px 8px', fontSize: 13 },
  typeBtn: {
    minWidth: 0,
    padding: '6px 4px',
    // 選択中だけ borderColor を上書きする。border の一括指定にすると、選択を外したとき
    // 枠が既定の黒に戻る (ui/Button.tsx の OUTLINED と同じ理由) ので個別に書く
    borderWidth: 1, borderStyle: 'solid', borderColor: BORDER_COLOR,
    borderRadius: 99,
    background: BG_CARD,
    color: TEXT_SECONDARY,
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  uploadSection: { display: 'flex', flexDirection: 'column', gap: 6 },
  resetBtn: {
    padding: '3px 10px',
    border: `1px solid ${BORDER_COLOR}`,
    borderRadius: 99,
    background: BG_CARD,
    color: TEXT_MUTED,
    fontSize: 10,
    cursor: 'pointer',
    alignSelf: 'flex-start',
  },
  statusRow: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 },
  endpoint: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
    padding: '14px 10px', background: BG_CARD, borderRadius: RADIUS_MD,
    borderWidth: 2, borderStyle: 'solid', boxShadow: SHADOW_SM,
  },
  endpointLabel: { fontSize: 11, fontWeight: 700, color: TEXT_SECONDARY },
  endpointValue: { fontFamily: FONT_NUM, fontSize: 'clamp(18px, 2.4vw, 28px)', fontWeight: 800, whiteSpace: 'nowrap' },
  endpointHint:  { fontSize: 11, color: TEXT_MUTED, textAlign: 'center' },
  badge: {
    fontSize: 10,
    fontWeight: 700,
    padding: '3px 9px',
    borderRadius: 99,
    color: '#fff',
    letterSpacing: 1,
  },
  playerName: { fontSize: 13, fontWeight: 700, fontFamily: FONT_NUM, color: TEXT_PRIMARY },
  errorBtn: {
    padding: '2px 8px',
    border: `1px solid ${ERROR_COLOR}`,
    borderRadius: 99,
    background: 'none',
    color: ERROR_COLOR,
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
  },
  errorDetail: {
    margin: 0,
    padding: '8px 10px',
    maxHeight: 200,
    overflow: 'auto',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-all',
    fontSize: 10,
    lineHeight: 1.5,
    fontFamily: FONT_NUM,
    color: ERROR_COLOR,
    background: 'rgba(196, 58, 58, 0.08)',
    border: '1px solid rgba(196, 58, 58, 0.3)',
    borderRadius: 6,
  },
  ipSmall:    { fontSize: 10, color: TEXT_MUTED, fontFamily: FONT_NUM },
};
