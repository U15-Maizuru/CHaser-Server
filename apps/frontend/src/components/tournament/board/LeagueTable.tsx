import type { ResolvedParticipant, StandingRow, TournamentMatch } from '@u15/ws-types';
import { FitArea } from '../../FitArea';
import { affiliationOf, boardNameOf, ParticipantName } from './ParticipantName';
import {
  rowTop, table, td, tdNum, th,
} from './standingsTable';
import {
  BG_ROOT, COOL_PALE, FONT_UI, GOLD_BASE, GOLD_LIGHT,
  HOT_COLOR, HOT_DARK, HOT_PALE, TEXT_MUTED, TEXT_PRIMARY, 
  WARN_PALE, WARN_TEXT, WIN_BASE, WIN_LIGHT, WIN_PALE,
} from '../../../ui';

// リーグの星取表 + 順位表。素の DOM (既存方針どおり CSS ファイルは作らない)。
//
// 順位は公式ルールどおり「勝ち点(3-1-0) → 全試合の合計ポイント → 直接対決」で決まる。
// そこまで並んだ場合は同順位として出す (tied)。
//
// 順位表は1位 (優勝者) の行を金色にする。
//
// **星取表の行・列はエントリー順 (選手番号順) で固定する。** 順位順に並べ替えると
// 試合が確定するたびに表の行が動き、観客も運営も同じプレイヤーを目で追えなくなる。
// 順位で並ぶのは下段の順位表だけ。

export interface LeagueTableProps {
  /** この表に出す試合 (リーグの全試合) */
  matches:      TournamentMatch[];
  /** この表の軸 (エントリー順) */
  participants: ResolvedParticipant[];
  standings:    StandingRow[];
  interactive?: boolean;
  onSelect?:    (matchId: string) => void;
  /** 「この試合を準備」で確定した、これから行う試合 */
  upcomingMatchId?: string | null;
  /** たった今「確定」した試合 */
  finishedMatchId?: string | null;
  /** 親の空き領域いっぱいまで自動で拡大・縮小する (親は高さの決まった箱にすること) */
  fit?:         boolean;
  /** fit の拡大上限 */
  maxScale?:    number;
}

export function LeagueTable({
  matches, participants, standings,
  interactive = false, onSelect,
  upcomingMatchId = null, finishedMatchId = null, fit = false, maxScale = 3,
}: LeagueTableProps) {
  const nameOf = (id: string) => boardNameOf(participants, id) ?? id;
  // 所属は縦軸 (行の見出し) と順位表にだけ添える。**横軸の見出しには出さない** —
  // あちらは4文字に切り詰めた略称の列で、所属を足すと星取表の升目が読めなくなる
  const cellName = (id: string) => (
    <ParticipantName name={nameOf(id)} affiliation={affiliationOf(participants, id)} />
  );
  // エントリー順 (participants は seed 順で配信される)。順位で並べ替えない
  const order  = participants.map(p => p.id);

  const upcoming = matches.find(m => m.id === upcomingMatchId) ?? null;
  const isUpcomingTeam = (id: string) =>
    !!upcoming && (upcoming.resolvedA === id || upcoming.resolvedB === id);
  const hasRematchPending = matches.some(m => m.rematchPending);

  /** a から見た b との対戦結果 */
  const cellOf = (a: string, b: string): {
    text: string; match: TournamentMatch | null; tone: 'none' | 'win' | 'loss' | 'draw' | 'rematch';
  } => {
    const m = matches.find(x =>
      (x.resolvedA === a && x.resolvedB === b) || (x.resolvedA === b && x.resolvedB === a));
    if (!m) return { text: '—', match: null, tone: 'none' };
    // 同点で再試合になった試合は、結果を捨てた時点で他の未実施のマスと同じ「・」に戻って
    // しまう。観客・運営が「再試合待ち」だと分かるよう別の記号にする
    if (m.rematchPending) return { text: '↻', match: m, tone: 'rematch' };
    if (m.status !== 'done' || !m.result) return { text: '・', match: m, tone: 'none' };

    const aIsSideA = m.resolvedA === a;
    const w = m.result.winnerSide;
    if (w === null) return { text: '△', match: m, tone: 'draw' };
    const aWon = (w === 0) === aIsSideA;
    return { text: aWon ? '○' : '×', match: m, tone: aWon ? 'win' : 'loss' };
  };

  // ── 星取表 (凡例つき) ──
  // 凡例は星取表のすぐ下に置く。順位表の下に置くと、何の記号の説明なのかが離れて分かりにくい
  const crossTable = (
    <div style={crossWrap}>
      <div style={scroller}>
        <table style={table}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: 'left' }}>プレイヤー</th>
              {order.map(id => (
                <th
                  key={id}
                  style={{ ...th, ...(isUpcomingTeam(id) ? headUpcoming : null) }}
                  title={nameOf(id)}
                >
                  {shortName(nameOf(id))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map(a => (
              <tr key={a}>
                <td style={{
                  ...td, textAlign: 'left', fontWeight: 600,
                  ...(isUpcomingTeam(a) ? headUpcoming : null),
                }}>
                  {cellName(a)}
                </td>
                {order.map(b => {
                  if (a === b) return <td key={b} style={{ ...td, background: BG_ROOT }} />;
                  const c = cellOf(a, b);
                  const clickable = interactive && !!onSelect && !!c.match;
                  const isUpcoming = !!upcoming && c.match?.id === upcoming.id;
                  // 星取表は対称なので、終わった試合は (a,b) と (b,a) の2セルが光る
                  const isFinished = !!finishedMatchId && c.match?.id === finishedMatchId;
                  return (
                    <td
                      key={b}
                      style={{
                        ...td,
                        ...(c.tone === 'win'  ? cellWin  : null),
                        ...(c.tone === 'draw' ? cellDraw : null),
                        ...(c.tone === 'loss' ? cellLoss : null),
                        ...(c.tone === 'rematch' ? cellRematch : null),
                        ...(isFinished ? cellFinished : null),
                        ...(isUpcoming ? cellUpcoming : null),
                        cursor: clickable ? 'pointer' : undefined,
                      }}
                      onClick={clickable ? () => onSelect!(c.match!.id) : undefined}
                      title={c.match?.label}
                    >
                      {isUpcoming ? '▶' : c.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={legend}>
        <span style={{ color: WIN_BASE, fontWeight: 700 }}>○ 勝ち</span>
        {' ・ '}<span style={{ color: WARN_TEXT, fontWeight: 700 }}>△ 引き分け</span>
        {' ・ '}<span style={{ color: HOT_DARK, fontWeight: 700 }}>× 負け</span>
        {' ・ '}未実施
        {hasRematchPending && <> ・ <span style={{ color: HOT_COLOR, fontWeight: 700 }}>↻ 再試合待ち</span></>}
        {upcoming ? ' ・ ▶ 次の試合' : ''}
      </div>
    </div>
  );

  // ── 順位表 ──
  const standingsTable = (
    <div style={standingsWrap}>
      <div style={scroller}>
        <table style={table}>
          <thead>
            <tr>
              <th style={th}>順位</th>
              <th style={{ ...th, textAlign: 'left' }}>プレイヤー</th>
              <th style={th}>試合</th>
              <th style={th}>勝</th>
              <th style={th}>分</th>
              <th style={th}>敗</th>
              <th style={th}>勝点</th>
              <th style={th}>合計ポイント</th>
            </tr>
          </thead>
          <tbody>
            {standings.map(s => (
              <tr key={s.participantId} style={s.rank === 1 ? rowTop : undefined}>
                <td style={{ ...td, fontWeight: 700 }}>
                  {s.rank}{s.tied ? '=' : ''}
                </td>
                <td style={{ ...td, textAlign: 'left' }}>{cellName(s.participantId)}</td>
                <td style={tdNum}>{s.played}</td>
                <td style={tdNum}>{s.wins}</td>
                <td style={tdNum}>{s.draws}</td>
                <td style={tdNum}>{s.losses}</td>
                <td style={{ ...tdNum, fontWeight: 700 }}>{s.points}</td>
                <td style={tdNum}>{s.totalPoints}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  const body = (
    <div style={wrap}>
      {/* fit のときは2つの表を横に並べる。縦に積むと高さで頭打ちになり、
          横長の画面では拡大できる余地を捨ててしまう */}
      <div style={fit ? tablesRow : tablesColumn}>
        {crossTable}
        {standingsTable}
      </div>
    </div>
  );

  // 空き領域に合わせて拡大・縮小する
  return fit ? <FitArea maxScale={maxScale}>{body}</FitArea> : body;
}

/** 星取表の列見出しは幅が限られるので短く切る */
function shortName(name: string): string {
  return name.length <= 4 ? name : name.slice(0, 3) + '…';
}

const wrap: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 14,
  fontFamily: FONT_UI, color: TEXT_PRIMARY, minWidth: 0,
};

const scroller: React.CSSProperties = { overflowX: 'auto', maxWidth: '100%' };

const crossWrap: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, alignItems: 'flex-start',
};

// 順位表。crossWrap と同じ組み方にして見え方をそろえる
const standingsWrap: React.CSSProperties = crossWrap;

const tablesColumn: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0,
};

const tablesRow: React.CSSProperties = {
  display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: 20,
};

// これから行う試合。該当セルと、その2プレイヤーの見出しを金色で示す
const cellUpcoming: React.CSSProperties = {
  background: GOLD_BASE, color: '#fff', fontWeight: 700,
};

// たった今確定した試合。○×△ の文字は残したまま、枠と地色で「ここが終わった」を示す
const cellFinished: React.CSSProperties = {
  background: WIN_LIGHT, fontWeight: 700,
  outline: `2px solid ${WIN_BASE}`, outlineOffset: -2,
};

// 星取表のマス。地色をつけて、文字色だけの違いより一目で勝敗が拾えるようにする
// (以前は文字色だけの違いで、特に負けの薄いグレーが「未実施」と見分けにくかった)
const cellWin: React.CSSProperties = {
  background: WIN_PALE, color: WIN_BASE, fontWeight: 700,
};
const cellLoss: React.CSSProperties = {
  background: HOT_PALE, color: HOT_DARK, fontWeight: 700,
};
// 引き分けは Callout の warn・同点の断り書きと同じ色で揃える (tokens.ts の WARN_PALE/WARN_TEXT)
const cellDraw: React.CSSProperties = {
  background: WARN_PALE, color: WARN_TEXT, fontWeight: 700,
};

// 同点で再試合待ちの試合。MatchCard の再試合バッジと同じ色で揃える
const cellRematch: React.CSSProperties = {
  color: HOT_COLOR, fontWeight: 700,
};

const headUpcoming: React.CSSProperties = {
  background: GOLD_LIGHT, color: TEXT_PRIMARY, fontWeight: 700,
};

const legend: React.CSSProperties = {
  fontSize: 10, color: TEXT_MUTED, background: COOL_PALE,
  borderRadius: 8, padding: '6px 10px', alignSelf: 'flex-start',
};
