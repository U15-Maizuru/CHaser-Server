import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ANNOUNCEMENT } from '@u15/ws-types';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TournamentCommands } from '../../../hooks/useGameState';
import type { ParticipantCodeStatus, TournamentStatePayload } from '@u15/ws-types';
import { stageRulesFor } from '../../../test/tournamentFixture';
import { TournamentPanel } from './TournamentPanel';

// 運営パネルの「大会」タブ — 大会の行の操作と、大会データ (.zip) / 結果の書き出しの検証。
// 中身の正しさはバックエンド (bundle.test.ts の往復テスト) が持つので、ここでは
// 「正しい URL を叩き、名前を付けて保存し、同梱できなかったものを運営に知らせるか」を見る。

const HTTP = 'http://x';

const SUMMARY = {
  id: 'spring-cup', name: '春季カップ', format: 'single-elimination',
  participants: 4, appParticipants: 0, progress: [0, 3], boundRoomId: null as string | null,
};

let calls: string[] = [];
let skippedHeader: string | null = null;
let summary: typeof SUMMARY = { ...SUMMARY };

function jsonRes(body: unknown): Response {
  return { ok: true, status: 200, json: () => Promise.resolve(body) } as unknown as Response;
}

/** ダウンロード用のレスポンス (blob + X-Bundle-Skipped) */
function zipRes(): Response {
  return {
    ok: true,
    status: 200,
    blob: () => Promise.resolve(new Blob(['PK'])),
    headers: { get: (name: string) => (name === 'X-Bundle-Skipped' ? skippedHeader : null) },
  } as unknown as Response;
}

const commands = {} as unknown as TournamentCommands;

beforeEach(() => {
  calls = [];
  skippedHeader = encodeURIComponent('[]');
  summary = { ...SUMMARY };

  vi.stubGlobal('fetch', vi.fn((url: string) => {
    calls.push(url);
    if (url.includes('format=bundle.zip')) return Promise.resolve(zipRes());
    if (url.endsWith('/api/programs')) return Promise.resolve(jsonRes({ entries: [] }));
    if (url.endsWith('/api/maps'))     return Promise.resolve(jsonRes({ entries: [] }));
    return Promise.resolve(jsonRes({ imported: [summary], errors: [] }));
  }));

  // jsdom には無い / 実際に遷移させたくないもの
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:zip'),
    revokeObjectURL: vi.fn(),
  }));
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** ダウンロード用に生成された <a> を捕まえる (クリックで実際に遷移させない) */
function captureAnchor(): { downloads: string[] } {
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
  return { downloads };
}

async function renderPanel() {
  render(
    <TournamentPanel
      state={null} httpBase={HTTP} commands={commands} lastError={null} clearError={() => {}}
      announcement={NO_ANNOUNCEMENT} setAnnouncement={() => {}}
    />,
  );
  await screen.findByText('春季カップ');
}

/** 大会の行を押して、その大会の操作を広げる */
function openRow(name = '春季カップ') {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(name) , expanded: false }));
}

/** 「大会データ...」を開いて、最初から / 続きから を選んで書き出す */
function exportData(choice: '最初から運営できる形' | '続きから運営できる形', opts: { replays?: boolean } = {}) {
  openRow();
  fireEvent.click(screen.getByText('大会データ...'));
  fireEvent.click(screen.getByText(choice));
  if (opts.replays) fireEvent.click(screen.getByText(/各試合のリプレイも含める/));
  fireEvent.click(screen.getByText('書き出す...'));
}

describe('TournamentPanel — 大会の行', () => {
  it('いつも出すのは「運営開始」だけ。行を押すと準備・書き出し・削除が広がる', async () => {
    await renderPanel();
    expect(screen.getByText('運営開始')).toBeTruthy();
    expect(screen.queryByText('編集')).toBeNull();
    expect(screen.queryByText('大会データ...')).toBeNull();

    openRow();
    for (const label of ['編集', '結果...', '大会データ...', '削除']) expect(screen.getByText(label)).toBeTruthy();
    // もう一度押すと畳む
    fireEvent.click(screen.getByRole('button', { name: /春季カップ/, expanded: true }));
    expect(screen.queryByText('編集')).toBeNull();
  });

  it('「結果...」から、運営していない大会の結果も書き出せる', async () => {
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.href);
    });
    await renderPanel();
    openRow();
    fireEvent.click(screen.getByText('結果...'));
    fireEvent.click(screen.getByText('試合CSV'));
    expect(clicked).toEqual([`${HTTP}/api/tournament/spring-cup/export?format=matches.csv`]);
    // トーナメントには順位表が無い
    expect(screen.queryByText('順位CSV')).toBeNull();
  });
});

describe('TournamentPanel — 大会データの書き出し (最初から / 続きから)', () => {
  it('「最初から」は bundle.zip を取りに行き、「大会データ」の名前で保存する', async () => {
    const { downloads } = captureAnchor();
    await renderPanel();

    exportData('最初から運営できる形');

    await waitFor(() => expect(downloads).toEqual(['春季カップ_大会データ.zip']));
    expect(calls).toContain(`${HTTP}/api/tournament/spring-cup/export?format=bundle.zip`);
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('同梱できなかったプログラムがあれば運営に知らせる', async () => {
    skippedHeader = encodeURIComponent(JSON.stringify(['A: .exe のプログラムは同梱できません']));
    captureAnchor();
    await renderPanel();

    exportData('最初から運営できる形');

    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(
      expect.stringContaining('.exe のプログラムは同梱できません'),
    ));
  });

  it('運営中の大会でも書き出せる (読むだけなので止めない)', async () => {
    summary = { ...SUMMARY, boundRoomId: 'room-1' };
    const { downloads } = captureAnchor();
    await renderPanel();

    // 運営中は「編集」「削除」が押せなくなるが、「大会データ...」は押せる
    openRow();
    expect(screen.getByText('編集')).toBeDisabled();
    expect(screen.getByText('削除')).toBeDisabled();
    fireEvent.click(screen.getByText('大会データ...'));
    fireEvent.click(screen.getByText('最初から運営できる形'));
    fireEvent.click(screen.getByText('書き出す...'));

    await waitFor(() => expect(downloads).toEqual(['春季カップ_大会データ.zip']));
  });

  describe('続きから (進行状態も持って行く = バックアップ)', () => {
    it('確定した試合があれば、progress=1 で取りに行き「バックアップ」の名前で保存する', async () => {
      summary = { ...SUMMARY, progress: [2, 3] };
      const { downloads } = captureAnchor();
      await renderPanel();

      exportData('続きから運営できる形');

      await waitFor(() => expect(downloads).toEqual(['春季カップ_バックアップ.zip']));
      expect(calls).toContain(`${HTTP}/api/tournament/spring-cup/export?format=bundle.zip&progress=1`);
    });

    it('確定した試合があれば「続きから」が最初から選ばれている。リプレイは選んだときだけ入る', async () => {
      summary = { ...SUMMARY, progress: [2, 3] };
      captureAnchor();
      await renderPanel();

      openRow();
      fireEvent.click(screen.getByText('大会データ...'));
      expect(screen.getByRole('radio', { name: /続きから運営できる形/ })).toBeChecked();
      fireEvent.click(screen.getByText(/各試合のリプレイも含める/));
      fireEvent.click(screen.getByText('書き出す...'));

      await waitFor(() => expect(calls).toContain(
        `${HTTP}/api/tournament/spring-cup/export?format=bundle.zip&progress=1&replays=1`));
    });

    it('まだ確定した試合が無ければ選べない (最初からで足りる)', async () => {
      captureAnchor();
      await renderPanel();

      openRow();
      fireEvent.click(screen.getByText('大会データ...'));
      expect(screen.getByRole('radio', { name: /続きから運営できる形/ })).toBeDisabled();
      expect(screen.getByRole('radio', { name: /最初から運営できる形/ })).toBeChecked();
    });

    it('運営中の大会でも続きから書き出せる (中断した PC から持ち出す場面そのもの)', async () => {
      summary = { ...SUMMARY, progress: [1, 3], boundRoomId: 'room-1' };
      const { downloads } = captureAnchor();
      await renderPanel();

      exportData('続きから運営できる形');

      await waitFor(() => expect(downloads).toEqual(['春季カップ_バックアップ.zip']));
    });
  });
});

describe('TournamentPanel — 大会の参加コード', () => {
  const APP_CODES = { statuses: [], address: '192.168.0.10:8765' };

  it('参加アプリで繋ぐ参加者がいる大会にだけ「参加コード...」が出る', async () => {
    render(
      <TournamentPanel
        state={null} httpBase={HTTP} commands={commands} lastError={null} clearError={() => {}}
        announcement={NO_ANNOUNCEMENT} setAnnouncement={() => {}} appCodes={APP_CODES}
      />,
    );
    await screen.findByText('春季カップ');
    openRow();
    expect(screen.queryByText('参加コード...')).toBeNull();
  });

  it('大会データから、参加アプリで繋ぐ人のコードを選手番号順に並べる', async () => {
    summary = { ...SUMMARY, appParticipants: 2 };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/tournament/spring-cup')) {
        return Promise.resolve(jsonRes({ definition: {
          id: 'spring-cup', name: '春季カップ', match: { doubleMode: true, connection: 'app' },
          participants: [
            { id: 'p2', name: 'はなこ', seed: 2, program: null, code: 'BBBB3333' },
            { id: 'p1', name: 'たろう', seed: 1, program: null, code: 'AAAA2222' },
            { id: 'p3', name: 'CPU', seed: 3, program: { kind: 'builtin', builtin: 'cpu' } },
          ],
        } }));
      }
      if (url.endsWith('/api/programs') || url.endsWith('/api/maps')) return Promise.resolve(jsonRes({ entries: [] }));
      return Promise.resolve(jsonRes({ imported: [summary], errors: [] }));
    }));
    render(
      <TournamentPanel
        state={null} httpBase={HTTP} commands={commands} lastError={null} clearError={() => {}}
        announcement={NO_ANNOUNCEMENT} setAnnouncement={() => {}} appCodes={APP_CODES}
      />,
    );
    await screen.findByText('春季カップ');

    openRow();
    fireEvent.click(screen.getByText('参加コード...'));
    const rows = await screen.findAllByTestId('tournament-code-row');
    expect(rows.map(r => r.textContent)).toEqual(['AAAA-2222たろう', 'BBBB-3333はなこ']);
  });

  it('接続状況で絞り込み・並べ替えられる (人数は絞り込みのボタンに出る)', async () => {
    summary = { ...SUMMARY, appParticipants: 3 };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/api/tournament/spring-cup')) {
        return Promise.resolve(jsonRes({ definition: {
          id: 'spring-cup', name: '春季カップ', match: { doubleMode: true, connection: 'app' },
          participants: [
            { id: 'p1', name: 'たろう', seed: 1, program: null, code: 'AAAA2222' },
            { id: 'p2', name: 'はなこ', seed: 2, program: null, code: 'BBBB3333' },
            { id: 'p3', name: 'じろう', seed: 3, program: null, code: 'CCCC4444' },
          ],
        } }));
      }
      if (url.endsWith('/api/programs') || url.endsWith('/api/maps')) return Promise.resolve(jsonRes({ entries: [] }));
      return Promise.resolve(jsonRes({ imported: [summary], errors: [] }));
    }));
    // たろうだけ繋がっている
    const statuses = (['p1', 'p2', 'p3'] as const).map((id, i) => ({
      code: `C${i}`, name: id, connected: id === 'p1', tournamentId: 'spring-cup', participantId: id,
    })) as ParticipantCodeStatus[];
    render(
      <TournamentPanel
        state={null} httpBase={HTTP} commands={commands} lastError={null} clearError={() => {}}
        announcement={NO_ANNOUNCEMENT} setAnnouncement={() => {}} appCodes={{ ...APP_CODES, statuses }}
      />,
    );
    await screen.findByText('春季カップ');
    openRow();
    fireEvent.click(screen.getByText('参加コード...'));
    await screen.findAllByTestId('tournament-code-row');
    const names = () => screen.getAllByTestId('tournament-code-row').map(r => r.textContent?.slice(9));

    expect(names()).toEqual(['たろう', 'はなこ', 'じろう']);
    fireEvent.change(screen.getByLabelText('並び'), { target: { value: 'status' } });
    expect(names()).toEqual(['はなこ', 'じろう', 'たろう']);

    fireEvent.click(screen.getByRole('button', { name: '未接続 2' }));
    expect(names()).toEqual(['はなこ', 'じろう']);
    fireEvent.click(screen.getByRole('button', { name: '接続済み 1' }));
    expect(names()).toEqual(['たろう']);
  });
});

describe('TournamentPanel — 「表示」タブ', () => {
  const tournament = (over: Record<string, unknown> = {}) => ({
    tournamentId: 'spring-cup', name: '春季カップ', ruleSet: 'maizuru',
    match: { doubleMode: false }, stage: stageRulesFor('single-elimination'),
    participants: [], matches: [], standings: null, groups: null, qualifiers: null,
    qualifierCandidates: null, stageMaps: [], thirdPlaceMapId: null, mapGuide: { next: null, usages: [], randomUses: [] }, stageLabels: [],
    qualifiersConfirmed: false, displayView: 'auto', openingStartedAt: null, bracketView: 'auto', groupView: 'auto',
    autoPlay: { enabled: false, loop: false, announce: false, tieBreak: 'pause', stoppedReason: null },
    lanes: [{ roomId: 'room', primary: true, armedMatchId: null }],
    armedMatchId: null, boundRoomId: 'room', updatedAt: 0,
    ...over,
  }) as unknown as TournamentStatePayload;

  const panel = (state: TournamentStatePayload | null, announcement = NO_ANNOUNCEMENT) => render(
    <TournamentPanel
      state={state} httpBase={HTTP} commands={commands} lastError={null} clearError={() => {}}
      announcement={announcement} setAnnouncement={() => {}}
    />,
  );

  it('大会を選ぶまでは押せない', () => {
    panel(null);
    expect(screen.getByRole('tab', { name: '表示' })).toBeDisabled();
  });

  it('アナウンスは「今やること」の下ではなく「表示」タブの中にある', () => {
    panel(tournament());
    expect(screen.queryByTestId('announcement-card')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '表示' }));
    expect(screen.getByTestId('announcement-card')).toBeTruthy();
  });

  it('何も指定していなければ、タブの見出しに印は付かない', () => {
    panel(tournament());
    expect(screen.queryByRole('img', { name: '観戦画面に指定中の表示があります' })).toBeNull();
  });

  it.each([
    ['画面の指定', tournament({ displayView: 'participants' }), NO_ANNOUNCEMENT],
    ['表の見せ方の指定', tournament({ bracketView: 'left' }), NO_ANNOUNCEMENT],
    ['アナウンスの表示', tournament(), { ...NO_ANNOUNCEMENT, visible: true }],
  ])('%s中は、別のタブを開いていても見出しに印が付く (指定の外し忘れに気づける)', (_n, st, ann) => {
    panel(st, ann);
    expect(screen.getByRole('img', { name: '観戦画面に指定中の表示があります' })).toBeTruthy();
  });
});

describe('TournamentPanel — 消音スイッチ', () => {
  const noTournament = null;

  it('audio を渡すとヘッダーに出る。大会を選ぶ前 (タブが閉じている間) でも押せる', () => {
    const onChange = vi.fn();
    render(
      <TournamentPanel
        state={noTournament} httpBase={HTTP} commands={commands} lastError={null} clearError={() => {}}
        announcement={NO_ANNOUNCEMENT} setAnnouncement={() => {}}
        audio={{ muted: false, bgmMuted: false, onChange }}
      />,
    );
    fireEvent.click(screen.getByTestId('mute-switch'));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('audio を渡さなければ出ない (大会も無ければヘッダーごと出ない)', () => {
    render(
      <TournamentPanel
        state={noTournament} httpBase={HTTP} commands={commands} lastError={null} clearError={() => {}}
        announcement={NO_ANNOUNCEMENT} setAnnouncement={() => {}}
      />,
    );
    expect(screen.queryByTestId('mute-switch')).toBeNull();
  });
});
