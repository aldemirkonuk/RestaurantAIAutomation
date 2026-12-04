/**
 * r111 drinks-r111-g2: find the drinks by a good. "campari" finds every drink that pours Campari, for any
 * role (staff here: the goods carry no money), through a made line too; /cocktails?good=<id> keeps only
 * those drinks and says so in a chip; an id this house does not pour is said, not ignored.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const RID = '11111111-1111-4111-8111-111111111111';
const id = (n: number) => `22222222-2222-4222-8222-22222222222${n}`;
const good = (n: number) => `33333333-3333-4333-8333-33333333333${n}`;
const CAMPARI = good(2);
const h = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../../services/api/client', () => ({
  apiClient: { get: h.get, put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getErrorStatus: () => null,
}));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: 'staff', user: { role: 'staff' } }) }));
vi.mock('./recipe/useListTax', () => ({ useListTax: () => ({ basis: 'prices_exclude_tax' }) }));
vi.mock('./recipe/RecipeSheet', () => ({ default: () => <div /> }));
const base = { display_name: null, menu_section: null, method: null, glass: null, garnish: null, price: null };
vi.mock('./useCellarNextData', () => ({
  useCocktailRegister: () => ({
    data: {
      rows: [
        { id: id(1), name: 'Negroni', ...base },
        { id: id(2), name: 'Spritz', ...base },
        { id: id(3), name: 'Daiquiri', ...base },
        { id: id(4), name: 'Americano', ...base },
      ],
      count: 4, truncated: false, referenceRows: 0, recipesAvailable: true, scopeNote: '',
    },
    loading: false,
    error: null,
  }),
  useCocktailManages: () => false,
  useCocktailWrites: () => ({ create: { mutateAsync: vi.fn(), isPending: false }, amend: { mutateAsync: vi.fn(), isPending: false }, retire: { mutateAsync: vi.fn(), isPending: false } }),
}));
import CocktailRegister from './CocktailRegister';

const g = (n: number, name: string, via: string | null = null) => ({ inventoryId: good(n), name, via });
const goodsOf: Record<number, ReturnType<typeof g>[]> = {
  1: [g(1, 'London Dry Gin'), g(2, 'Campari'), g(3, 'Sweet Vermouth')],
  2: [g(4, 'Prosecco'), g(5, 'Aperol')],
  3: [g(6, 'White Rum'), g(7, 'Demerara', 'Sugar syrup')],
  4: [g(3, 'Sweet Vermouth'), g(2, 'Campari', 'Bitter mix')],
};
// What the good's Used in says for Campari in this fixture: the Negroni pours it, the Americano reaches it through a made line.
const USED_IN_CAMPARI = 2;
const figures = [1, 2, 3, 4].map((n) => ({ cocktailId: id(n), price: null, hasRecipe: true, yieldServes: 1, lineCount: goodsOf[n].length, cost: null, goods: goodsOf[n] }));

let reduced = false;
let goodsUnread = false;
let figuresFail = false;
const animate = vi.fn();
const realRect = HTMLElement.prototype.getBoundingClientRect;

beforeEach(() => {
  reduced = false;
  goodsUnread = false;
  figuresFail = false;
  animate.mockReset();
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const row = this.closest('tr[data-row]');
    const at = row ? Array.from(row.parentElement!.children).indexOf(row) * 40 : 0;
    return { top: at, bottom: at + 40, left: 0, right: 0, width: 0, height: 40, x: 0, y: at, toJSON() {} } as DOMRect;
  };
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === `/recipes/${RID}/drinks/figures` && figuresFail) throw new Error('500');
    if (url === `/recipes/${RID}/drinks/figures`) return { data: goodsUnread ? { drinks: figures.map((f) => ({ ...f, goods: [] })), costsUnread: false, goodsUnread: true } : { drinks: figures, costsUnread: false } };
    throw new Error(`unexpected GET ${url}`);
  });
});
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = realRect;
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
});

async function mount(entry = '/cocktails') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  render(<CocktailRegister register={null} registerLoading={false} />, { wrapper: wrap });
  await waitFor(() => expect(h.get).toHaveBeenCalledWith(`/recipes/${RID}/drinks/figures`));
}
const rowIds = () => Array.from(document.querySelectorAll('tr[data-row]')).map((r) => (r as HTMLElement).dataset.row);
const type = (v: string) => fireEvent.change(screen.getByLabelText('Search this house’s cocktails'), { target: { value: v } });

describe('find the drinks by a good', () => {
  it('"campari" finds every drink that pours it, directly or through a made line, and says how', async () => {
    await mount();
    type('campari');
    expect(await screen.findByTestId(`drink-good-${id(1)}`)).toHaveTextContent('pours Campari');
    expect(screen.getByTestId(`drink-good-${id(4)}`)).toHaveTextContent('pours Campari through Bitter mix');
    expect(rowIds()).toEqual([id(1), id(4)]);
  });

  it('a good reached through a made line is found by its own name and says the line', async () => {
    await mount();
    type('DEMERARA');
    expect(await screen.findByTestId(`drink-good-${id(3)}`)).toHaveTextContent('pours Demerara through Sugar syrup');
    expect(rowIds()).toEqual([id(3)]);
  });

  it('a name search still works and says nothing under the name', async () => {
    await mount();
    type('negroni');
    await waitFor(() => expect(rowIds()).toEqual([id(1)]));
    expect(screen.queryByTestId(`drink-good-${id(1)}`)).toBeNull();
  });

  it('?good= keeps only the drinks that pour it, as many as its Used in, under a chip that clears it', async () => {
    await mount(`/cocktails?good=${CAMPARI}`);
    const chip = await screen.findByTestId('cocktails-good-chip');
    expect(chip).toHaveTextContent('Pours Campari ×');
    expect(rowIds()).toHaveLength(USED_IN_CAMPARI);
    expect(rowIds()).toEqual([id(1), id(4)]);
    fireEvent.click(chip);
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(screen.queryByTestId('cocktails-good-chip')).toBeNull();
  });

  it('an id that is in no drink here is said, with no chip and no drink', async () => {
    await mount(`/cocktails?good=${good(9)}`);
    expect(await screen.findByTestId('cocktails-good-note')).toHaveTextContent('That good is in no drink here.');
    expect(screen.queryByTestId('cocktails-good-chip')).toBeNull();
    expect(rowIds()).toEqual([]);
  });

  it('a goods read that failed says so under ?good=: no drink, no chip, never every drink and never "in no drink here"', async () => {
    goodsUnread = true;
    await mount(`/cocktails?good=${CAMPARI}`);
    await waitFor(() => expect(screen.getByTestId('cocktails-good-note')).toHaveTextContent('could not be read just now, so none is shown.'));
    expect(screen.getByTestId('cocktails-good-note')).not.toHaveTextContent('in no drink here');
    expect(rowIds()).toEqual([]);
    // The chip stays, so the reader can clear a filter that cannot be answered.
    const chip = screen.getByTestId('cocktails-good-chip');
    expect(chip).toHaveTextContent('Pours this good ×');
    fireEvent.click(chip);
    await waitFor(() => expect(screen.queryByTestId('cocktails-good-note')).toBeNull());
  });

  it('a failed figures read keeps the chip under ?good=, so the filter can be cleared', async () => {
    figuresFail = true;
    await mount(`/cocktails?good=${CAMPARI}`);
    await waitFor(() => expect(screen.getByTestId('cocktails-good-note')).toHaveTextContent('could not be read just now, so none is shown.'));
    const chip = screen.getByTestId('cocktails-good-chip');
    expect(chip).toHaveTextContent('Pours this good ×');
    fireEvent.click(chip);
    await waitFor(() => expect(screen.queryByTestId('cocktails-good-note')).toBeNull());
  });

  it('a goods read that failed says a name search matches names only, and still finds the drink by name', async () => {
    goodsUnread = true;
    await mount();
    type('negroni');
    await waitFor(() => expect(screen.getByTestId('cocktails-search-goods-unread')).toHaveTextContent('Goods were not read, so drinks are matched by name only.'));
    expect(rowIds()).toEqual([id(1)]);
  });

  it('a name search with the goods read says nothing about goods', async () => {
    await mount();
    type('negroni');
    await waitFor(() => expect(rowIds()).toEqual([id(1)]));
    expect(screen.getByTestId('cocktails-search-goods-unread')).toHaveTextContent('');
    expect(screen.getByTestId('cocktails-search-goods-unread').textContent).toBe('');
  });

  it('typing slides the rows that stay (motion on) and makes no animation under reduced motion', async () => {
    await mount();
    animate.mockClear();
    type('campari');
    await waitFor(() => expect(rowIds()).toEqual([id(1), id(4)]));
    expect(animate).toHaveBeenCalledTimes(1); // the Americano moved up from the fourth place to the second
    expect(animate.mock.calls[0][1]).toMatchObject({ duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  });

  it('reduced motion: no animation at all', async () => {
    reduced = true;
    await mount();
    animate.mockClear();
    type('campari');
    await waitFor(() => expect(rowIds()).toEqual([id(1), id(4)]));
    expect(animate).not.toHaveBeenCalled();
  });
});
