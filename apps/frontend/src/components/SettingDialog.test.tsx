import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BGM_SAME_AS_WAIT, DEFAULT_DISPLAY_PREFS, type DisplayPrefs } from '@u15/ws-types';
import { SettingDialog } from './SettingDialog';

// BGM / SE タブの操作 (試聴・追加/差し替え・削除/元に戻す) の検証。

const HTTP = 'http://x';

let musicFiles: string[] = [];
let soundFiles: string[] = [];
let played: string[] = [];

class FakeAudio {
  static instances: FakeAudio[] = [];
  onended: (() => void) | null = null;
  paused = false;
  volume = 1;
  constructor(public src: string) { FakeAudio.instances.push(this); }
  play() { played.push(this.src); return Promise.resolve(); }
  pause() { this.paused = true; }
}

beforeEach(() => {
  musicFiles = ['bgm-a.mp3', 'bgm-b.mp3'];
  soundFiles = [];
  played = [];
  FakeAudio.instances = [];
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    const files = url.endsWith('/api/music') ? musicFiles : url.endsWith('/api/sounds') ? soundFiles : [];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ files }) } as Response);
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderDialog(prefs: Partial<DisplayPrefs> = {}, handlers: Record<string, unknown> = {}) {
  const props = {
    displayPrefs: { ...DEFAULT_DISPLAY_PREFS, ...prefs },
    envConfig: {}, matchConfig: {}, darkMode: false, httpBase: HTTP,
    status: {
      phase: 'setup', roundResults: [],
      clients: [{ port: 40000 }, { port: 40001 }],
    },
    onSetDisplayPrefs: vi.fn(), onSaveEnv: vi.fn(), onSetDarkMode: vi.fn(),
    onSetDoubleMode: vi.fn(), onSetRepeatMode: vi.fn(), onSetDemoMode: vi.fn(),
    onChangeMatchConfig: vi.fn(), onCommitMatchConfig: vi.fn(), onSetPorts: vi.fn(),
    onUploadMusic: vi.fn(() => Promise.resolve(null)),
    onDeleteMusic: vi.fn(() => Promise.resolve()),
    onUploadSound: vi.fn(() => Promise.resolve(null)),
    onDeleteSound: vi.fn(() => Promise.resolve()),
    onClose: vi.fn(),
    ...handlers,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  render(<SettingDialog {...(props as any)} />);
  return props;
}

describe('SettingDialog — BGM タブ', () => {
  it('選んだ曲を試聴できる。「なし」のときは押せない', async () => {
    // 既定の割り当ては曲入りなので、「なし」の行は明示する
    renderDialog({ bgmTrack0: 'bgm-a.mp3', bgmTrack1: 'none' });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-b.mp3');

    expect(screen.getByLabelText('対戦中の BGM (2ゲーム目)を試聴する')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('対戦中の BGM (1ゲーム目)を試聴する'));
    expect(played).toEqual([`${HTTP}/api/music/bgm-a.mp3`]);
    // 押すと停止ボタンに変わり、もう一度押すと止まる
    fireEvent.click(screen.getByLabelText('対戦中の BGM (1ゲーム目)を止める'));
    expect(FakeAudio.instances[0]!.paused).toBe(true);
  });

  it('対戦表の BGM が「接続待ちと同じ」なら、試聴は接続待ちの曲を鳴らす', async () => {
    renderDialog({ bgmTrackWait: 'bgm-b.mp3', bgmTrackStandby: BGM_SAME_AS_WAIT });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-b.mp3');

    fireEvent.click(screen.getByLabelText('対戦表の BGMを試聴する'));
    expect(played).toEqual([`${HTTP}/api/music/bgm-b.mp3`]);
  });

  it('同時に鳴らすのは1つだけ (別の行を押すと前の音は止まる)', async () => {
    renderDialog({ bgmTrack0: 'bgm-a.mp3', bgmTrackResult: 'bgm-b.mp3' });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-b.mp3');

    fireEvent.click(screen.getByLabelText('対戦中の BGM (1ゲーム目)を試聴する'));
    fireEvent.click(screen.getByLabelText('ゲーム終了の BGMを試聴する'));
    expect(FakeAudio.instances[0]!.paused).toBe(true);
    expect(played).toHaveLength(2);
  });

  it('初期値から変えた場面だけ「元に戻す」が出て、押すと初期値の曲に戻る', async () => {
    musicFiles = ['bgm-a.mp3', DEFAULT_DISPLAY_PREFS.bgmTrack0];
    const props = renderDialog({ bgmTrack0: 'bgm-a.mp3', bgmTrackResult: 'bgm-a.mp3' });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-a.mp3');

    // 初期値のままの行には出ない
    expect(screen.queryByLabelText('接続待ちの BGMを元に戻す')).toBeNull();
    fireEvent.click(screen.getByLabelText('対戦中の BGM (1ゲーム目)を元に戻す'));
    expect(props.onSetDisplayPrefs).toHaveBeenCalledWith({ bgmTrack0: DEFAULT_DISPLAY_PREFS.bgmTrack0 });
    // 初期値が「なし」の場面は「なし」に戻す
    fireEvent.click(screen.getByLabelText('ゲーム終了の BGMを元に戻す'));
    expect(props.onSetDisplayPrefs).toHaveBeenCalledWith({ bgmTrackResult: 'none' });
  });

  it('初期値の同梱曲をライブラリから消していれば、戻し先が無いので「元に戻す」は出さない', async () => {
    renderDialog({ bgmTrack0: 'bgm-a.mp3' });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-a.mp3');
    expect(screen.queryByLabelText('対戦中の BGM (1ゲーム目)を元に戻す')).toBeNull();
  });

  it('場面ごとにループするかを選べる。他の場面の値は残したまま送る', async () => {
    const props = renderDialog({ trackLoops: { bgmTrackWait: false } });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-b.mp3');

    expect(screen.getByLabelText('接続待ちの BGMをループする')).not.toBeChecked();
    expect(screen.getByLabelText('表彰の BGMをループする')).toBeChecked();
    fireEvent.click(screen.getByLabelText('表彰の BGMをループする'));
    expect(props.onSetDisplayPrefs).toHaveBeenCalledWith({
      trackLoops: { bgmTrackWait: false, bgmTrackAward: false },
    });
  });

  it('ファイル一覧の各行にも試聴と削除がある', async () => {
    const props = renderDialog();
    fireEvent.click(screen.getByText('BGM'));
    await screen.findByText('bgm-a.mp3', { selector: 'span' });

    fireEvent.click(screen.getByLabelText('bgm-a.mp3を試聴する'));
    expect(played).toEqual([`${HTTP}/api/music/bgm-a.mp3`]);

    const row = screen.getByText('bgm-b.mp3', { selector: 'span' }).parentElement!;
    fireEvent.click(within(row).getByText('削除'));
    await waitFor(() => expect(props.onDeleteMusic).toHaveBeenCalledWith('bgm-b.mp3'));
  });

  it('試聴は 全体 × 場面ごと の音量で鳴り、スライダーで鳴らしながら変えられる', async () => {
    const props = renderDialog({
      bgmTrack0: 'bgm-a.mp3', bgmVolume: 0.5, trackVolumes: { bgmTrack0: 0.5 },
    });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-b.mp3');

    fireEvent.click(screen.getByLabelText('対戦中の BGM (1ゲーム目)を試聴する'));
    expect(FakeAudio.instances[0]!.volume).toBeCloseTo(0.25);

    // 個別を動かすと、他の場面の値を残したまま送る (マップごと上書きされるため)
    fireEvent.change(screen.getByLabelText('対戦中の BGM (1ゲーム目)の音量'), { target: { value: '1' } });
    expect(props.onSetDisplayPrefs).toHaveBeenCalledWith({ trackVolumes: { bgmTrack0: 1 } });
    expect(FakeAudio.instances[0]!.volume).toBeCloseTo(0.5);   // 全体 0.5 × 個別 1
  });

  it('対戦表の BGM が「接続待ちと同じ」なら音量は接続待ちのもので、動かせない', async () => {
    renderDialog({
      bgmTrackWait: 'bgm-a.mp3', bgmTrackStandby: BGM_SAME_AS_WAIT, trackVolumes: { bgmTrackWait: 0.4 },
    });
    fireEvent.click(screen.getByText('BGM'));
    await screen.findAllByText('bgm-b.mp3');

    const slider = screen.getByLabelText('対戦表の BGMの音量') as HTMLInputElement;
    expect(slider).toBeDisabled();
    expect(slider.value).toBe('0.4');
  });

  it('BGM 全体の音量を変えられる', async () => {
    const props = renderDialog();
    fireEvent.click(screen.getByText('BGM'));
    fireEvent.change(screen.getByLabelText('BGM 全体の音量'), { target: { value: '0.3' } });
    expect(props.onSetDisplayPrefs).toHaveBeenCalledWith({ bgmVolume: 0.3 });
  });

  it('BGM を追加できる', async () => {
    const props = renderDialog();
    fireEvent.click(screen.getByText('BGM'));
    const file = new File(['x'], 'new.mp3', { type: 'audio/mpeg' });
    fireEvent.change(screen.getByLabelText('BGM ファイルを追加'), { target: { files: [file] } });
    await waitFor(() => expect(props.onUploadMusic).toHaveBeenCalledWith(file));
  });
});

describe('SettingDialog — SE タブ', () => {
  it('同梱の音は試聴でき、差し替え済みの行は差し替えたファイルを鳴らす', async () => {
    soundFiles = ['countdown.mp3'];
    renderDialog();
    fireEvent.click(screen.getByText('SE'));
    await screen.findByText('差し替え済み: countdown.mp3');

    fireEvent.click(screen.getByLabelText('開始カウントダウンを試聴する'));
    expect(played).toEqual([`${HTTP}/api/sounds/countdown.mp3`]);

    // 差し替えていない行は同梱の音 (テストでは Vite の URL 解決を通るので、サーバーの URL ではない)
    fireEvent.click(screen.getByLabelText('ゲーム開始を試聴する'));
    expect(played).toHaveLength(2);
    expect(played[1]).not.toContain('/api/sounds/');
  });

  it('差し替え / 元に戻す', async () => {
    soundFiles = ['countdown.mp3'];
    const props = renderDialog();
    fireEvent.click(screen.getByText('SE'));
    await screen.findByText('差し替え済み: countdown.mp3');

    const file = new File(['x'], 'my.wav', { type: 'audio/wav' });
    fireEvent.change(screen.getByLabelText('ゲーム開始の効果音を差し替える'), { target: { files: [file] } });
    await waitFor(() => expect(props.onUploadSound).toHaveBeenCalledWith('game-start', file));

    fireEvent.click(screen.getByText('元に戻す'));
    await waitFor(() => expect(props.onDeleteSound).toHaveBeenCalledWith('countdown.mp3'));
  });
});
