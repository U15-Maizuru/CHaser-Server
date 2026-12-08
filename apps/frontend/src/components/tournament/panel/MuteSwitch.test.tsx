import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MuteSwitch } from './MuteSwitch';

afterEach(() => cleanup());

const setup = (muted: boolean, bgmMuted: boolean) => {
  const onChange = vi.fn();
  render(<MuteSwitch muted={muted} bgmMuted={bgmMuted} onChange={onChange} />);
  return { onChange, btn: screen.getByTestId('mute-switch') };
};

describe('MuteSwitch', () => {
  it('音あり → 押すと全部を消音にする', () => {
    const { btn, onChange } = setup(false, false);
    expect(btn).toHaveAttribute('data-state', 'on');
    expect(btn).toHaveTextContent('音あり');
    fireEvent.click(btn);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('消音中 → 押すと全部を戻す', () => {
    const { btn, onChange } = setup(true, true);
    expect(btn).toHaveAttribute('data-state', 'muted');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(btn).toHaveTextContent('消音中');
    fireEvent.click(btn);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it.each([[true, false, '効果音'], [false, true, 'BGM']])(
    '片方だけ消音 (SE=%s, BGM=%s) は「一部消音」で、押すと全部を消音にする', (muted, bgmMuted, what) => {
      const { btn, onChange } = setup(muted, bgmMuted);
      expect(btn).toHaveAttribute('data-state', 'partial');
      expect(btn).toHaveTextContent('一部消音');
      expect(btn.title).toContain(`${what}だけ`);
      fireEvent.click(btn);
      expect(onChange).toHaveBeenCalledWith(true);
    });
});
