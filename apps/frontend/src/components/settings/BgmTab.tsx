import {
  BGM_SAME_AS_WAIT, BGM_TRACK_KEYS, DEFAULT_DISPLAY_PREFS, loopsOf, volumeOf,
  type BgmTrackKey, type DisplayPrefs,
} from '@u15/ws-types';
import { Button, Checkbox, Select } from '../../ui';
import { FilePickButton, PreviewButton, VolumeSlider, type AudioPreview } from '../AudioControls';
import { alertDialog } from '../../lib/nativeDialog';
import { AudioRow, s, trackLoopPatch, trackVolumePatch } from './layout';

// 設定ダイアログの「BGM」タブ。場面ごとの選曲・音量・ループと、BGM ライブラリの管理。

export interface BgmTabProps {
  displayPrefs:      DisplayPrefs;
  onSetDisplayPrefs: (patch: Partial<DisplayPrefs>) => void;
  /** BGM ライブラリのファイル名。ダイアログが開いたときに読み、追加・削除のたびに読み直す */
  musicFiles:        string[];
  reloadMusicFiles:  () => Promise<void>;
  onUploadMusic:     (file: File) => Promise<string | null>;
  onDeleteMusic:     (filename: string) => Promise<void>;
  preview:           AudioPreview;
  httpBase:          string;
}

export function BgmTab({
  displayPrefs, onSetDisplayPrefs, musicFiles, reloadMusicFiles,
  onUploadMusic, onDeleteMusic, preview, httpBase,
}: BgmTabProps) {
  const musicUrl = (f: string) => `${httpBase}/api/music/${encodeURIComponent(f)}`;

  const handleDeleteMusic = async (filename: string) => {
    if (preview.playingId === `bgm:${filename}`) preview.stop();
    await onDeleteMusic(filename);
    await reloadMusicFiles();
    // 削除したファイルを選んでいた場面は「なし」に戻す (Select に存在しない値が残らないように)
    const patch: Partial<DisplayPrefs> = {};
    for (const k of BGM_TRACK_KEYS) if (displayPrefs[k] === filename) patch[k] = 'none';
    if (Object.keys(patch).length > 0) onSetDisplayPrefs(patch);
  };

  const trackRow = (label: string, key: BgmTrackKey, sameAsWait = false) => (
    <TrackRow
      label={label} trackKey={key} sameAsWait={sameAsWait}
      displayPrefs={displayPrefs} onSetDisplayPrefs={onSetDisplayPrefs}
      musicFiles={musicFiles} musicUrl={musicUrl} preview={preview}
    />
  );

  return (
    <table style={s.tableAudio}>
      <tbody>
        <AudioRow label="BGM ミュート">
          <Checkbox
            checked={displayPrefs.bgmMuted}
            onChange={e => onSetDisplayPrefs({ bgmMuted: e.target.checked })}
          />
        </AudioRow>
        <AudioRow label="BGM 全体の音量">
          <VolumeSlider
            ariaLabel="BGM 全体の音量" value={displayPrefs.bgmVolume}
            onChange={v => {
              onSetDisplayPrefs({ bgmVolume: v });
              // 鳴らしている試聴は、その行の個別音量との積で聞こえ方を追従させる
              const id = preview.playingId;
              if (id?.startsWith('scene:')) {
                const k = id.slice(6) as BgmTrackKey;
                const eff = displayPrefs[k] === BGM_SAME_AS_WAIT ? 'bgmTrackWait' : k;
                preview.setVolume(id, volumeOf(v, displayPrefs.trackVolumes, eff));
              } else if (id?.startsWith('bgm:')) preview.setVolume(id, v);
            }}
          />
        </AudioRow>
        {trackRow('接続待ちの BGM', 'bgmTrackWait')}
        {trackRow('対戦表の BGM', 'bgmTrackStandby', true)}
        {trackRow('対戦中の BGM (1ゲーム目)', 'bgmTrack0')}
        {trackRow('対戦中の BGM (2ゲーム目)', 'bgmTrack1')}
        {trackRow('ゲーム終了の BGM', 'bgmTrackResult')}
        {trackRow('オープニング (静止画) の BGM', 'bgmTrackOpeningStill')}
        {trackRow('オープニングの BGM', 'bgmTrackOpening')}
        {trackRow('表彰の BGM', 'bgmTrackAward')}
        <AudioRow label="BGM ファイル (mp3/wav)">
          <div style={s.musicList}>
            {musicFiles.map(f => (
              <div key={f} style={s.musicRow}>
                <span style={s.musicName} title={f}>{f}</span>
                <PreviewButton
                  label={f} playing={preview.playingId === `bgm:${f}`}
                  onClick={() => preview.toggle(`bgm:${f}`, musicUrl(f), displayPrefs.bgmVolume)}
                />
                <Button size="sm" variant="ghost" onClick={() => handleDeleteMusic(f)}>
                  削除
                </Button>
              </div>
            ))}
            {musicFiles.length === 0 && <span style={s.hint}>まだ追加されていません</span>}
            <div><FilePickButton
              label="追加…" ariaLabel="BGM ファイルを追加"
              onPick={async file => {
                const error = await onUploadMusic(file);
                if (error) alertDialog(`BGM のアップロードに失敗しました:\n${error}`);
                await reloadMusicFiles();
              }}
            /></div>
          </div>
        </AudioRow>
      </tbody>
    </table>
  );
}

/**
 * 場面ごとの BGM の行: 選曲 + その曲の試聴 + その場面の音量とループ。
 * `sameAsWait` の行は「接続待ちと同じ」を選べる。そのとき曲も音量もループも接続待ちのものを使うので
 * (DisplayMode の bgmOf と同じ規則)、試聴は接続待ちの曲を鳴らし、音量とループは動かせない。
 *
 * 初期値から変えた行にだけ「元に戻す」を出す (SE タブの「元に戻す」と同じ)。戻すのは選曲だけで、
 * 場面ごとの音量はそのまま。初期値の同梱曲をライブラリから削除していると戻し先が無いので出さない
 */
function TrackRow({
  label, trackKey: key, sameAsWait, displayPrefs, onSetDisplayPrefs, musicFiles, musicUrl, preview,
}: {
  label:             string;
  trackKey:          BgmTrackKey;
  sameAsWait:        boolean;
  displayPrefs:      DisplayPrefs;
  onSetDisplayPrefs: (patch: Partial<DisplayPrefs>) => void;
  musicFiles:        string[];
  musicUrl:          (file: string) => string;
  preview:           AudioPreview;
}) {
  const value    = displayPrefs[key];
  const same     = value === BGM_SAME_AS_WAIT;
  const effKey: BgmTrackKey = same ? 'bgmTrackWait' : key;
  const actual   = displayPrefs[effKey];
  const id       = `scene:${key}`;
  const volume   = displayPrefs.trackVolumes[effKey] ?? 1;
  const initial  = DEFAULT_DISPLAY_PREFS[key];
  const canReset = value !== initial
    && (initial === 'none' || initial === BGM_SAME_AS_WAIT || musicFiles.includes(initial));
  return (
    <AudioRow label={label}>
      <div style={s.trackCol}>
        <div style={s.trackRow}>
          <Select
            value={value} style={{ flex: 1, minWidth: 0 }}
            onChange={e => {
              if (preview.playingId === id) preview.stop();
              onSetDisplayPrefs({ [key]: e.target.value });
            }}
          >
            {sameAsWait && <option value={BGM_SAME_AS_WAIT}>接続待ちと同じ</option>}
            <option value="none">なし</option>
            {musicFiles.map(f => <option key={f} value={f}>{f}</option>)}
          </Select>
          <PreviewButton
            label={label} disabled={actual === 'none'} playing={preview.playingId === id}
            onClick={() => preview.toggle(id, musicUrl(actual), volumeOf(displayPrefs.bgmVolume, displayPrefs.trackVolumes, effKey))}
          />
        </div>
        <div style={s.volumeLoopRow}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <VolumeSlider
              ariaLabel={`${label}の音量`} value={volume} disabled={same}
              onChange={v => {
                onSetDisplayPrefs(trackVolumePatch(displayPrefs, effKey, v));
                preview.setVolume(id, volumeOf(displayPrefs.bgmVolume, { ...displayPrefs.trackVolumes, [effKey]: v }, effKey));
              }}
            />
          </div>
          <label style={{ ...s.loopLabel, ...(same ? { opacity: 0.45 } : null) }}>
            <Checkbox
              aria-label={`${label}をループする`} disabled={same}
              checked={loopsOf(displayPrefs.trackLoops, effKey)}
              onChange={e => onSetDisplayPrefs(trackLoopPatch(displayPrefs, effKey, e.target.checked))}
            />
            ループ
          </label>
        </div>
        {/* 選曲の横に置くと曲名の欄が縮んで名前が切れるので、変えた行にだけ1行足す
            (SE タブの「差し替え済み: …」と同じ置き方) */}
        {canReset && (
          <div style={s.resetRow}>
            <span style={s.hint}>初期値: {initialLabel(initial)}</span>
            <Button
              size="sm" variant="ghost" noShrink aria-label={`${label}を元に戻す`}
              onClick={() => {
                if (preview.playingId === id) preview.stop();
                onSetDisplayPrefs({ [key]: initial });
              }}
            >
              元に戻す
            </Button>
          </div>
        )}
      </div>
    </AudioRow>
  );
}

/** BGM の初期値の表示名。選曲の欄の選択肢と同じ呼び方にする */
function initialLabel(value: string): string {
  if (value === 'none') return 'なし';
  if (value === BGM_SAME_AS_WAIT) return '接続待ちと同じ';
  return value;
}
