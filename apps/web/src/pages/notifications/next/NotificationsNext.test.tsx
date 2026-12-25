/**
 * NotificationsNext render contract:
 *
 *  - one list at a time: "Needs you" first, "Done", "Put off" and (owner,
 *    manager) "Prices" behind tabs, search and filters behind "Find";
 *  - a line says what, which register, how many repeats and how old; open, it
 *    carries every fact it holds and no others;
 *  - what the house drafted is dashed, says nothing was sent, and carries a
 *    human control;
 *  - a refused read and a broken read are told apart, neither renders as an
 *    empty inbox, and an unknown total is an em dash;
 *  - no emoji: a stored title that carries one renders clean.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Notification } from '@/services/api/notifications';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('./useNotificationsNextData', async () => {
  const real = await vi.importActual<typeof import('./useNotificationsNextData')>(
    './useNotificationsNextData',
  );
  return {
    ...real,
    POLL_MS: 10_000,
    BOOK_PAGE: 100,
    useNotificationsNextData: () => mockData.current,
  };
});

/**
 * The market-price box owns its own read. It is mocked to a settled, EMPTY
 * register here — which is the measured production truth
 * (`vendor_price_observations` holds no rows) — so the day-book's own
 * assertions are never answered by a stray price row, and the box's four
 * states get their own cases at the end of this file.
 */
const mockMarket = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
/**
 * The house role the page reads (merge train B5): the price boxes are an
 * owner's or a manager's, so every case below is a manager's page unless it
 * sets ROLE itself.
 */
const ROLE = vi.hoisted(() => ({ current: 'manager' as string | null }));
/** How many times each price box's own read hook ran (a mounted box reads). */
const PRICE_READS = vi.hoisted(() => ({ market: 0, index: 0, commodity: 0 }));
const HOUSE = vi.hoisted(() => ({ current: 'r1' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: HOUSE.current, activeRole: ROLE.current, user: null }),
}));

vi.mock('./useMarketPrice', () => ({
  MARKET_POLL_MS: 60_000,
  useMarketPrice: () => (PRICE_READS.market++, mockMarket.current),
}));

/**
 * The posted-price index is a SECOND register with its own read. Mocked to the
 * measured production answer (`GET /price-index/me` on 2026-09-04: no state
 * recorded on this house, so words and no lines) so the day-book's assertions
 * are never answered by an index line, and the box's own states are covered in
 * `MarketIndexPanel.test.tsx`.
 */
const mockIndex = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./useHouseIndex', () => ({
  INDEX_POLL_MS: 300_000,
  useHouseIndex: () => (PRICE_READS.index++, mockIndex.current),
}));

/**
 * The commodity index-series register is a THIRD read, over its own tables, and
 * it draws inside the same box (2026-09-05). Mocked to ready-and-empty here for
 * the reason above: the day-book's assertions must never be answered by a
 * commodity line. Its own contract is covered in
 * `MarketIndexPanel.commodity.test.tsx`.
 */
const mockCommodity = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./useHouseCommodity', () => ({
  COMMODITY_POLL_MS: 300_000,
  useHouseCommodity: () => (PRICE_READS.commodity++, mockCommodity.current),
}));

/**
 * The held low-stock queue is a FOURTH read (founder, 2026-09-26, round 8).
 * Mocked to ready-and-empty so the day-book's assertions are never answered by
 * a held wine; its own states are covered in `HeldBand.test.tsx`.
 */
const mockHeld = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./useHeldLowStock', () => ({
  HELD_POLL_MS: 60_000,
  useHeldLowStock: () => mockHeld.current,
}));

import NotificationsNext from './NotificationsNext';

function row(over: Partial<Notification>): Notification {
  return {
    id: 'n1',
    userId: 'u1',
    restaurantId: 'r1',
    type: 'inventory_low_stock',
    title: '3 wines dropped below par',
    message: 'The sweep found three wines under their par level.',
    status: 'unread',
    priority: 'high',
    metadata: {},
    timestamp: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    createdAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    ...over,
  } as Notification;
}

const spies = {
  markRead: vi.fn(),
  markUnread: vi.fn(),
  archive: vi.fn(),
  remove: vi.fn(),
  markAllRead: vi.fn(),
  snooze: vi.fn(),
  wake: vi.fn(),
  wakeAll: vi.fn(),
  setFilters: vi.fn(),
  setMonth: vi.fn(),
  refresh: vi.fn(),
  readFurtherBack: vi.fn(),
};

const EMPTY_MARKET = {
  state: 'ready',
  failure: null,
  items: [],
  scannedObservations: 0,
  scannedProducts: 0,
  skippedThin: 0,
  skippedNotBelow: 0,
  skippedMixedCurrency: 0,
  publicSiteItems: [],
  scannedComparisons: 0,
  skippedUnrecognisedClass: 0,
  windowDays: 30,
  minObservations: 3,
  refresh: vi.fn(),
};

const EMPTY_INDEX = {
  state: 'ready',
  failure: null,
  jurisdiction: null,
  requested: 'me',
  lines: [],
  sources: [],
  silence:
    'This house has no state recorded, so no jurisdiction can be scoped. Set the address in Settings to draw an index line.',
  refresh: vi.fn(),
};

function base(rows: Notification[]) {
  return {
    book: {
      register: { state: 'ready', rows },
      total: rows.length,
      hasMore: false,
      pages: 1,
    },
    stack: { items: rows, foldedById: {}, foldedCount: 0 },
    lastReadAt: new Date('2026-09-02T18:00:00'),
    refreshing: false,
    asleep: new Set<string>(),
    snoozes: [] as Array<{ id: string; until: number; seenAt: number; seenFolded: number }>,
    woke: [] as Array<{ id: string; reason: string }>,
    folds: {} as Record<string, { newestAt: number | null; winnerIsStale: boolean }>,
    days: [] as Array<Record<string, unknown>>,
    month: '2026-09',
    filters: { type: null, status: null, day: null },
    failureNote: null,
    ...spies,
  };
}

function draw() {
  return render(
    <MemoryRouter>
      <NotificationsNext />
    </MemoryRouter>,
  );
}

const openTab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));
const openLine = (title: string) => fireEvent.click(screen.getByText(title));
const openFind = () => fireEvent.click(screen.getByRole('button', { name: 'Find' }));
const openAbout = () => fireEvent.click(screen.getByRole('button', { name: 'About this page' }));
/** A price box, on its own tab. */
const prices = (name: string | RegExp) => {
  if (!screen.queryByRole('region', { name: 'Prices' })) openTab(/Prices/);
  return screen.getByRole('region', { name });
};

beforeEach(() => {
  ROLE.current = 'manager';
  HOUSE.current = 'r1';
  PRICE_READS.market = 0;
  PRICE_READS.index = 0;
  PRICE_READS.commodity = 0;
  Object.values(spies).forEach((s) => s.mockClear());
  mockData.current = base([]);
  mockMarket.current = { ...EMPTY_MARKET };
  mockIndex.current = { ...EMPTY_INDEX };
  mockHeld.current = {
    state: 'ready',
    view: {
      restaurant_id: 'r1',
      held: [],
      summary: { count: 0, critical: 0, oldest_held_at: null },
      digest: null,
    },
    refresh: vi.fn(),
  };
  // 'loading' on purpose: this file's assertions are about the POSTED-PRICE
  // register, and a commodity section in any other state renders a second
  // role="status" that `getByRole('status')` would find alongside the one the
  // assertion means. Its own states are covered in
  // `MarketIndexPanel.commodity.test.tsx`.
  mockCommodity.current = {
    state: 'loading',
    failure: null,
    jurisdiction: null,
    requested: null,
    series: [],
    fetchArmed: false,
    silence: 'No index series in this register speaks for this house.',
    noExposureRecorded: false,
    refresh: vi.fn(),
  };
});

describe('NotificationsNext — the day-book', () => {
  it('renders a line that needs a hand with the density the verdict asked for', () => {
    const r = row({
      metadata: { count: 3, criticalCount: 1, mode: 'instant' },
    });
    mockData.current = {
      ...base([r]),
      stack: { items: [r], foldedById: { n1: 4 }, foldedCount: 4 },
    };
    draw();

    expect(screen.getByText('1 line needs you.')).toBeInTheDocument();
    // its register, its folded duplicates, its age and that it is urgent
    const line = screen.getByRole('button', { name: /3 wines dropped below par/ });
    expect(line.textContent).toMatch(/Urgent · Stock · 3h ago · \+4 folded$/);
    // its own message is one tap away
    expect(screen.queryByText(/sweep found three wines/)).toBeNull();
    fireEvent.click(line);
    expect(screen.getByText(/sweep found three wines/)).toBeInTheDocument();
    // the page says how much of the book is on screen, and what folding hid
    expect(screen.getByText(/lines the register holds/)).toBeInTheDocument();
    expect(screen.getByText(/4 repeats folded/)).toBeInTheDocument();
  });

  it('expands a line into every fact it actually carries, and no others', () => {
    const r = row({
      metadata: {
        count: 3,
        wines: [
          { wineName: 'Rioja Reserva', currentStock: 2, threshold: 6 },
          { wineName: 'Chablis 1er' }, // no numbers on this one
        ],
      },
    });
    mockData.current = base([r]);
    draw();
    fireEvent.click(screen.getByText('3 wines dropped below par'));

    expect(screen.getByText('Below par')).toBeInTheDocument();
    expect(screen.getByText('Rioja Reserva')).toBeInTheDocument();
    // an absent stock figure is an em dash, never a zero
    const chablis = screen.getByText('Chablis 1er').closest('tr') as HTMLElement;
    expect(within(chablis).getAllByText('—')).toHaveLength(2);
    expect(within(chablis).queryByText('0')).not.toBeInTheDocument();
    // a fact the metadata does not hold is simply absent
    expect(screen.queryByText('Vendor')).not.toBeInTheDocument();
  });

  it('subdues a handled line: it leaves “Needs you” for “Done”', () => {
    const handled = row({ id: 'n2', status: 'read', title: 'Order delivered', type: 'order_delivered' });
    mockData.current = base([handled]);
    draw();

    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(within(needs).queryByText('Order delivered')).not.toBeInTheDocument();
    expect(screen.getByText(/New lines land here/)).toBeInTheDocument();

    openTab(/^Done\s*1$/);
    const ruled = screen.getByRole('region', { name: 'Done' });
    expect(within(ruled).getByText('Order delivered')).toBeInTheDocument();
  });

  it('marks a line done through the real endpoint, says so in its place, and offers the way back', () => {
    const after = row({ id: 'n2', title: 'Chablis is below par', timestamp: new Date().toISOString() });
    mockData.current = base([row({}), after]);
    const { rerender } = draw();
    openLine('3 wines dropped below par');
    fireEvent.click(screen.getByText('Mark done'));
    expect(spies.markRead).toHaveBeenCalledWith('n1');
    // Until the book answers, the line is still a line: nothing is claimed.
    expect(screen.queryByText('Done.')).toBeNull();

    mockData.current = base([row({ status: 'read' }), after]);
    rerender(
      <MemoryRouter>
        <NotificationsNext />
      </MemoryRouter>,
    );
    const items = within(screen.getByRole('region', { name: 'Needs you' })).getAllByRole('listitem', { hidden: true });
    const place = () => screen.getAllByRole('status').find((el) => /^Done\. /.test(el.textContent ?? ''))!;
    expect(place().textContent).toMatch(/^Done\. 3 wines dropped below par/);
    // It sits where the line was: above the one that was below it.
    expect(items.length).toBeGreaterThan(0);
    expect(
      place().compareDocumentPosition(screen.getByText('Chablis is below par')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(spies.markUnread).toHaveBeenCalledWith('n1');
  });

  it('puts urgent lines first, then the oldest', () => {
    const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    mockData.current = base([
      row({ id: 'a', title: 'old and calm', priority: 'medium', timestamp: at(50) }),
      row({ id: 'b', title: 'new and urgent', priority: 'critical', timestamp: at(1) }),
      row({ id: 'c', title: 'older and urgent', priority: 'high', timestamp: at(9) }),
    ]);
    const { container } = draw();
    expect([...container.querySelectorAll('.nt-row__name')].map((e) => e.textContent)).toEqual([
      'older and urgent',
      'new and urgent',
      'old and calm',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Start with the first' }));
    expect(screen.getByRole('button', { name: /older and urgent/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows seven lines first and the rest on request', () => {
    mockData.current = base(Array.from({ length: 10 }, (_, i) => row({ id: `n${i}`, title: `line ${i}` })));
    const { container } = draw();
    expect(container.querySelectorAll('.nt-row')).toHaveLength(7);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 10' }));
    expect(container.querySelectorAll('.nt-row')).toHaveLength(10);
  });

  describe('a line chosen in the bell', () => {
    const chosen = (id: string) => (
      <MemoryRouter initialEntries={[{ pathname: '/notifications', state: { selectedNotificationId: id } }]}>
        <NotificationsNext />
      </MemoryRouter>
    );
    const lines = (status = 'unread') =>
      Array.from({ length: 10 }, (_, i) =>
        row({ id: `n${i}`, title: `line ${i}`, status: i === 9 ? status : 'unread' } as Partial<Notification>),
      );

    it('is open and drawn when it lies past the first seven', () => {
      mockData.current = base(lines());
      render(chosen('n9'));
      expect(screen.getByRole('button', { name: /line 9/ })).toHaveAttribute('aria-expanded', 'true');
    });

    it('is followed to Done when the bell’s own mark lands, until a person touches the page', () => {
      mockData.current = base(lines());
      const { rerender } = render(chosen('n9'));
      mockData.current = base(lines('read'));
      rerender(chosen('n9'));
      expect(screen.getByRole('tab', { name: /^Done/ })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('button', { name: /line 9/ })).toHaveAttribute('aria-expanded', 'true');
      openTab(/^Needs you/);
      expect(screen.getByRole('tab', { name: /^Needs you/ })).toHaveAttribute('aria-selected', 'true');
    });

    it('stays put when the person marks it done here', () => {
      mockData.current = base(lines());
      const { rerender } = render(chosen('n9'));
      fireEvent.click(screen.getByText('Mark done'));
      mockData.current = base(lines('read'));
      rerender(chosen('n9'));
      expect(screen.getByRole('tab', { name: /^Needs you/ })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    });

    it('clears a filter that would hide it', () => {
      mockData.current = { ...base([]), filters: { type: 'order_delivered', status: null, day: null } };
      render(chosen('n9'));
      expect(spies.setFilters).toHaveBeenCalledWith({ type: null, status: null, day: null });
    });
  });

  it('does not say nothing needs you when a filter hides the lines', () => {
    mockData.current = { ...base([]), filters: { type: null, status: 'read', day: null } };
    draw();
    expect(screen.getByText('Nothing in this view needs you.')).toBeInTheDocument();
    expect(screen.getByText(/No open line matches/)).toBeInTheDocument();
    expect(screen.queryByText('Nothing needs you.')).toBeNull();
  });

  it('drops the last house’s Undo when the restaurant switches', () => {
    mockData.current = base([row({})]);
    const { rerender } = draw();
    openLine('3 wines dropped below par');
    fireEvent.click(screen.getByText('Mark done'));
    const again = () =>
      rerender(
        <MemoryRouter>
          <NotificationsNext />
        </MemoryRouter>,
      );
    mockData.current = base([row({ status: 'read' })]);
    again();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    HOUSE.current = 'r2';
    mockData.current = base([]);
    again();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('sends an owner of an empty book to read the menu, and staff nowhere', () => {
    ROLE.current = 'owner';
    const { unmount } = draw();
    expect(screen.getByRole('link', { name: 'Read your menu' })).toHaveAttribute('href', '/get-started');
    unmount();
    ROLE.current = 'staff';
    draw();
    expect(screen.queryByRole('link', { name: 'Read your menu' })).toBeNull();
  });

  it('marks what the house did on its own `--calm`, unsent, with a human control', () => {
    const draft = row({
      id: 'd1',
      type: 'draft_ready',
      title: 'A reply to Bodega Álvaro is drafted',
      message: 'They quoted a new price.',
      actionUrl: '/orders?draft=abc',
    });
    mockData.current = base([draft]);
    draw();

    const band = screen.getByRole('region', { name: 'What the house did on its own' });
    expect(within(band).getByText(/Drafted by the house · unsent/)).toBeInTheDocument();
    expect(within(band).getByText(/Nothing has gone to the vendor/)).toBeInTheDocument();
    expect(within(band).getByRole('link', { name: 'Read the draft' })).toBeInTheDocument();
    // and it is NOT sitting in the plain queue pretending to be a chore
    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(within(needs).queryByText(/drafted/i)).not.toBeInTheDocument();
  });

  it('no longer keeps a one-tap desk — the day-book holds lines, and says where the actions went', () => {
    mockData.current = base([
      row({ id: 'd1', type: 'draft_ready', title: 'A reply to Bodega Álvaro is drafted' }),
    ]);
    draw();

    // The desk that used to sit in the rail is gone from this page entirely.
    expect(screen.queryByRole('region', { name: 'Your one-tap actions' })).not.toBeInTheDocument();
    expect(screen.queryByText('Write a new one')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hold to mark it done' })).not.toBeInTheDocument();

    // And the band that used to hold house-raised actions points at their new home
    // rather than going quiet about them.
    const band = screen.getByRole('region', { name: 'What the house did on its own' });
    expect(within(band).getByRole('link', { name: 'Tasks are on the dashboard' })).toHaveAttribute('href', '/');
  });

  it('strips the producer’s emoji out of a stored title and draws the register’s own mark', () => {
    const r = row({
      // Exactly what production rows carry today (low-stock-alerts.service.ts:302
      // before the producers were cleaned): a row already written keeps its emoji
      // forever. Written as escapes so this directory's own emoji grep stays
      // clean — the string the component receives is byte-identical to the
      // stored one.
      title: '\u{1F6A8} 50 wines dropped below par',
      message: '\u26A0\uFE0F Just crossed below par: Rioja, Chablis',
      type: 'inventory_low_stock',
    });
    mockData.current = base([r]);
    const { container } = draw();

    expect(screen.getByText('50 wines dropped below par')).toBeInTheDocument();
    openLine('50 wines dropped below par');
    expect(screen.getByText('Just crossed below par: Rioja, Chablis')).toBeInTheDocument();
    // no emoji survives anywhere on the rendered page
    expect(container.textContent ?? '').not.toMatch(
      /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u,
    );
    // and the mark the emoji used to carry is drawn instead: on the line, on
    // the filter and in the tally, all three the SAME mark, because the map is
    // keyed by register and not by type.
    openFind();
    openAbout();
    expect(container.querySelector('.nt-row svg.lucide-boxes')).not.toBeNull();
    const marks = screen.getAllByText('Stock');
    expect(marks).toHaveLength(2);
    for (const el of marks) expect(el.querySelector('svg.lucide-boxes')).not.toBeNull();
  });

  it('says a broken read in words — an unread book is never an empty one', () => {
    mockData.current = {
      ...base([]),
      book: {
        register: {
          state: 'unreadable',
          failure: { status: 500, message: 'boom', forbidden: false },
        },
        total: null,
        hasMore: null,
        pages: 1,
      },
      stack: { items: [], foldedById: {}, foldedCount: 0 },
    };
    draw();

    expect(screen.getByRole('alert')).toHaveTextContent('could not be read');
    expect(screen.getByRole('alert')).toHaveTextContent('The book is unknown, not empty.');
    expect(screen.getByText('Not known: the book could not be read.')).toBeInTheDocument();
    expect(screen.queryByText(/Nothing needs you/)).not.toBeInTheDocument();
    expect(screen.queryByText(/open and empty/)).not.toBeInTheDocument();
    // and no band reports its own emptiness as a finding
    expect(screen.queryByText(/Nothing here/)).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Needs you/ }).textContent).toBe('Needs you—');
    expect(screen.getByText(/not because the house has been\s+idle/)).toBeInTheDocument();
    expect(screen.queryByText(/No drafted replies/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Try again'));
    expect(spies.refresh).toHaveBeenCalled();
  });

  it('tells a refusal apart from a breakage, and does not offer a pointless retry', () => {
    mockData.current = {
      ...base([]),
      book: {
        register: {
          state: 'unreadable',
          failure: { status: 403, message: 'Forbidden', forbidden: true },
        },
        total: null,
        hasMore: null,
        pages: 1,
      },
      stack: { items: [], foldedById: {}, foldedCount: 0 },
    };
    draw();

    expect(screen.getByRole('alert')).toHaveTextContent('refused this account');
    expect(screen.getByRole('alert')).toHaveTextContent('Retrying will not change that');
    expect(screen.queryByText('Try again')).not.toBeInTheDocument();
  });

  it('renders an em dash, not a zero, when the register will not say how big it is', () => {
    const r = row({});
    mockData.current = {
      ...base([r]),
      book: { register: { state: 'ready', rows: [r] }, total: null, hasMore: null, pages: 1 },
    };
    draw();
    openAbout();
    expect(screen.getByText(/Showing 1 of — lines the register holds/)).toBeInTheDocument();
  });

  it('says a sleeping line never left this browser, and when it is due back', () => {
    const r = row({});
    mockData.current = {
      ...base([r]),
      asleep: new Set(['n1']),
      snoozes: [{ id: 'n1', until: Date.now() + 90 * 60_000, seenAt: 0, seenFolded: 0 }],
    };
    draw();
    // it is NOT in the list that asks for a hand
    expect(screen.getByText('Nothing needs you.')).toBeInTheDocument();
    openTab(/^Put off\s*1$/);
    const band = screen.getByRole('region', { name: 'Put off for now' });
    expect(within(band).getByText(/in this browser only/)).toBeInTheDocument();
    expect(within(band).getByText(/another device still/)).toBeInTheDocument();
    // the deadline is drawn, not implied
    expect(within(band).getByText(/back in 1h 30m/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Bring them all back'));
    expect(spies.wakeAll).toHaveBeenCalled();
  });

  it('shows a skeleton while the first read is genuinely in flight, and claims nothing', () => {
    mockData.current = {
      ...base([]),
      book: { register: { state: 'loading' }, total: null, hasMore: null, pages: 1 },
      lastReadAt: null,
      stack: { items: [], foldedById: {}, foldedCount: 0 },
    };
    draw();
    expect(screen.getByText('Opening the book…')).toBeInTheDocument();
    expect(screen.queryByText(/Nothing needs you/)).not.toBeInTheDocument();
    expect(screen.queryByText(/open and empty/)).not.toBeInTheDocument();
    expect(screen.getByText(/not known yet/)).toBeInTheDocument();
  });

  it('states the live-read contract that keeps stacked digests fresh', () => {
    mockData.current = base([]);
    draw();
    expect(screen.getByText(/re-read every 10 seconds/)).toBeInTheDocument();
  });
});

/**
 * FOURTH PASS, 2026-09-03 — the founder asked for the competitor-lens
 * behaviours that leave us behind, and for the market-price box. Each case
 * below is one of them, and each is written so that removing the behaviour
 * fails it rather than merely changing a label.
 */
describe('NotificationsNext — what the inbox lens asked for', () => {
  const two = () => [
    row({ id: 'n1', title: 'Terra Nostra invoice is past its terms' }),
    row({ id: 'n2', title: 'Chablis 1er Cru Montmains is below par' }),
  ];

  it('walks the lines with j and k, and shows where the cursor is', () => {
    mockData.current = base(two());
    const { container } = draw();
    expect(container.querySelectorAll('[data-selected="true"]')).toHaveLength(0);

    fireEvent.keyDown(window, { key: 'j' });
    let selected = container.querySelectorAll('[data-selected="true"]');
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toMatch(/Terra Nostra/);

    fireEvent.keyDown(window, { key: 'j' });
    selected = container.querySelectorAll('[data-selected="true"]');
    expect(selected[0].textContent).toMatch(/Chablis/);

    fireEvent.keyDown(window, { key: 'k' });
    selected = container.querySelectorAll('[data-selected="true"]');
    expect(selected[0].textContent).toMatch(/Terra Nostra/);
  });

  it('marks a line done with e and puts it off with s — and binds nothing destructive', () => {
    mockData.current = base(two());
    draw();
    fireEvent.keyDown(window, { key: 'j' });

    fireEvent.keyDown(window, { key: 'e' });
    expect(spies.markRead).toHaveBeenCalledWith('n1');

    fireEvent.keyDown(window, { key: 's' });
    expect(spies.snooze).toHaveBeenCalledWith('n1', 60 * 60 * 1000);

    // The two irreversible ones are not reachable from the keyboard at all.
    fireEvent.keyDown(window, { key: 'd' });
    fireEvent.keyDown(window, { key: '#' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(spies.remove).not.toHaveBeenCalled();
    expect(spies.archive).not.toHaveBeenCalled();
  });

  it('does not fire a shortcut while the reader is typing in the search box', () => {
    mockData.current = base(two());
    draw();
    fireEvent.keyDown(window, { key: 'j' });

    openFind();
    const box = screen.getByPlaceholderText('Search what is on screen');
    fireEvent.keyDown(box, { key: 'e' });
    fireEvent.keyDown(box, { key: 's' });
    expect(spies.markRead).not.toHaveBeenCalled();
    expect(spies.snooze).not.toHaveBeenCalled();
  });

  it('narrows the lines on screen with the search box and says whose count that is', () => {
    mockData.current = base(two());
    draw();
    openFind();
    fireEvent.change(screen.getByPlaceholderText('Search what is on screen'), {
      target: { value: 'chablis' },
    });
    expect(screen.getByText('Chablis 1er Cru Montmains is below par')).toBeInTheDocument();
    expect(
      screen.queryByText('Terra Nostra invoice is past its terms'),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/of them match/)).toHaveTextContent('1 of them match');
    // and the register's own filters are named as the register's
    expect(screen.getByText(/About, status and the day are the register/)).toBeInTheDocument();
    expect(screen.getByText(/a word on a page nobody has read will/)).toBeInTheDocument();
    // Folding "Find" away does not hide that the list is narrowed.
    openFind();
    expect(screen.getByText('“chablis”')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(screen.getByText('Terra Nostra invoice is past its terms')).toBeInTheDocument();
  });

  it('keeps what is done out of the way without deleting it, and says how many there are', () => {
    const handled = row({ id: 'n3', status: 'read', title: 'Delivery arrived' });
    mockData.current = base([...two(), handled]);
    draw();
    expect(screen.queryByText('Delivery arrived')).toBeNull();
    openTab(/^Done\s*1$/);
    expect(screen.getByText('Delivery arrived')).toBeInTheDocument();
    expect(spies.remove).not.toHaveBeenCalled();
  });

  it('sends the day to the REGISTER, not to the browser', () => {
    mockData.current = {
      ...base(two()),
      days: [
        { key: '2026-09-02', onScreen: 3, open: 1, records: 'yes' },
        { key: '2026-09-03', onScreen: 2, open: 2, records: 'yes' },
      ],
    };
    draw();
    openFind();
    expect(screen.getByText(/the marks count only the lines on this/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByLabelText(/Wednesday 2 September — 3 lines on this screen, 1 still open/),
    );
    expect(spies.setFilters).toHaveBeenCalledWith({
      type: null,
      status: null,
      day: '2026-09-02',
    });
  });

  it('shares the house day strip — a month, a keyboard, and the hatch rule', () => {
    // `DayRail.tsx` is deleted; this page now renders
    // `components/mudavym/DayStrip.tsx`, which is where those behaviours are
    // asserted in full (`DayStrip.test.tsx`). What is asserted HERE is that
    // this page reaches them at all — it had no keyboard map of its own.
    mockData.current = {
      ...base(two()),
      days: [
        { key: '2026-09-02', onScreen: 0, open: 0, records: 'none' },
        { key: '2026-09-03', onScreen: 2, open: 2, records: 'yes' },
      ],
    };
    draw();
    openFind();
    expect(screen.getByTestId('mdv-ds-month')).toHaveTextContent('September 2026');
    // a whole month of cells, not a fortnight
    expect(screen.getAllByTestId('mdv-ds-day')).toHaveLength(30);
    const hatched = screen.getByLabelText(/Wednesday 2 September/);
    expect(hatched).toHaveAttribute('data-records', 'none');
    expect(hatched).toHaveAccessibleName(/not a zero, nothing was written/);
    // and the month is walkable
    fireEvent.click(screen.getByRole('button', { name: 'Show August 2026' }));
    expect(spies.setMonth).toHaveBeenCalledWith('2026-08');
  });

  it('prints the register’s own total for the day it is reading', () => {
    mockData.current = {
      ...base(two()),
      filters: { type: null, status: null, day: '2026-09-03' },
      book: { register: { state: 'ready', rows: two() }, total: 6, hasMore: false, pages: 1 },
    };
    draw();
    openFind();
    const rail = screen.getByRole('region', { name: 'By day' });
    // The whole sentence, not the digit on its own: a month of cells now
    // carries a "6" of its own, and asserting on a bare figure would pass on
    // the sixth of the month.
    const line = within(rail).getByText(/the register holds/).textContent ?? '';
    expect(line).toContain('Reading 2026-09-03');
    expect(line).toContain('the register holds 6 lines for that day');
  });

  it('shows a folded line’s NEWEST stamp when the surviving line is older', () => {
    const winner = row({
      id: 'n1',
      title: '50 wines dropped below par',
      timestamp: new Date(Date.now() - 6 * 3_600_000).toISOString(),
      createdAt: new Date(Date.now() - 6 * 3_600_000).toISOString(),
    });
    mockData.current = {
      ...base([winner]),
      stack: { items: [winner], foldedById: { n1: 44 }, foldedCount: 44 },
      folds: {
        n1: { newestAt: Date.now() - 40 * 60_000, winnerIsStale: true },
      },
    };
    draw();
    // the age of the NEWS on the line, and the line's own age inside it
    expect(screen.getByRole('button', { name: /40m ago/ })).toBeInTheDocument();
    openLine('50 wines dropped below par');
    expect(screen.getByText(/this line, the one with the highest count, is from/).textContent).toMatch(/6h ago\.$/);
  });
});

describe('NotificationsNext — the market-price box', () => {
  it('says the price register is empty rather than saying nothing is cheap', () => {
    mockData.current = base([]);
    draw();
    const box = prices('Cheaper than lately');
    expect(within(box).getByText(/holds no sightings at all/)).toBeInTheDocument();
    expect(within(box).queryByText(/Nothing is below its recent average/)).not.toBeInTheDocument();
    // the rule is printed in full, and the box's limits are stated
    expect(within(box).getByText(/not folded into its own average/)).toBeInTheDocument();
    expect(within(box).getByText(/never places an order/)).toBeInTheDocument();
    expect(
      within(box).getByText(/does not yet write a line in the book/),
    ).toBeInTheDocument();
  });

  it('says nothing is below average only when something was actually compared', () => {
    mockMarket.current = {
      ...EMPTY_MARKET,
      scannedObservations: 41,
      scannedProducts: 9,
      skippedThin: 6,
      skippedNotBelow: 3,
    };
    mockData.current = base([]);
    draw();
    const box = prices('Cheaper than lately');
    expect(within(box).getByText(/Nothing is below its recent average/)).toBeInTheDocument();
    expect(within(box).getByText(/41 sightings across/)).toBeInTheDocument();
    expect(within(box).queryByText(/holds no sightings at all/)).not.toBeInTheDocument();
  });

  it('draws a real drop with both prices, the count behind the average, and the source', () => {
    mockMarket.current = {
      ...EMPTY_MARKET,
      scannedObservations: 41,
      scannedProducts: 9,
      items: [
        {
          productKey: 'wine:1',
          productName: 'Etna Rosso Contrada Guardiola',
          currency: 'EUR',
          latestPrice: 19.4,
          latestAt: '2026-09-03T09:00:00.000Z',
          latestVendor: 'Terra Nostra',
          latestSource: 'quote',
          averagePrice: 24.25,
          averageOf: 5,
          absoluteBelow: 4.85,
          fractionBelow: 0.2,
        },
      ],
    };
    mockData.current = base([]);
    draw();
    const box = prices('Cheaper than lately');
    expect(within(box).getByText('Etna Rosso Contrada Guardiola')).toBeInTheDocument();
    expect(within(box).getByText('−20.0%')).toBeInTheDocument();
    expect(within(box).getByText(/€19\.40/)).toBeInTheDocument();
    expect(within(box).getByText(/€24\.25/)).toBeInTheDocument();
    expect(within(box).getByText(/5 earlier sightings/)).toBeInTheDocument();
    expect(within(box).getByText(/Terra Nostra · quote/)).toBeInTheDocument();
  });

  it('tells a refused price sweep apart from an empty market', () => {
    mockMarket.current = {
      ...EMPTY_MARKET,
      state: 'unreadable',
      failure: { status: 403, message: 'Forbidden', forbidden: true },
      scannedObservations: null,
    };
    mockData.current = base([]);
    draw();
    const box = prices('Cheaper than lately');
    expect(within(box).getByText(/refused this account/)).toBeInTheDocument();
    expect(within(box).queryByText(/holds no sightings at all/)).not.toBeInTheDocument();
    expect(within(box).queryByText(/Nothing is below its recent average/)).not.toBeInTheDocument();
  });
});

describe('NotificationsNext — a tier-4 public-site price is shown, and shown apart', () => {
  const siteItem = {
    productKey: 'sig:abc',
    sourceClass: 'public_site',
    productName: 'Barolo Cannubi 2019',
    currency: 'USD',
    latestPrice: 62,
    latestAt: '2026-09-03T09:00:00.000Z',
    latestVendor: 'K&L Wines',
    latestSource: 'website_scrape',
    averagePrice: 80,
    averageOf: 4,
    absoluteBelow: 18,
    fractionBelow: 0.225,
  };

  it('gives the tier-4 list its own heading and its own comparison rule', () => {
    mockMarket.current = {
      ...EMPTY_MARKET,
      scannedObservations: 22,
      scannedProducts: 5,
      scannedComparisons: 6,
      publicSiteItems: [siteItem],
    };
    mockData.current = base([]);
    draw();
    const box = prices('Cheaper than lately');
    expect(within(box).getByText('Public vendor sites, tier 4')).toBeInTheDocument();
    expect(within(box).getByText('Barolo Cannubi 2019')).toBeInTheDocument();
    expect(
      within(box).getByText(/never against a price a vendor quoted this house/),
    ).toBeInTheDocument();
    expect(
      within(box).getByText(/only ever compared with another of its own class/),
    ).toBeInTheDocument();
  });

  it('does not print “nothing is below average” above a populated tier-4 list', () => {
    mockMarket.current = {
      ...EMPTY_MARKET,
      scannedObservations: 22,
      scannedProducts: 5,
      publicSiteItems: [siteItem],
    };
    mockData.current = base([]);
    draw();
    const box = prices('Cheaper than lately');
    expect(within(box).queryByText(/Nothing is below its recent average/)).not.toBeInTheDocument();
    expect(within(box).queryByText(/holds no sightings at all/)).not.toBeInTheDocument();
  });

  it('counts a sighting whose source has no class rather than folding it in silently', () => {
    mockMarket.current = {
      ...EMPTY_MARKET,
      scannedObservations: 22,
      scannedProducts: 5,
      skippedUnrecognisedClass: 3,
    };
    mockData.current = base([]);
    draw();
    const box = prices('Cheaper than lately');
    expect(within(box).getByText(/3 sightings arrived with a source this box has no class for/)).toBeInTheDocument();
  });
});

describe('NotificationsNext — the index line is its own register, never beside a quote', () => {
  it('draws the posted index as a second labelled box, below the market box', () => {
    mockData.current = base([]);
    draw();
    const market = prices('Cheaper than lately');
    const index = prices(/Posted price index/);
    expect(index).toBeInTheDocument();
    // Two distinct regions — the index is never inside the market box.
    expect(market.contains(index)).toBe(false);
    expect(index.contains(market)).toBe(false);
    // ...and it follows it in the document, so no side-by-side ladder is possible.
    expect(market.compareDocumentPosition(index) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the index box says why it is silent instead of rendering empty', () => {
    mockData.current = base([]);
    draw();
    const index = prices(/Posted price index/);
    expect(within(index).getByRole('status').textContent).toContain(
      'This house has no state recorded',
    );
  });
});

describe('NotificationsNext — the held low-stock queue (founder, 2026-09-26, round 8)', () => {
  it('draws the held queue above the new lines, so a held critical is read first', () => {
    mockHeld.current = {
      state: 'ready',
      view: {
        restaurant_id: 'r1',
        held: [
          {
            inventory_id: 'i1',
            wine_name: 'Tsantali Rapsani',
            level: 'critical',
            held_at: new Date(Date.now() - 3_600_000).toISOString(),
            reason: 'prefs',
          },
        ],
        summary: { count: 1, critical: 1, oldest_held_at: null },
        digest: { low_stock_enabled: true, frequency: 'daily', hour: 12, timezone: 'America/New_York' },
      },
      refresh: vi.fn(),
    };
    draw();
    const heldHeading = screen.getByRole('heading', { name: /Held for the digest/ });
    const needsHeading = screen.getByRole('heading', { name: 'New lines' });
    expect(
      heldHeading.compareDocumentPosition(needsHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText(/1 wine is below par and nobody has been told yet/)).toBeInTheDocument();
  });

  it('shows the open lines when the held read hangs', () => {
    vi.useFakeTimers();
    try {
      mockData.current = base([row({})]);
      mockHeld.current = { state: 'loading', refresh: vi.fn() };
      draw();
      expect(screen.queryByRole('button', { name: /3 wines dropped below par/ })).toBeNull();
      act(() => void vi.advanceTimersByTime(2500));
      expect(screen.getByRole('button', { name: /3 wines dropped below par/ })).toBeInTheDocument();
      expect(screen.getByText('Reading the low-stock wines held for the digest.')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the main button’s place while the book is read, out of reach', () => {
    const b = base([]);
    mockData.current = { ...b, book: { ...b.book, register: { state: 'loading' } } };
    draw();
    expect(screen.queryByRole('button', { name: 'Start with the first' })).toBeNull();
    expect(screen.getByText('Start with the first')).not.toBeVisible();
  });

  it('"Read it now" re-reads the held queue as well as the book', () => {
    const refresh = vi.fn();
    mockHeld.current = { ...(mockHeld.current as object), refresh };
    draw();
    openAbout();
    fireEvent.click(screen.getByRole('button', { name: /Read it now/ }));
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationsNext — a till’s refused checks (ADR 0281, founder F7)', () => {
  // The note api-gateway `pos-hub/refused-checks-note.ts` writes (branch
  // fix/pos-import-refusals-ring-the-bell), in its own words. Founder, F7:
  // "Own group, small web PR (Recommended)". The register's name, "Point of
  // sale", is the coordinator's pick under the founder's "do the most user
  // like answer": the title of the Connections row the note's link opens.
  // The web's `NotificationType` union (services/api/notifications.ts) lists
  // none of the types below; the gateway writes them, and the page receives
  // the string as written, so the rows are cast the way the network hands
  // them over.
  const refused = () =>
    row({
      id: 'pir1',
      type: 'pos_import_refused' as Notification['type'],
      title: '3 checks not imported: date not readable',
      message:
        '3 checks from Square were not imported because their closing time could not be read ' +
        '(the first was written as "03.10.2026 21:00"). Their sales and stock are not recorded. ' +
        'Checks: c-101, c-102, c-103. Send them again with the closing time written as 2026-10-03 21:00.',
      actionUrl: '/connections',
      actionLabel: 'Open Connections',
      metadata: { till: 'Square', refused: 3, reason: 'date_not_readable' },
    });

  it('files the line under Point of sale and counts it on the rail, so the book never reads empty', () => {
    mockData.current = base([refused()]);
    draw();

    openAbout();
    const rail = document.querySelector('.mdv-why__body dl') as HTMLElement;
    const tally = within(rail).getByText('Point of sale').closest('div') as HTMLElement;
    expect(tally.textContent).toMatch(/^Point of sale\s*1 open of 1$/);
    expect(within(rail).queryByText('Other')).not.toBeInTheDocument();
    expect(within(rail).queryByText('Connections')).not.toBeInTheDocument();
    expect(screen.queryByText(/open and empty/)).not.toBeInTheDocument();
  });

  it('draws the Point of sale mark on the line and on the rail, never the Other inbox or the plug', () => {
    mockData.current = base([refused()]);
    draw();

    // The line and the tally row. There is no Point of sale filter: nothing on
    // main writes this type yet (nt-book.test.ts, "does not offer a filter for
    // a type nothing writes").
    openAbout();
    const line = screen.getByRole('button', { name: /3 checks not imported/ });
    const marks = [line, screen.getByText('Point of sale')];
    for (const el of marks) {
      expect(el.querySelector('svg.lucide-store')).not.toBeNull();
      expect(el.querySelector('svg.lucide-inbox')).toBeNull();
      expect(el.querySelector('svg.lucide-plug')).toBeNull();
    }
  });

  it('keeps Connections counted for the notes it still holds', () => {
    mockData.current = base([
      row({
        id: 'gs1',
        type: 'grant_suspended' as Notification['type'],
        title: 'A tool grant was suspended',
      }),
    ]);
    draw();

    openAbout();
    const rail = document.querySelector('.mdv-why__body dl') as HTMLElement;
    const tally = within(rail).getByText('Connections').closest('div') as HTMLElement;
    expect(tally.textContent).toMatch(/^Connections\s*1 open of 1$/);
    expect(screen.queryByText(/open and empty/)).not.toBeInTheDocument();
  });

  it('counts the two mail notes that open Connections under Connections, not Other (founder, 2026-10-05)', () => {
    // Founder, asked which group `mail_grant_absent` and
    // `mail_retention_deleted` join: "Connections". Titles as the gateway
    // writes them (mail-grant-absent.producer.ts, raw-mail-retention.service.ts).
    mockData.current = base([
      row({
        id: 'mga1',
        type: 'mail_grant_absent' as Notification['type'],
        title: "The house's mail reading is on, and nothing is backing it",
        actionUrl: '/connections',
        actionLabel: 'Reconnect',
      }),
      row({
        id: 'mrd1',
        type: 'mail_retention_deleted' as Notification['type'],
        title: 'Mirrored mail deleted',
        actionUrl: '/connections',
        actionLabel: 'Connections',
      }),
    ]);
    draw();

    openAbout();
    const rail = document.querySelector('.mdv-why__body dl') as HTMLElement;
    const tally = within(rail).getByText('Connections').closest('div') as HTMLElement;
    expect(tally.textContent).toMatch(/^Connections\s*2 open of 2$/);
    expect(within(rail).queryByText('Other')).not.toBeInTheDocument();
    expect(within(rail).queryByText('Vendor mail')).not.toBeInTheDocument();
  });
});

describe('NotificationsNext — the price boxes are an owner\'s or a manager\'s (merge train B5)', () => {
  it.each(['owner', 'manager'])('a %s sees both boxes, and each reads', (role) => {
    ROLE.current = role;
    draw();
    // Nothing is asked until the tab is opened.
    expect(PRICE_READS).toEqual({ market: 0, index: 0, commodity: 0 });
    expect(prices('Cheaper than lately')).toBeInTheDocument();
    expect(PRICE_READS.market).toBeGreaterThan(0);
    expect(PRICE_READS.index).toBeGreaterThan(0);
    expect(PRICE_READS.commodity).toBeGreaterThan(0);
  });

  // The server refuses these three reads to staff (@Roles owner, manager); a
  // staff page that asked drew three 403s. An unknown role is staff.
  it.each(['staff', null])('role %s: no price box, and none of the three reads is asked', (role) => {
    ROLE.current = role;
    draw();
    expect(screen.queryByRole('tab', { name: /Prices/ })).toBeNull();
    expect(screen.queryByText(/could not be read/i)).toBeNull();
    expect(PRICE_READS).toEqual({ market: 0, index: 0, commodity: 0 });
  });
});
