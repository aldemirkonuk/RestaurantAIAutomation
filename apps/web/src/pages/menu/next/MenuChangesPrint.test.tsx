/**
 * r114 menu-r114-g3: what the current menu changed, printed. Prices to key into the till (money words,
 * section then name), what is new (description, marks), what came off, what was not compared; the first
 * menu says so; a failed read says so and prints nothing (ADR 0020); the house comes from the session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MenuChangesPrint, { changeBlocks } from './MenuChangesPrint';
import { getMenu, getMenuChanges, listMenuVersions } from '../../../services/api/menus';
import { settingsApi, type HouseCurrency } from '../../../services/api/settings';

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'r1', loading: false, activeRole: 'staff', availableRestaurants: [{ id: 'r1', name: 'Meyhouse' }] }),
}));
vi.mock('../../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/menus')>('../../../services/api/menus');
  return { ...actual, getMenu: vi.fn(), getMenuChanges: vi.fn(), listMenuVersions: vi.fn() };
});
vi.mock('../../../services/api/settings', async () => {
  const actual = await vi.importActual<typeof import('../../../services/api/settings')>('../../../services/api/settings');
  return { ...actual, settingsApi: { ...actual.settingsApi, houseCurrency: vi.fn() } };
});

const DIFF = {
  changed: [
    { name: 'Çay', section: 'main', priceKind: 'glass' as const, wasMinor: 3000, nowMinor: null, how: 'no_longer_priced' as const },
    { name: 'Rakı', section: 'spirits', priceKind: 'bottle' as const, wasMinor: 125000, nowMinor: 140000, how: 'moved' as const },
    { name: 'Adana', section: 'main', priceKind: 'bottle' as const, wasMinor: 20000, nowMinor: 24000, how: 'moved' as const },
    { name: 'Ayran', section: 'main', priceKind: 'bottle' as const, wasMinor: null, nowMinor: 5000, how: 'now_priced' as const },
  ],
  added: [{ name: 'Baklava', section: 'dessert' }, { name: 'Ezme', section: null }],
  gone: [{ name: 'Pasta', section: 'main' }],
  notCompared: [
    { name: 'Şarap', section: 'wine', why: 'twice' as const },
    { name: 'Bira', section: 'beer', why: 'other_money' as const },
  ],
};

const print = vi.fn();
const mockReads = (diff: typeof DIFF | null) => {
  vi.mocked(getMenuChanges).mockReset().mockResolvedValue({ since: diff ? '2026-11-20T21:30:00Z' : null, diff } as never);
  vi.mocked(getMenu).mockReset().mockResolvedValue({
    menuId: 'm1', name: null, status: 'active',
    items: [{ id: 'b', name: 'baklava', description: 'Fıstıklı', printed_marks: ['V', 'N'] }, { id: 'x', name: 'Adana', description: 'old' }],
  } as never);
};
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MenuChangesPrint /></QueryClientProvider>);
}
beforeEach(() => {
  vi.mocked(listMenuVersions).mockReset().mockResolvedValue({
    current: { menuId: 'm1', current: true }, lastUsed: null, versions: [], timezone: 'Europe/Istanbul',
  } as never);
  vi.mocked(settingsApi.houseCurrency).mockReset().mockResolvedValue({ restaurantId: 'r1', code: 'TRY', country: 'Türkiye', readable: true, reason: null, statedAt: null } as HouseCurrency);
  mockReads(DIFF);
  print.mockReset();
  window.print = print;
});

describe('changeBlocks', () => {
  it('sorts prices by section then name, in the plan money words, and puts a section-less row last', () => {
    const b = changeBlocks(DIFF, [], 'TRY');
    expect(b.till).toHaveLength(4);
    expect(b.till.map((w) => w.split(':')[0])).toEqual(['Adana', 'Ayran', 'Çay (glass)', 'Rakı']);
    expect(b.till[0]).toMatch(/Adana: .*200.* -> .*240/);
    expect(b.till[1]).toMatch(/Ayran: now priced at .*50/);
    expect(b.till[2]).toBe('Çay (glass): no longer priced');
    expect(b.added.map((a) => a.name)).toEqual(['Baklava', 'Ezme']);
    expect(b.notCompared).toEqual(['Bira: printed in another money, not compared', 'Şarap: not compared (on the menu twice)']);
  });
});

describe('the changes printed', () => {
  it('prints the four blocks, with the new line carrying its description and marks, then prints once', async () => {
    mount();
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Key these prices into the till', 'New on the menu', 'Taken off', 'Not compared',
    ]);
    const added = screen.getByTestId('menu-changes-print-added');
    expect(added).toHaveTextContent('Baklava');
    expect(added).toHaveTextContent('V N');
    expect(added).toHaveTextContent('Fıstıklı');
    expect(within(screen.getByTestId('menu-changes-print-gone')).getByText('Pasta')).toBeInTheDocument();
    expect(screen.getByTestId('menu-changes-print-foot')).toHaveTextContent('Changes to the menu of Meyhouse, current since 2026-11-21.');
    expect(getMenuChanges).toHaveBeenCalledWith('m1');
  });

  it('leaves out a block with nothing in it', async () => {
    mockReads({ ...DIFF, added: [], gone: [], notCompared: [] });
    mount();
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Key these prices into the till']);
  });

  it('says so when the menus differ in nothing, and prints that', async () => {
    mockReads({ changed: [], added: [], gone: [], notCompared: [] });
    mount();
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(screen.getByTestId('menu-changes-print-empty')).toHaveTextContent('Nothing on the menu differs from the last one.');
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
  });

  it('says the first menu has nothing to compare, and prints that', async () => {
    mockReads(null);
    mount();
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(screen.getByTestId('menu-changes-print-first')).toHaveTextContent("This is the house's first menu; there is nothing to compare.");
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
    expect(getMenu).not.toHaveBeenCalled();
  });

  it('says a failed changes read in words and prints nothing', async () => {
    vi.mocked(getMenuChanges).mockRejectedValue({ response: { data: { message: 'gateway down' } } });
    mount();
    expect(await screen.findByTestId('menu-changes-print-refused')).toHaveTextContent('could not be read (gateway down). Nothing was printed.');
    expect(print).not.toHaveBeenCalled();
  });

  it('says a failed menu read in words and prints nothing', async () => {
    vi.mocked(getMenu).mockRejectedValue(new Error('x'));
    mount();
    expect(await screen.findByTestId('menu-changes-print-refused')).toHaveTextContent('The current menu could not be read');
    expect(print).not.toHaveBeenCalled();
  });

  it('prints no price without the house currency', async () => {
    vi.mocked(settingsApi.houseCurrency).mockResolvedValue({ restaurantId: 'r1', code: null, country: null, readable: true, reason: null, statedAt: null } as never);
    mount();
    expect(await screen.findByTestId('menu-changes-print-refused')).toHaveTextContent('no currency set');
    expect(print).not.toHaveBeenCalled();
  });
});
