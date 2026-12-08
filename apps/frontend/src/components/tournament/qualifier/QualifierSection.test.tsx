import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { groupStageState as state } from '../../../test/groupStageFixture';
import { QualifierSection } from './QualifierSection';

afterEach(() => cleanup());

describe('QualifierSection', () => {
  it('枠ごとに選び直せる', () => {
    const onChange = vi.fn();
    render(<QualifierSection state={state(true)} onChange={onChange} />);

    const select = screen.getByLabelText('Aリーグ 1位') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'p5' } });
    expect(onChange).toHaveBeenCalledWith(0, 1, 'p5', undefined);
  });

  it('自動判定の結果を選択肢に見せる', () => {
    render(<QualifierSection state={state(true)} onChange={vi.fn()} />);
    expect(screen.getByText('自動（A）')).toBeTruthy();
  });

  it('境目で同点の枠には注意を出す', () => {
    render(<QualifierSection state={state(true)} onChange={vi.fn()} />);
    expect(screen.getByText(/勝ち点・合計ポイント・直接対決まで並んだ枠があります/)).toBeTruthy();
    expect(screen.getByText('同点 — 要確認')).toBeTruthy();
  });

  it('予選が終わるまでは確定させない', () => {
    render(<QualifierSection state={state(false)} onChange={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByTestId('qualifier-waiting')).toBeTruthy();
    expect(screen.queryByText(/この決勝進出者で確定/)).toBeNull();
  });

  it('予選が終わったら確定ボタンを出す', () => {
    const onConfirm = vi.fn();
    render(<QualifierSection state={state(true)} onChange={vi.fn()} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByText(/この決勝進出者で確定/));
    expect(onConfirm).toHaveBeenCalledWith(true);
  });

  it('確定後は取り消せる', () => {
    const onConfirm = vi.fn();
    render(
      <QualifierSection
        state={state(true, { confirmed: true })} onChange={vi.fn()} onConfirm={onConfirm}
      />);
    expect(screen.getByText(/確定済み/)).toBeTruthy();
    fireEvent.click(screen.getByText('確定を取り消す'));
    expect(onConfirm).toHaveBeenCalledWith(false);
  });

  it('確定操作を渡さなければ確定の欄は出ない (トーナメント表の選択バーなど)', () => {
    render(<QualifierSection state={state(true)} onChange={vi.fn()} />);
    expect(screen.queryByText(/この決勝進出者で確定/)).toBeNull();
  });

  it('既に別の枠に入っている人は候補に出さない (同じ人が2回出るのを防ぐ)', () => {
    render(<QualifierSection state={state(true)} onChange={vi.fn()} />);
    const select = screen.getByLabelText('Bリーグ 1位') as HTMLSelectElement;
    const values = [...select.options].map(o => o.value);
    // B リーグ2位に入っている p3 は選べない
    expect(values).toContain('p2');
    expect(values).not.toContain('p3');
  });
});
