/** The answers a control gives, and the figures and skeletons that hand over without a lie. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActButton } from './ActButton';
import { useAct } from './useAct';
import { Figure } from './Figure';
import { Arriving, SkeletonRows } from './Skeletons';
import { Button } from '../ui/button';

function Save({ run }: { run: () => unknown }) {
  const { state, go } = useAct(run);
  return (
    <ActButton state={state} doneLabel="Saved" onClick={() => void go()}>
      Save
    </ActButton>
  );
}
const button = () => screen.getByRole('button');
afterEach(() => vi.useRealTimers());

describe('ActButton with useAct', () => {
  it('is busy while the request is out, takes one tap for one request, then ticks and rests', async () => {
    vi.useFakeTimers();
    let land = () => {};
    const run = vi.fn(() => new Promise<void>((r) => (land = r)));
    render(<Save run={run} />);
    await act(async () => void fireEvent.click(button()));
    expect(button().getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button());
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => land());
    expect(button().dataset.state).toBe('done');
    expect(screen.getByRole('status').textContent).toBe('Saved');
    await act(async () => void vi.advanceTimersByTime(1700));
    expect(button().dataset.state).toBe('idle');
  });

  it('a refusal never ticks, says so, and can be tried again', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined);
    render(<Save run={run} />);
    await act(async () => void fireEvent.click(button()));
    expect(button().dataset.state).toBe('failed');
    expect(document.querySelector('[data-glyph="done"]')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('That did not go through');
    await act(async () => void fireEvent.click(button()));
    expect(button().dataset.state).toBe('done');
  });

  it('an act the person called off claims nothing', async () => {
    render(<Save run={() => false} />);
    await act(async () => void fireEvent.click(button()));
    expect(button().dataset.state).toBe('idle');
  });

  it('the shared Button shows the same states and keeps its name', () => {
    const click = vi.fn();
    const { rerender } = render(<Button onClick={click}>Send</Button>);
    expect(button().innerHTML).toBe('Send');
    rerender(<Button state="busy" onClick={click}>Send</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(click).not.toHaveBeenCalled();
    expect(button().getAttribute('aria-busy')).toBe('true');
  });
});

describe('Figure', () => {
  it('shows the true value from the first frame, and the way it went', () => {
    const { container, rerender } = render(<Figure value={4} />);
    const f = () => container.querySelector('.mdv-figure') as HTMLElement;
    expect(f().dataset.turn).toBeUndefined();
    rerender(<Figure value={7} />);
    expect(f().textContent).toBe('7');
    expect(f().dataset.turn).toBe('up');
    rerender(<Figure value={2} />);
    expect(f().textContent).toBe('2');
    expect(f().dataset.turn).toBe('down');
  });

  it('not read is a dash and turns nothing', () => {
    const { container, rerender } = render(<Figure value={4} />);
    rerender(<Figure value={null} />);
    expect(container.textContent).toBe('—');
    expect((container.firstChild as HTMLElement).dataset.turn).toBeUndefined();
  });
});

describe('Arriving', () => {
  it('waits in the shape of the list, then hands over', () => {
    const { container, rerender } = render(
      <Arriving ready={false} shape={<SkeletonRows rows={3} />}>
        <p>Read</p>
      </Arriving>,
    );
    expect(container.querySelectorAll('.mdv-sk__row')).toHaveLength(3);
    expect(screen.queryByText('Read')).toBeNull();
    rerender(
      <Arriving ready shape={<SkeletonRows rows={3} />}>
        <p>Read</p>
      </Arriving>,
    );
    expect(screen.getByText('Read')).toBeTruthy();
    expect(container.querySelector('.mdv-sk')).toBeNull();
  });
});
