import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { DEFAULT_DISPLAY_PREFS, NO_ANNOUNCEMENT, Reason, Winner } from '@u15/ws-types';
import type { RoundResult, ServerStatusPayload } from '@u15/ws-types';
import { baseDisplayScene, displayScene } from './DisplayMode';
import { SetupWaiting } from './SetupWaiting';

// 第1ゲームの結果 (2ゲーム制のインターミッション)。点数の並びだけでは観客が2つの数字を
// 見比べないと勝敗が分からないので、勝った側を色で浮かせ・沈め、一文でも言い切る。

afterEach(() => cleanup());

function round(winner: Winner, scores: [number, number]): RoundResult {
  return {
    round: 0, winner, reason: Reason.SCORE, scores, remainingTurns: 10,
    strikeBonus: [0, 0], sweepBonus: [0, 0], playerNames: ['A', 'B'],
  };
}

function status(roundResults: RoundResult[]): ServerStatusPayload {
  return {
    phase: 'setup', localIP: '127.0.0.1',
    clients: [
      { type: 'cpu', state: 'ready', name: 'A', ip: '', port: 2009 },
      { type: 'cpu', state: 'ready', name: 'B', ip: '', port: 2010 },
    ],
    doubleMode: true, repeatMode: false, demoMode: false,
    currentRound: 1, roundResults, darkMode: false,
    mapSource: { kind: 'random' }, displayPrefs: DEFAULT_DISPLAY_PREFS,
    previewMapId: null, announcement: NO_ANNOUNCEMENT,
  };
}

describe('SetupWaiting の第1ゲームリキャップ', () => {
  it('勝った側の名前・得点を色で浮かせ、負けた側を沈める', () => {
    const serverStatus = status([round(Winner.COOL, [10, 5])]);
    render(
      <SetupWaiting
        serverStatus={serverStatus} displayTitle="U15 大会" theme="light"
      />,
    );

    expect(screen.getByText('A の勝ち')).toBeInTheDocument();
    const [nameA, nameB] = within(screen.getByText('100pt').parentElement!)
      .getAllByText(/^(A|B)$/);
    expect(nameA!.style.color).not.toBe(nameB!.style.color);
    expect(screen.getByText('100pt').style.color).not.toBe(screen.getByText('50pt').style.color);
  });

  it('引き分けは「勝った」わけではないので、緑にはしない', () => {
    const serverStatus = status([round(Winner.DRAW, [8, 8])]);
    render(
      <SetupWaiting
        serverStatus={serverStatus} displayTitle="U15 大会" theme="light"
      />,
    );

    expect(screen.getByText('引き分け')).toBeInTheDocument();
    expect(screen.queryByText(/の勝ち/)).toBeNull();
  });

  it('第1ゲーム中 (インターミッションでない) はリキャップを出さない', () => {
    const serverStatus = status([]);
    render(
      <SetupWaiting
        serverStatus={serverStatus} displayTitle="U15 大会" theme="light"
      />,
    );

    expect(screen.queryByText('第1ゲームの結果')).toBeNull();
  });
});

describe('SetupWaiting の揃うまでの案内', () => {
  function waitingStatus(): ServerStatusPayload {
    const s = status([]);
    return {
      ...s, localIP: '192.168.1.20', currentRound: 0,
      clients: [
        { type: 'tcp', state: 'waiting', name: '', ip: '', port: 2009 },
        { type: 'app', state: 'waiting', name: 'たろう', ip: '', port: 2010, appCode: 'SECRET42' },
      ],
    };
  }
  const renderWith = (s: ServerStatusPayload) => render(
    <SetupWaiting serverStatus={s} displayTitle="U15 大会" theme="light" />,
  );

  it('TCP の枠は、繋がるまで IP とポートを出す', () => {
    renderWith(waitingStatus());
    expect(screen.getByText('TCP の接続先')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.20')).toBeInTheDocument();
    expect(screen.getByText('2009')).toBeInTheDocument();
  });

  it('参加アプリの枠は宛先も参加コードも出さず、次にやることを頼む', () => {
    renderWith(waitingStatus());
    // 名前はカードの見出しに1回だけ (案内の中で繰り返さない)
    expect(screen.getAllByText(/たろう/)).toHaveLength(1);
    expect(screen.getByText('参加アプリを開いてください')).toBeInTheDocument();
    expect(screen.getByText('参加アプリ待ち')).toBeInTheDocument();
    expect(screen.getAllByText('192.168.1.20')).toHaveLength(1); // TCP の枠のぶんだけ
    expect(document.body.textContent).not.toContain('SECRET42');
  });

  it('呼び出したがプログラムが選ばれていない間は、選ぶよう頼む', () => {
    const s = waitingStatus();
    s.clients[1] = { ...s.clients[1], state: 'connected' };
    renderWith(s);
    expect(screen.getByText('プログラムを選んでください')).toBeInTheDocument();
    expect(screen.getByText('プログラム選択中')).toBeInTheDocument();
  });

  it('揃った枠には出さない', () => {
    const s = waitingStatus();
    s.clients[0] = { ...s.clients[0], state: 'ready', name: 'A' };
    s.clients[1] = { ...s.clients[1], state: 'ready' };
    renderWith(s);
    expect(screen.queryByText('TCP の接続先')).toBeNull();
    expect(screen.queryByText(/さん$/)).toBeNull();
    expect(screen.getAllByText('準備完了')).toHaveLength(2);
  });
});

// 運営の割り込み (アナウンス / 手動マッププレビュー) は待機中だけを置き換える
describe('displayScene', () => {
  it('対戦の段階どおりに待機・対戦・結果を出す', () => {
    expect(baseDisplayScene('setup')).toBe('waiting');
    expect(baseDisplayScene('playing')).toBe('playing');
    expect(baseDisplayScene('finished')).toBe('result');
  });

  const none = NO_ANNOUNCEMENT;
  const announcement = { ...NO_ANNOUNCEMENT, visible: true, title: '休憩' };

  it('待機中はプレビューを出す', () => {
    expect(displayScene('setup', 'map-1', none)).toBe('preview');
    expect(displayScene('setup', null, none)).toBe('waiting');
  });

  it('アナウンスのほうがプレビューより強い。文面が空なら出さない', () => {
    expect(displayScene('setup', 'map-1', announcement)).toBe('announce');
    expect(displayScene('setup', null, { ...NO_ANNOUNCEMENT, visible: true })).toBe('waiting');
  });

  it('対戦中・結果表示には割り込まない', () => {
    expect(displayScene('playing', 'map-1', announcement)).toBe('playing');
    expect(displayScene('finished', 'map-1', announcement)).toBe('result');
  });
});
