import { RoomManager } from './RoomManager.js';
import { WsServer }    from './network/WsServer.js';
import { getLocalIP }  from './network/localIp.js';
import { handleHttpRequest, ensureDirectories } from './http/router.js';
import { TournamentOrchestrator } from './tournament/TournamentOrchestrator.js';
import { ParticipantHub } from './participant/ParticipantHub.js';
import { ParticipantCodeStore } from './participant/codeStore.js';
import { PARTICIPANT_WS_PATH } from '@u15/ws-types';

const PORT       = Number(process.env['PORT'] ?? 8765);
const U15_MODE   = process.env['U15_MODE'] ?? 'local';   // 'local' | 'web'
const LOCAL_PORTS: [number, number] = [2009, 2010];
const WEB_PORTS:  [number, number]  = [13000, 14999];    // 1000ポート = 500並列ルーム
// 大会を並列実行するときの副レーン用。参加者に案内する LOCAL_PORTS とは別レンジにして、
// 手動接続の案内と衝突しないようにする (副レーンのポートはサーバーがプログラムへ
// --port で渡すので、番号を人が知る必要は無い)
const LANE_PORTS: [number, number]  = [12000, 12099];

/** 8765 が使われていたときの終了コード。apps/electron/src/backendExit.ts と同じ値にする */
const EXIT_PORT_IN_USE = 98;

async function main() {
  // 1つの操作の失敗で、進行中のほかの対戦や観戦画面まで止めない
  process.on('unhandledRejection', e => console.error('[backend] 処理されなかった失敗:', e));

  ensureDirectories();
  const localIP = getLocalIP();

  const ws = new WsServer(PORT);
  ws.onListenError = (e) => {
    console.error(`ポート ${PORT} で待ち受けられません:`, e.message);
    process.exit(e.code === 'EADDRINUSE' ? EXIT_PORT_IN_USE : 1);
  };
  const rm = new RoomManager(U15_MODE === 'web' ? WEB_PORTS : undefined);

  // 参加アプリ (参加コードで繋ぐ参加者の PC) の入口。部屋を作る前に配線する
  const participants = new ParticipantHub(new ParticipantCodeStore());
  rm.appHub = participants;
  ws.setParticipantHub(participants);

  // 大会運営。ServerManager 等には手を入れず、公開 API と 'status' イベントだけで駆動する
  const tournament = new TournamentOrchestrator({
    rm,
    broadcast: (roomId, msg) => ws.broadcastToRoom(roomId, msg),
    // 並列実行はローカルモード限定。web モードのルームは RoomManager 自身の
    // PortPool から出ているので、そこへ二重に払い出すと衝突する
    ...(U15_MODE === 'local' ? { lanePortRange: LANE_PORTS } : {}),
    onBindingsChanged: () => participants.refresh(),
  });
  // 大会の参加者の参加コードは大会データの中にある。運営を始める前の大会のぶんも受け付ける
  participants.setTournamentCodes(() => tournament.participantCodes());
  ws.setTournament(tournament);

  ws.httpServer.on('request', (req, res) =>
    handleHttpRequest(req, res, rm, { boundRoomOf: id => tournament.boundRoomOf(id) }));
  ws.setRoomManager(rm);

  if (U15_MODE === 'local') {
    const room = rm.createRoom('local', LOCAL_PORTS, true);
    if (!room) throw new Error('ローカルルームの作成に失敗しました');
    console.log('CHaser Server starting... (ローカルモード)');
    console.log(`  ─────────────────────────────────────────`);
    console.log(`  ブラウザアクセス: http://${localIP}:5173         (dev / Vite)`);
    console.log(`                   http://${localIP}:${PORT}          (prod / static)`);
    console.log(`  オペレーター:     URL に ?room=local&mode=control を追加`);
    console.log(`  ─────────────────────────────────────────`);
    console.log(`  COOL AI 接続先: ${localIP}:${LOCAL_PORTS[0]}`);
    console.log(`  HOT  AI 接続先: ${localIP}:${LOCAL_PORTS[1]}`);
    console.log(`  WebSocket:      ws://${localIP}:${PORT}`);
    console.log(`  参加アプリ:     ws://${localIP}:${PORT}${PARTICIPANT_WS_PATH}`);
  } else {
    console.log('CHaser Server starting... (Webサービスモード)');
    console.log(`  ─────────────────────────────────────────`);
    console.log(`  ロビー:   http://${localIP}:${PORT}`);
    console.log(`  WebSocket: ws://${localIP}:${PORT}`);
    console.log(`  ポートプール: ${WEB_PORTS[0]}–${WEB_PORTS[1]} (最大${(WEB_PORTS[1] - WEB_PORTS[0] + 1) >> 1}並列ルーム)`);
  }

  const shutdown = () => { tournament.shutdown(); rm.shutdown(); participants.close(); process.exit(0); };
  process.on('SIGINT',  shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e);
  // 待ち受けていないプロセスを残さず、起動側 (Electron) に失敗を知らせる
  process.exit(1);
});
