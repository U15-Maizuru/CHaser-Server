import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TournamentStatePayload, WsMessage } from '@u15/ws-types';
import { RoomManager } from '../RoomManager.js';
import { ParticipantCodeStore } from '../participant/codeStore.js';
import { ParticipantHub } from '../participant/ParticipantHub.js';
import { catalogDir, ensureCatalogDir } from '../programCatalog.js';
import { ensureMapCatalogDir, mapCatalogDir } from '../mapCatalog.js';
import { TournamentError, TournamentOrchestrator } from './TournamentOrchestrator.js';
import { ensureTournamentDir, loadTournament, tournamentRootDir } from './TournamentStore.js';

const ROOM  = 'test-orch';
const CUP   = 'orch-cup';
const PORTS: [number, number] = [39501, 39502];
/** 並列実行の副レーンへ払い出すポート (最大2本ぶん) */
const LANE_PORTS: [number, number] = [39511, 39514];

/** 全員 内蔵CPU の大会 (Python 不要で最後まで回せる) */
function cupDef(overrides: Record<string, unknown> = {}) {
  return {
    id: CUP,
    name: 'オーケストレータ杯',
    format: 'single-elimination',
    match: { doubleMode: false },
    participants: [
      { id: 'p1', name: 'A', seed: 1, program: { builtin: 'cpu' } },
      { id: 'p2', name: 'B', seed: 2, program: { builtin: 'cpu' } },
      { id: 'p3', name: 'C', seed: 3, program: { builtin: 'cpu' } },
      { id: 'p4', name: 'D', seed: 4, program: { builtin: 'cpu' } },
    ],
    ...overrides,
  };
}

function writeCup(def: unknown, id = CUP): void {
  const dir = path.join(tournamentRootDir(), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tournament.json'), JSON.stringify(def, null, 2));
}

describe('TournamentOrchestrator', () => {
  let rm: RoomManager;
  let orch: TournamentOrchestrator;
  let sent: { roomId: string; msg: WsMessage }[];
  /** 自動進行の乱数。テストごとに差し替えて抽選・シャッフルの結果を固定する */
  let random: () => number;

  const lastState = (): TournamentStatePayload | null => {
    for (let i = sent.length - 1; i >= 0; i--) {
      const m = sent[i]!.msg;
      if (m.type === 'tournament_state') return m.payload;
    }
    return null;
  };
  const matchOf = (id: string) => lastState()!.matches.find(m => m.id === id)!;

  beforeEach(() => {
    ensureTournamentDir();
    ensureCatalogDir();
    ensureMapCatalogDir();
    sent = [];
    random = Math.random;
    rm   = new RoomManager();
    rm.createRoom(ROOM, PORTS);
    // CPU 同士の対戦を現実的な時間で終わらせる (既定の 500ms/ターン では1ゲーム50秒超)
    rm.getRoom(ROOM)!.manager.setTurnDelay(0);
    orch = new TournamentOrchestrator({
      rm,
      broadcast: (roomId, msg) => sent.push({ roomId, msg }),
      // 自動進行の「観客に見せる間」はテストでは要らない。ただし arm だけは
      // 少し置く — 確定や予選確定を見届ける前に次の対戦が始まってしまうため
      autoPlayDelaysMs: {
        arm: 300, start: 10, nextRound: 10, confirm: 10, qualifiers: 10, restart: 10,
      },
      random: () => random(),
      lanePortRange: LANE_PORTS,
    });
  });

  afterEach(() => {
    orch.shutdown();
    rm.shutdown();
    fs.rmSync(tournamentRootDir(), { recursive: true, force: true });
    fs.rmSync(catalogDir(), { recursive: true, force: true });
    fs.rmSync(mapCatalogDir(), { recursive: true, force: true });
  });

  describe('観戦画面の表示 (予選なしの大会)', () => {
    it('切り替える表が無い形式では拒否する', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      expect(() => orch.setDisplayView(ROOM, 'groups')).toThrow(TournamentError);
      // 決勝進出者の一覧も予選のある形式だけ
      expect(() => orch.setDisplayView(ROOM, 'qualifiers')).toThrow(TournamentError);
    });

    it('予選リーグ表のリーグ指定は予選リーグの大会だけ', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      expect(() => orch.setGroupView(ROOM, 0)).toThrow(TournamentError);
      expect(() => orch.setGroupView(ROOM, 'all')).toThrow(TournamentError);
    });

    it('トーナメント表の型を切り替えられる (既定は進行に追従)', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      expect(lastState()!.bracketView).toBe('auto');

      orch.setBracketView(ROOM, 'left');
      expect(lastState()!.bracketView).toBe('left');
      // 表示するものの指定 (displayView) とは別軸 (まだ1試合もしていないのでオープニングのまま)
      expect(lastState()!.displayView).toBe('opening');

      orch.setBracketView(ROOM, 'auto');
      expect(lastState()!.bracketView).toBe('auto');
    });

    it('まだ1試合もしていない大会はオープニングから始まり、試合を準備すると進行に戻る', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      expect(lastState()!.displayView).toBe('opening');
      // 運営が流すまでは静止画
      expect(lastState()!.openingStartedAt).toBeNull();

      orch.playOpening(ROOM);
      expect(lastState()!.openingStartedAt).not.toBeNull();

      await orch.armMatch(ROOM, 'SF1');
      expect(lastState()!.displayView).toBe('auto');
      expect(lastState()!.openingStartedAt).toBeNull();
    });

    it('オープニングを出していないときは流せない。出し直すと静止画に戻る', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.playOpening(ROOM);

      orch.setDisplayView(ROOM, 'auto');
      expect(() => orch.playOpening(ROOM)).toThrow(TournamentError);

      orch.setDisplayView(ROOM, 'opening');
      expect(lastState()!.openingStartedAt).toBeNull();
    });

    it('試合を済ませた大会を開き直してもオープニングは出ない。運営が出し直すことはできる', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', 0);
      orch.unbind(ROOM);

      orch.bind(ROOM, CUP);
      expect(lastState()!.displayView).toBe('auto');
      orch.setDisplayView(ROOM, 'opening');
      expect(lastState()!.displayView).toBe('opening');
    });

    it('参加者一覧は予選のない形式でも出せる。次の試合を準備すると自動で進行に戻る', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);

      orch.setDisplayView(ROOM, 'participants');
      expect(lastState()!.displayView).toBe('participants');

      await orch.armMatch(ROOM, 'SF1');
      expect(lastState()!.displayView).toBe('auto');
    });
  });

  describe('マップの映し出し', () => {
    it('運営が映したマップは、次の試合を準備すると自動で外れる', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;

      manager.setMapPreview('map-a');
      expect(manager.getStatus().previewMapId).toBe('map-a');

      await orch.armMatch(ROOM, 'SF1');
      expect(manager.getStatus().previewMapId).toBeNull();
    });

    it('何も映していないときの準備では、余計な配信を出さない (previewMapId は null のまま)', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;
      expect(manager.getStatus().previewMapId).toBeNull();

      await orch.armMatch(ROOM, 'SF1');
      expect(manager.getStatus().previewMapId).toBeNull();
    });
  });

  describe('bind / unbind', () => {
    it('bind すると状態が配信される', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);

      const st = lastState()!;
      expect(st.tournamentId).toBe(CUP);
      expect(st.boundRoomId).toBe(ROOM);
      expect(st.matches).toHaveLength(3);
      expect(orch.boundRoomOf(CUP)).toBe(ROOM);
    });

    it('bind して初めて「運営開始」になり、不戦勝がそこで確定する', () => {
      // 3人 = サイズ4・bye1つ。開始前の大会を「もう1試合終わっている」ことにしない
      writeCup(cupDef({ participants: cupDef().participants.slice(0, 3) }));

      const before = loadTournament(CUP)!;
      expect(before.state.startedAt).toBeNull();
      const byeBefore = before.state.matches.find(m => m.byeA || m.byeB)!;
      expect(byeBefore.status).not.toBe('done');
      expect(byeBefore.result).toBeUndefined();
      // それでも「誰が上がるか」は決まっているので、次の回戦には顔が出る
      const final = before.state.matches.find(m => m.id === 'FINAL')!;
      expect([final.resolvedA, final.resolvedB]).toContain('p1');

      orch.bind(ROOM, CUP);

      const after = loadTournament(CUP)!;
      expect(after.state.startedAt).not.toBeNull();
      const byeAfter = after.state.matches.find(m => m.id === byeBefore.id)!;
      expect(byeAfter.status).toBe('done');
      expect(byeAfter.result?.decidedBy).toBe('walkover');
    });

    it('開始時刻は最初の bind で固定される (bind し直しても動かない)', () => {
      writeCup(cupDef({ participants: cupDef().participants.slice(0, 3) }));
      orch.bind(ROOM, CUP);
      const first = loadTournament(CUP)!.state.startedAt;

      orch.unbind(ROOM);
      orch.bind(ROOM, CUP);
      expect(loadTournament(CUP)!.state.startedAt).toBe(first);
    });

    it('bind するとデモ・リピートが強制的に切られる', () => {
      writeCup(cupDef());
      const manager = rm.getRoom(ROOM)!.manager;
      manager.setDemoMode(true);
      manager.setRepeatMode(true);

      orch.bind(ROOM, CUP);
      expect(manager.getStatus().demoMode).toBe(false);
      expect(manager.getStatus().repeatMode).toBe(false);
    });

    it('デモが後から有効化されても打ち消す (自己修復)', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;

      manager.setDemoMode(true);
      expect(manager.getStatus().demoMode).toBe(false);
    });

    it('同じ部屋に別の大会は bind できない', () => {
      writeCup(cupDef());
      writeCup(cupDef({ id: 'other' }), 'other');
      orch.bind(ROOM, CUP);
      expect(() => orch.bind(ROOM, 'other')).toThrow(TournamentError);
    });

    it('同じ大会を別の部屋に bind できない', () => {
      writeCup(cupDef());
      rm.createRoom('room-2', [39503, 39504]);
      orch.bind(ROOM, CUP);
      expect(() => orch.bind('room-2', CUP)).toThrow(/別の部屋/);
    });

    it('同じ組み合わせの bind は冪等', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      expect(() => orch.bind(ROOM, CUP)).not.toThrow();
    });

    it('unbind で紐付けが外れ、null が配信される', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.unbind(ROOM);
      expect(lastState()).toBeNull();
      expect(orch.boundRoomOf(CUP)).toBeNull();
    });

    it('unbind するとコントロール窓が手動操作できるようリセットする', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;
      const spy = vi.spyOn(manager, 'requestReset');

      await orch.armMatch(ROOM, 'SF1');
      // 準備済み (armed) のまま運営を終了しても、対戦のコントロールが
      // 大会側に握られたまま戻ってこなくなってはいけない
      orch.unbind(ROOM);

      expect(spy).toHaveBeenCalled();
    });

    it('存在しない大会の bind はエラー', () => {
      expect(() => orch.bind(ROOM, 'nope')).toThrow(/大会が見つかりません/);
    });

    it('join したウィンドウへリプレイする状態を返す', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      const msgs = orch.joinMessagesFor(ROOM);
      expect(msgs).toHaveLength(1);
      expect(msgs[0]!.type).toBe('tournament_state');
      expect((msgs[0]!.payload as TournamentStatePayload).tournamentId).toBe(CUP);
    });
  });

  describe('armMatch', () => {
    it('スロットへ自動割り当てし、開始できる状態にする', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await orch.armMatch(ROOM, 'SF1');

      const status = rm.getRoom(ROOM)!.manager.getStatus();
      expect(status.clients[0]!.type).toBe('cpu');
      expect(status.clients[1]!.type).toBe('cpu');
      expect(status.clients[0]!.state).toBe('ready');
      expect(status.clients[1]!.state).toBe('ready');
      expect(matchOf('SF1').status).toBe('armed');
      expect(lastState()!.armedMatchId).toBe('SF1');
    });

    it('2ゲーム制の大会では doubleMode が ON になる', async () => {
      writeCup(cupDef({ match: { doubleMode: true } }));
      orch.bind(ROOM, CUP);
      await orch.armMatch(ROOM, 'SF1');
      expect(rm.getRoom(ROOM)!.manager.getStatus().doubleMode).toBe(true);
    });

    it('reset → setDoubleMode → setClientType の順で呼ぶ', async () => {
      writeCup(cupDef({ match: { doubleMode: true } }));
      orch.bind(ROOM, CUP);

      const manager = rm.getRoom(ROOM)!.manager;
      const calls: string[] = [];
      vi.spyOn(manager, 'requestReset').mockImplementation(async () => { calls.push('reset'); });
      vi.spyOn(manager, 'setDoubleMode').mockImplementation(() => { calls.push('double'); });
      vi.spyOn(manager, 'setClientType').mockImplementation(async () => { calls.push('client'); });

      await orch.armMatch(ROOM, 'SF1');
      expect(calls).toEqual(['reset', 'double', 'client', 'client']);
      vi.restoreAllMocks();
    });

    it('side0 = slotA の不変条件 (第1シードが COOL 側)', async () => {
      // 2ゲーム制なら先攻/後攻はランダム化されないので、決定論的な既定の並びを確認できる
      // (1ゲーム制はこの並びをコイントスでランダム化する — 別テストで確認する)
      writeCup(cupDef({ match: { doubleMode: true } }));
      orch.bind(ROOM, CUP);

      const manager = rm.getRoom(ROOM)!.manager;
      const assigned: [number, string][] = [];
      vi.spyOn(manager, 'setClientType').mockImplementation(async (slot, type) => {
        assigned.push([slot, type]);
      });

      await orch.armMatch(ROOM, 'SF1');
      // SF1 は p1 (slotA) vs p4 (slotB)。slotA が slot 0 に入る
      expect(matchOf('SF1').resolvedA).toBe('p1');
      expect(matchOf('SF1').resolvedB).toBe('p4');
      expect(assigned.map(a => a[0])).toEqual([0, 1]);
      vi.restoreAllMocks();
    });

    it('参加者が TCP でつなぐ大会では、プログラム未登録でも枠を TCP の待ち受けにする (内蔵CPU はそのまま)', async () => {
      writeCup(cupDef({
        match: { doubleMode: true, connection: 'tcp' },
        participants: [
          { id: 'p1', name: 'A', seed: 1, program: null },
          { id: 'p2', name: 'B', seed: 2, program: null },
          { id: 'p3', name: 'C', seed: 3, program: null },
          { id: 'p4', name: 'D', seed: 4, program: { builtin: 'cpu' } },
        ],
      }));
      orch.bind(ROOM, CUP);

      const manager = rm.getRoom(ROOM)!.manager;
      const assigned: [number, string][] = [];
      vi.spyOn(manager, 'setClientType').mockImplementation(async (slot, type) => {
        assigned.push([slot, type]);
      });

      // SF1 は p1 (未登録 → TCP) vs p4 (内蔵CPU)
      await orch.armMatch(ROOM, 'SF1');
      expect(assigned).toEqual([[0, 'tcp'], [1, 'cpu']]);
      vi.restoreAllMocks();
    });

    describe('参加アプリでつなぐ参加者 (参加コードは大会データの参加者の行にある)', () => {
      const CODE = 'ABCD2345';
      let dir: string;
      const appCup = (p1Code?: string) => cupDef({
        match: { doubleMode: true },
        participants: [
          { id: 'p1', name: 'A', seed: 1, program: null, connection: 'app', ...(p1Code ? { code: p1Code } : {}) },
          { id: 'p2', name: 'B', seed: 2, program: null, connection: 'app' },
          { id: 'p3', name: 'C', seed: 3, program: null, connection: 'tcp' },
          { id: 'p4', name: 'D', seed: 4, program: { builtin: 'cpu' } },
        ],
      });

      beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u15-codes-'));
      });
      afterEach(() => {
        vi.restoreAllMocks();
        rm.appHub?.close();
        rm.appHub = null;
        fs.rmSync(dir, { recursive: true, force: true });
      });

      it('その人の参加コードで呼び出す (参加者ごとの指定が大会の既定より優先)。コードが無ければ準備できない', async () => {
        rm.appHub = new ParticipantHub(new ParticipantCodeStore(path.join(dir, 'codes.json')));
        const manager = rm.getRoom(ROOM)!.manager;
        const assigned: unknown[] = [];
        vi.spyOn(manager, 'setClientType').mockImplementation(async (slot, type, _p, app) => {
          assigned.push([slot, type, app]);
        });

        // フォルダへ直接置いた大会はコードが付いていないことがある
        writeCup(appCup());
        orch.bind(ROOM, CUP);
        await expect(orch.armMatch(ROOM, 'SF1')).rejects.toThrow(/参加コードがありません/);
        orch.unbind(ROOM);

        writeCup(appCup(CODE));
        orch.bind(ROOM, CUP);
        // SF1 は p1 (参加アプリ) vs p4 (内蔵CPU)。内蔵 CPU は運営BOT ではない
        await orch.armMatch(ROOM, 'SF1');
        expect(assigned).toEqual([[0, 'app', { code: CODE, vsBot: false }], [1, 'cpu', undefined]]);
      });

      it('運営を始める前の大会のコードも受け付ける (受付で繋がるかを確かめられる)。運営開始は自分のコードと重ならない', () => {
        const hub = new ParticipantHub(new ParticipantCodeStore(path.join(dir, 'codes.json')));
        hub.setTournamentCodes(() => orch.participantCodes());
        rm.appHub = hub;
        writeCup(appCup(CODE));

        expect(hub.find('abcd-2345')).toMatchObject({ name: 'A', tournamentId: CUP, participantId: 'p1' });
        // 受け付ける一覧には自分の大会のコードも入っているが、それは「重なり」ではない
        expect(() => orch.bind(ROOM, CUP)).not.toThrow();
        orch.unbind(ROOM);
        expect(hub.find(CODE)).toBeDefined();
      });

      it('練習会のコードと重なる大会は運営を始められない', () => {
        const file = path.join(dir, 'codes.json');
        fs.writeFileSync(file, JSON.stringify({ entries: [{ code: CODE, name: 'x', createdAt: '2026-01-01' }] }));
        rm.appHub = new ParticipantHub(new ParticipantCodeStore(file));
        writeCup(appCup(CODE));
        expect(() => orch.bind(ROOM, CUP)).toThrow(/重なって/);
      });
    });

    it('参加者が TCP でつなぐ大会では、同時に複数の試合を行えない', () => {
      writeCup({
        id: CUP, name: 'BOT杯', format: 'bot-then-bracket',
        match: { doubleMode: false, connection: 'tcp' },
        stage: { advanceCount: 2, bot: { program: { builtin: 'cpu' }, name: '運営BOT', map: 'fixed-map' } },
        participants: ['A', 'B', 'C', 'D'].map((n, i) => ({ id: `p${i}`, name: n, seed: i + 1, program: null })),
      });
      orch.bind(ROOM, CUP);
      expect(() => orch.setLaneCount(ROOM, 2)).toThrow(/TCP/);
    });

    it('swapSides で先攻・後攻を入れ替えられる (ready の間だけ)', async () => {
      writeCup(cupDef({ match: { doubleMode: true } }));
      orch.bind(ROOM, CUP);

      const before = matchOf('SF1');
      orch.swapSides(ROOM, 'SF1');
      const after = matchOf('SF1');
      expect(after.resolvedA).toBe(before.resolvedB);
      expect(after.resolvedB).toBe(before.resolvedA);
      expect(after.slotA).toEqual(before.slotB);
      expect(after.slotB).toEqual(before.slotA);

      await orch.armMatch(ROOM, 'SF1');
      expect(() => orch.swapSides(ROOM, 'SF1')).toThrow(TournamentError);
    });

    it('相手が未確定の試合は arm できない', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await expect(orch.armMatch(ROOM, 'FINAL')).rejects.toThrow(/まだ開始できません/);
    });

    it('別の試合が準備中なら arm できない', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await orch.armMatch(ROOM, 'SF1');
      await expect(orch.armMatch(ROOM, 'SF2')).rejects.toThrow(/別の試合が準備中/);
    });

    it('プログラム未提出の参加者がいると arm できない', async () => {
      writeCup(cupDef({
        participants: [
          { id: 'p1', name: 'A', seed: 1, program: null },
          { id: 'p2', name: 'B', seed: 2, program: { builtin: 'cpu' } },
        ],
      }));
      orch.bind(ROOM, CUP);
      await expect(orch.armMatch(ROOM, 'FINAL')).rejects.toThrow(/A のプログラムが登録されていません/);
    });

    it('片方のプログラムが無いとき、スロットを一切変更しない', async () => {
      // COOL だけ割り当ててから HOT で失敗すると、中途半端な準備状態が残ってしまう
      writeCup(cupDef({
        participants: [
          { id: 'p1', name: 'A', seed: 1, program: { builtin: 'cpu' } },
          { id: 'p2', name: 'B', seed: 2, program: null },
        ],
      }));
      orch.bind(ROOM, CUP);

      const manager = rm.getRoom(ROOM)!.manager;
      const spy = vi.spyOn(manager, 'setClientType');

      await expect(orch.armMatch(ROOM, 'FINAL')).rejects.toThrow(/B のプログラムが登録されていません/);
      expect(spy).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    it('中断した armed 状態は bind し直すと ready に戻る', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await orch.armMatch(ROOM, 'SF1');
      expect(matchOf('SF1').status).toBe('armed');

      // 運営が終了 → 再開 (アプリ再起動に相当)
      orch.unbind(ROOM);
      orch.bind(ROOM, CUP);

      expect(matchOf('SF1').status).toBe('ready');
      expect(lastState()!.armedMatchId).toBeNull();
    });

    it('回戦ごとのマップがあればそれを読む (4人なら準決勝=stage0 / 決勝=stage1)', async () => {
      writeCup(cupDef({
        stage: { map: { catalogId: 'cup-map', bracketStages: ['sf-map', 'final-map'] } },
      }));
      orch.bind(ROOM, CUP);

      const manager = rm.getRoom(ROOM)!.manager;
      const spy = vi.spyOn(manager, 'loadMap');

      await orch.armMatch(ROOM, 'SF1');
      expect(spy).toHaveBeenLastCalledWith('sf-map');

      orch.setWalkover(ROOM, 'SF1', 0);
      orch.setWalkover(ROOM, 'SF2', 0);
      await orch.armMatch(ROOM, 'FINAL');
      expect(spy).toHaveBeenLastCalledWith('final-map');
      vi.restoreAllMocks();
    });

    it('回戦の指定が null の回戦は大会全体の固定マップに従う', async () => {
      writeCup(cupDef({
        stage: { map: { catalogId: 'cup-map', bracketStages: [null, 'final-map'] } },
      }));
      orch.bind(ROOM, CUP);

      const spy = vi.spyOn(rm.getRoom(ROOM)!.manager, 'loadMap');
      await orch.armMatch(ROOM, 'SF1');
      expect(spy).toHaveBeenLastCalledWith('cup-map');
      vi.restoreAllMocks();
    });

    it('再試合のマップ指定は回戦ごとのマップより優先される', async () => {
      writeCup(cupDef({ stage: { map: { bracketStages: ['sf-map', null] } } }));
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', null);
      orch.discardResult(ROOM, 'SF1', 'rematch-map');

      const spy = vi.spyOn(rm.getRoom(ROOM)!.manager, 'loadMap');
      await orch.armMatch(ROOM, 'SF1');
      expect(spy).toHaveBeenLastCalledWith('rematch-map');
      vi.restoreAllMocks();
    });

    // 再試合のマップ指定 (rematchMapCatalogId) は discardResult した試合だけに付く。
    // 別の試合を arm するときに引きずってしまうと、同点になった試合以降ずっと
    // 別マップで進行することになってしまう
    it('固定マップの大会で別マップ再試合したあと、次の試合の準備では大会指定のマップに戻る', async () => {
      writeCup(cupDef({ stage: { map: { catalogId: 'cup-map' } } }));
      orch.bind(ROOM, CUP);

      orch.setWalkover(ROOM, 'SF1', null);            // 同点
      orch.discardResult(ROOM, 'SF1', 'rematch-map');  // 別マップで再試合
      orch.setWalkover(ROOM, 'SF1', 0);                // 再試合の結果を確定
      orch.setWalkover(ROOM, 'SF2', 0);

      const spy = vi.spyOn(rm.getRoom(ROOM)!.manager, 'loadMap');
      await orch.armMatch(ROOM, 'FINAL');
      expect(spy).toHaveBeenLastCalledWith('cup-map'); // rematch-map ではなく大会指定のマップ
      vi.restoreAllMocks();
    });

    // ランダムマップ運用では requestReset() の refreshForNewGame が引き直すのでこれ自体は
    // 元から動いていたが、固定マップ→ランダムのように運用が混在する大会もあるため、
    // 「引き直す」経路そのもの (generateRandomMap) が毎回明示的に呼ばれることも確かめる
    it('ランダムマップの大会で再試合したあと、次の試合の準備でも改めて引き直される', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);

      orch.setWalkover(ROOM, 'SF1', null);      // 同点
      orch.discardResult(ROOM, 'SF1');          // ランダムマップなのでマップ指定は不要
      orch.setWalkover(ROOM, 'SF1', 0);
      orch.setWalkover(ROOM, 'SF2', 0);

      const manager = rm.getRoom(ROOM)!.manager;
      const spy = vi.spyOn(manager, 'generateRandomMap');
      await orch.armMatch(ROOM, 'FINAL');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(manager.getStatus().mapSource.kind).toBe('random');
      vi.restoreAllMocks();
    });

    // 一番踏み外しやすいのは回戦ごとに運用 (固定/ランダム) が違うとき。準決勝は固定マップの
    // 再試合で source が 'catalog' のまま止まるので、決勝がランダム運用でも
    // 「ライブラリ由来は引き直さない」設計 (MapManager.refreshForNewGame) のせいで
    // 準決勝の再試合マップが決勝まで残ってしまいうる (armMatch 側で明示的に切り替える必要がある)
    it('準決勝を別マップで再試合したあと、決勝がランダム運用ならそちらもランダムに戻る', async () => {
      writeCup(cupDef({ stage: { map: { bracketStages: ['sf-map', null] } } }));
      orch.bind(ROOM, CUP);

      orch.setWalkover(ROOM, 'SF1', null);            // 同点
      orch.discardResult(ROOM, 'SF1', 'rematch-map');  // 準決勝だけ別マップで再試合
      orch.setWalkover(ROOM, 'SF1', 0);
      orch.setWalkover(ROOM, 'SF2', 0);

      const manager = rm.getRoom(ROOM)!.manager;
      const spy = vi.spyOn(manager, 'generateRandomMap');
      await orch.armMatch(ROOM, 'FINAL'); // 決勝 (stage1) は指定なし = ランダム運用
      expect(spy).toHaveBeenCalledTimes(1);
      expect(manager.getStatus().mapSource.kind).toBe('random');
      vi.restoreAllMocks();
    });

    it('cancelArm で準備を取り消せる', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await orch.armMatch(ROOM, 'SF1');
      orch.cancelArm(ROOM);
      expect(matchOf('SF1').status).toBe('ready');
      expect(lastState()!.armedMatchId).toBeNull();
    });

    it('運営が部屋をリセットすると、開始前に準備した試合も取り消される (cancelArmedInRoom)', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await orch.armMatch(ROOM, 'SF1');
      orch.cancelArmedInRoom(ROOM);
      expect(matchOf('SF1').status).toBe('ready');
      expect(lastState()!.armedMatchId).toBeNull();
    });

    it('cancelArmedInRoom は大会を運営していない部屋では何もしない', () => {
      expect(() => orch.cancelArmedInRoom(ROOM)).not.toThrow();
    });

    it('bind していない部屋では操作できない', async () => {
      await expect(orch.armMatch(ROOM, 'SF1')).rejects.toThrow(/大会を運営していません/);
    });
  });

  describe('結果の取り込みと確定', () => {
    /** 対戦を最後まで走らせて awaiting_confirm にする */
    async function playMatch(matchId: string): Promise<void> {
      await orch.armMatch(ROOM, matchId);
      await rm.getRoom(ROOM)!.manager.requestStart();
    }

    it('CPU 同士の対戦が終わると結果を取り込み確定待ちになる', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await playMatch('SF1');

      const m = matchOf('SF1');
      expect(m.status).toBe('awaiting_confirm');
      expect(m.result!.roundResults).toHaveLength(1);
      expect(m.result!.set).not.toBeNull();
    }, 20_000);

    it('確定すると勝者が次の試合へ進む', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await playMatch('SF1');

      const winner = matchOf('SF1').result!.winnerSide;
      // CPU 同士なので勝敗は決まる (同点なら手動決着が必要 = 別テスト)
      if (winner === null) return;

      orch.confirmResult(ROOM, 'SF1', winner);
      expect(matchOf('SF1').status).toBe('done');
      const expected = winner === 0 ? 'p1' : 'p4';
      // 先攻/後攻は1ゲーム制ではランダムなので、どちらの枠に入るかは問わず勝者が
      // 決勝に進んだことだけを見る
      expect([matchOf('FINAL').resolvedA, matchOf('FINAL').resolvedB]).toContain(expected);
    }, 20_000);

    it('確定待ち中にリセットされても結果は失われない', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await playMatch('SF1');
      expect(matchOf('SF1').status).toBe('awaiting_confirm');

      await rm.getRoom(ROOM)!.manager.requestReset();
      expect(matchOf('SF1').status).toBe('awaiting_confirm');
      expect(matchOf('SF1').result).toBeDefined();
    }, 20_000);

    it('4人トーナメントを最後まで自動進行できる', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);

      for (const id of ['SF1', 'SF2', 'FINAL']) {
        await playMatch(id);
        const w = matchOf(id).result!.winnerSide;
        orch.confirmResult(ROOM, id, w ?? 0);
        expect(matchOf(id).status).toBe('done');
      }

      const st = lastState()!;
      expect(st.matches.every(m => m.status === 'done')).toBe(true);
    }, 60_000);
  });

  describe('同点・やり直し', () => {
    it('トーナメントでは勝者不在のまま確定できない', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      // 両者棄権で winnerSide=null の結果を作る
      orch.setWalkover(ROOM, 'SF1', null);

      expect(() => orch.confirmResult(ROOM, 'SF1'))
        .toThrow(/同点です。再試合するか、勝者を指定してください/);
    });

    it('手動で勝者を指定すれば確定でき、decidedBy が manual になる', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', null);

      orch.confirmResult(ROOM, 'SF1', 1, '抽選');
      const m = matchOf('SF1');
      expect(m.status).toBe('done');
      expect(m.result!.winnerSide).toBe(1);
      expect(m.result!.decidedBy).toBe('manual');
      expect(m.result!.note).toBe('抽選');
      expect([matchOf('FINAL').resolvedA, matchOf('FINAL').resolvedB]).toContain('p4');
    });

    describe('acknowledgeTie (同点を「この結果で確定」でいったん認める)', () => {
      /** 対戦を最後まで走らせて awaiting_confirm にする (「結果の取り込みと確定」と同じ定義) */
      async function playMatch(matchId: string): Promise<void> {
        await orch.armMatch(ROOM, matchId);
        await rm.getRoom(ROOM)!.manager.requestStart();
      }

      it('確定できる結果が無い試合には使えない (setWalkover は即 done になるため)', () => {
        writeCup(cupDef());
        orch.bind(ROOM, CUP);
        orch.setWalkover(ROOM, 'SF1', null); // 両者棄権はその場で done になる (awaiting_confirm を経ない)

        expect(() => orch.acknowledgeTie(ROOM, 'SF1'))
          .toThrow(/確定できる結果がありません/);
      });

      it('勝敗がついた試合には使えない (この結果で確定 を使う場面)', async () => {
        writeCup(cupDef());
        orch.bind(ROOM, CUP);
        await playMatch('SF1');

        const winner = matchOf('SF1').result!.winnerSide;
        // CPU 同士なので勝敗は決まる (同点なら別のテストで扱う)
        if (winner === null) return;

        expect(() => orch.acknowledgeTie(ROOM, 'SF1'))
          .toThrow(/同点ではない試合には使えません/);
      }, 20_000);

      it('同点の試合を認めると tieAcknowledged が立ち、armedMatchId は残ったまま', async () => {
        writeCup(cupDef());
        orch.bind(ROOM, CUP);
        await playMatch('SF1');

        const winner = matchOf('SF1').result!.winnerSide;
        // CPU 同士が同点になったときだけ検証できる (非決定的。別テストが決着ありを扱う)
        if (winner !== null) return;

        orch.acknowledgeTie(ROOM, 'SF1');
        const m = matchOf('SF1');
        expect(m.tieAcknowledged).toBe(true);
        expect(m.status).toBe('awaiting_confirm'); // 再試合/裁定はまだ選んでいない
        expect(lastState()!.armedMatchId).toBe('SF1'); // 盤面の結果画面から進めてよい合図はこのフラグ側で持つ
      }, 20_000);
    });

    it('リーグでは引き分けをそのまま確定できる', () => {
      writeCup(cupDef({ format: 'league' }));
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'L-D1M1', null);

      expect(() => orch.confirmResult(ROOM, 'L-D1M1')).not.toThrow();
      expect(lastState()!.standings).not.toBeNull();
    });

    it('ランダムマップなら同点の再試合にマップ指定は不要', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', null);

      expect(() => orch.discardResult(ROOM, 'SF1')).not.toThrow();
      expect(matchOf('SF1').status).toBe('ready');
    });

    it('固定マップの大会では、同点の再試合にマップ変更が要る', () => {
      writeCup(cupDef({ stage: { map: { catalogId: 'fixed-map' } } }));
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', null);

      expect(() => orch.discardResult(ROOM, 'SF1'))
        .toThrow(/マップを変更してください/);

      expect(() => orch.discardResult(ROOM, 'SF1', 'another-map')).not.toThrow();
      expect(matchOf('SF1').rematchMapCatalogId).toBe('another-map');
    });

    it('その回戦だけマップ固定でも、同点の再試合にはマップ変更が要る', () => {
      // 大会全体はランダムでも、回戦を指定していれば引き直されないので同じ扱いにする
      writeCup(cupDef({ stage: { map: { bracketStages: ['sf-map', null] } } }));
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', null);

      expect(() => orch.discardResult(ROOM, 'SF1')).toThrow(/マップを変更してください/);
      // 決勝 (stage1) は指定が無いのでランダムのまま → 変更不要
      orch.setWalkover(ROOM, 'SF1', 0);
      orch.setWalkover(ROOM, 'SF2', 0);
      orch.setWalkover(ROOM, 'FINAL', null);
      expect(() => orch.discardResult(ROOM, 'FINAL')).not.toThrow();
    });

    it('勝敗がついた試合のやり直しにはマップ変更は要らない', () => {
      writeCup(cupDef({ stage: { map: { catalogId: 'fixed-map' } } }));
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', 0);

      expect(() => orch.discardResult(ROOM, 'SF1')).not.toThrow();
    });

    it('確定の取り消しは下流に確定があると cascade を要求する', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', 0);
      orch.setWalkover(ROOM, 'SF2', 0);
      orch.setWalkover(ROOM, 'FINAL', 0);

      expect(() => orch.reopenMatch(ROOM, 'SF1')).toThrow(/後の結果も取り消されます/);
      expect(() => orch.reopenMatch(ROOM, 'SF1', true)).not.toThrow();
      expect(matchOf('FINAL').status).toBe('pending');
      expect(matchOf('SF2').status).toBe('done'); // 無関係な枝は無傷
    });

    // 同点で再試合になった試合は、結果を捨てた時点で他の未実施の試合と同じ 'ready' に
    // 戻ってしまう。トーナメント表・リーグ表がここを見分けられるよう rematchPending を立てる
    it('同点の再試合は rematchPending が立ち、再試合の結果が確定すると消える', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', null); // 同点
      orch.discardResult(ROOM, 'SF1');

      expect(matchOf('SF1').status).toBe('ready');
      expect(matchOf('SF1').rematchPending).toBe(true);

      orch.setWalkover(ROOM, 'SF1', 0); // 再試合の結果を確定
      expect(matchOf('SF1').rematchPending).toBeUndefined();
    });

    it('同点でないやり直しでは rematchPending は立たない', () => {
      writeCup(cupDef({ stage: { map: { catalogId: 'fixed-map' } } }));
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', 0); // 勝敗あり

      orch.discardResult(ROOM, 'SF1');
      expect(matchOf('SF1').rematchPending).toBeUndefined();
    });

    it('下流の巻き戻しでも rematchPending は消える', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', null);
      orch.discardResult(ROOM, 'SF1');
      expect(matchOf('SF1').rematchPending).toBe(true);

      orch.setWalkover(ROOM, 'SF1', 0);
      orch.setWalkover(ROOM, 'SF2', 0);
      orch.setWalkover(ROOM, 'FINAL', 0);
      orch.reopenMatch(ROOM, 'SF1', true); // SF1 を含めて巻き戻す
      expect(matchOf('SF1').rematchPending).toBeUndefined();
    });
  });

  describe('setStageMap (運営中の回戦マップ差し替え)', () => {
    it('差し替えると実効値が変わり、配信される', () => {
      writeCup(cupDef({ stage: { map: { bracketStages: ['sf-map', null] } } }));
      orch.bind(ROOM, CUP);
      expect(lastState()!.stageMaps).toEqual(['sf-map', null]);

      orch.setStageMap(ROOM, 1, 'final-map');
      expect(lastState()!.stageMaps).toEqual(['sf-map', 'final-map']);
    });

    it('null に戻すと大会の設定に従う', () => {
      writeCup(cupDef({ stage: { map: { bracketStages: ['sf-map', null] } } }));
      orch.bind(ROOM, CUP);
      orch.setStageMap(ROOM, 0, null);
      expect(lastState()!.stageMaps).toEqual([null, null]);
    });

    it('差し替えは state.json に残り、次の arm で使われる', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setStageMap(ROOM, 0, 'sf-map');

      expect(loadTournament(CUP)!.state.decisions.stageMaps).toEqual({ '0': 'sf-map' });

      const spy = vi.spyOn(rm.getRoom(ROOM)!.manager, 'loadMap');
      await orch.armMatch(ROOM, 'SF1');
      expect(spy).toHaveBeenLastCalledWith('sf-map');
      vi.restoreAllMocks();
    });

    it('準備済みの試合と同じ回戦なら、その場で読み直す', async () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      await orch.armMatch(ROOM, 'SF1');

      const spy = vi.spyOn(rm.getRoom(ROOM)!.manager, 'loadMap');
      orch.setStageMap(ROOM, 0, 'sf-map');
      expect(spy).toHaveBeenCalledWith('sf-map');

      // 別の回戦なら準備中の試合には触らない
      spy.mockClear();
      orch.setStageMap(ROOM, 1, 'final-map');
      expect(spy).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    it('存在しない回戦とリーグは断る', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      expect(() => orch.setStageMap(ROOM, 2, 'x')).toThrow(/回戦は存在しません/);
      expect(() => orch.setStageMap(ROOM, -1, 'x')).toThrow(/回戦は存在しません/);

      orch.unbind(ROOM);
      writeCup(cupDef({ id: 'lg', format: 'league' }), 'lg');
      orch.bind(ROOM, 'lg');
      expect(() => orch.setStageMap(ROOM, 0, 'x')).toThrow(/トーナメント/);
    });
  });

  describe('setMatchMap (3位決定戦だけのマップ差し替え)', () => {
    it('差し替えると thirdPlaceMapId が変わり、配信される (決勝の回戦マップとは別に持てる)', () => {
      writeCup(cupDef({
        stage: { thirdPlaceMatch: true, map: { catalogId: 'cup-map', bracketStages: [null, 'final-map'] } },
      }));
      orch.bind(ROOM, CUP);
      // 差し替え前は決勝と同じ回戦マップに従う
      expect(lastState()!.thirdPlaceMapId).toBe('final-map');

      orch.setMatchMap(ROOM, 'THIRD', 'third-map');
      expect(lastState()!.thirdPlaceMapId).toBe('third-map');
      // 決勝側 (stageMaps) は変わらない — 両者は別の値を持てる
      expect(lastState()!.stageMaps).toEqual([null, 'final-map']);
    });

    it('null に戻すと決勝と同じマップに戻る', () => {
      writeCup(cupDef({
        stage: { thirdPlaceMatch: true, map: { bracketStages: [null, 'final-map'] } },
      }));
      orch.bind(ROOM, CUP);
      orch.setMatchMap(ROOM, 'THIRD', 'third-map');
      orch.setMatchMap(ROOM, 'THIRD', null);
      expect(lastState()!.thirdPlaceMapId).toBe('final-map');
    });

    it('決勝・3位決定戦以外の試合には使えない', () => {
      writeCup(cupDef({ stage: { thirdPlaceMatch: true } }));
      orch.bind(ROOM, CUP);
      expect(() => orch.setMatchMap(ROOM, 'SF1', 'x')).toThrow(/個別に指定できません/);
    });

    it('差し替えは state.json に残り、次の arm で使われる', async () => {
      writeCup(cupDef({ stage: { thirdPlaceMatch: true } }));
      orch.bind(ROOM, CUP);
      orch.setMatchMap(ROOM, 'THIRD', 'third-map');
      expect(loadTournament(CUP)!.state.decisions.matchMaps).toEqual({ THIRD: 'third-map' });

      orch.setWalkover(ROOM, 'SF1', 0);
      orch.setWalkover(ROOM, 'SF2', 0);
      const spy = vi.spyOn(rm.getRoom(ROOM)!.manager, 'loadMap');
      await orch.armMatch(ROOM, 'THIRD');
      expect(spy).toHaveBeenLastCalledWith('third-map');
      vi.restoreAllMocks();
    });
  });

  describe('永続化', () => {
    it('確定した結果は state.json に残る', () => {
      writeCup(cupDef());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'SF1', 0);

      const reloaded = loadTournament(CUP)!;
      expect(reloaded.state.matches.find(m => m.id === 'SF1')!.status).toBe('done');
    });
  });

  // ── オートプレイ ────────────────────────────────────────────────────────
  describe('オートプレイ (自動進行)', () => {
    /** 2人 = 1試合だけの大会。自動進行を最後まで通しても現実的な時間で終わる */
    const soloCup = () => cupDef({
      participants: [
        { id: 'p1', name: 'A', seed: 1, program: { builtin: 'cpu' } },
        { id: 'p2', name: 'B', seed: 2, program: { builtin: 'cpu' } },
      ],
    });

    const waitFor = async (label: string, cond: () => boolean, timeoutMs = 40_000) => {
      const until = Date.now() + timeoutMs;
      while (!cond()) {
        if (Date.now() > until) throw new Error(`タイムアウト: ${label}`);
        await new Promise(r => setTimeout(r, 20));
      }
    };

    it('既定では切れていて、enabled / loop / announce は別々に設定できる', () => {
      writeCup(soloCup());
      orch.bind(ROOM, CUP);
      expect(lastState()!.autoPlay)
        .toEqual({ enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null });

      // 切ったまま繰り返しの設定だけ入れられる (パネルのボタンが分かれているため)
      orch.setAutoPlay(ROOM, false, true);
      expect(lastState()!.autoPlay)
        .toEqual({ enabled: false, loop: true, announce: false, tieBreak: 'pause', stoppedReason: null });

      // 合間のアナウンスも他の設定を巻き戻さずに入れられる
      orch.setAutoPlay(ROOM, false, undefined, true);
      expect(lastState()!.autoPlay)
        .toEqual({ enabled: false, loop: true, announce: true, tieBreak: 'pause', stoppedReason: null });

      // 同点の扱いも他の設定を巻き戻さずに切り替えられる
      orch.setAutoPlay(ROOM, false, undefined, undefined, 'random');
      expect(lastState()!.autoPlay)
        .toEqual({ enabled: false, loop: true, announce: true, tieBreak: 'random', stoppedReason: null });

      // 省略した項目は今の設定を巻き戻さない
      orch.setAutoPlay(ROOM, false);
      expect(lastState()!.autoPlay.loop).toBe(true);
      expect(lastState()!.autoPlay.announce).toBe(true);
      expect(lastState()!.autoPlay.tieBreak).toBe('random');
    });

    it('準備・開始・確定を代行して最後まで進め、終わると自動で切れる', async () => {
      writeCup(soloCup());
      orch.bind(ROOM, CUP);
      orch.setAutoPlay(ROOM, true);

      // 完走しても同点で止まっても autoPlay は切れる。どちらだったかで期待を分ける
      await waitFor('自動進行の停止', () => !lastState()!.autoPlay.enabled);

      const reason = lastState()!.autoPlay.stoppedReason;
      if (reason?.includes('同点')) return;  // CPU 同士が同点。手動決着が要る (別テスト)

      expect(reason).toBe('全ての試合が終了しました');
      expect(matchOf('FINAL').status).toBe('done');
      expect(matchOf('FINAL').result!.roundResults).toHaveLength(1);
    }, 60_000);

    it('操作が通らなければ理由を添えて止まる', async () => {
      writeCup(cupDef({
        participants: [
          { id: 'p1', name: 'A', seed: 1, program: { builtin: 'cpu' } },
          { id: 'p2', name: 'B', seed: 2, program: null },
        ],
      }));
      orch.bind(ROOM, CUP);
      orch.setAutoPlay(ROOM, true);

      await waitFor('停止', () => lastState()!.autoPlay.stoppedReason !== null);
      expect(lastState()!.autoPlay.stoppedReason).toMatch(/B のプログラムが登録されていません/);
      expect(lastState()!.autoPlay.enabled).toBe(false);
      expect(matchOf('FINAL').status).toBe('ready');
    });

    it('切ると予約済みの操作は実行されない', async () => {
      writeCup(soloCup());
      orch.bind(ROOM, CUP);
      orch.setAutoPlay(ROOM, true);
      orch.setAutoPlay(ROOM, false);

      await new Promise(r => setTimeout(r, 500));   // arm の待機時間 (300ms) を超えて待つ
      expect(lastState()!.armedMatchId).toBeNull();
      expect(matchOf('FINAL').status).toBe('ready');
    });

    it('デモモードでは全試合が終わると進行を作り直して繰り返す', async () => {
      writeCup(soloCup());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'FINAL', 0);          // 対戦せずに全試合終了の状態を作る
      expect(matchOf('FINAL').status).toBe('done');

      orch.setAutoPlay(ROOM, true, true);
      await waitFor('やり直し', () => matchOf('FINAL').status !== 'done');
      orch.setAutoPlay(ROOM, false);               // 次の対戦が始まる前に止める

      expect(matchOf('FINAL').result).toBeUndefined();
      expect(lastState()!.autoPlay.stoppedReason).toBeNull();  // 完走ではないので止まらない
      // 作り直した進行は state.json にも残る
      expect(loadTournament(CUP)!.state.matches.every(m => m.status !== 'done')).toBe(true);
    });

    describe('デモモードの組み合わせシャッフル', () => {
      const seedsOf = () => Object.fromEntries(
        lastState()!.participants.map(p => [p.id, p.seed]));

      /** 全試合終了 → デモモードで1周やり直させる。乱数を固定して入れ替えを起こす */
      const runOneRestart = async () => {
        orch.bind(ROOM, CUP);
        orch.setWalkover(ROOM, 'FINAL', 0);
        random = () => 0;     // Fisher-Yates の j が常に 0 → 2人なら必ず入れ替わる
        orch.setAutoPlay(ROOM, true, true);
        await waitFor('やり直し', () => matchOf('FINAL').status !== 'done');
        orch.setAutoPlay(ROOM, false);
      };

      it('組み合わせが手動でなければ、繰り返すたびに選手番号を振り直す', async () => {
        writeCup(soloCup());
        await runOneRestart();

        expect(seedsOf()).toEqual({ p1: 2, p2: 1 });
        // 進行状態と一緒に state.json へ残り、再読み込みで組み合わせも進行も失われない
        const reloaded = loadTournament(CUP)!;
        expect(reloaded.def.participants.map(p => [p.id, p.seed])).toEqual([['p1', 2], ['p2', 1]]);
        expect(reloaded.state.startedAt).not.toBeNull();
        // tournament.json (配布物) は書き換えない
        const onDisk = JSON.parse(
          fs.readFileSync(path.join(tournamentRootDir(), CUP, 'tournament.json'), 'utf-8'));
        expect(onDisk.participants.map((p: { seed: number }) => p.seed)).toEqual([1, 2]);
      }, 60_000);

      it('決勝トーナメントの並びを手で決めていれば、そのまま繰り返す', async () => {
        writeCup(cupDef({
          participants: soloCup().participants,
          bracket: { size: 2, slots: ['p1', 'p2'] },
        }));
        await runOneRestart();

        expect(seedsOf()).toEqual({ p1: 1, p2: 2 });
      }, 60_000);
    });

    it('デモモードでも回戦ごとのマップの差し替えは残る (進行だけ作り直す)', async () => {
      writeCup(soloCup());
      orch.bind(ROOM, CUP);
      orch.setStageMap(ROOM, 0, 'final-map');
      orch.setWalkover(ROOM, 'FINAL', 0);

      orch.setAutoPlay(ROOM, true, true);
      await waitFor('やり直し', () => matchOf('FINAL').status !== 'done');
      orch.setAutoPlay(ROOM, false);

      expect(lastState()!.stageMaps).toEqual(['final-map']);
    });

    it('繰り返さないなら全試合終了で止まる', async () => {
      writeCup(soloCup());
      orch.bind(ROOM, CUP);
      orch.setWalkover(ROOM, 'FINAL', 0);

      orch.setAutoPlay(ROOM, true);
      await waitFor('停止', () => !lastState()!.autoPlay.enabled);
      expect(lastState()!.autoPlay.stoppedReason).toBe('全ての試合が終了しました');
      expect(matchOf('FINAL').status).toBe('done');
    });
  });

  // ── 予選リーグ + 決勝トーナメント ────────────────────────────────────────
  describe('予選リーグ + 決勝トーナメント', () => {
    /**
     * 6人2リーグ×上位2。蛇行配分で A=[p1,p4,p5] / B=[p2,p3,p6]、各リーグ3試合。
     * 3人リーグにするのは、上位2枠の「外」に控えを1人置いて差し替えを試せるようにするため。
     */
    const groupCup = (overrides: Record<string, unknown> = {}) => cupDef({
      format: 'group-then-bracket',
      stage: { groupCount: 2, advancePerGroup: 2 },
      participants: Array.from({ length: 6 }, (_, i) => ({
        id: `p${i + 1}`, name: `T${i + 1}`, seed: i + 1, program: { builtin: 'cpu' },
      })),
      ...overrides,
    });

    /** 予選を全部 slotA の勝ちで終わらせる → 順位は選手番号順に決まる */
    const finishGroups = () => {
      for (const m of lastState()!.matches.filter(x => x.group !== undefined)) {
        orch.setWalkover(ROOM, m.id, 0);
      }
    };

    it('予選が終わると決勝進出者が自動で埋まり、1回戦がクロス配置になる', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      expect(lastState()!.qualifiers!.every(q => q.pending)).toBe(true);
      expect(matchOf('SF1').status).toBe('pending');

      finishGroups();

      const qs = lastState()!.qualifiers!;
      expect(qs.every(q => !q.pending)).toBe(true);
      expect(qs.map(q => q.participantId)).toEqual(['p1', 'p4', 'p2', 'p3']);
      // A1 vs B2 / B1 vs A2 (先攻/後攻は1ゲーム制ではランダムなのでどちらの枠かは問わない)
      expect([matchOf('SF1').resolvedA, matchOf('SF1').resolvedB].sort()).toEqual(['p1', 'p3']);
      expect([matchOf('SF2').resolvedA, matchOf('SF2').resolvedB].sort()).toEqual(['p2', 'p4']);
      expect(matchOf('SF1').status).toBe('ready');
    });

    it('予選の引き分けはそのまま確定できる (決勝の引き分けは拒否する)', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);

      orch.setWalkover(ROOM, 'G1-D1M1', null);
      expect(() => orch.confirmResult(ROOM, 'G1-D1M1')).not.toThrow();

      finishGroups();
      orch.setWalkover(ROOM, 'SF1', null);
      expect(() => orch.confirmResult(ROOM, 'SF1')).toThrow(TournamentError);
    });

    it('決勝進出者を差し替えるとトーナメント表に反映され、null で自動に戻る', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      const slotOf1 = (): [string | null, string | null] =>
        [matchOf('SF1').resolvedA, matchOf('SF1').resolvedB];
      expect(slotOf1()).toContain('p1');

      orch.setQualifier(ROOM, 0, 1, 'p5');
      expect(slotOf1()).toContain('p5');
      expect(slotOf1()).not.toContain('p1');
      expect(lastState()!.qualifiers![0]!.manualParticipantId).toBe('p5');
      expect(lastState()!.qualifiers![0]!.autoParticipantId).toBe('p1');

      orch.setQualifier(ROOM, 0, 1, null);
      expect(slotOf1()).toContain('p1');
    });

    it('そのリーグの所属でない人は指定できない', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      expect(() => orch.setQualifier(ROOM, 0, 1, 'p2')).toThrow(TournamentError);
    });

    it('同じ人を2つの枠に入れられない', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      // 2位の枠には自動で p4 が入っている
      expect(() => orch.setQualifier(ROOM, 0, 1, 'p4')).toThrow(TournamentError);
    });

    it('準備中の試合が使う枠は差し替えられない', async () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      orch.confirmQualifiers(ROOM, true);
      await orch.armMatch(ROOM, 'SF1');

      expect(() => orch.setQualifier(ROOM, 0, 1, 'p5')).toThrow(TournamentError);
    });

    it('実施済みの試合が使う枠は cascade なしでは差し替えられない', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      orch.setWalkover(ROOM, 'SF1', 0);

      expect(() => orch.setQualifier(ROOM, 0, 1, 'p5')).toThrow(TournamentError);

      // cascade を付ければ結果ごと巻き戻して差し替わる
      orch.setQualifier(ROOM, 0, 1, 'p5', true);
      expect(matchOf('SF1').result).toBeUndefined();
      expect([matchOf('SF1').resolvedA, matchOf('SF1').resolvedB]).toContain('p5');
    });

    it('予選をやり直すと決勝トーナメントも巻き戻る', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      orch.setWalkover(ROOM, 'SF1', 0);

      expect(() => orch.reopenMatch(ROOM, 'G1-D1M1')).toThrow(TournamentError);
      orch.reopenMatch(ROOM, 'G1-D1M1', true);

      expect(matchOf('SF1').status).toBe('pending');
      expect(lastState()!.qualifiers!.slice(0, 2).every(q => q.pending)).toBe(true);
    });

    it('予選が終わるまで決勝進出者は確定できない', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      expect(lastState()!.qualifiersConfirmed).toBe(false);
      expect(() => orch.confirmQualifiers(ROOM, true)).toThrow(TournamentError);
    });

    it('確定するまで決勝トーナメントの試合は準備できない', async () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      expect(matchOf('SF1').status).toBe('ready');

      await expect(orch.armMatch(ROOM, 'SF1')).rejects.toThrow(TournamentError);

      orch.confirmQualifiers(ROOM, true);
      expect(lastState()!.qualifiersConfirmed).toBe(true);
      await expect(orch.armMatch(ROOM, 'SF1')).resolves.toBeUndefined();
    });

    it('オートプレイは予選が終わると決勝進出者を確定して決勝へ進む', async () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      expect(lastState()!.qualifiersConfirmed).toBe(false);

      orch.setAutoPlay(ROOM, true);
      const until = Date.now() + 5_000;
      while (!lastState()!.qualifiersConfirmed) {
        if (Date.now() > until) throw new Error('タイムアウト: 決勝進出者の確定');
        await new Promise(r => setTimeout(r, 20));
      }
      orch.setAutoPlay(ROOM, false);   // 決勝の対戦が始まる前に止める

      expect(lastState()!.qualifiersConfirmed).toBe(true);
      expect(lastState()!.autoPlay.stoppedReason).toBeNull();
    });

    it('予選の試合は確定前でも準備できる (確定は決勝の手前の関門)', async () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      await expect(orch.armMatch(ROOM, 'G1-D1M1')).resolves.toBeUndefined();
    });

    it('予選をやり直すと確定も外れる', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      orch.confirmQualifiers(ROOM, true);

      orch.reopenMatch(ROOM, 'G1-D1M1', true);
      // 予選が終わっていない状態では確定は意味を持たない (payload で false に倒す)
      expect(lastState()!.qualifiersConfirmed).toBe(false);

      // やり直した試合を入れ直せば、また確定できる
      orch.setWalkover(ROOM, 'G1-D1M1', 0);
      expect(lastState()!.qualifiersConfirmed).toBe(false);
      orch.confirmQualifiers(ROOM, true);
      expect(lastState()!.qualifiersConfirmed).toBe(true);
    });

    it('確定は取り消せる', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      finishGroups();
      orch.confirmQualifiers(ROOM, true);
      orch.confirmQualifiers(ROOM, false);
      expect(lastState()!.qualifiersConfirmed).toBe(false);
    });

    it('観戦画面の表示を切り替えられる (既定は進行に追従)', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      // まだ1試合もしていないのでオープニングから
      expect(lastState()!.displayView).toBe('opening');

      orch.setDisplayView(ROOM, 'bracket');
      expect(lastState()!.displayView).toBe('bracket');

      // 予選の試合を進めても運営の指定は残る (勝手に戻らない)
      orch.setWalkover(ROOM, 'G1-D1M1', 0);
      expect(lastState()!.displayView).toBe('bracket');

      orch.setDisplayView(ROOM, 'auto');
      expect(lastState()!.displayView).toBe('auto');

      // 予選リーグ表で出すリーグ。実在するリーグだけ指定できる (既定は進行に追従)
      expect(lastState()!.groupView).toBe('auto');
      orch.setGroupView(ROOM, 1);
      expect(lastState()!.groupView).toBe(1);
      expect(() => orch.setGroupView(ROOM, 99)).toThrow(TournamentError);
      orch.setGroupView(ROOM, 'all');
      expect(lastState()!.groupView).toBe('all');
      // displayView とは別軸
      expect(lastState()!.displayView).toBe('auto');

      // 予選のある形式は、決勝進出者の一覧も出せる
      orch.setDisplayView(ROOM, 'qualifiers');
      expect(lastState()!.displayView).toBe('qualifiers');
    });

    it('予選の節にはマップを個別指定できない', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);

      expect(() => orch.setStageMap(ROOM, 0, 'some-map')).toThrow(TournamentError);
      // 決勝トーナメントの回戦は指定できる (index は予選ぶんを含めた通し番号)
      const bracketStage = lastState()!.stageLabels.findIndex(l => l === '準決勝');
      expect(() => orch.setStageMap(ROOM, bracketStage, null)).not.toThrow();
    });

    it('予選と決勝で別々の doubleMode を選べる', async () => {
      writeCup(groupCup({
        match: { doubleMode: true },
        stage: { groupCount: 2, advancePerGroup: 2, qualifyingDoubleMode: false },
      }));
      orch.bind(ROOM, CUP);

      await orch.armMatch(ROOM, 'G1-D1M1');
      expect(rm.getRoom(ROOM)!.manager.getStatus().doubleMode).toBe(false);

      finishGroups();
      orch.confirmQualifiers(ROOM, true);
      await orch.armMatch(ROOM, 'SF1');
      expect(rm.getRoom(ROOM)!.manager.getStatus().doubleMode).toBe(true);
    });

    it('同じリーグの異なる対戦カードを連続 arm すると、初回だけランダム生成し以後は同じマップを使い回す', async () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;
      const [m1, m2] = lastState()!.matches.filter(m => m.group === 0);
      expect(m1).toBeDefined();
      expect(m2).toBeDefined();

      const genSpy = vi.spyOn(manager, 'generateRandomMap');
      await orch.armMatch(ROOM, m1!.id);
      expect(genSpy).toHaveBeenCalledTimes(1);
      const decidedMapId = manager.getStatus().mapSource.catalogId;
      orch.setWalkover(ROOM, m1!.id, 0);

      const loadSpy = vi.spyOn(manager, 'loadMap');
      await orch.armMatch(ROOM, m2!.id);
      expect(genSpy).toHaveBeenCalledTimes(1); // 2回目は生成し直さない
      expect(loadSpy).toHaveBeenLastCalledWith(decidedMapId);
      vi.restoreAllMocks();
    });

    it('既定 (リーグごとの指定なし) では別リーグの試合でも同じ自動生成マップを使う', async () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;
      const g0 = lastState()!.matches.find(m => m.group === 0)!;
      const g1 = lastState()!.matches.find(m => m.group === 1)!;

      await orch.armMatch(ROOM, g0.id);
      const decidedMapId = manager.getStatus().mapSource.catalogId;
      orch.setWalkover(ROOM, g0.id, 0);

      const genSpy = vi.spyOn(manager, 'generateRandomMap');
      await orch.armMatch(ROOM, g1.id);
      expect(genSpy).not.toHaveBeenCalled(); // 別リーグでも生成し直さず、共通のマップを使う
      expect(manager.getStatus().mapSource.catalogId).toBe(decidedMapId);
      vi.restoreAllMocks();
    });

    it('リーグごとに groupMaps で "random" を指定すると、そのリーグだけ別のマップになる', async () => {
      writeCup(groupCup({ stage: { groupCount: 2, advancePerGroup: 2, groupMaps: ['random'] } }));
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;
      const g0 = lastState()!.matches.find(m => m.group === 0)!;
      const g1 = lastState()!.matches.find(m => m.group === 1)!;

      await orch.armMatch(ROOM, g0.id);
      const g0MapId = manager.getStatus().mapSource.catalogId;
      orch.setWalkover(ROOM, g0.id, 0);

      await orch.armMatch(ROOM, g1.id);
      const g1MapId = manager.getStatus().mapSource.catalogId;

      expect(g0MapId).not.toBe(g1MapId);
    });

    it('予選リーグの試合はやり直すときにマップを個別指定できない', () => {
      writeCup(groupCup());
      orch.bind(ROOM, CUP);
      const g0 = lastState()!.matches.find(m => m.group === 0)!;
      orch.setWalkover(ROOM, g0.id, 0);

      expect(() => orch.discardResult(ROOM, g0.id, 'some-other-map')).toThrow(TournamentError);
      expect(() => orch.discardResult(ROOM, g0.id)).not.toThrow();
    });
  });

  // ── リーグ (総当たり) ────────────────────────────────────────────────────
  describe('リーグ (総当たり)', () => {
    const leagueCup = (overrides: Record<string, unknown> = {}) => cupDef({
      format: 'league',
      participants: Array.from({ length: 4 }, (_, i) => ({
        id: `p${i + 1}`, name: `T${i + 1}`, seed: i + 1, program: { builtin: 'cpu' },
      })),
      ...overrides,
    });

    it('総当たりの試合を連続 arm すると、初回だけランダム生成し以後は同じマップを使い回す', async () => {
      writeCup(leagueCup());
      orch.bind(ROOM, CUP);
      const manager = rm.getRoom(ROOM)!.manager;
      const [m1, m2] = lastState()!.matches;

      const genSpy = vi.spyOn(manager, 'generateRandomMap');
      await orch.armMatch(ROOM, m1!.id);
      expect(genSpy).toHaveBeenCalledTimes(1);
      const decidedMapId = manager.getStatus().mapSource.catalogId;
      orch.setWalkover(ROOM, m1!.id, 0);

      await orch.armMatch(ROOM, m2!.id);
      expect(genSpy).toHaveBeenCalledTimes(1);
      expect(manager.getStatus().mapSource.catalogId).toBe(decidedMapId);
      vi.restoreAllMocks();
    });

    it('リーグの試合はやり直すときにマップを個別指定できない', () => {
      writeCup(leagueCup());
      orch.bind(ROOM, CUP);
      const m1 = lastState()!.matches[0]!;
      orch.setWalkover(ROOM, m1.id, 0);

      expect(() => orch.discardResult(ROOM, m1.id, 'some-other-map')).toThrow(TournamentError);
      expect(() => orch.discardResult(ROOM, m1.id)).not.toThrow();
    });
  });

  // ── BOT対戦予選 + 決勝トーナメント ──────────────────────────────────────
  describe('BOT対戦予選 + 決勝トーナメント', () => {
    /** 6人が同じ BOT と1試合ずつ。上位4名が決勝トーナメントへ */
    const botCup = (
      { bot, qualifyingDoubleMode, ...overrides }: Record<string, unknown> = {},
    ) => cupDef({
      format: 'bot-then-bracket',
      participants: Array.from({ length: 6 }, (_, i) => ({
        id: `p${i + 1}`, name: `T${i + 1}`, seed: i + 1, program: { builtin: 'cpu' },
      })),
      ...overrides,
      stage: {
        advanceCount: 4,
        ...(qualifyingDoubleMode !== undefined ? { qualifyingDoubleMode } : {}),
        bot: {
          program: { builtin: 'cpu' }, name: '運営BOT', map: 'fixed-map',
          ...(bot as object ?? {}),
        },
      },
    });

    /** 予選を「選手番号が小さいほど高得点」で終わらせる → 順位は p1..p6 の順になる */
    const finishQualifying = (points: Record<string, number> = {}) => {
      for (const m of lastState()!.matches.filter(x => x.group !== undefined)) {
        const pid = [m.resolvedA, m.resolvedB].find(id => id !== '__bot__')!;
        const no  = Number(pid.slice(1));
        const total = points[pid] ?? (100 - no * 10);
        // 参加者は slotA (既定は先攻)。合計ポイントだけ与えて確定させる
        orch.setWalkover(ROOM, m.id, 0);
        const match = lastState()!.matches.find(x => x.id === m.id)!;
        match.result!.set = {
          totals: [total, 0], wins: [1, 0], draws: 0, winnerSide: 0, decidedBy: 'points',
        };
        match.result!.roundResults = [];
      }
      // set を直接書き換えたので、順位表を計算し直させる
      orch.rescan(ROOM);
    };

    it('予選は参加者ごとに BOT との1試合になり、BOT は参加者一覧にだけ現れる', () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      const st = lastState()!;

      const qualifying = st.matches.filter(m => m.group !== undefined);
      expect(qualifying).toHaveLength(6);
      expect(qualifying.every(m => m.resolvedB === '__bot__')).toBe(true);
      expect(qualifying.every(m => m.status === 'ready')).toBe(true);

      // BOT はエントリーではない — 順位表にも、決勝トーナメントにも入らない
      expect(st.participants.find(p => p.isBot)?.name).toBe('運営BOT');
      expect(st.groups![0]!.participantIds).not.toContain('__bot__');
      expect(st.groups![0]!.participantIds).toHaveLength(6);
    });

    // ── 同時実行 (レーン) ────────────────────────────────────────────────
    //
    // BOT対戦予選は全員が同一BOT・同一マップと1試合ずつ戦うので試合の間に依存が無く、
    // 実施順にも意味が無い。並列にしても測っている条件が変わらない、というのが根拠。
    describe('同時実行 (レーン)', () => {
      const laneRooms = () => lastState()!.lanes.map(l => l.roomId);

      it('既定はレーン1本 (= bind した部屋そのもの)', () => {
        writeCup(botCup());
        orch.bind(ROOM, CUP);
        expect(lastState()!.lanes).toEqual([
          { roomId: ROOM, primary: true, armedMatchId: null },
        ]);
      });

      it('増やすと副レーンの部屋が作られ、減らすと消える', () => {
        writeCup(botCup());
        orch.bind(ROOM, CUP);

        orch.setLaneCount(ROOM, 3);
        expect(laneRooms()).toEqual([ROOM, `${ROOM}-lane1`, `${ROOM}-lane2`]);
        expect(rm.getRoom(`${ROOM}-lane1`)).toBeDefined();
        // 副レーンは主レーンとは別の待ち受けポートを持つ (同じだと二重 listen で潰れる)
        const ports = laneRooms().flatMap(id => rm.getRoom(id)!.ports);
        expect(new Set(ports).size).toBe(ports.length);

        orch.setLaneCount(ROOM, 1);
        expect(laneRooms()).toEqual([ROOM]);
        expect(rm.getRoom(`${ROOM}-lane1`)).toBeUndefined();
      });

      it('大会の状態は副レーンの部屋にも配信される (分割画面が表を出せるように)', () => {
        writeCup(botCup());
        orch.bind(ROOM, CUP);
        orch.setLaneCount(ROOM, 2);

        const rooms = sent
          .filter(s => s.msg.type === 'tournament_state')
          .map(s => s.roomId);
        expect(rooms).toContain(`${ROOM}-lane1`);
      });

      it('予選が BOT対戦でない大会では増やせない', () => {
        writeCup(cupDef());   // single-elimination
        orch.bind(ROOM, CUP);
        expect(() => orch.setLaneCount(ROOM, 2)).toThrow(TournamentError);
      });

      it('準備中の試合があるとレーン数を変えられない (走っている足元で部屋を消さない)', async () => {
        writeCup(botCup());
        orch.bind(ROOM, CUP);
        const first = lastState()!.matches.find(m => m.group !== undefined)!;
        await orch.armMatch(ROOM, first.id);

        expect(() => orch.setLaneCount(ROOM, 2)).toThrow(TournamentError);
      });

      it('armNext は空いているレーンへ予選試合をまとめて配る', async () => {
        writeCup(botCup());
        orch.bind(ROOM, CUP);
        orch.setLaneCount(ROOM, 3);

        await orch.armNext(ROOM);

        const armed = lastState()!.lanes.map(l => l.armedMatchId);
        expect(armed.every(id => id !== null)).toBe(true);
        // 3レーンに別々の試合が入る
        expect(new Set(armed).size).toBe(3);
        // 配られるのは予選だけ
        const qualifying = new Set(
          lastState()!.matches.filter(m => m.group !== undefined).map(m => m.id));
        expect(armed.every(id => qualifying.has(id!))).toBe(true);
      });

      it('空きレーンが無ければ次の試合は断られる', async () => {
        writeCup(botCup());
        orch.bind(ROOM, CUP);
        orch.setLaneCount(ROOM, 2);
        await orch.armNext(ROOM);

        const free = lastState()!.matches
          .find(m => m.group !== undefined && m.status === 'ready')!;
        await expect(orch.armMatch(ROOM, free.id)).rejects.toThrow(TournamentError);
      });

      it('決勝トーナメントの試合は副レーンへ流さず、主レーンで1試合ずつ行う', async () => {
        writeCup(botCup());
        orch.bind(ROOM, CUP);
        orch.setLaneCount(ROOM, 3);
        finishQualifying();
        orch.confirmQualifiers(ROOM, true);

        await orch.armNext(ROOM);

        const lanes = lastState()!.lanes;
        expect(lanes[0]!.armedMatchId).not.toBeNull();
        // 主戦場は単独。副レーンは空のまま
        expect(lanes.slice(1).every(l => l.armedMatchId === null)).toBe(true);
        expect(matchOf(lanes[0]!.armedMatchId!).group).toBeUndefined();
      });
    });

    it('BOT対戦予選の予選試合は先攻・後攻を入れ替えられない (全員同一条件が根拠)', () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      const qualifying = lastState()!.matches.find(m => m.group !== undefined)!;
      expect(() => orch.swapSides(ROOM, qualifying.id)).toThrow(TournamentError);
    });

    it('参加者後攻の設定なら BOT が slotA になる', () => {
      writeCup(botCup({ bot: { participantSide: 1 } }));
      orch.bind(ROOM, CUP);
      const qualifying = lastState()!.matches.filter(m => m.group !== undefined);
      expect(qualifying.every(m => m.resolvedA === '__bot__')).toBe(true);
    });

    it('予選が終わると上位が決勝トーナメントへ入り、確定するまで準備できない', async () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      finishQualifying();

      const st = lastState()!;
      expect(st.groups![0]!.standings.map(s => s.participantId))
        .toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
      expect(st.qualifiers!.map(q => q.participantId)).toEqual(['p1', 'p2', 'p3', 'p4']);
      // 4人進出 → seedOrder(4) = [1,4,2,3] なので 1位-4位 / 2位-3位
      // (先攻/後攻は1ゲーム制ではランダムなのでどちらの枠かは問わない)
      expect([matchOf('SF1').resolvedA, matchOf('SF1').resolvedB].sort()).toEqual(['p1', 'p4']);
      expect([matchOf('SF2').resolvedA, matchOf('SF2').resolvedB].sort()).toEqual(['p2', 'p3']);

      await expect(orch.armMatch(ROOM, 'SF1')).rejects.toThrow(TournamentError);
      orch.confirmQualifiers(ROOM, true);
      await expect(orch.armMatch(ROOM, 'SF1')).resolves.toBeUndefined();
    });

    it('予選 (BOT対戦) と決勝で別々の doubleMode を選べる', async () => {
      writeCup(botCup({ match: { doubleMode: true }, qualifyingDoubleMode: false }));
      orch.bind(ROOM, CUP);

      const qualifying = lastState()!.matches.find(m => m.group !== undefined)!;
      await orch.armMatch(ROOM, qualifying.id);
      expect(rm.getRoom(ROOM)!.manager.getStatus().doubleMode).toBe(false);

      finishQualifying();
      orch.confirmQualifiers(ROOM, true);
      await orch.armMatch(ROOM, 'SF1');
      expect(rm.getRoom(ROOM)!.manager.getStatus().doubleMode).toBe(true);
    });

    it('ボーダーが同点なら確認リストが定員より多く並ぶ', () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      // 4位と5位を並ばせる
      finishQualifying({ p4: 50, p5: 50 });

      const list = lastState()!.qualifierCandidates!;
      expect(list).toHaveLength(5);
      expect(list.filter(c => c.onBorder).map(c => c.participantId).sort())
        .toEqual(['p4', 'p5']);
    });

    it('確認リストから削除すると下の順位が繰り上がる', () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      finishQualifying();
      expect(lastState()!.qualifiers!.map(q => q.participantId))
        .toEqual(['p1', 'p2', 'p3', 'p4']);

      orch.setQualifierExclusion(ROOM, 'p2', true);
      expect(lastState()!.qualifiers!.map(q => q.participantId))
        .toEqual(['p1', 'p3', 'p4', 'p5']);
      // 削除した人は行として残る (取り消せるように)
      expect(lastState()!.qualifierCandidates!.find(c => c.participantId === 'p2')?.excluded)
        .toBe(true);

      orch.setQualifierExclusion(ROOM, 'p2', false);
      expect(lastState()!.qualifiers!.map(q => q.participantId))
        .toEqual(['p1', 'p2', 'p3', 'p4']);
    });

    it('実施済みの決勝トーナメントがあれば cascade なしで削除できない', () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      finishQualifying();
      orch.confirmQualifiers(ROOM, true);
      orch.setWalkover(ROOM, 'SF1', 0);

      expect(() => orch.setQualifierExclusion(ROOM, 'p2', true)).toThrow(TournamentError);

      orch.setQualifierExclusion(ROOM, 'p2', true, true);
      expect(matchOf('SF1').result).toBeUndefined();
      expect([matchOf('SF2').resolvedA, matchOf('SF2').resolvedB]).toContain('p3');
    });

    it('予選のマップは差し替えられるが、実施済みがあれば拒否する', () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);

      // 全参加者が同じマップで戦うのが形式の根拠なので、予選も差し替えられる
      expect(() => orch.setStageMap(ROOM, 0, 'other-map')).not.toThrow();
      expect(lastState()!.stageMaps[0]).toBe('other-map');

      orch.setWalkover(ROOM, 'B-M1', 0);
      expect(() => orch.setStageMap(ROOM, 0, 'third-map')).toThrow(TournamentError);
    });

    it('予選の stage 名は「BOT対戦予選」になる (節と数えない)', () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      expect(lastState()!.stageLabels[0]).toBe('BOT対戦予選');
    });

    it('オートプレイは同点のボーダーでも止まらず自動で確定する', async () => {
      writeCup(botCup());
      orch.bind(ROOM, CUP);
      finishQualifying({ p4: 50, p5: 50 });
      expect(lastState()!.qualifierCandidates!.some(c => c.onBorder)).toBe(true);

      orch.setAutoPlay(ROOM, true);
      const until = Date.now() + 5_000;
      while (!lastState()!.qualifiersConfirmed) {
        if (Date.now() > until) throw new Error('タイムアウト: 決勝進出者の確定');
        await new Promise(r => setTimeout(r, 20));
      }
      orch.setAutoPlay(ROOM, false);

      expect(lastState()!.qualifiersConfirmed).toBe(true);
      expect(lastState()!.autoPlay.stoppedReason).toBeNull();
    });
  });
});
