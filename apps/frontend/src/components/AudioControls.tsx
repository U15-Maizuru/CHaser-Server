import { useCallback, useEffect, useRef, useState } from 'react';
import { COOL_COLOR, FONT_NUM, TEXT_MUTED, TEXT_SECONDARY, Button, ButtonLabel } from '../ui';

// 設定ダイアログの BGM / SE タブが共有する、音源まわりの操作部品。
// 2つのタブで「聴く・追加(差し替え)・削除(元に戻す)」の操作を同じ形にそろえるために、
// 試聴の再生状態とファイル選択ボタンをここに持つ。

/**
 * 試聴の再生状態。**同時に鳴らすのは1つだけ** — 別の行を押したら前の音は止める
 * (重ねて鳴らすと、どの行の音なのか聞き分けられない)。ダイアログを閉じたら止める。
 * 試聴はミュート設定に従わない (押して確かめたいという明示の操作なので)。
 */
export function usePreview() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const stop = useCallback(() => {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlayingId(null);
  }, []);

  /** id の音を volume (0-1) で鳴らす。すでに鳴らしている id なら止める */
  const toggle = useCallback((id: string, url: string, volume = 1) => {
    if (audioRef.current && playingId === id) { stop(); return; }
    audioRef.current?.pause();
    const audio = new Audio(url);
    audio.volume = volume;
    audioRef.current = audio;
    setPlayingId(id);
    // 最後まで鳴り終えたら、押す前の状態へ戻す (古い Audio の通知で別の行を消さない)
    audio.onended = () => { if (audioRef.current === audio) stop(); };
    audio.play().catch(() => { if (audioRef.current === audio) stop(); });
  }, [playingId, stop]);

  /** 鳴らしている最中に音量スライダーを動かしたとき、聞こえ方をその場で追従させる */
  const setVolume = useCallback((id: string, volume: number) => {
    if (audioRef.current && playingId === id) audioRef.current.volume = volume;
  }, [playingId]);

  useEffect(() => stop, [stop]);

  return { playingId, toggle, stop, setVolume };
}

export type AudioPreview = ReturnType<typeof usePreview>;

export function PreviewButton({ playing, onClick, label, disabled }: {
  playing: boolean; onClick: () => void; label: string; disabled?: boolean;
}) {
  return (
    <Button
      size="sm" variant="ghost" noShrink disabled={disabled}
      aria-label={`${label}を${playing ? '止める' : '試聴する'}`}
      onClick={onClick}
    >
      {playing ? '■ 停止' : '▶ 試聴'}
    </Button>
  );
}

/** ブラウザ標準のファイル欄の代わりに、他のボタンと同じ見た目で出すファイル選択 */
export function FilePickButton({ label, accept = '.mp3,.wav', ariaLabel, onPick }: {
  label: string; accept?: string; ariaLabel?: string; onPick: (file: File) => void | Promise<void>;
}) {
  return (
    <ButtonLabel size="sm">
      {label}
      <input
        type="file" accept={accept} aria-label={ariaLabel ?? label}
        style={{ display: 'none' }}
        onChange={async e => {
          const input = e.target;
          const file  = input.files?.[0];
          if (file) await onPick(file);
          input.value = '';
        }}
      />
    </ButtonLabel>
  );
}

/**
 * 音量スライダー (0-100%)。全体 (マスター) と個別で同じ見た目にする。
 * `disabled` のときは動かせないが値は見せる (「接続待ちと同じ」の行が実際の音量を示すため)。
 */
export function VolumeSlider({ value, onChange, ariaLabel, disabled }: {
  value: number; onChange: (v: number) => void; ariaLabel: string; disabled?: boolean;
}) {
  const v = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  return (
    <div style={vs.row}>
      <input
        type="range" min={0} max={1} step={0.05} value={v}
        aria-label={ariaLabel} disabled={disabled}
        onChange={e => onChange(Number(e.target.value))}
        style={{ ...vs.range, ...(disabled ? { opacity: 0.45, cursor: 'not-allowed' } : null) }}
      />
      <span style={{ ...vs.value, ...(disabled ? { color: TEXT_MUTED } : null) }}>{Math.round(v * 100)}%</span>
    </div>
  );
}

const vs: Record<string, React.CSSProperties> = {
  row:   { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 },
  range: { flex: 1, minWidth: 0, cursor: 'pointer', accentColor: COOL_COLOR },
  value: { width: 34, flexShrink: 0, textAlign: 'right', fontSize: 11, color: TEXT_SECONDARY, fontFamily: FONT_NUM },
};
