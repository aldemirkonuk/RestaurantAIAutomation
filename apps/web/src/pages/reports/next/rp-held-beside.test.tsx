/**
 * "Lay beside" on a cutting held from the reader (r115 reports-7, WALK-reports-r114 finding 11).
 * A staff reader's till full screen says one sentence, so it offers no Lay beside. A pane a
 * shared link already laid is still shown (the other cutting is readable), and the select
 * stays while it is open so it can be taken off. A readable cutting keeps offering a held one
 * beside it: that pane says the sentence (rp-beside.ts, the r113 g5 call), and is untouched.
 * [REVERT-FAILS] marks the cases the named mutant fails.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import Cutting from './Cutting';
import { CATALOGUE } from './rp-catalogue';
import { heldBackFailure } from './rp-format';
import { ANALYSIS_IDS, type AnalysisId } from './rp-sheet';
import type { ArrangeApi } from './rp-arrange';
import type { Register } from './useReportsNextData';

const noop = vi.fn();
const arrange: ArrangeApi = {
  ...{ picked: null, origin: null, message: '', cols: 12, keyDown: () => noop },
  ...{ pickUp: noop, place: noop, cancel: noop, nudge: noop, resize: noop },
};
const reg = (data: unknown, loading = false): Register<unknown> => ({ data, loading, failure: null, refetch: vi.fn() });
const heldBack = (): Register<unknown> => ({
  data: undefined,
  loading: false,
  failure: heldBackFailure(['owner', 'manager'], 'staff'),
  refetch: vi.fn(),
});
const WITHHELD = CATALOGUE.till.select({
  ...{ restaurantId: 'r1', from: null, to: null, days: 30, timezone: null, zoneUnset: false },
  ...{ posConnected: true, salesWithheld: true, revenue: null, checkCount: null, dailySeries: null, consumption: null },
});
const ORDER: AnalysisId[] = ['till', 'week', 'seats'];
const titleOf = (id: AnalysisId) => CATALOGUE[id].title;

function Probe() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}`}</output>;
}

function paint(entries: string[], till: Register<unknown>) {
  const registers: Record<string, Register<unknown>> = { till, week: reg(undefined, true), seats: reg(undefined, true) };
  render(
    <MemoryRouter initialEntries={entries}>
      {ORDER.map((id) => (
        <Cutting
          key={id}
          id={id}
          graph={CATALOGUE[id].graphs[0] ?? 'table'}
          register={registers[id]}
          ctx={{ days: 30 }}
          arranging={false}
          swapOptions={ANALYSIS_IDS.map((i) => ({ id: i, taken: false }))}
          arrange={arrange}
          onGraph={vi.fn()}
          onSwap={vi.fn()}
          onRemove={vi.fn()}
          onDays={vi.fn()}
          flatOrder={ORDER}
        />
      ))}
      <Probe />
    </MemoryRouter>,
  );
}

const dialog = () => screen.getByRole('dialog');
const besideSelect = () => within(dialog()).queryByRole('combobox', { name: `Lay beside ${titleOf('till')}` });

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('Lay beside on a held till', () => {
  it.each([
    ['held back (never asked)', heldBack],
    ['answered salesWithheld', () => reg(WITHHELD)],
  ])('[REVERT-FAILS] %s: full screen offers no Lay beside', (_, till) => {
    paint(['/reports'], till());
    fireEvent.click(screen.getByRole('button', { name: `Show ${titleOf('till')} full screen` }));
    expect(besideSelect()).toBeNull();
    expect(within(dialog()).queryByText('Lay beside')).toBeNull();
  });

  it('[REVERT-FAILS] a link that laid a pane is honoured, and the select stays so Nothing takes it off', () => {
    paint(['/reports?flat=till&beside=week'], heldBack());
    expect(within(dialog()).getByRole('region', { name: `Beside: ${titleOf('week')}` })).toBeInTheDocument();
    // Not dropped as "not on this sheet": the cutting is on the sheet.
    expect(dialog().textContent).not.toMatch(/not on this sheet/);
    const select = besideSelect();
    expect(select).not.toBeNull();
    fireEvent.change(select!, { target: { value: '' } });
    expect(screen.getByTestId('where').textContent).toBe('/reports?flat=till');
    expect(within(dialog()).queryByRole('region', { name: /^Beside: / })).toBeNull();
    expect(besideSelect()).toBeNull();
  });

  it('a readable till still offers Lay beside (control)', () => {
    paint(['/reports'], reg(undefined, true));
    fireEvent.click(screen.getByRole('button', { name: `Show ${titleOf('till')} full screen` }));
    expect(besideSelect()).not.toBeNull();
  });

  it('a readable cutting still offers the held till beside it (the r113 g5 call is kept)', () => {
    paint(['/reports'], heldBack());
    fireEvent.click(screen.getByRole('button', { name: `Show ${titleOf('week')} full screen` }));
    const select = within(dialog()).getByRole('combobox', { name: `Lay beside ${titleOf('week')}` });
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.textContent)).toContain(titleOf('till'));
  });
});
