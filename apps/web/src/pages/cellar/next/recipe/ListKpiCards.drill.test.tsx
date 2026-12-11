/**
 * r114 drinks-g4: the pour-cost card's left-out sentence opens the drinks behind it. ?left=1 narrows the list to exactly the
 * drinks whose serves the card leaves out, each with its reason, the most serves first; Clear lets go; staff never see it.
 * The reasons are the card's own `leftOutReason`, so the serves under the filter sum to the card's left-out figure.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrinkFigureRow, ListDrinkSold } from '../../../../services/api/recipes';
import { weightedFor } from './listKpi';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), manages: true, role: 'owner', soldBody: null as unknown }));

vi.mock('../../../../services/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../../services/api/client')>()),
  apiClient: { get: h.get, put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: h.role, user: { role: h.role } }) }));
vi.mock('./useListTax', () => ({ useListTax: () => ({ basis: 'prices_exclude_tax' }) }));
vi.mock('./RecipeSheet', () => ({ default: () => <div /> }));
vi.mock('./LooseLines', () => ({ default: () => null }));

const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
const base = { display_name: null, menu_section: null, method: null, glass: null, garnish: null };
const priceOf = (id: string) => (id === 'c' || id === 'g' ? null : 10);
vi.mock('../useCellarNextData', () => ({
  useCocktailRegister: () => ({
    data: {
      rows: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, name: `Drink ${id}`, ...base, price: id === 'c' || id === 'g' ? null : 10 })),
      count: 7, truncated: false, referenceRows: 0, recipesAvailable: true, scopeNote: '',
    },
    loading: false,
    error: null,
  }),
  useCocktailManages: () => h.manages,
  useCocktailWrites: () => ({ create: { mutateAsync: vi.fn(), isPending: false }, amend: { mutateAsync: vi.fn(), isPending: false }, retire: { mutateAsync: vi.fn(), isPending: false } }),
}));
import CocktailRegister from '../CocktailRegister';

const cost = (perServe: number) => ({ perServe, perServeExact: perServe, priced: 1, of: 1, complete: true, partial: 0 });
const fig = (id: string, hasRecipe: boolean): DrinkFigureRow =>
  ({ cocktailId: id, price: priceOf(id), hasRecipe, yieldServes: 1, lineCount: 1, cost: hasRecipe ? cost(3) : null, goods: [] }) as unknown as DrinkFigureRow;
// a weighs; b and e have no recipe (no cost); c is costed with no price; d has an unread till line; f sold nothing;
// g has neither a recipe nor a price: no cost comes before no price.
const figs = IDS.map((id) => fig(id, id !== 'b' && id !== 'e' && id !== 'g'));
const s = (sold: number, unreadLines = 0): ListDrinkSold => ({ sold, given: 0, unreadLines, added: null, recent: [] });
const SOLD = { a: s(10), b: s(5), c: s(20), d: s(7, 1), e: s(3), f: s(0), g: s(4) };

let search = '';
function Where() {
  search = useLocation().search;
  return null;
}
async function mount(entry = '/cocktails') {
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

beforeEach(() => {
  h.manages = true;
  h.role = 'owner';
  search = '';
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  h.soldBody = { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: SOLD, totals: { sold: 49, given: 0, unreadLines: 1 }, source: '' };
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === `/recipes/${RID}/drinks/figures`) return { data: { drinks: figs, costsUnread: false, goodsUnread: false } };
    if (url === `/recipes/${RID}/cocktails/sold`) return { data: h.soldBody };
    if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
    throw new Error(`unexpected GET ${url}`);
  });
});

describe('the left-out sentence opens the drinks behind it', () => {
  it('pressing it sets ?left=1; each row shows its reason; the most serves first; they sum to the card', async () => {
    await mount();
    const press = await screen.findByTestId('kpi-left-open');
    expect(press.textContent).toBe('39 serves left out (12 no cost, 20 no price, 7 unread)');
    expect(rowIds()).toHaveLength(7);
    fireEvent.click(press);
    await waitFor(() => expect(search).toBe('?left=1'));
    await waitFor(() => expect(rowIds()).toEqual(['c', 'd', 'b', 'g', 'e']));
    expect(screen.getByTestId('drink-left-c').textContent).toBe('No price · 20 serves');
    expect(screen.getByTestId('drink-left-d').textContent).toBe('Unread lines · 7 serves');
    expect(screen.getByTestId('drink-left-b').textContent).toBe('No cost · 5 serves');
    expect(screen.getByTestId('drink-left-g').textContent).toBe('No cost · 4 serves');
    expect(screen.getByTestId('drink-left-e').textContent).toBe('No cost · 3 serves');
    // The same fixture through the card's own sum.
    const w = weightedFor({
      drinks: IDS.map((id) => ({ id, price: priceOf(id) })),
      figures: new Map(figs.map((f) => [f.cocktailId, f])),
      figuresUnread: false,
      tax: { basis: 'prices_exclude_tax' } as never,
      sold: SOLD,
      truncated: false,
    });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    const shown = [20, 7, 5, 4, 3].reduce((a, b) => a + b, 0);
    expect(shown).toBe(w.left.noCost + w.left.noPrice + w.left.unread);
    expect(within(screen.getByTestId('cocktails-left')).getByTestId('cocktails-left-note').textContent).toContain('5 drinks have serves left out');
  });

  it('Clear lets go of the filter and the whole list returns', async () => {
    await mount('/cocktails?left=1');
    await waitFor(() => expect(rowIds()).toEqual(['c', 'd', 'b', 'g', 'e']));
    fireEvent.click(screen.getByTestId('cocktails-left-clear'));
    await waitFor(() => expect(screen.queryByTestId('cocktails-left')).toBeNull());
    expect(search).toBe('');
    expect(rowIds()).toHaveLength(7);
    expect(screen.queryByTestId('drink-left-c')).toBeNull();
  });

  it('with the till unread the list stays whole and says why', async () => {
    h.soldBody = { readable: false, reason: 'The till is not connected.' };
    await mount('/cocktails?left=1');
    await waitFor(() => expect(screen.getByTestId('cocktails-left-note')).toHaveTextContent('could not be read just now, so every drink is shown.'));
    expect(rowIds()).toHaveLength(7);
  });

  it('staff never see the button, and ?left=1 does nothing to their list', async () => {
    h.manages = false;
    h.role = 'staff';
    await mount('/cocktails?left=1');
    await waitFor(() => expect(rowIds()).toHaveLength(7));
    expect(screen.queryByTestId('kpi-left-open')).toBeNull();
    expect(screen.queryByTestId('cocktails-left')).toBeNull();
  });

  it('"Only no price" shows the costed drinks with no price, and excludes the other switches', async () => {
    await mount();
    const room = await screen.findByTestId('no-price-room');
    await waitFor(() => expect(within(room).getByTestId('no-price-yet').textContent).toContain('1 of 7 drinks'));
    fireEvent.click(within(room).getByRole('checkbox'));
    await waitFor(() => expect(rowIds()).toEqual(['c']));
    fireEvent.click(within(screen.getByTestId('no-recipe-room')).getByRole('checkbox'));
    await waitFor(() => expect(rowIds()).toEqual(['b', 'e', 'g']));
    expect((within(screen.getByTestId('no-price-room')).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });
});
