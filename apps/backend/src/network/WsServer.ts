import { WebSocketServer, WebSocket } from 'ws';
import { createServer, type Server as HttpServer } from 'node:http';
import type { GameSession, GameResult } from '../game/Game.js';
import type { GameState } from '../game/GameLogic.js';
import { toGameEndPayload, toSnapshot } from '../game/snapshot.js';
import type { ManualClient } from '../clients/ManualClient.js';
import type { RoomManager } from '../RoomManager.js';
import { LobbyRouter } from './LobbyRouter.js';
import { GameMessageDispatch } from './GameMessageDispatch.js';
import { TournamentMessageDispatch } from './TournamentMessageDispatch.js';
import type { TournamentOrchestrator } from '../tournament/TournamentOrchestrator.js';
import type { ParticipantHub } from '../participant/ParticipantHub.js';
import { codesMessage, handleCodeMessage } from '../participant/codeMessages.js';
import {
  forSpectator, isOperatorRequest, judgeMessage, OPERATOR_ONLY_MESSAGE, serverModeFromEnv,
  type AccessOptions, type ServerMode,
} from './operatorAccess.js';
import type { IncomingMessage } from 'node:http';
import { PARTICIPANT_WS_PATH } from '@u15/ws-types';
import type {
  ScanInfo,
  WsMessage,
  LobbyMessage,
  FrontendMessage,
  ServerStatusPayload,
} from '@u15/ws-types';

export class WsServer {
  private readonly wss: WebSocketServer;
  readonly httpServer: HttpServer;
  /** 待ち受けに失敗したとき (ポートが使用中など)。未設定なら例外になる */
  onListenError?: (e: NodeJS.ErrnoException) => void;

  private rm: RoomManager | null = null;
  /** join_room 時に追加で流すメッセージの提供元 (大会運営などが登録する) */
  getExtraJoinMessages?: (roomId: string) => WsMessage[];
  private lobbyRouter:   LobbyRouter          | null = null;
  private gameDispatch:  GameMessageDispatch  | null = null;

  private readonly socketToRoom    = new Map<WebSocket, string>();
  private readonly roomSockets     = new Map<string, Set<WebSocket>>();
  private readonly lastRoomStatus  = new Map<string, ServerStatusPayload>();
  private readonly roomManualClients = new Map<string, Map<0 | 1, ManualClient>>();
  private tournament: TournamentOrchestrator | null = null;
  private participants: ParticipantHub | null = null;
  private readonly mode: ServerMode;
  /** 運営 PC から繋いだ接続。それ以外は観戦の接続 (operatorAccess.ts) */
  private readonly operators = new WeakSet<WebSocket>();

  constructor(
    port: number,
    opts: AccessOptions = {},
  ) {
    this.mode = opts.mode ?? serverModeFromEnv();
    const isOperator = opts.isOperator ?? isOperatorRequest;
    this.httpServer = createServer();
    // 入口はパスで分ける。参加アプリの入口 (PARTICIPANT_WS_PATH) は ParticipantHub が持ち、
    // それ以外はすべて観戦・運営の入口。1つの http サーバーに WebSocketServer を2つ server 指定で
    // 付けると、互いに相手宛ての upgrade を断ってしまうので、noServer にして振り分ける
    this.wss = new WebSocketServer({ noServer: true });
    this.httpServer.on('upgrade', (req, socket, head) => {
      const path = (req.url ?? '/').split('?')[0];
      if (path === PARTICIPANT_WS_PATH) {
        if (this.participants) this.participants.handleUpgrade(req, socket, head);
        else socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, ws => this.wss.emit('connection', ws, req));
    });

    this.wss.on('connection', (ws, req: IncomingMessage) => {
      if (isOperator(req)) this.operators.add(ws);
      ws.on('error', () => {});
      ws.on('message', (data) => this.onMessage(ws, data.toString()));
      ws.on('close',   () => this.onDisconnect(ws));

      if (this.rm) {
        ws.send(JSON.stringify({ type: 'room_list', payload: { rooms: this.rm.listRooms() } }));
      }
    });

    this.httpServer.on('error', (e) => {
      if (!this.onListenError) throw e;
      this.onListenError(e);
    });
    this.httpServer.listen(port);
  }

  /** 大会運営を配線する (setRoomManager との順序は問わない) */
  setTournament(t: TournamentOrchestrator): void {
    this.tournament = t;
    this.getExtraJoinMessages = (roomId) => t.joinMessagesFor(roomId);
  }

  /** 参加アプリの入口を配線する。参加コードの一覧は変わるたびに運営の画面へ配る */
  setParticipantHub(hub: ParticipantHub): void {
    this.participants = hub;
    hub.on('change', () => this.broadcastToOperators(codesMessage(hub)));
  }

  setRoomManager(rm: RoomManager): void {
    this.rm = rm;

    this.lobbyRouter = new LobbyRouter(rm, {
      joinWsToRoom:      (ws, roomId) => this.joinWsToRoom(ws, roomId),
      getSocketRoom:     (ws)         => this.socketToRoom.get(ws),
      getLastRoomStatus: (roomId)     => this.lastRoomStatus.get(roomId),
      broadcastAll:      (msg)        => this.broadcastAll(msg),
      prepare:           (ws, msg)    => this.prepareFor(ws, msg),
      // 再生中のリプレイは、あとから開いた窓にも見せる (観戦画面を開き直しても続きが見える)
      getExtraJoinMessages: (roomId)  => [
        ...(this.getExtraJoinMessages?.(roomId) ?? []),
        ...(rm.getRoom(roomId)?.manager.replay.joinMessages() ?? []),
      ],
    });

    this.gameDispatch = new GameMessageDispatch(rm, {
      getRoomManualClients: (roomId) => this.roomManualClients.get(roomId),
      sendError:            (ws, message) => this.sendError(ws, message),
      // 大会運営は遅延して引く。ここでスナップショットすると setTournament を
      // あとから呼んだ場合に大会メッセージが無言で無視される
      tournament: new TournamentMessageDispatch({
        sendError:     (ws, message) => this.sendError(ws, message),
        getTournament: () => this.tournament,
      }),
      beforeOperatorReset: (roomId) => this.tournament?.cancelArmedInRoom(roomId),
    });

    rm.onRoomStatus = (roomId, payload) => {
      this.lastRoomStatus.set(roomId, payload);
      this.broadcastToRoom(roomId, { type: 'server_status', payload });
    };

    rm.onRoomReplay = (roomId, msgs) => {
      for (const msg of msgs) this.broadcastToRoom(roomId, msg);
    };

    rm.onRoomSession = (roomId, session, names) => {
      this.attachRoom(roomId, session, names);
    };

    rm.onManualClient = (roomId, mc) => {
      if (!this.roomManualClients.has(roomId)) {
        this.roomManualClients.set(roomId, new Map());
      }
      this.roomManualClients.get(roomId)!.set(mc.currentSlot, mc);
      mc.on('need_input', (slot: 0 | 1, aroundData: number[]) => {
        this.broadcastToRoom(roomId, { type: 'manual_request', payload: { slot, aroundData } });
      });
    };

    rm.onRoomDestroyed = (roomId) => {
      this.tournament?.handleRoomDestroyed(roomId);
      this.lastRoomStatus.delete(roomId);
      this.roomManualClients.delete(roomId);
      const sockets = this.roomSockets.get(roomId);
      if (sockets) {
        for (const ws of sockets) this.socketToRoom.delete(ws);
        this.roomSockets.delete(roomId);
      }
    };
  }

  broadcastToRoom(roomId: string, msg: WsMessage): void {
    const sockets = this.roomSockets.get(roomId);
    if (!sockets) return;
    const forOperator = JSON.stringify(msg);
    let forOthers: string | undefined;
    for (const ws of sockets) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (this.operators.has(ws)) ws.send(forOperator);
      else ws.send(forOthers ??= JSON.stringify(forSpectator(msg)));
    }
  }

  broadcastAll(msg: WsMessage | LobbyMessage): void {
    const json = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(json);
    }
  }

  private broadcastToOperators(msg: WsMessage): void {
    const json = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN && this.operators.has(client)) client.send(json);
    }
  }

  /** その接続へ送る形にする。観戦の接続には参加コードを抜いて送る */
  private prepareFor<M extends WsMessage | LobbyMessage>(ws: WebSocket, msg: M): M {
    return this.operators.has(ws) ? msg : forSpectator(msg);
  }

  close(): Promise<void> {
    this.participants?.close();
    for (const client of this.wss.clients) client.terminate();
    return new Promise((resolve, reject) => {
      this.wss.close((err) => {
        if (err) reject(err);
        else this.httpServer.close((e) => (e ? reject(e) : resolve()));
      });
    });
  }

  get port(): number {
    const addr = this.httpServer.address();
    return typeof addr === 'object' && addr !== null ? addr.port : 0;
  }

  private joinWsToRoom(ws: WebSocket, roomId: string): void {
    const oldRoom = this.socketToRoom.get(ws);
    if (oldRoom) this.roomSockets.get(oldRoom)?.delete(ws);

    this.socketToRoom.set(ws, roomId);
    if (!this.roomSockets.has(roomId)) this.roomSockets.set(roomId, new Set());
    this.roomSockets.get(roomId)!.add(ws);
  }

  private onDisconnect(ws: WebSocket): void {
    const roomId = this.socketToRoom.get(ws);
    if (roomId) {
      this.roomSockets.get(roomId)?.delete(ws);
      this.socketToRoom.delete(ws);
    }
  }

  private sendError(ws: WebSocket, message: string): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'error', payload: { message } } satisfies LobbyMessage));
  }

  private onMessage(ws: WebSocket, raw: string): void {
    let msg: FrontendMessage;
    try {
      msg = JSON.parse(raw) as FrontendMessage;
    } catch {
      return;
    }
    if (typeof msg !== 'object' || msg === null || typeof msg.type !== 'string') return;

    // 運営の操作かどうかは、どの処理へ渡すかより先に決める (渡し先ごとに確かめると漏れる)
    const verdict = judgeMessage(this.mode, this.operators.has(ws), msg);
    if (verdict === 'ignore') return;
    if (verdict === 'deny') {
      this.sendError(ws, OPERATOR_ONLY_MESSAGE);
      return;
    }

    if (this.participants && handleCodeMessage(this.participants, msg, {
      broadcast:    (m) => this.broadcastToOperators(m),
      reply:        (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); },
      sendError:    (message) => this.sendError(ws, message),
    })) return;

    if (!this.rm || !this.lobbyRouter || !this.gameDispatch) return;

    if (this.lobbyRouter.tryHandle(ws, msg)) return;

    // ゲームメッセージ (ルーム内専用): 未入室のソケットからは無視する
    const roomId = this.socketToRoom.get(ws);
    if (!roomId) return;
    this.gameDispatch.handle(ws, roomId, msg);
  }

  attachRoom(roomId: string, session: GameSession, playerNames: [string, string]): void {
    session.on('stateUpdate', (state: GameState, scan?: ScanInfo | null) => {
      this.broadcastToRoom(roomId, {
        type: 'game_state',
        payload: toSnapshot(state, playerNames, scan ?? null),
      });
    });

    session.on('turnStart', (player: number, state: GameState) => {
      this.broadcastToRoom(roomId, {
        type: 'turn_start',
        payload: { turn: state.turnCount, player },
      });
    });

    session.on('scoreUpdate', (state: GameState) => {
      this.broadcastToRoom(roomId, {
        type: 'score_update',
        payload: {
          teamScore:  [...state.teamScore] as [number, number],
          leaveItems: state.leaveItems,
        },
      });
    });

    session.on('gameEnd', (result: GameResult) => {
      this.broadcastToRoom(roomId, {
        type: 'game_end',
        payload: toGameEndPayload(result, playerNames),
      });
    });
  }
}
