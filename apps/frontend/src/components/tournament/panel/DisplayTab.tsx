import type {
  AnnouncementState, TournamentBracketView, TournamentDisplayView, TournamentStatePayload,
} from '@u15/ws-types';
import { hasBracket } from '@u15/ws-types';
import type { TournamentCommands } from '../../../hooks/useGameState';
import { TEXT_SECONDARY, Badge, Button, ChipRow, Hint, Section } from '../../../ui';
import { AnnouncementCard } from './AnnouncementCard';
import { OpeningPlayButton } from './OpeningPlayButton';
import { MapSection, type MapPreviewControl } from './MapSection';

// 観戦画面に何を出すか。**ここでの操作は観戦画面だけに効き、運営席の表は変わらない。**
//
// 観戦画面の表示は3つの軸が重なって決まり、軸ごとに節を分けてある (1つの平らな選択肢に
// 混ぜると、選べる組み合わせが見えなくなる):
//   ① アナウンス       … 試合の合間の待機画面を置き換える
//   ② 観戦画面の内容 … 進行に合わせる / オープニング / 名簿 (`displayView`)
//   ③ 表の見せ方       … トーナメントの型 (`bracketView`)
//   ④ マップ          … 待機画面に映す1枚 (`MapSection`。部屋の状態で、準備すると自動で外れる)
//
// 各行の先頭は「自動 (進行に合わせる)」で、指定を外すのはそのボタン1つ。指定中は見出しに
// 「指定中」、タブの見出しにも印を出す (外し忘れると次の試合の待機画面まで固定されるため)。

/** 表の見せ方 (トーナメントの型) を指定しているか */
function looksPinned(state: TournamentStatePayload): boolean {
  return state.bracketView !== 'auto';
}

/** 何かを固定しているか (タブの見出しの印にも使う)。マップを映している間も固定とみなす */
export function displayPinned(
  state: TournamentStatePayload, announcement: AnnouncementState, mapPreviewId: string | null = null,
): boolean {
  return announcement.visible || state.displayView !== 'auto' || looksPinned(state) || mapPreviewId !== null;
}

const BRACKET_VIEWS: [TournamentBracketView, string][] = [
  ['auto',    '自動'],
  ['whole',   '全体'],
  ['left',    '左ブロック'],
  ['right',   '右ブロック'],
  ['quarter', '準々決勝〜決勝'],
];

/** 排他の選択肢の並び。選んでいるものは塗られる */
function Choices<T extends string | number>({ options, value, onSelect }: {
  options:  readonly (readonly [T, string])[];
  value:    T;
  onSelect: (v: T) => void;
}) {
  return (
    <>
      {options.map(([v, label]) => (
        <Button key={v} variant="choice" size="sm" selected={value === v} onClick={() => onSelect(v)}>
          {label}
        </Button>
      ))}
    </>
  );
}

export interface DisplayTabProps {
  state:           TournamentStatePayload;
  commands:        TournamentCommands;
  /** 観戦画面に出す運営アナウンス (大会ではなくルームの状態なので commands とは別に受ける) */
  announcement:    AnnouncementState;
  setAnnouncement: (patch: Partial<AnnouncementState>) => void;
  /** 観戦画面へ映すマップ。渡さなければ「マップを映す」の節は出さない */
  mapPreview?:     MapPreviewControl;
}

export function DisplayTab({ state, commands, announcement, setAnnouncement, mapPreview }: DisplayTabProps) {
  const format = state.stage.format;

  // 「進行 / 名簿」の行が使う、画面の指定ボタン
  const view = (v: TournamentDisplayView, label: string) => (
    <Choices options={[[v, label]]} value={state.displayView} onSelect={commands.setDisplayView} />
  );

  return (
    <>
      <Hint>
        ここでの操作は<strong>観戦画面だけ</strong>に効きます (この運営画面の表は変わりません)。
        対戦中は盤面が優先されます。
      </Hint>

      <AnnouncementCard announcement={announcement} onChange={setAnnouncement} />

      <Section
        title="観戦画面の内容"
        actions={state.displayView !== 'auto' ? <Badge>指定中</Badge> : undefined}
      >
        <Row label="進行">
          {view('auto', '進行に合わせる')}
          {view('opening', 'オープニング')}
        </Row>
        <Row label="名簿">
          {view('participants', '参加者一覧')}
        </Row>

        {state.displayView === 'opening' && (
          <>
            <Row label="開幕">
              <OpeningPlayButton state={state} commands={commands} />
            </Row>
            <Hint>
              {state.openingStartedAt === null
                ? <>大会名の静止画を出しています。「オープニングを流す」で参加者一覧に切り替わり、そこで止まります。</>
                : <>オープニングを流しました。参加者一覧のまま止まります。</>}
              <strong>「この試合を準備」を押すか「進行に合わせる」を押すと終わります</strong>。
            </Hint>
          </>
        )}
        {state.displayView === 'participants' && (
          <Hint>
            試合の合間に参加者の一覧を出しています。
            <strong>「この試合を準備」を押すと自動で「進行に合わせる」に戻ります</strong>。
          </Hint>
        )}
      </Section>

      {mapPreview && (
        <MapSection state={state} mapPreview={mapPreview} announcementVisible={announcement.visible} />
      )}

      {hasBracket(format) && (
        <Section
          title="表の見せ方"
          actions={looksPinned(state) ? (
            <>
              <Badge>指定中</Badge>
              <Button size="sm" variant="ghost" onClick={() => commands.setBracketView('auto')}>
                自動に戻す
              </Button>
            </>
          ) : undefined}
        >
          <Row label="トーナメント">
            <Choices options={BRACKET_VIEWS} value={state.bracketView} onSelect={commands.setBracketView} />
          </Row>
          <Hint>
            トーナメントの<strong>自動</strong>は、4回戦以上の表で、1回戦の間は準備した試合の山だけ、
            準々決勝以降は準々決勝から決勝までを出します。回戦数が足りない型は全体を出します。
          </Hint>
        </Section>
      )}
    </>
  );
}

/** 見出し + 選択肢の1行。見出しの幅を揃えて、縦の目線を通す */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={row}>
      <span style={rowLabel}>{label}</span>
      <ChipRow style={{ flex: 1, minWidth: 0 }}>{children}</ChipRow>
    </div>
  );
}

const row: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 };
// ボタン (size=sm) の1行目と目線が合うよう、上に少し空ける
const rowLabel: React.CSSProperties = {
  // 「トーナメント」が1行に収まる幅 (64px だと折り返していた)
  flexShrink: 0, width: 80, paddingTop: 5, fontSize: 11, color: TEXT_SECONDARY, fontWeight: 700,
};
