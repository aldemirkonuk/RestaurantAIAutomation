/** A press on Receiving answers on the button, and a tick stands only for an answer. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PressAct } from './PressAct';
import { RcOutboxRail } from './RcOutboxRail';
import { useSettled } from './useSettled';
import type { FlushRecord, OutboxData } from './useReceivingNextData';

const at = '2026-09-28T18:00:00Z';

describe('PressAct', () => {
  it('is busy until the server answers, takes one press for one request, then ticks', async () => {
    let answer!: () => void;
    const run = vi.fn(() => new Promise<void>((r) => (answer = r)));
    render(<PressAct onAct={run} doneLabel="Saved">Save</PressAct>);
    const b = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(b);
    fireEvent.click(b);
    expect(run).toHaveBeenCalledTimes(1);
    expect(b).toHaveAttribute('data-state', 'busy');
    await act(async () => answer());
    expect(b).toHaveAttribute('data-state', 'done');
  });

  it('never ticks for a refusal, and can be pressed again', async () => {
    const run = vi.fn().mockRejectedValue(new Error('no'));
    render(<PressAct onAct={run}>Save</PressAct>);
    const b = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(b);
    await waitFor(() => expect(b).toHaveAttribute('data-state', 'failed'));
    fireEvent.click(b);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  });
});

describe('Sync now', () => {
  const press = async (did: FlushRecord | null) => {
    const data: OutboxData = {
      queued: [], drops: [], lastFlush: { attempted: true, sent: 0, failed: 1, at }, online: true,
      dismissDrop: vi.fn(), flushNow: vi.fn().mockResolvedValue(did), resend: vi.fn(), discard: vi.fn(),
    };
    render(<RcOutboxRail data={data} />);
    const b = screen.getByRole('button', { name: 'Sync now' });
    await act(async () => void fireEvent.click(b));
    return b.getAttribute('data-state');
  };
  it('ticks for a pass that ran and left nothing', async () => {
    expect(await press({ attempted: true, sent: 1, failed: 0, at })).toBe('done');
  });
  it('is refused when a count is still on the phone', async () => {
    expect(await press({ attempted: true, sent: 0, failed: 1, at })).toBe('failed');
  });
  it('is refused when nothing was tried', async () => {
    expect(await press({ attempted: false, reason: 'offline', at })).toBe('failed');
  });
  it('claims nothing when another pass was already out', async () => {
    expect(await press(null)).toBe('idle');
  });
});

describe('useSettled', () => {
  afterEach(() => vi.useRealTimers());
  const Probe = ({ ready }: { ready: boolean }) => <p>{useSettled(ready) ? 'shown' : 'held'}</p>;
  it('waits for the read, but never for longer than its cap', () => {
    vi.useFakeTimers();
    render(<Probe ready={false} />);
    expect(screen.getByText('held')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(600));
    expect(screen.getByText('shown')).toBeInTheDocument();
  });
  it('stays shown while a later read is out', () => {
    const { rerender } = render(<Probe ready />);
    rerender(<Probe ready={false} />);
    expect(screen.getByText('shown')).toBeInTheDocument();
  });
});
