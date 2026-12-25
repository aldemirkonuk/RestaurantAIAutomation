/** The door outbox folds to one line only when there is nothing at all to say about it. */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RcOutboxRail } from './RcOutboxRail';
import type { OutboxData } from './useReceivingNextData';

const at = '2026-09-28T18:00:00Z';
const mount = (over: Partial<OutboxData> = {}) =>
  render(
    <RcOutboxRail
      data={{ queued: [], drops: [], lastFlush: null, online: true, dismissDrop: vi.fn(), flushNow: vi.fn(), resend: vi.fn(), discard: vi.fn(), ...over }}
    />,
  );
const row = () => screen.queryByRole('button', { name: /On this device/ });

describe('the door outbox with nothing in it', () => {
  it.each([
    ['before the first sync', null],
    ['after a clean sync', { attempted: true, sent: 2, failed: 0, at } as const],
  ])('%s is one line that opens on the last sync and the button', (_name, lastFlush) => {
    mount({ lastFlush });
    expect(row()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    fireEvent.click(row()!);
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
  });

  it.each<[string, Partial<OutboxData>]>([
    ['the server could not be reached', { lastFlush: { attempted: false, reason: 'unreachable', at } }],
    ['a sync failed', { lastFlush: { attempted: true, sent: 0, failed: 1, at } }],
    ['the device is offline', { online: false }],
    ['the device could not be read', { queued: null }],
  ])('never folds when %s', (_name, over) => {
    mount(over);
    expect(row()).toBeNull();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
  });
});
