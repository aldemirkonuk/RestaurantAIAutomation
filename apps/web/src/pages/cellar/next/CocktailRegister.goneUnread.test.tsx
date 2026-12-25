/**
 * r112 drinks-g1 fix: ?gone=1 filters only on a read answer. While the goods are loading, or when their read failed
 * (goodsUnread, or the figures read itself), every drink stays listed with a sentence that says why and a control
 * that clears the filter. Before: the list emptied to 'No cocktail matches this reading.' with no way out.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), manages: true, role: 'owner' }));

vi.mock('../../../services/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../services/api/client')>()),
  apiClient: { get: h.get, put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: h.role, user: { role: h.role } }) }));
vi.mock('./useListTax', () => ({ useListTax: () => ({ basis: 'prices_exclude_tax' }) }));
vi.mock('./recipe/RecipeSheet', () => ({ default: () => <div /> }));
vi.mock('./recipe/LooseLines', () => ({ default: () => null }));
const base = { display_name: null, menu_section: null, method: null, glass: null, garnish: null, price: null };
vi.mock('./useCellarNextData', () => ({
  useCocktailRegister: () => ({
    data: {
      rows: ['c-mar', 'c-gib', 'c-old', 'c-neg'].map((id) => ({ id, name: id, ...base })),
      count: 4, truncated: false, referenceRows: 0, recipesAvailable: true, scopeNote: '',
    },
    loading: false,
    error: null,
  }),
  useCocktailManages: () => h.manages,
  useCocktailWrites: () => ({ create: { mutateAsync: vi.fn(), isPending: false }, amend: { mutateAsync: vi.fn(), isPending: false }, retire: { mutateAsync: vi.fn(), isPending: false } }),
}));
import CocktailRegister from './CocktailRegister';

let search = '';
function Where() {
  search = useLocation().search;
  return null;
}
async function mount(entry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={qc}>
        {children}
        <Where />
      </QueryClientProvider>
    </MemoryRouter>
  );
  render(<CocktailRegister register={null} registerLoading={false} />, { wrapper: wrap });
  await waitFor(() => expect(h.get).toHaveBeenCalledWith(`/recipes/${RID}/drinks/figures`));
}
const rowIds = () => Array.from(document.querySelectorAll('tr[data-row]')).map((r) => (r as HTMLElement).dataset.row);
const figuresOf = (goodsUnread: boolean) => ({
  drinks: ['c-mar', 'c-gib', 'c-old', 'c-neg'].map((k) => ({ cocktailId: k, price: null, hasRecipe: true, yieldServes: 1, lineCount: 0, cost: null, goods: [] })),
  costsUnread: false,
  goodsUnread,
});

beforeEach(() => {
  h.manages = true;
  h.role = 'owner';
  search = '';
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    throw new Error(`unexpected GET ${url}`);
  });
});

const answer = (figures: () => Promise<unknown>) =>
  h.get.mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === `/recipes/${RID}/drinks/figures`) return figures();
    throw new Error(`unexpected GET ${url}`);
  });

describe('/cocktails?gone=1 when the goods are not read', () => {
  it('goods unread: every drink is listed, the sentence says so, and the control clears ?gone', async () => {
    answer(async () => ({ data: figuresOf(true) }));
    await mount('/cocktails?gone=1');
    await waitFor(() => expect(screen.getByTestId('cocktails-gone-note')).toHaveTextContent('could not be read just now, so every drink is shown.'));
    expect(rowIds()).toHaveLength(4);
    expect(screen.queryByTestId('cocktails-empty')).toBeNull();
    expect(screen.getByTestId('cocktails-to-finish-said')).toHaveTextContent('goods not read');
    fireEvent.click(screen.getByTestId('cocktails-gone-clear'));
    await waitFor(() => expect(screen.queryByTestId('cocktails-gone')).toBeNull());
    expect(search).toBe('');
    expect(rowIds()).toHaveLength(4);
  });

  it('figures read failed (500): the same, never the empty sentence', async () => {
    answer(async () => { throw new Error('500'); });
    await mount('/cocktails?gone=1');
    await waitFor(() => expect(screen.getByTestId('cocktails-gone-note')).toHaveTextContent('could not be read just now, so every drink is shown.'));
    expect(rowIds()).toHaveLength(4);
    expect(screen.queryByTestId('cocktails-empty')).toBeNull();
    expect(screen.getByTestId('cocktails-gone-clear')).toBeTruthy();
  });

  it('still loading: every drink is listed with the reading sentence, not the empty sentence', async () => {
    answer(() => new Promise(() => {}));
    await mount('/cocktails?gone=1');
    expect(screen.getByTestId('cocktails-gone-note')).toHaveTextContent('Reading which drinks pour a good off the shelf.');
    expect(rowIds()).toHaveLength(4);
    expect(screen.queryByTestId('cocktails-empty')).toBeNull();
  });

  it('staff see no note and no control', async () => {
    h.manages = false;
    h.role = 'staff';
    answer(async () => ({ data: figuresOf(true) }));
    await mount('/cocktails?gone=1');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(screen.queryByTestId('cocktails-gone')).toBeNull();
  });
});
