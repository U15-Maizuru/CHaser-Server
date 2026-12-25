# CHaser Server — デベロッパーマニュアル

> 対象: 開発者・保守担当者

---

## 目次

0. [用語と識別子の対応](#0-用語と識別子の対応-先に読むこと)
1. [アーキテクチャ概要](#1-アーキテクチャ概要)
2. [ディレクトリ構成](#2-ディレクトリ構成)
3. [開発環境のセットアップ](#3-開発環境のセットアップ)
4. [各パッケージの役割](#4-各パッケージの役割)
5. [WebSocket / HTTP プロトコル](#5-websocket--http-プロトコル)
6. [TCP クライアントプロトコル](#6-tcp-クライアントプロトコル)
7. [ゲームロジック](#7-ゲームロジック)
8. [フロントエンド構成](#8-フロントエンド構成)
9. [ビルドとデプロイ](#9-ビルドとデプロイ)
10. [マルチルーム / Web サービスモード](#10-マルチルーム--web-サービスモード)
11. [テスト](#11-テスト)
12. [拡張ガイド](#12-拡張ガイド)
13. [大会運営 (トーナメント / リーグ / 予選リーグ / BOT対戦予選)](#13-大会運営-トーナメント--リーグ--予選リーグ--bot対戦予選)

---

## 0. 用語と識別子の対応 (先に読むこと)

日本語のドキュメント・UI 文言・コードコメントは、**[公式競技ルール](official/競技ルール.pdf)の
用語**に統一している。一方、**コード中の英語識別子は歴史的に `round` / `set` を使っており、
公式用語とは1段ずれている**。両者の対応は次のとおり:

| 公式用語 | 意味 | コード上の識別子 |
|---|---|---|
| **ゲーム** | 1回の対戦 (盤面用意 → 決着 / ターン切れ) | `round` — `currentRound` / `roundResults` / `RoundResult` / `RoundController` / `idxForSide(side, round)` / `roundPointsFor` |
| **試合** | 同じマップで先後を入れ替えた2ゲームのまとまり | `set` — `computeSetResult` / `SetResult` (`ws-types/scoring.ts`)、および `doubleMode` (= 2ゲーム制)<br>大会運営では `match` — `TournamentMatch` / `matchId` / `MatchStatus` (粒度は `set` と同じ) |
| **回戦 / 節** | トーナメントの1回戦・準決勝、リーグの第N節 | `stage` — `TournamentMatch.stage`。`round` は「ゲーム」に使っているので流用しない |
| **予選グループ** | 予選リーグの Aリーグ / Bリーグ。BOT対戦予選では1つだけ | `group` — `TournamentMatch.group`。**これを持つ試合が「予選」**で、持たない試合が決勝トーナメント |
| **運営BOT** | BOT対戦予選で全参加者の対戦相手になるプログラム | `BOT_PARTICIPANT_ID` (`'__bot__'`) — `participants` には入れず、配信ペイロードにだけ合成する |

識別子をリネームすると `ServerStatusPayload` などのプロトコル型まで波及するため、**識別子は
据え置き、日本語表記だけを公式用語に合わせる**方針を採っている。新しいコードを書くときも
この対応表に従うこと (英語識別子は `round`/`set`、日本語コメントは「ゲーム」「試合」)。

決着理由の表記も公式ルールに合わせている。唯一の例外は `Reason.FOULED` で、公式の呼称は
「中断」だが、フッターのリセットボタン (対戦中は「中断」と表示) と紛れるため、UI・ドキュメント
では **「通信エラー」** と表記する (得点上の扱いは公式の「中断【敗】」と同じ)。

| `Reason` | 公式ルールの呼称 | UI 表記 |
|---|---|---|
| `SCORE` | 規定ターン終了時のアイテム数 | アイテム数 |
| `COLLISION` | 衝突 | 衝突 |
| `ATTACK` | アタック | アタック |
| `TRAPPED` | 閉じ込め | 閉じ込め |
| `CONFINED` | 自縛 | 自縛 |
| `FOULED` | 中断 | 通信エラー |

---

## 1. アーキテクチャ概要

### ローカルモード (U15_MODE=local)

```
┌─────────────────────────────────────────────────────────────┐
│  Electron (apps/electron)                                   │
│  main.ts: バックエンド起動(local) → /api/default-room で    │
│           roomId 取得 → 2つの BrowserWindow を開く         │
│                                                             │
│  ┌──────────────────────┐   ┌──────────────────────────┐    │
│  │ 対戦表示ウィンドウ    │   │  コントロールウィンドウ   │    │
│  │ ?room=local&mode=    │   │  ?room=local&mode=       │    │
│  │   display           │   │    control               │    │
│  └──────────────────────┘   └──────────────────────────┘    │
│  ┌──────────────────────────────────────────────────────┐    │
│  │ 必要時のみ開く3種 (いずれも `*:openWindow` IPC)        │    │
│  │ ?room=local&mode=manual&slot=0|1   COOL/HOT 独立      │    │
│  │ ?room=local&mode=tournament        大会運営           │    │
│  │ ?room=local&mode=mapEditor&mapId=  マップエディタ      │    │
│  └──────────────────────────────────────────────────────┘    │
└──────┬──────────────────────────────────┬───────────────────┘
       │  child_process.spawn             │
┌──────▼──────────────────────────────────▼───────────────────┐
│  Backend (apps/backend) — Node.js + TypeScript              │
│                                                             │
│  WsServer (port 8765)                                       │
│    ├── http/router — ファイルアップロード / default-room     │
│    └── RoomManager — 部屋管理                               │
│          └── Room "local" (ports 2009/2010)                 │
│                └── ServerManager                            │
│                      ├── TcpClient (port 2009)               │
│                      └── TcpClient (port 2010)               │
└─────────────────────────────────────────────────────────────┘
```

起動時に開くのは対戦表示とコントロールの2つで、残る3種はコントロール画面からの IPC で開く。
ウィンドウの生成は `apps/electron/src/main.ts` の `createAppWindow` 1箇所に集約してあり、
`openDisplayWindow` / `openControlWindow` / `openManualWindow` / `openTournamentWindow` /
`openMapEditorWindow` はサイズなどの `WindowSpec` を渡すだけ。**個別に書くと preload の配線や
「既に開いていたら focus」のガードが片方だけ抜ける。**

| ウィンドウ | 開く契機 | `openWindows` のキー | サイズ |
|---|---|---|---|
| 対戦表示 | 起動時 | `display` | 1280×800 |
| コントロール | 起動時 (閉じるとアプリ終了) | `control` | 1280×800 |
| 手動操作 | スロットを `clientType='manual'` にすると `manual:openWindow` | `manual:0` / `manual:1` | 360×560 |
| 大会運営 | フッターの「大会運営」→ `tournament:openWindow` | `tournament` | 1440×900 |
| マップエディタ | マップ管理の「編集」「新規作成」→ `mapEditor:openWindow` | `mapEditor:<mapId>` / `mapEditor:new` | 720×640 |

マップエディタだけウィンドウをマップごとに分けるのは、room の対戦状態と無関係 (HTTP のみ) で
複数枚開いても困らないため。同じマップを指定した場合は既存ウィンドウを focus するだけで、
中身を勝手に差し替えない。**ブラウザ (`U15_MODE=web`) には `electronAPI` が無いので、
大会運営とマップエディタは別タブで開く** (`App.tsx` が分岐する)。

手動操作ウィンドウは COOL/HOT それぞれ独立していて、`ManualControls.tsx` の矢印キー操作
またはボタンで `manual_action` メッセージを送信する。

対戦表示ウィンドウの全画面化は、コントロール画面の `⛶` から `display:toggleFullscreen` IPC で行う。
全画面中は切り替え元のボタンが裏に隠れるため、`main.ts` の `enableFullscreenEscape` が
全ウィンドウの `before-input-event` を見て `ESC` (解除) と `F11` (切り替え) を受け付ける。

### Web サービスモード (U15_MODE=web)

```
ブラウザ (ロビー)
  → GET http://server:8765/         → Lobby.tsx 表示
  → WS  create_room                 → RoomManager が部屋生成
  → WS  join_room {roomId}          → 部屋に入室

RoomManager
  │  createRoom() → ServerManager(ports=[13042, 13043])
  │  createRoom() → ServerManager(ports=[13044, 13045])
  │  ...最大500並列 (ポートプール 13000-14999)
  └── 30分非アクティブで自動削除

各 ServerManager
  ├── TcpClient (動的ポート)
  └── TcpClient (動的ポート)

Python AI:  python player.py --host server --port 13042
```

---

## 2. ディレクトリ構成

```
U15-server-maizuru/
├── apps/
│   ├── backend/
│   │   └── src/
│   │       ├── index.ts            エントリポイント (U15_MODE 分岐)
│   │       ├── RoomManager.ts      部屋ライフサイクル管理
│   │       ├── programCatalog.ts   対戦用プログラムライブラリ (CRUD カタログ、全ルーム共通)
│   │       ├── blch.ts             .blch (Blockly CHaser のファイル) を読む。動かすのは program.js だけ
│   │       ├── jsRunnerPath.ts     起動役 (assets/js-runner/launcher.mjs、CHaser-League の写し) の場所
│   │       ├── programName.ts      プログラムのソースから名乗るプレイヤー名を読み取る
│   │       ├── playerName.ts       プレイヤー名の正規化。TCP 由来 (TcpClient) と
│   │       │                       ソース由来 (programName.ts) の両方がここを通る
│   │       ├── mapCatalog.ts       マップライブラリ (CRUD カタログ、全ルーム共通)。
│   │       │                       起動時に assets/map-library/ の既定マップを取り込む
│   │       ├── libTemplates.ts     既定ライブラリ (pyCHaser 等) を各ルームの libs/ に配置
│   │       ├── assets/
│   │       │   ├── lib-templates/  配置元テンプレート (ビルド時に dist へコピー)
│   │       │   └── map-library/    既定で同梱する過去大会マップ (mapCatalog.ts が取り込む)
│   │       ├── clients/
│   │       │   ├── ComClient.ts        内蔵 CPU (隣のアイテム以外はランダムに歩く)
│   │       │   ├── DemoClient.ts       デモ対戦用 CPU (慎重派 / 積極派)。周りしか見ず、隣の4マスに点数を付けて選ぶ
│   │       │   ├── ManualClient.ts     手動操作
│   │       │   ├── ProcessClient.ts    アップロードされたプログラムの子プロセス実行
│   │       │   └── blchProcess.ts      .blch の program.js を起動役 (assets/js-runner) で動かし、標準入出力を TCP の枠へ中継
│   │       ├── game/
│   │       │   ├── types.ts
│   │       │   ├── GameLogic.ts
│   │       │   ├── GameSystem.ts
│   │       │   ├── Game.ts
│   │       │   ├── ServerManager.ts    1ゲームを管理するコーディネーター (コンストラクタでポート番号ペアを受け取る)
│   │       │   ├── SlotManager.ts      クライアント接続・スロット管理
│   │       │   ├── MapManager.ts       マップ状態管理
│   │       │   ├── RoundController.ts  フェーズ・ゲーム制御
│   │       │   ├── roundResult.ts      1ゲームの結果から RoundResult を組み立てる
│   │       │   ├── processConfig.ts    CatalogEntry → ProcessConfig の変換 (libPath の規約はここだけ)
│   │       │   ├── localSettingsStore.ts  ローカルモードの唯一の room だけが使う設定の永続化
│   │       │   │                          (server/local-settings.json)
│   │       │   └── inlineMap.ts        InlineMapData ⇄ GameMap の相互変換
│   │       ├── catalog/
│   │       │   ├── durableJson.ts      JSON を壊さずに保存し、壊れていれば控え (.bak) から復旧する
│   │       │   └── JsonIndexStore.ts   「ディレクトリ + index.json」で永続化するカタログの土台
│   │       ├── log/
│   │       │   └── StableLog.ts        対戦ログ (openGameLog がゲームごとのファイルを開く。書けなくても対戦は止めない)
│   │       ├── participant/            参加アプリ (CHaser Client) との通信 (約束2)
│   │       │   ├── codeStore.ts        練習会の参加コードの発行・取り消し・保存 (server/participant-codes.json)
│   │       │   ├── ParticipantHub.ts   参加アプリ専用の WebSocket の入口 (/participant)。参加コードごとに1本
│   │       │   ├── AppClient.ts        スロット 'app'。参加アプリを1ゲームぶん呼び出し、1手ずつやり取りする
│   │       │   └── codeMessages.ts     運営画面からの participant_codes_* を処理する
│   │       ├── http/
│   │       │   ├── router.ts           入口。リソース別のハンドラへ振り分ける
│   │       │   ├── programs.ts         /api/programs
│   │       │   ├── maps.ts             /api/maps* (一覧・ランダム生成・保存・エクスポート)
│   │       │   ├── libs.ts             /api/libs, /api/upload/library
│   │       │   ├── music.ts            /api/music, /api/upload/music
│   │       │   ├── sounds.ts           /api/sounds, /api/upload/sounds/:key (SE の差し替えファイル)
│   │       │   ├── audioFiles.ts       音源フォルダの一覧と1ファイルの配信 (music.ts と sounds.ts で共用)
│   │       │   ├── static.ts           frontend/dist の静的配信 (SPA フォールバック付き)
│   │       │   └── paths.ts            ルーム・音源のディレクトリ規約
│   │       └── network/
│   │           ├── PortPool.ts             TCP ポートプール
│   │           ├── BaseClient.ts           全クライアント種別の基底 (Process/Tcp/Manual/Com)
│   │           ├── TcpClient.ts
│   │           ├── WsServer.ts             WebSocket サーバー。setRoomManager でルームマネージャを注入し、ソケット⇔ルームの紐付けを管理する薄いコーディネーター
│   │           ├── LobbyRouter.ts          ロビー系メッセージ (create/join/list/destroy_room) を処理
│   │           ├── GameMessageDispatch.ts  ルーム内ゲームメッセージを対応する ServerManager へディスパッチ
│   │           ├── TournamentMessageDispatch.ts  ルーム内の大会運営メッセージを転送
│   │           ├── operatorAccess.ts       運営の操作を受け付ける相手の判定 (運営 PC からの接続か)。§5 の「運営の操作を受け付ける相手」
│   │           ├── httpUtil.ts             http/router.ts と各ルートモジュールが共有する下ごしらえ
│   │           │                           (JSON 応答・multipart 受け)。router 側に置くと循環参照になる
│   │           └── localIp.ts               LAN から到達できる自分の IPv4 アドレス
│   │
│   ├── frontend/
│   │   ├── public/
│   │   │   └── favicon.ico      ブラウザのタブ用アイコン (icon.ico と同じ絵。dist の直下へコピーされる)
│   │   └── src/
│   │       ├── App.tsx             ?room=/?mode= に応じて画面を分岐
│   │       │                       (Lobby/Display/Control/Tournament/Manual/MapEditor/Replay)
│   │       ├── ui/                 画面共通の見た目 (tokens / Button / Card / Callout / Dialog /
│   │       │                       Field / Tabs / Splash)
│   │       ├── assets/
│   │       │   ├── Image/          テーマ別の盤面テクスチャ (Jewel / Light / Heavy / RPG / BCH)
│   │       │   └── Sound/          同梱の SE (server/sounds に同名を置くと差し替わる)
│   │       ├── components/
│   │       │   ├── Lobby.tsx           ロビー画面 (Web モード)
│   │       │   ├── DisplayMode.tsx     観戦画面。出す画面を決め、BGM と SE もその場面に合わせる
│   │       │   ├── StartupDialog.tsx
│   │       │   ├── MapLibraryDialog.tsx     マップライブラリの管理モーダル (追加・DL・編集・削除と観戦画面への手動プレビュー。対戦で使うマップの選択はしない)
│   │       │   ├── MapSourceSection.tsx     使うマップの選択 (ライブラリ/ランダム生成/エディタ) — マップ列にインライン展開
│   │       │   ├── ControlMode.tsx          ?mode=control のルート (コントロール窓)
│   │       │   ├── SettingDialog.tsx        設定ダイアログの枠。タブの中身は settings/ (表示/対戦/BGM/SE/環境)
│   │       │   ├── MapEditorDialog.tsx      Canvas ベースのマップ編集 (現在のマップを起点に編集し、適用/ライブラリ保存/ダウンロードを分離)
│   │       │   ├── mapEditor/               マップエディタの部品 (編集中のマップと道具の適用 editableMap.ts、道具の列 ToolRail.tsx)
│   │       │   ├── MapEditorMode.tsx        ?mode=mapEditor のルート。編集の中身は MapEditorDialog の
│   │       │   │                            MapEditorPanel を共用し、ここは窓としての枠だけを持つ
│   │       │   ├── MapThumbnail.tsx         マップの縮小プレビュー (マップ列・待機画面で使用。flip で第2ゲームの反転表示)
│   │       │   ├── MapPreview.tsx           これから戦うマップの枠つきプレビュー (待機画面・マップ列)
│   │       │   ├── LibraryBrowser.tsx       登録済みライブラリの検索つき一覧 (マップ/プログラムで共用)
│   │       │   ├── FileDropZone.tsx         ドラッグ&ドロップのアップロード枠
│   │       │   ├── FitArea.tsx              中身を親の空きいっぱいまで拡大・縮小して中央に置く入れ物 (観戦画面・大会の表)
│   │       │   ├── MainWindow.tsx      盤面・スコア・進行状況の表示 (対戦表示/コントロール共用)
│   │       │   ├── MultiLaneDisplay.tsx 並列実行中の分割画面。レーンの数だけ盤面を並べる (13-9)
│   │       │   ├── AnnouncementScreen.tsx 試合の合間に観戦画面へ出す運営アナウンス
│   │       │   ├── GameBoardCanvas.tsx 盤面描画 (演出の状態は lib/boardAnimation.ts、重ねるレイヤーは lib/boardLayers.ts)
│   │       │   ├── PlayerSidePanel.tsx 左右のスコアパネル (ゲームごとの明細と総合)
│   │       │   ├── BottomBar.tsx       フッター (場面の作業・リセット / 次の一手 / 大会運営・設定。大会運営中は入口だけ)
│   │       │   ├── tournament/        大会運営 (13章)
│   │       │   │   ├── TournamentMode.tsx  ?mode=tournament のルート
│   │       │   │   ├── board/              表を描く部品 (観戦画面と運営席で共用)
│   │       │   │   ├── panel/              運営パネル (今やること + 大会/進行/設定タブ)
│   │       │   │   ├── qualifier/          決勝進出者の確認と差し替え
│   │       │   │   └── editor/             大会データの作成・編集フォーム
│   │       │   ├── ManualMode.tsx      手動操作ウィンドウのルート
│   │       │   ├── ManualControls.tsx  手動操作の入力パネル (矢印キー/ボタン)
│   │       │   ├── ErrorBoundary.tsx   描画エラーを捕捉して各ウィンドウの落ちを防ぐ
│   │       │   └── ...
│   │       ├── hooks/
│   │       │   ├── useGameState.ts     WS 接続・roomId 引数・join_room 送信・ゲーム状態管理
│   │       │   ├── useLobby.ts         ロビー用 WS フック
│   │       │   ├── useWsConnection.ts  WS 接続の維持と再接続 (上の2つの土台)
│   │       │   ├── useGamePhaseSound.ts  場面の切り替わりとスコア変化の SE
│   │       │   ├── useSound.ts           SE の読込と再生 (同梱 + server/sounds での差し替え)
│   │       │   ├── useTextures.ts        テーマ別テクスチャの読込
│   │       │   ├── useCurrentMap.ts      今出ているマップの取得 (コントロール窓と観戦窓で共用)
│   │       │   ├── useMapCatalogPreview.ts  ライブラリの1件を room に紐付けずプレビューする
│   │       │   ├── useFitScale.ts        空き領域に合わせた表示倍率の算出 (FitArea の中身)
│   │       │   ├── useBgm.ts             場面に応じた BGM 再生
│   │       │   ├── useSceneTransition.ts 場面の切り替えに暗転を挟む (BGM のクロスフェードと同じ長さ)
│   │       │   ├── useStartCountdown.ts  ゲーム開始カウントダウンの表示制御
│   │       │   ├── useFrozenTournamentState.ts  結果確定の直後だけ tournamentState を凍結する
│   │       │   ├── useBoardLayout.ts     盤面のセルサイズ・サイドパネル幅・スコアバー寸法の導出
│   │       │   ├── useControlServerSync.ts  コントロール窓の設定をサーバーへ送る (接続直後の一度きりの送信を含む)
│   │       │   ├── useFitCorrection.ts   中身が高さに収まる最大の拡大率を二分探索で求める
│   │       │   └── ...
│   │       ├── lib/
│   │       │   ├── api.ts             バックエンドの HTTP API を叩く場所 (URL とレスポンスの形はここだけが知る)
│   │       │   ├── appMode.ts         URL のクエリから「どの画面を出すか」を読む + ウィンドウ/タブのタイトル
│   │       │   ├── boardDraw.ts       盤面 canvas の共通部品 (色・反転の式・テクスチャのフォールバック)
│   │       │   ├── boardLayers.ts     盤面に重ねるレイヤー (決着演出・ダーク幕・探索範囲)
│   │       │   ├── boardAnimation.ts  盤面の時間で進む演出 (歩行・ブロック出現・アイテム消滅・探索範囲・幕のワイプ・決着のインパクト) の状態
│   │       │   ├── panelDim.ts        サイドパネルの寸法計算
│   │       │   ├── roundRow.ts        2ゲーム制サイドパネルの明細1行の組み立て
│   │       │   ├── resultText.ts      決着理由・勝敗の文言
│   │       │   ├── decisiveEffect.ts   決着理由 → 盤面演出 (勝者の 👑・敗者の暗転・敗因バッジ/リング) の変換
│   │       │   ├── koryuDisplay.ts    得点の内訳をどちらのルールの式で見せるかの判定 (ruleSet + 予選/決勝)
│   │       │   ├── tournamentResult.ts 配信済みの状態だけから表彰台を求める純関数
│   │       │   ├── nativeDialog.ts    confirm/alert のあとに Electron のキーボード入力が
│   │       │   │                      戻らない問題を避けるための包み (main.ts の window:refocus)
│   │       │   └── ...
│   │       └── ...
│   │
│   └── electron/
│       ├── assets/
│       │   ├── icon.ico    Windows 版アイコン (ウィンドウ・タスクバー・インストーラー・exe で共用)
│       │   └── icon.icns   macOS 版アイコン (icon.ico から sips/iconutil で生成)
│       └── src/
│           ├── main.ts        バックエンド起動 → /api/default-room から roomId を取得 → 対戦表示/コントロール
│           │                  ウィンドウを開く。手動操作・大会運営・マップエディタの各ウィンドウは
│           │                  `*:openWindow` IPC で必要時に開く
│           ├── preload.ts     contextBridge で `window.electronAPI` を公開する
│           ├── electronApi.ts その API の型 (`ElectronAPI`)。preload と
│           │                  frontend/src/types/electron.d.ts の両方がこの1ファイルを参照する
│           │                  ため、片側だけの変更は型エラーになる
│           ├── backendProcess.ts バックエンドの起動・見張り・終了と、roomId の取得
│           ├── backendExit.ts バックエンドが勝手に落ちたとき、起動し直すか諦めるかの判断
│           └── killTree.ts    プロセスを木ごと落とす (3章)
│
├── packages/
│   └── ws-types/
│       └── src/
│           ├── protocol.ts       基本型・enum・共有の既定値 (依存なし)
│           ├── scoring.ts        舞鶴大会ルールの得点・勝敗判定の純関数と係数 (→ protocol)
│           ├── koryuScoring.ts   交流大会ルールの得点・勝敗判定 (→ protocol, scoring)
│           ├── tournamentDefinition.ts  大会データ (tournament.json) の型 (→ protocol)
│           ├── tournamentPairing.ts     シード配置・回戦名・予選リーグの振り分け (依存なし)
│           ├── tournamentMatch.ts       試合グラフの型と、勝敗・ポイントの計算 (→ protocol, scoring, Definition, Pairing)
│           ├── tournamentPayload.ts     配信する大会の状態と観戦画面の表示の型 (→ protocol, Definition, Match)
│           ├── tournamentState.ts       進行状態 (state.json) と運営の決定 (→ Match)
│           ├── tournamentFlow.ts        試合グラフを読む述語 (→ Definition, Match, Payload)
│           ├── messages.ts       WS メッセージ union (→ protocol, replay, tournamentPayload)
│           └── index.ts          re-export の集約点 (ここから値を import し返さないこと)
│
├── server/
│   ├── program-catalog/            プログラムライブラリ (CRUD カタログ、全ルーム共通)
│   ├── map-catalog/                マップライブラリ (CRUD カタログ、全ルーム共通)
│   ├── music/                      BGM ファイル (全ルーム共通)
│   ├── sounds/                     SE の差し替えファイル (全ルーム共通)
│   ├── tournament/<大会id>/        大会データと進行状態 (13-2。ルームには紐づけない)
│   ├── logs/                       対戦ログ (StableLog の既定の保存先。設定ダイアログ
│   │                               「環境」タブで変更できる)
│   ├── local-settings.json         ローカルモードの唯一の room の設定 (localSettingsStore.ts)
│   └── rooms/<roomId>/
│       ├── libs/cool/              pyCHaser 等の既定ライブラリ + カスタムライブラリ
│       └── libs/hot/
│
└── docs/
```

---

> 上記に加えて、大会運営機能のファイルがある (詳細は [13章](#13-大会運営-トーナメント--リーグ--予選リーグ--bot対戦予選)):
> `apps/backend/src/tournament/` (試合グラフ・永続化・オーケストレータ) /
> `apps/frontend/src/components/tournament/` + `lib/centeredBracketLayout.ts` (トーナメント表の座標計算) + `lib/bracketBlock.ts` (観戦画面の表の絞り込み) /
> `packages/ws-types/src/{protocol,scoring,tournament,tournamentFlow,messages}.ts` (共有型と純関数) /
> 実行時データは `server/tournament/<大会id>/`。

---

## 3. 開発環境のセットアップ

### 必要ツール

- Node.js v20+
- pnpm v8+
- Python 3.8+（クライアントプログラムのテスト用）

### セットアップ

```bash
# 依存関係インストール
pnpm install

# 共有型パッケージをビルド (必須)
pnpm --filter @u15/ws-types build

# 開発モード起動 (ローカルモード)
pnpm --filter @u15/electron dev
```

> **トラブルシューティング**: `pnpm install` で `[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: electron, esbuild...` という警告が出た場合、`electron` の実行バイナリ (`electron.exe`) がダウンロードされておらず `pnpm --filter @u15/electron dev` や E2E テストが動きません。`pnpm-workspace.yaml` の `allowBuilds` で `electron`/`esbuild` を許可済みですが、初回や pnpm のバージョンアップ後に再度出た場合は `pnpm approve-builds --all` を実行してください。

### 残るプロセス (dev の終了処理)

dev で立ち上がるのは3つのサーバー的プロセスで、**実体は孫の位置にいる**:

```
node dev.js
├── vite                       … 5173 (esbuild を子に持つ)
└── electron
    └── node tsx/cli.cjs
        └── node backend       … 8765 (対戦プログラムを子に持つ)
```

Windows には POSIX のプロセスグループが無く、`child.kill()` は指定した PID しか殺さない。
そのため直接の子だけを kill すると Vite やバックエンドが生き残り、ポートを握ったままになる。
この状態で次に dev すると、新しいバックエンドは 8765 を取れず画面は**前回の**ゴーストに
つながる (前の対戦状態が見える・変更が反映されない) ため、原因が非常に分かりにくい。

対策は2つ:

- **`killTree()` (`apps/electron/src/killTree.ts`) で木ごと落とす。** Ctrl+C・コントロール
  画面を閉じた場合・E2E の後始末のすべてがこれを通る (`dev.js` / `backendProcess.ts` の `stopBackend` /
  `test-e2e.mjs`)。Windows は `taskkill /T /F`、POSIX はプロセスグループへのシグナル
  (`process.kill(-pid, ...)`)。POSIX でこれが届くのは、backend を起動する
  `spawn()` (`backendProcess.ts`) に `detached: true` を渡してプロセスグループ長にしているため
  (対戦プログラム側の `spawn()` (`ProcessClient.ts`) は detached にせず backend と同じ
  グループに留めることで、backend を kill すると一緒に落ちるようにしている)。
- **起動前にポートを点検する。** 5173 / 8765 が既に使われていたら、黙って壊れた状態で
  立ち上がらず、掃除のコマンドを表示して止まる (`dev.js` の `preflight`)。

`dev.js` が Vite を pnpm 経由ではなく直接起動しているのも同じ理由 (pnpm/cmd を挟むと
実体が3階層下に来る)。**新しい子プロセスを足すときは、必ず `killTree` の対象に入れること。**

### バックエンドが落ちたとき・二重に起動したとき

バックエンドが予期せず終了すると、`backendProcess.ts` が起動し直してコントロール画面に案内を出す。
60秒以内に3回起動し直しても落ちるとき (`decideOnBackendExit`) と、8765 が使われているとき
(終了コード `EXIT_PORT_IN_USE`。`index.ts` と `backendExit.ts` で同じ値にする) は、理由を出して終了する。
起動できるアプリは1つだけで、2つ目を起動すると既にある窓が前に出る。

### 環境変数

| 変数 | デフォルト | 説明 |
|---|---|---|
| `U15_MODE` | `local` | `local` = Electron向け1ルーム自動生成 / `web` = マルチルームサービス |
| `PORT` | `8765` | バックエンド HTTP/WS サーバーのポート |
| `NODE_ENV` | `development` | `production` にすると frontend/dist を静的配信 |
| `VITE_WS_URL` | `ws://hostname:8765` | フロントエンドの WS 接続先 (自動検出) |
| `U15_PYTHON_EXE` | (未設定) | 対戦プログラムを動かす Python の実行ファイル。配布版で `backendProcess.ts` が同梱 Python を指してセットする (9章)。未設定なら PATH 上の `python` |

---

## 4. 各パッケージの役割

### `@u15/ws-types` (packages/ws-types)

**バックエンドとフロントエンドが共有する型定義の唯一の場所。**

```typescript
// ゲームの状態・結果を表す型
enum MapObject, Winner, Reason
interface GameStateSnapshot, TurnStartPayload, ScoreData, GameEndPayload
interface RoundResult, ServerStatusPayload, ClientStatusPayload
type ServerPhase, ClientType, ClientState

// プログラム/マップの各ライブラリ (カタログ) を表す型
interface CatalogEntry { id, displayName, programPath, programType, runtimeCommand, uploadedAt, demoEnabled, declaredName? }
interface MapCatalogEntry { id, displayName, mapPath, uploadedAt, size, turn, blockCount, itemCount }
interface MapParams { itemNum, blockNum, turnNum, mirror, size? }
interface InlineMapData { field, size, turn, teamFirstPoint }
type MapSourceKind = 'random' | 'catalog' | 'editor'
interface MapSourceInfo { kind, catalogId?, displayName? }   // ServerStatusPayload.mapSource

// ルーム / ロビーを表す型
interface RoomSummary { id, phase, ports, createdAt }
type LobbyMessage =
  | { type: 'room_created'; payload: { roomId, ports } }
  | { type: 'room_joined';  payload: { roomId, ports } }
  | { type: 'room_list';    payload: { rooms: RoomSummary[] } }
  | { type: 'error';        payload: { message } }

// フロントエンド → バックエンド (ゲーム操作 + ロビー操作)
type FrontendMessage =
  | { type: 'set_client'; payload: { slot, clientType, catalogId?, appConfig? } }
  | { type: 'delete_program'; payload: { slot } }
  | { type: 'request_start' } | { type: 'request_reset' }
  | { type: 'load_map'; payload: { catalogId } }
  | { type: 'set_map_params'; payload: MapParams }
  | { type: 'load_map_data'; payload: InlineMapData }
  | { type: 'preview_map'; payload: { mapId } }
  | { type: 'set_double_mode' | 'set_repeat_mode' | 'set_demo_mode' | 'set_dark_mode'; payload: { enabled } }
  | { type: 'set_display_prefs'; payload: Partial<DisplayPrefs> }
  | { type: 'set_turn_delay' | 'set_tcp_timeout'; payload: { ms } }
  | { type: 'set_ports'; payload: { ports } }
  | { type: 'set_log_dir'; payload: { dir } }
  | { type: 'set_python_command'; payload: { command } }
  | { type: 'request_next_round' } | { type: 'request_repeat' }
  | { type: 'manual_action'; payload: { slot, action, rote } }
  | { type: 'create_room' }
  | { type: 'join_room'; payload: { roomId } }
  | { type: 'list_rooms' }
  | { type: 'destroy_room' }
```

大会運営の型と純関数は `tournament*.ts` (定義・組み合わせ・試合・配信・進行状態の5ファイル) と `tournamentFlow.ts` にある (13章)。

```typescript
// 大会データ (tournament.json)。stage は format で判別する共用体
interface TournamentDefinition { formatVersion, id, name, ruleSet?, match, stage, participants, bracket?, schedule? }
interface MatchRules { doubleMode }
type StageRules =
  | { format: 'single-elimination'; map; thirdPlaceMatch }
  | { format: 'league';             map; league }
  | { format: 'group-then-bracket'; map; thirdPlaceMatch; league; groupCount; advancePerGroup;
                                    qualifyingDoubleMode; groupScheduleMode }
  | { format: 'bot-then-bracket';   map; thirdPlaceMatch; bot; advanceCount; qualifyingDoubleMode }

// 進行状態 (state.json)
interface TournamentState { tournamentId, startedAt, matches, programs, decisions, updatedAt }
interface OperatorDecisions { stageMaps, matchMaps, qualifiers, exclusions, qualifiersConfirmed }

// 観戦画面の表示 (tournamentPayload.ts)。運営が選ぶ3つの軸は 13章「観戦画面に何を出すか」
type TournamentDisplayView / TournamentBracketView / TournamentGroupView
displayViewAvailable / isListDisplayView / isTableDisplayView

// 試合グラフを読む述語 (tournamentFlow.ts)
nextReadyMatch / nextReadyMatches / isKnockoutMatch / groupStageCount / isGroupStageDone
blockedByQualifiers / nextOperatorAction / canRunInSideLane / armedLaneMatchIds
```

**形式ごとに意味を持つ設定が違うので `StageRules` は判別共用体にしてある。** 平坦な設定袋に
すると「この項目はこの形式のときだけ意味がある」という約束がコメントにしか無くなる。
利用側は `hasThirdPlaceMatch` / `leagueRulesOf` / `botRulesOf` / `advancePerGroupOf` で取り出す。

### `@u15/backend` (apps/backend)

**PortPool** — TCP ポートプール

```typescript
class PortPool {
  alloc(): number | null   // プールから1ポートを確保 (なければ null)
  release(port: number): void
}
```

**RoomManager** — 部屋のライフサイクル管理

```typescript
class RoomManager {
  constructor(webPortRange?: [number, number])  // 未指定 = ローカルモード
  createRoom(id?: string, fixedPorts?: [number, number]): Room | null
  getRoom(id: string): Room | undefined
  listRooms(): RoomSummary[]
  destroyRoom(id: string): void
  touchRoom(id: string): void  // 最終アクティブ時刻を更新
  shutdown(): void             // 全部屋を閉じてタイマーを停止

  // WsServer が設定するコールバック
  onRoomStatus?:    (roomId, payload) => void
  onRoomSession?:   (roomId, session, names) => void
  onManualClient?:  (roomId, mc) => void
  onRoomDestroyed?: (roomId) => void
}
```

**ServerManager** — 1つのゲームを管理するコーディネーター

内部状態は3つのクラスに分割されており、ServerManager 自体はそれらを束ねて `setClientType` / `requestStart` / `requestReset` などの薄い外部向け API を提供する。

| クラス | 責務 |
|---|---|
| `SlotManager` | スロットごとのクライアント接続 (Process/Tcp/Manual/Com) のライフサイクル管理。`setClientType` / `deleteProgram` / `startListening` / `setPorts` など |
| `MapManager` | マップ状態と**選択中のソース** (`random` / `catalog` / `editor`) の保持。`loadFromCatalog` / `setMapParams` / `loadInlineData` / `refreshForNewGame` / `getCurrentMapData` |
| `RoundController` | フェーズ (`setup`/`playing`/`finished`)・2ゲーム制のゲーム進行・デモ/リピートモード・ターン表示待機時間 |

```typescript
// ポートはコンストラクタで指定する (省略時は [2009, 2010])
constructor(ports: [number, number] = [2009, 2010])

// 部屋削除時の安全なクリーンアップ (TCP を閉じるだけ、再起動しない)
shutdown(): void
```

デモモード (`setDemoMode`) は、全スロットが ready になった時点で自動的に `requestStart` を、
2ゲーム制の第1ゲーム終了時に自動的に `requestNextRound` を、リピートモード併用時は最終ゲーム終了時に
自動的に `requestRepeat` を発行する (`DemoDelaysMs` で各ステップの待機時間を調整可能)。
ログ保存先 (`setLogDir`) と Python 実行コマンド (`setPythonCommand`) の上書きは、
`U15_MODE=local` のときのみ有効になる。Web モードではリモートのクライアントがサーバー上の
任意パスへの書き込みや任意コマンドの実行経路に触れないよう、常に無視される。

ポート変更 (`setPorts`) も同じ理由で `U15_MODE=local` 限定 (Web モードは `RoomManager` の
`PortPool` が部屋ごとにポートを管理しており、任意ポートへの変更が他部屋との衝突を招く)。
`SlotManager.setPorts` は実際に値が変わったスロットだけを切断・再 listen するため、
未変更のスロットや変化のない値を渡した呼び出しは接続中のクライアントに影響しない。

ゲームを始める前に相手が切れたスロットは `waiting` に戻る (`handleLostBeforeStart`)。`tcp` は
待ち受けをやり直してつなぎ直しを待ち、`process` は起動し直さずに理由を `error` に出す。
始めたあと (`SlotInfo.started`) の切断は対戦の結果 (`FOULED`) として扱う。

ローカルモードの唯一の room だけ `persistSettings` を true で作られ
(`RoomManager.createRoom` の第3引数)、表示・BGM/SE・対戦ルール・合間アナウンスの文面を
`localSettingsStore.ts` 経由で `server/local-settings.json` に保存し、起動時に読み込む。
アナウンスは**文面だけ**を保存する — 表示状態まで復元すると、起動直後に前回の休憩の
案内が観戦画面へ出てしまう。
Web モードの room は対戦のたびに作られては消えるため対象外。

**WsServer** — ルーム対応の WebSocket サーバー

ソケット⇔ルームの紐付け (`socketToRoom` / `roomSockets`) とブロードキャストを WsServer 自身が保持し、実際のメッセージ処理は2つのクラスに委譲する薄いコーディネーター。

```typescript
class WsServer {
  constructor(port: number)
  setRoomManager(rm: RoomManager): void   // 起動後に呼ぶ (LobbyRouter/GameMessageDispatch もここで生成)
  setTournament(t: TournamentOrchestrator): void  // 大会運営を配線する (setRoomManager との順序は問わない)
  broadcastToRoom(roomId, msg: WsMessage): void
  broadcastAll(msg: WsMessage | LobbyMessage): void
  attachRoom(roomId, session, playerNames): void  // セッション開始時
  close(): Promise<void>
}
```

| クラス | 責務 |
|---|---|
| `LobbyRouter` | `create_room` / `join_room` / `list_rooms` / `destroy_room` を処理。該当しなければ `false` を返す |
| `GameMessageDispatch` | ルーム内専用メッセージ (`set_client` / `request_start` / `manual_action` など) を対応する `ServerManager` に dispatch |

接続時の動作:
- 全クライアントに `room_list` を即送信
- `join_room` 受信 → ソケットをルームに紐付け → キャッシュ済みの `server_status` を送信 → `room_joined` を送信
- ゲームメッセージ → `socketToRoom` でルームを特定 → `GameMessageDispatch` がそのルームの `ServerManager` に dispatch

### `@u15/frontend` (apps/frontend)

**モード分岐 (App.tsx)**

```typescript
export default function App() {
  const { roomId, mode, slot, mapId } = readAppLocation(window.location.search);

  if (!roomId) return <Lobby wsUrl={WS_URL} />;   // room 指定なし = ロビー (Web モード)

  switch (mode) {
    case 'display':    return <DisplayMode ... />;
    case 'manual':     return <ManualMode slot={slot} ... />;
    case 'tournament': return <TournamentMode ... />;
    case 'mapEditor':  return <MapEditorMode mapId={mapId} ... />;
    case 'replay':     return <ReplayMode ... />;
    case 'control':    return <ControlMode ... />;
  }
}
```

クエリの解釈は `lib/appMode.ts` の `readAppLocation` に閉じている (`mode` の既定値は
`display`)。**`mode` の語彙は3箇所で揃える**こと — Electron 側の `WindowMode`
(`apps/electron/src/main.ts`)、`AppMode` (`appMode.ts`)、`url().includes('mode=...')` で
ウィンドウを特定している E2E (`apps/electron/test-e2e.mjs`)。

**Lobby** — ロビー画面 (Web モード専用)

- WS 接続時に `list_rooms` を送信し `room_list` を表示
- 「新しいルームを作成」→ `create_room` → `room_created` → `?room=xxx&mode=control` へリダイレクト
- 「観戦」→ `?room=xxx&mode=display` へリダイレクト

**useGameState(wsUrl, roomId)**

```typescript
// 接続後に join_room を自動送信
ws.onopen = () => {
  setIsConnected(true);
  ws.send(JSON.stringify({ type: 'join_room', payload: { roomId } }));
};
```

---

## 5. WebSocket / HTTP プロトコル

### 運営の操作を受け付ける相手

8765 は会場の LAN に開いている (観戦画面を別の PC で開くため) ので、参加者の PC からも届く。
運営の画面 (Electron の窓) はすべて運営 PC 自身から `127.0.0.1` / `localhost` で繋ぐので、
**接続元が運営 PC のときだけ運営の操作を受け付ける** (`network/operatorAccess.ts`)。

- 運営 PC とみなすのは、接続元がループバックかこの PC の NIC のアドレスで、かつ `Origin` が無いか
  運営の画面のもの (`file://` / `null` / `localhost` / この PC のアドレス) のとき。`Origin` を見るのは、
  運営 PC のブラウザで開いたよそのサイトが `localhost:8765` へ送ってくるのを断るため
- 判定は WS の接続ごと (`WsServer.operators`) と HTTP のリクエストごと。どのハンドラへ渡すかより前に行う

| | ローカルモード | Web サービスモード |
|---|---|---|
| WS: `join_room` / `list_rooms` | 誰でも | 誰でも |
| WS: 部屋の操作 (`set_client`・開始・大会運営など) | 運営 PC だけ | 誰でも |
| WS: `participant_codes_*`、`set_client` の `app` | 運営 PC だけ | 運営 PC だけ |
| HTTP: GET | 誰でも | 誰でも |
| HTTP: 書き換え (POST / PATCH / DELETE) | 運営 PC だけ | マップ (`/api/maps*`) は誰でも、それ以外は運営 PC だけ |

運営 PC 以外からの `participant_codes_request` は、断らずに黙って捨てる (観戦画面も繋いだ直後に送るため)。
観戦の接続へ送る `server_status` からは `appCode` (参加コード) を抜く (`forSpectator`)。

### WebSocket (port 8765)

**フロントエンド → バックエンド (FrontendMessage)**

| メッセージ | ペイロード | 説明 |
|---|---|---|
| `create_room` | — | 新しいルームを作成 (Web モード) |
| `join_room` | `{roomId}` | ルームに参加 (全モード必須) |
| `list_rooms` | — | ルーム一覧を要求 |
| `destroy_room` | — | 参加中のルームを削除 |
| `set_client` | `{slot, clientType, catalogId?, appConfig?}` | クライアント種別設定。`process` のときは `catalogId` (プログラムライブラリの ID) で指し、起動の中身はサーバーがライブラリから組み立てる (`ServerManager.setClientChoice`)。`app` のときは `appConfig.code` (参加コード) |
| `participant_codes_request` | — | 参加コードの一覧を要求 (`participant_codes` が返る) |
| `participant_codes_issue` | `{names}` | 名前ごとに参加コードを発行 (練習会用) |
| `participant_codes_revoke` | `{code}` | 取り消し (練習会のコードだけ)。繋がっていれば切断 |
| `delete_program` | `{slot}` | プログラム削除 |
| `request_start` | — | ゲーム開始 |
| `request_reset` | — | リセット |
| `set_double_mode` | `{enabled}` | 2ゲーム制 ON/OFF |
| `set_repeat_mode` | `{enabled}` | リピートモード ON/OFF (setup フェーズのみ変更可) |
| `set_demo_mode` | `{enabled}` | デモモード (無人自動進行) ON/OFF (setup フェーズのみ変更可) |
| `set_dark_mode` | `{enabled}` | 対戦表示のダークモード ON/OFF |
| `set_display_prefs` | `Partial<DisplayPrefs>` | 観戦画面の表示・音設定 (テーマ / BGM / ミュート / ダーク幕の濃さ / スコア表示モード) の部分更新 |
| `set_turn_delay` | `{ms}` | ターン表示待機時間 |
| `set_tcp_timeout` | `{ms}` | TCP クライアントの応答タイムアウト |
| `set_ports` | `{ports: [number, number]}` | COOL/HOT の待ち受けポート変更 (ローカルモードかつ setup フェーズのみ有効、それ以外は無視) |
| `set_log_dir` | `{dir}` | ログ保存先 (ローカルモードのみ有効) |
| `set_python_command` | `{command}` | Python 実行コマンドの上書き (ローカルモードのみ有効) |
| `request_next_round` | — | 2ゲーム制: 次ゲームの準備 (先後を入れ替えて再接続待ちにする) |
| `request_repeat` | — | 最終ゲーム終了後、接続 (type) を維持したまま先後を入れ替えて再戦準備する |
| `manual_action` | `{slot, action, rote}` | 手動操作 |
| `load_map` | `{catalogId}` | マップライブラリのエントリを選択 (パスの解決はサーバー側) |
| `set_map_params` | `{...}` | ランダム生成に切り替え、パラメータを記憶して生成 |
| `load_map_data` | `{...}` | マップデータ直接送信 (エディタ由来) |
| `preview_map` | `{mapId}` | マップ管理からの手動プレビュー。対戦設定は変えず観戦画面の表示だけ差し替える (`null` で解除、`request_start` で自動解除) |
| `set_announcement` | `Partial<AnnouncementState>` | 試合の合間に観戦画面へ出す運営アナウンス。文面 (`title`/`body`) と表示 (`visible`) を別々に送れる。文面だけ `local-settings.json` に永続化し、`visible` は `armMatch` / `request_start` で自動的に落ちる |

| `replay_load` | `{file}` | 保存されたゲームを開き、観戦画面にそのゲームの盤面を流し始める (止めた状態・頭から)。対戦中は `error` で断る |
| `replay_play` / `replay_pause` | — | 再生 / 一時停止 (最後まで見たあとの再生は頭から) |
| `replay_step` | `{delta}` | `delta` 手ぶん動く (負でコマ戻し)。再生中なら止まる |
| `replay_seek` | `{index}` | 何コマ目へ飛ぶか (範囲外は両端へ丸める) |
| `replay_set_speed` | `{speed}` | `REPLAY_SPEEDS` (0.25 / 0.5 / 1 / 2 / 4) のどれか。それ以外は無視 |
| `replay_close` | — | リプレイを閉じて観戦画面を元の場面へ戻す |

> **重要**: ゲームメッセージはルームに `join_room` してから有効になります。未入室のソケットからのメッセージは無視されます。

**バックエンド → フロントエンド**

ロビー向け (LobbyMessage):

| メッセージ | ペイロード | 説明 |
|---|---|---|
| `room_list` | `{rooms: RoomSummary[]}` | 接続時と変更時に全クライアントへブロードキャスト |
| `room_created` | `{roomId, ports}` | create_room 発行者に返す |
| `room_joined` | `{roomId, ports}` | join_room 発行者に返す |
| `error` | `{message}` | エラー通知 |

ゲーム向け (WsMessage、ルーム内のソケットのみ):

| メッセージ | ペイロード | 説明 |
|---|---|---|
| `server_status` | `ServerStatusPayload` | フェーズ・クライアント状態 |
| `game_state` | `GameStateSnapshot` | ボード全体の状態 |
| `turn_start` | `{turn, player}` | ターン開始通知 |
| `score_update` | `{teamScore, leaveItems}` | スコア更新 |
| `game_end` | `{winner, reason, finalScore, playerNames}` | ゲーム終了 |
| `manual_request` | `{slot, aroundData}` | 手動操作入力待ち |
| `replay_state` | `ReplayStatePayload` | ルームがいま再生しているリプレイの状態 (`active` / `index` / `last` / `playing` / `speed` / `sound`)。`active:false` で閉じた合図 |

### 参加アプリの入口 (`/participant`)

参加アプリ (CHaser Client) は `ws://<IP>:8765/participant` に繋ぐ。観戦・運営の入口 (`/`) とは
別の `WebSocketServer` (`participant/ParticipantHub.ts`) で、`@u15/ws-types` の `participant.ts`
(約束2) のメッセージだけを受け付ける。`WsServer` が http の `upgrade` をパスで振り分ける。

- 最初に `hello` (通信の版・参加コード) を送らせ、`welcome` か `rejected` (版が違う・コードが違う・すでに接続中) を返す
- 1ゲームの流れは `call` → `ready` → `locked` → (`turn` → `command` → `response` → `command` → `response`) の繰り返し → `result`。
  `participant.ts` の冒頭に書いてある
- 送ってよいメッセージの数は「サーバーが送った数 + 少し」まで (毎秒の上限にすると、ターンの表示時間 0 の対戦で正しい参加アプリが切られる)
- 参加コードの置き場所は2つ。受け付けるのはその和 (`ParticipantHub.entries`)
  - **大会の参加者のコード**: 大会データの参加者の行 (`ParticipantDef.code`)。参加アプリで繋ぐ参加者
    (`needsParticipantCode`) に、大会を取り込むとき (作成画面の保存・ファイルの読み込み) サーバーが付ける
    (`tournament/participantCodes.ts`)。**運営を始める前の大会のぶんも受け付ける**
    (`TournamentOrchestrator.participantCodes` が保存してある大会の定義を読む)。受付で紙を配った
    その場で繋がるかを確かめられるようにするため。繋がるだけで、試合で呼び出すのは運営中の大会だけ
  - **練習会のコード**: 大会を組まないときに名前で発行する。`server/participant-codes.json`
    (`participant/codeStore.ts`)。コントロール画面の「参加コード (練習会)...」が発行・取り消しする
- 参加者の行に持つのは、参加者とコードの対応をずらさないため。参加者を消せばコードも消え、
  足した人には新しく付き、大会 ID や名前を変えてもついてくる。別名保存では作成画面がコードを捨て、
  保存先で新しく付く (複製と元の大会で同じコードにしない)。運営開始のとき、運営中の別の大会や
  練習会のコードと重なれば断る
- 運営 PC 以外への HTTP の応答 (`GET /api/tournament/:id` の定義、`export?format=bundle.zip`) からは
  コードを抜く (`withoutParticipantCodes`)。GET は誰でも通るため。配信ペイロード
  (`ResolvedParticipant`) と結果の書き出しには最初から載せない

印刷する紙の QR は参加の案内のリンク `chaser-client://join?address=…&code=…` (`participantJoinLink`)。
参加アプリはこのスキームを OS に登録して開く。

`participant.ts` は他のファイルを import しない。参加アプリはこのファイルをそのまま写し、写したコミットを記録する。

### HTTP API (port 8765)

| エンドポイント | メソッド | 説明 |
|---|---|---|
| `/api/default-room` | GET | ローカルモード用: `{roomId: "local", ports: [2009, 2010]}` を返す |
| `/api/display-prefs?room=<id>` | GET | 指定ルームの表示設定 (今はテーマのみ)。**WS を持たない画面のための HTTP 経路** — マップエディタウィンドウは room の対戦状態と無関係にしてあるので、テーマだけをここで一度取りに行く |
| `/api/programs` | POST | プログラムライブラリへの新規アップロード (.py/.exe/.blch) — 全ルーム共通、`programCatalog.ts`。起動のしかたは拡張子で決まる (`launchOf`)。動かせない .blch は 400 |
| `/api/programs` | GET | プログラムライブラリの一覧 (`CatalogEntry[]`) |
| `/api/programs/:id` | PATCH | デモ対象フラグの更新 (`{demoEnabled: boolean}`) |
| `/api/programs/:id` | DELETE | プログラムライブラリからの削除 |
| `/api/upload/library?slot=0\|1&room=<id>` | POST | カスタムライブラリ (.py) アップロード |
| `/api/libs?slot=0\|1&room=<id>` | GET | アップロード済みライブラリ一覧 |
| `/api/libs/:filename?slot=0\|1&room=<id>` | DELETE | ライブラリ削除 |
| `/api/maps` | POST | マップライブラリへの新規アップロード (.map) — 全ルーム共通、`mapCatalog.ts` |
| `/api/maps` | GET | マップライブラリの一覧 (`MapCatalogEntry[]`) |
| `/api/maps/:id` | GET | ライブラリ内のマップ1件を room に紐付けず返す (`{data: InlineMapData, displayName}`)。大会 standby のプレビュー・マップ管理のプレビューに使う |
| `/api/maps/:id` | DELETE | マップライブラリからの削除 |
| `/api/maps/:id/download` | GET | ライブラリ内マップのダウンロード (Content-Disposition 付き) |
| `/api/maps/current?room=<id>` | GET | 指定ルームの現在のマップ (`InlineMapData`)。エディタ起点・現在マップ表示に使用 |
| `/api/maps/random` | POST | ステートレスなランダムマップ生成 (`MapParams` → `InlineMapData`)。`GameSystem.createRandomMap` を直接呼ぶだけでどの部屋にも影響しない |
| `/api/maps/save-inline` | POST | 今出ているマップ (`InlineMapData`) をライブラリへ保存。ランダム生成・エディタのどちらからも使う |
| `/api/maps/export` | POST | 今出ているマップをライブラリに残さずそのままダウンロード |
| `/api/upload/music` | POST | BGM (.mp3/.wav) アップロード — 全ルーム共通 (`server/music/`) |
| `/api/music` | GET | 利用可能な BGM ファイル名の一覧 |
| `/api/music/:filename` | GET | BGM の再生用ストリーム |
| `/api/music/:filename` | DELETE | BGM ライブラリから削除。存在しないファイルへの DELETE も 204 (べき等) |
| `/api/sounds` | GET | `server/sounds/` に在る差し替え用 SE のファイル名の一覧。無ければ空配列 |
| `/api/sounds/:filename` | GET | 差し替え用 SE の再生用ストリーム |
| `/api/upload/sounds/:key` | POST | SE (.mp3/.wav) の差し替えアップロード。`key` は `SoundKey` のいずれか。保存ファイル名は `key + 拡張子` に強制され、同じ key の別拡張子ファイルは削除される |
| `/api/sounds/:filename` | DELETE | 差し替えファイルを削除し、同梱の音に戻す。存在しないファイルへの DELETE も 204 (べき等) |
| `/api/replays` | GET | 保存されたリプレイの要約 (`ReplayListItem[]`、新しい順・最大200件)。壊れたファイルは黙って飛ばす |
| `/api/replays/:file` | GET / DELETE | リプレイ本体 (`ReplayRecord`) / 1件の削除 (`{deleted}`)。名前は `REPLAY_FILE_PATTERN` に合うものだけ通す (パスの組み立てに使うため) |
| `/api/replays` | DELETE | すべて削除 (`{deleted}`)。パターンに合うファイルだけ消し、他のファイルには触らない |

カスタムライブラリは `server/rooms/<roomId>/libs/cool/` 等にルーム別に保存されます。プログラム・マップ・BGM・SE は `server/program-catalog/` / `server/map-catalog/` / `server/music/` / `server/sounds/` にルームを跨いで共通保存されます。

SE の実体は `apps/frontend/src/assets/Sound/` に同梱し、`server/sounds/` は**差し替え用**です。同名 (拡張子は問わない) が置かれていれば同梱分より優先されます。BGM (`music.ts`) が「自由な名前で蓄積して選ぶ」構造なのに対し、SE は場面ごとに名前 (`SoundKey`、`packages/ws-types` の `SOUND_KEYS` が単一情報源) が決まっていて選ぶ余地がないため、アップロードは「この場面キーを差し替える」1本のみで、保存名は常にサーバー側で場面キーへ強制する。設定ダイアログの SE タブから場面ごとにアップロード/削除できるほか、`server/sounds/` へ利用者が直接ファイルを置く (正規名にリネームして) こともできる。

BGM も同梱している (`apps/backend/src/assets/default-music/`)。起動時に `seedDefaultMusicLibrary` (`musicLibrary.ts`) が `server/music/` へ複製し、**複製済みの曲名を marker (`.default-music-seeded.json`) に記録して、利用者が削除した曲を次回起動で復活させない** (`seedDefaultMapLibrary` と同じ仕組み — `catalog/seedOnce.ts`)。同名のファイルが既にあれば上書きしない。場面ごとの既定の割り当ては `DEFAULT_DISPLAY_PREFS` が持ち、保存済みの設定があればそちらが優先される。曲の出典とライセンスはリポジトリ直下の `CREDITS.md` に記録する。

**同梱の音は音量の基準をそろえてある。** BGM は統合ラウドネス **-17 LUFS** (ITU-R BS.1770)、SE は鳴っている区間のラウドネスが **-12 LUFS** (1秒ごとのカウントダウンとアイテム取得は頻繁に鳴るので -15 LUFS) で、SE が BGM より約 5dB 前に出る。**素の RMS では揃わない** — 低音の多い曲 (`peace-at-last`) は素の RMS だと他と同程度に見えても聴感では約 7dB 小さかった。足すときも LUFS で測ること (ピークの天井は -1dBFS、mp3 化で数 dB 超えることがあるので、リミッターを掛けた曲は天井を -3dBFS に下げて、デコード後のピークで確かめる)。場面ごとの音量スライダーは、この基準から外れる場面だけの微調整に使う。

**`server/music/` と `server/sounds/` はどちらも空でありえます。** そのとき一覧は空配列を返し、BGM は無音、SE は同梱分が鳴ります。音源の有無で画面や進行が変わってはいけません。

---

## 6. TCP クライアントプロトコル

Python AI プログラムはサーバーに TCP 接続して以下のプロトコルでゲームを行います。**ローカルモードでも Web サービスモードでも同一プロトコルです。** 異なるのは接続先ポート番号のみです。

### 接続

```
Client → Server: "[プレイヤー名]\r\n"
```

### ターンプロトコル (1ターン = 3フェーズ)

**フェーズ 1: GetReady**
```
Server → "@ \r\n"
Client → "gr\r\n"
```

**フェーズ 2: Method**
```
Server → "[ConnectStatus][9マスのMapObject値]\r\n"
Client → "[action][rote]\r\n"  例: "wr\r\n" (WALK RIGHT)
```

**フェーズ 3: EndSharp**
```
Server → "[更新後のAroundData]\r\n"
Client → "#\r\n"
```

#### AroundData がどの範囲を指すか

**フェーズ 2 の AroundData は常に自機中心の 3x3**。この時点ではまだクライアントの行動を
受け取っていないため、原理的に行動依存にできない (`Game.ts` の `aroundBefore`)。

**フェーズ 3 の AroundData だけが行動依存** (`Game.ts` の `aroundAfter` / `getAroundData(state, team, method)`)。
範囲は `GameLogic.getScanCells()` が決める:

| 行動 | 9マスの範囲 |
|---|---|
| WALK / PUT | 自機中心の 3x3 (row-major) |
| LOOK | 指定方向に2マス離れた地点を中心とする 3x3 (= 距離1〜3の帯、row-major) |
| SEARCH | 指定方向の直線9マス (距離1〜9)。index 0 が最も近い |

Python ライブラリ側では `get_ready()` の戻り値がフェーズ2、`walk()`/`look()`/`search()`/`put()` の
戻り値がフェーズ3にあたる。つまり **LOOK/SEARCH の結果は行動関数の戻り値でしか受け取れない**。
同梱サンプルボットは行動関数の戻り値を捨てているため、この点は `pyCHaser.py` の docstring で明示している。

ワイヤ形式は「1桁の ConnectStatus + 9桁の値」で固定。LOOK/SEARCH も9マスなので形式の変更は不要。

#### 9マスの「値」— 相手プレイヤーは TARGET

各マスの値は `MapObject` (`NOTHING=0` / `TARGET=1` / `BLOCK=2` / `ITEM=3`)。盤外は `BLOCK` 扱い。

**問い合わせたマスに相手プレイヤーがいる場合は、盤面の値より優先して `TARGET`(1) を返す**
(`GameLogic.getAroundData`)。本家 Qt 版の `GameBoard::FieldAccess` と同じ挙動で、選手のボットが
`look()` / `search()` で相手を発見する唯一の手段になる。上表のどの範囲でも、また `get_ready()` /
`walk()` / `put()` でも同様に効く。

一方 **勝敗判定 (`judgeGame`) はこのオーバーレイを載せない生の盤面 (`getJudgeAround`) を見る**。
両者が同一マスに重なったとき、下敷き判定 (`[4]`) の `BLOCK` が `TARGET` に隠されて判定が
消えるのを防ぐため。`getJudgeAround` は範囲も常に自機中心 3x3 で固定してある
(下敷き `[4]` / 囲まれ `[1][3][5][7]` のインデックス前提を崩さない)。

なお、方向が `Rote.UNKNOWN` のとき `getRoteVector` は `{0,0}` を返すため範囲は自機中心に縮退する
(不正な方向自体は `Game.ts` で切断扱いになる)。盤面演出用の `ScanInfo` はこの場合 `null` を返し、
縮退した範囲を描画側に渡さない。

#### 盤面演出への連携

LOOK/SEARCH が行われたターンは `stateUpdate` の第2引数に `ScanInfo` (`packages/ws-types`) が乗り、
`WsServer.toSnapshot` 経由で `game_state` の `lastScan` としてフロントに届く。マスの座標はサーバー側で
確定させて送るため、フロントは探索範囲の幾何を持たない。描画は `boardLayers.drawScanLayer` が
ダーク幕より後に重ねる。

`ScanInfo.cells` は **自機から近い順** に並べて送る (`GameLogic.scanInfoFrom` の `orderByDistance`)。
描画側が自機から先端へ走るスイープ演出を index だけで書けるようにするため。SEARCH は 1 マスずつ、
LOOK は 3 マスずつが同じ距離の帯になる (`cells[0..2]` が距離1、`[3..5]` が距離2、`[6..8]` が距離3)。
**ワイヤの AroundData とは順序が違う**点に注意 — あちらは絶対座標の row-major で固定
(`getScanCells` の出力そのまま)。並べ替えは `scanInfoFrom` の中だけで行い、`getScanCells` /
`getAroundData` には持ち込まない。

### ポート番号

| モード | COOL ポート | HOT ポート |
|---|---|---|
| ローカル | 2009 (既定値。設定ダイアログ「対戦」タブで変更可) | 2010 (既定値。設定ダイアログ「対戦」タブで変更可) |
| Web サービス | 動的 (13000〜14999) | 動的 (13000〜14999) |

Web サービスモードではロビーまたはコントロール画面に表示された値を使います。ローカルモードの
ポート変更は `ServerManager.setPorts()` (`set_ports` メッセージ) で行い、setup フェーズかつ
`U15_MODE=local` のときだけ有効。

### Python プログラム例

```bash
python player.py --host 192.168.x.x --port 2009   # ローカル COOL
python player.py --host example.com --port 13042  # Web COOL (ルームに応じて変わる)
```

---

## 7. ゲームロジック

### ターン表示待機 (turnDelayMs)

```typescript
// Game.ts
this.emit('stateUpdate', state);
if (turnDelayMs > 0) await sleep(ms);
// 次フェーズへ
```

### ゲーム別ボーナス (`calculateBonusBreakdown`)

決着理由が `SCORE` (ターン切れによるアイテム数判定) の場合、および勝者が COOL/HOT に定まらない
場合はボーナスなし。それ以外の決着では:

```typescript
if (isBlunder(status)) {
  // 「一撃」(ペナルティ) — 自滅 (自縛/衝突/通信エラー) した敗者に -3×自スコア
  strikeBonus[loserIdx] = -BLUNDER_PENALTY_PER_ITEM * scores[loserIdx];
} else {
  // 「一撃」(ボーナス) — 相手を仕留めた決着 (アタック/閉じ込め) の勝者に定額 +50
  strikeBonus[winnerIdx] = STRIKE_WIN_BONUS;
}
// 「総取り」— 勝者に、決着時点の残アイテム数×6 のボーナス
sweepBonus[winnerIdx] = SWEEP_POINT_PER_ITEM * leaveItems;
```

係数は競技ルールの「ポイント」に対応する (アイテム×10 / アタック・閉じ込め【勝】+50 /
衝突・自縛【敗】−獲得数×3 / 総取り【勝】+残り×6)。`strikeBonus` は勝者側の加点と敗者側の
減点の両方を取りうる (決着理由が排他なので、1ゲームでどちらか一方だけが入る) 点に注意。

ボーナスは1ゲーム制でも発生する（決着理由が `SCORE` 以外なら常に計算される）。1ゲームの
ポイントは `scores × 10 + strikeBonus + sweepBonus`。

試合全体の集計は `@u15/ws-types` の `scoring.ts` (`roundPointsFor` / `roundWonBy` /
`computeSetResult`) に集約している。集計の単位が team-index ではなく画面側 (`side`) である点に
注意 — 2ゲーム制ではゲームごとに先攻/後攻が入れ替わるため、`idxForSide(side, round)` で
team-index を引き直さないと同じプログラムを追いかけられない。

試合勝者の判定順は競技ルールどおり **① 勝利数 → ② 合計ポイント**。`computeSetResult()` は
どちらで決まったかを `decidedBy: 'wins' | 'points'` で返し、`PlayerSidePanel` の総合欄が
決め手になった側の行を枠で強調するのに使う。

**勝利数・合計ポイントとも並んだ場合、競技ルールでは「マップを変更して再試合」** となる。
アプリはこの再試合を自動化していない: `computeSetResult()` は `winnerSide: null` /
`decidedBy: null` を返し、どちらのパネルにも 🏆 を付けずに終わる (運営がリセットして
マップを選び直す運用)。自動化するならこの戻り値が分岐点になる。

表示の役割分担: `MainWindow` のフッター結果ピルは `gameEnd` (直前ゲームの結果) をそのまま
表示し、2ゲーム制の第2ゲーム終了時も切り替えない。試合全体の勝者は `PlayerSidePanel` の
総合欄に付く 🏆 (`computeSetResult().winnerSide`) だけが示す。

### 交流大会ルールの得点計算 (`koryuScoring.ts`)

舞鶴大会ルール (`scoring.ts`) とは完全に独立した数式で、アイテムポイント (×10) /
一撃ボーナス / 総取りボーナスの仕組みは使わない。依存は `protocol.ts` と `scoring.ts` の
素の集計ヘルパー (`idxForSide` / `roundWonBy` / `isBlunder`) のみで、`scoring.ts` 側から
このファイルは import しない (呼び出し側が `ruleSet` を見てどちらの関数を呼ぶか選ぶ)。

- **予選 (BOT対戦)**: `koryuBotRoundScore` が1ゲーム分の得点を出す。勝ちはアイテム数×3+
  残りターン数、負けはアイテム数×3−残りターン数 (`BOT_ITEM_MULTIPLIER = 3`)。
  `computeKoryuBotSetResult` が試合ぶんを合計し、順位表 (`standings.ts`) の並び替えに使う
- **決勝トーナメント**: `koryuMatchRoundItems` が1ゲーム分の「獲得アイテム数」(引き分けの
  タイブレークに使う) を出す。通常は獲得アイテム数そのままだが、以下の反則で負けた場合は
  読み替える — 相手にやられた (ATTACK/TRAPPED): 0、自滅 (COLLISION/CONFINED/FOULED):
  0−残りターン数。`computeKoryuMatchSetResult` が① 勝利数 → ② 獲得アイテム数の合計
  (反則調整込み) の順で勝者を決め、それでも並べば `winnerSide: null` (真の同点。
  運営がマップを変えて再試合するか審判裁定で勝者を指定する — `matchCommands.ts` の
  既存の仕組みがそのまま使える)

### 判定優先順位 (`judgeGame`)

1. ブロック下敷き (COLLISION / ATTACK)
2. 4方向囲まれ (CONFINED / TRAPPED)
3. 切断 (FOULED)
4. ターン0 → スコア比較 (SCORE / DRAW)

### 競技ルールが定める盤面の値

| 項目 | 競技ルール | 実装 |
|---|---|---|
| マップサイズ | 横 15・縦 17 | `GameSystem.createRandomMap` の既定サイズが 15×17。フロントの `MAP_SIZES` は「決戦 (15×17)」= 公式、「広域 (21×17)」= 公式外の練習用 |
| ターン数 | 1ゲーム 100〜240 | 既定 100 (`MapManager.params.turnNum`)。入力欄 (`MapSourceSection`) の許容範囲は 10〜500 と公式より広く、`.map` の `T:` 行にも上限チェックが無いため、**公式範囲外の値も通る** (練習・デモ用途のため意図的) |
| プレイヤー初期位置 | 中央より左に先攻・右に後攻 | ランダム生成は先攻を盤面左側に置き、`mirror` で後攻を盤面中央に対する**点対称**の位置へ置く (`mirrorPoint` — `ws-types/board.ts`。ブロック・アイテムも、マップエディタの「対称に置く」も同じ式)。`.map` は `C:` / `H:` 行の座標をそのまま使う |

### マップ形式 (.map ファイル)

```
N: [マップ名]
T: [最大ターン数]
S: [幅],[高さ]
D: [MapObject値のカンマ区切り, 行ごとに1行]
C: [COOLスタートX],[COOLスタートY]
H: [HOTスタートX],[HOTスタートY]
```

### リプレイ (ゲームの記録と再生)

終了したゲームを、あとから**観戦画面 (対戦表示) に流して**見返せる。盤面は対戦表示、操作ボタンは別窓 (`?mode=replay`) という分担。

**記録** (`log/ReplayLog.ts` の `recordReplay`)。`ServerManager.requestStart` が `session.run` の前に呼び、`stateUpdate` を1手ごとに集め、`gameEnd` で `server/replays/replay-<日時>-<部屋>-round<N>.json` に書く。

- **1コマ = 1手 (1選手の行動)。** `frames[0]` は開始前。
- **保存するのは行動列ではなく、各手のあとの盤面そのもの。** 行動列から盤面を作り直すにはゲーム規則 (`applyMethod`) をフロントエンドへ持ち込む必要があり、規則が両側に分かれるとズレる。盤面を持っていればコマ戻し・シークも「添字を動かすだけ」で済む。代わりに1ゲームは約 130KB になる (100ターン・15×17 の実測。JSON なのでバックアップの zip に入れると 1/50 ほどに圧縮される)。
- 途中で打ち切ったゲーム (`gameEnd` が来ない) は書かない。書き込みの失敗はゲームを止めない。
- 保存先は**ゲームログ (`server/logs`) とは別**。ログは人が読む記録で設定から場所を変えられるが、こちらはアプリが読み戻すので場所を固定し、HTTP も同じ場所を見る (`replayDir()`。cwd 基準で呼ぶたびに解決する — テストが cwd を差し替えられるように)。
- **結果 (`RoundResult.replayFile`) にファイル名を持たせる。** 大会の試合結果 (`TournamentMatchResult.roundResults`) はこの `RoundResult` をそのまま持つので、「この試合のこのゲームのリプレイ」がたどれる (運営パネルの試合カードのボタン・バックアップへの同梱は、これをたどる)。記録できなかったゲーム・機能より前のゲームには無い (キーごと省く)。

**再生** (`replay/ReplayPlayer.ts`)。**再生位置の持ち主はバックエンド (ルーム)。** 観戦画面と操作窓は別ウィンドウで直接は話せないので、どちらも `replay_state` を見て、操作は `replay_*` で頼む。

- 観戦画面へは**ライブの対戦と同じ `game_state` / `game_end`** で流す。盤面の描画・決着演出・勝敗の文言は対戦中と同じコードで済む (DisplayMode は `replay.active` のとき場面を `'replay'` にして同じ `MainWindow` を出す)。
- **メッセージの順序は `replay_state → game_state → game_end`。** 観戦画面は `game_state` で盤面が替わったとき、直前の `replay_state.sound` を見て効果音を鳴らすか決める。
- **`sound` はサーバーが決める**: 等速で再生して進んだコマだけ true。最後のコマに着いた回も true のまま流し、同じメッセージで `playing:false` にする — 観戦画面が `playing` と `speed` から推測すると、再生が止まった直後の終了音を取りこぼす。スロー・早送り・一時停止中のコマ送り・コマ戻し・シークは false。
- リプレイ中は `phase='setup'` のまま。盤面・効果音には `DisplayMode` が「再生中 → playing / 最後のコマ → finished」を渡す。**`useGameState` は `phase==='setup'` で盤面を消すので、リプレイ中は抑止している (`replayActiveRef`)。**
- 開けるのは対戦中でないときだけ (`ServerManager.openReplay`)。対戦開始・リセット・shutdown で閉じる。BGM は流さない。
- あとから開いた窓へは `joinMessages()` で現在の状態を渡す (`WsServer` の join 時の追加メッセージ)。
- **時間を進めるのは `setInterval` ひとつだけ。** 速度を変えたら張り直す。閉じる・shutdown で必ず止める (残すとルームを畳んだあとも動き続ける)。

**共有部分** (`packages/ws-types/src/replay.ts`): `ReplayRecord` / `ReplayStatePayload` と、速度・間隔・添字の丸め・何手目で誰が動いたか (`replayMoverAt`) の純関数。

---

## 8. フロントエンド構成

### コンポーネントツリー

```
App.tsx (ErrorBoundary でラップ)
├── Lobby.tsx               (?room なし — Web サービスモードのロビー)
│
├── DisplayMode.tsx         (?room=xxx&mode=display)
│   │                       displayScene() が出す画面を決め、BGM もその場面から選ぶ
│   ├── SetupWaiting        (waiting = 接続待ち)
│   │   ├── MapPreview.tsx              これから戦うマップ。第2ゲーム前は盤面と同じ向きに反転
│   │   └── BracketView / LeagueTable    大会運営中の勝ち上がり (fit で空きいっぱいに拡大)
│   ├── TournamentStandby   (standby = 大会運営中で次の試合が未準備。表だけを大きく見せる)
│   ├── MapPreview.tsx      (preview = マップ管理からの手動プレビュー。上と同じ部品で waiting/standby を差し替える)
│   ├── AnnouncementScreen.tsx (announce = 運営の合間アナウンス。preview と同じく waiting/standby を差し替える)
│   ├── ParticipantListScreen  (list = 運営が選んだ名簿 (参加者一覧 / 決勝進出者)。announce と同じく waiting/standby を差し替える)
│   ├── OpeningScreen       (opening-still / opening = 運営開始直後の開幕。静止画で待ち、運営の合図で 大会名 → 参加者一覧 (ParticipantListScreen をそのまま使い、EntryCardsBoard の data-entry-* を外から掴んで1行ずつ出す) と流れて止まる。組み合わせの表は終えたあとの待機画面に任せる。list と同じく waiting/standby を差し替える)
│   ├── TournamentFinale    (award   = 全試合が確定したあとの表彰)
│   ├── MultiLaneDisplay.tsx (lanes  = 並列実行中。レーンの数だけ盤面を並べる / 13-9)
│   │   └── LanePane × N              枠ごとに別ルームへ join し、細いヘッダーと盤面だけを描く
│   └── MainWindow.tsx      (playing = 対戦中 / result = 決着した盤面)
│       ├── PlayerSidePanel.tsx × 2   左右のスコアパネル (1ゲーム制/2ゲーム制で明細が変わる)
│       └── GameBoardCanvas.tsx       盤面描画 (探索範囲・決着演出・ダーク幕)
│
├── ControlMode.tsx         (?room=xxx&mode=control)
│   ├── SettingDialog.tsx        表示/対戦/BGM/SE/環境 (全フェーズ)。設定の集約先。各タブは settings/*Tab.tsx
│   ├── ProgramLibraryDialog.tsx プログラムライブラリの管理 (setup フェーズのみ)
│   ├── MapLibraryDialog.tsx     マップライブラリの管理 (setup フェーズのみ)
│   ├── MapEditorDialog.tsx      (マップ列「エディタ」タブの「エディタで編集...」から開く)
│   ├── StartupDialog.tsx        セットアップ画面 = COOL / マップ / HOT の3カラム
│   │   ├── TeamSetupPanel.tsx
│   │   │   └── ProgramLibrarySection.tsx  使うプログラムの「選択」専用
│   │   └── MapPreviewColumn (StartupDialog 内)
│   │       └── MapSourceSection.tsx       使うマップの「選択」専用 (ライブラリ/ランダム/エディタ)
│   ├── BottomBar.tsx            フッター (場面の作業・リセット / 次の一手 / 大会運営・設定・全画面。大会運営中は入口だけ)
│   └── MainWindow.tsx
│
├── TournamentMode.tsx       (?room=xxx&mode=tournament — 大会運営ウィンドウ / 13章)
│   ├── BracketView / LeagueTable / QualifyingView   左: 大会の表
│   └── TournamentPanel                              右: 今やること + 大会/進行/表示/設定タブ
│
├── ManualMode.tsx           (?room=xxx&mode=manual&slot=0|1 — 手動操作ウィンドウ)
│   └── ManualControls.tsx
│
└── MapEditorMode.tsx        (?room=xxx&mode=mapEditor&mapId=<id> — マップエディタウィンドウ)
    └── MapEditorPanel       編集の中身は MapEditorDialog と共用 (窓とモーダルで同じ絵)
```

**画面共通の見た目は `src/ui/` に集約する。** 色トークン (`tokens.ts`) と、
`Button` / `Section` / `Badge` / `Dialog` / `Field` 系 / `Tabs` / `Callout` / `Splash` がある。
`Splash` は「まだ何も出せないとき」(バックエンド接続待ち) の全画面で、窓ごとに書き起こさない —
起動のたび・瞬断のたびに窓ごとに違う色の画面がひらめくのは、会場に出す絵として事故に見える。
ダイアログの幕やボタンの塗りを各画面で書き起こさないこと — 6画面で少しずつ違う幕を
持っていると、余白や角丸を直すたびに全部を触ることになる。

盤面反転・左右スコア表示・差分アニメーションのリセット判定 (`MainWindow.tsx` /
`GameBoardCanvas.tsx`) は、バックエンドから明示的な「新ゲーム開始」通知が来ないため、
`turnCount` が前回より増加したことを検知してゲーム境界とみなす設計になっている。

**待機画面のマップも同じ向きで出す**: 第2ゲームは先攻・後攻が入れ替わるぶん盤面を180°反転する
(`doubleMode && currentRound === 1`)。待機中のプレビュー (`DisplayMode` の `MapPreview` と
`StartupDialog` の `MapPreviewColumn`) にも同じ条件で `MapThumbnail flip` を渡すこと。
反転しないと、ゲームが始まった瞬間に向きが変わって見える。反転の式は `GameBoardCanvas` と同一。

### 主要フック

| フック | 役割 |
|---|---|
| `useGameState(wsUrl, roomId)` | WS 接続・join_room 送信・ゲーム状態管理 |
| `useLobby(wsUrl)` | ロビー用 WS 接続・create_room / join_room |
| `usePersistedState(key, defaults)` | localStorage 永続化 + storage イベントでのウィンドウ間同期の共通実装 |
| `useMuteOverride()` | ブラウザ観戦者が自分の端末用に SE/BGM ミュートを上書きする値。`ServerStatusPayload` には乗らないローカル専用設定。`u15_mute_override` |
| `useMatchConfig()` | timeout / turnDelay。`ServerStatusPayload` に無いためクライアント側でキャッシュ。`u15_match_config` |
| `useEnvConfig()` | logDir / pythonCommand (Electron ローカル限定)。`u15_env_config` |
| `useMapGenParams()` | ランダム生成のパラメータ (sizeIdx/blockNum/itemNum/turnNum/mirror)。`u15_map_gen_params` |
| `useSound(httpBase, enabled)` | SE 再生。`SoundKey` の値がそのまま音源のファイル名。同梱の音を同期的に読み、`GET /api/sounds` に同名があればそちらへ差し替える。`enabled=false` の窓では読み込まない |
| `useGamePhaseSound(input)` | 場面の切り替わりとスコア変化の SE 再生。ControlMode と DisplayMode で共用し、`enabled` で鳴らす窓を 1 つに絞る |
| `useTextures(theme)` | テーマ別テクスチャ読込。GameBoardCanvas / MapEditorDialog / MapThumbnail で共用 |
| `useCurrentMap(httpBase, roomId, isConnected, serverStatus)` | 今出ているマップ (`GET /api/maps/current`)。マップ変更の WS イベントは無いので setup 中は `server_status` のたびに取り直す。同じ内容なら state を更新しない |
| `useFitScale(max, min)` | 入れ物と中身を実測して表示倍率を出す。`FitArea` 経由で使う |
| `useBgm(httpBase, track, muted, enabled)` | BGM の再生・停止。鳴らす曲は呼び出し側が場面から決める。Audio は常に 1 つだけ持つ |
| `useStartCountdown(phase, turnInfo)` | ゲーム開始カウントダウンの表示制御 |
| `useSceneTransition(scene)` | 場面が変わっても即座に差し替えず、暗転 → 差し替え → 明転と進める。`useBgm` のクロスフェードと同じ長さ (`SCENE_FADE_MS`) |
| `useMapCatalogPreview(httpBase, mapId)` | ライブラリの1件を room に紐付けずプレビュー (`GET /api/maps/:id` 相当)。大会 standby のマップ枠とマップ管理で共用 |
| `useFrozenTournamentState(state, trackLive)` | `trackLive` が false の間、`tournamentState` を最後に true だった値に凍結する (13-6) |
| `useFileUpload()` | XHR multipart アップロード |

### 設定の分類と置き場所 (重要)

設定は「**いつ効くか**」と「**誰が真実を持つか**」で置き場所を決めている。新しい設定を足すときはこの表のどれに当たるかを先に決めること。

| 分類 | 例 | 真実の所在 | UI 上の置き場所 |
|---|---|---|---|
| A. 観戦画面の表示・音設定 | `muted` `bgmMuted` `bgmTrack{0,1,Wait,Standby,Result,Award}` `bgmTrack{Opening,OpeningStill}` `bgmVolume` `seVolume` `trackVolumes` `trackLoops` `theme` `displayTitle` `veilAlpha` `scoreDisplayMode` | **`ServerStatusPayload.displayPrefs`**。`darkMode` と同じくクライアントにキャッシュを持たない (SE/BGM ミュートだけはブラウザ観戦者が `useMuteOverride` でローカルに上書きできる) | `SettingDialog` (全フェーズ) |
| B. 対戦設定・サーバー既読返し | `doubleMode` `repeatMode` `demoMode` `darkMode` | **`ServerStatusPayload`**。クライアントにキャッシュを持たない | `SettingDialog`「対戦」タブ (`darkMode` のみ「表示」タブ) |
| B″. 接続ポート (ローカル限定) | `ports` (COOL/HOT) | **`ServerStatusPayload.clients[].port`**。クライアントに永続キャッシュは持たないが、「対戦」タブを開いた時点の値を下書きにする (下記) | `SettingDialog`「対戦」タブ |
| C. 対戦設定・サーバー未返却 | `timeout` `turnDelay` | クライアントのキャッシュのみ (`useMatchConfig`) | `SettingDialog`「対戦」タブ |
| B'. マップの選択状態 | `mapSource` (`random` / `catalog` / `editor`) | **`ServerStatusPayload.mapSource`**。`MapManager` が保持する | `StartupDialog` マップ列の `MapSourceSection` |
| C'. マップ生成パラメータ | `sizeIdx` `blockNum` `itemNum` `turnNum` `mirror` | クライアントのキャッシュ (`useMapGenParams`) + **サーバーも `MapManager.params` として保持** | `MapSourceSection`「ランダム」タブ・`MapEditorDialog` |
| D. 環境設定 (ローカル限定) | `logDir` `pythonCommand` | クライアントのキャッシュ (`useEnvConfig`) | `SettingDialog`「環境」タブ |

**分類 A は表示・BGM・SE のどの項目も [保存] を待たずに即反映する。** `darkMode` と同じく
サーバーが真実を持つ値で、会場のプロジェクタに投影しながら見え方や音を確かめて決めるため、
保存を挟むと調整にならない。`veilAlpha` の範囲 (`VEIL_ALPHA_MIN`/`MAX`) と既定値は
`@u15/ws-types` (`protocol.ts`) が持ち、`GameBoardCanvas` 側でも同じ範囲にクランプする。

**音量は「全体 (`bgmVolume`/`seVolume`) × 個別 (`trackVolumes[キー]`)」で、音を鳴らす側は
`volumeOf` だけを通す。** 個別は**場面 (BGM は `bgmTrack*` のキー名) と効果音 (`SoundKey`) に
対して**持ち、曲ファイルには持たない。`trackVolumes` は1つのマップなので、書き換えるときは
他のキーを残したまま丸ごと送る (`settings/layout.tsx` の `trackVolumePatch`)。「接続待ちと同じ」の対戦表は
曲も音量も接続待ちのキーで引く (`DisplayMode.bgmOf` と設定画面の `trackRow` が同じ規則)。
`useBgm` は音量を ref で持ち、フェードイン中も定常状態も変更に追従する。
設定画面の試聴 (`AudioControls.usePreview`) もミュートは無視して音量だけは同じ式で反映する。

**ループも場面ごと (`trackLoops[キー]`、未設定ならループ = `loopsOf`)。** キーと「接続待ちと同じ」の
引き方は音量と同じで、`bgmOf` が `loop` も返す。`useBgm` はループしない曲を鳴らし終えたら
曲が変わるまで無音のままにし、ミュートを外しても頭から鳴らし直さない (`audio.ended` を見る)。

**分類 B″ だけは B と違って「対戦」タブを開いた時点のスナップショットを下書きにし、blur で
確定する。** B のチップ/チェックボックスは1クリックで確定するので即時反映で問題ないが、
ポートはテキスト入力のため B と同じように毎キー入力で送ると、1文字打つたびに listen を
やり直して接続中の相手を巻き添えにする。`settings/MatchTab.tsx` はタブを開いた瞬間の
`status.clients[].port` を `useState` の初期値にするだけで、以降は props の変化を追わない
(`draftEnv` と同じ「開いた時点でスナップショット」方式)。バックエンド側も `SlotManager.setPorts`
で値の変わったスロットだけを再 listen することで、変化のない値を送っても無害にしてある。

**分類 C' は接続後に一度 push すること。** `MapManager` は自分の `params` を使って
起動時・`requestReset`・`requestRepeat` でマップを再生成する。クライアントが `set_map_params` を
送らない限りサーバー側はハードコードの既定値 (15×17 / ブロック20 / アイテム51 / ターン100) を
使い続けるため、保存済みの設定が初期マップとリセット後の再生成に効かない。
`useControlServerSync` (`ControlMode` が使う) は接続後・かつ `canEditMap` かつ `mapSource.kind === 'random'` のときに一度だけ送る
(`random` 以外で送らないのは、後からコントロール窓を開いたときに選択済みのライブラリ・
エディタのマップを再生成で捨ててしまわないため)。

### マップの「登録」と「使用」の分離

プログラムライブラリと同じ2段階構成にしてある。**アップロードしただけでは対戦に使われない。**

| 役割 | プログラム | マップ |
|---|---|---|
| 管理 (追加・DL・削除) | `ProgramLibraryDialog` (フッター「プログラム管理...」) | `MapLibraryDialog` (フッター「マップ管理...」) |
| 選択 (対戦で使うもの) | `ProgramLibrarySection` (プレイヤーパネル内) | `MapSourceSection` (マップ列内) |

マップの選択は3ソースから行い、サーバーが `MapManager.source` として覚える:

| `kind` | 設定経路 | `requestReset` / `requestRepeat` 後 |
|---|---|---|
| `random` | `set_map_params` | 記憶したパラメータで**引き直す** |
| `catalog` | `load_map {catalogId}` | 選んだマップのまま |
| `editor` | `load_map_data` | 適用したマップのまま |

`refreshForNewGame()` がこの分岐を担う。無条件に `regenerate()` すると、選んだマップが消える。
`random` / `editor` のマップは `/api/maps/save-inline` でライブラリに保存でき、
`/api/maps/export` でそのままダウンロードできる。保存してもソースは切り替わらない。

> **`window.prompt` を使わないこと。** Electron の renderer は `prompt()` を実装していないため、
> 名前の入力はダイアログ内のテキスト入力で受け取る (`MapEditorDialog` / `MapSourceSection`)。

**分類 B をローカルにキャッシュして再送しないこと。** クライアント側の値を setup フェーズに入るたび
re-push していたため、コントロールウィンドウを複数開くと互いの古い値で上書きし合っていた。これらは
`serverStatus` から直接読み、`state.set*` で直接書く。

**バックエンドのゲート条件と UI の表示条件を一致させること。** サーバーが黙って無視するコマンドを
UI が受け付けると「押せるのに何も起きない」状態になる。対応は以下:

| ゲート (`RoundController`) | 対象コマンド | UI 側の扱い |
|---|---|---|
| `canStart()` = `phase==='setup'` | `set_client` / `request_start` | セットアップ画面自体が setup のときだけ描画される |
| `canStart()` = `phase==='setup'` | `set_*_mode` | `SettingDialog` は全フェーズで開けるため、「対戦」タブのチップを `disabled` にし理由を表示する。**UI 側は `setup && roundResults.length===0` とサーバーより厳しく塞ぐ** (試合内でルールが変わるのを防ぐため) |
| `canEditMap()` = `setup && roundResults.length===0` | `load_map` / `set_map_params` / `load_map_data` | `MapSourceSection` の「変更」トリガを `disabled` にする (理由は `StartupDialog` の帯で説明)。プレビューと `MapLibraryDialog` (管理のみ) は選択を伴わないので setup 中は常に出す |
| ゲートなし | `request_reset` / `set_dark_mode` / `set_turn_delay` / `set_tcp_timeout` | `request_reset` は BottomBar に常設 (デモ/リピート/対戦中からの唯一の出口)。`darkMode` と進行パラメータは全フェーズで編集可 (`turnDelay` は `requestStart` 時に値渡しで消費されるため、効くのは次のゲームから) |

### WS URL の自動検出

```typescript
const WS_URL = env?.VITE_WS_URL ?? `ws://${window.location.hostname}:8765`;
```

`http://192.168.1.11:8765` でアクセスすれば `ws://192.168.1.11:8765` に自動接続。

---

## 9. ビルドとデプロイ

### 開発モード (ローカル)

```bash
pnpm --filter @u15/electron dev
# U15_MODE=local で自動起動
# ?room=local&mode=display と ?room=local&mode=control で2ウィンドウが開く
```

Electron の `backendProcess.ts` はバックエンドプロセスを起動した後、`/api/default-room` に一定間隔で
ポーリングして roomId を取得してからウィンドウを開く (バックエンドから明示的な起動完了通知が
来ないための設計)。取得に失敗し続けた場合は `roomId='local'` にフォールバックする。

### Web サービスとしてデプロイ

```bash
# ビルド
pnpm build

# 起動
NODE_ENV=production U15_MODE=web PORT=8765 node apps/backend/dist/index.js
```

`NODE_ENV=production` にすると `http/static.ts` が `apps/frontend/dist/` を port 8765 で静的配信します。ポート1つで完結します。

### ビルド依存順序

```
@u15/ws-types  →  @u15/backend
                →  @u15/frontend
                     →  @u15/electron
```

### インストーラーのビルド (ローカルモード)

```bash
pnpm --filter @u15/electron build:win   # → release/ に NSIS インストーラー (win-unpacked も同時生成)
pnpm --filter @u15/electron build:mac   # → release/ に dmg (Apple Silicon のみ)
```

`build:win` / `build:mac` は内部で以下を順に行い、**Node/pnpm も Python も入っていない端末でそのまま動く**単一インストーラーを作る。

1. `@u15/backend` を `esbuild` で `dist/index.js` 単一ファイルにバンドル（`ws`/`busboy`/`@u15/ws-types` を inline 化。node_modules 同梱・pnpm シンボリックリンク解決は不要）
2. `@u15/frontend` を `vite build`
3. `apps/electron/scripts/fetch-python.mjs` が同梱用 Python を取得する。取得元・展開先は `process.platform` で分岐:
   - Windows: python.org の embeddable package (x64) → `apps/electron/vendor/python/`
   - macOS: [python-build-standalone](https://github.com/astral-sh/python-build-standalone) の
     install_only ビルド (aarch64-apple-darwin) → `apps/electron/vendor/python-mac/`
   どちらも初回のみダウンロードし、以降は既存ディレクトリをそのまま使う (キャッシュ)。
4. `electron-builder` が backend/frontend を共通の `extraResources`、python を `build.win.extraResources` /
   `build.mac.extraResources` (`apps/electron/package.json`) でそれぞれ platform 別に同梱してパッケージを作る。
   electron-builder はこの2つを**マージ**する (どちらか一方を採用するのではない) ため、python の
   エントリだけは root ではなく必ず platform 別ブロックに置く必要がある — root に置くと
   Windows 用/mac 用の両方が両プラットフォームのビルドに混入してしまう。

配布版アプリでは、対戦プログラム（Python, 単体 `.py` のみ対応）は同梱の Python で実行されるため、エンドユーザー側で Python をインストールする必要はない（`apps/backend/src/clients/ProcessClient.ts` が `U15_PYTHON_EXE` 環境変数を優先利用。未設定時は開発環境と同じく PATH 上の `python` にフォールバックする）。同梱 Python の実行ファイルパスは `backendProcess.ts` が `process.platform` で出し分けてこの環境変数にセットする (Windows: `python/python.exe`、macOS: `python/bin/python3`)。アップロードされたプログラム/マップの保存先も `app.getPath('userData')`（インストール先ディレクトリに依存しない、OS 標準のユーザーデータフォルダ）に固定される。

macOS 版は Apple Developer 証明書での署名・notarization を行っていない。配布先の Mac では
初回起動時に Gatekeeper が確認を求めるため、README の案内 (右クリック→開く) が必要になる。

---

## 10. マルチルーム / Web サービスモード

### ポート設計

| 用途 | ポート範囲 |
|---|---|
| HTTP / WebSocket | 8765 (固定) |
| ローカルモード AI | 2009, 2010 (既定値。設定ダイアログ「対戦」タブで変更可) |
| 大会の副レーン AI | 12000〜12099 (動的、ローカルモードのみ / 13-9) |
| Web モード AI | 13000〜14999 (動的、最大500ルーム) |

PortPool は `Set<number>` ベースで O(1) alloc/release。Node.js はシングルスレッドのためロック不要。

**副レーンのポートを 2009/2010 と別レンジにしてあるのは、参加者に案内する番号と衝突させない
ため。** 副レーンのポートはサーバーが対戦プログラムへ `--port` で渡すので、人が知る必要はない。
プールは `TournamentOrchestrator` 側が持つ (`index.ts` の `LANE_PORTS`) — web モードのルームは
`RoomManager` 自身の `PortPool` から出ているので、そこへ二重に払い出すと衝突する。
そのため**並列実行はローカルモード限定**で、web モードでは `lanePortRange` を渡さない。

### ルームのライフサイクル

```
create_room
  → PortPool.alloc() × 2
  → new ServerManager([p0, p1])
  → ServerManager が TCP 待機開始
  → Room {id, ports, manager, lastActive, phase} を rooms Map に追加

ゲーム実行中は phase='playing' → 自動削除対象外

30分以上 lastActive が更新されない (非playing) → sweepExpired() で自動削除

destroy_room (明示的削除)
  → manager.shutdown() でTCP を閉じる
  → PortPool.release() でポートを返却
  → WsServer の lastRoomStatus, roomManualClients, roomSockets を削除
```

大会の副レーンもこの仕組みに乗る (13-9)。`<主ルームid>-lane<N>` という id で
`createRoom(id, 固定ポート)` を呼び、畳むときに `destroyRoom` する。ポートを持つのは
`TournamentOrchestrator` 側のプールなので、**返すのもそちら** — `RoomManager` の自動解放は
web モードのプールぶんしか見ていない。

TTL から守られるのは主ルームだけで、`bind` が張る 1分間隔の `keepalive` がこれを `touchRoom` する。
副ルームは対戦中 (`phase==='playing'`) なら sweep の対象外で、それ以外は `join_room` などの
`touchRoom` で延命される。それでも 30分空けば消えるが、`handleRoomDestroyed` が
**そのレーンだけを畳んで運営は続ける**ので、大会が巻き込まれることはない。

### WsServer のルーティング

```
接続時
  → room_list を全クライアントに送信

join_room {roomId}
  → socketToRoom.set(ws, roomId)
  → roomSockets.get(roomId).add(ws)
  → lastRoomStatus にキャッシュがあれば server_status を即送信
  → room_joined を送信

すべてのメッセージ
  → judgeMessage で運営 PC からの接続かを見て、運営の操作でなければ断る (§5)

ゲームメッセージ
  → socketToRoom.get(ws) でルームを特定
  → room.manager.xxx() に dispatch

ルーム削除 (onRoomDestroyed コールバック)
  → lastRoomStatus, roomManualClients, roomSockets から削除
```

### アップロードパスの命名規則

```
server/rooms/<roomId>/libs/cool/       ← COOL カスタムライブラリ
server/rooms/<roomId>/libs/hot/        ← HOT カスタムライブラリ
server/program-catalog/                ← プログラムライブラリ (全ルーム共通)
server/map-catalog/                    ← マップライブラリ (全ルーム共通)
```

ローカルモードでは `roomId='local'` なので `server/rooms/local/libs/cool/` になります。

---

## 11. テスト

### 単体テスト (Vitest) — backend

```bash
pnpm --filter @u15/backend test
```

テストファイル:

| 範囲 | ファイル |
|---|---|
| ゲーム進行・判定 | `game/GameLogic.test.ts`, `game/GameSystem.test.ts`, `game/Game.test.ts` |
| ServerManager の分割クラス | `game/ServerManager.test.ts`, `game/MapManager.test.ts`, `game/SlotManager.test.ts` |
| ネットワーク | `network/TcpClient.test.ts`, `network/WsServer.test.ts`, `http/router.test.ts` |
| ルーム・カタログ | `RoomManager.test.ts`, `programCatalog.test.ts`, `programName.test.ts`, `mapCatalog.test.ts`, `libTemplates.test.ts`, `catalog/durableJson.test.ts` |
| クライアント | `clients/ProcessClient.test.ts`, `clients/ManualClient.test.ts`, `clients/DemoClient.test.ts` |
| 大会運営 — 試合グラフの生成 (純関数) | `tournament/bracket.test.ts`, `league.test.ts`, `groupStage.test.ts`, `botStage.test.ts` |
| 大会運営 — 進行と順位 (純関数) | `tournament/progress.test.ts`, `standings.test.ts`, `qualifiers.test.ts`, `autoPlay.test.ts`, `tournamentFlow.test.ts` |
| 大会運営 — 永続化と入出力 | `tournament/definition.test.ts`, `TournamentStore.test.ts`, `zip.test.ts`, `bundle.test.ts`, `exporter.test.ts` |
| 大会運営 — 配信と HTTP | `tournament/TournamentOrchestrator.test.ts`, `httpRoutes.test.ts` |

大会運営のテストは実ファイルシステム (`server/tournament`, `server/program-catalog`) と
TCP ポートを共有するため、`apps/backend/vitest.config.ts` で `fileParallelism: false` にしている。
並列実行すると互いの後片付けで消し合う。

`WsServer.test.ts` は `RoomManager` を使ってルーム対応の統合テストを行います。メッセージ受信はバッファ付き `connectWs()` で競合状態を回避しています。

### 単体テスト (Vitest + React Testing Library) — frontend

```bash
pnpm --filter @u15/frontend test
```

`vite.config.ts` の `test` ブロック (environment: jsdom) で設定。テストファイル:

| 範囲 | ファイル |
|---|---|
| フック | `hooks/useTextures.test.ts`, `hooks/useGamePhaseSound.test.ts`, `hooks/usePersistedState.test.ts`, `hooks/useFitCorrection.test.ts` |
| 画面の分岐 | `lib/appMode.test.ts` |
| 得点・演出のロジック | `lib/decisiveEffect.test.ts`, `lib/roundRow.test.ts`, `lib/resultText.test.ts`<br>競技ルールそのものは `packages/ws-types` 側 (下記) |
| 大会運営のロジック | `lib/centeredBracketLayout.test.ts`, `lib/bracketBlock.test.ts`, `lib/bracketSlots.test.ts`, `lib/tournamentResult.test.ts` |
| コンポーネント (対戦) | `components/PlayerSidePanel.test.tsx` |
| コンポーネント (大会の表) | `components/tournament/board/` の `BracketView` / `LeagueTable` / `QualifyingView` / `BotStageBoard` / `TournamentStandby` / `TournamentFinale` / `ParticipantListScreen` |
| コンポーネント (運営パネル) | `components/tournament/panel/` の `TournamentPanel` / `NextActionCard` / `ProgressTab` / `DisplayTab` / `AnnouncementCard`、`qualifier/BotQualifierSection`、`editor/TournamentEditorDialog` |

大会運営のテストは `test/tournamentFixture.ts` を雛形にする。形式ごとに意味のある既定値が
入った `StageRules` を1箇所で組んであり、各テストは違いのある項目だけを上書きする。
**形式を1つ足したらここにも既定値を足す** — 足さないと、新形式のテストだけが
生の `StageRules` を手書きすることになる。

### 単体テスト (Vitest) — ws-types

```bash
pnpm --filter @u15/ws-types test
```

| 範囲 | ファイル |
|---|---|
| 舞鶴大会ルールの得点・勝敗 | `src/scoring.test.ts` |
| 交流大会ルールの得点・勝敗 | `src/koryuScoring.test.ts` |

**競技ルールそのものの回帰テストはここにしかない。** バックエンドとフロントエンドは
どちらもこの純関数を呼ぶので、式を変えるときはまずここを直す。

`vite.config.ts` は `globals` を有効にしていないため、React Testing Library の**自動 cleanup は動かない**。
1つのテストファイルで複数回 `render` する場合は `afterEach(cleanup)` を自分で書くこと
(書かないと前のテストの DOM が残り、`getByLabelText` が多重ヒットして落ちる)。

canvas を多用するコンポーネント (`MapEditorDialog` / `GameBoardCanvas` など) は E2E で既にカバーされているため、フックと純粋ロジック (`lib/`) を切り出した単位でのテストを優先しています。得点表示のようにルールを直接反映する箇所は `PlayerSidePanel.test.tsx` でレンダリング結果まで確認しています。

### E2E テスト (Playwright)

```bash
pnpm test:e2e
# または
node apps/electron/test-e2e.mjs
```

前提: `apps/electron/node_modules/electron/dist/` の実行ファイル (Windows: `electron.exe`、macOS: `Electron.app`) と `apps/electron/dist/`
(`killTree` を読み込むためビルド済みであること)。ポート 5173 を他プロセスが使用していると
Vite dev サーバーの起動検知がタイムアウトするため、事前に空けておくこと。
後始末は `killTree` で木ごと行うため、Vite やバックエンドの残骸は出ない
(「残るプロセス (dev の終了処理)」参照)。

テスト開始時に `localStorage['u15_match_config'].turnDelay = 0` を設定してからページをリロードし、ゲームを高速化します（コントロール窓は接続後に一度だけこの値をサーバーへ送るため、リロードが必要）。テストは `?room=local&mode=control` で操作します。

手動操作モードのテストは、コントロールウィンドウではなく `?mode=manual` の専用ウィンドウ
(`app.windows()` から取得) に対して入力を送ります。操作パネル `ManualControls` はそちらにしか無いためです。

Electron を Playwright から起動する際は、`app.process()` の stdout/stderr を必ず読み捨てること。
パイプが詰まるとメイン側が停止し、ウィンドウが生成されないままタイムアウトします。

**dev サーバーには `127.0.0.1` でつなぐこと。** `main.ts` の `loadUrl` と、描画側から叩く
`fetch` の両方に効きます。Chromium 側の名前解決が詰まると (Docker Desktop などが DNS に
割り込むと起きる) `http://localhost:5173/` の読み込みが返らず、`BrowserWindow` は
生成されるのに `did-finish-load` が永久に来ない — Playwright からは
「ウィンドウが0個」に見えるため原因が非常に分かりにくい。同じ URL を `127.0.0.1` /
`[::1]` で読むと即座に通るので、切り分けにはホスト名を差し替えて試すのが早いです。

---

## 12. 拡張ガイド

### 新しいクライアント種別の追加

1. `packages/ws-types/src/protocol.ts` の `ClientType` に追加
2. `apps/backend/src/clients/` に新クラスを作成 (`BaseClient` を継承)
3. `apps/backend/src/game/SlotManager.ts` の `setClientType` と `startListening` で処理追加
4. `apps/frontend/src/components/TeamSetupPanel.tsx` の `TYPE_LABELS` に追加

### 新しい WebSocket メッセージの追加

1. `packages/ws-types/src/messages.ts` の `FrontendMessage` / `WsMessage` / `LobbyMessage` に追加
2. `pnpm --filter @u15/ws-types build`
3. ロビー系メッセージなら `apps/backend/src/network/LobbyRouter.ts`、ルーム内ゲームメッセージなら `apps/backend/src/network/GameMessageDispatch.ts` の switch に追加
4. `apps/frontend/src/hooks/useGameState.ts` に送信関数を追加

### DisplayMode のカスタマイズ

`apps/frontend/src/components/SetupWaiting.tsx` を編集 (場面の振り分けは `DisplayMode.tsx`)。待機画面（大会名・ロゴ・背景色）をカスタマイズできます。TCP ポートは運営向け情報のためここでは表示せず、コントロール画面 (`TeamSetupPanel.tsx`) の各プレイヤーパネルにのみ `clients[0].port` / `clients[1].port` で表示しています。

### ポートプール範囲の変更

`apps/backend/src/index.ts` の `WEB_PORTS` を変更します。

```typescript
const WEB_PORTS:  [number, number] = [13000, 14999]; // デフォルト: 最大500ルーム
const LANE_PORTS: [number, number] = [12000, 12099]; // 大会の副レーン (ローカルモード / 13-9)
```

ファイアウォールのポート範囲も合わせて変更してください。**2つのレンジを重ねないこと** —
`LANE_PORTS` は `TournamentOrchestrator` 自前のプール、`WEB_PORTS` は `RoomManager` の
プールで、互いの払い出しを知らない。

### ルーム TTL の変更

`apps/backend/src/RoomManager.ts` の `ROOM_TTL_MS` を変更します (デフォルト 30分)。

---

## 13. 大会運営 (トーナメント / リーグ / 予選リーグ / BOT対戦予選)

大会当日の進行 (組み合わせの読み込み → 対戦カードの割り当て → 結果の反映 → 勝ち上がり) を
サポートする。**トーナメントの1カード = 公式ルールの「試合」= 2ゲーム制の1セット**なので、
勝敗判定は既存の `computeSetResult()` をそのまま使う。

### 13-1. 設計方針

`ServerManager` / `RoundController` / `SlotManager` / `RoomManager` に大会の知識は持たせない。
`TournamentOrchestrator` が**公開 API と `'status'` イベントだけ**を使って外から駆動する。
将来まるごと切り出せるよう、実装は `apps/backend/src/tournament/` に閉じている。

| ファイル | 役割 |
|---|---|
| `definition.ts` | `tournament.json` の手書きバリデータ (日本語のエラーメッセージを返す) |
| `participantCodes.ts` | 参加アプリで繋ぐ参加者に、取り込みのとき参加コードを付ける。大会のコードの一覧 |
| `bracket.ts` | 【純関数】参加者 → トーナメントの試合グラフ (標準シード順 / bye / 3位決定戦) |
| `league.ts` | 【純関数】参加者 → リーグの試合グラフ (円卓法で節に分割) |
| `groupStage.ts` | 【純関数】参加者 → 予選リーグ N 本 + 決勝トーナメントの試合グラフ |
| `botStage.ts` | 【純関数】参加者 → BOT対戦予選 (1グループ) + 決勝トーナメントの試合グラフ |
| `qualifiers.ts` | 【純関数】予選の順位表 → 決勝トーナメントの枠・最終決定確認リスト (同点の印つき) |
| `standings.ts` | 【純関数】順位表。`rankBy` で 勝ち点系 / ポイント系 を切り替える |
| `progress.ts` | 【純関数】slot の解決・bye の自動確定・確定の取り消し |
| `autoPlay.ts` | 【純関数】自動進行の「次の一手」と、その前に置く待機時間 |
| `TournamentStore.ts` | 永続化・フォルダ検出・プログラムライブラリへの取り込み |
| `matchGraph.ts` | 定義 → 試合グラフ (形式ごとの `buildMatches`)、順位の付け方 (`rankByOf`)、運営の決定の掃除 |
| `stageMaps.ts` | 回戦・試合ごとのマップの解決 (`mapForStage` / `mapForMatch`) と「今やること」のマップ案内 |
| `importer.ts` | JSON / ZIP からの取り込み |
| `payload.ts` | 配信ペイロード (`TournamentStatePayload`) の組み立て。参加者の解決・順位表・決勝進出者 |
| `zip.ts` | `node:zlib` だけで動く最小 ZIP 展開 (zip-slip 防御込み) |
| `bundle.ts` | 大会データ + プログラムを `.zip` に固める書き出し |
| `exporter.ts` | 結果の JSON / CSV 書き出し |
| `binding.ts` | 「ある部屋で運営中の大会」1つぶんの状態 (`Binding`) と対戦を実行する場所 (`Lane`)、保存を伴う最小の書き換え |
| `matchCommands.ts` | 1試合への運営操作 (準備 / 確定 / やり直し / 不戦勝 / 回戦ごとのマップ)。準備先のレーン選び (`pickLaneFor`) もここ |
| `qualifierCommands.ts` | 決勝進出者の差し替え・削除・確定 |
| `statusBridge.ts` | レーンごとに `ServerManager` の `'status'` を試合の進行へ写す |
| `autoPlayRunner.ts` | 自動進行の予約と実行 (レーンごとに高々1つ。判断は `autoPlay.ts`) |
| `TournamentOrchestrator.ts` | どの部屋でどの大会を運営中かの管理・レーンの増減・配信 |
| `httpRoutes.ts` | `/api/tournament/*` |

試合グラフを読む述語 (`nextReadyMatch` / `nextReadyMatches` / `isKnockoutMatch` /
`isGroupStageDone` / `blockedByQualifiers` / `nextOperatorAction` / `canRunInSideLane` /
`armedLaneMatchIds`) は `@u15/ws-types` の `tournamentFlow.ts` にあり、
バックエンドの進行管理と運営パネルの「今やること」が同じ規則で動くようにしてある。

### 13-2. データの置き場所

```
server/tournament/<大会id>/
├── tournament.json   ← 人が書く。アプリは読むだけで絶対に書き戻さない
├── programs/*.py     ← 参加プログラムの原本
└── state.json        ← アプリが書く進行状態。消せば大会をやり直せる
                        matches   … 試合グラフと結果
                        programs  … participantId → プログラムライブラリのエントリ
                        decisions … 運営が当日下した判断 (マップ差し替え・進出者・確定)
```

`server/program-catalog` / `server/map-catalog` と同じグローバル層に置く。ルームは 30分 TTL で
消えるため、大会データをルームに紐づけて保存してはいけない。

**保存はグローバル (大会単位)、実行はレーン単位** (1大会 ⇄ 1つの主ルームの双方向排他。
並列実行するときは副レーンの部屋がそこにぶら下がる → 13-9)。

### 13-3. 押さえておくべき不変条件

- **`side 0 = slotA`**: `armMatch` は必ず `slotA → スロット0 (COOL)` で第1ゲームを始める。
  2ゲーム制は公式ルール「1回目のゲームでは選手番号の小さい選手を先攻」どおり `slotA` が
  決定論的に決まる。第2ゲームは既存の `swapSlotConfigs()` が入れ替えるので、
  `idxForSide(side, round)` により `computeSetResult()` の `[0]/[1]` が `slotA/slotB` に一致する。
  なお `RoundResult.playerNames` は入替**後**の順なので、表示には `resolvedA/resolvedB` を使う。
  **1ゲーム制は先後の非対称性を打ち消せないので、`slotA` の決め方自体が違う**:
  リーグ・予選リーグは `league.ts` の `balanceSideCounts` (先攻回数をなるべく均等に)、
  決勝トーナメントは `bracket.ts` の `sideCoin` (試合ごとの決定的コイントス、`Math.random`
  ではなく `${def.id}:${matchId}` のハッシュ — 理由は次の指紋比較の項)。運営は
  `matchCommands.swapSides` で `status==='ready'` の間だけ手動で入れ替えられる。
- **`armMatch` の順序**: `requestReset()` → `setDoubleMode()` → `setClientType()` ×2。
  `requestReset` が `resetAllToDefault()` で `processConfig` を消すため、逆順にすると割り当てが失われる。
  また `roundResults` を空にすることで `canEditMap()` / `canStart()` の両ゲートが通る。
- **スロットへ触る前に両者を解決する**: 片方だけ割り当ててから失敗すると
  「COOL だけ準備完了」という中途半端な状態が残る。`resolveSlotConfig()` で先に2人ぶん解決してから
  `setClientType` を呼ぶ。
- **参加者が TCP でつなぐ大会 (`match.connection: 'tcp'`)**: `slotConfigOf` が参加者の枠を
  `'tcp'` にする (運営BOT と内蔵 CPU は従来どおり)。繋ぎ方の判定は共有の `participantConnectionOf`
  1か所 (`connectsByTcp` / `connectsByApp` / `connectsFromOwnPc` はその薄い包み) で、
  「今やること」がプログラムの割り当てを求めない判定 (`unassignedOf`) も同じ関数を通る。
  ポートは先攻・後攻で固定、第2ゲームは `swapSlotConfigs()` が入れ替えても TCP どうしなので
  何も変わらず、**参加者のほうが反対側のポートへつなぎ直す**。案内は「今やること」の
  `OwnPcSeats` が部屋の `currentRound` から出す (第1ゲームの後は第2ゲームの割り当て)。
  レーンごとにポートが違うと案内が破綻するので、並列実行 (`setLaneCount` > 1) は断る
- **`armed` / `in_progress` は永続化しない前提**: これらはプロセス内のスロット割り当てと対になる
  状態なので、`bind()` のたびに `ready` へ戻す (中断した運営を再開してもカードが詰まらない)。
- **「今どれが走っているか」はレーンに聞く**: 準備中・対戦中の試合はレーンごとに持ち
  (`Lane.armedMatchId`)、配信ペイロードのトップレベルの `armedMatchId` は
  **主レーンのぶんしか指さない**。「どれかのレーンが抱えているか」を見るところは
  `armedLaneMatchIds` (`@u15/ws-types`) を通すこと (13-9)。並列実行していなければ
  どちらも同じ答えになるので、素通りしても片方の窓では気づけない。
- **`addCatalogEntry` は渡したファイルを rename する**: 大会フォルダの原本を直接渡さず、
  一時ファイルへコピーしてから渡すこと。登録直後に `setDemoEnabled(id, false)` でデモ抽選から外す。
- **`unbind()` は `ServerManager.requestReset()` を伴う**: 運営中はスロット割り当て・フェーズを
  大会側が握っているため、外さずに運営を終えるとコントロール窓が最後の対戦のフェーズに
  固まったまま手動操作へ戻れない。
- **マップの解決順**: `match.rematchMapCatalogId` → `state.decisions.stageMaps[stage]` (運営中の差し替え)
  → `def.stage.map.bracketStages[stage - 予選の節数]` (回戦ごとの指定) → `def.stage.map.catalogId` (大会全体)。
  **`stage` は予選と決勝を通した通し番号 (combined) で統一する。** 運営中の差し替えも
  `mapForStage` への引数も配信ペイロードの `stageMaps` も全て combined。ゲタを当てるのは
  「定義に書かれた回戦ごとのマップ」の読み出しだけで、そこだけが決勝トーナメント相対
  (作成画面が決勝Tの回戦しか出さないため)。予選を持たない形式ではゲタが 0 になる。
  `stageMaps.ts` の `mapForMatch()` / `mapForStage()` に一本化してあるので、判定を各所で書き直さないこと。
  配信ペイロードには解決済みの `stageMaps` を載せるため、UI 側でこの順序を再現する必要はない。
  `catalogId` はこの PC でしか通じないので、運営中の差し替えは配布物 (`tournament.json`) ではなく
  `state.json` に書く (`programs` と同じ二層構造)。
- **`group` の有無が「予選か決勝か」を決める**: `TournamentMatch.group` を持つのは
  `group-then-bracket` の予選リーグの試合だけ。1つの大会に予選と決勝が同居するので、
  「引き分けを確定してよいか」「どの順位表に効くか」「マップを個別指定できるか」は
  **形式ではなく試合ごと**に判定する (`isKnockoutMatch` を参照)。
- **`group-rank` 参照は「そのリーグの全試合」に依存する**: `downstreamOf` はこれを数える。
  数えないと、予選をやり直したときに確定済みの準決勝の `resolvedA/B` だけが別人に
  書き換わり、「戦っていない相手に勝った」という記録ができてしまう。
  巻き戻しで準備済み (`armed`) の試合まで消えたら `armedMatchId` も落とすこと
  (`disarmIfCleared`) — グラフだけ `pending` に戻ると、`onServerStatus` が
  「pending の試合を対戦中にする」という辻褄の合わない遷移をする。
- **解決文脈 (`ResolveContext`) は末尾の省略可能引数**: `resolveMatches` は
  `captureResult` / `confirmResult` / `discardResult` / `setWalkover` / `reopenMatch` から
  内部で呼ばれる。途中に差し込むと既存の呼び出しとテストを軒並み書き換えることになるので、
  必ず末尾に足す。文脈を渡さない呼び出しは空の文脈で動く。
  なお `ctx.groups` が未指定のとき `group-rank` は **known:false** (まだ分からない) に倒す —
  空配列として扱うと参加者0人と読めてしまい、不戦勝として勝手に確定してしまう。
- **自動判定は必ず枠を埋める**: 公式ルールの同点処理でも並びが決まらないことは通常運用で
  起こるが、そこで枠を空けると決勝が始められなくなる。順位表の「位置」で機械的に埋めたうえで
  `tied` / `ambiguous` の印を立て、運営が `tournament_set_qualifier` で差し替えられるようにする。
- **実施順と表示順は別物**: `TournamentMatch.order` は「同一 stage 内の**表示**順」で、
  トーナメント表では決勝 (order 0) が上、3位決定戦 (order 1) がその下に来る。
  一方**実施順は3位決定戦が先** — 決勝を締めくくりにするためで、両者は依存関係が無いので選べる。
  「対戦試合」を出す箇所は必ず `compareByPlayOrder` (`@u15/ws-types`) を使うこと。
  `nextReadyMatch` / `nextOperatorAction` (`@u15/ws-types` の `tournamentFlow.ts`) が
  これを使っており、backend の自動進行と運営パネルは同じ規則で動く。
  なお `resolveMatches` / `downstreamOf` の `stage → order` ソートは依存解決のためのもの。
  ただし**予選リーグでは同一 stage に全リーグの試合が並ぶ**ため、`groupStage.ts` は
  `order = リーグ内の順 × リーグ数 + リーグ番号` としてリーグ間で衝突しないようにしている
  (衝突すると `compareByPlayOrder` が同値を返し、次に実施する試合が不定になる)。

### 13-4. 同点 (`winnerSide === null`) の扱い

`calculateBonusBreakdown` は勝者が定まらない決着では加点しないため、引き分けゲームのポイントは
アイテム×10 のみになる。1勝1敗や2引き分けで合計が並ぶのは**通常運用の範囲**で起こる。

- **リーグ / 予選リーグの試合**: 引き分けは正当な結果。そのまま確定でき、勝ち点1が付く。
- **勝ち上がりの試合**: `confirmResult` は勝者不在のままの確定を**拒否する** (詰み防止)。UI は
  まず「この結果で確定」(`acknowledgeTie`) だけを出し、これを押すと ①マップを変更して再試合
  ②審判裁定で勝者を指定 ③両者敗退 の3択が開く。`acknowledgeTie` は勝者を決めず
  `TournamentMatch.tieAcknowledged` を立てるだけの軽量な操作で、`armedMatchId` は
  そのまま残る (`status` は `awaiting_confirm` のまま)。観客の対戦表示画面はこのフラグを見て、
  運営が実際に再試合/裁定のどちらを選ぶかを待つ間もスコアと「引き分け」を見せてよいと判断する
  (`baseDisplayScene` / `TournamentStandby` 参照)。**この段階を挟まないと、運営が3択のどれかを
  選ぶまで観客には対戦中の続きのような盤面が出続ける。**
  `discardResult` / 巻き戻しは `tieAcknowledged` も `rematchPending` と同じく必ず落とす
  (`progress.ts` の `withoutTransientFlags`)。
  固定マップ運用 (その試合の実効マップが `null` でない = `mapForStage()` が返す) では、
  公式ルール「マップを変更して再試合」に従い別マップを指定しないと `discardResult` が通らない。
  大会全体はランダムでも、その回戦だけマップを指定していれば同じ扱いになる。

  **判定は形式ではなく試合ごと** (`isKnockoutMatch`)。`group-then-bracket` では1つの大会に
  予選 (引き分けOK) と決勝 (引き分け不可) が同居する。frontend も同じで、
  `ResultConfirmDialog` の `isLeague` は `awaiting.group !== undefined` で決める。

  **予選の同点は別の問題**: 試合の勝敗ではなく「順位が決まらない」ケース
  (勝ち点・合計ポイント・直接対決まで並ぶ) は再試合の対象ではなく、
  運営が決勝進出者を指名して解決する (13-8)。

### 13-5. WebSocket / HTTP

`FrontendMessage` は大会運営のコマンドとして
`tournament_bind` / `tournament_unbind` / `tournament_arm_match` /
`tournament_confirm_result` / `tournament_acknowledge_tie` / `tournament_discard_result` /
`tournament_reopen_match` /
`tournament_set_walkover` / `tournament_swap_sides` / `tournament_assign_program` /
`tournament_set_stage_map` / `tournament_set_match_map` / `tournament_set_qualifier` /
`tournament_exclude_qualifier` / `tournament_confirm_qualifiers` /
`tournament_set_display_view` / `tournament_set_bracket_view` / `tournament_set_group_view` /
`tournament_set_auto_play` /
`tournament_set_lane_count` / `tournament_arm_next` / `tournament_start_lanes` (13-9) /
`tournament_rescan` を持つ。
失敗は握りつぶさず `error` メッセージで理由を返す。

`tournament_set_stage_map` は運営中に回戦のマップを差し替える (`state.json` へ保存)。
準備済み (`armed`) の試合が同じ回戦なら、その場で `loadMap` し直す — 次の `arm` まで待つと
「変えたのに反映されない」ように見えるため。

`WsMessage` は `tournament_state` (`TournamentStatePayload | null`) を持ち、bind 中の
ルームへ丸ごと配信する。**同じペイロードを副レーンの部屋へも配る** — 分割画面の枠は
そちらへ join するので、配らないと枠が選手名も得点式も引けない (13-9)。後から開いた
ウィンドウには、`WsServer.getExtraJoinMessages` という汎用フック経由で `join_room` 直後に
リプレイする (`WsServer` / `LobbyRouter` は「大会」を知らない)。

| エンドポイント | メソッド | 説明 |
|---|---|---|
| `/api/tournament` | GET | 検出済み大会の一覧 |
| `/api/tournament/scan` | POST | `server/tournament/` の再走査 |
| `/api/tournament/import` | POST | 定義 JSON をボディで取り込み |
| `/api/tournament/upload` | POST | `.zip` / `.json` のアップロード |
| `/api/tournament/:id` | GET / DELETE | 詳細プレビュー (`{ state, definition }`) / 削除 |
| `/api/tournament/:id/reset` | POST | 進行状態のみ初期化 |
| `/api/tournament/:id/assign` | POST | プログラムライブラリのエントリをまとめて紐付け |
| `/api/tournament/:id/export` | GET | `?format=json / matches.csv / standings.csv / bundle.zip` |

> **ルーティング順序に注意**: `handleTournamentRequest` は固定セグメント (`scan` / `import` /
> `upload`) を `:id` パターンより先に判定する。逆にすると `id === 'scan'` と解釈されてしまう。

作成 UI (13-7) のために、`GET /api/tournament/:id` は配信用の `state` に加えて生の
`definition` も返す。`bracket.slots` や `program.file` は `TournamentStatePayload` に現れないため、
これが無いと編集画面が元の指定を復元できない。

`POST /api/tournament/import` は `?reset=1` で取り込み後に進行状態を作り直す。
`loadTournament` の噛み合わせ判定 (`stateMatchesDefinition`) は、定義から組み直した試合グラフと
**骨組みの指紋** (`id | stage | order | group | slotA種別+slotB種別の集合`) を突き合わせる。
participant id だけを見ていた頃は「参加者を変えずにルールだけ変えた上書き」も
「予選のリーグ分けの入れ替え」も素通りしていたが、指紋比較ならその全部が引っかかる。
それでも上書き保存では `?reset=1` を付けること (意図が明示される)。

**`slotA`/`slotB` は順序を無視し、2つの参照の集合として比較する。** 運営が `swapSides` で
先攻・後攻を手動入れ替えしても、`state.matches` はその場で変わるだけで `tournament.json`
には書き戻らない。順序込みで比較すると、`bind`/`rescan` のたびに毎回 `buildMatches(def)`
と食い違って「定義が変わった」と誤判定され、進行状態がまるごと消える。

運営中 (bind 中) の大会に対する `import` / `upload` の上書きと `assign` は拒否する
(`import` は 409、`upload` は `handleUpload` の仕組み上レスポンスが常に200固定なので
他の取り込みエラーと同じく `{ error }`)。オーケストレータが進行状態をメモリに握っているため、
裏から `state.json` を書き換えると食い違う。運営中の割り当ては WS の
`tournament_assign_program` を使う。

#### 13-5-1. 大会データの書き出し (`format=bundle.zip`)

`bundle.ts` の `buildTournamentBundle` が **取り込み口へそのまま投げ返せる `.zip`** を組む
(`tournament.json` + `programs/*.py`)。結果の書き出し (`exporter.ts`) とは目的が別 —
あちらは大会後の記録用で、取り込み直せない。

要点:

- **プログラムの実体は2箇所から拾う。** 定義の `program.file` (フォルダ/zip 由来) と、
  `state.programs[].catalogId` → `programCatalog` (作成 UI で割り当てただけの大会)。
  後者を拾わないと、画面で作った大会が「参加者だけの空の zip」になる。書き出す定義では
  どちらも `{ kind:'file', file:'programs/<参加者id>.py' }` に統一する。
- **既定では `state.json` を入れない。** 進行状態はこの PC のライブラリ ID を握っているので、
  そのまま持って行っても噛み合わない。移動先ではまっさらな大会として始まる。
  `progress: true` (`?progress=1`) のときだけ入れる — 下の「バックアップ」。
- **参加コード (`ParticipantDef.code`) は入れる。** 書き出しもバックアップも運営自身が
  移す・控えるためのもの (運営パネルでは大会の行の「大会データ...」の「最初から / 続きから運営できる形」) で、
  移した先で配った紙がそのまま使えるようにする。運営 PC 以外からの要求なら抜く
- **`.exe` は同梱しない。** `extractZip` の `allowedExtensions` (`.json/.py/.txt/.md/.map`) は
  意図的な防御線で、`zip.test.ts` / `TournamentStore.test.ts` に回帰テストがある。
  ここを緩めて往復を完全にするより、同梱を諦めて運営に知らせる方を選ぶ。
  512KB 超のファイルも同じ理由で外す (**自分の importer が弾く zip を作らない**)。
- 外した理由は `BundleResult.skipped` に日本語一文で積み、`X-Bundle-Skipped` ヘッダに
  `encodeURIComponent(JSON.stringify(...))` で載せる。ダウンロードのレスポンスなので
  本文には混ぜられない。フロントは `<a href>` ではなく fetch + Blob で受けてこれを読む。
- **マップは実体 (`maps/*.map` + `maps/index.json`) を同梱する。** マップ ID は PC ごとに
  `randomUUID` で採番され (既定の同梱マップも同じ)、別の PC では解決しない。見つからない ID は
  黙って無視される決まり (`definition.ts`) なので、放っておくとその試合だけ既定のマップで行われる。
  tournament.json / state.json の中の ID は書き出し側では**元のまま**にし、取り込み側が登録して付け替える。
- **マップ ID を持つ場所は `mapRefs.ts` の1か所に集めてある** (定義: `stage.map` /
  `stage.groupMaps` / `stage.bot.map`、進行状態: `decisions.stageMaps/matchMaps/
  decidedRoundRobinMaps`・`matches[].rematchMapCatalogId`)。書き出し (拾う) と取り込み
  (付け替える) が同じ訪問関数を通るので、新しい場所を足したらここだけ直す。

#### 13-5-2. バックアップ (`progress: true`)

中断した大会を別の PC で続きから運営する (電池切れ・不調の予備機への切り替え)。
形式の定数と型は `bundleFormat.ts` (書き手 `bundle.ts` と読み手 `importFromZip` が両方使うので、
循環を避けてここに置く)。

```
state.json   進行状態 (programs は空。matches の armed / in_progress は ready に戻す)
bundle.json  { version, kind: 'backup', exportedAt }  ← 読めない新しい版は取り込みが断る
```

- **持って行かないもの:** `programs` (ライブラリ ID なので、同梱の `programs/*.py` から移動先で
  `syncPrograms` が作り直す)、対戦中の盤面 (取り込み後の `bind` が ready に戻す既存の挙動)。
- **取り込み (`importFromZip`) の順序が要点。** ①マップを登録して ID の対応表を作る
  (`addMapCatalogEntryOnce` — 中身が同じなら既存を使うので、A→B→A でも増えない)
  ②定義・進行状態の ID を付け替える ③上書き対象があれば退避 ④置き換えて `loadTournament`
  ⑤**確定済み試合数を突き合わせる**。
- **⑤が無いと、失敗が成功に見える。** `loadTournament` は定義と噛み合わない進行状態を捨てて
  作り直す (読み込みを必ず成功させるため)。放っておくと「取り込めた」のに結果だけ消えている。
  突き合わせが合わなければ取り込み前の中身へ戻して `DefinitionError` にする。
- 上書きした側の `state.json` は `state.json.before-import-<時刻>` で残す (同じ大会を持ち回ると
  古い方で新しい進行を潰す事故が起きうる)。
- 取り込みの 1 エントリの上限は 2MB (`BUNDLE_ZIP_LIMITS`)。全試合のゲーム内訳を持つ
  `state.json` はプログラム 1 本ぶんの既定 (512KB) では足りなくなりうる。書き出し側のプログラムの
  上限は従来どおり 512KB のまま。

**リプレイの同梱 (`replays: true` / `?replays=1`、`progress` のときだけ効く)。** 既定では入れない
(重くなるので、見返したいときだけ選ぶ)。入れるのは、確定した試合の `roundResults[].replayFile` が
指しているものだけ — 置き場にある関係ないリプレイは入れない。見つからないもの・1エントリの上限
(2MB) を超えるものは入れず、`skipped` に理由を積む (バックアップ自体は成功させる)。zip の中は
`replays/<ファイル名>`。

- 取り込み (`importFromZip`) は、**検証を通って置き換えが済んでから**リプレイの置き場へ入れる
  (失敗した取り込みで置き場を汚さない)。名前の形と中身 (`isReplayRecord`) を確かめ、満たさないものは
  黙って捨てる (結果と違い、無くても大会は続けられる)。**同名のファイルが既にあれば上書きしない**
  (同じゲームのはず。ローカルのものを優先)。大会フォルダには残らない。
- リプレイを入れると zip の件数・総量が増えるので、取り込みの上限 (`BUNDLE_ZIP_LIMITS`) は
  件数 2000 / 総量 512MB まで上げてある (既定の 200 件 / 20MB だと、書き出せても取り込めない zip になる)。
  1エントリの 2MB は据え置き。

**state.json が保存される単位は「試合」。** `statusBridge` は試合の全ゲーム (2ゲーム制なら2つ)
が終わってから `commit` する。ゲームごとには保存しないので、試合の途中でハングすると、
その試合は最初から (1ゲーム目の結果も残らない)。

**ハングして書き出せないときは、ファイルのコピーで代替する。** `server/tournament` だけでは足りない —
マップ (`server/map-catalog`) とプログラム (`server/program-catalog`) のライブラリが別の場所にあり、
ID を握っているのはそちら。丸ごとコピーすれば ID がそのまま通じる。保存は一時ファイル +
rename のアトミックな置き換えで、書き込み中に落ちても半端な JSON は残らない (`.bak` からも復旧する)。

ZIP を書く実装 (`zip.writeZip`) は元々テスト用ヘルパー (`test/buildZip.ts`) にあったもので、
本番へ昇格させて `buildZip` はそれに委譲する薄い包みにした。読む側と書く側が同じ
`node:zlib` だけの実装で揃うので、外部の zip ライブラリは今も入っていない。

### 13-6. フロントエンド

| ファイル | 役割 |
|---|---|
| `lib/centeredBracketLayout.ts` | 【純関数】試合グラフ → カード座標と接続線のパス。決勝から winner-of / loser-of を逆に辿って左右2つの山に分け、決勝を中央の列に置く |
| `lib/bracketBlock.ts` | 【純関数】観戦画面のトーナメント表を、運営が選んだ型 (`TournamentBracketView`) に従って絞る (`focusBracketBlock`)。左右は `centeredBracketLayout` の `splitBranches` と同じ規則で決め、1回戦の山に絞った表は元の表での左右のまま描く (`soloSide`) |
| `lib/bracketSlots.ts` | 【純関数】組み合わせ編集のスロット操作 (`autoSlots` / `fitSlots` / 試合数の見積り) |
| `lib/tournamentResult.ts` | 【純関数】配信済みの `TournamentStatePayload` だけから表彰台を求める |
| `lib/koryuDisplay.ts` | 【純関数】得点の内訳をどちらのルールの式で見せるかの判定 (`ruleSet` + その試合が予選か決勝か) |
| `hooks/useFrozenTournamentState.ts` | 結果確定の直後だけ `tournamentState` を凍結する。確定と同時に `armedMatchId` が消えるため、対策なしだと表示名や得点式が一瞬だけ切り替わって見える |
| `components/FitArea.tsx` | 中身を親の空きいっぱいまで拡大・縮小して中央に置く入れ物 (`useFitScale`) |
| `components/MultiLaneDisplay.tsx` | 並列実行中の観戦画面。レーンの数だけ盤面を並べ、枠ごとに別のルームへ join する (13-9) |
| `ui/` | 画面共通の見た目 (色トークン・Button / Card / Dialog / Field / Tabs)。生の色や幕を各画面で書き起こさない |
| `components/tournament/TournamentMode.tsx` | `?mode=tournament` のルート。**大会運営の唯一の入口** |

`components/tournament/` は関心ごとに4つに分かれている。

| ディレクトリ | 中身 |
|---|---|
| `board/` | 表示部品。観戦画面 (`DisplayMode`) と運営席が共用する |
| `panel/` | 運営パネル。「今やること」+ 3タブ |
| `qualifier/` | 決勝進出者の確認と差し替え |
| `editor/` | 大会データの作成・編集フォーム (13-7) |

| ファイル | 役割 |
|---|---|
| `board/BracketView.tsx` | トーナメント表。接続線は SVG、カードは絶対配置の DOM |
| `board/LeagueTable.tsx` | リーグの星取表 + 順位表 (素の DOM)。予選では**そのリーグの試合・参加者だけ**を渡す |
| `board/QualifyingView.tsx` | 予選の表 ⇄ 決勝トーナメント表の切り替え。観戦画面へは運営の指定 `groupView` (出すリーグ) と `bracketView` (決勝表の型) を渡す。観戦画面の出し分け (`displayQualifyingPhase`) もここ。**位相の判断は予選リーグ / BOT対戦予選で共通**。予選リーグ・BOT対戦予選とも、1試合も確定していない間は星取表の代わりに `GroupIntroBoard` (組み分けと参加者名だけの紹介画面) を出す |
| `board/GroupIntroBoard.tsx` | 予選開始前の紹介画面と、参加者一覧の中身。対戦成績を一切出さず、リーグ分け (BOT対戦予選はエントリー1本。リーグ分けの無い形式は全員を1枚) と参加者名だけを見せる |
| `board/QualifierListBoard.tsx` | 決勝進出者の一覧の中身。`state.qualifiers` (実際に枠へ入る人) から組むので、決勝表の顔ぶれと必ず一致する |
| `board/EntryCardsBoard.tsx` | 名前の一覧をカードで見せる共通の盤面 (上の2つが使う)。10人を超えると列を増やす |
| `board/ParticipantListScreen.tsx` | 運営が選んだ名簿の画面。`displayView` が `'participants'` なら参加者一覧、`'qualifiers'` なら決勝進出者 |
| `board/BotStageBoard.tsx` | BOT対戦予選の表。エントリーリスト + 順位リスト (終わった人だけ載る) |
| `board/MatchCard.tsx` | 1試合のカード。3画面で共用 (`interactive` で操作の有無を切替) |
| `board/PlayerCard.tsx` | トーナメント表の1枠 (1試合の片側 = 1人)。名前と得点 (2ゲーム消化していれば勝敗数も) だけを持つ |
| `board/MatchInfoCard.tsx` | 対になる2枚の `PlayerCard` の間に挟む「対戦」そのものの情報 (試合ラベル・状態バッジ)。勝敗数や裁定理由といった試合結果そのものはここには出さない。**1試合につきカードは3枚** — 試合単位の情報を対戦者ごとに重複させないため |
| `board/matchStatusStyle.ts` | 試合状態の日本語ラベルと色。`MatchCard` と `MatchInfoCard` の唯一の情報源 |
| `board/TournamentStandby.tsx` / `TournamentFinale.tsx` | 観戦画面の待機画面と表彰画面。待機画面は、運営が表を固定している間は直前の試合の結果 (見出しのカード・表の強調・リーグの絞り込み) を出さない |
| `panel/TournamentPanel.tsx` | 運営パネルの骨格。「今やること」を固定し、下をタブで切り替える |
| `panel/MuteSwitch.tsx` | ヘッダーに常に出す消音スイッチ。`displayPrefs` の `muted` (SE) と `bgmMuted` を**まとめて**切り替える (設定ダイアログでは別々)。片方だけ消音なら「一部消音」で、押すと両方を消音にする。大会を選ぶ前でも出す (`TournamentPanel` の `audio`) |
| `panel/MapSection.tsx` | 「表示」タブの「マップを映す」。候補は backend が解決した `state.mapGuide` (`buildMapGuide`) をそのまま並べる。一度に映すのは1枚 (`previewMapId`、マップ管理の手動プレビューと同じ部屋の状態)。`armMatch` が自動で外す |
| `panel/NextActionCard.tsx` | 「今やること」1枚。`nextOperatorAction` の返り値をそのまま描く |
| `panel/LibraryTab.tsx` / `ProgressTab.tsx` / `DisplayTab.tsx` / `SettingsTab.tsx` | 各タブの中身 (同時に行う試合数は「設定」タブ / 13-9)。**観戦画面の表示の切り替えは `DisplayTab` に集める** (アナウンス・`displayView`・`groupView`・`bracketView`)。指定中かの判定 `displayPinned` はタブの見出しの印にも使う |
| `panel/AnnouncementCard.tsx` | 試合の合間に観戦画面へ出すアナウンスの文面と出し入れ (`set_announcement`)。「表示」タブの先頭に置く |
| `panel/ResultConfirmDialog.tsx` | 結果確定。勝ち上がりの同点はまず「この結果で確定」(`acknowledgeTie`) だけを出し、押すと3択が開く (13-4) |
| `qualifier/QualifierSection.tsx` | 決勝進出者の一覧と差し替え (予選リーグ。`QualifierPicker` は表のカードからも使う) |
| `qualifier/BotQualifierSection.tsx` | 決勝進出者の最終決定確認リスト (BOT対戦予選。多めに出して削る) |
| `editor/TournamentEditorDialog.tsx` | 大会データ作成・編集フォームの骨格 (13-7) |
| `editor/draft.ts` | 【純関数】フォームの下書き ⇄ `TournamentDefinition` の変換。形式を切り替えても入力が消えないよう全形式ぶんを平坦に持ち、**保存するときだけ**その形式が意味を持つ項目を `StageRules` に組み直す |
| `editor/ParticipantEditor.tsx` | 参加者の名簿。**上から順が選手番号**で、番号の小さい方が第1ゲームで先攻 |
| `editor/ParticipantRow.tsx` / `participantList.ts` | 名簿の1行と、名簿の操作 (まとめて追加・並べ替え・プログラムの選び直し) の純関数 |
| `editor/FormatRulesEditor.tsx` | 対戦のルール。出す欄を形式で分ける (`StageRules` の判別共用体と1対1) |
| `editor/QualifyingFields.tsx` / `MapFields.tsx` | ルールのうち予選の欄 (予選リーグ・BOT対戦予選) と、マップの欄 |
| `editor/PairingEditor.tsx` | 1回戦の組み合わせ (トーナメントのみ)。既定は標準シード配置の自動生成 |

**大会のときは運営パネルだけで進める。** 「今やること」の開始の段 (`StartControl`) に、
コントロール画面のフッターと同じ操作 (ゲームスタート / 第2ゲームへ / リセット) を、その時に押すべき
主ボタン1つ + 控えめな取り消し1つで出す (`RoomControl` を `TournamentMode` から渡す)。
大会運営中はコントロール画面のフッター (`BottomBar`) からこれらを消し、「大会運営ウィンドウを開く」だけにする
(同じ操作が2つの窓にあると、どちらを見ればよいか迷うため)。
**運営が送った `request_reset` は、その部屋で開始前に準備した試合も取り消す**
(`GameMessageDispatch` → `TournamentOrchestrator.cancelArmedInRoom`)。`statusBridge` がリセットで
準備を戻すのは対戦が始まった (in_progress) 試合だけで、開始前 (armed) の試合はリセットの前後で phase が
setup のまま変わらないため。`ServerManager.requestReset` には掛けない — `armMatch` と自動進行が内部で
呼ぶので、準備しようとしている試合を取り消してしまう。

**「今やること」に出すマップの案内は backend が解決する。** マップの決まり方は試合ごとに違う
(回戦ごと・リーグごと・3位決定戦の差し替え・再試合・毎回ランダム) ので、`plannedMapOf`
(`stageMaps.ts`) が準備時の `applyMapTo` と同じ解決順で見込みを出し、`buildMapGuide` が
「これから使うマップ (使い道つき・重複なし)」「次の試合のマップ」「毎回ランダムの使い道」に
まとめて `TournamentStatePayload.mapGuide` で配る。**`applyMapTo` を変えたら `plannedMapOf` も
合わせること** (運営が映したマップと実際に使うマップがずれる)。

**運営パネルは「今やること」を1枚だけ出す。** 状況に対して押すべきものは
`nextOperatorAction` (`@u15/ws-types`) で1つに定まるので、パネルはそれを描くだけで
判定を持たない。設定・一覧・巻き戻しはタブの下に置き、進めるだけなら触らせない。

大会の状態は `useGameState` が `tournament_state` を受けて保持する
(「サーバーが返す状態はクライアントにキャッシュしない」方針 = 分類 B。localStorage には置かない)。
新しいフックを作らないのは、control 画面で WebSocket が2本になるのを避けるため。

**ブラケット描画をハイブリッドにした理由**: Canvas だと DPR 対応・テキスト省略・当たり判定を
全部自前で書くことになり、静的な図には割に合わない。DOM だけだと bye や回戦数の変化で
接続線が破綻する。線だけ SVG にすれば両方の問題が消える。

**観客に見せるための拡大 (`fit`)**: `BracketView` / `LeagueTable` に `fit` を渡すと、
`FitArea` (= `useFitScale`) が親の空きに合わせて図ごと `transform: scale()` する。
文字サイズだけを上げないのは、カード幅・接続線・余白との比率が崩れ `centeredBracketLayout` の
座標計算にも手を入れることになるため。**`fit` の親は高さの決まった箱にすること** —
中身を絶対配置で流れから外すので、親が `height:auto` だと高さ 0 になって何も見えない。
`transform` はレイアウトサイズに影響しないので「拡大 → 再測定 → さらに拡大」の循環は起きない。
リーグ表は `fit` のとき星取表と順位表を横に並べる (縦積みだと高さで頭打ちになる)。

**星取表の並びはエントリー順で固定**: 行・列は `participants` (= seed 順) をそのまま使う。
順位順に並べ替えると、試合が確定するたびに表の行が動いて観客も運営も同じプレイヤーを追えなくなる。
順位で並ぶのは下段の順位表だけ。

**これから行う試合の強調**: `armedMatchId` (「この試合を準備」で確定) を
`BracketView.upcomingId` / `LeagueTable.upcomingMatchId` に渡すと、該当カード・該当セルが
金色になる。運営席 (`?mode=tournament`) と観戦席 (`?mode=display`) の両方で同じ見え方にする。

**表に出す名前と所属は、大会の `nameDisplay` で決まる** (`affiliation-player` 既定 /
`affiliation-full` / `player`)。計算は `@u15/ws-types` の `nameLabelOf` 1か所で、バックエンドの
`resolveParticipants` が参加者ごとに `displayName` / `displayAffiliation` として配信する。
**表は参加者の `name` / `affiliation` を直に読まず、必ず `boardLabelOf` を通すこと** (直に読むと
大会の設定が効かない)。`ParticipantName.tsx` の `affiliationOf` / `boardNameOf` / `hasAffiliation` は
その薄い包み。`displayName` が無い配信 (テストの手組みなど) は `name` / `affiliation` をそのまま使う。
**対象外 (プレイヤー名のまま)**: 対戦画面、参加者一覧 (常に所属・氏名・プレイヤー名)、
運営の作業用の一覧 (プログラム割り当て・決勝進出者の差し替え・BOT 予選の確認リスト)、結果 CSV (記録)。
理由は、運営は選手をプレイヤー名 (= プログラムの持ち主) で取り違えず指し示す必要があるため。
表側へ設定を配ると、名前を出す約9か所すべてが設定を知る必要があって漏れが出るため、
配信側で先に解決している。

**所属 (`ParticipantDef.affiliation`) の出し方**: 表・結果では `ParticipantName`
(`board/ParticipantName.tsx`) を通して名前の上に小さく1行添える。**対戦画面
(`MainWindow` / `MultiLaneDisplay`) は名前だけ** — 盤面の主役は2人しかおらず取り違えようが
ないので、所属まで出すと盤面に使える面積が減る。あちらの名前は `armedMatchNames` が別に引く。

**氏名 (`ParticipantDef.fullName`) は参加者一覧 (`GroupIntroBoard` → `EntryCardsBoard`) だけ**に出す。
`EntryRow.fullName` を渡すと「所属 / 氏名 / プレイヤー名」を横に並べる名簿の形になる。氏名が
未入力の人は `GroupIntroBoard` がプレイヤー名で埋め、同じ名前を2度出さないよう
`EntryCardsBoard` はプレイヤー名の欄を省く。表・結果・対戦画面は氏名を読まない。

高さを決め打ちするカード (`PlayerCard` / `MatchCard`) では、**所属を持つ参加者が1人でもいれば
全カードに所属の行を空ける** (`ParticipantName` の `reserve`)。人によって高さが変わると
`centeredBracketLayout` に渡す `cardH` が1つに決まらず、対戦カードと接続線の行き先がずれる。
行の高さ (`AFF_LINE_H`) は `ParticipantName` が唯一の出所で、`playerCardHeight` /
`matchCardHeight` がそれを足して自分の高さを出す。

### 13-7. 大会データ作成 UI

`TournamentEditorDialog` は **`tournament.json` をフォームで書くための道具**であって、
独自の保存経路を持たない。保存先は既存の取り込み口 `POST /api/tournament/import` なので、
手で書いた JSON・zip で取り込んだ大会と出来上がるものは完全に同じ。新しい大会形式を
足すときは、まず `definition.ts` のスキーマを広げてからこの画面に項目を足す。

**プログラムの割り当てを定義に書かない理由**: プログラムライブラリの `catalogId` は
その PC の `server/program-catalog` でしか通じない。配布物である `tournament.json` に
書くと別の PC で壊れるので、`POST /api/tournament/:id/assign` 経由で `state.json` 側へ保存する。
一方 `{ builtin: 'cpu' }` と `{ file: ... }` は移植できるので定義に残す。
編集時は `GET /api/tournament/:id` の `state.participants[].programCatalogId` から復元する。
別の PC へ持ち出すときは、この割り当てを `program.file` に焼き直してプログラムの実体ごと
固める書き出し (13-5-1) を使う。

**プレイヤー名の初期値 (`CatalogEntry.declaredName`)**: 参加者の名前欄は、プログラムを
選んだときにプログラム自身が名乗る名前で埋まる。抽出は backend の `programName.ts`
(`extractDeclaredName`) が担当し、`Client(name='…')` の文字列リテラル →
argparse の `--name` の `default` の順に見る。Python はパースせず、雛形
(`assets/lib-templates/pyCHaser.py`) の使われ方に合わせた正規表現で拾うだけ。
拾えなければ `undefined` で、名前欄は空欄のまま手入力に任せる。

> **雛形のままの `default='player'` も除外せずそのまま採用する。** 実際にスコアバーへ
> 出るのがその値である以上、隠すと表示と実態が食い違う。

`declaredName` は `index.json` に保存しない。JSON は `undefined` を落とすので
「名前が無い」ことを保存できず結局毎回読み直すことになるため、`listCatalogEntries` /
`getCatalogEntry` / `addCatalogEntry` で都度パースする方に統一している
(対象は数十件の小さな `.py` で、カタログを引くのはダイアログを開いたときだけ)。
名前の整形は TCP 経路と同じ `sanitizeName` (`network/TcpClient.ts`) を通し、
どちらの経路でも表示がブレないようにする。

上書き規則は `selectProgramAt` にある。`DraftParticipant.nameFromProgram` に
「自動で入れた値」を控えておき、`name` がそれと一致している間だけプログラムの
選び直しに追従させる。一度手で書き換えたら一致しなくなるので、以後は上書きしない。
名前を持たないプログラムへ替えたときは、選んでいないプログラム由来の名前が残らないよう
空欄へ戻す。`nameFromProgram` は保存対象ではない (`buildDefinition` は `name` しか見ない)。

**シード配置の共有**: 「手動で指定する」の初期値は、サーバーが自動生成するのと
寸分違わぬ並びでなければならない。そのため `seedOrder` / `bracketSizeFor` / `stageCountFor` /
`stageLabel` / `balanceBracketHalves` / `autoGroupAssign` / `groupLabel` / `slotPlaceholder` は
`@u15/ws-types` (`tournamentPairing.ts`、`slotPlaceholder` は `tournamentMatch.ts`) に置き、
`apps/backend/src/tournament/bracket.ts` はそこから re-export している。二重定義すると必ずズレる。

**配置の優先順位**: ①シード配置を守る ②左右のバランスを取る ③崩れるときは左
(同じブロックなら上) を多くする ④勝ち残っている人の消化試合数の差を小さくする —
の順に強い。自動生成の並びは `seedOrder` → `pointSymmetricBracketOrder` →
`balanceBracketHalves` の順に通す。**この順序を入れ替えると右山だけ「下が多い」並びになる。**

- `pointSymmetricBracketOrder`: 向かい合うブロックは線対称ではなく**点対称**
  (第1シードが左上なら第2シードは右下)。最上位の左右だけでなく、その下のサブブロック
  同士にも再帰的に効く。各ブロックの下半分のカードの順を反転するだけなので、
  誰と誰が当たるかは変わらない。
- `balanceBracketHalves`: bye は上位シードの対面に入るため、bye の数によっては上 (左) だけが
  1人少なくなる (7人なら 左3/右4)。**各階層のブロックで**再帰的に上下を入れ替えて揃える。
  これも鏡像なのでシード配置は無傷。代わりに第1シードが右山へ来ることがある。

**運営が手で組んだ並び (`bracket.slots`) にはどちらも適用しない。**

**順序は3種類あるので混ぜない**: ①表示位置 = `TournamentMatch.order` (表の縦の並び。
`centeredBracketLayout` / `finalMatchOf`) ②実施順 = `compareByPlayOrder` (運営パネルの
試合一覧・結果CSV・`nextReadyMatch`) ③依存順 = stage 昇順 (`resolveMatches` /
`downstreamOf`)。**実施順の定義は `compareByPlayOrder` の1箇所だけ**に置く。

**試合番号** (`TournamentMatch.no`): 表示位置とは別物で、`matchNumbers` (`bracket.ts`) が
①**大会開始時に両者が決まっているカードを先に** ②その中は「そのカードに入る**弱いほうの
選手**が弱い順」で振る。8人なら①が一様なので 第1試合=1位-8位、第2試合=2位-7位、
第3試合=3位-6位、第4試合=4位-5位。想定出場者は「シード上位が勝ち上がる」
前提で解くので実際の勝敗を見ず、大会前に全試合の番号が決まる。配置が再帰的点対称なので
番号付けも再帰的点対称になる (16人なら表の上から 1 8 5 4 3 6 7 2)。

①が効くのは、不戦で上がった者どうしのカードと下の回戦の勝者を待つカードが同じ段に
混ざるとき。bye は1回戦にしか無いので**実質2回戦だけ**で、9人の2回戦
「1位-(8位/9位の勝者)」「2位-7位」「3位-6位」「4位-5位」なら後ろ3つを先に消化する
(②だけだと8位-9位を戦ったばかりの選手が連戦になる)。その段では番号と表の位置の
再帰的点対称な対応は崩れるが、**番号 = 実施順**の関係のほうを優先している。

**不戦の枠は「試合」として扱わない** (`isByeMatch`): 試合番号を消費せず (ラベルは回戦名だけ)、
運営パネルの試合一覧・完了カウントにも出さない。5人なら実戦は 4位-5位 の1試合だけなので
それが第1試合になる。**結果CSVにだけは記録として残す** (`(不戦)` / 決め手「不戦勝」) —
一覧は運営の作業リスト、CSV は記録、と役割が違うので揃えないこと。

**不戦勝が確定するのは「運営開始」の瞬間** (`TournamentState.startedAt`):
作った直後の大会は `startedAt` が null で、`buildMatches` は
`ResolveContext.started = false` で解くため bye に結果を入れない。大会一覧の進行が
0/7 ではなく 3/7 から始まってしまうため。`TournamentOrchestrator.bind` (運営開始) が
時刻を入れて解き直し、そこで初めて `walkover` が立つ。時刻は最初の bind で固定され
(bind し直しても動かない)、`resetTournamentState` で null に戻る。
**開始前でも不戦で上がる選手は次の回戦に現れる** — 誰が上がるかは対戦を待たずに
決まっているので、`resolveSlot` が確定前でも解く (`walkoverWinnerOf`)。
組み合わせ表としては先に見せてよく、立たないのは結果と `done` だけ。
デモの作り直し (`autoPlayRunner.restart`) は運営中なので開始済みのまま組み直す。
不戦まわりの先攻・後攻は2段階に分かれる。**不戦の枠そのもの** (`assignWalkoverSides`) は
上がる選手を常に先攻に固定 (対戦しないので固定したほうが読みやすい。1ゲーム制でも同じ)。
**不戦通過者の次の回戦** (`assignSidesAfterWalkover`) は1回戦を免除された選手が必ず
1ゲーム目の先攻 (不戦通過者同士のカードは上位シードが先攻・下位シードが後攻)。
この2つで「**対戦相手が最初から決まっているカードは、どの回戦でも上位シードが先攻**」に
揃う — 1回戦は `seedOrder` の並びがそのまま上位シード = slotA なので、足りないのは
不戦通過者同士のカードだけ (bye は1回戦にしか無いので実質2回戦だけ)。
相手が勝ち上がり待ちのカードは、誰が来るか決まっていないので対象外。
さらに **表示位置を先攻・後攻に合わせる** (`alignDisplayToSides`: 先攻側の子カードを上、
後攻側を下。こうしないと接続線が交差する)。後ろ2つは**2ゲーム制だけ** — 1ゲーム制は
「試合ごとに `sideCoin` でランダム」の仕様のままで、表の位置と先攻・後攻は無関係に扱う
(位置を追従させると大会ごとに並びが変わり、点対称もバランスも崩れる)。
いずれも `maybeSwapSides` のあとに上書きする。`assignSidesAfterWalkover` が入れ替えるのは
不戦の枠を子に持つ親 (= 2回戦のカード) だけなので、**実戦のカード同士が入れ替わることは
無い** — 動くのは必ず不戦のカード (非表示) との間で、実戦のカードの相対順序は保たれる
(絶対位置は1段ずれることがある)。

**試合順** (`nextReadyMatch`): ①回戦順 ②消化試合数の少ない人がいるカードを先に
(2人のうち少ないほうで比較) ③実施順 (`compareByPlayOrder` = 試合番号の昇順)。
3位決定戦が決勝より先になるのは、そちらのほうが弱い選手を含むため (THIRD の `no` は 0)。
②を③に任せることはできない — 番号はシード前提で振ってあり、14人の準々決勝は上から
4人/3人/4人/3人 のブロックになるので、番号だけで決めると遅れている人を追い越す。
「開始時に両者が決まっているカードを先に」は②ではなく**番号の側**に入れてある —
②は `min` なので、勝ち上がり待ち (0試合と1試合) と開始時確定 (0試合と0試合) は
どちらも 0 で並んでしまい、決着は③に落ちるため。

なお消化試合数の差は**高々2が理論値**で、試合順では下がらない。初期位置 (初めて対戦する段)
を e とすると差の上界は `e_max - e_min + 1` で、bye がある限り e ∈ {1,2} だから2。
全員の試合数を揃えたいなら予選リーグ形式を使う。

**回戦ごとのマップ**: 「ルール」欄の下に回戦ぶんのセレクトを出し、`stage.map.bracketStages`
(`null` は大会の設定に従う) として保存する。回戦数はトーナメントなら参加者数
(`stageCountFor(参加者数)`)、予選ありなら進出者数 (`draft.bracketStageCount`)
で決まるので、人数を減らして回戦が減ったら余った指定は保存しない。
**予選ありのとき index は決勝トーナメント相対** (0 = 決勝Tの1回戦)。予選の節は
「大会の設定」に従うだけなので画面に出さない (節数の算出を frontend に二重定義しないため —
運営画面では backend が配る `stageLabels` を使う)。
3位決定戦は決勝と同じ stage を共有するため、回戦ごとの指定 (`stageMaps`) だけでは
決勝と書き分けられない。個別に上書きしたいときは `OperatorDecisions.matchMaps`
(試合ごとのマップ差し替え。対象は3位決定戦のみ、`isConsolationMatch` で判定) を使う。
解決順は「再試合の指定 → 試合ごとの差し替え (3位決定戦のみ) → 回戦ごとのマップ」
(`stageMaps.ts` の `mapForMatch`)。
運営中は編集画面が開けないため、差し替えは運営パネルから行う
(回戦ごとの指定は `tournament_set_stage_map`、3位決定戦の個別指定は `tournament_set_match_map`)。
リーグの節には用意していない (節数の算出を frontend に二重定義することになるため)。

**参加者 id の扱い**: 表示順がそのまま `seed` (選手番号 = 第1ゲームの先攻順) になる。
新しい行には `p01`, `p02`, … を採番するが、**既存の大会を編集するときは元の id を必ず保つ**。
`state.json` の `programs` マップと `bracket.slots` が id で参照しているため。

**別名保存**: 編集中に「別名で保存」を押すと大会ID に空いている `<元のid>-2` が入る。
保存先は同じ `POST /api/tournament/import` で、新しいフォルダを作るだけなので
**元の大会の進行状態には触れない** (`?reset=1` を付けない)。去年のデータを土台に
今年のを作る / 予選の組み分けだけ変えた案を残す、といった使い方を想定。

**大会ID の変更 (改名)**: 大会ID 欄は新規作成でも編集でも入力できる。編集中に
「別名で保存」を使わずID を書き換えると改名で、`POST /api/tournament/import?reset=1&from=<旧id>`
を投げる。バックエンドは**取り込む前にフォルダごと `fs.rename` する**
(`TournamentStore.renameTournament`)。

> **新しい id で取り込んで古いフォルダを消す作り方にしないこと。** 定義に書ける
> `program: { kind: 'file', file: 'programs/x.py' }` の実体はフォルダの中にあり、
> 作り直すと付いてこない ⇒ `syncPrograms` が「プログラムが見つかりません」を出す。

改名の拒否条件は改名を実行する前に判定する (どちらの大会も壊さない):
新旧どちらかが運営中なら 409、改名先が既にあれば 409、id が不正なら 400。
`state.json` の `tournamentId` は `readState` が引数の id で上書きするので触らない。

### 13-8. 予選のある形式 (`group-then-bracket` / `bot-then-bracket`)

予選を行い、その上位が決勝トーナメントへ勝ち上がる2形式。予選の中身 (リーグの総当たりか、
運営BOT との1試合か) と順位の付け方だけが違い、**試合グラフ・決勝進出者の確定・観戦画面の
出し分けは完全に共通**の骨格に乗る。共通部分を先に、形式ごとの差分をあとに書く。

#### 形式の判定は述語を通す (最重要)

`format` の比較を直に書くと、あとから足した形式が黙って別の枝へ落ちて事故になる。
「予選がある」の意味で書く判定は**必ず `hasQualifying`** を通すこと — ここを
`format === 'group-then-bracket'` と書くと、BOT対戦予選が決勝進出者の確定ゲートを
素通りして決勝が始まってしまう。

| 述語 | true になる形式 | 「何が言いたいか」 |
|---|---|---|
| `hasQualifying` | `group-then-bracket` / `bot-then-bracket` | **予選がある** = 決勝進出者の確定を挟む |
| `hasBotStage` | `bot-then-bracket` | 予選が**BOT対戦**である。順位の付け方・予選マップ・表の分岐だけ |
| `hasBracket` | `single-elimination` / 予選のある2形式 | 勝ち上がりの表を持つ |

予選リーグ固有のもの (星取表・リーグ数・所属リーグ) は `format === 'group-then-bracket'` で
直に分ける。`StageRules` が判別共用体なので、この比較でその形式にしかない項目へ辿れる。

#### 試合グラフは1本にまとめる

```
stage 0 … g-1     予選の各節 (全リーグが同じ stage を共有。group を持つ)
stage g … g+b-1   決勝トーナメントの各回戦 (group は undefined)
```

id は予選が `G1-D1M1` (Gリーグ番号-D節-M試合)、決勝が `SF1` / `FINAL` / `THIRD`。
**予選が必ず先の stage に来る**ことが、`resolveMatches` が `group-rank` を単一パスで
解ける根拠になっている。この並びを崩さないこと。

#### 拡張点は `MatchSlotRef`

```ts
| { kind: 'group-rank'; group: number; rank: number }   // 「Aリーグ 1位」
```

これ1種類を足すだけで、既存の slot 解決・bye の自動確定・下流の巻き戻しがそのまま効く。
`resolveSlot` は `ResolveContext`（リーグの参加者構成・勝ち点・運営の差し替え）を見て解く。
**リーグの試合は `byId` から取ること** — 引数の配列をそのまま見ると、このパスで bye が
自動確定したぶんや、組み立て直後で `resolvedA/B` がまだ空の状態を読んでしまう。

#### 予選リーグ (`group-then-bracket`)

予選を N リーグ (既定2) の総当たりで行い、各リーグの上位 M 名 (既定2) が決勝トーナメントへ
勝ち上がる。

##### 1回戦のクロス配置

決勝の1回戦は「(順位昇順, リーグ番号昇順) をシード1..N として `seedOrder` で並べる」だけ。
2リーグ×上位2なら シードは `A1,B1,A2,B2` → `seedOrder(4)=[1,4,2,3]` → `A1,B2,B1,A2` と並び、
準決勝が **A1-B2 / B1-A2** という定石の配置になる。専用の組み合わせロジックは持たない。

> 3リーグ以上では1回戦で同リーグ同士が当たる組み合わせが出うる。既定の2リーグでは起きない。
> 起きた場合は運営が枠を入れ替えて回避できるので、専用の回避ロジックは入れていない。

その順位に届く人数がいないリーグの枠は、**組み立ての時点で `bye` にする**。
`group-rank` のまま残すと順位表に行が無く、`loadTournament` の中で落ちる。

##### 決勝進出者の自動判定と手動差し替え

`qualifiers.ts` が `QualifierSlot[]` を作り、配信ペイロードに載せる。

| フラグ | 意味 |
|---|---|
| `pending` | 予選がまだ終わっていない |
| `tied` | 順位表でこの順位が同着 |
| `ambiguous` | 同着が「上がる/上がらない」の境目をまたいでいる = 運営が決めるべき |
| `bye` | 参加者が足りずこの枠は不戦 |

`ambiguous` は「最後の枠と、その次の人が並んでいる」ときだけ立てる。上位内だけで
並んでいる (両方上がる) のは運営が決めることが無いので `tied` だけ。

手動指定は `state.json` の `decisions.qualifiers`（キーは `"<group>:<rank>"`）へ。
`decisions.stageMaps` と同じ二層構造で、配布物の `tournament.json` は書き換えない。
`tournament_set_qualifier` は次を拒否する:

- そのリーグの所属でない人
- 差し替えた**あと**の決勝進出者で重複が出る場合 (自動判定は位置で埋まるので玉突きが起きる)
- その枠を使う1回戦が準備中・対戦中のとき (先にリセットしてもらう)
- 実施済みのとき (`cascade` を付ければ結果ごと巻き戻して差し替える)

読み込み時に、今の定義から見て意味を失った指定は黙って捨てる。残すと `armMatch` が
「参加者が見つかりません」で落ちる — しかも本番の対戦直前に落ちる。

#### 観戦画面に何を出すか

観戦画面の表示は、運営パネルの「表示」タブ (`DisplayTab`) から切り替える3つの軸で決まる。
どれも `armedMatchId` と同じくプロセス内の状態 (`Binding`) で、`state.json` には残さない。
軸ごとに独立していて (`displayView` を固定したまま `bracketView` を選べる)、既定はすべて `'auto'`。
ただし `displayView` だけは、**結果を持つ試合 (不戦の枠を除く) が1つも無い大会を bind したとき
`'opening'` から始まる** (運営開始直後にいきなり対戦表を出さないため。開き直すたびに開幕し直さないよう、
試合が済んでいれば `'auto'`)。オープニングは静止画で待ち、運営の `tournament_play_opening` で
`openingStartedAt` (流し始めた時刻) が入ってから演出が進む。開会式の進行は会場ごとに違うので、
時間ではなく運営の合図で流す。`'opening'` を選び直すか armMatch で null に戻る。
観戦画面は経過時間から段を決めるので、流し終えたあとに開き直した画面は参加者一覧から出る。

| 軸 (`TournamentStatePayload`) | 選べる値 | 使える形式 | 効くところ |
|---|---|---|---|
| `displayView` (どの画面) | `'auto'` / `'groups'` / `'bracket'` / `'participants'` / `'qualifiers'` / `'opening'` | 名簿の `'participants'` とオープニングは全形式、それ以外は予選のある形式 (`displayViewAvailable`) | `displayQualifyingPhase` と `displayScene`。名簿とオープニングは armMatch で `'auto'` に戻る (`resetsOnArm`) |
| `bracketView` (決勝表の型) | `'auto'` / `'whole'` / `'left'` / `'right'` / `'quarter'` | 勝ち上がりの表を持つ形式 (`hasBracket`) | `BracketView` (`focusBracketBlock`) |
| `groupView` (出すリーグ) | `'auto'` / `'all'` / リーグ番号 | 予選リーグでリーグが2つ以上 | `QualifyingView` |

選べる値の判定はバックエンド (`setDisplayView` / `setBracketView` / `setGroupView`) が拒否し、
運営パネルの選択肢の出し分けも同じ規則で行う (`displayViewAvailable` は ws-types の1か所)。

**運営席 (`?mode=tournament`) のタブとは連動させない。** 観客には予選表を出したまま、
手元で決勝の組み合わせを確認したい場面があるため、運営席のタブはローカル state のまま、
観戦画面はサーバー配信の値だけを見る。`QualifyingView` は `phase` を
渡されたらそれに従い、渡されなければ自前のタブと自動追従で動く。

**名簿 (`isListDisplayView`: 参加者一覧 / 決勝進出者)** は大会の流れの中では自動で出ない。
`displayScene` が待機・準備画面 (waiting / standby) を `'list'` の場面に置き換える —
アナウンスより弱く、マッププレビューより強い。対戦中・結果表示・表彰には割り込まない。
**`armMatch` が `displayView` を `'auto'` に戻す** (戻さないと、次の試合が終わった待機画面で
また名簿が出る。アナウンスを `visible: false` に戻すのと同じ扱い)。

**表を固定している間 (`isTableDisplayView`、または予選表でリーグを指定している間) は、
`TournamentStandby` が直前の試合の結果を出さない。** 見出しのカードだけでなく、表の強調と
「そのリーグだけ大きく出す」動きも止める。ただし「1試合も確定していないときの紹介画面」の
判定には実際の直前の試合を使う (隠すために null にすると、試合が済んだあとも紹介画面に戻る)。

`bracketView` の各型は `bracketBlock.ts` の `focusBracketBlock` が絞る。`'auto'` は具体的な型を
選んで委ねる: 4回戦以上の表で、基準の試合 (準備済み → なければ直前に確定した試合) が
1回戦ならその側の山、準々決勝以降なら `'quarter'`、それ以外は全体。
**片側の山に絞るときは3位決定戦を含めない** (相手の山を隠すので片側しか埋まらない)。
左右は `centeredBracketLayout` と同じく表示位置 (`order`) で決め、絞った表も元の表での
左右のまま描く。**予選のある形式の決勝表は `focusId` を渡さない** (`QualifyingView` は
`bracketView` だけを渡す) ので、`'auto'` で絞るのは予選のない大会だけ。

`'auto'` の解決は `displayQualifyingPhase` (純関数。配信された state だけで決まるので、
どの窓で開いても・いつ開いても同じ画面になる):

- 予選が終わっていない → 予選表
- **予選が終わっても自動では決勝表へ移らない。運営が決勝進出者を確定する
  (`qualifiersConfirmed`) まで予選の最終結果を出し続ける** (`holdingResult: true` →
  `TournamentStandby` は最終試合の結果カード (勝者・スコア) は出したまま、
  ラベルだけ「予選リーグ 最終結果」に差し替える。カードごと消すと、最後の試合だけ
  結果を見せずに表へ飛んだように見えてしまう)
- 確定済み → 決勝トーナメント表
- 全工程が終わったうえで決勝側を見ていれば表彰画面 (`shouldShowFinale`)

> **時間では切り替えない。** 運営が同点の枠を見直す前に画面が進んでしまい、
> 確認を挟む意味が無くなるため。

#### 決勝進出者の確定

`tournament_confirm_qualifiers` → `TournamentOrchestrator.confirmQualifiers`。
`state.json` の `decisions.qualifiersConfirmed` に持つ (運営の判断なので `armedMatchId` のような
プロセス内状態ではなく、再起動しても残す)。

不変条件が2つ:

- **予選が終わっていない間は必ず false。** 配信時に `qualifiersConfirmedOf` が
  `isGroupStageDone` と AND を取り、`commit()` は予選が未完了に戻った時点で
  保存値も落とす。**試合を書き換える経路はすべて `commit()` を通る**ので、
  巻き戻しの種類 (reopen / discard / walkover / cascade) ごとに書かなくてよい。
- **確定するまで決勝トーナメントの試合は `armMatch` できない** (日本語エラー)。
  自動判定は必ず枠を埋めるので、関門が無いと同点の枠を誰も見ないまま決勝が始まる。
  予選の試合は確定前でも準備できる。

確定後の `setQualifier` は確定を外さない — 決勝表を出したまま差し替えを反映させたい
場面 (組み合わせを見て気づく) があり、そこで観戦画面が予選表へ戻ると混乱するため。

**表彰画面は決勝トーナメントだけを出す** (`TournamentFinale`)。予選の試合を混ぜると
`centeredBracketLayout` が節ごとに列を作り、列見出しが「Aリーグ」になって表が壊れる。
予選の最終結果は運営パネルから `'groups'` を選べばいつでも出せる。

##### リーグ表の並べ方

予選リーグを横に並べるとき、**リーグごとにプレイヤー数が違うと星取表の高さが変わり、
その下の順位表の位置がずれる。** `LeagueTable` に `gridCells` を渡すと、まとめる div を
外して「見出し / 星取表 / 順位表」の3つの塊をそのまま返すので、呼び出し側の CSS グリッド
(3行 × リーグ数列、`grid-auto-flow: column`) の行にそろう。
**`grid-auto-flow` を `column` にすること** — 既定の `row` だと1リーグぶんの3つが
横に並んでしまい、見出しと表が入り乱れる。

凡例 (○ 勝ち / △ 引き分け / × 負け / ・ 未実施) は星取表のすぐ下に置く。順位表の下だと
何の記号の説明なのか離れて分かりにくい。

##### 通過ラインの強調

順位表は **決勝トーナメントへ上がる順位までを金色にし、その直下に線を引く**
(`LeagueTable.advanceCount` ← `advancePerGroupOf(stage)`)。1位だけを金色にすると、
予選でいちばん知りたい「あと1つ上がれば通過」の境目が観客にも運営にも見えない。
色だけに頼らないよう「上位 N 名が決勝トーナメントへ進出」の注記を表の下に添える。
予選を持たない単独リーグでは `advanceCount` を渡さず、1位 (優勝者) だけを金色にする。

塗る対象は既定では**順位表の位置**。予選の途中は枠 (`qualifiers`) がまだ埋まっていない
(`pending`) ので、枠を見て塗ると通過圏が消えてしまう。運営が枠を手で差し替えたリーグだけ
`QualifyingView` が `qualifiedIds` に実際に上がる人を渡し、色をその人へ移す。
**通過ラインの位置 (線) は差し替えがあっても動かさない** — 線は順位の境目であって、
誰が上がったかとは別の情報だから。

##### リーグごとのマップ

総当たり (`league` 全般、`group-then-bracket` の予選) は「①勝ち点 → ②合計ポイント →
③直接対決」で順位を決めるため、②はマップのアイテム数・配置に依存する。**同じリーグ内で
対戦カードごとに違うマップを使うと②の比較が壊れる**ので、マップは常にリーグ単位 (`group`)
でしか決められない。判定は `isLeaguePointsMatch` (`@u15/ws-types`) 1箇所 — `league` は常に対象、
`group-then-bracket` は予選 (`group` あり) だけが対象で、`bot-then-bracket` の予選は対象外
(全参加者が同一マップを使う前提を別軸の `validateBotStage` が強制している)。

`StageRules.groupMaps` (index = group) が per-league の指定で、要素は
`catalogId` (固定) / `'random'` (そのリーグだけ別にランダム生成) / `null` (大会全体の設定に
従う)。`stageMaps.roundRobinMapPlanFor` がこれと `stage.map.catalogId` から実効方針
(`{ kind: 'fixed' }` / `{ kind: 'random' }`) を1つに解決し、`matchCommands.applyMapTo` が
`mapForMatch` より優先して使う。

ランダムのときは「初回に生成してライブラリへ保存し、以後は同じマップを使い回す」
(`resolveRandomRoundRobinMap`)。決定値は `state.decisions.decidedRoundRobinMaps` に
`decisionKey` (リーグごとなら group 番号の10進文字列、全リーグ共通なら `'*'`) で固定する
— 対戦カードごとに `generateRandomMap()` を呼び直すと、リーグ内なのに条件が変わってしまう。
**競合の心配が無い根拠は `canRunInSideLane`**: `isLeaguePointsMatch` が true の試合は
常に主レーンで1試合ずつ進むので、「無ければ生成して保存」を複数レーンが同時に行うことは
構造的に起きない。

やり直し (`discardResult` の `rematchMapCatalogId`) はこの種の試合には効かせない —
`isLeaguePointsMatch` が true の試合にマップ指定を渡すと拒否する。効かせるとリーグ内で
1試合だけ違うマップになり、上の前提が崩れる。

作成 UI (`editor/MapFields.tsx` の `GroupMaps`) はリーグごとに
「大会の設定に従う」/「このリーグだけランダム生成に固定」/ ライブラリのマップ、を選べる。
参加者を減らしてリーグ数が減ったときの残骸は `matchGraph.sanitizeDecidedRoundRobinMaps`
が捨てる (`'*'` は group 数に関係なく常に残す)。


#### BOT対戦予選 (`bot-then-bracket`)

運営が用意した1つの BOT を基準器として、全参加者が**同一 BOT・同一マップ**と1試合ずつ戦い、
獲得ポイントで順位を付ける形式。予選の試合数が参加者数と等しくなる (総当たりは nC2 で爆発する)。

##### 予選を「1グループの予選」として組む

これが設計の要。BOT対戦予選の全試合を `group: 0` / `stage: 0` に置くと、
予選リーグのために作った機構がまるごと再利用できる:

```
stage 0     予選 (参加者ごとに BOT と1試合。group は常に 0)
stage 1..   決勝トーナメントの各回戦 (group は undefined)
```

| 再利用できるもの | 変更 |
|---|---|
| `MatchSlotRef` の `group-rank` による1回戦の参照 | なし |
| `progress.resolveMatches` / `downstreamOf` / `isKnockoutMatch` | なし |
| `groupStageCount` / `isGroupStageDone` | なし (`group` の有無で数えているため) |
| `qualifiers.computeQualifiers` / `stageMaps.resolveStageMaps` | 引数を足しただけ |
| `buildBracket(..., { firstRoundRefs, stageOffset })` | なし |

試合 id は `B-M1` … `B-Mn`。`buildBotStage` (`botStage.ts`) が予選と決勝を1本にして返す。

`groupCount` は持たない (常に1グループ)。進出人数は **`advanceCount`** という名前で、
予選リーグの `advancePerGroup` (各リーグから上がる人数) とは意味が違う。
予選が1グループなので値としては一致するため、両者をまとめて読みたい箇所では
`advancePerGroupOf(stage)` を使う。

##### BOT は予約 id を持つ合成参加者

`TournamentDefinition.participants` には**入れない**。エントリー数・順位表・決勝トーナメントから
自動的に外すためで、代わりに `resolveParticipants` が配信ペイロードの `participants` にだけ
`BOT_PARTICIPANT_ID` (`'__bot__'`) を末尾に合成する。

```
stage.bot.program → syncPrograms → state.programs['__bot__'] → resolveParticipants
                                                                   ↓
                        試合の slot は普通の { kind: 'participant' } でこの id を指す
```

おかげで `armMatch` / `MatchCard` / `BracketView` / `exporter` は**BOT を知らないまま動く**
(どれも `participants` から id 引きしているだけ)。`ResolvedParticipant.isBot` は表示の印
(🤖) と、順位表から外す判定にだけ使う。

BOT のプログラムは参加者と同じ二層構造 — 同梱ファイル (`file`) は `tournament.json`、
ライブラリ割り当ては `state.programs` (`/api/tournament/:id/assign` に `__bot__` を渡す)。

##### 順位は 合計ポイント → 一撃 → アイテム

`computeStandings` の `rankBy` で切り替える。

| `rankBy` | 使う形式 | 並べ方 |
|---|---|---|
| `'league-points'` (既定) | `league` / `group-then-bracket` | 勝ち点 → 合計ポイント → 直接対決 (公式ルール) |
| `'total-points'` | `bot-then-bracket` (`ruleSet: 'maizuru'`) | 合計ポイント → 一撃ボーナス → アイテムポイント |
| `'koryu-bot-score'` | `bot-then-bracket` (`ruleSet: 'koryu'`) | 合計ポイント (`koryuBotRoundScore` の和) だけ。交流大会ルールには一撃・アイテムの内訳が無いのでタイブレークせず同着に倒す |

**`'league-points'` は1ビットも変えていない。** 公式ルールがタイブレークの連鎖を定めているので、
`'total-points'` はその外側に足した別系統。全員が BOT としか戦わない以上「直接対決」は
成立しないため、代わりに合計ポイントの内訳で割る。どれを使うかは `rankByOf`
(`matchGraph.ts`) が形式と `ruleSetOf(def)` から決める1箇所に閉じてある。

内訳 (`StandingRow.itemPoints` / `strikePoints` / `sweepPoints`) は `m.result.roundResults` から
積む。`set` は不戦勝で `null` になるが `roundResults` は必ずあるため。side → team-index の
引き直しは `scoring.ts` の `roundItemPointsFor` / `roundStrikeBonusFor` / `roundSweepBonusFor`
に閉じてある (再実装しないこと)。

`totalPoints` の算出元は `set.totals` のまま — 既存の順位計算を動かさないため。

##### 決勝進出者は「多めに出して削る」

予選リーグの枠ごとの差し替え (`decisions.qualifiers`) とは別に、**除外リスト**
(`TournamentState.decisions.exclusions`) を持つ。

```
computeQualifierCandidates → 上位 advanceCount 人 + その最下位と同順位の人 全員
                                    ↓ 運営が ✕ を押す
tournament_exclude_qualifier { participantId, excluded, cascade? }
                                    ↓
qualifiers.autoPick が「除外を除いた並びの rank 番目」を返す
   → computeQualifiers と progress.resolveGroupRank の両方に一度で効く
```

`autoPick` 1箇所に閉じているので、除外の反映漏れが構造的に起きない。

**`confirmQualifiers` は同点が残っていても通す。** 自動判定は必ず決定的に枠を埋めるので
決勝は始められるし、ここで弾くとオートプレイ (順位表の並び順で自動確定する仕様) が止まる。
「人数を合わせてから押す」の誘導は `BotQualifierSection` (フロント) の役目。

除外で決勝進出者が変わる決勝トーナメントの試合は、`setQualifier` と同じく `cascade` 確認を
挟んで巻き戻す (`TournamentOrchestrator.setQualifierExclusion`)。

##### 予選のマップ

`stage.bot.map`。`resolveStageMaps` は予選 stage (`stage < offset`) では基本 `null` を
返すが、BOT対戦予選だけここを返す。解決順は

```
運営中の差し替え (decisions.stageMaps) → stage.bot.map → stage.map.catalogId → ランダム生成
```

**`definition.ts` は `stage.bot.map` と `stage.map.catalogId` の両方が未指定なら弾く** —
参加者ごとに違う盤面になると、ポイントで順位を付ける前提が崩れるため。
マップ ID の存在チェックはしない (他の PC で書かれた `tournament.json` を読めなくしない)。

`setStageMap` は BOT対戦予選の stage 0 を許すが、**予選の試合が1つでも確定済みなら拒否する**。

##### 予選は並列に実施できる

全参加者が同一BOT・同一マップと戦う形式なので試合の間に依存が無く、予選の試合だけは複数の
レーンで同時に走らせられる (`canRunInSideLane`)。決勝トーナメントは必ず主レーンで1試合ずつ。
仕組みは 13-9。

##### フロントエンド

| ファイル | 役割 |
|---|---|
| `QualifyingView.tsx` | 予選 + 決勝の全体像。**位相の判断 (`autoQualifyingPhase` / `displayQualifyingPhase` / `shouldShowFinale`) は両形式で完全に共通**で、差し替わるのは予選ボードだけ。分けると片方だけ確定待ちを実装し忘れる |
| `BotStageBoard.tsx` | 予選の表。エントリーリスト (左) + 順位リスト (右)。**順位リストには終わった人だけを載せる** — 予選が進むにつれ伸びるのがこの画面の要点で、未実施を0ポイントで並べると通過ラインが動かなくなる |
| `BotQualifierSection.tsx` | 最終決定確認リスト。定員を超えている間は確定ボタンを無効化する。判定は `qualifierOverCount` (`@u15/ws-types`) 1箇所に置いてあり、「今やること」(`NextActionCard`) の確定ボタンも `nextOperatorAction` が同じ関数で返す `over` を見て同じ条件で出し分ける — 別々に数えると片方だけ直したときにボタンの有効・無効がずれる |

##### オートプレイ

`nextAutoPlayAction` は予選のある形式なら、ボーダーが同点でも順位表の並び順で自動確定して
完走する。無人展示で止まらないことを優先した判断で、同点を人が決めたい本番では
予選が終わったところで自動進行を切る運用にする。

### 13-9. 並列実行 (レーン)

BOT対戦予選の予選試合を同時に走らせて、予選にかかる時間を参加者数ぶん引き延ばさずに済ませる。
運営パネルの「設定」タブで 1〜`MAX_LANES` (4、`TournamentOrchestrator.ts`) を選ぶ。

#### 対戦を実行する場所を「レーン」として持つ

`Binding.lanes` (`binding.ts`) が対戦を実行する場所の配列で、`lanes[0]` が**主レーン** =
大会を bind した部屋そのもの。副レーンは `setLaneCount` で足す `<主ルームid>-lane<N>` という
部屋で、専用の TCP ポート対を持つ (10章)。

```
Binding                       … 大会1つ (試合グラフ・自動進行の設定・displayView / bracketView / groupView)
└── lanes[]                   … 対戦を実行する場所
    ├── [0] roomId=local      … 主レーン。運営パネルとコントロール窓が見る部屋
    ├── [1] roomId=local-lane1
    └── ...                      副レーン。観戦画面が分割して覗きにいく
```

**「今その場所で何が起きているか」だけをレーンに持たせる** (`armedMatchId` / `lastStatus` /
`autoTimer`)。試合グラフ (`loaded`) と自動進行の設定 (`autoPlay`) は大会に1つ — レーンごとに
持つと結果の書き戻し先が分かれて `state.json` が食い違う。

#### 副レーンへ流せるのは BOT対戦予選の予選だけ

判定は `canRunInSideLane` (`@u15/ws-types` の `tournamentFlow.ts`) 1箇所。**全参加者が
同一BOT・同一マップと1試合ずつ戦うので、試合の間に依存が無く実施順にも意味が無い** —
並列にしても測っている条件が変わらない、というのが並列実行を許す唯一の根拠になっている。
決勝トーナメントは勝ち上がりの依存を持ち、観客が見る主戦場でもあるので、必ず主レーンで
1試合ずつ行う (`pickLaneFor` が他のレーンの空きを見て断る)。

予選リーグ (`group-then-bracket`) を含めていないのは、同じ節の中なら参加者は重ならないものの、
リーグ表の見せ方 (どの試合を強調するか) が決まっていないため。足すならそちらも一緒に。

> **「同じ参加者が2レーンに同時に出ない」フィルタは掛けない。** 対戦プログラムは試合ごとに
> spawn される (`ProcessClient`) ので同じ人のプログラムが同時に何個動いても構わないうえ、
> BOT対戦予選は**全試合に同じ BOT が出る**。足すと並列数が常に1になり、機能そのものが消える。

#### 押さえておくべき不変条件

- **大会全体に効く一手は主レーンだけが出す**: 決勝進出者の確定・デモの作り直し・合間の
  アナウンス。副レーンが同じ判断を二重に出さないための基準点が `primaryLane` (`binding.ts`)。
- **本数を変えられるのはどのレーンも空いているときだけ**: 走っている対戦の足元で部屋を
  畳むことになる。`setLaneCount` は準備中・対戦中が1つでもあれば日本語エラーで断る。
- **副レーンにはコントロール窓が無い**: 窓は主レーンの部屋にしか開かない。並列実行中の
  「ゲームスタート」は `startLanes` (`tournament_start_lanes`) が代わりに全レーンへ投げる。
- **ポートは `TournamentOrchestrator` 自前のプールから出す**: 部屋は `RoomManager` に
  固定ポートで作らせるので、畳むときに返すのもこちら (10章)。`lanePortRange` を渡すのは
  ローカルモードだけなので、**web モードでは 2 以上にできない**。
- **副レーンの部屋が消えたらそのレーンだけを畳む**: `handleRoomDestroyed` が主レーンと
  副レーンを見分け、副レーンなら運営を続ける。
- **「設定」タブの選択肢は `MAX_LANES` と揃える**: `SettingsTab.tsx` の `LANE_COUNTS` に
  上限を超える数を並べると、押せるのにバックエンドが日本語エラーで断るだけになる。

#### 運営操作

| メッセージ | 入口 | すること |
|---|---|---|
| `tournament_set_lane_count` | 「設定」タブ | 副レーンの部屋とポート対を確保 / 解放する |
| `tournament_arm_next` | 「今やること」 | 空いているレーンへ、次に実施すべき試合をまとめて配る |
| `tournament_start_lanes` | 「今やること」 | 準備済みのレーンをまとめて開始する |

`armNext` は `nextReadyMatches(matches, 空きレーン数, { busyIds, canRun })` で候補を採る。
**並列にできる試合と主戦場の試合を混ぜない** — 並列にできる試合が1つも無ければ、
次の1試合だけを準備する。`nextReadyMatches` の並べ方は `nextReadyMatch` と同じ
(回戦順 → 消化試合数の少ない人がいるカード → `compareByPlayOrder`) で、実施順の定義を
2箇所に書かないため singular 側がこれに委譲している。

運営パネルの「今やること」(`NextActionCard`) も同じ `canRunInSideLane` と空きレーン数で
配れる試合数を数える。**ここだけ独自条件にすると、案内の件数と実際に配られる数がずれる。**

#### 観戦画面は分割する

`displayScene` (`DisplayMode.tsx`) が「レーンが2本以上あり、どれかが対戦を抱えている」間は
`'lanes'` を返し、`MultiLaneDisplay` がレーンの数だけ盤面を並べる (3枠までは横一列、4枠は 2×2)。

- **枠ごとに別のルームへ WebSocket をつなぐ。** 1本のソケットは1つの部屋にしか join できない
  (`WsServer.joinWsToRoom` が古い部屋から外す) ので、レーンぶんの `useGameState` を子
  コンポーネント (`LanePane`) に分けて持たせる。「1枠 = 1コンポーネント」にしてあるのは、
  枠数が変わってもフックの数が1つのコンポーネントの中で増減しないため。
- **`MainWindow` は使わない。** あちらは横長の窓を [サイドパネル|盤面|サイドパネル] で割る
  作りなので、縦長の枠に入れると盤面が切手大になる。枠に要るのは「誰と誰が、今どうなって
  いるか」だけなので、細いヘッダーと盤面だけで組む。
- **SE は鳴らさない。** N面ぶんの決着音・ターン音が重なると何も聞き取れない。音は親
  (`DisplayMode`) が鳴らす BGM 1本だけで、レーンごとに第1/第2ゲームがばらけるので常に
  1ゲーム目の曲を使う。
- 枠に出す選手名は**そのレーンの試合**から引く。配信ペイロードの `armedMatchId` は主レーンの
  ものなので、そのまま渡すと全枠が同じ名前になる。
- 空き時間の割り込み (合間のアナウンス・マッププレビュー) は**全レーンが空くまで出さない**。

予選のエントリー表 (`BotStageBoard`) も全レーンぶんの「対戦」印を付ける。**確定待ちは
「対戦」より先に見る** — レーンは結果を確定するまで `armed` のままなので、逆にすると
決着済みの試合が対戦中に見える。

#### オートプレイとの関係

自動進行はレーンごとに予約する (`autoPlayRunner.scheduleLane`、`Lane.autoTimer`)。
`nextAutoPlayAction` には自分のレーンの `armedMatchId` と `otherArmedIds` / `primary` を渡し、

- 結果の確定は**自分のレーンが抱えている試合だけ**。横から取ると同じ試合に確定が二重に飛ぶ
  (どのレーンも抱えていない確定待ちは主レーンが拾う — 誰も拾わないとそこで止まるため)
- 決勝進出者の確定・アナウンス・全試合終了の判断は主レーンだけ

という分担にしてある。詳細は 13-10。

### 13-10. オートプレイ (自動進行 / デモモード)

運営が押していた操作をバックエンドが順に代行し、大会を最後まで進める。用途は
無人展示とリハーサル — **観客が見て分かること**が目的なので、画面が切り替わるたびに
数秒ずつ間を置く。

```
この試合を準備 (arm) → ゲームスタート → (2ゲーム制なら) 第2ゲームへ → 結果を確定 → 次の試合
```

**`ServerManager` のデモモード (`demoMode` / `repeatMode`) とは別物。** あちらは
ライブラリからランダムに2つ選んで延々と対戦させるもので、大会運営中は
`TournamentOrchestrator` が常に打ち消している (勝手に次の対戦を始めてしまうため)。
大会側の自動進行はこの節のオートプレイだけで、組み合わせも結果も大会データに従う。

#### 判断は純関数、予約と実行だけがオーケストレータ

`autoPlay.ts` の `nextAutoPlayAction()` は「今の状態から見て次にやること」を1つ返すだけで、
状態遷移を持たない。判定の優先順は次のとおり:

1. 確定待ちの試合 → `confirm` (勝ち上がりの同点だけは `pause`)
2. 準備済みの試合 → `start` / `next-round` (対戦中・接続待ちの間は `null`)
3. 予選が終わっている → `confirm-qualifiers`
4. 実施できる試合がある → `arm` (`nextReadyMatch` = 手動操作と同じ実施順)
5. 全試合が終わった → `restart` (デモモード) / `finish`

- **予約はレーンごとに高々1つ。予約したときと発火したときの2回、同じ純関数を通す。**
  待っている数秒の間に運営が手で操作しているかもしれないので、予約した内容を
  そのまま実行してはいけない。食い違っていたら、今の状態に合う一手を
  改めて (その一手ぶんの待機時間で) 予約し直す。
- **予約は `publish()` から行う。** 状態が変わる操作はすべて `publish()` を通るので、
  操作ごとに予約を書いて回ると必ず1つ書き漏らす。`ServerManager` の `'status'` は
  publish しない経路があるので、`onServerStatus` の末尾でも保険で叩く
  (予約済みなら何もしないので二重予約にはならない)。
- **失敗したら理由を添えて止める** (`autoPlay.stoppedReason`)。同じ操作を延々と
  再試行すると、運営が気づかないまま止まっているのと変わらない。

#### デモモードの組み合わせシャッフル

`restart` (デモモードの作り直し) は、組み合わせが手動でなければ選手番号 (`ParticipantDef.seed`) を
振り直す (`seedShuffle.ts`)。番号を振り直すだけで、1回戦の並び・予選リーグの自動振り分け・
リーグ戦の対戦順がまとめて変わる。

- **「手動」の判定は `isPairingManual`。** `bracket.slots` / `schedule.pairs` / 参加者の `group` の
  どれかがあれば手動。**大会作成 UI は予選リーグ形式で `group` を必ず明示して書く**
  (自動振り分けの結果も) ので、UI で作った予選リーグ形式はリーグの振り分けを変えない
  (選手番号と対戦順だけが変わる)。手書きの tournament.json で `group` を省略すると振り分けも変わる。
  BOT対戦予選は組み合わせが無いので対象外
- **振り直した並びは `TournamentState.seedOrder` に持ち、読み込み時に定義へ重ねる**
  (`loadTournament` が `withSeedOrder` を通す。返す `def` は常に重ねたあと)。
  tournament.json は書き戻さない。**state だけに持って def へ重ねないと、`stateMatchesDefinition` が
  再スキャン/再起動のたびに骨組みの食い違いを検知して進行状態を消す**
- `resetTournamentState` も `seedOrder` を持ち越す。落とすと上と同じ理由で次の読み込みで消える。
  `seedOrder` が今の参加者の並べ替えになっていなければ無視する (参加者を差し替えた古い state.json)
- 乱数は `AutoPlayEnv.random` から渡す (同点の抽選と共用)。テストは
  `OrchestratorDeps.random` で固定する。**`Math.random` をグローバルに差し替えない** —
  マップ生成など他の乱数の使い手が巻き込まれてテストが固まる

#### 自動では決めないこと

**勝ち上がりの試合が同点になったら、既定では止まる。** 公式ルールでは「マップを変更して再試合」か
審判裁定で、どちらも運営の判断だから (13-4)。判定は形式ではなく試合ごと
(`isKnockoutMatch`) なので、`group-then-bracket` の予選の引き分けはそのまま確定して進む。

運営が `autoPlay.tieBreak = 'random'` を選んだときだけ、止まらずに抽選で勝者を決める
(`{ kind: 'confirm-by-lot' }`)。**乱数は `nextAutoPlayAction` の中では引かない** —
あちらは純関数のままにしたいので、`autoPlayRunner` が `env.random()` で side を決め、
`confirmResult` に手動指定と同じ経路 (`decidedBy: 'manual'`、`note: '同点のため抽選で決定'`) で渡す。
結果は `state.json` に入るので、再起動しても勝者は変わらない。

`isKnockoutMatch` は `@u15/ws-types` の `tournamentFlow.ts` にある (オーケストレータと
`autoPlay.ts` の両方が使うため。`autoPlay.ts` からオーケストレータを参照すると
循環 import になる)。

#### デモモード (`loop`) のやり直し

全試合が終わると表彰画面をしばらく出したあと、`restartForLoop()` が進行状態を作り直す。

- `resetTournamentState()` は**使わない**。あちらは `state.json` を読み直すが、
  運営中は進行状態をオーケストレータがメモリに握っているので食い違う。
- 残すもの: `programs` (プログラムの紐付け)、`decisions.stageMaps` (回戦ごとのマップ) —
  進行ではなく運営の設定なので、繰り返しのたびに消えると設定し直しになる。
- 捨てるもの: 試合の結果、`decisions` の進出者まわり — どれも
  今回の結果に紐づくもので、次の周では意味を持たない。
- 盤面も `requestReset()` で戻し、最初の回戦のマップを読み直す (bind 直後と同じ絵にする)。

#### 待機時間

`DEFAULT_AUTO_PLAY_DELAYS_MS` (`autoPlay.ts`)。**視認性のための間なので、詰めると
この機能の意味が消える。**

| キー | 既定 | 何を見せている時間か |
|---|---|---|
| `arm` | 6s | 直前の試合の結果 (表の中で強調されている) / 合間のアナウンスを挟むときはその画面 |
| `announce` | 6s | 直前の試合の結果 (アナウンスへ切り替えるまで。`TournamentAutoPlay.announce` が真のときだけ挟まる) |
| `start` | 5s | これから戦う2人とマップ |
| `nextRound` | 6s | 2ゲーム制の第1ゲームの結果 |
| `confirm` | 8s | 対戦の最終結果 |
| `qualifiers` | 12s | 予選リーグの最終順位 (確定するまで観戦画面はこれを出し続ける) |
| `restart` | 20s | 表彰画面 |

テストからは `OrchestratorDeps.autoPlayDelaysMs` で縮められる。**`arm` だけは
ある程度残すこと** — 0 にすると、確定や決勝進出者の確定を見届ける前に
次の対戦が始まってしまい、アサーションが競走する。

---
