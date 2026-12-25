import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SlotManager } from './SlotManager.js';
import type { ClientType, ProcessConfig } from '@u15/ws-types';

interface SlotInfoLike {
  type: ClientType;
  processConfig?: ProcessConfig;
}

/** private な slots フィールドへの読み書き。ネットワークI/O (listen) を経由せず直接状態を組み立てるためのテスト用アクセサ。 */
function slotsOf(sm: SlotManager): [SlotInfoLike, SlotInfoLike] {
  return (sm as unknown as { slots: [SlotInfoLike, SlotInfoLike] }).slots;
}

function makeConfig(label: string): ProcessConfig {
  return { programType: 'python', programPath: label, runtimeCommand: 'python' };
}

describe('SlotManager.swapSlotConfigs', () => {
  let sm: SlotManager | undefined;
  let nextPort = 39500;

  afterEach(() => {
    sm?.shutdown();
    sm = undefined;
  });

  const types: ClientType[] = ['tcp', 'cpu', 'process', 'manual'];

  for (const type0 of types) {
    for (const type1 of types) {
      it(`type0=${type0}, type1=${type1} → 両スロットの type と processConfig が入れ替わる`, () => {
        const port = nextPort;
        nextPort += 2;
        sm = new SlotManager([port, port + 1]);

        const cfg0 = makeConfig('slot0-program');
        const cfg1 = makeConfig('slot1-program');
        const slots = slotsOf(sm);
        slots[0] = { ...slots[0], type: type0, processConfig: cfg0 };
        slots[1] = { ...slots[1], type: type1, processConfig: cfg1 };

        sm.swapSlotConfigs();

        expect(slots[0].type).toBe(type1);
        expect(slots[1].type).toBe(type0);
        expect(slots[0].processConfig).toBe(cfg1);
        expect(slots[1].processConfig).toBe(cfg0);
      });
    }
  }
});

// スロットの状態遷移。以前は「tcp を閉じて state/name/ip/error を消す」処理が
// setClientType / deleteProgram / resetAllToDefault / resetForNextRound に散っており、
// cpu・manual を即 ready にする分岐も setClientType と startListening の2箇所にあった。
// まとめ直したときに挙動が変わっていないことを、ここで直接押さえる。
describe('SlotManager のスロット状態', () => {
  let sm: SlotManager | undefined;
  let nextPort = 39600;

  afterEach(() => {
    sm?.shutdown();
    sm = undefined;
  });

  function makeSlotManager(): SlotManager {
    const port = nextPort;
    nextPort += 2;
    return new SlotManager([port, port + 1]);
  }

  it('cpu にすると即 ready になり、名前と接続元が CPU / ローカルになる', async () => {
    sm = makeSlotManager();
    await sm.setClientType(0, 'cpu');

    const [s0] = sm.getStatuses();
    expect(s0.type).toBe('cpu');
    expect(s0.state).toBe('ready');
    expect(s0.name).toBe('CPU');
    expect(s0.ip).toBe('ローカル');
    expect(slotsOf(sm)[0].processConfig).toBeUndefined();
  });

  it('デモCPU は即 ready になる。観戦画面に性格を出さないよう、選手名はどちらも「デモ」', async () => {
    sm = makeSlotManager();
    await sm.setClientType(0, 'demo-careful');
    await sm.setClientType(1, 'demo-bold');

    const [s0, s1] = sm.getStatuses();
    expect([s0.state, s1.state]).toEqual(['ready', 'ready']);
    expect([s0.type, s1.type]).toEqual(['demo-careful', 'demo-bold']);
    expect([s0.name, s1.name]).toEqual(['デモ', 'デモ']);
    expect(s0.ip).toBe('ローカル');
    const clients = sm.buildClients();
    expect(clients.map(c => c.name)).toEqual(['デモ', 'デモ']);
  });

  it('manual にすると即 ready になり、名前と接続元が 手動操作 / ローカルになる', async () => {
    sm = makeSlotManager();
    await sm.setClientType(1, 'manual');

    const [, s1] = sm.getStatuses();
    expect(s1.type).toBe('manual');
    expect(s1.state).toBe('ready');
    expect(s1.name).toBe('手動操作');
    expect(s1.ip).toBe('ローカル');
  });

  it('process にすると接続待ちに戻り、processConfig は保持される', async () => {
    sm = makeSlotManager();
    const cfg = makeConfig('p.py');
    await sm.setClientType(0, 'process', cfg);

    const [s0] = sm.getStatuses();
    expect(s0.state).toBe('waiting');
    expect(s0.name).toBe('');
    expect(s0.ip).toBe('');
    expect(slotsOf(sm)[0].processConfig).toBe(cfg);
  });

  it('tcp にすると processConfig は捨てられる (プログラム起動の対象ではなくなるため)', async () => {
    sm = makeSlotManager();
    await sm.setClientType(0, 'process', makeConfig('p.py'));
    await sm.setClientType(0, 'tcp');

    expect(slotsOf(sm)[0].processConfig).toBeUndefined();
    expect(sm.getStatuses()[0].state).toBe('waiting');
  });

  it('deleteProgram は processConfig ごと接続待ちへ戻す', async () => {
    sm = makeSlotManager();
    await sm.setClientType(0, 'process', makeConfig('p.py'));
    sm.deleteProgram(0);

    const [s0] = sm.getStatuses();
    expect(s0.state).toBe('waiting');
    expect(s0.name).toBe('');
    expect(s0.ip).toBe('');
    expect(s0.error).toBeUndefined();
    expect(slotsOf(sm)[0].processConfig).toBeUndefined();
  });

  it('resetAllToDefault は type も既定 (process) に戻す', async () => {
    sm = makeSlotManager();
    await sm.setClientType(0, 'cpu');
    await sm.setClientType(1, 'manual');

    sm.resetAllToDefault();

    const statuses = sm.getStatuses();
    for (const s of statuses) {
      expect(s.type).toBe('process');
      expect(s.state).toBe('waiting');
      expect(s.name).toBe('');
      expect(s.ip).toBe('');
    }
  });

  it('resetForNextRound は type を維持したまま接続状態だけ戻す', async () => {
    sm = makeSlotManager();
    await sm.setClientType(0, 'cpu');
    await sm.setClientType(1, 'manual');

    sm.resetForNextRound();

    const statuses = sm.getStatuses();
    expect(statuses[0].type).toBe('cpu');
    expect(statuses[1].type).toBe('manual');
    expect(statuses[0].state).toBe('waiting');
    expect(statuses[1].state).toBe('waiting');
    expect(statuses[0].name).toBe('');
    expect(statuses[1].name).toBe('');
  });

  it('resetForNextRound のあと listening を張り直すと cpu / manual は即 ready へ戻る', async () => {
    sm = makeSlotManager();
    await sm.setClientType(0, 'cpu');
    await sm.setClientType(1, 'manual');
    sm.resetForNextRound();

    await sm.startListeningBoth();

    const statuses = sm.getStatuses();
    expect(statuses[0].state).toBe('ready');
    expect(statuses[0].name).toBe('CPU');
    expect(statuses[1].state).toBe('ready');
    expect(statuses[1].name).toBe('手動操作');
  });

  it('allReady は両スロットが ready のときだけ true', async () => {
    sm = makeSlotManager();
    expect(sm.allReady()).toBe(false);
    await sm.setClientType(0, 'cpu');
    expect(sm.allReady()).toBe(false);
    await sm.setClientType(1, 'cpu');
    expect(sm.allReady()).toBe(true);
  });
});

describe('SlotManager.setPorts', () => {
  let sm: SlotManager | undefined;
  let nextPort = 39700;

  afterEach(() => {
    sm?.shutdown();
    sm = undefined;
  });

  function makeSlotManager(): [SlotManager, number] {
    const port = nextPort;
    nextPort += 4; // setPorts で新しいポートへ動かす分の余裕を持たせる
    return [new SlotManager([port, port + 1]), port];
  }

  it('変わったスロットだけポートが更新され、変わらないスロットの型・状態はそのまま', async () => {
    const [instance, port] = makeSlotManager();
    sm = instance;
    await sm.setClientType(1, 'cpu'); // slot1 は接続不要な型にしておき、再listenで壊れていないか確認しやすくする

    await sm.setPorts([port + 2, port + 1]); // slot0 だけ変える (slot1 は元のまま)

    const statuses = sm.getStatuses();
    expect(statuses[0].port).toBe(port + 2);
    expect(statuses[1].port).toBe(port + 1);
    // 変わらなかった slot1 は再listenを経ずそのまま ready を保つ
    expect(statuses[1].type).toBe('cpu');
    expect(statuses[1].state).toBe('ready');
  });

  it('両方変えると両方のポートが更新される', async () => {
    const [instance, port] = makeSlotManager();
    sm = instance;

    await sm.setPorts([port + 2, port + 3]);

    const statuses = sm.getStatuses();
    expect(statuses[0].port).toBe(port + 2);
    expect(statuses[1].port).toBe(port + 3);
  });

  it('同じポートを渡しても何も起きない (待受のやり直しをしない)', async () => {
    const [instance, port] = makeSlotManager();
    sm = instance;
    await sm.setClientType(0, 'cpu');
    await sm.setClientType(1, 'cpu');

    await sm.setPorts([port, port + 1]); // 現在と同じ

    const statuses = sm.getStatuses();
    expect(statuses[0].port).toBe(port);
    expect(statuses[1].port).toBe(port + 1);
    // 再listenが走っていれば cpu の ready 状態が崩れていないことで間接的に確認できる
    expect(statuses[0].state).toBe('ready');
    expect(statuses[1].state).toBe('ready');
  });
});

describe('開始前に相手が切れたとき', () => {
  let sm: SlotManager | undefined;
  let nextPort = 39800;
  const files: string[] = [];

  afterEach(() => {
    sm?.shutdown();
    sm = undefined;
    for (const f of files.splice(0)) fs.rmSync(f, { force: true });
  });

  async function makeTcpSlot(): Promise<[SlotManager, number]> {
    const port = nextPort;
    nextPort += 2;
    const m = new SlotManager([port, port + 1]);
    await m.setClientType(0, 'tcp');
    await m.setClientType(1, 'cpu');
    return [m, port];
  }

  function connect(port: number, name?: string): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1', () => {
        if (name) s.write(`${name}\r\n`);
        resolve(s);
      });
      s.on('error', reject);
    });
  }

  const stateOf = (m: SlotManager) => m.getStatuses()[0].state;

  it('tcp: 準備完了のあとに切れると接続待ちに戻り、つなぎ直せる', async () => {
    const [m, port] = await makeTcpSlot();
    sm = m;
    const first = await connect(port, 'Taro');
    await vi.waitFor(() => expect(m.allReady()).toBe(true));

    first.destroy();
    await vi.waitFor(() => expect(stateOf(m)).toBe('waiting'));
    expect(m.getStatuses()[0].name).toBe('');

    await vi.waitFor(() => connect(port, 'Jiro'));
    await vi.waitFor(() => expect(m.getStatuses()[0]).toMatchObject({ state: 'ready', name: 'Jiro' }));
  });

  it('tcp: 名乗る前に切れても、つなぎ直せる', async () => {
    const [m, port] = await makeTcpSlot();
    sm = m;
    const first = await connect(port);
    await vi.waitFor(() => expect(stateOf(m)).toBe('connected'));

    first.destroy();
    await vi.waitFor(() => expect(stateOf(m)).toBe('waiting'));
    await vi.waitFor(() => connect(port, 'Taro'));
    await vi.waitFor(() => expect(m.allReady()).toBe(true));
  });

  it('tcp: ゲームが始まったあとの切断では、待ち受けをやり直さない', async () => {
    const [m, port] = await makeTcpSlot();
    sm = m;
    const first = await connect(port, 'Taro');
    await vi.waitFor(() => expect(m.allReady()).toBe(true));
    const [client] = m.buildClients();

    first.destroy();
    await vi.waitFor(() => expect(client.isDisconnected).toBe(true));
    expect(m.getStatuses()[0]).toMatchObject({ state: 'ready', name: 'Taro' });
    await expect(connect(port)).rejects.toThrow();
  });

  it.each([[0, '開始前に終了しました'], [1, 'code 1']])(
    'process: 名乗ったあと終了コード %i で終わると、理由を出して準備完了を取り消す', async (code, message) => {
      const [m] = await makeTcpSlot();
      sm = m;
      const file = path.join(os.tmpdir(), `u15-slot-${process.pid}-${code}.cjs`);
      files.push(file);
      fs.writeFileSync(file, `
        const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
        const s = require('net').connect(port, '127.0.0.1', () => s.write('Bot\\r\\n'));
        setTimeout(() => process.exit(${code}), 200);
      `);
      await m.setClientType(0, 'process', {
        programType: 'python', programPath: file, runtimeCommand: process.execPath,
      });
      await vi.waitFor(() => expect(m.allReady()).toBe(true), 5000);
      await vi.waitFor(() => {
        expect(stateOf(m)).toBe('waiting');
        expect(m.getStatuses()[0].error).toContain(message);
      }, 5000);
    });
});
