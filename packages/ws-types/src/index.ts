// Shared WebSocket protocol types used by both backend and frontend.
// Do NOT duplicate these in apps/backend or apps/frontend.
//
// このファイルは re-export の集約点。実体は下記の13ファイルにあり、依存は一方向:
//
//   protocol.ts        … 基本型・enum (依存なし)
//   board.ts           … 盤面の純関数 (点対称・数える) (→ protocol)
//   scoring.ts         … 競技ルール (舞鶴大会) の得点/勝敗の純関数 (→ protocol)
//   koryuScoring.ts    … 競技ルール (交流大会) の得点/勝敗の純関数 (→ protocol, scoring)
//   tournamentDefinition.ts … 大会の定義 (tournament.json) の型 (→ protocol)
//   tournamentPairing.ts    … 組み合わせの配置の純関数 (依存なし)
//   tournamentMatch.ts      … 試合グラフの型 (→ protocol, scoring, tournamentDefinition, tournamentPairing)
//   tournamentPayload.ts    … 配信する大会の状態と表示の指定 (→ protocol, tournamentDefinition, tournamentMatch)
//   tournamentState.ts      … 永続化される進行状態 (→ tournamentMatch)
//   tournamentFlow.ts       … 試合グラフを読む述語 (→ tournament*)
//   messages.ts        … WS メッセージ union (→ protocol, tournament*)
//   replay.ts          … リプレイ (ゲームの記録) の型と純関数 (→ protocol)
//   participant.ts     … 参加アプリとの通信の約束 (依存なし。参加アプリがそのまま写す)
//
// scoring.ts が Winner のような実行時 enum を参照するため、index.ts から値を import し返すと
// 循環参照になる。上の一方向依存を崩さないこと。

export * from './protocol.js';
export * from './board.js';
export * from './scoring.js';
export * from './koryuScoring.js';
export * from './tournamentDefinition.js';
export * from './tournamentPairing.js';
export * from './tournamentMatch.js';
export * from './tournamentPayload.js';
export * from './tournamentState.js';
export * from './tournamentFlow.js';
export * from './messages.js';
export * from './replay.js';
export * from './participant.js';
