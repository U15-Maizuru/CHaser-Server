import type { WebSocket } from 'ws';
import type { RoomManager } from '../RoomManager.js';
import type { ManualClient } from '../clients/ManualClient.js';
import type { TournamentMessageDispatch } from './TournamentMessageDispatch.js';
import { isReplaySpeed, type FrontendMessage } from '@u15/ws-types';

export interface GameMessageDispatchDeps {
  getRoomManualClients: (roomId: string) => Map<0 | 1, ManualClient> | undefined;
  sendError:            (ws: WebSocket, message: string) => void;
  /** 大会運営メッセージの転送先 */
  tournament:           TournamentMessageDispatch;
  /**
   * 運営がその部屋をリセットする直前に呼ぶ (大会運営中なら、その部屋で準備中の試合を取り消す)。
   * 部屋のリセットだけでは、開始前に準備した試合が大会側で「準備済み」のまま残るため
   */
  beforeOperatorReset?: (roomId: string) => void;
}

/** ルーム内専用のゲームメッセージ (set_client / request_start / manual_action など) を処理する。 */
export class GameMessageDispatch {
  constructor(private readonly rm: RoomManager, private readonly deps: GameMessageDispatchDeps) {}

  handle(ws: WebSocket, roomId: string, msg: FrontendMessage): void {
    const room = this.rm.getRoom(roomId);
    if (!room) return;
    this.rm.touchRoom(roomId);

    // 大会運営 (tournament_*) はここでは扱わない。ルームの存在確認だけ共通なので通してから渡す
    if (this.deps.tournament.handle(ws, roomId, msg)) return;

    const manager = room.manager;

    switch (msg.type) {
      case 'set_client':
        void manager.setClientChoice(msg.payload.slot, msg.payload.clientType, msg.payload)
          .then((err) => { if (err) this.deps.sendError(ws, err); });
        break;
      case 'delete_program':
        manager.deleteProgram(msg.payload.slot);
        break;
      case 'request_start':
        this.deps.getRoomManualClients(roomId)?.clear();
        manager.requestStart().catch((e) => this.deps.sendError(ws, `ゲーム開始に失敗しました: ${(e as Error).message}`));
        break;
      case 'request_reset':
        this.deps.getRoomManualClients(roomId)?.clear();
        this.deps.beforeOperatorReset?.(roomId);
        manager.requestReset().catch((e) => this.deps.sendError(ws, `リセットに失敗しました: ${(e as Error).message}`));
        break;
      case 'load_map':
        manager.loadMap(msg.payload.catalogId);
        break;
      case 'set_map_params':
        manager.setMapParams(msg.payload);
        break;
      case 'load_map_data':
        manager.loadMapData(msg.payload);
        break;
      case 'preview_map':
        manager.setMapPreview(msg.payload.mapId);
        break;
      case 'set_double_mode':
        manager.setDoubleMode(msg.payload.enabled);
        break;
      case 'set_repeat_mode':
        manager.setRepeatMode(msg.payload.enabled);
        break;
      case 'set_demo_mode':
        manager.setDemoMode(msg.payload.enabled);
        break;
      case 'request_repeat':
        this.deps.getRoomManualClients(roomId)?.clear();
        manager.requestRepeat().catch((e) => this.deps.sendError(ws, `リピート開始に失敗しました: ${(e as Error).message}`));
        break;
      case 'set_dark_mode':
        manager.setDarkMode(msg.payload.enabled);
        break;
      case 'set_display_prefs':
        manager.setDisplayPrefs(msg.payload);
        break;
      case 'set_announcement':
        manager.setAnnouncement(msg.payload);
        break;
      case 'set_turn_delay':
        manager.setTurnDelay(msg.payload.ms);
        break;
      case 'set_tcp_timeout':
        manager.setTcpTimeout(msg.payload.ms);
        break;
      case 'set_ports':
        void manager.setPorts(msg.payload.ports);
        break;
      case 'set_log_dir':
        manager.setLogDir(msg.payload.dir);
        break;
      case 'set_python_command':
        manager.setPythonCommand(msg.payload.command);
        break;
      case 'request_next_round':
        this.deps.getRoomManualClients(roomId)?.clear();
        manager.requestNextRound().catch((e) => this.deps.sendError(ws, `次試合の開始に失敗しました: ${(e as Error).message}`));
        break;
      case 'replay_load': {
        const reason = manager.openReplay(msg.payload.file);
        if (reason) this.deps.sendError(ws, reason);
        break;
      }
      case 'replay_play':
        manager.replay.play();
        break;
      case 'replay_pause':
        manager.replay.pause();
        break;
      case 'replay_step':
        manager.replay.step(Number(msg.payload.delta) || 0);
        break;
      case 'replay_seek':
        manager.replay.seek(Number(msg.payload.index) || 0);
        break;
      case 'replay_set_speed':
        if (isReplaySpeed(msg.payload.speed)) manager.replay.setSpeed(msg.payload.speed);
        break;
      case 'replay_close':
        manager.replay.close();
        break;
      case 'manual_action': {
        const mc = this.deps.getRoomManualClients(roomId)?.get(msg.payload.slot);
        if (mc) mc.receiveAction(msg.payload.action, msg.payload.rote);
        break;
      }
    }
  }
}
