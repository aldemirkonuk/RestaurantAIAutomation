/**
 * V lays the focused or last-hovered cutting full screen and V again leaves (r112 g6;
 * Grafana's panel `v`). The page is rendered with a small stub of its data layer;
 * ReportsNext.test.tsx owns the page's own contract.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { CATALOGUE } from './rp-catalogue';
import { DataTermsAcceptSheet } from '@/components/settings/DataTermsAcceptSheet';

const terms = vi.hoisted(() => ({
  accept: vi.fn(async () => ({ accepted: true, version: 1, switchTurnedOn: true, audited: true, auditReason: null })),
}));
vi.mock('@/services/api/dataTerms', () => ({
  issueDataTermsSealChallenge: async () => 'terms-seal-token',
  acceptDataTerms: () => terms.accept(),
}));
vi.mock('@/hooks/queries/useDataTerms', () => ({ useInvalidateDataTerms: () => async () => {} }));

const hook = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./useReportsNextData', async () => {
  const actual = await vi.importActual<typeof import('./useReportsNextData')>('./useReportsNextData');
  return { ...actual, useReportsNextData: () => hook.current };
});
import ReportsNext from './ReportsNext';
import { CommandProvider } from '@/components/command/CommandProvider';

vi.mock('@/components/command/LazyCommandPalette', () => ({
  LazyCommandPalette: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Command palette" /> : null),
}));
vi.mock('@/components/command/RecentlyViewed', () => ({ RecentlyViewed: () => null }));

const ok = <T,>(data: T) => ({ data, loading: false, failure: null, refetch: vi.fn() });
const TILL = {
  posConnected: true,
  revenue: 4210,
  checkCount: 96,
  from: '2026-08-03',
  to: '2026-09-01',
  days: 30,
  dailySeries: [
    { date: '2026-08-04', revenue: 310 },
    { date: '2026-08-11', revenue: 480 },
  ],
};
const desk = { canWrite: true, readOnlyReason: null, busy: null, error: null, clearError: vi.fn(), scenarios: { loading: false, failure: null } };
const exportDesk = { canExport: false, readOnlyReason: null, exports: [], total: 0, loading: false, listFailure: null, refetch: vi.fn() };

function stub(ids: string[]) {
  return {
    restaurantId: 'r1',
    goalsDesk: desk,
    exportDesk,
    // The integ tree's reading register is the rows themselves (ReadingRow[]), as ReportsNext.test stubs it.
    reading: ok([]),
    registers: {
      reading: ok([]),
      till: ok(TILL),
      week: ok({
        weekdayProfile: [{ day: 'Monday', mean: 2, stdev: 1, n: 12 }, { day: 'Friday', mean: 6, stdev: 2, n: 12 }],
        bestDay: 'Friday',
        worstDay: 'Monday',
        tie: false,
        trendPerDayPct: -0.004,
        basis: { weekday: 'mean units per weekday over 90d', extremes: 'single weekdays' },
      }),
    } as Record<string, unknown>,
    tillDays: 30,
    setTillDays: vi.fn(),
    sheet: {
      cuttings: ids.map((id, i) => ({ id, slot: { x: (i % 2) * 6, y: Math.floor(i / 2) * 4, w: 6, h: 4 }, graph: CATALOGUE[id as 'till'].graphs[0] ?? 'table' })),
    },
    saveSheet: vi.fn(() => Promise.resolve()),
    sheetKnown: true,
    currency: { state: 'stated', code: 'USD' },
    sheetUnread: null,
    sheetStale: null,
    refetchAll: vi.fn(),
  };
}

/** Where the page is; the sheet view every test here opens on is left out. */
function Probe() {
  const loc = useLocation();
  const type = useNavigationType();
  return <output data-testid="where">{`${type} ${loc.pathname}${loc.search.replace(/view=sheet&?/, '').replace(/^\?$/, '')}`}</output>;
}
const where = () => screen.getByTestId('where').textContent;
const paint = (ids = ['till', 'week']) => {
  hook.current = stub(ids);
  return render(
    <MemoryRouter initialEntries={['/reports?view=sheet']}>
      <ReportsNext />
      <Probe />
    </MemoryRouter>,
  );
};
const opener = (t: string) => screen.getByRole('button', { name: `Show ${t} full screen` });
const section = (t: string) => screen.getByRole('region', { name: t });
const press = (target: Element | Document, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(target, { key: 'v', ...init });

beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('pointer: fine'), media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('V: a cutting full screen', () => {
  it('[REVERT-FAILS] V on a focused till pushes ?flat=till with the rpFlat state; the link says V', () => {
    paint();
    const b = opener('Through the till');
    expect(b).toHaveAttribute('aria-keyshortcuts', 'v');
    expect(b.getAttribute('title')).toBe('Show Through the till full screen (V)');
    b.focus();
    press(b);
    expect(where()).toBe('PUSH /reports?flat=till');
    expect(screen.getByRole('dialog', { name: 'Through the till' })).toBeInTheDocument();
  });

  it('[REVERT-FAILS] focus within a cutting wins over the last hover; with no focus, the last hover is the target', () => {
    paint();
    const till = section('Through the till');
    const week = section(CATALOGUE.week.title);
    act(() => {
      fireEvent(till, new Event('pointerenter'));
    });
    press(document.body);
    expect(where()).toBe('PUSH /reports?flat=till');
    cleanup();
    paint();
    fireEvent(section(CATALOGUE.week.title), new Event('pointerenter'));
    fireEvent(section('Through the till'), new Event('pointerenter'));
    const b = opener(CATALOGUE.week.title);
    b.focus();
    press(b);
    expect(where()).toBe('PUSH /reports?flat=week');
    expect(week).toBeDefined();
  });

  it('[REVERT-FAILS] a coarse pointer does not set a hover target', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
    paint();
    fireEvent(section('Through the till'), new Event('pointerenter'));
    press(document.body);
    expect(where()).toBe('POP /reports');
  });

  it('[REVERT-FAILS] ignored in a field, with a modifier, while arranging, and with nothing targeted', () => {
    paint();
    fireEvent(section('Through the till'), new Event('pointerenter'));
    const field = document.createElement('input');
    document.body.appendChild(field);
    press(field);
    const ce = document.createElement('div');
    ce.setAttribute('contenteditable', 'true');
    document.body.appendChild(ce);
    press(ce);
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) press(document.body, mod);
    expect(where()).toBe('POP /reports');
    fireEvent.click(screen.getByText('Arrange the sheet'));
    press(document.body);
    expect(where()).toBe('POP /reports');
    cleanup();
    paint();
    press(document.body); // nothing focused or hovered
    expect(where()).toBe('POP /reports');
  });

  it('[REVERT-FAILS] a cutting with no full-screen button (the writing desk) is left alone', () => {
    paint(['writing']);
    expect(screen.queryByRole('button', { name: /full screen/ })).toBeNull();
    fireEvent(screen.getByRole('region', { name: CATALOGUE.writing.title }), new Event('pointerenter'));
    press(document.body);
    expect(where()).toBe('POP /reports');
  });

  it('[REVERT-FAILS] V in the Ask-the-book input does nothing', () => {
    paint();
    fireEvent(section('Through the till'), new Event('pointerenter'));
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    const input = screen.getAllByRole('textbox')[0];
    input.focus();
    press(input);
    expect(where()).toBe('POP /reports');
  });

  it('[REVERT-FAILS] V in the flat view closes it by the Back path and focus returns to the opener; not from a select', async () => {
    paint();
    const b = opener('Through the till');
    b.focus();
    press(b);
    const dialog = screen.getByRole('dialog', { name: 'Through the till' });
    press(within(dialog).getByRole('combobox', { name: 'Draw Through the till as' }));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    press(document.activeElement ?? dialog, { ctrlKey: true });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    await act(async () => {
      press(dialog);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(where()).toBe('POP /reports'); // one history step back, not a second entry
    expect(opener('Through the till')).toHaveFocus();
  });
});

describe('⌘K on /reports is the house palette (r113 g6)', () => {
  const paintInHouse = () => {
    hook.current = stub(['till', 'week']);
    return render(
      <MemoryRouter initialEntries={['/reports?view=sheet']}>
        <CommandProvider>
          <ReportsNext />
        </CommandProvider>
      </MemoryRouter>,
    );
  };

  it('[REVERT-FAILS] the button says Ask the book and carries no key the page cannot answer to', () => {
    paintInHouse();
    const b = screen.getByRole('button', { name: 'Ask the book' });
    expect(b.textContent).not.toMatch(/⌘|Ctrl/);
    expect(b.getAttribute('aria-keyshortcuts')).toBeNull();
  });

  it('[REVERT-FAILS] inside a CommandProvider, ⌘K opens the global palette and never Ask the book', () => {
    paintInHouse();
    // A real key lands on the body, where the provider's window capture listener takes it.
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Ask the book' })).toBeNull();
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
    // At the window itself the capture and bubble listeners both run: the page must keep none of its own.
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Ask the book' })).toBeNull();
  });

  it('[REVERT-FAILS] the button still opens Ask the book', () => {
    paintInHouse();
    fireEvent.click(screen.getByRole('button', { name: 'Ask the book' }));
    expect(screen.getByRole('dialog', { name: 'Ask the book' })).toBeInTheDocument();
  });
});

// r114 reports-8: the sign-in gate puts a non-dismissable terms sheet on the overlay stack over /reports.
// V (and D, inside full screen) must do nothing under it, must not accept it, and must work once it is accepted.
describe('V and D with the data-terms sheet over the page (owner, first visit)', () => {
  const READOUT = {
    readable: true,
    reason: null,
    version: 1,
    digest: 'a'.repeat(64),
    statements: [{ key: 'responsibility', kind: 'term', text: 'The house remains responsible for its own records.', evidence: [] }],
    subprocessors: [],
    changedSince: {},
    acceptance: null,
    current: false,
    jev: { enabled: false, effective: false, pausedBecause: null },
  };
  function GatedPage() {
    const [accepted, setAccepted] = useState(false);
    return (
      <>
        <ReportsNext />
        {!accepted && (
          <DataTermsAcceptSheet
            readout={READOUT as never}
            dismissable={false}
            onClose={() => {}}
            onAccepted={() => setAccepted(true)}
          />
        )}
        <Probe />
      </>
    );
  }
  const holdAccept = () => {
    const btn = screen.getByRole('button', { name: /hold to accept/i });
    fireEvent.keyDown(btn, { key: 'Enter' });
    fireEvent.keyDown(btn, { key: 'Enter' });
  };

  it('[REVERT-FAILS] V does nothing while the sheet is up, then opens full screen once it is accepted, and D works inside', async () => {
    hook.current = stub(['till', 'week']);
    terms.accept.mockClear();
    render(
      <MemoryRouter initialEntries={['/reports?view=sheet']}>
        <GatedPage />
      </MemoryRouter>,
    );
    // A target exists (the last hover), so only the overlay stack can be what stops V: the sheet keeps focus.
    fireEvent(section('Through the till'), new Event('pointerenter'));
    press(document.body);
    expect(where()).toBe('POP /reports');
    // V did not accept the terms, and the sheet is still the one thing in front.
    expect(terms.accept).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /hold to accept/i })).toBeInTheDocument();

    holdAccept();
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /hold to accept/i })).toBeNull());
    expect(terms.accept).toHaveBeenCalledTimes(1);

    press(document.body);
    expect(where()).toBe('PUSH /reports?flat=till');
    const dialog = screen.getByRole('dialog', { name: 'Through the till' });
    fireEvent.keyDown(dialog, { key: 'd' });
    expect(where()).toMatch(/only=drawing/);
    fireEvent.keyDown(dialog, { key: 'v' });
    expect(screen.queryByRole('dialog', { name: 'Through the till' })).toBeNull();
  });
});
