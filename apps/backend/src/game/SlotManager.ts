import { EventEmitter } from 'node:events';
import { TcpClient } from '../network/TcpClient.js';
import { ComClient } from '../clients/ComClient.js';
import { DemoClient } from '../clients/DemoClient.js';
import { ProcessClient } from '../clients/ProcessClient.js';
import { ManualClient } from '../clients/ManualClient.js';
import { AppClient } from '../participant/AppClient.js';
import type { ParticipantHub } from '../participant/ParticipantHub.js';
import type { BaseClient } from '../network/BaseClient.js';
import type {
  AppConfig,
  ClientType,
  ClientState,
  ClientStatusPayload,
  ProcessConfig,
} from '@u15/ws-types';

const DEFAULT_TYPE: ClientType = 'process';

/**
 * 接続を伴わないクライアント種別の表示。名前と接続元はクライアント実装
 * (ComClient / ManualClient) が持つ値と揃える。
 */
const LOCAL_CLIENT_LABEL: Partial<Record<ClientType, { name: string; ip: string }>> = {
  cpu:    { name: ComClient.DISPLAY_NAME,    ip: ComClient.DISPLAY_IP },
  manual: { name: ManualClient.DISPLAY_NAME, ip: ManualClient.DISPLAY_IP },
  'demo-careful': { name: DemoClient.DISPLAY_NAME, ip: DemoClient.DISPLAY_IP },
  'demo-bold':    { name: DemoClient.DISPLAY_NAME, ip: DemoClient.DISPLAY_IP },
};

interface SlotInfo {
  type:          ClientType;
  state:         ClientState;
  name:          string;
  ip:            string;
  port:          number;
  tcp:           TcpClient | null;
  processConfig?: ProcessConfig;
  /** 'app' のときの呼び出し。ゲームごとに作り直す */
  app:           AppClient | null;
  appConfig?:    AppConfig;
  /** この接続でゲームを始めた。以後の切断は対戦の結果として扱い、繋ぎ直しを待たない */
  started:       boolean;
  error?:        string;
}

/** 相手が運営BOT とみなすスロットの種類 (AppConfig.vsBot の省略時) */
const BOT_TYPES: readonly ClientType[] = ['cpu', 'demo-careful', 'demo-bold'];

// Events emitted:
//   'change'                (スロット状態が変化した — 呼び出し元は emitStatus 相当の処理を行う)
//   'manual_client_created' (mc: ManualClient)
export class SlotManager extends EventEmitter {
  private slots: [SlotInfo, SlotInfo];
  private timeoutMs = 10_000;
  private pythonCommandOverride: string | undefined;
  private appHub: ParticipantHub | null = null;
  /** 今のゲームが試合の何ゲーム目か。参加アプリの呼び出しに載せる */
  private currentGame: () => 0 | 1 = () => 0;

  constructor(ports: [number, number]) {
    super();
    this.slots = [
      { type: DEFAULT_TYPE, state: 'waiting', name: '', ip: '', port: ports[0], tcp: null, app: null, started: false },
      { type: DEFAULT_TYPE, state: 'waiting', name: '', ip: '', port: ports[1], tcp: null, app: null, started: false },
    ];
    void this.startListening(0);
    void this.startListening(1);
  }

  /** 参加アプリの入口を配線する。無ければ 'app' のスロットは繋がらない */
  setAppHub(hub: ParticipantHub, currentGame: () => 0 | 1): void {
    this.appHub = hub;
    this.currentGame = currentGame;
  }

  async setClientType(slot: 0 | 1, type: ClientType, processConfig?: ProcessConfig, appConfig?: AppConfig): Promise<void> {
    const info = this.slots[slot];
    disconnect(info);
    info.type = type;
    // processConfig を持つのは process のときだけ。他の型に移ったら必ず捨てる
    info.processConfig = type === 'process' ? processConfig : undefined;
    info.appConfig     = type === 'app' ? appConfig : undefined;
    this.recallAppIfOpponentChanged(slot === 0 ? 1 : 0);

    if (markLocalReady(info)) {
      // cpu / manual は接続を待たないのでここで完了。listening も張らない
      this.emitChange();
      return;
    }

    this.emitChange();
    await this.startListening(slot);
  }

  deleteProgram(slot: 0 | 1): void {
    const info = this.slots[slot];
    disconnect(info);
    info.processConfig = undefined;
    this.emitChange();
    void this.startListening(slot);
  }

  /** requestReset 用: type を含めて完全に初期状態へ戻す (listening の再開始は呼び出し元が行う) */
  resetAllToDefault(): void {
    for (const slot of this.slots) {
      disconnect(slot);
      slot.type          = DEFAULT_TYPE;
      slot.processConfig = undefined;
      slot.appConfig     = undefined;
    }
  }

  /** requestNextRound 用: type (スワップ済み) は維持したまま接続状態だけ初期化する */
  resetForNextRound(): void {
    for (const slot of this.slots) {
      disconnect(slot);
    }
  }

  /** 両スロットの type と processConfig を入れ替える (2ゲーム制の先後入れ替え用) */
  swapSlotConfigs(): void {
    [this.slots[0].type, this.slots[1].type] =
      [this.slots[1].type, this.slots[0].type];
    [this.slots[0].processConfig, this.slots[1].processConfig] =
      [this.slots[1].processConfig, this.slots[0].processConfig];
    [this.slots[0].appConfig, this.slots[1].appConfig] =
      [this.slots[1].appConfig, this.slots[0].appConfig];
    console.log(`[SlotManager] slots swapped: slot0=${this.slots[0].type}, slot1=${this.slots[1].type}`);
  }

  /** 次に spawnProgram するプロセスから有効になる (実行中のプロセスには影響しない) */
  setPythonCommand(command: string | undefined): void {
    this.pythonCommandOverride = command;
  }

  /**
   * 待ち受けポートを変更し、変わったスロットだけ listen をやり直す。
   * 変化のないスロットは接続済みのソケットをそのまま保つ。
   */
  async setPorts(ports: [number, number]): Promise<void> {
    const changedSlots: (0 | 1)[] = [];
    for (const slot of [0, 1] as const) {
      if (this.slots[slot].port === ports[slot]) continue;
      disconnect(this.slots[slot]);
      this.slots[slot].port = ports[slot];
      changedSlots.push(slot);
    }
    if (changedSlots.length === 0) return;

    this.emitChange();
    for (const slot of changedSlots) await this.startListening(slot);
  }

  /** 今の TCP タイムアウト。並列レーンを主レーンと同じ設定で走らせるために読む */
  get tcpTimeout(): number {
    return this.timeoutMs;
  }

  /** 実行中の接続にも即座に反映する。次に生成するクライアントの既定値としても使う。 */
  setTcpTimeout(ms: number): void {
    this.timeoutMs = ms;
    for (const slot of this.slots) {
      slot.tcp?.updateTimeout(ms);
      slot.app?.updateTimeout(ms);
    }
  }

  allReady(): boolean {
    return this.slots.every(s => s.state === 'ready');
  }

  getPlayerNames(): [string, string] {
    return [this.slots[0].name, this.slots[1].name];
  }

  getStatuses(): [ClientStatusPayload, ClientStatusPayload] {
    return [toPayload(this.slots[0]), toPayload(this.slots[1])];
  }

  buildClients(): [BaseClient, BaseClient] {
    return this.slots.map((slot, i) => {
      slot.started = true;
      if (slot.type === 'cpu') {
        const com = new ComClient(i as 0 | 1);
        com.startup();
        return com;
      }
      if (slot.type === 'demo-careful' || slot.type === 'demo-bold') {
        const demo = new DemoClient(i as 0 | 1, slot.type === 'demo-careful' ? 'careful' : 'bold');
        demo.startup();
        return demo;
      }
      if (slot.type === 'manual') {
        const mc = new ManualClient(i as 0 | 1);
        mc.startup();
        this.emit('manual_client_created', mc);
        return mc;
      }
      if (slot.type === 'app') {
        slot.app!.startup();
        return slot.app!;
      }
      return slot.tcp!;
    }) as unknown as [BaseClient, BaseClient];
  }

  /** 両スロットの listening を順番に (再) 開始する */
  async startListeningBoth(): Promise<void> {
    await this.startListening(0);
    await this.startListening(1);
  }

  shutdown(): void {
    for (const slot of this.slots) {
      slot.tcp?.close();
      slot.tcp = null;
      slot.app?.close();
      slot.app = null;
    }
  }

  private async startListening(slot: 0 | 1): Promise<void> {
    const info = this.slots[slot];

    // cpu / デモCPU / manual は接続を待たない (setClientType でも同じ扱いをする)
    if (markLocalReady(info)) {
      this.emitChange();
      return;
    }
    if (info.type === 'app') {
      this.callApp(slot);
      return;
    }
    if (info.type !== 'tcp' && info.type !== 'process') return;

    const tcp = info.type === 'process' ? new ProcessClient(this.timeoutMs) : new TcpClient(this.timeoutMs);
    info.tcp = tcp;

    // 非同期の待ち合わせから戻ってきた時点で、待っている間に setClientType 等で
    // スロットが差し替わっていることがある。その場合は古い接続の結果を書き戻さない。
    const ifCurrent = (fn: () => void) => {
      if (info.tcp !== tcp) return;
      fn();
      this.emitChange();
    };

    try {
      await tcp.listen(info.port);
    } catch (e) {
      const msg = (e as Error).message;
      ifCurrent(() => {
        console.error(`[slot ${slot}] listen failed on port ${info.port}:`, msg);
        info.state = 'waiting';
        info.error = `ポート ${info.port} のリッスンに失敗: ${msg}`;
      });
      return;
    }

    if (info.tcp !== tcp) return;
    console.log(`[slot ${slot}] listening on port ${info.port}`);
    info.state = 'waiting';
    info.error = undefined;
    this.emitChange();

    tcp.on('connected', () => {
      info.state = 'connected';
      info.ip    = tcp.ip;
      this.emitChange();
    });

    tcp.on('disconnected', () => {
      if (info.tcp !== tcp || info.started) return;
      this.handleLostBeforeStart(slot);
    });

    // 対戦開始後 (waitForClient() 成立後) に Python プロセスが異常終了した場合、
    // spawnProgram() の catch では拾えないため、ここで受けて管理画面にエラーを表示する。
    if (tcp instanceof ProcessClient) {
      tcp.on('crashed', ({ message }: { message: string }) => {
        ifCurrent(() => {
          console.error(`[slot ${slot}] process crashed:`, message);
          info.error = message;
        });
      });
    }

    if (info.type === 'process' && info.processConfig) {
      void this.spawnProgram(slot, tcp as ProcessClient, info.processConfig, ifCurrent);
    } else {
      tcp.waitForClient()
        .then(() => ifCurrent(() => markConnected(info, tcp)))
        .catch(() => {});
    }
  }

  /**
   * ゲームを始める前に相手が切れた。「準備完了」のまま始めると1手も打てずに負けになるので、
   * 枠を接続待ちへ戻す。
   *
   * 自分でつないでくる相手 (tcp) は、待ち受けをやり直してつなぎ直しを待つ。こちらで起動した
   * プログラム (process) は、起動のたびに落ちるものを延々と起動し直さないよう、理由を出して止める。
   */
  private handleLostBeforeStart(slot: 0 | 1): void {
    const info = this.slots[slot];
    if (info.type === 'process' && info.processConfig) {
      info.state = 'waiting';
      info.name  = '';
      info.ip    = '';
      // 異常終了なら、あとから届く 'crashed' が原因の分かる文面に差し替える
      info.error ??= 'プログラムが対戦の開始前に終了しました';
      this.emitChange();
      return;
    }
    disconnect(info);
    this.emitChange();
    void this.startListening(slot);
  }

  private async spawnProgram(
    slot: 0 | 1,
    tcp: ProcessClient,
    cfg: NonNullable<SlotInfo['processConfig']>,
    ifCurrent: (fn: () => void) => void,
  ): Promise<void> {
    const info = this.slots[slot];
    try {
      await tcp.startProgram(info.port, cfg.programType, cfg.programPath, cfg.runtimeCommand, cfg.libPath, this.pythonCommandOverride);
      ifCurrent(() => {
        markConnected(info, tcp);
        info.error = undefined;
      });
    } catch (e) {
      const msg = (e as Error).message;
      ifCurrent(() => {
        console.error(`[slot ${slot}] process failed:`, msg);
        info.state = 'waiting';
        info.error = `プログラムの起動に失敗: ${msg}`;
      });
    }
  }

  /**
   * 相手が変わると「ボット戦か」が変わるので、向かいの 'app' を呼び出し直す。
   * 大会が vsBot を明示しているときは、相手の枠の種類に左右されないので呼び直さない
   */
  private recallAppIfOpponentChanged(slot: 0 | 1): void {
    const info = this.slots[slot];
    if (info.type !== 'app' || !info.app || info.appConfig?.vsBot !== undefined) return;
    disconnect(info);
    this.callApp(slot);
  }

  /** 参加アプリを呼び出し、使うプログラムの答えが届いたら ready にする */
  private callApp(slot: 0 | 1): void {
    const info = this.slots[slot];
    if (info.app) return;
    if (!this.appHub || !info.appConfig) {
      info.state = 'waiting';
      // 参加者をまだ選んでいないのは、運営が選ぶ途中というだけでエラーではない
      // (「参加アプリ」に切り替えた直後は必ずこの状態を通る)
      info.error = this.appHub ? undefined : '参加アプリの入口がありません';
      this.emitChange();
      return;
    }
    const other = this.slots[slot === 0 ? 1 : 0];
    const app = new AppClient(this.appHub, info.appConfig.code, {
      game:  this.currentGame(),
      side:  slot === 0 ? 'first' : 'second',
      vsBot: info.appConfig.vsBot ?? BOT_TYPES.includes(other.type),
    }, this.timeoutMs);
    info.app   = app;
    info.state = 'waiting';
    info.name  = app.name;
    info.error = undefined;

    const ifCurrent = (fn: () => void) => {
      if (info.app !== app) return;
      fn();
      this.emitChange();
    };
    app.on('connected', () => ifCurrent(() => { info.state = 'connected'; info.ip = app.ip; }));
    app.on('ready',     () => ifCurrent(() => { info.state = 'ready'; }));
    app.on('waiting',   () => ifCurrent(() => { info.state = 'waiting'; info.ip = ''; }));
    app.start();
    this.emitChange();
  }

  private emitChange(): void {
    this.emit('change');
  }
}

/** 接続を切って「誰も繋がっていない」状態に戻す (type と processConfig はそのまま) */
function disconnect(info: SlotInfo): void {
  info.tcp?.close();
  info.tcp   = null;
  info.app?.close();
  info.app   = null;
  info.started = false;
  info.state = 'waiting';
  info.name  = '';
  info.ip    = '';
  info.error = undefined;
}

/**
 * cpu / デモCPU / manual なら接続を待たずに ready にして true を返す。
 * それ以外の型なら何もせず false (呼び出し側が listening を張る)。
 */
function markLocalReady(info: SlotInfo): boolean {
  const label = LOCAL_CLIENT_LABEL[info.type];
  if (!label) return false;
  info.state = 'ready';
  info.name  = label.name;
  info.ip    = label.ip;
  return true;
}

/** TCP 越しの相手が名乗り終わった状態にする */
function markConnected(info: SlotInfo, tcp: TcpClient): void {
  info.state = 'ready';
  info.name  = tcp.name;
  info.ip    = tcp.ip;
}

function toPayload(slot: SlotInfo): ClientStatusPayload {
  return {
    type:  slot.type,
    state: slot.state,
    name:  slot.name,
    ip:    slot.ip,
    port:  slot.port,
    ...(slot.error ? { error: slot.error } : {}),
    ...(slot.appConfig ? { appCode: slot.appConfig.code } : {}),
    ...(slot.app?.program ? { program: slot.app.program.name } : {}),
  };
}
