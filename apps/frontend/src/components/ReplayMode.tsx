import { useCallback, useEffect, useState } from 'react';
import { REPLAY_SPEEDS, replayMoverAt, type ReplayListItem } from '@u15/ws-types';
import { deleteReplays, fetchReplays } from '../lib/api';
import { confirmDialog } from '../lib/nativeDialog';
import { useGameState } from '../hooks/useGameState';
import { Button, Select } from '../ui';
import {
  BG_ROOT, BG_CARD, BORDER_COLOR, COOL_COLOR, ERROR_COLOR, FONT_UI, FONT_NUM, HOT_COLOR,
  PENALTY_COLOR, RADIUS_MD, SHADOW_SM, TEXT_MUTED, TEXT_PRIMARY, TEXT_SECONDARY,
} from '../ui';

interface Props {
  wsUrl:    string;
  httpBase: string;
  roomId:   string;
}

/**
 * リプレイの操作窓。**盤面はここには出さない** — 再生するゲームはバックエンドが
 * ルームの観戦画面 (対戦表示) へ流し、そこがオレンジの枠と「REPLAY」の札で
 * リプレイだと示す。この窓はゲームを選んで、再生・一時停止・コマ送り/戻し・スロー・
 * シークを頼むだけ。
 *
 * 再生位置はバックエンドが持つので、この窓を閉じても再生は続き、開き直せば続きから操作できる。
 */
export function ReplayMode({ wsUrl, httpBase, roomId }: Props) {
  const { replay, replayCommands: cmd, serverStatus, isConnected, lastError, clearError } = useGameState(wsUrl, roomId);
  const [list, setList] = useState<ReplayListItem[] | null>(null);

  const reload = useCallback(async () => { setList(await fetchReplays(httpBase)); }, [httpBase]);
  useEffect(() => { void reload(); }, [reload]);

  // 削除。開いているリプレイを消すときは観戦画面も閉じる (消えたファイルを映し続けない)
  const removeOpened = async () => {
    if (!replay.file || !confirmDialog('このリプレイを削除します。元に戻せません。よろしいですか？')) return;
    await deleteReplays(httpBase, replay.file);
    cmd.close();
    await reload();
  };
  const removeAll = async () => {
    if (!list?.length || !confirmDialog(`保存されているリプレイ ${list.length} 件をすべて削除します。元に戻せません。よろしいですか？`)) return;
    await deleteReplays(httpBase);
    cmd.close();
    await reload();
  };

  // ── キーボード: Space=再生/停止  ←/→=コマ戻し/送り  Home/End=最初/最後 ──
  const { active, playing, index, last } = replay;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'SELECT' || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === ' ')               { e.preventDefault(); if (playing) cmd.pause(); else cmd.play(); }
      else if (e.key === 'ArrowRight') cmd.step(1);
      else if (e.key === 'ArrowLeft')  cmd.step(-1);
      else if (e.key === 'Home')       cmd.seek(0);
      else if (e.key === 'End')        cmd.seek(last);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  // cmd は毎回作り直されるが中身は send を呼ぶだけ。キー入力の登録は再生の状態が変わったときだけでよい
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, playing, last]);

  const matchRunning = serverStatus?.phase === 'playing';
  const mover = replayMoverAt(index);

  return (
    <div style={s.root}>
      <div style={s.topBar}>
        <span style={s.title}>リプレイ操作</span>
        <Select
          value={replay.file ?? ''}
          onChange={e => { if (e.target.value) cmd.load(e.target.value); }}
          style={{ flex: 1, minWidth: 0 }}
          disabled={!isConnected || !list?.length || matchRunning}
        >
          <option value="" disabled>
            {list === null ? '読み込み中...' : list.length === 0 ? '記録されたゲームがありません' : '見たいゲームを選んでください'}
          </option>
          {list?.map(it => <option key={it.file} value={it.file}>{listLabel(it)}</option>)}
        </Select>
        <Button variant="secondary" size="sm" onClick={() => void reload()}>一覧を更新</Button>
      </div>

      {matchRunning && <div style={s.warn}>対戦中はリプレイを開けません。対戦が終わるか、リセットしてください。</div>}
      {lastError && (
        <div style={s.error} onClick={clearError} title="クリックで消す">{lastError}</div>
      )}

      {active && replay.playerNames ? (
        <>
          <div style={s.card}>
            <div style={s.names}>
              <span style={{ color: COOL_COLOR }}>🔵 {replay.playerNames[0]}</span>
              <span style={s.vs}>vs</span>
              <span style={{ color: HOT_COLOR }}>🔴 {replay.playerNames[1]}</span>
            </div>
            <div style={s.pos}>
              {index} / {last} 手
              {mover !== null && ` ・ ${mover === 0 ? '🔵' : '🔴'} ${replay.playerNames[mover]} の手`}
            </div>
            <input
              type="range" min={0} max={last} value={index}
              onChange={e => cmd.seek(Number(e.target.value))}
              style={{ width: '100%' }} aria-label="再生位置"
            />
          </div>

          <div style={s.card}>
            <div style={s.buttons}>
              <Button variant="secondary" size="sm" onClick={() => cmd.seek(0)} title="最初へ (Home)">⏮</Button>
              <Button variant="secondary" size="sm" onClick={() => cmd.step(-1)} disabled={index === 0} title="1手戻る (←)">◀ コマ戻し</Button>
              <Button
                variant="primary" size="md" style={{ minWidth: 110 }} title="再生 / 一時停止 (Space)"
                onClick={() => (playing ? cmd.pause() : cmd.play())}
              >
                {playing ? '⏸ 一時停止' : '▶ 再生'}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => cmd.step(1)} disabled={index >= last} title="1手進む (→)">コマ送り ▶</Button>
              <Button variant="secondary" size="sm" onClick={() => cmd.seek(last)} title="最後へ (End)">⏭</Button>
            </div>
            <div style={s.buttons}>
              <span style={s.label}>速度</span>
              {REPLAY_SPEEDS.map(v => (
                <Button key={v} variant="choice" size="sm" selected={replay.speed === v} onClick={() => cmd.setSpeed(v)}>
                  {v === 1 ? '等速' : `×${v}`}
                </Button>
              ))}
            </div>
            <div style={s.hint}>
              盤面は<b>対戦表示ウィンドウ</b>に出ています。効果音は等速で再生しているときだけ鳴ります
              (スロー・早送り・コマ送りでは無音)。
            </div>
          </div>

          <div style={{ flex: 1 }} />
          <Button variant="secondary" onClick={cmd.close} title="観戦画面を元の場面に戻す">
            リプレイを閉じて対戦表示を元に戻す
          </Button>
        </>
      ) : (
        <div style={s.empty}>
          {isConnected
            ? 'ゲームを選ぶと、対戦表示ウィンドウにリプレイが出ます。'
            : 'バックエンドに接続中...'}
        </div>
      )}

      {/* 整理 (削除) は最下段。選ぶ・再生するといった毎回の操作と並べると、
          元に戻せない「すべて削除」がいちばん目に付く位置に来てしまう */}
      <div style={s.cleanup}>
        <span style={s.label}>整理</span>
        <Button variant="danger-outline" size="sm" disabled={!replay.file} onClick={() => void removeOpened()}>
          このリプレイを削除
        </Button>
        <Button variant="danger-outline" size="sm" disabled={!list?.length} onClick={() => void removeAll()}>
          すべて削除{list?.length ? ` (${list.length}件)` : ''}
        </Button>
      </div>
    </div>
  );
}

function listLabel(it: ReplayListItem): string {
  const when = new Date(it.recordedAt).toLocaleString('ja-JP', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const [a, b] = it.playerNames;
  return `${when}  ${a} vs ${b}  (${it.finalScore[0]}-${it.finalScore[1]}, ${it.moves}手)`;
}

const s: Record<string, React.CSSProperties> = {
  root:    { minHeight: '100vh', display: 'flex', flexDirection: 'column', gap: 10, padding: 14, boxSizing: 'border-box', background: BG_ROOT, fontFamily: FONT_UI, color: TEXT_PRIMARY },
  topBar:  { display: 'flex', alignItems: 'center', gap: 8 },
  title:   { fontSize: 14, fontWeight: 800, color: TEXT_SECONDARY, whiteSpace: 'nowrap' },
  card:    { background: BG_CARD, borderRadius: RADIUS_MD, boxShadow: SHADOW_SM, border: `1px solid ${BORDER_COLOR}`, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 },
  names:   { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, fontSize: 17, fontWeight: 800 },
  vs:      { fontSize: 12, color: TEXT_MUTED },
  pos:     { textAlign: 'center', fontSize: 13, fontWeight: 700, color: TEXT_SECONDARY, fontFamily: FONT_NUM },
  buttons: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  label:   { fontSize: 11, fontWeight: 700, color: TEXT_SECONDARY },
  cleanup: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', borderTop: `1px solid ${BORDER_COLOR}`, paddingTop: 10 },
  hint:    { fontSize: 11, color: TEXT_MUTED, lineHeight: 1.6 },
  warn:    { fontSize: 12, fontWeight: 700, color: PENALTY_COLOR },
  error:   { fontSize: 12, fontWeight: 700, color: ERROR_COLOR, cursor: 'pointer' },
  empty:   { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: TEXT_MUTED, textAlign: 'center' },
};
