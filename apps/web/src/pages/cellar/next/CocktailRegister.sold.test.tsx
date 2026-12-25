/** r114 drinks g3: Sold (every role) and Earned (owner/manager) columns on /cocktails. */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const RID = '11111111-1111-4111-8111-111111111111';
const FIGURES = `/recipes/${RID}/drinks/figures`;
const SOLD = `/recipes/${RID}/cocktails/sold`;
const id = (n: number) => `22222222-2222-4222-8222-22222222222${n}`;
const cost = (o: Record<string, unknown>) => ({ perServe: 1.5, perServeExact: 1.5, priced: 1, of: 1, complete: true, partial: 0, ...o });

const h = vi.hoisted(() => ({ get: vi.fn(), role: 'manager', exported: vi.fn(), sold: (() => ({})) as () => unknown }));

vi.mock('../../../services/api/client', () => ({
  apiClient: { get: h.get, put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getErrorStatus: () => null,
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: RID, activeRole: h.role, user: { role: h.role } }),
}));
vi.mock('./recipe/useListTax', () => ({ useListTax: () => ({ basis: 'prices_exclude_tax' }) }));
vi.mock('./recipe/RecipeSheet', () => ({ default: () => <div data-testid="sheet" /> }));
vi.mock('../../../lib/tableExport', () => ({ exportTable: (o: unknown) => h.exported(o), warmExportLibraries: () => {} }));
const base = { display_name: null, menu_section: null, method: null, glass: null, garnish: null };
vi.mock('./useCellarNextData', () => ({
  useCocktailRegister: () => ({
    data: {
      rows: [
        { id: id(1), name: 'Bravo', price: 10, ...base },
        { id: id(2), name: 'Alpha', price: 10, ...base },
        { id: id(3), name: 'Charlie', price: 10, ...base },
        { id: id(4), name: 'Delta', price: 10, ...base },
        { id: id(5), name: 'Echo', price: 10, ...base },
      ],
      count: 5, truncated: false, referenceRows: 0, recipesAvailable: true, scopeNote: '',
    },
    loading: false,
    error: null,
  }),
  useCocktailManages: () => true,
  useCocktailWrites: () => ({
    create: { mutateAsync: vi.fn(), isPending: false },
    amend: { mutateAsync: vi.fn(), isPending: false },
    retire: { mutateAsync: vi.fn(), isPending: false },
  }),
}));
import CocktailRegister from './CocktailRegister';
import { exportColumns } from './registerFigures';

const figures = [
  { cocktailId: id(1), price: 10, hasRecipe: true, yieldServes: 1, lineCount: 1, cost: cost({ perServe: 2, perServeExact: 2 }) },
  { cocktailId: id(2), price: 10, hasRecipe: true, yieldServes: 1, lineCount: 1, cost: cost({ perServe: 4, perServeExact: 4 }) },
  { cocktailId: id(3), price: 10, hasRecipe: true, yieldServes: 1, lineCount: 2, cost: cost({ complete: false, perServe: 0.5, perServeExact: 0.5, of: 2 }) },
  { cocktailId: id(4), price: 10, hasRecipe: false, yieldServes: null, lineCount: 0, cost: null },
  { cocktailId: id(5), price: 10, hasRecipe: true, yieldServes: 1, lineCount: 1, cost: cost({ perServe: 2, perServeExact: 2 }) },
];

const sale = (sold: number, given = 0, buttons = 1, unreadLines = 0) => ({ sold, given, unreadLines, added: null, recent: [], buttons });
// Bravo 12 sold (+2 given), Alpha 30, Charlie 5 (cost not complete), Delta no button and nothing (Not counted), Echo 0.
const SALES = {
  readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', source: '', buttons: 4,
  totals: { sold: 47, given: 2, unreadLines: 0 },
  drinks: { [id(1)]: sale(12, 2), [id(2)]: sale(30), [id(3)]: sale(5), [id(4)]: sale(0, 0, 0), [id(5)]: sale(0) },
};

beforeEach(() => {
  h.sold = () => ({ data: SALES });
  h.role = 'manager';
  h.exported.mockReset();
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === FIGURES) return { data: { drinks: figures } };
    if (url === SOLD) return h.sold();
    if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
    throw new Error(`unexpected GET ${url}`);
  });
});

function mount(at = '/cocktails') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  return render(<CocktailRegister register={null} registerLoading={false} />, { wrapper: wrap });
}

const order = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((r) => r.querySelector('.cl-name')?.textContent);
const ready = () => waitFor(() => expect(screen.getByTestId(`drink-sold-${id(2)}`).textContent).toBe('30'));

describe('Sold and Earned on the cocktail list (r114 drinks g3)', () => {
  it('owners and managers see Earned beside Margin: sold x (net price - cost), unknown said, never 0', async () => {
    mount();
    await ready();
    expect(screen.getByRole('columnheader', { name: /Earned, 30 days/ })).toBeInTheDocument();
    expect(screen.getByTestId(`drink-earned-${id(1)}`).textContent).toBe('£96.00');
    expect(screen.getByTestId(`drink-earned-${id(2)}`).textContent).toBe('£180.00');
    expect(screen.getByTestId(`drink-earned-${id(3)}`).textContent).toBe('Not knownthe cost is not complete');
    expect(screen.getByTestId(`drink-earned-${id(5)}`).textContent).toBe('£0.00');
    expect(screen.getByTestId(`drink-sold-${id(1)}`).textContent).toBe('12+2 given');
  });

  it('a drink whose only till lines are unreadable says Not known and N lines unread, never 0', async () => {
    h.sold = () => ({ data: { ...SALES, drinks: { ...SALES.drinks, [id(5)]: sale(0, 0, 1, 3) } } });
    mount();
    await ready();
    expect(screen.getByTestId(`drink-sold-${id(5)}`).textContent).toBe('Not known3 lines unread');
    expect(screen.getByTestId(`drink-earned-${id(5)}`).textContent).toBe('Not knowna till line could not be read');
  });

  it('a drink with readable serves and unread lines names the lines under the figure (r114 drinks)', async () => {
    h.sold = () => ({ data: { ...SALES, drinks: { ...SALES.drinks, [id(1)]: sale(12, 0, 1, 3) } } });
    mount();
    await ready();
    expect(screen.getByTestId(`drink-sold-${id(1)}`).textContent).toBe('123 lines unread');
    expect(screen.getByTestId(`drink-sold-partial-${id(1)}`).textContent).toBe('3 lines unread');
  });

  it('a pitcher in the window: Earned says it is at list price per serve, to owners and managers only (r115 drinks-r115-2)', async () => {
    const till = (n: number) => () => ({ data: { ...SALES, drinks: { ...SALES.drinks, [id(1)]: { ...sale(12), severalServeLines: n } } } });
    h.sold = till(3);
    const one = mount();
    await ready();
    expect(await screen.findByTestId('earned-per-serve')).toHaveTextContent('Earned is counted at list price per serve; the till price of a button that is not 1 serve a sale is not used.');
    expect(screen.getByTestId(`drink-earned-${id(1)}`).textContent).toBe('£96.00');
    one.unmount();
    h.role = 'staff';
    const two = mount();
    await ready();
    expect(screen.queryByTestId('earned-per-serve')).toBeNull();
    two.unmount();
    h.role = 'manager';
    h.sold = till(0);
    mount();
    await ready();
    await waitFor(() => expect(screen.getByTestId(`drink-earned-${id(1)}`).textContent).toBe('£96.00'));
    expect(screen.queryByTestId('earned-per-serve')).toBeNull();
  });

  it('the left-out list never says "0 serves" for a drink whose only lines are unread', async () => {
    h.sold = () => ({ data: { ...SALES, drinks: { ...SALES.drinks, [id(5)]: sale(0, 0, 1, 3) } } });
    mount('/cocktails?left=1');
    await waitFor(() => expect(screen.getByTestId(`drink-left-${id(5)}`).textContent).toBe('Unread lines'));
    expect(screen.getByTestId(`drink-left-${id(3)}`).textContent).toBe('No cost · 5 serves');
  });

  it("a drink no till button names says Not counted in Sold and Earned, never 0", async () => {
    mount();
    await ready();
    expect(screen.getByTestId(`drink-sold-${id(4)}`).textContent).toBe('Not counted');
    expect(screen.getByTestId(`drink-earned-${id(4)}`).textContent).toBe('Not counted');
  });

  it('staff see Sold and no Earned header or cell', async () => {
    h.role = 'staff';
    mount();
    await ready();
    expect(screen.getByRole('columnheader', { name: /Sold, 30 days/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Earned/ })).toBeNull();
    expect(screen.queryByTestId(`drink-earned-${id(1)}`)).toBeNull();
  });

  it('Sold sorts the top seller first; a drink not counted is last', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getByTestId('sort-sold'));
    expect(order()).toEqual(['Alpha', 'Bravo', 'Charlie', 'Echo', 'Delta']);
    expect(screen.getByRole('columnheader', { name: /Sold, 30 days/ })).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(screen.getByTestId('sort-earned'));
    expect(order()).toEqual(['Alpha', 'Bravo', 'Echo', 'Charlie', 'Delta']);
  });

  it("holds 'Reading…' in both columns while the sales are on their way, and 'Not read' when they fail", async () => {
    h.sold = () => new Promise(() => {});
    const { unmount } = mount();
    await waitFor(() => expect(screen.getByTestId(`drink-share-${id(1)}`).textContent).toBe('20.0%'));
    expect(screen.getByTestId(`drink-sold-${id(1)}`).textContent).toBe('Reading…');
    expect(screen.getByTestId(`drink-earned-${id(1)}`).textContent).toBe('Reading…');
    expect(screen.getByTestId(`drink-sold-${id(1)}`)).toHaveClass('cl-col-sold');
    unmount();
    h.sold = () => Promise.reject(new Error('down'));
    mount();
    await waitFor(() => expect(screen.getByTestId(`drink-sold-${id(1)}`).textContent).toBe('Not read'));
    expect(screen.getByTestId(`drink-earned-${id(1)}`).textContent).toBe('Not read');
  });

  it('the export carries Sold and Earned, blank (never 0) when not known, money rounded only there', () => {
    const row = (sold: number | null, earned: number | null) =>
      ({ id: 'x', name: 'X', ...base, numbers: { price: 10, cost: null, share: null, margin: null, hasRecipe: true, sold, earned } }) as never;
    const value = (cols: ReturnType<typeof exportColumns>, header: string, r: never) => cols.find((c) => c.header === header)?.value(r);
    const owner = exportColumns(true);
    expect(value(owner, 'Sold, 30 days', row(12, 96.004))).toBe(12);
    expect(value(owner, 'Earned, 30 days', row(12, 96.004))).toBe(96);
    expect(value(owner, 'Sold, 30 days', row(null, null))).toBeNull();
    expect(value(owner, 'Earned, 30 days', row(null, null))).toBeNull();
    // Readable serves over unread lines: the file says how many lines are missing from the Sold figure.
    const partial = { id: 'x', name: 'X', ...base, numbers: { price: 10, cost: null, share: null, margin: null, hasRecipe: true, sold: 12, unread: 3, earned: null } } as never;
    expect(value(owner, 'Till lines unread, 30 days', partial)).toBe(3);
    expect(value(owner, 'Till lines unread, 30 days', row(12, 96))).toBeNull();
    expect(exportColumns(false).map((c) => c.header)).toContain('Sold, 30 days');
    expect(exportColumns(false).map((c) => c.header)).not.toContain('Earned, 30 days');
  });
});
