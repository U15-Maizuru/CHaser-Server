import type { TournamentStatePayload } from '@u15/ws-types';
import { GroupIntroBoard } from './GroupIntroBoard';
import { QualifierListBoard } from './QualifierListBoard';
import { screenFrame } from './screenFrame';

// 運営が観戦画面へ出す名簿。**大会の流れの中では自動で出ない** — 運営パネルの
// 「表示」タブで選んだときだけ、試合の合間 (待機中) に TournamentStandby の代わりとして出る。
//
// どちらの名簿かは `state.displayView` で決まる:
// - 'participants' (参加者一覧): どの形式でも出せる。予選のある形式はリーグ分けごと、
//   それ以外は全員を1枚にまとめる (GroupIntroBoard)
// - 'qualifiers' (決勝進出者): 予選のある形式だけ。決勝トーナメントへ進む人だけの一覧
//   (QualifierListBoard)

export interface ParticipantListScreenProps {
  state:        TournamentStatePayload;
  displayTitle: string;
}

export function ParticipantListScreen({ state, displayTitle }: ParticipantListScreenProps) {
  const qualifiers = state.displayView === 'qualifiers';
  return (
    <div style={s.root}>
      <div style={s.titleWrap} data-list-head>
        <div style={s.eyebrow}>{displayTitle}</div>
        <div style={s.title}>{state.name}</div>
        <div style={s.sub}>
          {qualifiers
            ? `決勝トーナメント進出者${state.qualifiersConfirmed ? '' : ' (暫定)'}`
            : '参加者一覧'}
        </div>
      </div>
      {/* 残りの高さを全部渡す。中で fit が最大化する */}
      <div style={s.figure}>
        {qualifiers
          ? <QualifierListBoard state={state} />
          : <GroupIntroBoard state={state} />}
      </div>
    </div>
  );
}

const s = screenFrame;
