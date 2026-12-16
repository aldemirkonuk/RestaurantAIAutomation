/**
 * Lay two cuttings beside each other in full screen (r113 g5, `&beside=<id>`).
 * Three cuttings on a sheet in a MemoryRouter, as CuttingFlat.test.tsx paints
 * them; a probe reads the URL back.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import Cutting from './Cutting';
import { flatShareUrl } from './CuttingFlat';
import { CATALOGUE } from './rp-catalogue';
import { ANALYSIS_IDS, type AnalysisId } from './rp-sheet';
import type { ArrangeApi } from './rp-arrange';
import type { Register } from './useReportsNextData';

const noop = vi.fn();
const arrange: ArrangeApi = {
  ...{ picked: null, origin: null, message: '', cols: 12, keyDown: () => noop },
  ...{ pickUp: noop, place: noop, cancel: noop, nudge: noop, resize: noop },
};
const swapOptions = ANALYSIS_IDS.map((id) => ({ id, taken: false }));
const reg = (data: unknown, loading = false): Register<unknown> => ({ data, loading, failure: null, refetch: vi.fn() });
const TILL = CATALOGUE.till.select({
  posConnected: true,
  revenue: 4210,
  checkCount: 96,
  from: '2026-08-03',
  to: '2026-09-01',
  days: 30,
  timezone: 'Europe/Istanbul',
  dailySeries: [
    { date: '2026-08-04', revenue: 310 },
    { date: '2026-08-11', revenue: 480 },
  ],
});
const WITHHELD = CATALOGUE.till.select({
  ...{ restaurantId: 'r1', from: null, to: null, days: 30, timezone: null, zoneUnset: false },
  ...{ posConnected: true, salesWithheld: true, revenue: null, checkCount: null, dailySeries: null, consumption: null },
});
const ORDER: AnalysisId[] = ['till', 'week', 'seats'];

function Probe() {
  const loc = useLocation();
  return <output data-testid="where" data-nav={useNavigationType()}>{`${loc.pathname}${loc.search}`}</output>;
}

function paint(entries: string[], regs: Partial<Record<AnalysisId, Register<unknown>>> = {}) {
  const registers: Record<string, Register<unknown>> = { till: reg(TILL), week: reg(undefined, true), seats: reg(undefined, true), ...regs };
  render(
    <MemoryRouter initialEntries={entries}>
      {ORDER.map((id) => (
        <Cutting
          key={id}
          id={id}
          graph={id === 'till' ? 'table' : (CATALOGUE[id].graphs[0] ?? 'table')}
          register={registers[id]}
          ctx={{ days: 30 }}
          arranging={false}
          swapOptions={swapOptions}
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
  return registers;
}

const where = () => screen.getByTestId('where').textContent;
const titleOf = (id: AnalysisId) => CATALOGUE[id].title;
const dialog = () => screen.getByRole('dialog');
const pane = () => within(dialog()).getByRole('region', { name: /^Beside: / });

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('Lay beside (r113 g5)', () => {
  it('the select writes &beside with replace, Copy link carries it, and Nothing takes it away', () => {
    paint(['/reports']);
    fireEvent.click(screen.getByRole('button', { name: `Show ${titleOf('week')} full screen` }));
    const select = within(dialog()).getByRole('combobox', { name: `Lay beside ${titleOf('week')}` });
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
      'Nothing',
      titleOf('till'),
      titleOf('seats'),
    ]);
    fireEvent.change(select, { target: { value: 'till' } });
    expect(where()).toBe('/reports?flat=week&beside=till');
    expect(pane()).toHaveAccessibleName(`Beside: ${titleOf('till')}`);
    expect(flatShareUrl('https://x.test', '?flat=week&beside=till&house=9')).toBe(
      'https://x.test/reports?flat=week&beside=till',
    );
    fireEvent.change(select, { target: { value: '' } });
    expect(where()).toBe('/reports?flat=week');
    expect(within(dialog()).queryByRole('region', { name: /^Beside: / })).toBeNull();
    // Replaced, never pushed, and the opener's marker kept: Back still leaves full screen in one press.
    fireEvent.change(select, { target: { value: 'seats' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Back to the sheet' }));
    expect(where()).toBe('/reports');
    expect(screen.getByTestId('where')).toHaveAttribute('data-nav', 'POP');
  });

  it("a cold link opens both, and the pane is the card's own body over the same register, with no read of its own", () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const regs = paint(['/reports?flat=week&beside=till']);
    const p = pane();
    expect(within(p).getByRole('heading', { name: titleOf('till') })).toBeInTheDocument();
    expect(p.querySelector('.rp-flat__slot')).not.toBeNull();
    expect(within(p).getByText(/^Takings of checks that were not voided, between 2026-08-03 and 2026-09-01/)).toBeInTheDocument();
    expect(regs.till!.refetch).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('a withheld till beside the room says there what it says on the card', () => {
    paint(['/reports?flat=seats&beside=till'], { till: reg(WITHHELD) });
    expect(within(pane()).getByText(/^The till register is written for owners and managers\./)).toBeInTheDocument();
  });

  it('stepping onto the cutting beside drops it; stepping elsewhere keeps it', () => {
    paint(['/reports?flat=week&beside=till']);
    fireEvent.click(within(dialog()).getByRole('button', { name: `Next: ${titleOf('seats')}` }));
    expect(where()).toBe('/reports?flat=seats&beside=till');
    fireEvent.click(within(dialog()).getByRole('button', { name: `Previous: ${titleOf('week')}` }));
    fireEvent.click(within(dialog()).getByRole('button', { name: `Previous: ${titleOf('till')}` }));
    expect(where()).toBe('/reports?flat=till');
    expect(within(dialog()).queryByRole('region', { name: /^Beside: / })).toBeNull();
    expect(within(dialog()).queryByText(/^The link asked/)).toBeNull(); // dropped by the step, not refused
  });

  it('an id not on the sheet, or the open one, is dropped in place and said politely', () => {
    paint(['/reports?flat=week&beside=ledger']);
    expect(where()).toBe('/reports?flat=week');
    const said = within(dialog()).getByText(/^The link asked to lay /);
    expect(said).toHaveTextContent(
      `The link asked to lay ${titleOf('ledger')} beside ${titleOf('week')}. It is not on this sheet, so ${titleOf('week')} is shown alone.`,
    );
    expect(said).toHaveAttribute('aria-live', 'polite');
    cleanup();
    paint(['/reports?flat=week&beside=week']);
    expect(where()).toBe('/reports?flat=week');
    expect(within(dialog()).getByText(`The link asked to lay ${titleOf('week')} beside itself, so it is shown alone.`)).toBeInTheDocument();
  });

  it('focus runs head, then the main drawing, then the pane beside', () => {
    paint(['/reports?flat=week&beside=till']);
    const d = dialog();
    const select = within(d).getByRole('combobox', { name: `Lay beside ${titleOf('week')}` });
    const main = d.querySelector('.rp-flat__body:not(.rp-flat__beside)') as HTMLElement;
    const besideButton = within(pane()).getAllByRole('button')[0];
    const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(select, main)).toBe(true);
    expect(follows(main, pane())).toBe(true);
    expect(follows(main, besideButton)).toBe(true);
    expect(d.querySelectorAll('[tabindex]:not([tabindex="-1"]):not([tabindex="0"])')).toHaveLength(0);
  });

  it('Tab from the last stop in the pane wraps to Back; closing a cold link drops beside with flat', () => {
    paint(['/reports?flat=week&beside=till']);
    const stops = within(pane()).getAllByRole('button');
    stops[stops.length - 1].focus();
    fireEvent.keyDown(stops[stops.length - 1], { key: 'Tab' });
    expect(within(dialog()).getByRole('button', { name: 'Back to the sheet' })).toHaveFocus();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Back to the sheet' }));
    expect(where()).toBe('/reports');
  });
});
