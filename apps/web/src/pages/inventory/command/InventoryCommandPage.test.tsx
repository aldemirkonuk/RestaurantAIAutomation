/**
 * InventoryCommandPage — failed-read render contract.
 *
 * `/inventory` had ZERO render coverage anywhere in the suite before this
 * file: `find apps/web/src/pages/inventory/command -name 'InventoryCommandPage.test.*'`
 * returned nothing (wave4/live-confirm.md §2). That review's own mount of
 * the page (with every read failing) found two live defects, both fixed on
 * this branch (wave5/live-fix.md):
 *
 *  1. The failed-read banner keyed on the inventory-list query alone, so a
 *     summary- or low-stock-only failure raised no banner while the figures
 *     those two feed still rendered zero.
 *  2. Even with the banner up, 12 KPI/flag figures on the page rendered as
 *     a literal `0` — indistinguishable from "this house owns none of this
 *     wine" (CLAUDE.md §9: a failed read is an error, not an empty success).
 *
 * Real hooks throughout (`useInventoryPage` → `useInventoryData` →
 * `useInventory`/`useInventorySummary`/`useLowStockItems`), with HTTP mocked
 * at `apiClient` — the layer every service module this tree touches
 * (inventory, orders, pos-hub, storage-locations, analytics) is built on —
 * so one mock exercises the real failure path end to end rather than hiding
 * the hooks under test behind a mocked hook (house convention, see
 * dashboard/next/DashboardNext.test.tsx).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('@/services/api/client', () => ({
  apiClient: {
    get: (...args: unknown[]) => api.get(...args),
    post: (...args: unknown[]) => api.post(...args),
    patch: (...args: unknown[]) => api.patch(...args),
    delete: (...args: unknown[]) => api.delete(...args),
  },
  getActiveRestaurantId: () => 'rest-A',
  getErrorMessage: (e: unknown) => (e as { message?: string })?.message ?? 'unknown error',
}));

/** The caller's role in the house; owner unless a case says otherwise. */
const who = vi.hoisted(() => ({ role: 'owner' }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { userId: 'user-1', restaurantId: 'rest-A', name: 'Ada Konuk', email: 'ada@sim.test', role: who.role },
    loading: false,
    error: null,
    clearError: vi.fn(),
    activeRestaurantId: 'rest-A',
    activeRole: who.role,
    availableRestaurants: [{ id: 'rest-A', name: 'Test House', city: null, chain_id: null, chain_name: null }],
    setActiveRestaurantId: vi.fn().mockResolvedValue(undefined),
    login: vi.fn(),
    register: vi.fn(),
    registerAccount: vi.fn(),
    registerAccountWithGoogle: vi.fn(),
    createFirstHouse: vi.fn(),
    registerRestaurant: vi.fn(),
    joinViaInvite: vi.fn(),
    loginWithGoogle: vi.fn(),
    loginWithMicrosoft: vi.fn(),
    resolveSignInMethods: vi.fn(),
    logout: vi.fn(),
    refreshToken: vi.fn(),
    refreshBranches: vi.fn().mockResolvedValue(undefined),
    isAuthenticated: true,
  }),
}));

import { InventoryCommandPage } from './InventoryCommandPage';

const unresolvedLinesBody = {
  restaurant_id: 'rest-A',
  summary: {
    open_lines: 0,
    distinct_items: 0,
    unmapped: 0,
    no_sale_volume: 0,
    qty_total: 0,
    revenue_total: 0,
    truncated: false,
  },
  items: [],
};

/**
 * The three inventory endpoints nest as prefixes of one another
 * (`/inventory/rest-A` is itself a substring of both `.../summary` and
 * `.../low-stock`), so routing by a raw URL substring cannot tell "reject
 * the list" from "reject everything" apart. Classify first, then route by
 * the classification — every other endpoint below is unambiguous.
 */
type Route = 'inventory-list' | 'inventory-summary' | 'inventory-low-stock' | 'inventory-research' | 'items-to-name' | 'orders' | 'pos-unresolved' | 'storage-locations' | 'pricing-advice' | 'other';

function classify(url: string): Route {
  // The research list the "name this wine" flag reads (founder, 2026-09-21);
  // its own route so it is not counted as an inventory-list GET.
  if (url.endsWith('/inventory/research')) return 'inventory-research';
  // Deliveries waiting for their item (founder, 2026-09-22).
  if (url.endsWith('/procurement/items-to-name')) return 'items-to-name';
  if (url.includes('/inventory/')) {
    if (url.endsWith('/low-stock')) return 'inventory-low-stock';
    if (url.endsWith('/summary')) return 'inventory-summary';
    return 'inventory-list';
  }
  if (url.includes('/orders')) return 'orders';
  if (url.includes('/pos-hub/unresolved/')) return 'pos-unresolved';
  if (url.includes('/storage-locations/')) return 'storage-locations';
  // ADR 0193 (the cellar lane): the page reads per-wine price advice too.
  if (url.includes('/pricing/advice')) return 'pricing-advice';
  return 'other';
}

/** Route every GET by its classification; `overrides` replaces one route's default. */
function routeGets(overrides: Partial<Record<Route, 'reject' | unknown>> = {}) {
  api.get.mockImplementation((url: string) => {
    const route = classify(url);
    if (route in overrides) {
      const value = overrides[route];
      return value === 'reject'
        ? Promise.reject(new Error(`${route} (${url}) unreachable`))
        : Promise.resolve({ data: value });
    }
    switch (route) {
      case 'inventory-low-stock':
        return Promise.resolve({ data: [] });
      case 'inventory-summary':
        return Promise.resolve({ data: { totalWines: 0, totalValue: 0 } });
      case 'inventory-list':
        return Promise.resolve({ data: [] });
      case 'inventory-research':
        return Promise.resolve({ data: { items: [] } });
      case 'items-to-name':
        return Promise.resolve({ data: { viewer: { mayName: true, mayNameReason: null }, deliveries: [] } });
      case 'orders':
        return Promise.resolve({ data: { orders: [], total: 0 } });
      case 'pos-unresolved':
        return Promise.resolve({ data: unresolvedLinesBody });
      case 'storage-locations':
        return Promise.resolve({ data: [] });
      case 'pricing-advice':
        return Promise.resolve({
          data: {
            restaurantId: 'rest-A',
            generatedAt: '2026-09-21T00:00:00Z',
            target: { bottlePct: null, glassPct: null, bandPct: null, set: false, pourConfirmed: false, pourMl: null },
            wines: [],
            counts: {},
          },
        });
      default:
        // The page always mounts several modal/panel components with
        // `isOpen` props rather than gating their presence in the tree
        // (ManualReceipt, AddWineSelection, MenuScanner, PosMapping,
        // StorageLocationManager), and each fetches its own list
        // (providers, wines, POS providers …) on mount regardless of
        // `isOpen`. An empty list is the one shape that is both a true
        // default for every one of them and a value none of their
        // `.map()` calls chokes on — unlike `{}`, which is not an array.
        return Promise.resolve({ data: [] });
    }
  });
}

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <InventoryCommandPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  who.role = 'owner';
});


/** setup.ts's matchMedia, put back after restoreAllMocks strips it. */
function mockMatchMedia() {
  vi.mocked(window.matchMedia).mockImplementation(
    (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  // restoreAllMocks strips setup.ts's matchMedia; the receive workspace reads
  // prefers-reduced-motion on mount (train B4 seam), so it is put back.
  mockMatchMedia();
});

describe('InventoryCommandPage — a failed read is an error, not an empty success', () => {
  it('renders real figures and no banner when every read succeeds', async () => {
    routeGets({
      'inventory-low-stock': [],
      'inventory-summary': { totalWines: 0, totalValue: 0 },
      'inventory-list': [
        {
          id: 'row-1',
          wineId: 'wine-1',
          wineName: 'Produttori Barbaresco',
          wineProducer: 'Produttori del Barbaresco',
          stockLive: 6,
          shadowStock: 0,
          thresholdMin: 2,
        },
      ],
    });

    mount();

    // "On hand" and the page header both show `liveTotal + shadowTotal` (6),
    // so this scopes to the KPI card the way the em-dash assertions below do.
    const onHandLabel = await screen.findByText('On hand');
    const onHandCard = onHandLabel.closest('div')?.parentElement as HTMLElement;
    await waitFor(() => expect(within(onHandCard).getByText('6')).toBeInTheDocument());
    expect(within(onHandCard).getByText('1 wines')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('failed rollup and location reads say could not be read (G15)', async () => {
    routeGets({
      'inventory-low-stock': [],
      'inventory-summary': { totalWines: 1, totalValue: 0 },
      'inventory-list': [
        { id: 'row-1', wineId: 'wine-1', wineName: 'Barolo', stockLive: 6, thresholdMin: 2, price: 40, rollupReadable: false, locationsReadable: false },
      ],
    });
    mount();
    const valueCard = (await screen.findByText('Value on hand')).closest('div')?.parentElement as HTMLElement;
    await waitFor(() => expect(within(valueCard).getByText('could not be read')).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByText('could not be read').length).toBeGreaterThanOrEqual(3));
    expect(screen.queryByText('Assign')).not.toBeInTheDocument();
    expect(screen.queryByText('$240')).not.toBeInTheDocument();
  });

  it('a good with no costed lot is counted, never priced at its catalogue price (r104)', async () => {
    routeGets({
      'inventory-low-stock': [],
      'inventory-summary': { totalWines: 2, totalValue: 0 },
      'inventory-list': [
        { id: 'row-1', wineId: 'wine-1', wineName: 'Barolo', stockLive: 6, thresholdMin: 2, price: 40 },
        { id: 'row-2', wineId: 'wine-2', wineName: 'Chablis', stockLive: 2, thresholdMin: 1, price: 30, wac: 10 },
      ],
    });
    mount();
    const valueCard = (await screen.findByText('Value on hand')).closest('div')?.parentElement as HTMLElement;
    await waitFor(() => expect(within(valueCard).getByText('$20')).toBeInTheDocument());
    expect(within(valueCard).getByText('1 without a cost')).toBeInTheDocument();
    expect(screen.queryByText('$240')).not.toBeInTheDocument();
  });

  it('a price-advice answer without its shape is said on the row, and the page still renders (ADR 0193)', async () => {
    routeGets({
      'inventory-list': [
        { id: 'row-1', wineId: 'wine-1', wineName: 'Produttori Barbaresco', stockLive: 6, shadowStock: 0, thresholdMin: 2 },
      ],
      // Not the advice's shape: before the guard, `data.wines.map` threw and
      // took the whole page down with it.
      'pricing-advice': [],
    });
    mount();
    expect(await screen.findByText('advice unavailable')).toBeInTheDocument();
    expect(await screen.findByText('On hand')).toBeInTheDocument();
  });

  it('raises the banner and shows an em dash, never a zero, when only the inventory list fails', async () => {
    routeGets({ 'inventory-list': 'reject' });

    mount();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/the inventory list/i);
    expect(alert).toHaveTextContent('unknown, not zero');
    expect(alert).not.toHaveTextContent(/the summary/i);
    expect(alert).not.toHaveTextContent(/the low-stock list/i);

    // "On hand" KPI value and sub-line must both be the em dash, not "0" /
    // "0 wines" — a zero here claims the house owns none of this wine, which
    // a failed read has not earned. `.closest('div')` matches the label
    // element itself (it already is a `<div>`), so `.parentElement` is the
    // one white KPI card that also holds the value and sub-line.
    const onHandLabel = screen.getByText('On hand');
    const onHandCard = onHandLabel.closest('div')?.parentElement as HTMLElement;
    expect(within(onHandCard).getAllByText('—').length).toBeGreaterThanOrEqual(1);
    expect(within(onHandCard).queryByText('0')).not.toBeInTheDocument();
    expect(within(onHandCard).queryByText(/wines/)).not.toBeInTheDocument();

    // The page-header subtitle ("N wines, N bottles on hand") and the table
    // footer ("Showing N of N wines") both read straight off `stats`/`rows`
    // too, and rendered a literal "0 wines, 0 bottles on hand" / "Showing 0
    // of 0 wines" before this fix (found by the wave-5 isolated-mount sweep,
    // wave5/live-fix.md) — the same false "this house owns none of this
    // wine" claim as the KPI strip, just two lines the earlier pass missed.
    expect(screen.queryByText(/0 wines, 0 bottles on hand/)).not.toBeInTheDocument();
    expect(screen.queryByText(/showing 0 of 0 wines/i)).not.toBeInTheDocument();
    expect(screen.getByText(/bottles on hand/)).toHaveTextContent('— wines, — bottles on hand');
    expect(screen.getByText(/^Showing/)).toHaveTextContent('Showing — of — wines');
  });

  it('raises the banner when only the summary read fails (the wave-4 gap)', async () => {
    routeGets({ 'inventory-summary': 'reject' });

    mount();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/the summary/i);
    expect(alert).not.toHaveTextContent(/the inventory list/i);
    expect(alert).not.toHaveTextContent(/the low-stock list/i);
  });

  it('raises the banner when only the low-stock read fails', async () => {
    routeGets({ 'inventory-low-stock': 'reject' });
    mount();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/the low-stock list/i);
    expect(alert).not.toHaveTextContent(/the inventory list/i);
    expect(alert).not.toHaveTextContent(/the summary/i);
  });

  it('names all three failed reads together when all three fail', async () => {
    routeGets({
      'inventory-low-stock': 'reject',
      'inventory-summary': 'reject',
      'inventory-list': 'reject',
    });
    mount();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/the inventory list/i);
    expect(alert).toHaveTextContent(/the summary/i);
    expect(alert).toHaveTextContent(/the low-stock list/i);
  });

  it('renders the em dash on the attention-rail flag counts, not a zero', async () => {
    routeGets({ 'inventory-list': 'reject' });
    mount();

    await screen.findByRole('alert');
    // "Below par" names both the KPI card (also a button, via its `onClick`)
    // and the attention-rail flag chip — scope to the rail so this asserts
    // the flag chip's own count, not the KPI's.
    const rail = screen.getByText('Needs attention').closest('div') as HTMLElement;
    const belowParChip = within(rail).getByRole('button', { name: /Below par/ });
    expect(within(belowParChip).getByText('—')).toBeInTheDocument();
    expect(within(belowParChip).queryByText('0')).not.toBeInTheDocument();
  });

  /**
   * wave5/live-confirm.md B2 ("The fix is code, not a founder decision"): a
   * refetch loop pre-existing on main, independent of the failed-read work
   * above. `useInventoryData`'s `refetch` was a fresh function every render;
   * the spot-count-outbox watcher effect depended on it, so it re-ran (and
   * its immediate `run()` re-fired) on every render, and the old
   * `watchSpotCountOutbox` called `onChange` after every flush attempt even
   * with nothing queued to send — refetching in a loop. Measured on a real
   * mount under the app's own QueryClient defaults: "0 wines, 0 bottles"
   * with no banner in 28 of 39 half-second samples (72%).
   *
   * `mount()` above uses `retry: false`, which is not what ships. These two
   * tests use App.tsx's actual `defaultOptions` (module-private there, so
   * copied here — `staleTime`/`refetchOnMount: 'always'`/`retry: 1`/…) so a
   * regression reproduces the way the loop actually did.
   */
  describe('under the app real QueryClient defaults (not this file’s lenient retry:false)', () => {
    function mountWithAppDefaults() {
      const qc = new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5_000,
            refetchOnWindowFocus: true,
            refetchOnMount: 'always',
            retry: 1,
            throwOnError: false,
          },
          mutations: { throwOnError: false },
        },
      });
      return render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <InventoryCommandPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    }

    function listGetCount() {
      return api.get.mock.calls.filter(([url]) => classify(url as string) === 'inventory-list').length;
    }

    it('fetches the inventory list once on the happy path, not in a loop', async () => {
      routeGets({
        'inventory-low-stock': [],
        'inventory-summary': { totalWines: 0, totalValue: 0 },
        'inventory-list': [
          {
            id: 'row-1',
            wineId: 'wine-1',
            wineName: 'Produttori Barbaresco',
            wineProducer: 'Produttori del Barbaresco',
            stockLive: 6,
            shadowStock: 0,
            thresholdMin: 2,
          },
        ],
      });

      mountWithAppDefaults();

      const onHandLabel = await screen.findByText('On hand');
      const onHandCard = onHandLabel.closest('div')?.parentElement as HTMLElement;
      await waitFor(() => expect(within(onHandCard).getByText('6')).toBeInTheDocument());

      // Give a looping implementation ample room to spin: the measured
      // defect ran dozens of GETs per real-browser second even over
      // network-shaped async gaps, so 500ms of settling time in jsdom (no
      // network latency at all) is far more than enough to tell "fixed"
      // from "looping" apart.
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect(listGetCount()).toBe(1);
      // The figures stay the real, settled values throughout — never flash
      // back to zero/em-dash from a loop resetting the query to `pending`.
      expect(within(onHandCard).getByText('6')).toBeInTheDocument();
      expect(within(onHandCard).getByText('1 wines')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('bounds inventory-list GETs and keeps the banner up when the read fails', async () => {
      routeGets({ 'inventory-list': 'reject' });

      mountWithAppDefaults();

      // `retry: 1`'s default backoff waits ~1000ms before the single retry,
      // so the query does not reach `error` (and the banner does not render)
      // within testing-library's default 1000ms `findBy` timeout.
      await screen.findByRole('alert', {}, { timeout: 3_000 });

      // Two checkpoints, not one absolute count: `retry: 1` legitimately
      // adds one attempt on top of the first, so the exact number depends on
      // retry-delay timing this test should not have to pin down. What the
      // pre-fix loop could never do is stop climbing — it measured 27-29
      // list GETs in 20s on a real mount, 12,469 in 10s with retry off.
      await new Promise((resolve) => setTimeout(resolve, 400));
      const first = listGetCount();
      await new Promise((resolve) => setTimeout(resolve, 400));
      const second = listGetCount();

      expect(second).toBe(first);
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });
});

describe('InventoryCommandPage — the empty table says which of three facts it is (INV-W1, live at merge)', () => {
  const oneWine = [
    { id: 'row-1', wineId: 'wine-1', wineName: 'Produttori Barbaresco', wineProducer: 'Produttori del Barbaresco', stockLive: 6, shadowStock: 0, thresholdMin: 2 },
  ];

  it('a failed list says the wines could not be read, not that there are none', async () => {
    routeGets({ 'inventory-list': 'reject' });
    mount();
    expect(await screen.findByText('The wines could not be read.')).toBeInTheDocument();
    expect(screen.queryByText('No wines on the books yet.')).not.toBeInTheDocument();
    expect(screen.queryByText(/match this search/)).not.toBeInTheDocument();
  });

  it('a house with nothing on the books is told so, and offers to add the first wine', async () => {
    routeGets();
    mount();
    expect(await screen.findByText('No wines on the books yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add your first wine/ })).toBeInTheDocument();
    expect(screen.queryByText(/Showing 0 of 0/)).not.toBeInTheDocument();
    // The sentence sits outside the wide scroller, so a narrow screen sees it.
    expect(document.querySelector('.min-w-\\[1330px\\]')).not.toBeNull();
    expect(screen.getByText('No wines on the books yet.').closest('.min-w-\\[1330px\\]')).toBeNull();
  });

  it('a search that hides every row says so, and Show all wines clears it', async () => {
    routeGets({ 'inventory-list': oneWine });
    mount();
    expect(await screen.findByText('Produttori Barbaresco')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Search wines, producers, grapes/), { target: { value: 'zzz-no-such-wine' } });
    expect(await screen.findByText(/None of your 1 wines match this search\./)).toBeInTheDocument();
    expect(screen.queryByText('No wines on the books yet.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all wines' }));
    expect(await screen.findByText('Produttori Barbaresco')).toBeInTheDocument();
    expect(screen.queryByText(/match this search/)).not.toBeInTheDocument();
  });

  it('a list still on its way says so, not that the wines could not be read', async () => {
    routeGets();
    const settled = api.get.getMockImplementation()!;
    api.get.mockImplementation((url: string) =>
      classify(url) === 'inventory-list' ? new Promise(() => {}) : settled(url),
    );
    mount();
    expect(await screen.findByText('Reading the cellar…')).toBeInTheDocument();
    expect(screen.queryByText('The wines could not be read.')).not.toBeInTheDocument();
  });

  it('Show all wines also clears a KPI flag that hid every row', async () => {
    routeGets({ 'inventory-list': oneWine });
    mount();
    expect(await screen.findByText('Produttori Barbaresco')).toBeInTheDocument();
    // The one wine sits above par, so the Below par flag hides it.
    fireEvent.click(document.querySelector('[data-tour="inventory-below-par"]')!);
    expect(await screen.findByText(/None of your 1 wines match this search\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all wines' }));
    expect(await screen.findByText('Produttori Barbaresco')).toBeInTheDocument();
    expect(screen.queryByText(/match this search/)).not.toBeInTheDocument();
  });

  it('a row whose cost could not be read sorts last by Value, in either direction', async () => {
    routeGets({
      'inventory-low-stock': [],
      'inventory-summary': { totalWines: 2, totalValue: 0 },
      'inventory-list': [
        { id: 'row-1', wineId: 'wine-1', wineName: 'Unreadable Barolo', stockLive: 6, thresholdMin: 2, price: 40, rollupReadable: false },
        { id: 'row-2', wineId: 'wine-2', wineName: 'Cheap Chianti', stockLive: 6, thresholdMin: 2, price: 9, wac: 5 },
      ],
    });
    mount();
    await screen.findByText('Cheap Chianti');
    const order = () => {
      const t = document.body.textContent ?? '';
      return t.indexOf('Cheap Chianti') < t.indexOf('Unreadable Barolo') ? 'readable first' : 'unread first';
    };
    fireEvent.click(screen.getByRole('button', { name: /^Value/ }));
    expect(order()).toBe('readable first');
    fireEvent.click(screen.getByRole('button', { name: /^Value/ }));
    expect(order()).toBe('readable first');
  });
});

describe('InventoryCommandPage — linking till buttons is an owner or manager act (r113 onboarding-r113-7)', () => {
  const openLines = { ...unresolvedLinesBody, summary: { ...unresolvedLinesBody.summary, open_lines: 3 } };

  it.each(['owner', 'manager'])('%s is offered the till lines that move no stock', async (role) => {
    who.role = role;
    routeGets({ 'pos-unresolved': openLines });
    mount();
    expect(await screen.findByRole('button', { name: /POS lines moving no stock/ })).toBeInTheDocument();
  });

  it('staff are not offered a panel the gateway refuses, read or unread', async () => {
    who.role = 'staff';
    routeGets({ 'pos-unresolved': openLines });
    mount();
    expect(await screen.findByText('No wines on the books yet.')).toBeInTheDocument();
    // The queue itself was read and answered before the button is looked for.
    await waitFor(() =>
      expect(api.get.mock.calls.some(([url]) => String(url).includes('/pos-hub/unresolved/'))).toBe(true),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole('button', { name: /POS lines moving no stock/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /POS queue unreadable/ })).not.toBeInTheDocument();
  });
});
