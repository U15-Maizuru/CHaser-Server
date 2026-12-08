import { afterEach, describe, expect, it } from 'vitest';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type {
  StageRules,
  TournamentMatch, TournamentStatePayload,
} from '@u15/ws-types';
import { displayQualifyingPhase, QualifyingView, isQualifyingFinished, shouldShowFinale } from './QualifyingView';
import { FINAL, groupStageState as state, participants, standing } from '../../../test/groupStageFixture';

// 予選リーグ + 決勝トーナメントの見せ方。要点は2つ:
//   ① リーグ表には**そのリーグの試合と参加者だけ**を渡すこと
//   ② 予選の結果待ちの枠を「Aリーグ 1位」と書くこと (空欄だと何を待っているか伝わらない)

afterEach(() => cleanup());

describe('isQualifyingFinished', () => {
  it('予選が全部確定して初めて true', () => {
    expect(isQualifyingFinished(state(false))).toBe(false);
    expect(isQualifyingFinished(state(true))).toBe(true);
  });
});

describe('displayQualifyingPhase — 決勝進出者の確定を待つ', () => {
  it('予選中は予選表 (据え置きの見出しは出さない)', () => {
    expect(displayQualifyingPhase(state(false))).toEqual({ phase: 'groups', holdingResult: false });
  });

  it('予選を持たない形式は常に決勝側 (でないと表彰画面が永久に出ない)', () => {
    for (const format of ['single-elimination', 'league'] as const) {
      const s = {
        ...state(true),
        stage:   stageRulesFor(format),
        matches: [{ ...FINAL, status: 'done' as const }],
      };
      expect(displayQualifyingPhase(s)).toEqual({ phase: 'bracket', holdingResult: false });
      expect(shouldShowFinale(s, displayQualifyingPhase(s).phase)).toBe(true);
    }
  });

  it('予選が終わっても、確定するまでは予選の最終結果を出し続ける', () => {
    // ここが時間切れで勝手に切り替わると、運営が同点の枠を見直す前に決勝表になってしまう
    expect(displayQualifyingPhase(state(true))).toEqual({ phase: 'groups', holdingResult: true });
  });

  it('確定すると決勝トーナメント表に移る', () => {
    expect(displayQualifyingPhase(state(true, { confirmed: true })))
      .toEqual({ phase: 'bracket', holdingResult: false });
  });

  it('運営が明示的に選んでいればそちらが勝つ (据え置きの見出しも出さない)', () => {
    expect(displayQualifyingPhase(state(true, { displayView: 'bracket' })))
      .toEqual({ phase: 'bracket', holdingResult: false });
    expect(displayQualifyingPhase(state(true, { confirmed: true, displayView: 'groups' })))
      .toEqual({ phase: 'groups', holdingResult: false });
  });
});

describe('表示の切り替え', () => {
  it('phase を渡すとその表を出し、タブは出さない', () => {
    // 観戦画面は運営パネルの指定に従う。運営席のタブ操作と混ざらないよう外から決める
    render(<QualifyingView state={state(true)} phase="groups" showTabs />);
    expect(screen.getByText('Aリーグ')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '予選リーグ' })).toBeNull();
  });

  it('全工程が終わっていても予選側を見ているなら表彰画面にはしない', () => {
    // 決勝まで確定した状態を作る
    const complete = state(true);
    complete.matches = complete.matches.map(m => (m.id !== 'FINAL' ? m : {
      ...m, status: 'done' as const, resolvedA: 'p1', resolvedB: 'p2',
      result: {
        roundResults: [], set: null, decidedBy: 'walkover' as const,
        winnerSide: 0 as const, capturedAt: 1, confirmedAt: 1,
      },
    }));

    expect(shouldShowFinale(complete, 'bracket')).toBe(true);
    // 運営が予選表を出しているあいだは表彰画面に飛ばさない
    expect(shouldShowFinale(complete, 'groups')).toBe(false);
    // 予選までしか終わっていなければ、決勝側を見ていても表彰ではない
    expect(shouldShowFinale(state(true), 'bracket')).toBe(false);
  });
});

describe('QualifyingView', () => {
  it('予選中はリーグ表を人数ぶん並べる', () => {
    render(<QualifyingView state={state(false)} />);
    expect(screen.getByText('Aリーグ')).toBeTruthy();
    expect(screen.getByText('Bリーグ')).toBeTruthy();
  });

  describe('観戦画面に出すリーグの指定 (groupView)', () => {
    it('リーグを指定すると、そのリーグだけ星取表と順位表を出す', () => {
      render(<QualifyingView state={state(false)} groupView={1} />);
      expect(screen.queryByText('Aリーグ')).toBeNull();
      expect(screen.getByText('Bリーグ')).toBeTruthy();
      // 星取表 + 順位表の2つだけ。Bリーグは2人
      expect(screen.getAllByRole('table')).toHaveLength(2);
      expect(screen.getAllByRole('table')[0]!.querySelectorAll('tbody tr')).toHaveLength(2);
    });

    it('指定は直前に確定した試合のリーグより優先される', () => {
      // Aリーグの試合が確定した直後でも、Bリーグを指定していればBリーグを出す
      render(<QualifyingView state={state(true)} finishedMatchId="G1-D1M1" groupView={1} />);
      expect(screen.queryByText('Aリーグ')).toBeNull();
      expect(screen.getByText('Bリーグ')).toBeTruthy();
    });

    it("'all' なら直前に確定した試合があっても全リーグを並べる", () => {
      render(<QualifyingView state={state(true)} finishedMatchId="G1-D1M1" groupView="all" />);
      expect(screen.getByText('Aリーグ')).toBeTruthy();
      expect(screen.getByText('Bリーグ')).toBeTruthy();
    });

    it("'auto' (既定) は直前に確定した試合のリーグだけ、無ければ全リーグ", () => {
      const { unmount } = render(<QualifyingView state={state(true)} finishedMatchId="G1-D1M1" />);
      expect(screen.getByText('Aリーグ')).toBeTruthy();
      expect(screen.queryByText('Bリーグ')).toBeNull();
      unmount();
      render(<QualifyingView state={state(true)} />);
      expect(screen.getByText('Bリーグ')).toBeTruthy();
    });

    it('存在しないリーグの指定は自動と同じに倒す (表が空にならない)', () => {
      render(<QualifyingView state={state(false)} groupView={9} />);
      expect(screen.getByText('Aリーグ')).toBeTruthy();
      expect(screen.getByText('Bリーグ')).toBeTruthy();
    });
  });

  it('リーグ表にはそのリーグの参加者しか出ない', () => {
    render(<QualifyingView state={state(false)} />);
    // 星取表 (各リーグ1つ目の table) は2人ぶんの行しか持たない
    const tables = screen.getAllByRole('table');
    const rows = tables[0]!.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(3);   // A リーグの3人だけ (B リーグは別の表)
  });

  it('凡例は星取表のすぐ下に出し、「未消化」は書かない', () => {
    render(<QualifyingView state={state(false)} />);
    const legends = screen.getAllByText(/○ 勝ち/);
    expect(legends).toHaveLength(2);            // リーグごとに1つ
    for (const el of legends) expect(el.textContent).not.toContain('未消化');
  });

  it('プレイヤー数が違っても順位表が同じグリッド行に載る (上端がそろう)', () => {
    // A=3人 / B=2人。素直に縦積みすると星取表の高さが違って順位表の位置がずれる
    const { container } = render(<QualifyingView state={state(false)} />);
    const grid = container.querySelector('[style*="grid"]') as HTMLElement;
    expect(grid.style.gridTemplateRows).toBe('auto auto auto');
    // 列方向に流さないと、リーグの塊が横に並んで表が入り乱れる
    expect(grid.style.gridAutoFlow).toBe('column');
    // リーグ2つ × (見出し + 星取表 + 順位表) = 6 個の直下の子
    expect(grid.children).toHaveLength(6);
  });

  it('順位表は決勝トーナメントへ上がる順位まで強調する (予選の途中でも)', () => {
    render(<QualifyingView state={state(false)} />);
    // リーグごとに「上位2名が進出」を出す
    expect(screen.getAllByText(/上位 2 名が決勝トーナメントへ進出/)).toHaveLength(2);

    // A リーグ (3人) の順位表 = 2つ目の table。上位2行だけ色がつく
    const rows = [...screen.getAllByRole('table')[1]!.querySelectorAll('tbody tr')];
    expect(rows.map(r => (r as HTMLElement).style.background !== ''))
      .toEqual([true, true, false]);
  });

  it('運営が枠を差し替えたら、順位表の強調もその人に移る', () => {
    const s = state(true);
    // A リーグ2位の枠を、順位表3位の p5 に差し替えた
    s.qualifiers = (s.qualifiers ?? []).map(q => (q.group === 0 && q.rank === 2
      ? { ...q, manualParticipantId: 'p5', participantId: 'p5' } : q));
    render(<QualifyingView state={s} />);

    const rows = [...screen.getAllByRole('table')[1]!.querySelectorAll('tbody tr')];
    expect(rows.map(r => (r as HTMLElement).style.background !== ''))
      .toEqual([true, false, true]);
  });

  it('決勝進出者を確定すると決勝トーナメント表に切り替わる', () => {
    // 確定前は予選表のまま (運営席のタブも進行に追従する)
    render(<QualifyingView state={state(true)} />);
    expect(screen.getByText('Aリーグ')).toBeTruthy();
    cleanup();

    render(<QualifyingView state={state(true, { confirmed: true })} />);
    expect(screen.getAllByText('決勝').length).toBeGreaterThan(0);
    expect(screen.queryByText('Aリーグ')).toBeNull();
  });

  it('タブで予選と決勝を行き来できる', () => {
    // 確定済み = 既定は決勝表。そこから予選表へ戻せること
    render(<QualifyingView state={state(true, { confirmed: true })} showTabs />);
    fireEvent.click(screen.getByText('予選リーグ'));
    expect(screen.getByText('Aリーグ')).toBeTruthy();
  });

  it('決まっていない枠は「Aリーグ 1位」と書く', () => {
    render(<QualifyingView state={state(false)} showTabs />);
    fireEvent.click(screen.getByText('決勝トーナメント'));
    expect(screen.getByText('Aリーグ 1位')).toBeTruthy();
    expect(screen.getByText('Bリーグ 1位')).toBeTruthy();
  });
});

// ── BOT対戦予選 ──
//
// 位相の判断 (予選 / 決勝、確定待ちの据え置き) は予選リーグと完全に共通で、
// 差し替わるのは予選側のボードだけ。ここではその分岐が効いていることを確かめる。

describe('QualifyingView (BOT対戦予選)', () => {
  /** 予選リーグ用の state を BOT対戦予選に読み替える (位相の判断は共通なので使い回せる) */
  function botState(done: boolean, opts: { confirmed?: boolean } = {}): TournamentStatePayload {
    const s = state(done, opts);
    return {
      ...s,
      stage: { ...stageRulesFor('bot-then-bracket'), advanceCount: 2 } as StageRules,
      // 1グループに全員。試合は各自 BOT と1試合
      groups: [{
        group: 0, label: 'A', participantIds: ['p1', 'p2', 'p3'],
        standings: [standing('p1', 1), standing('p2', 2), standing('p3', 3)],
      }],
      participants: [
        ...participants,
        {
          id: '__bot__', name: '運営BOT', seed: 0,
          programCatalogId: null, builtinCpu: true, programName: '内蔵CPU', isBot: true,
        },
      ],
      matches: [
        ...['p1', 'p2', 'p3'].map((pid, i) => ({
          id: `B-M${i + 1}`, stage: 0, order: i, label: `BOT対戦予選 第${i + 1}試合`, group: 0,
          slotA: { kind: 'participant' as const, participantId: pid },
          slotB: { kind: 'participant' as const, participantId: '__bot__' },
          resolvedA: pid, resolvedB: '__bot__', byeA: false, byeB: false,
          status: (done ? 'done' : 'ready') as TournamentMatch['status'],
          ...(done ? { result: {
            roundResults: [], set: null, decidedBy: 'walkover' as const,
            winnerSide: 0 as const, capturedAt: 1, confirmedAt: 1,
          } } : {}),
        })),
        { ...FINAL, slotB: { kind: 'group-rank' as const, group: 0, rank: 2 } },
      ],
    };
  }

  it('予選側では星取表ではなくエントリー + 順位リストを出す', () => {
    render(<QualifyingView state={botState(false)} />);
    expect(screen.getByText(/^エントリー/)).toBeTruthy();
    expect(screen.getByText(/^試合結果/)).toBeTruthy();
    expect(screen.queryByText('Aリーグ')).toBeNull();
  });

  it('タブの呼び名が「BOT対戦予選」になる', () => {
    render(<QualifyingView state={botState(true, { confirmed: true })} showTabs />);
    fireEvent.click(screen.getByText('BOT対戦予選'));
    expect(screen.getByText(/^エントリー/)).toBeTruthy();
  });

  it('確定するまでは予選のまま、確定すると決勝トーナメント表へ移る (予選リーグと同じ)', () => {
    render(<QualifyingView state={botState(true)} />);
    expect(screen.getByText(/^エントリー/)).toBeTruthy();
    cleanup();

    render(<QualifyingView state={botState(true, { confirmed: true })} />);
    expect(screen.getAllByText('決勝').length).toBeGreaterThan(0);
    expect(screen.queryByText(/^エントリー/)).toBeNull();
  });

  it('決まっていない枠は「予選 1位」と書く (リーグ名を付けない)', () => {
    render(<QualifyingView state={botState(false)} showTabs />);
    fireEvent.click(screen.getByText('決勝トーナメント'));
    expect(screen.getByText('予選 1位')).toBeTruthy();
    expect(screen.getByText('予選 2位')).toBeTruthy();
  });
});
