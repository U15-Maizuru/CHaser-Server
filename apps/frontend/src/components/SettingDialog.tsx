import { useEffect, useState } from 'react';
import type { DisplayPrefs, ServerStatusPayload, SoundKey } from '@u15/ws-types';
import type { EnvConfig } from '../hooks/useEnvConfig';
import type { MatchConfig } from '../hooks/useMatchConfig';
import { Button, Dialog, Tabs, type TabDef } from '../ui';
import { fetchMusicFiles, fetchSoundFiles } from '../lib/api';
import { usePreview } from './AudioControls';
import { BgmTab } from './settings/BgmTab';
import { DisplayTab } from './settings/DisplayTab';
import { EnvTab } from './settings/EnvTab';
import { s } from './settings/layout';
import { MatchTab } from './settings/MatchTab';
import { SeTab } from './settings/SeTab';

interface Props {
  displayPrefs:        DisplayPrefs;
  envConfig:           EnvConfig;
  status:              ServerStatusPayload;
  matchConfig:         MatchConfig;
  darkMode:            boolean;
  httpBase:            string;
  onSetDisplayPrefs:   (patch: Partial<DisplayPrefs>) => void;
  onSaveEnv:           (patch: Partial<EnvConfig>) => void;
  onSetDarkMode:       (enabled: boolean) => void;
  onSetDoubleMode:     (enabled: boolean) => void;
  onSetRepeatMode:     (enabled: boolean) => void;
  onSetDemoMode:       (enabled: boolean) => void;
  onChangeMatchConfig: (patch: Partial<MatchConfig>) => void;
  onCommitMatchConfig: () => void;
  onSetPorts:          (ports: [number, number]) => void;
  onUploadMusic:       (file: File) => Promise<string | null>;
  onDeleteMusic:       (filename: string) => Promise<void>;
  onUploadSound:       (key: SoundKey, file: File) => Promise<string | null>;
  onDeleteSound:       (filename: string) => Promise<void>;
  onClose:             () => void;
}

type SettingTab = 'display' | 'match' | 'bgm' | 'se' | 'env';

// 設定の集約先。表示 / 対戦 / BGM / SE / 環境の5タブ。
//
// 「環境」タブだけが下書き + [保存] 方式。それ以外 (表示・対戦・BGM・SE) はサーバーが
// 真実を持つ状態 (ServerStatusPayload) なので、クライアントに下書きを溜めるとコントロール窓を
// 複数開いたときに互いの古い値で上書きし合う。表示・BGM・SE はさらに全観戦画面 (Electron の
// 表示ウィンドウ・ブラウザ観戦) に配信されるので、会場で映しながら決める値として即時反映にする。
//
// 試聴と音源ファイルの一覧はタブをまたいで持つ (タブを切り替えても試聴は止めず、一覧も読み直さない)。
export function SettingDialog({
  displayPrefs, envConfig, status, matchConfig, darkMode, httpBase,
  onSetDisplayPrefs, onSaveEnv, onSetDarkMode,
  onSetDoubleMode, onSetRepeatMode, onSetDemoMode,
  onChangeMatchConfig, onCommitMatchConfig, onSetPorts,
  onUploadMusic, onDeleteMusic, onUploadSound, onDeleteSound, onClose,
}: Props) {
  const [tab, setTab]               = useState<SettingTab>('display');
  const [draftEnv, setDraftEnv]     = useState<EnvConfig>({ ...envConfig });
  const [musicFiles, setMusicFiles] = useState<string[]>([]);
  const [soundFiles, setSoundFiles] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchMusicFiles(httpBase).then(files => { if (!cancelled) setMusicFiles(files); });
    void fetchSoundFiles(httpBase).then(files => { if (!cancelled) setSoundFiles(files); });
    return () => { cancelled = true; };
  }, [httpBase]);

  const preview = usePreview();

  const setEnv = <K extends keyof EnvConfig>(key: K, value: EnvConfig[K]) =>
    setDraftEnv(d => ({ ...d, [key]: value }));

  const handleSave = () => {
    onSaveEnv(draftEnv);
    onClose();
  };

  const tabs: TabDef<SettingTab>[] = [
    { id: 'display', label: '表示' },
    { id: 'match',   label: '対戦' },
    { id: 'bgm',     label: 'BGM' },
    { id: 'se',      label: 'SE' },
    // 環境設定は Electron のファイル選択ダイアログを使うのでブラウザでは出さない
    ...(window.electronAPI ? [{ id: 'env' as const, label: '環境' }] : []),
  ];

  return (
    <Dialog
      title="設定"
      onClose={onClose}
      width={440}
      bodyStyle={{ padding: 0 }}
      footer={
        <>
          <Button onClick={onClose}>キャンセル</Button>
          <Button variant="primary" size="md" onClick={handleSave}>保存</Button>
        </>
      }
    >
      <Tabs tabs={tabs} active={tab} onSelect={setTab} />

      <div style={s.body}>
        {tab === 'display' && (
          <DisplayTab
            displayPrefs={displayPrefs} darkMode={darkMode}
            onSetDisplayPrefs={onSetDisplayPrefs} onSetDarkMode={onSetDarkMode}
          />
        )}
        {tab === 'match' && (
          <MatchTab
            status={status} matchConfig={matchConfig}
            onSetDoubleMode={onSetDoubleMode} onSetRepeatMode={onSetRepeatMode} onSetDemoMode={onSetDemoMode}
            onChangeMatchConfig={onChangeMatchConfig} onCommitMatchConfig={onCommitMatchConfig}
            onSetPorts={onSetPorts}
          />
        )}
        {tab === 'bgm' && (
          <BgmTab
            displayPrefs={displayPrefs} onSetDisplayPrefs={onSetDisplayPrefs}
            musicFiles={musicFiles}
            reloadMusicFiles={async () => setMusicFiles(await fetchMusicFiles(httpBase))}
            onUploadMusic={onUploadMusic} onDeleteMusic={onDeleteMusic}
            preview={preview} httpBase={httpBase}
          />
        )}
        {tab === 'se' && (
          <SeTab
            displayPrefs={displayPrefs} onSetDisplayPrefs={onSetDisplayPrefs}
            soundFiles={soundFiles}
            reloadSoundFiles={async () => setSoundFiles(await fetchSoundFiles(httpBase))}
            onUploadSound={onUploadSound} onDeleteSound={onDeleteSound}
            preview={preview} httpBase={httpBase}
          />
        )}
        {tab === 'env' && <EnvTab draftEnv={draftEnv} setEnv={setEnv} />}
      </div>
    </Dialog>
  );
}
