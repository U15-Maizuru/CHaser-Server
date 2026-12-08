// 大会運営の共有型: 大会の定義 (tournament.json) と、定義から読む既定値。
//
// 用語 (docs/developer-manual.md §0 の対応表に従う):
//   ゲーム (round) = 1回の対戦             … RoundResult
//   試合   (set)   = 先後入替の2ゲーム     … SetResult / TournamentMatch
//   トーナメント/リーグ = 試合の連なり     … TournamentDefinition

import type { RuleSet } from './protocol.js';

export type TournamentFormat =
  | 'single-elimination'
  | 'league'
  | 'group-then-bracket'
  | 'bot-then-bracket';

/**
 * 予選 (リーグ / BOT対戦) を持ち、決勝進出者の確定を挟む形式か。
 *
 * **「予選がある」を意味する判定はすべてこれ。** `format === 'league'` の三項演算子で
 * 分岐を書くと、新しい形式が黙ってトーナメント側に落ちて事故になる。
 * 予選リーグ固有のもの (星取表・リーグ数・所属リーグ) は
 * `format === 'group-then-bracket'` で直に分ける。
 */
export function hasQualifying(format: TournamentFormat): boolean {
  return format === 'group-then-bracket' || format === 'bot-then-bracket';
}

/** BOT対戦予選 (全員が同じ運営BOT・同じマップと戦う) を持つ形式か */
export function hasBotStage(format: TournamentFormat): boolean {
  return format === 'bot-then-bracket';
}

/** 勝ち上がりのトーナメント表を持つ形式か */
export function hasBracket(format: TournamentFormat): boolean {
  return format === 'single-elimination' || hasQualifying(format);
}

/**
 * BOT対戦予選の運営BOT に割り当てた予約 participantId。
 *
 * **`TournamentDefinition.participants` には含めない。** エントリー数・順位表・決勝
 * トーナメントから自動的に外すためで、代わりに `resolveParticipants` が配信ペイロードの
 * `participants` にだけ合成して足す。試合の slot はこの id を普通の participant として
 * 指すので、arm・表示・CSV 書き出しは BOT を意識せずに動く。
 */
export const BOT_PARTICIPANT_ID = '__bot__';

/** 全形式に共通する対戦の条件 */
export interface MatchRules {
  /** 1試合を先後入替の2ゲームで行うか (公式ルールの既定。false なら1ゲームで決着する) */
  doubleMode: boolean;
  /** 参加者のプログラムをどう対戦させるか (`ParticipantConnection`)。省略時は 'process' */
  connection?: ParticipantConnection;
}

/**
 * 参加者のプログラムをどう対戦させるか。大会の既定 (大会データの `match.connection`) を、
 * 参加者ごとの指定 (`ParticipantDef.connection`) で上書きできる。
 *
 * - `process` — 提出されたプログラムをライブラリに登録し、サーバーが試合ごとに起動する。**既定**
 * - `app`     — 参加者が自分の PC の参加アプリから、参加コードでつないでくる
 * - `tcp`     — 参加者が自分の PC から TCP でつないでくる。サーバーは先攻・後攻のポートで待つだけ
 *
 * どの指定でも運営BOT と内蔵 CPU はサーバー側で動かす (参加者ではないので、つないでくる人がいない)。
 * 判定は `participantConnectionOf` 1か所 — 準備 (枠をどの種類にするか) と「今やること」
 * (プログラムの割り当てを求めるか) が同じ規則で動くように
 */
export const PARTICIPANT_CONNECTIONS = ['process', 'app', 'tcp'] as const;
export type ParticipantConnection = typeof PARTICIPANT_CONNECTIONS[number];

export const PARTICIPANT_CONNECTION_LABELS: Record<ParticipantConnection, string> = {
  process: '登録したプログラムを起動',
  tcp:     '参加者が TCP でつなぐ',
  app:     '参加アプリ (参加コード)',
};

export function connectionOf(rules: Pick<MatchRules, 'connection'>): ParticipantConnection {
  return rules.connection ?? 'process';
}

/** 繋ぎ方の判定に要る、参加者の情報 (`ParticipantDef` / `ResolvedParticipant` / 編集中の下書きが満たす) */
export interface ConnectionSubject {
  builtinCpu?: boolean;
  isBot?:      boolean;
  connection?: ParticipantConnection;
}

/**
 * その参加者の繋ぎ方。参加者ごとの指定 (`ParticipantDef.connection`) が大会の既定
 * (`match.connection`) より優先する。運営BOT・内蔵 CPU は常にサーバーで動かす ('process')
 */
export function participantConnectionOf(
  rules: Pick<MatchRules, 'connection'>, p: ConnectionSubject,
): ParticipantConnection {
  if (p.builtinCpu || p.isBot) return 'process';
  return p.connection ?? connectionOf(rules);
}

/** その参加者は TCP でつないでくるか (運営BOT・内蔵 CPU はつないでこない) */
export function connectsByTcp(rules: Pick<MatchRules, 'connection'>, p: ConnectionSubject): boolean {
  return participantConnectionOf(rules, p) === 'tcp';
}

/** その参加者は参加アプリで繋いでくるか */
export function connectsByApp(rules: Pick<MatchRules, 'connection'>, p: ConnectionSubject): boolean {
  return participantConnectionOf(rules, p) === 'app';
}

/**
 * その参加者は自分の PC からつないでくるか (TCP か参加アプリ)。そういう人のプログラムは
 * 参加者の手元にあるので、サーバーでの割り当ては要らない
 */
export function connectsFromOwnPc(rules: Pick<MatchRules, 'connection'>, p: ConnectionSubject): boolean {
  return participantConnectionOf(rules, p) !== 'process';
}

// 得点計算・勝敗判定のルールセット (`RuleSet`) は大会ごとに選ぶ。型の定義は
// 依存を持たない protocol.ts に置いてある (単発対戦の得点表示モード `SoloScoringMode`
// と一部を共有するため)。

/** どのマップで戦うか。解決順は bracketStages[stage] → catalogId → 毎回ランダム生成 */
export interface MapPlan {
  /** 大会全体で使う固定マップのライブラリ ID */
  catalogId:     string | null;
  /**
   * 勝ち上がりの回戦ごとのマップ。null は catalogId に従う。
   * 3位決定戦は決勝と同じ回戦なので決勝と同じマップになる。
   *
   * **index は決勝トーナメント相対。** 予選の節ぶんのゲタを当てるのは
   * TournamentStore.resolveStageMaps の仕事で、作成 UI は決勝T の回戦しか出さない。
   */
  bracketStages: (string | null)[];
}

/** 総当たりの条件。予選リーグと単独リーグで共有する */
export interface LeagueRules {
  /** 勝ち点 (公式ルールは 勝利3 / 引き分け1 / 敗北0) */
  points:           LeaguePoints;
  /** 2回総当たりにするか */
  doubleRoundRobin: boolean;
}

export interface LeaguePoints {
  win:  number;
  draw: number;
  loss: number;
}

export const DEFAULT_LEAGUE_POINTS: LeaguePoints = { win: 3, draw: 1, loss: 0 };

/** BOT対戦予選の条件。全参加者が同じ BOT と同じマップで1試合ずつ戦う */
export interface BotStageRules {
  /** 運営が用意する BOT のプログラム。null は「未提出」で、当日 BOT_PARTICIPANT_ID へ紐付ける */
  program:         ParticipantProgram;
  /** BOT の表示名。省略時は「運営BOT」 */
  name:            string | null;
  /**
   * 予選専用のマップ。null なら MapPlan.catalogId を使う。
   * **全参加者が同じ条件で測られる形式の根拠**なので、どちらかは必ず要る (definition.ts が検証する)。
   */
  map:             string | null;
  /**
   * 参加者が第1ゲームでどちら側に座るか (0 = 先攻 / 1 = 後攻)。
   *
   * 参加者ごとではなく**大会全体で1つ** — 全員が同一条件で戦うのがこの形式の要点。
   * 予選が2ゲーム制 (qualifyingDoubleMode) のときは先後が入れ替わるため意味を持たない。
   */
  participantSide: 0 | 1;
}

/**
 * 大会の進め方。**形式ごとに持つ設定そのものが違う**ので判別共用体にしてある。
 *
 * 平坦な1つの設定袋にすると「この項目はこの形式のときだけ意味がある」という約束が
 * コメントにしか無くなり、形式を増やすたびに読み手が全項目を照合する羽目になる。
 */
export type StageRules =
  | {
      format:          'single-elimination';
      map:             MapPlan;
      thirdPlaceMatch: boolean;
    }
  | {
      format: 'league';
      map:    MapPlan;
      league: LeagueRules;
    }
  | {
      format:          'group-then-bracket';
      map:             MapPlan;
      thirdPlaceMatch: boolean;
      league:          LeagueRules;
      /** 予選リーグの数 */
      groupCount:      number;
      /** 各リーグから決勝トーナメントへ上がる人数 (合計 groupCount × これ) */
      advancePerGroup: number;
      /**
       * 予選を先後入替の2ゲームで行うか。決勝トーナメントは MatchRules.doubleMode に従う。
       * 予選と決勝で負荷や所要時間の事情が違う (予選は数をこなす・決勝は1本ずつ丁寧に) ため、
       * 別々に選べるようにしてある。
       */
      qualifyingDoubleMode: boolean;
      /**
       * 複数の予選リーグをどう進行させるか。
       *
       * `parallel` (既定) は今までの挙動 — 全リーグが節ごとに横並びで進む
       * (全リーグの第1節 → 全リーグの第2節 → …)。`sequential` は1リーグずつ
       * 最後まで終わらせてから次のリーグへ進む。特定のリーグの参加者だけが
       * 先に試合をこなせてしまう偏りを避けたいときは既定の `parallel` を使う。
       */
      groupScheduleMode: 'parallel' | 'sequential';
      /**
       * 予選リーグの各リーグのマップ。index = group。
       *   - catalogId (string) : そのリーグはこのライブラリマップに固定
       *   - 'random'           : そのリーグ専用に1回だけランダム生成し、全試合で使い回す
       *   - null (既定)         : 大会全体の設定に従う (map.catalogId があればそれ、
       *                          無ければ全リーグ共通のランダムマップを1回だけ生成して使い回す)
       *
       * 「リーグ内で異なるマップを使うと合計ポイントの比較が壊れる」という制約のため、
       * マップは常にリーグ単位でしか決められない (対戦カードごとの指定は無い)。
       */
      groupMaps: (string | 'random' | null)[];
    }
  | {
      format:          'bot-then-bracket';
      map:             MapPlan;
      thirdPlaceMatch: boolean;
      bot:             BotStageRules;
      /** 決勝トーナメントの出場人数 (予選が1グループなのでこれがそのまま総数) */
      advanceCount:    number;
      /** 予選 (BOT対戦) を先後入替の2ゲームで行うか。決勝トーナメントは MatchRules.doubleMode に従う */
      qualifyingDoubleMode: boolean;
    };

/** 3位決定戦を行うか。リーグは勝ち上がりが無いので常に false */
export function hasThirdPlaceMatch(stage: StageRules): boolean {
  return stage.format !== 'league' && stage.thirdPlaceMatch;
}

/** 総当たりの条件。持たない形式では null */
export function leagueRulesOf(stage: StageRules): LeagueRules | null {
  return stage.format === 'league' || stage.format === 'group-then-bracket' ? stage.league : null;
}

/** BOT対戦予選の条件。持たない形式では null */
export function botRulesOf(stage: StageRules): BotStageRules | null {
  return stage.format === 'bot-then-bracket' ? stage.bot : null;
}

/**
 * 予選1グループあたりの決勝トーナメント進出人数。予選を持たない形式では 0。
 *
 * BOT対戦予選は1グループなので、advanceCount がそのままこの値になる。
 */
export function advancePerGroupOf(stage: StageRules): number {
  if (stage.format === 'group-then-bracket') return stage.advancePerGroup;
  if (stage.format === 'bot-then-bracket')   return stage.advanceCount;
  return 0;
}

/**
 * 表 (トーナメント表・リーグ表・結果確認・表彰など、運営の表) に出す名前の組み合わせ。
 * **大会ごとに決める** (大会データの `nameDisplay`)。対戦画面は常にプレイヤー名だけで、
 * 参加者一覧は常に「所属・氏名・プレイヤー名」を並べるので、どちらにも効かない。
 *
 * - `affiliation-player` — 所属 + プレイヤー名 (所属はプレイヤー名の上に小さく)。**既定**
 *   (この設定が無かった頃の見え方なので、既存の大会は変わらない)
 * - `affiliation-full`   — 所属 + 氏名。氏名が未入力の人はプレイヤー名で埋める
 * - `player`             — プレイヤー名だけ
 */
export const NAME_DISPLAYS = ['affiliation-player', 'affiliation-full', 'player'] as const;
export type NameDisplay = typeof NAME_DISPLAYS[number];

export const NAME_DISPLAY_LABELS: Record<NameDisplay, string> = {
  'affiliation-player': '所属 + プレイヤー名',
  'affiliation-full':   '所属 + 氏名',
  'player':             'プレイヤー名だけ',
};

/** 参加プログラムの指定方法。null は「未提出」(当日 tournament_assign_program で紐付ける) */
export type ParticipantProgram =
  | { kind: 'file';    file: string; displayName?: string }
  | { kind: 'builtin'; builtin: 'cpu' }
  | null;

export interface ParticipantDef {
  id:      string;
  name:    string;
  /**
   * 氏名 (本名)。**任意** — プレイヤー名 (`name`) と違って空でよく、重複してもよい。
   * 参加者一覧にだけ出す名簿用の情報で、対戦画面・トーナメント表・リーグ表には出さない
   * (そこで人を指すのはプレイヤー名)。空文字は省略と同じに正規化する
   */
  fullName?: string;
  /**
   * 所属 (学校名・チーム名など)。**任意** — 名前と違って空でよく、重複してもよい
   * (同じ学校から複数人が出るのが普通)。表・結果では名前の上に小さく添えるだけで、
   * 誰かを指し示す識別子としては使わない。空文字は省略と同じに正規化する
   */
  affiliation?: string;
  /** 組み合わせ表の選手番号。小さいほど第1ゲームで先攻になる。省略時は記載順 */
  seed?:   number;
  /** group-then-bracket のみ: 所属する予選リーグ (0始まり)。省略時は autoGroupAssign で振り分ける */
  group?:  number;
  /** この参加者の繋ぎ方。省略時は大会の既定 (`match.connection`) */
  connection?: ParticipantConnection;
  /**
   * 参加アプリで繋ぐときの参加コード (正規化した形。区切りのハイフンなし)。
   * 参加アプリで繋ぐ参加者 (`needsParticipantCode`) に、大会を保存・読み込むときサーバーが付ける。
   *
   * **参加者の行に持つのは、参加者とコードの対応がずれないようにするため。** 参加者を消せば
   * コードも消え、足した人には新しいコードが付き、大会 ID や名前を変えてもついてくる。
   * なりすましに使えるので、運営 PC 以外への読み出しでは抜く (`withoutParticipantCodes`)。
   * 配信ペイロード (`ResolvedParticipant`) には載せない
   */
  code?: string;
  program: ParticipantProgram;
}

/**
 * 参加者を「選手番号」順に並べる。
 *
 * 競技ルールの「組み合わせ表で割り当てられた選手番号」に相当し、返り値の index 0 が第1シード。
 * seed 指定者が先 (昇順)、未指定者は記載順で後ろに続く。seed が飛び番でも (1,5 など)
 * 順序関係だけを使うので破綻しない。組み合わせ表・作成画面・参加コードの印刷が同じ並びを使う
 */
export function orderBySeed<T extends Pick<ParticipantDef, 'seed'>>(participants: readonly T[]): T[] {
  return participants
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      const sa = a.p.seed ?? Number.POSITIVE_INFINITY;
      const sb = b.p.seed ?? Number.POSITIVE_INFINITY;
      return sa !== sb ? sa - sb : a.i - b.i;
    })
    .map(x => x.p);
}

/** 参加コードの要る参加者か (参加アプリで繋ぐ人。内蔵 CPU は繋いでこないので要らない) */
export function needsParticipantCode(
  rules: Pick<MatchRules, 'connection'>, p: Pick<ParticipantDef, 'connection' | 'program'>,
): boolean {
  const subject: ConnectionSubject = { builtinCpu: p.program?.kind === 'builtin' };
  if (p.connection !== undefined) subject.connection = p.connection;
  return connectsByApp(rules, subject);
}

/** 参加コードを抜いた定義。運営 PC 以外へ大会データを渡すときに通す */
export function withoutParticipantCodes(def: TournamentDefinition): TournamentDefinition {
  return {
    ...def,
    participants: def.participants.map(({ code: _code, ...rest }) => rest),
  };
}

export interface TournamentDefinition {
  formatVersion: number;
  id:            string;
  name:          string;
  /** 得点計算・勝敗判定のルールセット。省略時は 'maizuru' (既存の大会と同じ挙動) */
  ruleSet?:      RuleSet;
  /** 表に出す名前の組み合わせ (`NameDisplay`)。省略時は 'affiliation-player' (既存の大会と同じ見え方) */
  nameDisplay?:  NameDisplay;
  match:         MatchRules;
  stage:         StageRules;
  participants:  ParticipantDef[];
  /** 明示的な1回戦の並び。長さは2の冪、null は bye。省略時はシード順から自動生成 */
  bracket?:      { size: number; slots: (string | null)[] };
  /** 明示的な対戦カード。省略時は総当たりを自動生成 */
  schedule?:     { pairs: [string, string][] };
}

/** 大会のルールセット。省略時は既定の 'maizuru' */
export function ruleSetOf(def: TournamentDefinition): RuleSet {
  return def.ruleSet ?? 'maizuru';
}

/** 表に出す名前の組み合わせ。省略時は既定の 'affiliation-player' */
export function nameDisplayOf(def: Pick<TournamentDefinition, 'nameDisplay'>): NameDisplay {
  return def.nameDisplay ?? 'affiliation-player';
}

/**
 * 表に出す名前と所属を決める (唯一の計算元)。空白だけの値は未入力として扱う。
 * `affiliation-full` で氏名が無い人は、名前の欄をプレイヤー名で埋める
 * (氏名を入れていない人だけ名前が抜けて見えるのを避ける)。
 */
export function nameLabelOf(
  p: { name: string; fullName?: string; affiliation?: string }, mode: NameDisplay,
): { name: string; affiliation: string | null } {
  const aff  = p.affiliation?.trim() ? p.affiliation.trim() : null;
  const full = p.fullName?.trim() ? p.fullName.trim() : null;
  switch (mode) {
    case 'player':             return { name: p.name, affiliation: null };
    case 'affiliation-full':   return { name: full ?? p.name, affiliation: aff };
    case 'affiliation-player': return { name: p.name, affiliation: aff };
  }
}
