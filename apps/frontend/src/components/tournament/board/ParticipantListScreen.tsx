import type { TournamentStatePayload } from '@u15/ws-types';
import { EntryCardsBoard } from './EntryCardsBoard';
import { screenFrame } from './screenFrame';

// 運営が観戦画面へ出す参加者一覧。**大会の流れの中では自動で出ない** — 運営パネルの
// 「表示」タブで選んだとき (`state.displayView === 'participants'`) だけ、試合の合間
// (待機中) に TournamentStandby の代わりとして出る。参加者全員を1枚のカードにまとめる。

export interface ParticipantListScreenProps {
  state:        TournamentStatePayload;
  displayTitle: string;
}

export function ParticipantListScreen({ state, displayTitle }: ParticipantListScreenProps) {
  // 名簿は「所属 / 氏名 / プレイヤー名」。氏名が未入力の人はプレイヤー名で埋める
  const rows = state.participants.map((p, i) => ({
    id: p.id, no: i + 1, name: p.name, affiliation: p.affiliation ?? null,
    fullName: p.fullName ?? p.name,
  }));
  return (
    <div style={s.root}>
      <div style={s.titleWrap} data-list-head>
        <div style={s.eyebrow}>{displayTitle}</div>
        <div style={s.title}>{state.name}</div>
        <div style={s.sub}>参加者一覧</div>
      </div>
      {/* 残りの高さを全部渡す。中で fit が最大化する */}
      <div style={s.figure}>
        <EntryCardsBoard cards={[{ key: 0, title: '参加者', rows }]} maxScale={3} />
      </div>
    </div>
  );
}

const s = screenFrame;
