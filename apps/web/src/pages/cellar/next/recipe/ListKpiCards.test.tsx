/**
 * r113 drinks-g1: the list's KPI cards. Pour cost and margin are weighted by what sold, over only the drinks
 * with a complete cost, a usable price and every till line read; staff see quantities only.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { DrinkFigureRow, ListDrinkSold } from '../../../../services/api/recipes';
import { weightedFor, leftOutSaid, costedCount } from './listKpi';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../../services/api/client', () => ({
  apiClient: { get: h.get, put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getErrorStatus: () => null,
}));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: 'manager', user: { role: 'manager' } }) }));
import ListKpiCards, { KPI_WITHHELD } from './ListKpiCards';

const cost = (perServe: number, complete = true) => ({ perServe, perServeExact: perServe, priced: 1, of: 1, complete, partial: 0 });
const fig = (id: string, c: ReturnType<typeof cost> | null, hasRecipe = true): DrinkFigureRow =>
  ({ cocktailId: id, price: 10, hasRecipe, yieldServes: 1, lineCount: 1, cost: c }) as DrinkFigureRow;
const s = (sold: number, given = 0, unreadLines = 0): ListDrinkSold => ({ sold, given, unreadLines, added: null, recent: [] });
const ex = { basis: 'prices_exclude_tax' } as const;
const say = (n: number) => String(n);

// A: 10% pour cost, 1 serve. B: 30%, 99 serves.
const two = [
  { id: 'a', price: 10 },
  { id: 'b', price: 10 },
];
const twoFigs = new Map([
  ['a', fig('a', cost(1))],
  ['b', fig('b', cost(3))],
]);

describe('the weighted pour cost', () => {
  it('weights each drink by what it sold: 1 serve at 10% and 99 at 30% is 29.8%, not the mean 20%', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(1), b: s(99) }, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 29.8, servesIn: 100, servesSold: 100 });
    // 1 x (10 - 1) + 99 x (10 - 3)
    expect(w.kind === 'weighted' && w.margin).toBe(702);
  });

  it('an unknown cost, a missing price and an unread line never enter the ratio; each is named', () => {
    const drinks = [...two, { id: 'c', price: 10 }, { id: 'd', price: null }, { id: 'e', price: 10 }, { id: 'f', price: 10 }];
    const figs = new Map([...twoFigs, ['c', fig('c', cost(9, false))], ['d', fig('d', cost(1))], ['e', fig('e', cost(9))], ['f', fig('f', null, false)]]);
    const sold = { a: s(1), b: s(99), c: s(50), d: s(20), e: s(7, 0, 1), f: s(3) };
    const w = weightedFor({ drinks, figures: figs, figuresUnread: false, tax: ex, sold, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 29.8, servesIn: 100, servesSold: 180, left: { noCost: 53, noPrice: 20, unread: 7 } });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    expect(leftOutSaid(w.left, say)).toBe('80 serves left out (53 no cost, 20 no price, 7 unread)');
  });

  it('given serves sit on neither side', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(1, 500), b: s(99, 0) }, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 29.8, margin: 702 });
  });

  it('takes the share against the price less tax, the same rule as the table column', () => {
    const tax = { basis: 'prices_include_tax', ratePct: 25 } as const;
    // net 8; (1 + 3 x 99) / (8 x 100) = 37.25%
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax, sold: { a: s(1), b: s(99) }, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 37.3 });
  });

  it('with nothing sold, falls back to the unweighted mean and says why', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: {}, truncated: false });
    expect(w).toMatchObject({ kind: 'average', pct: 20, priced: 2, why: 'nothingSold' });
    const unread = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: null, truncated: false });
    expect(unread).toMatchObject({ kind: 'average', why: 'salesUnread' });
  });

  it('a list read only in part is withheld, never a total over part of it', () => {
    expect(weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(1), b: s(99) }, truncated: true }).kind).toBe('withheld');
  });

  it('prices including tax with no rate say so rather than weigh', () => {
    const tax = { basis: 'prices_include_tax', ratePct: null } as const;
    expect(weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax, sold: { a: s(1) }, truncated: false })).toEqual({ kind: 'noTaxRate', costed: 2 });
  });

  it('counts the fully costed drinks', () => {
    expect(costedCount([...two, { id: 'c', price: 1 }], new Map([...twoFigs, ['c', fig('c', cost(1, false))]]))).toBe(2);
    expect(costedCount(two, null)).toBeNull();
  });
});

function mount(seesMoney: boolean, over: Partial<Parameters<typeof ListKpiCards>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return render(
    <ListKpiCards
      drinks={two}
      truncated={false}
      figures={{ byId: twoFigs, costsUnread: false, error: null }}
      tax={ex}
      seesMoney={seesMoney}
      sayPct={(n) => `${n.toFixed(1)}%`}
      sayMoney={(n) => `£${Number(n).toFixed(2)}`}
      {...over}
    />,
    { wrapper: wrap },
  );
}

beforeEach(() => {
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === `/recipes/${RID}/cocktails/sold`) {
      return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { a: s(1, 2), b: s(99) }, totals: { sold: 100, given: 2, unreadLines: 0 }, source: '' } };
    }
    if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 3, drinkCount: 1, groups: [], drinks: [] } };
    if (url === '/settings/currency') return { data: { readable: false, reason: 'x' } };
    throw new Error(`unexpected GET ${url}`);
  });
});

describe('the cards', () => {
  it('owners and managers see four cards, the pour cost weighted', async () => {
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-pour').textContent).toContain('29.8%'));
    expect(screen.getByTestId('kpi-pour').textContent).toContain('Pour cost, 30 days');
    expect(screen.getByTestId('kpi-pour').textContent).toContain('Over 100 of 100 serves sold.');
    expect(screen.getByTestId('kpi-margin').textContent).toContain('£702.00');
    expect(screen.getByTestId('kpi-sold').textContent).toMatch(/100.*2 given/);
    await waitFor(() => expect(screen.getByTestId('kpi-costed').textContent).toContain('3 lines waiting for a good'));
    expect(screen.getByTestId('kpi-costed').textContent).toContain('2 of 2');
  });

  it('staff see serves and the drinks on the list, never money, and never read the loose lines', async () => {
    mount(false);
    await waitFor(() => expect(screen.getByTestId('kpi-sold').textContent).toContain('100'));
    const all = screen.getByTestId('cocktails-kpi');
    expect(all.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByTestId('kpi-drinks').textContent).toContain('2');
    expect(all.textContent).not.toMatch(/£|%|Pour cost|Margin|Costed/);
    expect(h.get.mock.calls.map((c) => c[0])).not.toContain(`/recipes/${RID}/drinks/loose-lines`);
  });

  it('holds every card from the first paint, reading', () => {
    h.get.mockImplementation(() => new Promise(() => {}));
    mount(true, { drinks: null });
    const cards = screen.getByTestId('cocktails-kpi').querySelectorAll('li');
    expect(cards).toHaveLength(4);
    cards.forEach((c) => expect(c.textContent).toContain('Reading…'));
  });

  it('a list read only in part withholds the weighted cards', async () => {
    mount(true, { truncated: true });
    await waitFor(() => expect(screen.getByTestId('kpi-sold').textContent).toContain('100'));
    expect(screen.getByTestId('kpi-pour').textContent).toContain(KPI_WITHHELD);
    expect(screen.getByTestId('kpi-margin').textContent).toContain('Withheld');
  });
});
