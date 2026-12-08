import { hasQualifying, type TournamentFormat, type TournamentSummary } from '@u15/ws-types';
import { Button, Dialog, Hint, TEXT_MUTED } from '../../../ui';

// 大会の結果の書き出し (記録・表彰用の CSV / JSON)。読み込み直すものではない
// (それは「大会データ...」)。
//
// 運営していない大会でも書き出せる (サーバーが保存してある進行状態から作る) ので、
// 入口は「大会」タブの大会の行。大会が終わった瞬間にも要るので、「今やること」の
// 「大会終了」にも同じボタンを出す。

/** 結果のボタンを並べる (大会の行の「結果...」と「今やること」の「大会終了」で共有) */
export function ResultExportButtons({ httpBase, tournamentId, format }: {
  httpBase:     string;
  tournamentId: string;
  format:       TournamentFormat;
}) {
  const download = (kind: string) => {
    const a = document.createElement('a');
    a.href = `${httpBase}/api/tournament/${encodeURIComponent(tournamentId)}/export?format=${kind}`;
    a.download = '';
    a.click();
  };
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      <Button size="sm" onClick={() => download('matches.csv')}>試合CSV</Button>
      {/* 順位表があるのはリーグと予選のある形式だけ */}
      {(format === 'league' || hasQualifying(format)) && (
        <Button size="sm" onClick={() => download('standings.csv')}>順位CSV</Button>
      )}
      <Button size="sm" onClick={() => download('json')}>JSON</Button>
    </div>
  );
}

export function ResultExportDialog({ httpBase, tournament, onClose }: {
  httpBase:   string;
  tournament: TournamentSummary;
  onClose:    () => void;
}) {
  const [done, total] = tournament.progress;
  return (
    <Dialog
      title={`結果を書き出す — ${tournament.name}`}
      onClose={onClose}
      width={420}
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      footer={<Button onClick={onClose}>閉じる</Button>}
    >
      <Hint>
        大会後の記録・表彰に使います。CSV は Excel でそのまま開けます。
        確定した試合の結果だけが入ります（いま {done}/{total} 試合完了）。
      </Hint>
      <ResultExportButtons httpBase={httpBase} tournamentId={tournament.id} format={tournament.format} />
      <span style={{ fontSize: 11, color: TEXT_MUTED }}>
        運営し直せる形 (別の PC へ移す・控えを取る) は「大会データ...」で書き出します。
      </span>
    </Dialog>
  );
}
