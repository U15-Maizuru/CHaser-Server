// 大会運営の共有型: 永続化される進行状態 (server/tournament/<id>/state.json)。

import type { TournamentMatch } from './tournamentMatch.js';

/**
 * 運営が当日その場で下した判断。
 *
 * **配布物である tournament.json ではなく state.json 側に持つ。** マップ・プログラムの
 * catalogId はこの PC のライブラリでしか通じず、進出者の差し替えは進行に紐づくため。
 */
export interface OperatorDecisions {
  /** 差し替えた回戦ごとのマップ (キーは予選込みの通し stage の10進表記) */
  stageMaps:           Record<string, string | null>;
  /**
   * 差し替えた試合ごとのマップ (キーは matchId)。3位決定戦は決勝と同じ stage を共有するため
   * stageMaps だけでは両者を書き分けられない — 個別に別マップを指定したいときはこちらに置く。
   * 未指定 (キーなし) は「同じ stage のマップに従う」。
   */
  matchMaps:           Record<string, string>;
  /** 差し替えた決勝進出者 (キーは `"<group>:<rank>"`)。自動判定より優先する */
  qualifiers:          Record<string, string | null>;
  /** 最終決定確認リストから削除した参加者。この人たちを除いた並びで進出者を決める */
  exclusions:          string[];
  /**
   * 「この決勝進出者で決勝を始める」と確定したか。
   *
   * 予選が終わっていない状態では意味を持たない (payload では常に false に倒す) ので、
   * 巻き戻しのたびにこのフラグを消して回る必要はない。
   */
  qualifiersConfirmed: boolean;
  /**
   * 総当たり (league / 予選リーグ) で自動的に決めたランダムマップ (初回決定時に固定・以後使い回す)。
   * key: `league` 形式は常に `'*'`。`group-then-bracket` はリーグごとに決めた場合は group番号
   * (10進文字列)、全リーグ共通で決めた場合は `'*'`。
   */
  decidedRoundRobinMaps: Record<string, string>;
}

export const NO_OPERATOR_DECISIONS: OperatorDecisions = {
  stageMaps: {}, matchMaps: {}, qualifiers: {}, exclusions: [], qualifiersConfirmed: false,
  decidedRoundRobinMaps: {},
};

/** 永続化される進行状態 (server/tournament/<id>/state.json) */
export interface TournamentState {
  tournamentId: string;
  /**
   * 大会運営を開始した時刻。まだ開始していなければ null。
   *
   * **不戦勝の自動確定をここで待たせる。** 開始前の大会は「まだ1試合も行われていない」の
   * ままにしておきたい (大会一覧の進行が 0/7 ではなく 3/7 から始まってしまう)。
   * 運営開始 (部屋への bind) で時刻が入り、以降 `resolveMatches` が bye を確定させる。
   * 進行状態のリセットで null に戻る。
   *
   * 開始前でも**不戦で上がる選手はトーナメント表の次の回戦に現れる** — 誰が上がるかは
   * 対戦を待たずに決まっているので、組み合わせ表としては先に見せてよい。
   * 立たないのは結果 (`result`) と `status: 'done'` だけ。
   */
  startedAt:    number | null;
  matches:      TournamentMatch[];
  /**
   * 選手番号の振り直し (participant id の列。先頭が選手番号 1)。null / 省略は定義のまま。
   *
   * デモモードの繰り返しで、組み合わせが手動でない大会の組み合わせを毎回変えるためのもの。
   * **定義 (tournament.json) は書き換えず**、読み込み時に `ParticipantDef.seed` へ重ねる。
   */
  seedOrder?:   string[] | null;
  /** participantId → プログラムライブラリのエントリ */
  programs:     Record<string, { catalogId: string; sha256: string } | undefined>;
  decisions:    OperatorDecisions;
  updatedAt:    number;
}
