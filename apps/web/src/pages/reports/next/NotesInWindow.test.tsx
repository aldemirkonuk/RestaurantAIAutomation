/**
 * "Notes in this window" (r115 reports-g4): full screen lists the till's day
 * notes; a row walks the chart's own hover detail to its day; the link opens
 * the calendar on the window's last day. The card carries no list.
 */
import { cloneElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('recharts', async () => ({
  ...(await vi.importActual<typeof import('recharts')>('recharts')),
  ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 800, height: 320 } as never),
}));

import Cutting from './Cutting';
import { daysBetween, till } from './rp-registers-trade';
import type { DayNotesRead } from './rp-day-notes';
import type { GraphType } from './rp-sheet';

const span = daysBetween('2026-10-29', '2026-11-27');
const READ = till.select({
  posConnected: true, from: span[0], to: span[29], days: 30, timezone: 'America/Detroit', zoneUnset: false,
  revenue: 1, checkCount: 1, pricedCheckCount: 1,
  dailySeries: span.map((date, i) => ({ date, revenue: 100 + i, checks: 4, pricedChecks: 4 })),
});
const note = (id: string, businessDate: string, body: string) => ({
  id, businessDate, docType: 'call_log' as const, body, authorName: 'Ayla', createdAt: `${businessDate}T10:00:00Z`,
});
const NOTES = [note('a', '2026-11-03', 'Rain all night'), note('b', '2026-11-06', 'Wedding upstairs')];

const draw = (dayNotes: DayNotesRead, { graph = 'bars' as GraphType, flat = true, weekdays = null as number[] | null } = {}) =>
  render(
    <MemoryRouter initialEntries={[flat ? '/reports?flat=till' : '/reports']}>
      <Cutting
        id="till"
        graph={graph}
        register={{ data: READ, loading: false, failure: null, refetch: () => {} } as never}
        ctx={{ days: 30, currency: 'USD', grain: 'day', weekdays, dayNotes }}
        arranging={false}
        swapOptions={[]}
        arrange={{ picked: null } as never}
        onGraph={() => {}}
        onSwap={() => {}}
        onRemove={() => {}}
        onDays={() => {}}
      />
    </MemoryRouter>,
  );
const list = () => screen.findByRole('region', { name: 'Notes in this window' });

afterEach(cleanup);

describe('notes in this window', () => {
  let boxes: { mockRestore: () => void };
  afterEach(() => boxes.mockRestore());
  beforeEach(() => {
    // jsdom lays nothing out: a tick is where its own x1 says, the chart is 320 tall at 0,0, every other box is empty.
    const zero = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) };
    boxes = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.matches('.rp-note-tick') ? { ...zero, left: Number(this.getAttribute('x1')) } : this.matches('.recharts-wrapper') ? { ...zero, height: 320 } : zero;
    });
  });

  it('[REVERT-FAILS] each row walks the tip to its own day', async () => {
    draw(NOTES);
    const region = await list();
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(dialog.querySelectorAll('.rp-note-tick')).toHaveLength(2));
    fireEvent.click(within(region).getByRole('button', { name: /Wedding upstairs/ }));
    await waitFor(() => expect(dialog.querySelector('.rp-tip')!.textContent).toMatch(/^Nov 6.*Wedding upstairs/));
    fireEvent.click(within(region).getByRole('button', { name: /Rain all night/ }));
    await waitFor(() => expect(dialog.querySelector('.rp-tip')!.textContent).toMatch(/^Nov 3.*Rain all night/));
  });

  it('[REVERT-FAILS] a day whose tick is not on the drawing is said, never a dead press', async () => {
    draw(NOTES);
    const region = await list();
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(dialog.querySelectorAll('.rp-note-tick')).toHaveLength(2));
    dialog.querySelectorAll('.rp-note-tick').forEach((t) => ((t as SVGElement).dataset.at = 'elsewhere'));
    fireEvent.click(within(region).getByRole('button', { name: /Rain all night/ }));
    expect(within(region).getByRole('status')).toHaveTextContent('Nov 3 is not on this drawing.');
  });

  it('[REVERT-FAILS] a filtered-out day, and a table, list the note without a press that goes nowhere', async () => {
    const { unmount } = draw(NOTES, { weekdays: [4] });
    const filtered = await list();
    expect(within(filtered).getAllByRole('button')).toHaveLength(1);
    expect(filtered).toHaveTextContent('Rain all night');
    unmount();
    draw(NOTES, { graph: 'table' });
    const table = await list();
    expect(within(table).queryByRole('button')).toBeNull();
    expect(table).toHaveTextContent('Wedding upstairs');
  });

  it('[REVERT-FAILS] the link opens the calendar on the window’s last day, with no notes too', async () => {
    draw([]);
    const region = await list();
    expect(region).toHaveTextContent('No day note was written in this window.');
    expect(within(region).getByRole('link', { name: 'Write one in the calendar' })).toHaveAttribute('href', '/calendar?date=2026-11-27');
  });

  it('[REVERT-FAILS] no list on the card, nor for a read that is out or failed', () => {
    for (const [notes, flat] of [[NOTES, false], [null, true], ['unread', true]] as Array<[DayNotesRead, boolean]>) {
      const { unmount } = draw(notes, { flat });
      expect(screen.queryByRole('region', { name: 'Notes in this window' })).toBeNull();
      unmount();
    }
  });
});
