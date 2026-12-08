import type {
  AutoPlayTieBreak,
  ParticipantCodeEntry,
  ServerStatusPayload,
  TournamentAutoPlay,
  TournamentBracketView,
  TournamentDisplayView,
  TournamentGroupView,
  TournamentMatch,
  TournamentStatePayload,
  WsMessage,
} from '@u15/ws-types';
import {
  displayViewAvailable, isByeMatch, hasBracket,
} from '@u15/ws-types';
import type { RoomManager } from '../RoomManager.js';
import {
  TournamentError, commit, laneOfRoom, primaryLane, resolveFor,
  type Binding,
} from './binding.js';
import {
  acknowledgeTie, armMatch, cancelArm, confirmResult, discardResult, pickLaneFor, reopenMatch,
  setMatchMap, setStageMap, setWalkover, swapSides,
} from './matchCommands.js';
import { confirmQualifiers, setQualifier, setQualifierExclusion } from './qualifierCommands.js';
import { participantCodeEntries } from './participantCodes.js';
import { applyServerStatus } from './statusBridge.js';
import { clearTimer, scheduleNext, type AutoPlayEnv } from './autoPlayRunner.js';
import { DEFAULT_AUTO_PLAY_DELAYS_MS, type AutoPlayDelaysMs } from './autoPlay.js';
import {
  assignProgram, loadTournament, readAllDefinitions, scanTournaments, type LoadedTournament,
} from './TournamentStore.js';
import { groupsOf } from './matchGraph.js';
import { buildStatePayload } from './payload.js';
import { mapForStage } from './stageMaps.js';

// 大会の進行と ServerManager の橋渡し。
//
// ServerManager / RoundController / SlotManager / RoomManager にはトーナメントの知識を
// 一切持たせない。ここが公開 API と 'status' イベントだけを使って外から駆動する。
//
// このクラスが持つのは「どの部屋でどの大会を運営中か」と配信だけ。個々の操作は
// matchCommands / qualifierCommands / statusBridge / autoPlayRunner にある。
//
// 保存はグローバル (大会単位)、実行はレーン単位。1大会 ⇄ 1つのルームの双方向排他で、
// レーンはそのルーム1本 (Binding.lanes)。

export { TournamentError } from './binding.js';

/** bind 中はこの間隔でルームを touch し、TTL (30分) で消えるのを防ぐ */
const KEEPALIVE_MS = 60_000;

const AUTO_PLAY_OFF: TournamentAutoPlay = {
  enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null,
};

export interface OrchestratorDeps {
  rm:        RoomManager;
  broadcast: (roomId: string, msg: WsMessage) => void;
  /** 自動進行の待機時間 (テストで縮めるためだけの穴。既定は視認性を優先した秒単位) */
  autoPlayDelaysMs?: Partial<AutoPlayDelaysMs>;
  /** 自動進行の乱数 (同点の抽選・デモモードの組み合わせシャッフル)。テストで固定するための穴 */
  random?: () => number;
  /**
   * 運営中の大会の顔ぶれが変わった (運営開始・終了)。運営画面の参加コードの一覧
   * (運営中の大会のぶんが先に並ぶ) を配り直すのに使う
   */
  onBindingsChanged?: () => void;
}

export class TournamentOrchestrator {
  /** 運営中の部屋 → その Binding */
  private readonly byRoom    = new Map<string, Binding>();
  /** 大会 → 運営中の部屋 */
  private readonly roomOfCup = new Map<string, string>();
  private readonly env:      AutoPlayEnv;
  constructor(private readonly deps: OrchestratorDeps) {
    this.env = {
      rm:      deps.rm,
      publish: roomId => this.publish(roomId),
      delays:  { ...DEFAULT_AUTO_PLAY_DELAYS_MS, ...deps.autoPlayDelaysMs },
      random:  deps.random ?? Math.random,
      stop:    (b, reason) => this.stopAuto(b, reason),
    };
  }

  // ── 問い合わせ ────────────────────────────────────────────────────────────

  /** その大会がどの部屋で運営中か (HTTP 側から使う) */
  boundRoomOf(tournamentId: string): string | null {
    return this.roomOfCup.get(tournamentId) ?? null;
  }

  /**
   * 保存してある大会の参加者の参加コード (参加アプリの入口が受け付けるもの)。
   *
   * **運営を始める前の大会のぶんも入れる。** 受付で紙を配ったその場で繋いでもらい、全員が
   * 繋がるかを確かめられるようにするため。繋がるだけで、呼び出すのは運営中の大会の試合だけなので、
   * 運営していない大会のコードで繋がっても何も起きない。
   * 運営中の大会を先に並べる (同じコードが重なっていたら、運営中のほうの名前で迎える)
   */
  participantCodes(): ParticipantCodeEntry[] {
    const defs = readAllDefinitions();
    const running = (id: string) => this.roomOfCup.has(id);
    return [...defs.filter(d => running(d.id)), ...defs.filter(d => !running(d.id))]
      .flatMap(participantCodeEntries);
  }

  /** join_room 直後に流し込む状態メッセージ (後から開いた窓へのリプレイ) */
  joinMessagesFor(roomId: string): WsMessage[] {
    return [{ type: 'tournament_state', payload: this.payloadFor(roomId) }];
  }

  // ── ライフサイクル ────────────────────────────────────────────────────────

  bind(roomId: string, tournamentId: string): void {
    const already = this.byRoom.get(roomId);
    if (already && already.tournamentId === tournamentId) return;
    if (already) {
      throw new TournamentError(`この部屋では既に「${already.loaded.def.name}」を運営中です`);
    }
    const otherRoom = this.roomOfCup.get(tournamentId);
    if (otherRoom && otherRoom !== roomId) {
      throw new TournamentError(`この大会は別の部屋 (${otherRoom}) で運営中です`);
    }

    const room = this.deps.rm.getRoom(roomId);
    if (!room) throw new TournamentError('ルームが見つかりません');

    const found = loadTournament(tournamentId);
    if (!found) throw new TournamentError('大会が見つかりません');

    // 同じ参加コードが2人を指すと、どちらを呼び出すか決まらない。大会のコードは別々に作るので
    // 普通は重ならず、重なるのは同じ大会データを別の ID で読み込んだときくらい
    const others = this.deps.rm.appHub?.entries().filter(e => e.tournamentId !== tournamentId) ?? [];
    const clash  = participantCodeEntries(found.def).find(e => others.some(o => o.code === e.code));
    if (clash) {
      throw new TournamentError(
        `${clash.name} の参加コードが、別の大会か練習会のコードと重なっています。`
        + '大会を「編集」して「別名で保存」すると、新しいコードが付きます');
    }

    // **ここが「大会運営の開始」。** 開始するまでは bye も未対戦のままにしてあるので、
    // この時点で startedAt を入れ、下の resolveMatches で不戦勝を確定させる
    // (2回目以降の bind では既に入っているので、時刻は最初の1回で固定される)
    const loaded: LoadedTournament = found.state.startedAt !== null
      ? found
      : { ...found, state: { ...found.state, startedAt: Date.now() } };

    // armed / in_progress はスロット割り当てというプロセス内の状態と対になっている。
    // 前回の運営が中断したまま保存されているとカードが永久に「準備中」で詰まるので、
    // bind のたびに ready へ戻す (結果を持つカードは resolveMatches 側が優先する)
    const revived = loaded.state.matches.map(m =>
      (m.status === 'armed' || m.status === 'in_progress') ? { ...m, status: 'ready' as const } : m);

    const listener = (st: ServerStatusPayload) => this.onServerStatus(roomId, st);
    room.manager.on('status', listener);

    const binding: Binding = {
      roomId,
      tournamentId,
      loaded,
      // レーンは bind した部屋そのもの
      lanes: [{
        roomId,
        primary:      true,
        armedMatchId: null,
        lastStatus:   room.manager.getStatus(),
        autoTimer:    null,
        listener,
      }],
      // まだ1試合もしていない大会はオープニングから始める (いきなり対戦表を出さない)。
      // 途中まで進んだ大会を開き直したときは出さない — 再起動のたびに開幕し直すことになる
      displayView:  hasPlayedAnyMatch(revived) ? 'auto' : 'opening',
      openingStartedAt: null,
      bracketView:  'auto',
      groupView:    'auto',
      autoPlay:     AUTO_PLAY_OFF,
      keepalive: setInterval(() => this.deps.rm.touchRoom(roomId), KEEPALIVE_MS),
    };
    this.byRoom.set(roomId, binding);
    this.roomOfCup.set(tournamentId, roomId);
    // 文脈は binding の startedAt を見るので、ここで初めて bye が不戦勝になる
    commit(binding, resolveFor(binding, revived));

    // 大会運営中はデモ・リピートと排他 (自動進行が勝手に次の対戦を始めてしまうため)
    room.manager.setDemoMode(false);
    room.manager.setRepeatMode(false);
    // まだ試合を選んでいないので、最初の回戦のマップを出しておく (arm で改めて確定する)
    const firstMap = mapForStage(binding.loaded, 0);
    if (firstMap) room.manager.loadMap(firstMap);

    this.publish(roomId);
    // 参加コードの並び (運営中の大会が先) が変わる
    this.deps.onBindingsChanged?.();
  }

  unbind(roomId: string): void {
    const b = this.byRoom.get(roomId);
    if (!b) return;
    const primary = primaryLane(b);
    this.detach(b);
    const manager = this.deps.rm.getRoom(primary.roomId)?.manager;
    manager?.off('status', primary.listener);
    // 大会運営中はスロット割り当て・フェーズを大会側が握っている。運営を終える
    // (途中で中断する場合も含む) ときにリセットしておかないと、コントロール窓が
    // 大会最後の対戦のフェーズに固まったまま手動操作に戻れなくなる
    manager?.requestReset().catch(e => console.error('大会運営終了時のリセットに失敗しました:', e));
    this.publish(primary.roomId);
  }

  /** ルームが破棄されたときの後始末 (RoomManager.onRoomDestroyed から呼ぶ) */
  handleRoomDestroyed(roomId: string): void {
    const b = this.byRoom.get(roomId);
    if (!b) return;
    this.detach(b);
  }

  shutdown(): void {
    const primaries = new Set(Array.from(this.byRoom.values(), b => b.roomId));
    for (const roomId of primaries) this.unbind(roomId);
  }

  private detach(b: Binding): void {
    clearInterval(b.keepalive);
    clearTimer(b);
    this.byRoom.delete(b.roomId);
    this.roomOfCup.delete(b.tournamentId);
    this.deps.onBindingsChanged?.();
  }

  // ── 運営コマンド ──────────────────────────────────────────────────────────

  // async のまま保つ。同期的に投げると呼び出し側が try/catch と .catch() の
  // 両方を書く羽目になるので、失敗は必ず rejection で返す
  async armMatch(roomId: string, matchId: string): Promise<void> {
    const b = this.require(roomId);
    return armMatch(this.env, b, pickLaneFor(b, matchId), matchId);
  }

  /** matchId を省略すると、準備中のレーンをすべて取り消す */
  cancelArm(roomId: string, matchId?: string): void {
    cancelArm(this.env, this.require(roomId), matchId);
  }

  /**
   * 運営がその部屋をリセットする (コントロール画面・運営パネルのどちらから押しても)。
   * その部屋のレーンで準備中の試合を取り消す。
   *
   * 対戦が始まってからのリセットは statusBridge が試合を戻すが、開始前に準備した試合は
   * 部屋のリセットの前後で phase が setup のまま変わらず、大会側だけ「準備済み」で残る。
   * **armMatch・自動進行が内部で呼ぶ requestReset には掛けない** (準備しようとしている試合を
   * 取り消してしまう) ので、ServerManager ではなく運営のメッセージの経路から呼ぶ。
   */
  cancelArmedInRoom(roomId: string): void {
    const b = this.byRoom.get(roomId);
    const armed = b && laneOfRoom(b, roomId)?.armedMatchId;
    // 始まった後 (対戦中・確定待ち) は従来どおり statusBridge と確定の流れに任せる
    if (b && armed && b.loaded.state.matches.find(m => m.id === armed)?.status === 'armed') {
      cancelArm(this.env, b, armed);
    }
  }

  acknowledgeTie(roomId: string, matchId: string): void {
    acknowledgeTie(this.env, this.require(roomId), matchId);
  }

  confirmResult(roomId: string, matchId: string, winnerSide?: 0 | 1, note?: string): void {
    confirmResult(this.env, this.require(roomId), matchId, winnerSide, note);
  }

  discardResult(roomId: string, matchId: string, rematchMapCatalogId?: string): void {
    discardResult(this.env, this.require(roomId), matchId, rematchMapCatalogId);
  }

  reopenMatch(roomId: string, matchId: string, cascade = false): void {
    reopenMatch(this.env, this.require(roomId), matchId, cascade);
  }

  setWalkover(roomId: string, matchId: string, winnerSide: 0 | 1 | null): void {
    setWalkover(this.env, this.require(roomId), matchId, winnerSide);
  }

  setStageMap(roomId: string, stage: number, mapCatalogId: string | null): void {
    setStageMap(this.env, this.require(roomId), stage, mapCatalogId);
  }

  setMatchMap(roomId: string, matchId: string, mapCatalogId: string | null): void {
    setMatchMap(this.env, this.require(roomId), matchId, mapCatalogId);
  }

  swapSides(roomId: string, matchId: string): void {
    swapSides(this.env, this.require(roomId), matchId);
  }

  setQualifier(
    roomId: string, group: number, rank: number, participantId: string | null, cascade = false,
  ): void {
    setQualifier(this.env, this.require(roomId), group, rank, participantId, cascade);
  }

  setQualifierExclusion(
    roomId: string, participantId: string, excluded: boolean, cascade = false,
  ): void {
    setQualifierExclusion(this.env, this.require(roomId), participantId, excluded, cascade);
  }

  confirmQualifiers(roomId: string, confirmed: boolean): void {
    confirmQualifiers(this.env, this.require(roomId), confirmed);
  }

  /**
   * 観戦画面に出すものを切り替える。
   *
   * **運営席 (?mode=tournament) の表示とは連動しない。** 観客には予選表を出したまま、
   * 手元では決勝の組み合わせを確認したい、という場面があるため別々に持つ。
   */
  setDisplayView(roomId: string, view: TournamentDisplayView): void {
    const b = this.require(roomId);
    if (!displayViewAvailable(b.loaded.def.stage.format, view)) {
      throw new TournamentError('この大会には切り替える表がありません');
    }
    b.displayView = view;
    // オープニングを出し直したときは静止画から (運営が改めて「流す」を押す)
    if (view === 'opening') b.openingStartedAt = null;
    this.publish(roomId);
  }

  /** オープニングの静止画から演出を流し始める。もう流していれば頭から流し直す */
  playOpening(roomId: string): void {
    const b = this.require(roomId);
    if (b.displayView !== 'opening') {
      throw new TournamentError('観戦画面にオープニングを出していません');
    }
    b.openingStartedAt = Date.now();
    this.publish(roomId);
  }

  /**
   * 観戦画面のトーナメント表の型を切り替える。運営席の表示とは連動しない。
   * 勝ち上がりの表を持たない形式 (リーグ) には型が無いので拒否する。
   */
  setBracketView(roomId: string, view: TournamentBracketView): void {
    const b = this.require(roomId);
    if (!hasBracket(b.loaded.def.stage.format)) {
      throw new TournamentError('この大会にはトーナメント表がありません');
    }
    b.bracketView = view;
    this.publish(roomId);
  }

  /**
   * 観戦画面の予選リーグ表で出すリーグを切り替える。運営席の表示とは連動しない。
   * 予選リーグ (group-then-bracket) だけ。数値は実在するリーグ番号でなければならない。
   */
  setGroupView(roomId: string, view: TournamentGroupView): void {
    const b = this.require(roomId);
    if (b.loaded.def.stage.format !== 'group-then-bracket') {
      throw new TournamentError('この大会には予選リーグがありません');
    }
    if (typeof view === 'number' && !groupsOf(b.loaded.def)[view]) {
      throw new TournamentError('そのリーグはありません');
    }
    b.groupView = view;
    this.publish(roomId);
  }

  /**
   * 自動進行 (オートプレイ) を入れる / 切る。
   *
   * `loop` / `announce` / `tieBreak` を省略すると今の設定を保つ — パネルのボタン (自動で進める /
   * 繰り返す / アナウンスを挟む / 同点の扱い) が互いの設定を巻き戻さないようにするため。
   * 入れ直しは停止理由も消す。
   */
  setAutoPlay(
    roomId: string, enabled: boolean, loop?: boolean, announce?: boolean, tieBreak?: AutoPlayTieBreak,
  ): void {
    const b = this.require(roomId);
    b.autoPlay = {
      enabled,
      loop:     loop     ?? b.autoPlay.loop,
      announce: announce ?? b.autoPlay.announce,
      tieBreak: tieBreak ?? b.autoPlay.tieBreak,
      stoppedReason: null,
    };
    if (!enabled) clearTimer(b);
    this.publish(roomId);   // publish の中で次の一手を予約する
  }

  /** 未提出だった参加者に、当日届いたプログラムを紐付ける */
  assignProgram(roomId: string, participantId: string, catalogId: string | null): void {
    const b = this.require(roomId);
    const updated = assignProgram(b.tournamentId, participantId, catalogId);
    if (!updated) throw new TournamentError('参加者またはプログラムが見つかりません');
    b.loaded = updated;
    this.publish(roomId);
  }

  /** server/tournament/ を再走査し、運営中の大会も読み直す */
  rescan(roomId: string): void {
    scanTournaments(id => this.boundRoomOf(id));
    const b = this.byRoom.get(roomId);
    if (b) {
      const reloaded = loadTournament(b.tournamentId);
      if (reloaded) b.loaded = reloaded;
    }
    this.publish(roomId);
  }

  // ── 内部 ──────────────────────────────────────────────────────────────────

  private onServerStatus(roomId: string, st: ServerStatusPayload): void {
    const b = this.byRoom.get(roomId);
    if (!b) return;
    // どのレーンから来た status か。レーンごとに独立して進むので取り違えない
    const lane = laneOfRoom(b, roomId);
    if (!lane) return;
    // 自動進行の判断材料。**先に更新すること** — この下の経路は publish して
    // そこから次の一手を予約するので、古い status で判断すると1手ぶんズレる
    lane.lastStatus = st;
    applyServerStatus(this.env, b, lane, st);
    // 状態が変わらなかった (publish しなかった) 経路のための保険。
    // 予約済みなら scheduleNext は何もしないので、二重に予約されることはない
    scheduleNext(this.env, b);
  }

  private stopAuto(b: Binding, reason: string): void {
    clearTimer(b);
    b.autoPlay = { ...b.autoPlay, enabled: false, stoppedReason: reason };
    this.publish(b.roomId);
  }

  private require(roomId: string): Binding {
    const b = this.byRoom.get(roomId);
    if (!b) throw new TournamentError('この部屋では大会を運営していません');
    return b;
  }

  /**
   * 配信する状態。**部屋がレーンのどれであっても、大会としては同じものを配る** —
   * boundRoomId と armedMatchId は常に主レーンのものにして、
   * 「どのレーンで何が走っているか」は lanes に入れる。
   */
  private payloadFor(roomId: string): TournamentStatePayload | null {
    const b = this.byRoom.get(roomId);
    if (!b) return null;
    return buildStatePayload(
      b.loaded, b.roomId, primaryLane(b).armedMatchId, b.displayView, b.autoPlay,
      b.lanes.map(l => ({ roomId: l.roomId, primary: l.primary, armedMatchId: l.armedMatchId })),
      b.bracketView, b.groupView, b.openingStartedAt,
    );
  }

  /**
   * 配信する。**状態が変わる操作は必ずここを通る**ので、自動進行の次の一手も
   * ここで予約する (操作ごとに書いて回ると必ず1つ書き漏らす)。
   */
  private publish(roomId: string): void {
    const b = this.byRoom.get(roomId);
    if (!b) {
      // unbind 直後。運営が終わったことを伝える
      this.deps.broadcast(roomId, { type: 'tournament_state', payload: null });
      return;
    }
    const payload = this.payloadFor(b.roomId);
    for (const lane of b.lanes) {
      this.deps.broadcast(lane.roomId, { type: 'tournament_state', payload });
    }
    scheduleNext(this.env, b);
  }
}

/**
 * 不戦の枠を除いて、結果を持つ試合が1つでもあるか (= 大会がもう始まっているか)。
 * bind の時点では armed / in_progress は ready に戻してあるので、結果の有無だけを見ればよい
 */
function hasPlayedAnyMatch(matches: readonly TournamentMatch[]): boolean {
  return matches.some(m => !isByeMatch(m) && m.result !== undefined);
}
