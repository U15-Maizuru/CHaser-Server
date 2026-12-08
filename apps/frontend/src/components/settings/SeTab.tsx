import { SOUND_KEYS, volumeOf, type DisplayPrefs, type SoundKey } from '@u15/ws-types';
import { Button, Checkbox } from '../../ui';
import { bundledSoundUrl } from '../../hooks/useSound';
import { FilePickButton, PreviewButton, VolumeSlider, type AudioPreview } from '../AudioControls';
import { alertDialog } from '../../lib/nativeDialog';
import { AudioRow, s, trackVolumePatch } from './layout';

// 設定ダイアログの「SE」タブ。場面ごとの効果音の試聴・音量と、差し替えファイルの管理。

// docs/user-manual.md §10-2「効果音のファイル名」と同じ文言に揃えること
// 並びは表示順ではなく、型の網羅のためだけ (SE タブの表示順は SOUND_KEYS = 鳴る順)
const SOUND_KEY_LABELS: Record<SoundKey, string> = {
  'players-ready': '両者の準備完了',
  'countdown':     '開始カウントダウン',
  'game-start':    'ゲーム開始',
  'item-cool':     'COOL のアイテム取得',
  'item-hot':      'HOT のアイテム取得',
  'end-score':     '得点で決着',
  'end-decisive':  '追い詰めての決着',
  'end-blunder':   '自滅による決着',
  'award-fanfare': '表彰画面',
};

export interface SeTabProps {
  displayPrefs:      DisplayPrefs;
  onSetDisplayPrefs: (patch: Partial<DisplayPrefs>) => void;
  /** 差し替えファイルの名前。ダイアログが開いたときに読み、差し替え・削除のたびに読み直す */
  soundFiles:        string[];
  reloadSoundFiles:  () => Promise<void>;
  onUploadSound:     (key: SoundKey, file: File) => Promise<string | null>;
  onDeleteSound:     (filename: string) => Promise<void>;
  preview:           AudioPreview;
  httpBase:          string;
}

export function SeTab({
  displayPrefs, onSetDisplayPrefs, soundFiles, reloadSoundFiles,
  onUploadSound, onDeleteSound, preview, httpBase,
}: SeTabProps) {
  // 拡張子は落として突き合わせる — useSound.ts の再生側と同じ規則
  const soundByKey = new Map(soundFiles.map(f => [f.replace(/\.[^.]+$/, ''), f]));
  const soundUrl = (f: string) => `${httpBase}/api/sounds/${encodeURIComponent(f)}`;

  return (
    <table style={s.tableAudio}>
      <tbody>
        <AudioRow label="SE ミュート">
          <Checkbox
            checked={displayPrefs.muted}
            onChange={e => onSetDisplayPrefs({ muted: e.target.checked })}
          />
        </AudioRow>
        <AudioRow label="SE 全体の音量">
          <VolumeSlider
            ariaLabel="SE 全体の音量" value={displayPrefs.seVolume}
            onChange={v => {
              onSetDisplayPrefs({ seVolume: v });
              const id = preview.playingId;
              if (id?.startsWith('se:')) {
                preview.setVolume(id, volumeOf(v, displayPrefs.trackVolumes, id.slice(3)));
              }
            }}
          />
        </AudioRow>
        {SOUND_KEYS.map(key => {
          const file  = soundByKey.get(key);
          const label = SOUND_KEY_LABELS[key];
          return (
            <AudioRow key={key} label={label}>
              <div style={s.soundRow}>
                {/* BGM タブと同じ並び: 試聴 / 追加 (ここでは差し替え) / 削除 (ここでは元に戻す) */}
                <div style={s.soundActions}>
                  <PreviewButton
                    label={label} playing={preview.playingId === `se:${key}`}
                    onClick={() => preview.toggle(
                      `se:${key}`, file ? soundUrl(file) : bundledSoundUrl(key),
                      volumeOf(displayPrefs.seVolume, displayPrefs.trackVolumes, key))}
                  />
                  <FilePickButton
                    label={file ? '差し替え直す…' : '差し替える…'}
                    ariaLabel={`${label}の効果音を差し替える`}
                    onPick={async uploaded => {
                      const error = await onUploadSound(key, uploaded);
                      if (error) alertDialog(`SE のアップロードに失敗しました:\n${error}`);
                      await reloadSoundFiles();
                    }}
                  />
                  {file && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        if (preview.playingId === `se:${key}`) preview.stop();
                        await onDeleteSound(file);
                        await reloadSoundFiles();
                      }}
                    >
                      元に戻す
                    </Button>
                  )}
                </div>
                <VolumeSlider
                  ariaLabel={`${label}の音量`} value={displayPrefs.trackVolumes[key] ?? 1}
                  onChange={v => {
                    onSetDisplayPrefs(trackVolumePatch(displayPrefs, key, v));
                    preview.setVolume(`se:${key}`, volumeOf(displayPrefs.seVolume, { ...displayPrefs.trackVolumes, [key]: v }, key));
                  }}
                />
                {/* 同梱のままの行は何も足さない (9行分の「同梱の音」は行を高くするだけ)。
                    差し替え済みの行だけ、ボタンの表示 (差し替え直す…) とファイル名で示す */}
                {file && <span style={s.hint} title={file}>差し替え済み: {file}</span>}
              </div>
            </AudioRow>
          );
        })}
      </tbody>
    </table>
  );
}
