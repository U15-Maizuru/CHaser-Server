import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { MapCatalogEntry, TournamentMapGuide, TournamentStatePayload } from '@u15/ws-types';
import { MapSection } from './MapSection';

afterEach(() => cleanup());

const maps = [
  { id: 'sf-map', displayName: '準決勝用マップ' },
  { id: 'final-map', displayName: '決勝用マップ' },
] as unknown as MapCatalogEntry[];

const guide = (over: Partial<TournamentMapGuide> = {}): TournamentMapGuide => ({
  next: { matchLabel: '準決勝 第1試合', catalogId: 'sf-map' },
  usages: [
    { catalogId: 'sf-map', uses: ['準決勝', '3位決定戦'] },
    { catalogId: 'final-map', uses: ['決勝'] },
  ],
  randomUses: [],
  ...over,
});

function setup(
  g: TournamentMapGuide = guide(), showing: string | null = null,
  extra: { announcementVisible?: boolean; displayView?: string } = {},
) {
  const set = vi.fn();
  const state = { mapGuide: g, displayView: extra.displayView ?? 'auto' } as unknown as TournamentStatePayload;
  render(
    <MapSection
      state={state} mapPreview={{ id: showing, set, maps }}
      announcementVisible={extra.announcementVisible ?? false}
    />,
  );
  return { set };
}

describe('MapSection (観戦画面に映すマップ)', () => {
  it('大会で使うマップを、名前と使い道つきで並べる (同じマップは1行)', () => {
    setup();
    const rows = screen.getAllByTestId('map-usage');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('準決勝用マップ')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('準決勝・3位決定戦')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('決勝用マップ')).toBeInTheDocument();
  });

  it('「映す」を押すとそのマップを映す。映している行をもう一度押すと外れる', () => {
    const { set } = setup();
    fireEvent.click(within(screen.getAllByTestId('map-usage')[1]!).getByText('映す'));
    expect(set).toHaveBeenCalledWith('final-map');

    cleanup();
    const again = setup(guide(), 'final-map');
    fireEvent.click(within(screen.getAllByTestId('map-usage')[1]!).getByText('映しています'));
    expect(again.set).toHaveBeenCalledWith(null);
  });

  it('映している間は「映しています」と「解除」が出て、解除で外れる', () => {
    const { set } = setup(guide(), 'sf-map');
    expect(screen.getByText('映しています', { selector: 'span' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('解除'));
    expect(set).toHaveBeenCalledWith(null);
  });

  it('次の試合で使うマップの行に「次の試合」の印を付ける (別の行に分けない)', () => {
    setup();
    const rows = screen.getAllByTestId('map-usage');
    expect(within(rows[0]!).getByText('次の試合')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText('次の試合')).toBeNull();
  });

  it('映しているのは1行だけが「映しています」になる', () => {
    setup(guide(), 'sf-map');
    expect(screen.getAllByRole('button', { name: '映しています' })).toHaveLength(1);
  });

  it('次の試合のマップが毎回ランダムなら、準備すると決まると案内する', () => {
    setup(guide({ next: { matchLabel: '決勝', catalogId: null } }));
    expect(screen.getByTestId('map-next-random')).toHaveTextContent('次の試合 (決勝) のマップは毎回ランダム');
    expect(screen.queryByText('次の試合', { selector: 'span' })).toBeNull();
  });

  it('毎回ランダムの使い道は、映せないことを注記する', () => {
    setup(guide({ usages: [], randomUses: ['準決勝', '決勝'] }));
    expect(screen.getByText(/毎回ランダム \(準決勝・決勝\) は準備するまで決まらない/)).toBeInTheDocument();
  });

  it('ライブラリに無いマップ (削除済み) は押せない', () => {
    setup(guide({ usages: [{ catalogId: 'gone', uses: ['決勝'] }], next: null }));
    const row = screen.getByTestId('map-usage');
    expect(within(row).getByText('(ライブラリに無いマップ)')).toBeInTheDocument();
    expect(within(row).getByRole('button')).toBeDisabled();
  });

  it('アナウンスや名簿を出している間は、そちらが先に表示されると知らせる', () => {
    setup(guide(), 'sf-map', { announcementVisible: true });
    expect(screen.getByText(/アナウンスを出しているので/)).toBeInTheDocument();
    cleanup();
    setup(guide(), 'sf-map', { displayView: 'participants' });
    expect(screen.getByText(/名簿を出しているので/)).toBeInTheDocument();
  });

  it('映していなければ、その注記は出ない', () => {
    setup(guide(), null, { announcementVisible: true });
    expect(screen.queryByText(/先に表示されます/)).toBeNull();
  });

  it('「この試合を準備」で自動で外れることを説明する', () => {
    setup();
    expect(screen.getByText(/「この試合を準備」で自動で外れます/)).toBeInTheDocument();
  });
});
