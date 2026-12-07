/**
 * r112 drinks-g1: drinks that pour a good off the shelf. /cocktails shows owners and managers "Pours a good off the
 * shelf (N)" only when N > 0, URL-backed as ?gone=1, each kept row saying what it pours and that it is gone. Swap's
 * 'from' step lists the gone goods and finds their lines through the existing ?linkedTo= read; a drink that also pours
 * a second gone good is not sent and is named; a good reached through a made component says to open the component.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LooseDrink, LooseLines as Answer } from '../../../../services/api/recipes';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), manages: true, role: 'owner' }));

vi.mock('../../../../services/api/client', async (orig) => ({
  ...(await orig<typeof import('../../../../services/api/client')>()),
  apiClient: { get: h.get, put: h.put, post: h.post, patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: h.role, user: { role: h.role } }) }));
vi.mock('./useListTax', () => ({ useListTax: () => ({ basis: 'prices_exclude_tax' }) }));
vi.mock('./RecipeSheet', () => ({ default: () => <div /> }));
vi.mock('./LooseLines', () => ({ default: () => null }));
vi.mock('./ShelfPicker', () => ({
  default: ({ onPick }: { onPick: (i: unknown) => void }) => (
    <button type="button" onClick={() => onPick({ id: 'i-new', name: 'New Gin', kind: 'spirit', uom: 'bottle', bottleSizeMl: 700 })}>
      pick New Gin
    </button>
  ),
}));
const base = { display_name: null, menu_section: null, method: null, glass: null, garnish: null, price: null };
vi.mock('../useCellarNextData', () => ({
  useCocktailRegister: () => ({
    data: {
      rows: [
        { id: 'c-mar', name: 'Martini', ...base },
        { id: 'c-gib', name: 'Gibson', ...base },
        { id: 'c-old', name: 'Old Fashioned', ...base },
        { id: 'c-neg', name: 'Negroni', ...base },
      ],
      count: 4, truncated: false, referenceRows: 0, recipesAvailable: true, scopeNote: '',
    },
    loading: false,
    error: null,
  }),
  useCocktailManages: () => h.manages,
  useCocktailWrites: () => ({ create: { mutateAsync: vi.fn(), isPending: false }, amend: { mutateAsync: vi.fn(), isPending: false }, retire: { mutateAsync: vi.fn(), isPending: false } }),
}));
import CocktailRegister from '../CocktailRegister';
import SwapGood from './SwapGood';
import { offShelf } from './goneGoods';

type G = { inventoryId: string | null; name: string; via: string | null; gone: 'archived' | 'deleted' | null };
const g = (inventoryId: string, name: string, gone: G['gone'] = null, via: string | null = null): G => ({ inventoryId, name, via, gone });
const goodsOf: Record<string, G[]> = {
  'c-mar': [g('i-gin', 'House Gin', 'archived'), g('i-ver', 'Dry Vermouth')],
  'c-gib': [g('i-gin', 'House Gin', 'archived'), g('i-oni', 'Onion brine', 'deleted')],
  'c-old': [g('i-bit', 'Angostura'), g(null as never, 'Syrup'), g('i-dem', 'Demerara', 'archived', 'Demerara syrup')],
  'c-neg': [g('i-cam', 'Campari'), g('i-ver', 'Dry Vermouth')],
};
let goods = goodsOf;
const figures = () =>
  Object.keys(goods).map((k) => ({ cocktailId: k, price: null, hasRecipe: true, yieldServes: 1, lineCount: goods[k].length, cost: null, goods: goods[k] }));

const drink = (cocktailId: string, name: string, lines: LooseDrink['lines']): LooseDrink => ({
  cocktailId, name, versionId: `v-${cocktailId}`, yieldServes: 1, method: null, glass: null, garnish: null, lines,
});
const ml = (inventoryId: string, label: string, qty: number) => ({ role: 'stocked' as const, componentId: null, inventoryId, label, qty, unit: 'ml', usablePct: null });
const ginUses: Answer = {
  lineCount: 2,
  drinkCount: 2,
  dishCount: 0,
  groups: [{ key: 'gin', label: 'Gin', drinkCount: 2, proposed: null, sameName: 0, lines: [
    { cocktailId: 'c-mar', index: 0, baseUnit: 'ml10' },
    { cocktailId: 'c-gib', index: 0, baseUnit: 'ml10' },
  ] }],
  drinks: [
    drink('c-mar', 'Martini', [ml('i-gin', 'House Gin', 60), ml('i-ver', 'Dry Vermouth', 15)]),
    drink('c-gib', 'Gibson', [ml('i-gin', 'House Gin', 60), ml('i-oni', 'Onion brine', 5)]),
  ],
} as Answer;

let animate = vi.fn();
const realRect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  goods = goodsOf;
  h.manages = true;
  h.role = 'owner';
  animate = vi.fn();
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const row = this.closest('tr[data-row]');
    const at = row ? Array.from(row.parentElement!.children).indexOf(row) * 40 : 0;
    return { top: at, bottom: at + 40, left: 0, right: 0, width: 0, height: 40, x: 0, y: at, toJSON() {} } as DOMRect;
  };
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === `/recipes/${RID}/drinks/figures`) return { data: { drinks: figures(), costsUnread: false, goodsUnread: false } };
    if (url === `/recipes/${RID}/drinks/loose-lines?linkedTo=i-gin`) return { data: ginUses };
    throw new Error(`unexpected GET ${url}`);
  });
  h.post.mockReset().mockResolvedValue({ data: { perServe: 2.5, perServeExact: 2.5, priced: 2, of: 2, complete: true, partial: 0, lines: [] } });
  h.put.mockReset().mockResolvedValue({ data: { versionId: 'new', version: 2, lines: [] } });
});
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = realRect;
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
});

let search = '';
function Where() {
  search = useLocation().search;
  return null;
}
async function mountRegister(entry = '/cocktails') {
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

describe('/cocktails: drinks that pour a good off the shelf', () => {
  it('the chip counts the drinks pouring a gone good (own line or through a made line) and toggles ?gone=1', async () => {
    await mountRegister();
    const chip = await screen.findByTestId('cocktails-gone-chip');
    expect(chip).toHaveTextContent('Pours a good off the shelf (3)');
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    expect(rowIds()).toHaveLength(4);
    fireEvent.click(chip);
    await waitFor(() => expect(rowIds()).toEqual(['c-mar', 'c-gib', 'c-old']));
    expect(search).toBe('?gone=1');
    expect(screen.getByTestId('cocktails-gone-chip')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('cocktails-gone-chip'));
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(search).toBe('');
  });

  it('?gone=1 keeps those rows, each saying what it pours and that it is gone; the count does not move', async () => {
    await mountRegister('/cocktails?gone=1');
    await waitFor(() => expect(rowIds()).toEqual(['c-mar', 'c-gib', 'c-old']));
    expect(screen.getByTestId('drink-gone-c-mar')).toHaveTextContent('pours House Gin (archived)');
    expect(screen.getByTestId('drink-gone-c-gib')).toHaveTextContent('pours House Gin (archived), Onion brine (deleted)');
    expect(screen.getByTestId('drink-gone-c-old')).toHaveTextContent('pours Demerara through Demerara syrup (archived)');
    expect(screen.queryByTestId('drink-gone-c-neg')).toBeNull();
  });

  it('shows no chip when no drink pours a gone good, and ?gone=1 then filters nothing out', async () => {
    goods = { ...goodsOf, 'c-mar': [g('i-gin', 'House Gin')], 'c-gib': [g('i-gin', 'House Gin')], 'c-old': [g('i-bit', 'Angostura')] };
    await mountRegister('/cocktails?gone=1');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(screen.queryByTestId('cocktails-gone-chip')).toBeNull();
  });

  it('staff see no chip and no filter, even with ?gone=1', async () => {
    h.manages = false;
    h.role = 'staff';
    await mountRegister('/cocktails?gone=1');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(screen.queryByTestId('cocktails-gone-chip')).toBeNull();
    expect(screen.queryByTestId('drink-gone-c-mar')).toBeNull();
  });
});

function mountSwap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <SwapGood manages figures={figures()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByTestId('swap-open'));
}

describe('Swap from a good off the shelf', () => {
  it('lists the gone goods by name with how many drinks pour them; a made-only one says to open its component', () => {
    mountSwap();
    const list = screen.getByTestId('swap-gone');
    expect(within(screen.getByTestId('swap-gone-i-gin')).getByRole('button')).toHaveTextContent('House Gin (archived) · 2 drinks');
    expect(within(screen.getByTestId('swap-gone-i-oni')).getByRole('button')).toHaveTextContent('Onion brine (deleted) · 1 drink');
    const dem = screen.getByTestId('swap-gone-i-dem');
    expect(within(dem).queryByRole('button')).toBeNull();
    expect(dem).toHaveTextContent('Demerara (archived)Made in the house: open Demerara syrup to relink it');
    expect(list).not.toHaveTextContent('Campari');
  });

  it('swaps from the gone good through ?linkedTo=; a drink that also pours a second gone good is not sent and is named', async () => {
    mountSwap();
    fireEvent.click(within(screen.getByTestId('swap-gone-i-gin')).getByRole('button'));
    expect(await screen.findByTestId('swap-uses')).toHaveTextContent('2 lines in 2 drinks pour from it.');
    expect(h.get).toHaveBeenCalledWith(`/recipes/${RID}/drinks/loose-lines?linkedTo=i-gin`);
    fireEvent.click(screen.getByText('pick New Gin'));
    const plan = await screen.findByTestId('swap-plan');
    expect(plan).toHaveTextContent('Gibson: Also pours Onion brine, off the shelf: swap that too');
    await waitFor(() => expect(plan).toHaveTextContent('Martini: cost a serve £2.50 -> £2.50'));
    expect(screen.getByTestId('swap-confirm')).toHaveTextContent('Swap in 1 drink');
    await act(async () => fireEvent.click(screen.getByTestId('swap-confirm')));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    expect(h.put.mock.calls[0][0]).toBe(`/recipes/${RID}/cocktails/c-mar`);
    expect(h.put.mock.calls[0][1].lines[0]).toMatchObject({ inventoryId: 'i-new', label: 'New Gin', qty: 60, unit: 'ml' });
    // The refused drink is never previewed or sent.
    expect(h.post.mock.calls.every(([u]) => u === `/recipes/${RID}/cocktails/c-mar/cost-preview`)).toBe(true);
  });

  it('counts a drink once per gone good and keeps a made component once', () => {
    const out = offShelf([
      { cocktailId: 'a', goods: [g('x', 'X', 'archived'), g('x', 'X', 'archived', 'Mix'), g('x', 'X', 'archived', 'Mix')] },
      { cocktailId: 'b', goods: [g('x', 'X', 'archived', 'Mix')] },
      { cocktailId: 'c', goods: [g('y', 'Y')] },
    ]);
    expect(out).toEqual([{ id: 'x', name: 'X', gone: 'archived', drinks: 1, made: ['Mix'] }]);
  });
});
