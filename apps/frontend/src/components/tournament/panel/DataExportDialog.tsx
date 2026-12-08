import { useState } from 'react';
import type { TournamentSummary } from '@u15/ws-types';
import { alertDialog } from '../../../lib/nativeDialog';
import { Button, Checkbox, Dialog, TEXT_MUTED, TEXT_SECONDARY } from '../../../ui';

// 大会データの書き出し。大会の一覧の「ファイルを読み込む」でそのまま読み込める .zip を作る。
// 行き先は決めない (別の PC へ移す・同じ PC で控えを取る・次の大会の元にする、のどれにも使う)。
//
// 「最初から運営できる形」と「続きから運営できる形 (進行状態つき)」を、違いを読める場所で選ばせる。
// かつては大会の行に「書き出し」と「バックアップ」が別々のボタンで並んでいたが、どちらも動詞で、
// 名前から違いが読めなかった。いまは行の「結果...」と「大会データ...」で書き出す中身を分け、
// 大会データの中の違いはここで説明つきで選ぶ。

export interface DataExportDialogProps {
  httpBase:   string;
  tournament: TournamentSummary;
  onClose:    () => void;
}

export function DataExportDialog({ httpBase, tournament, onClose }: DataExportDialogProps) {
  const done = tournament.progress[0];
  /** 確定した試合が無いうちは「続きから」に意味が無い (最初からと同じ) */
  const canContinue = done > 0;
  const [progress, setProgress] = useState(canContinue);
  const [replays, setReplays]   = useState(false);
  const [busy, setBusy]         = useState(false);

  /**
   * 同梱できなかったプログラムはヘッダ (X-Bundle-Skipped) で返ってくるので、
   * <a href> ではなく fetch + Blob で受けて内容を読む。リプレイ入りだと大きくなるので、
   * 終わるまでダイアログを開いたままにして「書き出し中…」を見せる。
   * ファイル名は `_大会データ` / `_バックアップ` のまま (手元の古いファイルと見分けがつくように)
   */
  const exportBundle = async () => {
    const withReplays = progress && replays;   // リプレイは「続きから」にだけ付ける
    setBusy(true);
    try {
      const res = await fetch(
        `${httpBase}/api/tournament/${encodeURIComponent(tournament.id)}/export?format=bundle.zip`
        + `${progress ? '&progress=1' : ''}${withReplays ? '&replays=1' : ''}`,
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        alertDialog(`書き出しに失敗しました:\n${body.error ?? res.statusText}`);
        return;
      }

      const url = URL.createObjectURL(await res.blob());
      const a   = document.createElement('a');
      a.href     = url;
      a.download = `${tournament.name.replace(/[\\/:*?"<>|]/g, '_')}_${progress ? 'バックアップ' : '大会データ'}.zip`;
      a.click();
      URL.revokeObjectURL(url);

      const raw     = res.headers.get('X-Bundle-Skipped');
      const skipped = raw ? JSON.parse(decodeURIComponent(raw)) as string[] : [];
      if (skipped.length > 0) {
        alertDialog(`一部のプログラムは同梱できませんでした:\n${skipped.join('\n')}`);
      }
      onClose();
    } catch (e) {
      alertDialog(`書き出しに失敗しました:\n${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={`大会データを書き出す — ${tournament.name}`}
      onClose={onClose}
      width={460}
      bodyStyle={s.body}
      footer={<>
        <Button onClick={onClose}>キャンセル</Button>
        <Button variant="accent" disabled={busy} onClick={() => void exportBundle()}>
          {busy ? '書き出し中…' : '書き出す...'}
        </Button>
      </>}
    >
      <label style={s.option}>
        <input type="radio" name="export" checked={!progress} onChange={() => setProgress(false)} />
        <span>
          <b>最初から運営できる形</b>
          <span style={s.detail}>
            大会の設定・参加者・プログラム・マップ{tournament.appParticipants > 0 && '・参加コード'}
          </span>
        </span>
      </label>

      <label style={{ ...s.option, ...(canContinue ? null : s.disabled) }}>
        <input
          type="radio" name="export" checked={progress} disabled={!canContinue}
          onChange={() => setProgress(true)}
        />
        <span>
          <b>続きから運営できる形</b>{canContinue && `（${done}/${tournament.progress[1]} 試合完了）`}
          <span style={s.detail}>
            {canContinue
              ? '上に加えて、確定した試合の結果と運営の裁定。控え (バックアップ) にも使えます'
              : 'まだ確定した試合がありません。「最初から」で足ります'}
          </span>
        </span>
      </label>

      {progress && (
        <label style={s.sub}>
          <Checkbox checked={replays} onChange={e => setReplays(e.target.checked)} />
          各試合のリプレイも含める（ファイルが大きくなります）
        </label>
      )}

      <span style={s.note}>
        書き出した .zip は、大会の一覧の「ファイルを読み込む」でそのまま読み込めます (別の PC でも)。
        {tournament.appParticipants > 0 && '参加コードが入っているので、ほかの人には渡さないでください。'}
      </span>
    </Dialog>
  );
}

const s: Record<string, React.CSSProperties> = {
  body:     { display: 'flex', flexDirection: 'column', gap: 12 },
  option:   { display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, cursor: 'pointer' },
  disabled: { opacity: 0.5, cursor: 'default' },
  detail:   { display: 'block', fontSize: 12, color: TEXT_SECONDARY, marginTop: 2 },
  sub:      { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, marginLeft: 24 },
  note:     { fontSize: 11, color: TEXT_MUTED },
};
