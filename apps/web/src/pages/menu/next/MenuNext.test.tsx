/**
 * MenuNext — ADR 0160 sec110 item 7.
 *
 * The build this fixes had NO test for this page at all: deleting the
 * add/discard/currency behaviour below it would have left every other test
 * in the repo green. These pin the contracts the fix pass restored:
 *
 *  - money is in the HOUSE'S OWN currency, never a hardcoded `$`
 *    (`check_money_states_its_currency.py`'s own guard);
 *  - a failed add leaves the person's typed entry in the form; a
 *    SUCCESSFUL add clears it — never the reverse;
 *  - each discard button names the line it acts on (`aria-label`);
 *  - the no-active-menu, loading and read-error states.
 */

import { lineButton, onLine, openLines, openMore } from './openLines.testkit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MenuNext from './MenuNext';
import { housePriceNote } from './menu-price-note';
import { getTillCoverage, getMenu, getMenuChanges, discardMenuItem, listDiscardedMenuLines, restoreMenuItem, addMenuItem, getTillPrices, getMenuSheet, listMenuVersions, reviewMenuItem, setMenuLineSoldOut, tillPricesIntoDraft, type ActiveMenu, type MenuLine, type TillPrices } from '../../../services/api/menus';
import { tillWords } from './MenuNext';
import { formatMoney } from '@/lib/currency';
import { settingsApi, type HouseCurrency } from '../../../services/api/settings';

/** Each `@media (prefers-reduced-motion: reduce)` body (a media block closes at column 0). */
const reducedBlocks = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('prefers-reduced-motion: reduce)').slice(1).map((b) => b.slice(0, b.indexOf('\n}'))).join('\n');

// ADR 0358 D2: discarding a line is an owner's or a manager's, so the page
// offers it only to them. A manager reads by default; one case reads as staff.
let role: string | null = 'manager';
let house = 'r1';
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: house, loading: false, activeRole: role }),
}));

vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>(
    '../../../services/api/menus',
  );
  return {
    ...actual,
    getMenu: vi.fn(),
    discardMenuItem: vi.fn(),
    restoreMenuItem: vi.fn(),
    listDiscardedMenuLines: vi.fn().mockResolvedValue({ lines: [], truncated: false }),
    addMenuItem: vi.fn(),
    getMenuSheet: vi.fn(),
    reviewMenuItem: vi.fn(),
    setMenuLineSoldOut: vi.fn(),
    // The changes fold (MenuChanges.tsx, its own test file): nothing to say here.
    getMenuChanges: vi.fn().mockResolvedValue({ since: null, diff: null }),
    // r112 menu-g3: nothing to say unless a test says otherwise.
    getTillPrices: vi.fn().mockResolvedValue({ menuId: null, currency: 'TRY', exponent: 2, since: '', checksRead: 0, said: null, reason: null, lines: [] }),
    // r113 menu-g1: the till coverage fold (MenuTillCoverage.tsx, its own test file).
    getTillCoverage: vi.fn(),
    tillPricesIntoDraft: vi.fn(),
    getMenuPlan: vi.fn().mockRejectedValue(new Error('not this file')),
    // The kept-menus panel (MenuVersions.tsx, its own test file) reads on
    // mount; here it answers "none kept" so this file tests the current menu.
    listMenuVersions: vi.fn().mockResolvedValue({ current: null, lastUsed: null, versions: [] }),
  };
});

// The Locked prices section (LockedPrices.tsx, its own test file) reads on
// mount; here it answers "no locks" so this file tests the current menu.
vi.mock('../../../services/api/pricing', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/pricing')>(
    '../../../services/api/pricing',
  );
  return {
    ...actual,
    listPriceLocks: vi.fn().mockResolvedValue({
      restaurantId: 'r1',
      generatedAt: '2026-09-21T12:00:00Z',
      readable: true,
      reason: null,
      scope: 'this house',
      currentMenus: [],
      locks: [],
      counts: { open: 0, onCurrentMenu: 0, notOnCurrentMenu: 0, toReview: 0 },
      namesReadable: true,
      namesReason: null,
      markersReadable: true,
      markersReason: null,
    }),
  };
});

vi.mock('../../../services/api/settings', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/settings')>(
    '../../../services/api/settings',
  );
  return { ...actual, settingsApi: { ...actual.settingsApi, houseCurrency: vi.fn() } };
});

const mockGetMenu = vi.mocked(getMenu);
const mockVersions = vi.mocked(listMenuVersions);
const mockDiscard = vi.mocked(discardMenuItem);
const mockRestoreLine = vi.mocked(restoreMenuItem);
const mockAdd = vi.mocked(addMenuItem);
const mockReview = vi.mocked(reviewMenuItem);
const mockSoldOut = vi.mocked(setMenuLineSoldOut);
const mockCurrency = vi.mocked(settingsApi.houseCurrency);
const mockTill = vi.mocked(getTillPrices);

function line(over: Partial<MenuLine> = {}): MenuLine {
  return {
    id: 'l1',
    name: 'Turkish coffee',
    producer: null,
    category: 'Hot drinks',
    vintage: null,
    region: null,
    country: null,
    grape_variety: null,
    by_glass_price: 62,
    bottle_price: null,
    wine_library_id: null,
    inventory_item_id: null,
    source: 'manual',
    status: 'approved',
    created_at: '2026-09-17T00:00:00Z',
    ...over,
  };
}

function menu(over: Partial<ActiveMenu> = {}): ActiveMenu {
  return { menuId: 'm1', name: 'Main menu', status: 'active', items: [line()], ...over };
}

function currency(over: Partial<HouseCurrency> = {}): HouseCurrency {
  return {
    restaurantId: 'r1',
    code: 'TRY',
    country: 'Türkiye',
    readable: true,
    reason: null,
    statedAt: '2026-09-05T00:00:00Z',
    ...over,
  };
}

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MenuNext />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.history.replaceState(null, '', '/menu'); // the view stands in the address
  mockGetMenu.mockReset();
  mockDiscard.mockReset();
  mockRestoreLine.mockReset();
  mockAdd.mockReset();
  mockReview.mockReset();
  role = 'manager';
  house = 'r1';
  mockCurrency.mockReset();
  mockCurrency.mockResolvedValue(currency());
});

describe('MenuNext — reading', () => {
  it('shows a loading state, then the lines once the read settles', async () => {
    mockGetMenu.mockResolvedValue(menu());
    mount();
    // The kept-menus panel reads on mount too, so the menu's own status line
    // is named rather than "the only status on the page".
    expect(screen.getByText('Reading the menu…')).toHaveAttribute('role', 'status');
    expect(await screen.findAllByTestId('menu-row')).toHaveLength(1);
  });

  it('an unreachable gateway is said in words, never the transport\'s "Network Error", on the menu and on the kept menus', async () => {
    mockGetMenu.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    mockVersions.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    mount();
    const err = await screen.findByTestId('menu-error');
    expect(err).toHaveTextContent('The menu could not be read (Mudavym could not be reached just now.).');
    const kept = await screen.findByTestId('menu-versions-error');
    expect(kept).toHaveTextContent('could not be read: Mudavym could not be reached just now.');
    expect(err.textContent).not.toContain('Network Error');
    expect(kept.textContent).not.toContain('Network Error');
  });

  it('names the current menu the way the kept list names it, never by the gateway\'s stored name (r104 menu-7, F4)', async () => {
    mockGetMenu.mockResolvedValue(menu({ menuId: 'm1', name: 'Menu from a spreadsheet, 2026-11' }));
    mockVersions.mockResolvedValue({
      current: null,
      lastUsed: null,
      timezone: 'UTC',
      versions: [
        {
          menuId: 'm1', name: 'Menu from a spreadsheet, 2026-11', status: 'active', current: true,
          cadence: 'monthly', menuDate: '2026-11', menuDatePrecision: 'month', sourceMethod: 'csv',
          source: { kept: false, mime: null, bytes: null, failure: null }, linesExtracted: 1, readWarnings: null,
          readState: 'done', readFailure: null, extractedAt: '2026-11-02T10:00:00Z', extractedBy: null,
          madeCurrentAt: null, madeCurrentBy: null, retiredAt: null, retiredBy: null, createdAt: null,
        },
      ],
    });
    mount();
    const standing = await screen.findByText(/on the 2026-11 menu \(monthly\)/);
    expect(standing).toBeInTheDocument();
    expect(screen.queryByText(/Menu from a spreadsheet/)).not.toBeInTheDocument();
  });

  it('says a failed read plainly, never as an empty menu', async () => {
    mockGetMenu.mockRejectedValue(new Error('ECONNREFUSED'));
    mount();
    const err = await screen.findByTestId('menu-error');
    expect(err).toHaveTextContent('ECONNREFUSED');
    expect(screen.queryByTestId('menu-row')).not.toBeInTheDocument();
  });

  it("says the gateway's own sentence for a failed read, with Retry, and Retry reads again", async () => {
    const said = "The current menu could not be read just now. Try again (statement timeout).";
    mockGetMenu.mockRejectedValueOnce({ response: { status: 500, data: { statusCode: 500, message: said } } });
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Raki' })] }));
    mount();
    const err = await screen.findByTestId('menu-error');
    expect(err).toHaveTextContent(said);
    expect(err).not.toHaveTextContent('Internal server error');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findAllByTestId('menu-row')).toHaveLength(1);
    expect(screen.queryByTestId('menu-error')).not.toBeInTheDocument();
  });

  it('Retry reads the kept menus again too, so their could-not-be-read sentence clears with the menu', async () => {
    mockGetMenu.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    mockGetMenu.mockResolvedValue(menu());
    mockVersions.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    mockVersions.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mount();
    await screen.findByTestId('menu-error');
    expect(await screen.findByTestId('menu-versions-error')).toBeInTheDocument();
    // One Retry on the page while both reads failed, not one per panel (r103 menu-3).
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    expect(screen.queryByTestId('menu-versions-retry')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findAllByTestId('menu-row')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByTestId('menu-versions-error')).not.toBeInTheDocument());
    expect(await screen.findByTestId('menu-versions-standing')).toBeInTheDocument();
  });

  it('says plainly when the house has no active menu, rather than an empty add form', async () => {
    mockGetMenu.mockResolvedValue(menu({ menuId: null, name: null, status: null, items: [] }));
    mount();
    expect(await screen.findByTestId('menu-no-active')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-add-form')).not.toBeInTheDocument();
  });
});

describe('MenuNext — a dish is not listed among the drinks (menu walk 2026-11-11)', () => {
  it('sets a kitchen line apart under "From the kitchen", and never names the menu "Wine List"', async () => {
    mockGetMenu.mockResolvedValue(
      menu({
        name: 'Wine List',
        items: [
          line({ id: 'w1', name: 'Chianti', category: 'red', bottle_price: 48, kitchen_line: false }),
          line({ id: 'k1', name: 'Tiramisu', category: 'dessert', bottle_price: 9, kitchen_line: true }),
        ],
      }),
    );
    mount();
    const drinks = await screen.findAllByTestId('menu-row');
    expect(drinks.map((r) => r.textContent)).toEqual([expect.stringContaining('Chianti')]);
    const kitchen = screen.getByTestId('menu-kitchen');
    expect(kitchen).toHaveTextContent('From the kitchen');
    // What a kitchen line does not do is one press away, in the sheet.
    await openMore();
    expect(screen.getByRole('dialog')).toHaveTextContent('A kitchen line stands on the menu and is carried nowhere');
    expect(screen.getAllByTestId('menu-kitchen-row').map((r) => r.textContent)).toEqual([
      expect.stringContaining('Tiramisu'),
    ]);
    const standing = screen.getByTestId('menu-standing');
    expect(standing).toHaveTextContent('1 drink and 1 dish on the current menu, prices in TRY.');
    expect(standing).not.toHaveTextContent('Wine List');
  });

  it('works the split out itself when an older gateway sends no kitchen_line', async () => {
    mockGetMenu.mockResolvedValue(
      menu({
        items: [
          line({ id: 'k1', name: 'Tiramisu', category: 'dessert', bottle_price: 9 }),
          line({ id: 'w2', name: 'Sauternes', category: 'dessert', vintage: '2015', bottle_price: 80 }),
        ],
      }),
    );
    mount();
    expect((await screen.findAllByTestId('menu-row')).map((r) => r.textContent)).toEqual([
      expect.stringContaining('Sauternes'),
    ]);
    expect(screen.getAllByTestId('menu-kitchen-row')).toHaveLength(1);
  });

  it('a line whose section the owner chose on the first proof reads "set by hand: its section", never "flagged" (walk 2026-11-12)', async () => {
    mockGetMenu.mockResolvedValue(
      menu({ items: [line({ name: 'Soave', category: 'white', status: 'flagged', flag_reason: 'corrected', flag_field: 'category' })] }),
    );
    mount();
    const chip = await onLine('menu-line-status');
    expect(chip).toHaveTextContent('set by hand: its section');
    expect(chip).toHaveAttribute('title', 'A manager set its section after the menu was read. Nothing more is needed.');
    expect(screen.getByTestId('menu-row')).not.toHaveTextContent(/flagged/i);
  });

  it('a menu of drinks only shows no kitchen group', async () => {
    mockGetMenu.mockResolvedValue(menu());
    mount();
    await screen.findAllByTestId('menu-row');
    expect(screen.queryByTestId('menu-kitchen')).not.toBeInTheDocument();
    expect(screen.getByTestId('menu-standing')).toHaveTextContent('1 drink on the current menu, prices in TRY.');
  });
});

describe('MenuNext — money states its own house currency', () => {
  it('prints the HOUSE currency, never a bare dollar sign', async () => {
    mockCurrency.mockResolvedValue(currency({ code: 'TRY' }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ by_glass_price: 62, bottle_price: 900 })] }));
    mount();
    const row = (await screen.findAllByTestId('menu-row'))[0];
    expect(row.textContent).toMatch(/TRY/);
    expect(row.textContent).not.toMatch(/\$62/);
  });

  it('says "currency not recorded" rather than defaulting to a dollar sign', async () => {
    mockCurrency.mockResolvedValue(currency({ code: null }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ by_glass_price: 62 })] }));
    mount();
    const row = (await screen.findAllByTestId('menu-row'))[0];
    expect(row.textContent).toContain('currency not recorded');
    expect(row.textContent).not.toMatch(/\$62/);
  });
});

describe('MenuNext — add', () => {
  it('clears the form on a SUCCESSFUL add, never before', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mockAdd.mockResolvedValue({} as never);
    mount();
    const nameField = await screen.findByLabelText('Name');
    fireEvent.change(nameField, { target: { value: 'American black coffee' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() => expect(mockAdd).toHaveBeenCalled());
    await waitFor(() => expect(nameField).toHaveValue(''));
  });

  it('reads the kept list again after a line is added, so its line count follows the page', async () => {
    mockGetMenu.mockResolvedValue(menu({ menuId: 'm1', items: [] }));
    mockAdd.mockResolvedValue({} as never);
    mockVersions.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockVersions.mockClear();
    mount();
    const nameField = await screen.findByLabelText('Name');
    await waitFor(() => expect(mockVersions).toHaveBeenCalledTimes(1));
    fireEvent.change(nameField, { target: { value: 'Efes' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() => expect(mockAdd).toHaveBeenCalled());
    await waitFor(() => expect(mockVersions).toHaveBeenCalledTimes(2));
  });

  it('keeps the person\'s typed entry after a FAILED add — a draft is not lost on error', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mockAdd.mockRejectedValue(new Error('Forbidden'));
    mount();
    const nameField = await screen.findByLabelText('Name');
    fireEvent.change(nameField, { target: { value: 'American black coffee' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Forbidden'));
    expect(nameField).toHaveValue('American black coffee');
  });

  it('a failed add on an unreachable gateway says so in words', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mockAdd.mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    mount();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Tea' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Mudavym could not be reached just now.'));
    expect(screen.getByRole('alert').textContent).not.toContain('Network Error');
  });

  // ADR 0193: a priced line also sets the linked wine's own price, and the
  // gateway says per line whether it did. A failed price write must not read
  // as a price that moved.
  it('says plainly when the line was added but the house price was NOT updated', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mockAdd.mockResolvedValue({ priceSync: 'failed', priceSyncError: 'the price writer is down' } as never);
    mount();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Barolo' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/NOT updated \(the price writer is down\)/),
    );
  });

  it('says when the house price now follows the line, and says nothing for a line with no price', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mockAdd.mockResolvedValueOnce({ priceSync: 'changed' } as never);
    mount();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Barolo' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() =>
      expect(screen.getByTestId('menu-add-price-note')).toHaveTextContent(/now matches the line/),
    );
    expect(housePriceNote({ priceSync: 'no_price' })).toBeNull();
    expect(housePriceNote({ priceSync: 'not_linked' })).toBeNull();
    expect(housePriceNote({ priceSync: 'stale' })?.text).toMatch(/kept/);
  });
});

describe('MenuNext — the kept source beside the lines (r107 menu-8)', () => {
  afterEach(() => {
    role = 'manager';
  });
  const keptVersions = () =>
    mockVersions.mockResolvedValue({
      current: null,
      lastUsed: null,
      versions: [{ menuId: 'm1', status: 'current', source: { kept: true, mime: 'application/pdf', bytes: 10, failure: null }, linesExtracted: 1 }],
    } as never);

  it('offers a manager the kept source of the current menu, closed until asked for', async () => {
    mockGetMenu.mockResolvedValue(menu({ menuId: 'm1', items: [line({ name: 'Raki' })] }));
    keptVersions();
    mount();
    await openMore();
    expect(await screen.findByRole('button', { name: 'Show the kept menu with the lines' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'The kept menu' })).not.toBeInTheDocument();
  });

  it('offers staff nothing, and a menu with no kept file offers nothing either', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu({ menuId: 'm1', items: [line({ name: 'Raki' })] }));
    keptVersions();
    mount();
    expect(await screen.findByText('Raki')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-source-pane')).not.toBeInTheDocument();
  });
});

describe('MenuNext — discard', () => {
  afterEach(() => {
    role = 'manager';
  });

  it('offers staff no discard: taking a line off the menu is an owner\'s or a manager\'s (ADR 0358 D2)', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Raki' })] }));
    mount();
    expect(await screen.findByText('Raki')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard Raki' })).not.toBeInTheDocument();
  });

  it('names the line it discards, for a screen reader', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Raki' })] }));
    mount();
    expect(await lineButton('Discard Raki')).toBeInTheDocument();
  });

  // r104 walk w-menu: the page's header said 3 lines while the kept list still said 4 for the same menu.
  it('reads the kept list again after a discard, so its line count follows the page', async () => {
    mockGetMenu.mockResolvedValue(menu({ menuId: 'm1', items: [line({ id: 'l9', name: 'Raki' }), line({ id: 'l8', name: 'Efes' })] }));
    mockDiscard.mockResolvedValue(undefined as never);
    mockVersions.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockVersions.mockClear();
    mount();
    const discardRaki = await lineButton('Discard Raki');
    await waitFor(() => expect(mockVersions).toHaveBeenCalledTimes(1));
    fireEvent.click(discardRaki);
    await waitFor(() => expect(mockDiscard).toHaveBeenCalledWith('r1', 'l9'));
    await waitFor(() => expect(mockVersions).toHaveBeenCalledTimes(2));
  });

  // r107 menu-4 (DD-r106-18): a wrong tap had no way back.
  it('says the line was taken off and puts it back on a click, in words that never touch its sale state', async () => {
    mockGetMenu.mockResolvedValueOnce(menu({ items: [line({ id: 'l9', name: 'Raki' }), line({ id: 'l8', name: 'Efes' })] }));
    mockGetMenu.mockResolvedValueOnce(menu({ items: [line({ id: 'l8', name: 'Efes' })] }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Raki' }), line({ id: 'l8', name: 'Efes' })] }));
    mockDiscard.mockResolvedValue({ menuItemId: 'l9', status: 'discarded' });
    mockRestoreLine.mockResolvedValue({ menuItemId: 'l9', status: 'approved' });
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    const said = await screen.findByTestId('menu-off-list-said');
    expect(said).toHaveTextContent('Taken off the list.');
    expect(said).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: 'Put Raki back' }));
    await waitFor(() => expect(mockRestoreLine).toHaveBeenCalledWith('r1', 'l9'));
    expect(await screen.findByTestId('menu-off-list-said')).toHaveTextContent('Raki is back on the menu.');
    expect(screen.getByTestId('menu-off-list-said')).not.toHaveTextContent(/sale/i);
    expect(await screen.findByText('Raki')).toBeInTheDocument();
  });

  it('says the gateway\'s words when the line cannot be put back (the menu is no longer current)', async () => {
    const said = 'The menu this line was on is no longer the current one, so it cannot be put back on the menu. Nothing was changed.';
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Raki' })] }));
    mockDiscard.mockResolvedValue({ menuItemId: 'l9', status: 'discarded' });
    mockRestoreLine.mockRejectedValue({ response: { status: 409, data: { statusCode: 409, message: said } } });
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    fireEvent.click(await screen.findByRole('button', { name: 'Put Raki back' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(said);
  });

  it("a put-back that settles late does not wipe the way back of a line taken off since", async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Raki' }), line({ id: 'l8', name: 'Efes' })] }));
    mockDiscard.mockResolvedValue({ menuItemId: 'l9', status: 'discarded' });
    let settle: (v: { menuItemId: string; status: 'approved' }) => void = () => {};
    mockRestoreLine.mockReturnValue(new Promise((r) => (settle = r)));
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    fireEvent.click(await screen.findByRole('button', { name: 'Put Raki back' }));
    fireEvent.click(await lineButton('Discard Efes'));
    await screen.findByRole('button', { name: /Put Efes back|Putting back/ });
    settle({ menuItemId: 'l9', status: 'approved' });
    await waitFor(() => expect(mockRestoreLine).toHaveBeenCalledWith('r1', 'l9'));
    expect(await screen.findByRole('button', { name: 'Put Efes back' })).toBeInTheDocument();
  });

  it("after a house switch the old house's way back is not offered, so it is never sent to the new house", async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Rose' })] }));
    mockDiscard.mockResolvedValue({ menuItemId: 'l9', status: 'discarded' });
    const view = mount();
    fireEvent.click(await lineButton('Discard Rose'));
    expect(await screen.findByRole('button', { name: 'Put Rose back' })).toBeInTheDocument();
    house = 'r2';
    view.rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MenuNext />
      </QueryClientProvider>,
    );
    // The other house's menu has been read and shown; only then is the old way back checked.
    await waitFor(() => expect(mockGetMenu).toHaveBeenCalledWith('r2'));
    await lineButton('Discard Rose');
    expect(screen.queryByRole('button', { name: 'Put Rose back' })).not.toBeInTheDocument();
    expect(mockRestoreLine).not.toHaveBeenCalled();
  });

  it('discards on click, and reports a failure without pretending the line is gone', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Raki' })] }));
    mockDiscard.mockRejectedValue(new Error('no reason given'));
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    await waitFor(() => expect(mockDiscard).toHaveBeenCalledWith('r1', 'l9'));
    expect(await screen.findByRole('alert')).toHaveTextContent('not discarded');
  });

  it("says the gateway's sentence for a failed discard and offers Retry, which discards the same line again", async () => {
    const said = 'The menu line could not be discarded just now. It is still on the menu and nothing was changed. Try again (connection reset).';
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Raki' })] }));
    mockDiscard.mockRejectedValueOnce({ response: { status: 500, data: { statusCode: 500, message: said } } });
    mockDiscard.mockResolvedValue({ menuItemId: 'l9', status: 'discarded' });
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    const err = await screen.findByTestId('menu-discard-error');
    expect(err).toHaveTextContent(said);
    expect(err).not.toHaveTextContent('Internal server error');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(mockDiscard).toHaveBeenCalledTimes(2));
    expect(mockDiscard).toHaveBeenLastCalledWith('r1', 'l9');
    await waitFor(() => expect(screen.queryByTestId('menu-discard-error')).not.toBeInTheDocument());
  });
});

// r102 menu-motion-4: a row dims while its discard is pending, goes at once on success,
// and a line that turns up later inks in (DD-r103-7).
describe('MenuNext — rows move, they do not jump (r102 menu-motion-4)', () => {
  const rowOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

  it('a pending discard takes the row off at once: it does not wait for the gateway (r110 menu-4)', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Raki' }), line({ id: 'b', name: 'Tea' })] }));
    mockDiscard.mockReturnValue(new Promise(() => {}));
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    await waitFor(() => expect(screen.queryByText('Raki')).not.toBeInTheDocument());
    expect(screen.getByText('Tea')).toBeInTheDocument();
    expect(document.querySelector('[data-state="leaving"]')).toBeNull();
  });

  it('a discarded row goes at once, with no fade state and no wait on the refetch', async () => {
    mockGetMenu.mockResolvedValueOnce(menu({ items: [line({ id: 'a', name: 'Raki' }), line({ id: 'b', name: 'Tea' })] }));
    // The confirming read is slow: the row must already be gone before it answers.
    mockGetMenu.mockReturnValue(new Promise(() => {}));
    mockDiscard.mockResolvedValue(undefined as never);
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    await waitFor(() => expect(screen.queryByText('Raki')).not.toBeInTheDocument());
    expect(screen.getByText('Tea')).toBeInTheDocument();
    expect(document.querySelector('[data-state="leaving"]')).toBeNull();
  });

  it('the first list animates nothing; a line that arrives later is new', async () => {
    mockGetMenu.mockResolvedValueOnce(menu({ items: [line({ id: 'a', name: 'Raki' }), line({ id: 'b', name: 'Tea' })] }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'b', name: 'Tea' }), line({ id: 'c', name: 'Salep' })] }));
    mockDiscard.mockResolvedValue(undefined as never);
    mount();
    await screen.findByText('Raki');
    expect(rowOf('Raki')).not.toHaveAttribute('data-new');
    fireEvent.click(await lineButton('Discard Raki'));
    await screen.findByText('Salep');
    expect(rowOf('Salep')).toHaveAttribute('data-new', 'true');
    expect(rowOf('Tea')).not.toHaveAttribute('data-new');
  });

  it('the stylesheet dims 160 ms and inks a new line in 160 ms: no enter, no wash, no exit hold; reduced motion has none', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, 'menu-rows.css'), 'utf8');
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).toMatch(/\.mdv-row\s*\{[^}]*opacity var\(--dur-hover\)/);
    expect(code).toMatch(/mdv-row-ink var\(--dur-hover\)/);
    expect(code).not.toMatch(/mdv-row-enter|mdv-row-wash|seal-tint|240ms|600ms|data-state='leaving'/);
    // Each rule is pinned by its selector inside the reduce block: the [data-new]
    // rule alone used to satisfy a loose match while the dim kept running.
    const reduced = reducedBlocks(css);
    expect(reduced).toMatch(/\.mdv-row\s*\{\s*transition: none;?\s*\}/);
    expect(reduced).toMatch(/\.mdv-row\[data-new='true'\]\s*\{\s*animation: none;?\s*\}/);
  });
});

// DD-r108-15: #2195's settled gating replaces r103 menu-7's held room (menu-reserve, menu-no-active-reserve).
describe('MenuNext — nothing below the menu is drawn until its read settles (DD-r108-15)', () => {
  it('Locked prices, Menus kept and the footer take no room while the menu read is pending', async () => {
    let settle: (m: ActiveMenu) => void = () => {};
    mockGetMenu.mockReturnValue(new Promise<ActiveMenu>((r) => (settle = r)));
    mount();
    expect(screen.getByText('Reading the menu…')).toBeInTheDocument();
    const below = screen.getByTestId('menu-below');
    expect(below).not.toBeVisible();
    settle(menu());
    await screen.findAllByTestId('menu-row');
    expect(below).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: /^All menus/ }));
    expect(screen.getByTestId('menu-versions-standing')).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: /^Locked prices/ }));
    expect(screen.getByRole('heading', { name: 'Locked prices' })).toBeVisible();
    expect(screen.getByTestId('menu-now')).not.toBeVisible();
    await openMore();
    expect(screen.getByText(/nothing here is a delete/)).toBeInTheDocument();
  });

  it('reads Menus kept once per load, from the start, though it is hidden until the menu settles', async () => {
    let settle: (m: ActiveMenu) => void = () => {};
    mockGetMenu.mockReturnValue(new Promise<ActiveMenu>((r) => (settle = r)));
    mockVersions.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
    mockVersions.mockClear();
    mount();
    await waitFor(() => expect(mockVersions).toHaveBeenCalledTimes(1));
    settle(menu());
    await screen.findAllByTestId('menu-row');
    expect(mockVersions).toHaveBeenCalledTimes(1);
  });

  it('holds no guessed room: no reserve while reading, none under the no-current-menu sentence', async () => {
    let settle: (m: ActiveMenu) => void = () => {};
    mockGetMenu.mockReturnValue(new Promise<ActiveMenu>((r) => (settle = r)));
    mount();
    expect(screen.queryByTestId('menu-reserve')).not.toBeInTheDocument();
    settle(menu({ menuId: null, items: [] }));
    expect(await screen.findByTestId('menu-no-active')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-no-active-reserve')).not.toBeInTheDocument();
    expect(document.querySelector('.mdv-reserve')).toBeNull();
    expect(screen.getByTestId('menu-below')).toBeVisible();
  });
});

describe('MenuNext — a newer menu is due (menu r104 g1)', () => {
  afterEach(() => {
    role = 'manager';
  });
  const dueReply = (state: 'ok' | 'due' | 'overdue') => ({
    current: null,
    lastUsed: null,
    versions: [],
    due: { state, cadence: 'monthly' as const, daysSince: 35 },
  });

  it('says it, under the standing line, to an owner and a manager', async () => {
    for (const r of ['owner', 'manager']) {
      role = r;
      mockGetMenu.mockResolvedValue(menu());
      mockVersions.mockResolvedValue(dueReply('due') as never);
      const { unmount } = mount();
      const said = await screen.findByTestId('menu-due');
      expect(said).toHaveTextContent('This menu was made current 5 weeks ago and you keep it monthly, so a newer one is due.');
      fireEvent.click(within(screen.getByTestId('menu-due')).getByRole('button', { name: 'Read the new one' }));
      expect(screen.getByLabelText('Menu to read')).toBeInTheDocument();
      expect(screen.getByTestId('menu-view-menus')).toBeVisible();
      window.history.replaceState(null, '', '/menu');
      unmount();
    }
  });

  it('tells overdue from due, in words (DD-r108-17)', async () => {
    mockGetMenu.mockResolvedValue(menu());
    mockVersions.mockResolvedValue(dueReply('overdue') as never);
    mount();
    const said = await screen.findByTestId('menu-due');
    expect(said).toHaveTextContent('This menu was made current 5 weeks ago and you keep it monthly, so a newer one is overdue.');
    expect(said).not.toHaveTextContent(/is due\./);
  });

  it('says nothing to staff, and nothing while the menu is not yet due', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu());
    mockVersions.mockResolvedValue(dueReply('due') as never);
    const a = mount();
    await screen.findByTestId('menu-versions-standing');
    expect(screen.queryByTestId('menu-due')).not.toBeInTheDocument();
    a.unmount();

    role = 'manager';
    mockVersions.mockResolvedValue(dueReply('ok') as never);
    mount();
    await screen.findByTestId('menu-versions-standing');
    expect(screen.queryByTestId('menu-due')).not.toBeInTheDocument();
  });
});

describe('MenuNext — the menu as a sheet (menu r104 g3)', () => {
  afterEach(() => {
    role = 'manager';
  });

  it('offers an owner or a manager the sheet, and saves what the gateway sends', async () => {
    mockGetMenu.mockResolvedValue(menu());
    vi.mocked(getMenuSheet).mockResolvedValue('name\r\nRaki\r\n');
    const create = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mount();
    await openMore();
    fireEvent.click(await screen.findByRole('button', { name: 'Download as a sheet' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(getMenuSheet).toHaveBeenCalledWith('export');
    expect(create).toHaveBeenCalled();
    expect(screen.getByTestId('menu-sample')).toHaveTextContent('Sample sheet');
    click.mockRestore();
  });

  it('saves the sheet with a byte-order mark, so Excel opens it as UTF-8', async () => {
    mockGetMenu.mockResolvedValue(menu());
    vi.mocked(getMenuSheet).mockResolvedValue('name\r\nKavaklıdere\r\n');
    let made: Blob | null = null;
    Object.assign(URL, { createObjectURL: (b: Blob) => ((made = b), 'blob:x'), revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mount();
    await openMore();
    fireEvent.click(await screen.findByRole('button', { name: 'Download as a sheet' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    const bytes = await new Promise<Uint8Array>((res) => {
      const fr = new FileReader();
      fr.onload = () => res(new Uint8Array(fr.result as ArrayBuffer));
      fr.readAsArrayBuffer(made as unknown as Blob);
    });
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    click.mockRestore();
  });

  it('says the gateway\'s sentence when its JSON error body arrives as text (the sheet is fetched as text)', async () => {
    mockGetMenu.mockResolvedValue(menu());
    vi.mocked(getMenuSheet).mockRejectedValue({
      response: { status: 403, data: JSON.stringify({ statusCode: 403, message: 'Only an owner or a manager can download the menu as a sheet.' }) },
    });
    mount();
    await openMore();
    fireEvent.click(await screen.findByRole('button', { name: 'Download as a sheet' }));
    expect(await screen.findByTestId('menu-export-error')).toHaveTextContent('Only an owner or a manager can download the menu as a sheet.');
  });

  it('offers staff neither the sheet nor the sample', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu());
    mount();
    await screen.findByTestId('menu-versions-standing');
    expect(screen.queryByRole('button', { name: 'Download as a sheet' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('menu-sample')).not.toBeInTheDocument();
  });

  it('says so when the sheet could not be had, with the gateway\'s words', async () => {
    mockGetMenu.mockResolvedValue(menu());
    vi.mocked(getMenuSheet).mockRejectedValue({ response: { data: { message: 'There is no current menu to download yet.' } } });
    mount();
    await openMore();
    fireEvent.click(await screen.findByRole('button', { name: 'Download as a sheet' }));
    expect(await screen.findByTestId('menu-export-error')).toHaveTextContent('There is no current menu to download yet.');
  });
});

// Menu r21: the page could add and discard a line, never change its price.
describe('MenuNext — a price changes on its line', () => {
  const chianti = () => line({ id: 'w1', name: 'Chianti', category: 'red', by_glass_price: 12, bottle_price: 48, inventory_item_id: 'inv-1', kitchen_line: false });

  async function openEditor(name: string) {
    fireEvent.click(await lineButton(`Change the price of ${name}`));
  }

  it('a manager changes the bottle price; the menu is read again and the answer names the house price', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mockReview.mockResolvedValue({ menuItemId: 'w1', fieldName: 'bottle_price', newValue: '45.5', priceSync: 'changed', priceSyncError: null, priceHeld: [] });
    mount();
    await openEditor('Chianti');
    fireEvent.change(screen.getByLabelText('Bottle price of Chianti'), { target: { value: '45,50' } });
    fireEvent.click(screen.getByTestId('menu-price-save'));
    const note = await screen.findByTestId('menu-price-note');
    expect(mockReview).toHaveBeenCalledTimes(1);
    expect(mockReview).toHaveBeenCalledWith('w1', 'bottle_price', '45,50');
    expect(note).toHaveAttribute('role', 'status');
    expect(note.textContent).toMatch(/^Chianti: the bottle price is now .*45\.50 on the menu, and the house's own bottle price is .*45\.50 too\.$/);
    await waitFor(() => expect(mockGetMenu).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('menu-price-save')).not.toBeInTheDocument();
  });

  it('the boxes open in the house form: a lira house reads "48,00", never "48" or "48.5" (r23 walk)', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [{ ...chianti(), by_glass_price: 12.5 }] }));
    mount();
    await screen.findAllByTestId('menu-row');
    // The row prints the lira first, so the house's money is read before the box opens.
    await waitFor(() => expect(screen.getAllByTestId('menu-row')[0].textContent).toMatch(/TRY|₺/));
    await openEditor('Chianti');
    expect(screen.getByLabelText('Bottle price of Chianti')).toHaveValue('48,00');
    expect(screen.getByLabelText('Glass price of Chianti')).toHaveValue('12,50');
    // Opened and saved untouched, the house form is the price it had: nothing is sent.
    fireEvent.click(screen.getByTestId('menu-price-save'));
    expect(await screen.findByTestId('menu-price-note')).toHaveTextContent('Chianti: no price was changed.');
    expect(mockReview).not.toHaveBeenCalled();
  });

  it('a pound house opens its boxes the English way', async () => {
    mockCurrency.mockResolvedValue(currency({ code: 'GBP', country: 'United Kingdom' }));
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mount();
    await screen.findAllByTestId('menu-row');
    await waitFor(() => expect(screen.getAllByTestId('menu-row')[0].textContent).toMatch(/£/));
    await openEditor('Chianti');
    expect(screen.getByLabelText('Bottle price of Chianti')).toHaveValue('48.00');
  });

  it('an empty box or an unchanged one sends nothing for that price', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mount();
    await openEditor('Chianti');
    fireEvent.change(screen.getByLabelText('Glass price of Chianti'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('menu-price-save'));
    expect(await screen.findByTestId('menu-price-note')).toHaveTextContent('Chianti: no price was changed.');
    expect(mockReview).not.toHaveBeenCalled();
  });

  it('a locked price is said as locked, never as changed', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mockReview.mockResolvedValue({
      menuItemId: 'w1', fieldName: 'by_glass_price', newValue: '14', priceSync: 'locked', priceSyncError: null,
      priceHeld: [{ kind: 'glass', lockId: 'L1', lockedPrice: 12, lockedBy: 'u1', lockedAt: '2026-11-01T10:00:00Z' }],
    });
    mount();
    await openEditor('Chianti');
    fireEvent.change(screen.getByLabelText('Glass price of Chianti'), { target: { value: '14' } });
    fireEvent.click(screen.getByTestId('menu-price-save'));
    const note = await screen.findByTestId('menu-price-note');
    expect(note.textContent).toMatch(/the glass price is now .*14\.00 on the menu, but the house's glass price is locked at .*12\.00, so it was not changed/);
    expect(note.textContent).not.toMatch(/too\./);
  });

  it('a refused price keeps the boxes open and says the gateway\'s reason', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mockReview.mockRejectedValue({ response: { status: 400, data: { message: '"1,250" is not a price: it could be 1250 or 1.25; write it as 1250 or 1.25. Nothing was changed.' } } });
    mount();
    await openEditor('Chianti');
    fireEvent.change(screen.getByLabelText('Bottle price of Chianti'), { target: { value: '1,250' } });
    fireEvent.click(screen.getByTestId('menu-price-save'));
    const note = await screen.findByTestId('menu-price-note');
    expect(note).toHaveAttribute('role', 'alert');
    expect(note).toHaveTextContent('the bottle price was not changed ("1,250" is not a price: it could be 1250 or 1.25');
    expect(screen.getByTestId('menu-price-save')).toBeInTheDocument();
    expect(mockGetMenu).toHaveBeenCalledTimes(1);
  });

  it('a dish says it has no house price', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'k1', name: 'Tiramisu', category: 'dessert', by_glass_price: null, bottle_price: 9, kitchen_line: true })] }));
    mockReview.mockResolvedValue({ menuItemId: 'k1', fieldName: 'bottle_price', newValue: '11', priceSync: 'kitchen_line', priceSyncError: null, priceHeld: [] });
    mount();
    await openEditor('Tiramisu');
    fireEvent.change(screen.getByLabelText('Bottle price of Tiramisu'), { target: { value: '11' } });
    fireEvent.click(screen.getByTestId('menu-price-save'));
    const note = await screen.findByTestId('menu-price-note');
    expect(note.textContent).toMatch(/^Tiramisu: the price is now .*11\.00 on the menu\. A dish has no house price and no stock, so nothing else changed\.$/);
  });

  // r26 (r24 walk): Enter in a price box did not save; the boxes are in two
  // table cells, not a form. Enter saves, Escape puts back and closes.
  it('Enter in a price box saves what the boxes hold, as the Save button does', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mockReview.mockResolvedValue({ menuItemId: 'w1', fieldName: 'bottle_price', newValue: '45.5', priceSync: 'changed', priceSyncError: null, priceHeld: [] });
    mount();
    await openEditor('Chianti');
    const box = screen.getByLabelText('Bottle price of Chianti');
    fireEvent.change(box, { target: { value: '45,50' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByTestId('menu-price-note');
    expect(mockReview).toHaveBeenCalledTimes(1);
    expect(mockReview).toHaveBeenCalledWith('w1', 'bottle_price', '45,50');
  });

  it('a second Enter while the first is saving sends nothing more', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    let settle: (v: Awaited<ReturnType<typeof mockReview>>) => void = () => {};
    mockReview.mockReturnValue(new Promise((r) => { settle = r; }));
    mount();
    await openEditor('Chianti');
    const box = screen.getByLabelText('Bottle price of Chianti');
    fireEvent.change(box, { target: { value: '50' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('menu-price-save')).toBeDisabled());
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(mockReview).toHaveBeenCalledTimes(1);
    settle({ menuItemId: 'w1', fieldName: 'bottle_price', newValue: '50', priceSync: 'changed', priceSyncError: null, priceHeld: [] });
    await screen.findByTestId('menu-price-note');
  });

  it('Enter while an input method is still composing is the method\'s, not a save', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mount();
    await openEditor('Chianti');
    const box = screen.getByLabelText('Bottle price of Chianti');
    fireEvent.change(box, { target: { value: '50' } });
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(mockReview).not.toHaveBeenCalled();
    expect(screen.getByTestId('menu-price-save')).toBeInTheDocument();
  });

  it('Escape closes the boxes, sends nothing, and the next open starts from the stored price', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mount();
    await openEditor('Chianti');
    const box = screen.getByLabelText('Bottle price of Chianti');
    fireEvent.change(box, { target: { value: '99' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByTestId('menu-price-save')).not.toBeInTheDocument();
    expect(mockReview).not.toHaveBeenCalled();
    await openEditor('Chianti');
    expect(screen.getByLabelText('Bottle price of Chianti')).not.toHaveValue('99');
  });

  it('opening puts the cursor in the first box; Escape gives it back to "Change price"', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mount();
    await openEditor('Chianti');
    const glass = screen.getByLabelText('Glass price of Chianti');
    expect(glass).toHaveFocus();
    fireEvent.keyDown(glass, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Change the price of Chianti' })).toHaveFocus();
  });

  // r21 production-build walk: staff were handed Glass/Bottle boxes on the
  // add form, and a priced add came back "Request failed with status code 403".
  it('staff add a line with no price boxes, and are told it stands unpriced', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mockAdd.mockResolvedValue({} as never);
    mount();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Raki' } });
    expect(screen.queryByLabelText('Glass')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Bottle or price')).not.toBeInTheDocument();
    expect(screen.getByTestId('menu-add-unpriced').textContent).toMatch(/no price; an owner or a manager sets it/);
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() => expect(mockAdd).toHaveBeenCalled());
    const sent = mockAdd.mock.calls[0][1] as { by_glass_price?: number; bottle_price?: number };
    expect(sent.by_glass_price).toBeUndefined();
    expect(sent.bottle_price).toBeUndefined();
  });

  it('a price typed before the role became staff is not sent', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mockAdd.mockResolvedValue({} as never);
    const view = mount();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Raki' } });
    fireEvent.change(screen.getByLabelText('Bottle or price'), { target: { value: '30' } });
    role = 'staff';
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MenuNext />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Add to menu/ }));
    await waitFor(() => expect(mockAdd).toHaveBeenCalled());
    expect((mockAdd.mock.calls[0][1] as { bottle_price?: number }).bottle_price).toBeUndefined();
  });

  it('a manager keeps the price boxes', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    mount();
    await screen.findByLabelText('Name');
    expect(screen.getByLabelText('Glass')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-add-unpriced')).not.toBeInTheDocument();
  });

  it('a refused add says the gateway\'s words, not the status', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [] }));
    const said = 'Only managers and owners can put a price on the current menu: it sets the house\'s own price. Nothing was added.';
    mockAdd.mockRejectedValue(Object.assign(new Error('Request failed with status code 403'), { response: { status: 403, data: { message: said } } }));
    mount();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Raki' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(said));
  });

  it('staff are offered no price change', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu({ items: [chianti()] }));
    mount();
    await screen.findAllByTestId('menu-row');
    expect(screen.queryByTestId('menu-price-edit')).not.toBeInTheDocument();
  });
});

// r106 menu-3 (walk r105 finding 2): at 375 px the lines table was 703 wide in a 341 box, with
// Change price and Discard off-screen. Below 600 px each line is a stacked card, its actions 44 px.
describe('MenuNext — one row for every width, not a table to scroll (r106 menu-3)', () => {
  it('a line is a list row that shows its price and opens to its actions', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Raki' })] }));
    mount();
    const row = (await screen.findAllByTestId('menu-row'))[0];
    expect(row.tagName).toBe('LI');
    expect(row.closest('table')).toBeNull();
    const opener = within(row).getByRole('button', { name: /^Raki/ });
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    expect(within(row).queryByRole('button', { name: 'Discard Raki' })).toBeNull();
    fireEvent.click(opener);
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    expect(within(row).getByRole('button', { name: 'Discard Raki' })).toBeInTheDocument();
    fireEvent.click(opener);
    expect(opener).toHaveAttribute('aria-expanded', 'false');
  });

  it('the narrow rule gives every action 44 px and adds no animation or transition', async () => {
    const css = readFileSync('src/pages/menu/next/menu-rows.css', 'utf8');
    const narrow = css.slice(css.indexOf('@media (max-width: 599px)'));
    expect(narrow).toContain('min-height: 44px');
    expect(narrow).toContain('.mdv-cards .mdv-acts');
    expect(narrow).not.toMatch(/animation|transition/);
  });
});

describe('MenuNext — the menu reads in its printed order, under its own sections (r108 menu-g14)', () => {
  it('groups the drinks under their sections where each first appears, keeping the order the menu came in', async () => {
    mockGetMenu.mockResolvedValue(
      menu({
        items: [
          line({ id: 'r1', name: 'Syrah', category: 'Red' }),
          line({ id: 'w1', name: 'Soave', category: 'White' }),
          line({ id: 'r2', name: 'Barbera', category: 'Red' }),
          line({ id: 'n1', name: 'House pour', category: null }),
        ],
      }),
    );
    mount();
    await screen.findAllByTestId('menu-row');
    const read = [...screen.getByTestId('menu-now').querySelectorAll('[data-testid="menu-section-row"], [data-testid="menu-row"]')]
      .map((r) => (r.getAttribute('data-testid') === 'menu-section-row' ? `# ${r.textContent}` : within(r as HTMLElement).queryByText(/Syrah|Soave|Barbera|House pour/)?.textContent))
      .filter(Boolean);
    expect(read).toEqual(['# Red', 'Syrah', 'Barbera', '# White', 'Soave', '# No section', 'House pour']);
  });

  it('a menu of one section shows no sub-heading', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', category: 'Red' }), line({ id: 'b', name: 'Other', category: 'Red' })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    expect(screen.queryAllByTestId('menu-section-row')).toHaveLength(0);
  });

  // r111 menu-r111-7 (walk F3): a heading already says the section, so a line under it does not repeat it.
  it('kitchen lines stand under their section headings and do not repeat the section', async () => {
    mockGetMenu.mockResolvedValue(
      menu({
        items: [
          line({ id: 'k1', name: 'Haydari', category: 'Mezeler', kitchen_line: true }),
          line({ id: 'k2', name: 'Kebap', category: 'Mains', kitchen_line: true }),
        ],
      }),
    );
    mount();
    const rows = await screen.findAllByTestId('menu-kitchen-row');
    const kitchen = screen.getByTestId('menu-kitchen');
    expect(within(kitchen).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Mezeler', 'Mains']);
    expect(rows[0]).not.toHaveTextContent('Mezeler');
  });

  it('kitchen lines of one section say it on the line, with no heading for it', async () => {
    mockGetMenu.mockResolvedValue(
      menu({ items: [line({ id: 'k1', name: 'Haydari', category: 'Mezeler', kitchen_line: true }), line({ id: 'k2', name: 'Kebap', category: 'Mezeler', kitchen_line: true })] }),
    );
    mount();
    const rows = await screen.findAllByTestId('menu-kitchen-row');
    expect(within(screen.getByTestId('menu-kitchen')).queryByRole('heading', { level: 3 })).toBeNull();
    expect(rows[0]).toHaveTextContent('Mezeler');
  });

  it('a manager can still correct the section of a line when its column is gone', async () => {
    mockGetMenu.mockResolvedValue(
      menu({
        items: [
          line({ id: 'k1', name: 'Haydari', category: 'Mezeler', kitchen_line: true }),
          line({ id: 'k2', name: 'Kebap', category: 'Mains', kitchen_line: true }),
        ],
      }),
    );
    mount();
    const rows = await screen.findAllByTestId('menu-kitchen-row');
    await openLines(rows[0]);
    fireEvent.click(within(rows[0]).getByRole('button', { name: /^Correct/ }));
    expect(within(rows[0]).getByDisplayValue('Mezeler')).toBeInTheDocument();
  });
});

describe('MenuNext — the taken-off sentence is in view, and the controls are 44 px on a phone (r108 menu-3)', () => {
  const proto = Element.prototype as { scrollIntoView?: unknown };
  const had = Object.prototype.hasOwnProperty.call(proto, 'scrollIntoView');
  const before = proto.scrollIntoView;
  afterEach(() => {
    if (had) proto.scrollIntoView = before;
    else delete proto.scrollIntoView;
  });

  it('jumps the sentence into view the moment a line is taken off: instant, once, never before', async () => {
    const spy = vi.fn();
    proto.scrollIntoView = spy;
    mockGetMenu.mockResolvedValueOnce(menu({ items: [line({ id: 'l9', name: 'Raki' }), line({ id: 'l8', name: 'Efes' })] }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l8', name: 'Efes' })] }));
    mockDiscard.mockResolvedValue({ menuItemId: 'l9', status: 'discarded' });
    mount();
    const discard = await lineButton('Discard Raki');
    expect(spy).not.toHaveBeenCalled();
    fireEvent.click(discard);
    const said = await screen.findByTestId('menu-off-list-said');
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.instances[0]).toBe(said);
    expect(spy).toHaveBeenCalledWith({ block: 'nearest', behavior: 'instant' });
  });

  it('holds the sentence to the bottom of the screen, clear of the phone bar, so the way back is in reach from any line', () => {
    const css = readFileSync('src/pages/menu/next/menu-page.css', 'utf8');
    expect(css).toMatch(/\.menu-dock \{ position: sticky; bottom: 16px/);
    expect(Number(css.slice(css.indexOf('@media (max-width: 767px)')).match(/\.menu-dock \{ bottom: (\d+)px/)![1])).toBeGreaterThanOrEqual(64);
  });

  it('puts the controls on the 44 px rule, and the rule is static', () => {
    const next = readFileSync('src/pages/menu/next/MenuNext.tsx', 'utf8');
    // Put back may also wait on another action in flight (#2609 adds `|| discard.isPending`): the 44 px class is what is pinned.
    expect(next).toMatch(/busy=\{putting\}[^>]*className="cl-btn cl-focus mdv-touch"/);
    expect(next).toMatch(/type="submit" className="cl-btn cl-focus mdv-touch"/);
    expect(readFileSync('src/pages/menu/next/MenuSheetButton.tsx', 'utf8')).toMatch(/className="mdv-link cl-focus mdv-touch"/);
    const css = readFileSync('src/pages/menu/next/menu-rows.css', 'utf8');
    // The @media block that holds .mdv-touch, wherever later 599px blocks land (r110 menu-3).
    const rule = css.slice(css.lastIndexOf('@media (max-width: 599px)', css.indexOf('.mdv-touch {')), css.indexOf('\n}\n', css.indexOf('.mdv-touch {')));
    expect(rule).toContain('.mdv-touch');
    expect(rule).toContain('min-height: 44px');
    expect(rule).not.toMatch(/transition|animation/);
  });
});

describe('MenuNext — a line shows what the menu prints beside it (r108 menu-g10)', () => {
  it('the whole description and the marks as printed, once the line is open', async () => {
    const long = 'Red lentils, cumin and lemon, slow cooked the way the house has made it since the first winter';
    mockGetMenu.mockResolvedValue(menu({ items: [line({ description: long, printed_marks: ['V', 'GF'] })] }));
    mount();
    const desc = await onLine('menu-line-description');
    expect(desc).toHaveTextContent(long);
    // The whole of it, never cut to one line with the rest in a hover title.
    expect(desc).not.toHaveClass('mdv-line-desc');
    const marks = screen.getByTestId('menu-line-marks');
    expect(marks).toHaveAttribute('aria-label', 'Marks as printed on the menu: V, GF');
    expect(within(marks).getByText('as printed on the menu')).toBeInTheDocument();
  });

  it('a scanned line says its marks were read from the scan, not that the menu printed them', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ source: 'scan', printed_marks: ['GF'] })] }));
    mount();
    const marks = await onLine('menu-line-marks');
    expect(marks).toHaveAttribute('aria-label', 'Marks as read from the scan, check them on the menu: GF');
    expect(within(marks).queryByText('as printed on the menu')).toBeNull();
  });

  it('a line with no description and no marks shows neither, and claims nothing', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ description: null, printed_marks: null })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    expect(screen.queryByTestId('menu-line-description')).toBeNull();
    expect(screen.queryByTestId('menu-line-marks')).toBeNull();
  });

  it('r111 menu-g3: the name in the second printed language sits under the name; none when the menu prints one', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ printed_name_alt: 'Lentil soup' })] }));
    mount();
    const alt = await onLine('menu-line-name-alt');
    expect(alt).toHaveTextContent('Lentil soup');
    cleanup();
    mockGetMenu.mockResolvedValue(menu({ items: [line({ printed_name_alt: null })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    expect(screen.queryByTestId('menu-line-name-alt')).toBeNull();
  });

  it('r113 menu-g2b: the options the menu prints sit under the line; none when it prints none', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ printed_options: [{ label: 'add cheddar', delta_minor: 4000, price_kind: 'add' }, { label: 'no onion', delta_minor: null, price_kind: null }] })] }));
    mount();
    const said = await onLine('menu-line-options');
    expect(said.textContent).toMatch(/^Options: add cheddar \+.*40.*, no onion$/);
    cleanup();
    mockGetMenu.mockResolvedValue(menu({ items: [line({ printed_options: null })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    expect(screen.queryByTestId('menu-line-options')).toBeNull();
  });

  it('r115: a row that shows no price says its options as labels, never a delta beside no price (ADR 0403 item 5)', async () => {
    const options = [{ label: 'extra glass', delta_minor: 900, price_kind: 'add' as const }];
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Chianti', bottle_price: null, by_glass_price: null, printed_sizes: null, printed_options: options })] }));
    mount();
    expect((await onLine('menu-line-options')).textContent).toBe('Options: extra glass');
    cleanup();
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Barolo', printed_options: options })] }));
    mount();
    expect((await onLine('menu-line-options')).textContent).toMatch(/^Options: extra glass \+.*9/);
  });

  it('the description stays one line: menu-rows.css ellipsises it', () => {
    const css = readFileSync(`${__dirname}/menu-rows.css`, 'utf8');
    expect(css).toMatch(/\.mdv-line-desc\s*\{[^}]*white-space:\s*nowrap[^}]*text-overflow:\s*ellipsis/);
  });
});

describe('MenuNext — a current line lists every size it prints (r110 menu-r110-5, r109 g3 web)', () => {
  const SIZES = [
    { label: '20 cl', ml: 200, price: 450 },
    { label: '35 cl', ml: 350, price: 700 },
  ];
  it('each size with its label and price as printed, beside the glass and bottle the menu sets', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Yeni Rakı', by_glass_price: 450, bottle_price: 1200, printed_sizes: SIZES })] }));
    mount();
    const sizes = await onLine('menu-line-sizes');
    expect(sizes.getAttribute('aria-label')).toMatch(/^Sizes as printed on the menu: 20 cl .*450.*, 35 cl .*700/);
    expect(sizes).toHaveTextContent(/Raise prices and the downloaded sheet leave these sizes as they are/);
    expect(sizes.closest('[data-testid="menu-row"]')).not.toBeNull();
  });

  it('one size, or none, is no list of sizes', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ printed_sizes: [SIZES[0]] }), line({ id: 'l2', name: 'Çay', printed_sizes: null })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    expect(screen.queryByTestId('menu-line-sizes')).toBeNull();
  });

  it('the sizes line holds still: menu-rows.css gives it no motion', () => {
    const css = readFileSync(`${__dirname}/menu-rows.css`, 'utf8');
    const block = css.match(/\.mdv-line-sizes\s*\{[^}]*\}/)?.[0] ?? '';
    expect(block).toMatch(/flex-wrap:\s*wrap/);
    expect(block).not.toMatch(/animation|transition/);
  });
});

// r110 menu-4: the sentence and the row go at click, a failure restores both, and a line taken
// off has a way back after a reload (the fold reads the gateway's list, not this page's memory).
describe('MenuNext — a discard is said at once, rolls back on failure, and can be put back after a reload (r110 menu-4)', () => {
  const listDiscarded = vi.mocked(listDiscardedMenuLines);
  beforeEach(() => {
    listDiscarded.mockReset();
    listDiscarded.mockResolvedValue({ lines: [], truncated: false });
  });

  it('says "Taken off the list." before the gateway answers', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Raki' })] }));
    mockDiscard.mockReturnValue(new Promise(() => {}));
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    expect(await screen.findByTestId('menu-off-list-said')).toHaveTextContent('Taken off the list.');
    expect(mockDiscard).toHaveBeenCalledWith('r1', 'l9');
  });

  it('a failed discard brings the row back and says so (with Retry); the sentence of taking off is withdrawn', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l9', name: 'Raki' }), line({ id: 'l8', name: 'Efes' })] }));
    mockDiscard.mockRejectedValue(new Error('boom'));
    mount();
    fireEvent.click(await lineButton('Discard Raki'));
    expect(await screen.findByTestId('menu-discard-error')).toHaveTextContent('not discarded');
    expect(await lineButton('Discard Raki')).toBeInTheDocument();
    expect(screen.queryByText('Taken off the list.', { exact: false })).not.toBeInTheDocument();
  });

  // r110 review R5: the snapshot was the whole menu, so an earlier failure brought back a later discard.
  it('two discards in flight: the first fails after the second succeeded, and only the first comes back, said by name', async () => {
    const server = new Set(['a', 'b', 'c']);
    const names: Record<string, string> = { a: 'Aaa', b: 'Bbb', c: 'Ccc' };
    mockGetMenu.mockImplementation(async () =>
      menu({ items: ['a', 'b', 'c'].filter((id) => server.has(id)).map((id) => line({ id, name: names[id] })) }),
    );
    let failA: (e: unknown) => void = () => {};
    let okB: () => void = () => {};
    mockDiscard.mockImplementation((_r: string, id: string) =>
      id === 'a'
        ? new Promise((_ok, no) => { failA = no; })
        : new Promise((ok) => { okB = () => { server.delete('b'); ok({ menuItemId: 'b', status: 'discarded' }); }; }),
    );
    mount();
    fireEvent.click(await lineButton('Discard Aaa'));
    fireEvent.click(await lineButton('Discard Bbb'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Discard Bbb' })).not.toBeInTheDocument());
    okB();
    await waitFor(() => expect(mockGetMenu.mock.calls.length).toBeGreaterThan(1)).catch(() => {});
    failA({ response: { status: 500, data: { message: 'Aaa could not be discarded just now.' } } });
    const err = await screen.findByTestId('menu-discard-error');
    expect(err).toHaveTextContent('Aaa could not be discarded just now.');
    expect(await lineButton('Discard Aaa')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard Ccc' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard Bbb' })).not.toBeInTheDocument();
    expect(screen.getAllByTestId('menu-discard-error')).toHaveLength(1);
  });

  it('after a reload the fold lists the discarded lines, and Put back restores one', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l8', name: 'Efes' })] }));
    listDiscarded.mockResolvedValueOnce({ lines: [{ id: 'l9', name: 'Rose' }], truncated: false });
    listDiscarded.mockResolvedValue({ lines: [], truncated: false });
    mockRestoreLine.mockResolvedValue({ menuItemId: 'l9', status: 'approved' });
    mount();
    await openMore();
    const fold = await screen.findByTestId('menu-discarded-fold');
    expect(fold).toHaveTextContent('Lines taken off the menu (1)');
    expect(within(fold).getByText('Rose')).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole('button', { name: 'Put Rose back' }));
    await waitFor(() => expect(mockRestoreLine).toHaveBeenCalledWith('r1', 'l9'));
    expect(await screen.findByTestId('menu-off-list-said')).toHaveTextContent('Rose is back on the menu.');
    await waitFor(() => expect(screen.queryByTestId('menu-discarded-fold')).not.toBeInTheDocument());
  });

  it('a failed read of the list is said, not an empty fold', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l8', name: 'Efes' })] }));
    listDiscarded.mockRejectedValue(new Error('boom'));
    mount();
    await openMore();
    expect(await screen.findByTestId('menu-discarded-error')).toHaveTextContent('could not be read just now');
  });

  it('staff are not offered the fold, and it is not read for them', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'l8', name: 'Efes' })] }));
    mount();
    await screen.findByText('Efes');
    expect(listDiscarded).not.toHaveBeenCalled();
    expect(screen.queryByTestId('menu-discarded-fold')).not.toBeInTheDocument();
  });

  it('the new sentence and fold carry no animation (reduced motion needs nothing to switch off)', () => {
    const src = readFileSync('src/pages/menu/next/MenuNext.tsx', 'utf8');
    const at = src.indexOf('menu-discarded-fold');
    expect(src.slice(at, at + 2500)).not.toMatch(/transition|animation|@keyframes/);
  });
});

describe('Print the menu (r110 menu-g3)', () => {
  it('any member, staff too, opens the print page in its own tab from the current menu', async () => {
    role = 'staff';
    mockGetMenu.mockResolvedValue(menu());
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mount();
    await openMore();
    const btn = await screen.findByRole('button', { name: 'Print the menu' });
    fireEvent.click(btn);
    expect(open).toHaveBeenCalledWith('/menu/print', '_blank');
    open.mockRestore();
  });
});

describe('MenuNext — what changed (r111 menu-g5)', () => {
  afterEach(() => {
    role = 'manager';
  });

  it('shows staff the "What changed since" fold for the current menu, read-only', async () => {
    role = 'staff';
    vi.mocked(getMenuChanges).mockResolvedValueOnce({
      since: '2026-11-28T10:00:00Z',
      diff: { changed: [], added: [{ name: 'Baklava', section: null }], gone: [], notCompared: [] },
    });
    mockGetMenu.mockResolvedValue({ ...menu({ menuId: 'm1', items: [line({ name: 'Raki' })] }), changedSince: '2026-11-28T10:00:00Z' });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /What changed since/ }));
    await screen.findByText('New: Baklava');
    expect(screen.getByText('New: Baklava')).toBeInTheDocument();
    expect(vi.mocked(getMenuChanges)).toHaveBeenCalledWith('m1');
  });
});

describe('MenuNext — "Sold out today" on a current line, for every role (r112 menu-g1)', () => {
  const LATER = '2999-01-01T02:00:00.000Z';
  const ENDED = '2000-01-01T02:00:00.000Z';

  for (const who of ['staff', 'manager']) {
    it(`${who}: marks a line, says until 05:00 and that guests see it within a minute, and reads the menu again`, async () => {
      role = who;
      mockSoldOut.mockReset();
      mockGetMenu.mockResolvedValueOnce(menu({ items: [line({ id: 'a', name: 'Lamb shank' })] }));
      mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Lamb shank', sold_out_until: LATER })] }));
      mockSoldOut.mockResolvedValue({ menuItemId: 'a', soldOut: true, until: LATER, changed: true, said: 'Sold out until 05:00. Guests see it within a minute.' });
      mount();
      const toggle = await lineButton('Mark Lamb shank sold out today');
      expect(toggle).toHaveTextContent('Sold out today');
      expect(toggle).toHaveClass('mdv-sold-out');
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(toggle);
      await waitFor(() => expect(mockSoldOut).toHaveBeenCalledWith('r1', 'a', true));
      expect(await screen.findByTestId('menu-sold-out-note')).toHaveTextContent('Lamb shank: Sold out until 05:00. Guests see it within a minute.');
      const back = await lineButton('Put Lamb shank back on today');
      expect(back).toHaveAttribute('aria-pressed', 'true');
      expect(back.closest('li')).toHaveAttribute('data-sold-out', 'true');
    });
  }

  it('a live mark strikes the name through and offers Back on; an ended mark is no mark', async () => {
    mockSoldOut.mockReset();
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Lamb shank', sold_out_until: LATER }), line({ id: 'b', name: 'Pilav', sold_out_until: ENDED })] }));
    mockSoldOut.mockResolvedValue({ menuItemId: 'a', soldOut: false, until: null, changed: true, said: 'Back on the menu. Guests see it within a minute.' });
    mount();
    const back = await lineButton('Put Lamb shank back on today');
    expect(back.closest('li')).toHaveAttribute('data-sold-out', 'true');
    const pilav = screen.getByRole('button', { name: 'Mark Pilav sold out today' });
    expect(pilav.closest('li')).not.toHaveAttribute('data-sold-out');
    fireEvent.click(back);
    await waitFor(() => expect(mockSoldOut).toHaveBeenCalledWith('r1', 'a', false));
  });

  it('a refusal is said under the line in the gateway words', async () => {
    mockSoldOut.mockReset();
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Lamb shank' })] }));
    mockSoldOut.mockRejectedValue(new Error('That line is on a menu that is not the current one'));
    mount();
    fireEvent.click(await lineButton('Mark Lamb shank sold out today'));
    const note = await screen.findByTestId('menu-sold-out-note');
    expect(note).toHaveAttribute('role', 'alert');
    expect(note).toHaveTextContent('Lamb shank was not changed');
  });

  it('a sold-out line keeps its ink (the name is struck through, never dimmed below reading), and the toggle is 44 px', () => {
    const css = readFileSync(join(__dirname, 'menu-rows.css'), 'utf8');
    expect(css).toMatch(/\.mdv-row \{\s*transition: opacity var\(--dur-hover\) var\(--ease-house\);/);
    expect(css).not.toMatch(/data-sold-out/);
    expect(readFileSync(join(__dirname, 'menu-page.css'), 'utf8')).toMatch(/\.menu-line\[data-sold-out='true'\] \.menu-line__title \{ text-decoration: line-through/);
    expect(css).toMatch(/\.mdv-sold-out \{\s*min-height: 44px;\s*min-width: 44px;/);
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.mdv-row \{\s*transition: none;/);
    // No exit animation and no keyframes for the mark.
    expect(css).not.toMatch(/sold-out[^{]*\{[^}]*animation/);
  });
});

describe('MenuNext — the till\'s price beside the menu\'s (r112 menu-g3)', () => {
  const till = (over: Partial<TillPrices> = {}): TillPrices => ({
    menuId: 'm', currency: 'TRY', exponent: 2, since: '2026-11-19T00:00:00Z', checksRead: 15, said: null, reason: null, timezone: 'Europe/Istanbul',
    lines: [{ menuItemId: 'a', name: 'Kuzu incik', tillMinor: 22000, menuMinor: 21000, sales: 14, of: 15, firstSale: '2026-11-19T12:00:00Z', pairedBy: 'good' }],
    ...over,
  });

  it('says what the till rang and what the menu says, never "wrong", to an owner or a manager', async () => {
    role = 'manager';
    mockTill.mockClear();
    mockTill.mockResolvedValueOnce(till());
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 }), line({ id: 'b', name: 'Pilav' })] }));
    mount();
    const said = await onLine('menu-till-price');
    expect(said.textContent).toBe(`The till rang ${formatMoney(220, 'TRY')} on 14 of 15 sales since 19 Nov; the menu says ${formatMoney(210, 'TRY')}.`);
    expect(said.textContent).not.toMatch(/wrong/i);
    expect(screen.getAllByTestId('menu-till-price')).toHaveLength(1);
    expect(mockTill).toHaveBeenCalledWith('r1');
  });

  it('holds the rows until the till read settles, so its sentence never pushes a painted row down (r115 menu-6)', async () => {
    role = 'manager';
    mockTill.mockClear();
    let release: (t: TillPrices) => void = () => {};
    mockTill.mockReturnValueOnce(new Promise<TillPrices>((r) => { release = r; }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 })] }));
    mount();
    await waitFor(() => expect(mockTill).toHaveBeenCalledWith('r1'));
    await new Promise((r) => setTimeout(r, 50));
    expect(mockGetMenu).toHaveBeenCalled();
    expect(screen.queryAllByTestId('menu-row')).toHaveLength(0);
    expect(screen.getByText('Reading the menu…')).toBeInTheDocument();
    release(till());
    const said = await onLine('menu-till-price');
    expect(screen.getAllByTestId('menu-row')).toHaveLength(1);
    expect(said).toBeInTheDocument();
  });

  it('a till read that fails does not hold the rows back', async () => {
    role = 'manager';
    mockTill.mockClear();
    mockTill.mockRejectedValueOnce(new Error('Request failed with status code 500'));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 })] }));
    mount();
    expect(await screen.findAllByTestId('menu-row')).toHaveLength(1);
  });

  it('staff are not shown what the till rang and make no till call: it counts the house\'s sales, which staff do not see', async () => {
    role = 'staff';
    mockTill.mockClear();
    mockTill.mockResolvedValue(till());
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    await new Promise((r) => setTimeout(r, 30));
    expect(mockTill).not.toHaveBeenCalled();
    expect(screen.queryByTestId('menu-till-price')).not.toBeInTheDocument();
    expect(screen.queryByTestId('menu-till-note')).not.toBeInTheDocument();
  });

  it('a till read that failed says so, instead of looking like a till that agrees', async () => {
    role = 'manager';
    mockTill.mockClear();
    mockTill.mockRejectedValueOnce(new Error('Request failed with status code 500'));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 })] }));
    mount();
    const note = await screen.findByTestId('menu-till-note');
    expect(note).toHaveTextContent("The till's prices could not be read just now");
    expect(screen.queryByTestId('menu-till-price')).not.toBeInTheDocument();
  });

  it('a house whose money could not be compared says the gateway\'s reason', async () => {
    role = 'manager';
    mockTill.mockClear();
    mockTill.mockResolvedValueOnce(till({ currency: null, exponent: null, lines: [], reason: 'The house has no money set, so the till\'s prices cannot be read as its money.' }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 })] }));
    mount();
    expect(await screen.findByTestId('menu-till-note')).toHaveTextContent('The house has no money set');
  });

  it('a price saved from this page reads the till again, so the sentence never compares with the old price', async () => {
    role = 'manager';
    mockTill.mockClear();
    mockTill.mockResolvedValue(till());
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210, by_glass_price: null })] }));
    mockReview.mockResolvedValue({ menuItemId: 'a', fieldName: 'bottle_price', newValue: '220', priceSync: 'changed', priceSyncError: null, priceHeld: [] });
    mount();
    await onLine('menu-till-price');
    expect(mockTill).toHaveBeenCalledTimes(1);
    fireEvent.click(await lineButton('Change the price of Kuzu incik'));
    fireEvent.change(screen.getByLabelText('Bottle price of Kuzu incik'), { target: { value: '220' } });
    fireEvent.click(screen.getByTestId('menu-price-save'));
    await screen.findByTestId('menu-price-note');
    await waitFor(() => expect(mockTill).toHaveBeenCalledTimes(2));
  });

  it('uses the money\'s own exponent, and says when the read stopped early', () => {
    const yen = till({ currency: 'JPY', exponent: 0, said: 'read the latest 20000 checks', lines: [{ ...till().lines[0], tillMinor: 1300, menuMinor: 1200 }] });
    expect(tillWords(yen, 'a')).toBe(`The till rang ${formatMoney(1300, 'JPY')} on 14 of 15 sales since 19 Nov (read the latest 20000 checks); the menu says ${formatMoney(1200, 'JPY')}.`);
    expect(tillWords(till({ exponent: null }), 'a')).toBeNull();
    expect(tillWords(till(), 'b')).toBeNull();
    expect(tillWords(undefined, 'a')).toBeNull();
  });

  it('r113: "since" is the house\'s day, never the browser\'s, and says so when the device\'s clock stands in', () => {
    // 22:30 UTC on 19 Nov is 01:30 on 20 Nov in Istanbul and 14:30 on 19 Nov in Los Angeles.
    const late = (timezone: string | null | undefined) => till({ timezone, lines: [{ ...till().lines[0], firstSale: '2026-11-19T22:30:00Z' }] });
    expect(tillWords(late('Europe/Istanbul'), 'a')).toContain('sales since 20 Nov;');
    expect(tillWords(late('America/Los_Angeles'), 'a')).toContain('sales since 19 Nov;');
    for (const zone of [null, undefined, 'Mars/Olympus']) {
      expect(tillWords(late(zone), 'a')).toMatch(/sales since (19|20) Nov on this device's clock;/);
    }
  });

  it('the sentence arrives on menu-settle (320 ms, 6 px, house curve) and does not animate under reduced motion', () => {
    const css = readFileSync(join(__dirname, 'menu-settle.css'), 'utf8');
    expect(css).toMatch(/\.mdv-settle \{\s*animation: mdv-settle var\(--dur-settle\) var\(--ease-house\);/);
    expect(css).toMatch(/translateY\(6px\)/);
    expect(css.slice(css.indexOf('prefers-reduced-motion: reduce'))).toMatch(/\.mdv-settle \{\s*animation: none;/);
  });
});

describe('MenuNext — what the till says about this menu (r113 menu-g1)', () => {
  const cover = vi.mocked(getTillCoverage);
  afterEach(() => {
    role = 'manager';
  });
  const reply = {
    menuId: 'm1', timezone: 'Europe/Istanbul', timezoneReason: null, reason: null, since: '2026-11-09T12:00:00.000Z', checksRead: 40, said: null,
    tillOnly: [{ name: 'Lamb shank special', rings: 14 }], tillOnlyMore: 0, notCompared: [], notComparedMore: 0,
    notRung: [{ menuItemId: 'b', name: 'Chianti', kind: 'drink' as const }], judgedKinds: ['drink' as const], unjudgedKinds: [], notRungWhy: null, judgedLines: 2, unknownAge: 0,
  };

  it('an owner sees the fold under the table, and it reads the till only when opened', async () => {
    role = 'owner';
    cover.mockReset();
    cover.mockResolvedValue(reply);
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Barolo' })] }));
    mount();
    await openMore();
    const fold = await screen.findByRole('button', { name: /What the till says about this menu/ });
    expect(cover).not.toHaveBeenCalled();
    fireEvent.click(fold);
    expect(await screen.findByText(/no current line has that name or its good: Lamb shank special \(14\)/)).toBeInTheDocument();
    expect(screen.getByText('Not rung since 9 Nov: Chianti.')).toBeInTheDocument();
    expect(cover).toHaveBeenCalledWith('r1');
  });

  it('staff are not shown the fold and make no call: it counts the house\'s sales', async () => {
    role = 'staff';
    cover.mockReset();
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Barolo' })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('menu-till-coverage')).not.toBeInTheDocument();
    expect(cover).not.toHaveBeenCalled();
  });
});

describe('MenuNext — the till prices into a new draft (r113 menu-g2)', () => {
  const till = (): TillPrices => ({
    menuId: 'm1', currency: 'TRY', exponent: 2, since: '2026-11-19T00:00:00Z', checksRead: 15, said: null, reason: null,
    lines: [{ menuItemId: 'a', name: 'Kuzu incik', tillMinor: 22000, menuMinor: 21000, sales: 14, of: 15, firstSale: '2026-11-19T12:00:00Z', pairedBy: 'good' }],
  });
  afterEach(() => {
    role = 'manager';
  });

  it('offers a tick beside each till sentence with nothing ticked, and the button waits for one', async () => {
    role = 'owner';
    mockTill.mockResolvedValue(till());
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 }), line({ id: 'b', name: 'Pilav' })] }));
    mount();
    await onLine('menu-till-price');
    const ticks = screen.getAllByTestId('menu-till-pick');
    expect(ticks).toHaveLength(1);
    expect(ticks[0]).not.toBeChecked();
    // With nothing ticked there is nothing to make: the button comes with the first tick.
    expect(screen.queryByRole('button', { name: 'Make a draft with these till prices' })).toBeNull();
    fireEvent.click(ticks[0]);
    expect(ticks[0]).toBeChecked();
    expect(screen.getByRole('button', { name: 'Make a draft with these till prices' })).toBeEnabled();
  });

  it('the draft that was made stays on the page, though making it empties the ticks', async () => {
    role = 'owner';
    mockTill.mockResolvedValue(till());
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 }), line({ id: 'b', name: 'Pilav' })] }));
    vi.mocked(tillPricesIntoDraft).mockResolvedValue({ menuId: 'd1', name: 'Till prices', changed: [{}], skipped: [] } as never);
    mount();
    await onLine('menu-till-price');
    fireEvent.click(screen.getByTestId('menu-till-pick'));
    fireEvent.click(screen.getByTestId('menu-till-draft-go'));
    const made = await screen.findByTestId('menu-till-draft-made');
    expect(screen.getByTestId('menu-till-pick')).not.toBeChecked();
    expect(made.closest('[hidden]')).toBeNull();
  });

  it('staff get no tick and no button', async () => {
    role = 'staff';
    mockTill.mockResolvedValue(till());
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Kuzu incik', bottle_price: 210 })] }));
    mount();
    await screen.findAllByTestId('menu-row');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('menu-till-pick')).not.toBeInTheDocument();
    expect(screen.queryByTestId('menu-till-draft')).not.toBeInTheDocument();
  });
});

describe('MenuNext — an answer about a line is never lost behind a filter or a fold', () => {
  const two = (over: Partial<MenuLine> = {}) => [
    line({ id: 'a', name: 'Aaa', by_glass_price: null, bottle_price: null, ...over }),
    line({ id: 'b', name: 'Bbb' }),
    line({ id: 'c', name: 'Ccc', by_glass_price: null, bottle_price: null }),
  ];
  const inFold = (el: Element) => el.closest('[aria-hidden="true"], [inert]');

  it("a price set under 'No price' keeps its line and the alert that the house price did not move", async () => {
    mockGetMenu.mockResolvedValueOnce(menu({ items: two() }));
    mockGetMenu.mockResolvedValue(menu({ items: two({ by_glass_price: 90 }) }));
    mockReview.mockResolvedValue({ menuItemId: 'a', fieldName: 'by_glass_price', newValue: '90', priceSync: 'failed', priceSyncError: 'the writer is down', priceHeld: [] });
    mount();
    fireEvent.click(await screen.findByTestId('menu-filter-price'));
    expect(screen.getAllByTestId('menu-row')).toHaveLength(2);
    fireEvent.click(await lineButton('Change the price of Aaa'));
    fireEvent.change(screen.getByLabelText('Glass price of Aaa'), { target: { value: '90' } });
    fireEvent.click(screen.getByTestId('menu-price-save'));
    await waitFor(() => expect(screen.getByTestId('menu-filter-price')).toHaveTextContent('1'));
    const note = screen.getByTestId('menu-price-note');
    expect(note).toHaveAttribute('role', 'alert');
    expect(note).toHaveTextContent('the writer is down');
    expect(note.closest('li')).toHaveTextContent('Aaa');
    // Closing the row, or picking another filter, does not put an alert away.
    fireEvent.click(note.closest('li')!.querySelector('.menu-line__sum')!);
    expect(inFold(screen.getByTestId('menu-price-note'))).toBeNull();
    fireEvent.click(screen.getByTestId('menu-filter-all'));
    expect(screen.getByTestId('menu-price-note')).toBeInTheDocument();
  });

  it("'Back on' under Sold out keeps its line until something else is looked for", async () => {
    const LATER = '2999-01-01T02:00:00.000Z';
    mockSoldOut.mockReset();
    mockSoldOut.mockResolvedValue({ menuItemId: 'a', soldOut: false, until: null, changed: true, said: 'Back on the menu.' });
    const both = [line({ id: 'a', name: 'Aaa', sold_out_until: LATER }), line({ id: 'b', name: 'Bbb', sold_out_until: LATER }), line({ id: 'c', name: 'Ccc' })];
    mockGetMenu.mockResolvedValueOnce(menu({ items: both }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', name: 'Aaa' }), both[1], both[2]] }));
    mount();
    fireEvent.click(await screen.findByTestId('menu-filter-soldout'));
    fireEvent.click(await lineButton('Put Aaa back on today'));
    await waitFor(() => expect(screen.getByTestId('menu-filter-soldout')).toHaveTextContent('1'));
    expect(screen.getByTestId('menu-sold-out-note')).toHaveTextContent('Aaa: Back on the menu.');
    fireEvent.click(screen.getByTestId('menu-filter-soldout'));
    expect(screen.queryByTestId('menu-sold-out-note')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('menu-row')).toHaveLength(1);
  });

  it('a sold-out call that fails after its row was closed still says so', async () => {
    let fail: (e: Error) => void = () => {};
    mockSoldOut.mockReset();
    mockSoldOut.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    mockGetMenu.mockResolvedValue(menu({ items: two() }));
    mount();
    const toggle = await lineButton('Mark Bbb sold out today');
    fireEvent.click(toggle);
    fireEvent.click(toggle.closest('li')!.querySelector('.menu-line__sum')!);
    fail(new Error('down'));
    expect(inFold(await screen.findByTestId('menu-sold-out-note'))).toBeNull();
  });

  it('the first line added closes the panel, and the alert about its house price stays in view', async () => {
    mockGetMenu.mockResolvedValueOnce(menu({ items: [] }));
    mockGetMenu.mockResolvedValue(menu({ items: [line({ name: 'Barolo' })] }));
    mockAdd.mockResolvedValue({ priceSync: 'failed', priceSyncError: 'x' } as never);
    mount();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Barolo' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to menu/ }));
    await screen.findAllByTestId('menu-row');
    const note = screen.getByTestId('menu-add-price-note');
    expect(note).toHaveTextContent('NOT updated (x)');
    expect(inFold(screen.getByTestId('menu-add-form'))).not.toBeNull();
    expect(inFold(note)).toBeNull();
  });

  it('says the till differs when every line does', async () => {
    mockTill.mockResolvedValueOnce({
      menuId: 'm1', currency: 'TRY', exponent: 2, since: '2026-11-19T00:00:00Z', checksRead: 15, said: null, reason: null,
      lines: [{ menuItemId: 'l1', name: 'Turkish coffee', tillMinor: 9900, menuMinor: 6200, sales: 14, of: 15, firstSale: '2026-11-19T12:00:00Z', pairedBy: 'good' }],
    });
    mockGetMenu.mockResolvedValue(menu());
    mount();
    const till = await screen.findByTestId('menu-filter-till');
    expect(till).toHaveTextContent('Till differs 1');
    fireEvent.click(till);
    expect(screen.getByTestId('menu-till-price')).toHaveTextContent('The till rang');
    expect(screen.getByTestId('menu-till-pick')).not.toBeChecked();
  });

  it('a line that shows one price and left another blank is not called "No price"', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: [line({ id: 'a', price_flag: 'blank_kept_last_known' }), line({ id: 'b', by_glass_price: null })] }));
    mount();
    const rows = await screen.findAllByTestId('menu-row');
    expect(rows[0]).toHaveTextContent('A price is blank');
    expect(rows[0]).not.toHaveTextContent('No price');
    expect(rows[1]).toHaveTextContent('No price');
  });
});

describe('MenuNext — finding a line, the menu that waits, and counts that could not be read', () => {
  const many = Array.from({ length: 13 }, (_, i) => line({ id: `m${i}`, name: i === 3 ? 'Öküzgözü' : `Line ${i}`, by_glass_price: i < 2 ? null : 10 }));
  const kept = (over: Record<string, unknown>) => ({
    menuId: 'm2', name: 'Wine List', status: 'draft', current: false, cadence: 'monthly', menuDate: '2027-01', menuDatePrecision: 'month', sourceMethod: 'scan',
    source: { kept: false, mime: null, bytes: null, failure: null }, linesExtracted: 3, readWarnings: null, readState: 'done', readFailure: null,
    extractedAt: '2026-12-15T09:00:00Z', extractedBy: null, madeCurrentAt: null, madeCurrentBy: null, retiredAt: null, retiredBy: null, createdAt: null, ...over,
  });
  const versions = (extractedAt: string) =>
    ({ current: kept({ menuId: 'm1', current: true, madeCurrentAt: '2026-12-02T08:00:00Z' }), lastUsed: null, timezone: 'UTC', versions: [kept({ extractedAt })] }) as never;
  afterEach(() => {
    mockVersions.mockReset();
    mockVersions.mockResolvedValue({ current: null, lastUsed: null, versions: [] });
  });

  it('finds a line without its accents, and says so when none matches', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: many }));
    mount();
    const find = await screen.findByTestId('menu-find');
    fireEvent.change(find, { target: { value: 'okuz' } });
    expect(screen.getAllByTestId('menu-row')).toHaveLength(1);
    expect(screen.getByTestId('menu-row')).toHaveTextContent('Öküzgözü');
    fireEvent.change(find, { target: { value: 'zzz' } });
    expect(screen.queryByTestId('menu-row')).not.toBeInTheDocument();
    expect(screen.getByText('No line matches “zzz”.')).toBeInTheDocument();
  });

  it('a filter shows its own lines and counts them', async () => {
    mockGetMenu.mockResolvedValue(menu({ items: many }));
    mount();
    const price = await screen.findByTestId('menu-filter-price');
    expect(price).toHaveTextContent('No price 2');
    fireEvent.click(price);
    expect(price).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByTestId('menu-row')).toHaveLength(2);
    expect(screen.queryByTestId('menu-filter-soldout')).not.toBeInTheDocument();
  });

  it('a menu read after the one in use waits to be looked at; an older one does not', async () => {
    mockGetMenu.mockResolvedValue(menu());
    mockVersions.mockResolvedValue(versions('2026-12-15T09:00:00Z'));
    mount();
    expect(await screen.findByTestId('menu-waiting')).toHaveTextContent('is read and not in use yet.');
    cleanup();
    mockVersions.mockResolvedValue(versions('2026-11-15T09:00:00Z'));
    mount();
    await screen.findAllByTestId('menu-row');
    await waitFor(() => expect(screen.getByRole('tab', { name: /All menus/ })).toHaveTextContent('1'));
    expect(screen.queryByTestId('menu-waiting')).not.toBeInTheDocument();
  });

  it('kept menus that could not be read count as "?", never as none', async () => {
    mockGetMenu.mockResolvedValue(menu());
    mockVersions.mockRejectedValue(new Error('down'));
    mount();
    await screen.findAllByTestId('menu-row');
    await waitFor(() => expect(screen.getByRole('tab', { name: /All menus/ })).toHaveTextContent('?'));
  });
});
