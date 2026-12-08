import { afterEach, describe, it, expect } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ParticipantCodeStatus } from '@u15/ws-types';
import { AppConnectionStrip } from './AppConnectionStrip';

const code = (name: string, connected: boolean, tournamentId: string | null = 't1'): ParticipantCodeStatus => ({
  code: `C${name}`, name, connected,
  ...(tournamentId ? { tournamentId, participantId: name } : {}),
} as ParticipantCodeStatus);

afterEach(cleanup);

describe('AppConnectionStrip', () => {
  it('参加アプリで繋ぐ参加者がいなければ何も出さない (別の大会と練習会のコードは数えない)', () => {
    const { container } = render(
      <AppConnectionStrip tournamentId="t1" statuses={[code('a', false, 't2'), code('b', true, null)]} />);
    expect(container.textContent).toBe('');
  });

  it('全員そろっていれば人数だけを出し、名前は出さない', () => {
    render(<AppConnectionStrip tournamentId="t1" statuses={[code('たろう', true), code('はなこ', true)]} />);
    expect(screen.getByTestId('app-connection').textContent).toContain('2人すべて接続');
    expect(screen.queryByText(/たろう/)).toBeNull();
  });

  it('まだの人の名札だけを出す (繋がっている人は出さない)', () => {
    render(<AppConnectionStrip tournamentId="t1" statuses={[code('たろう', true), code('はなこ', false)]} />);
    const el = screen.getByTestId('app-connection');
    expect(el.textContent).toContain('1 / 2人');
    // まだの人数は「1 / 2人」で足りるので、名札の行で繰り返さない
    expect(el.textContent).not.toContain('未接続 1人');
    expect(screen.getByText('はなこ')).toBeTruthy();
    expect(el.textContent).not.toContain('たろう');
  });

  it('まだの人が多ければ6人まで出して残りは「+N人」、押すと全員', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    render(<AppConnectionStrip tournamentId="t1" statuses={names.map(n => code(n, false))} />);
    expect(screen.queryByText('g')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+2人' }));
    expect(screen.getByText('h')).toBeTruthy();
    expect(screen.getByRole('button', { name: '畳む' })).toBeTruthy();
  });
});
