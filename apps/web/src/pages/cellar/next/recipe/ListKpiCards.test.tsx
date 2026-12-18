/**
 * r113 drinks-g1: the list's KPI cards (the sums are listKpi.test.ts). Owners and managers see four, weighted;
 * staff see quantities only; every card is held from the first paint.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { DrinkFigureRow, ListDrinkSold } from '../../../../services/api/recipes';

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
const s = (sold: number, given = 0, unreadLines = 0, buttons = 1): ListDrinkSold => ({ sold, given, unreadLines, added: null, recent: [], buttons });
const ex = { basis: 'prices_exclude_tax' } as const;

// A: 10% pour cost, 1 serve. B: 30%, 99 serves.
const two = [
  { id: 'a', price: 10 },
  { id: 'b', price: 10 },
];
const twoFigs = new Map([
  ['a', fig('a', cost(1))],
  ['b', fig('b', cost(3))],
]);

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
      return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { a: s(1, 2), b: s(99) }, totals: { sold: 100, given: 2, unreadLines: 0 }, retiredSold: 0, buttons: 2, source: '' } };
    }
    if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 3, drinkCount: 1, groups: [], drinks: [] } };
    if (url === '/settings/currency') return { data: { readable: false, reason: 'x' } };
    throw new Error(`unexpected GET ${url}`);
  });
});

describe('the cards', () => {
  it('owners and managers see four cards, the pour cost weighted', async () => {
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-pour').textContent).toContain('30.0%'));
    expect(screen.getByTestId('kpi-pour').textContent).toContain('Pour cost, 30 days');
    expect(screen.getByTestId('kpi-pour').textContent).toContain('Over 100 of 100 serves sold; 2 given, cost £2.00.');
    expect(screen.getByTestId('kpi-margin').textContent).toContain('£700.00');
    // The margin is today's price and cost, and says so: not the till's own prices.
    expect(screen.getByTestId('kpi-margin').textContent).toContain('Margin at list prices, 30 days');
    expect(screen.getByTestId('kpi-margin').textContent).toContain('not what the till charged');
    expect(screen.getByTestId('kpi-margin').textContent).not.toContain('Margin earned');
    expect(screen.getByTestId('kpi-sold').textContent).toMatch(/100.*2 given/);
    await waitFor(() => expect(screen.getByTestId('kpi-costed').textContent).toContain('3 lines waiting for a good'));
    expect(screen.getByTestId('kpi-costed').textContent).toContain('2 of 2');
  });

  it('comped serves are in the cost and said: 100 sold plus 100 given reads 60%, never the same as no comps', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) {
        return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { b: s(100, 100) }, totals: { sold: 100, given: 100, unreadLines: 0 }, retiredSold: 0, buttons: 1, source: '' } };
      }
      if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
      throw new Error(`unexpected GET ${url}`);
    });
    mount(true, { drinks: [{ id: 'b', price: 10 }] });
    await waitFor(() => expect(screen.getByTestId('kpi-pour').textContent).toContain('60.0%'));
    expect(screen.getByTestId('kpi-pour').textContent).toContain('100 given, cost £300.00');
    expect(screen.getByTestId('kpi-margin').textContent).toContain('£400.00');
  });

  it('only comps poured: the margin is minus what they cost, not a flat 0', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) {
        return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { b: s(0, 50) }, totals: { sold: 0, given: 50, unreadLines: 0 }, retiredSold: 0, buttons: 1, source: '' } };
      }
      if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
      throw new Error(`unexpected GET ${url}`);
    });
    mount(true, { drinks: [{ id: 'b', price: 10 }] });
    await waitFor(() => expect(screen.getByTestId('kpi-margin').textContent).toContain('−£150.00'));
    expect(screen.getByTestId('kpi-margin').textContent).toContain('50 given, cost £150.00');
  });

  it('retired drinks\' serves are in the serves card and named as left out of the pour cost', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) {
        return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { b: s(100) }, totals: { sold: 400, given: 0, unreadLines: 0 }, retiredSold: 300, buttons: 1, source: '' } };
      }
      if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
      throw new Error(`unexpected GET ${url}`);
    });
    mount(true, { drinks: [{ id: 'b', price: 10 }] });
    await waitFor(() => expect(screen.getByTestId('kpi-pour').textContent).toContain('Over 100 of 100 serves sold'));
    expect(screen.getByTestId('kpi-pour').textContent).toContain('300 serves of retired drinks left out');
    expect(screen.getByTestId('kpi-sold').textContent).toContain('400');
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

/* r114 drinks g5 part B: a house no till button can count never reads "0 sold" or "£0 earned". */
describe('no till button names any drink (r114 drinks g5)', () => {
  const answer = (over: Record<string, unknown>) =>
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) {
        return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { a: s(0, 0, 0, 0), b: s(0, 0, 0, 0) }, totals: { sold: 0, given: 0, unreadLines: 0 }, buttons: 0, source: '', ...over } };
      }
      if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
      if (url === '/settings/currency') return { data: { readable: false, reason: 'x' } };
      throw new Error(`unexpected GET ${url}`);
    });

  it('Serves sold and Margin earned read Not counted with the reason, never 0', async () => {
    answer({});
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-sold').textContent).toContain('Not counted'));
    expect(screen.getByTestId('kpi-sold').textContent).toContain('No till button names any drink on this list');
    expect(screen.getByTestId('kpi-margin').textContent).toContain('Not counted');
    expect(screen.getByTestId('kpi-margin').textContent).not.toContain('£0.00');
    expect(screen.getByTestId('kpi-pour').textContent).toContain('No till button names any drink, so each priced drink counts once');
  });

  it('staff read Not counted too', async () => {
    answer({});
    mount(false);
    await waitFor(() => expect(screen.getByTestId('kpi-sold').textContent).toContain('Not counted'));
  });

  it('an answer with no button count is unread, never 0', async () => {
    answer({ buttons: undefined });
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-sold').textContent).toContain('Not read'));
  });
});

/* r114 drinks: when every till line is unreadable the cards say so, never "Nothing sold" and never 0 earned. */
describe('every till line unreadable (r114 drinks)', () => {
  it('Margin is Not known and the pour card does not say nothing sold', async () => {
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) {
        return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { a: s(0, 0, 3), b: s(0) }, totals: { sold: 0, given: 0, unreadLines: 3 }, buttons: 2, source: '' } };
      }
      if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
      if (url === '/settings/currency') return { data: { readable: false, reason: 'x' } };
      throw new Error(`unexpected GET ${url}`);
    });
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-margin').textContent).toContain('Not known'));
    expect(screen.getByTestId('kpi-margin').getAttribute('data-known')).toBe('false');
    expect(screen.getByTestId('kpi-margin').textContent).not.toContain('£0.00');
    expect(screen.getByTestId('kpi-margin').textContent).toContain('Till lines could not be read');
    expect(screen.getByTestId('kpi-pour').textContent).not.toContain('Nothing sold');
    expect(screen.getByTestId('kpi-pour').textContent).not.toContain('None of the 0 serves');
    expect(screen.getByTestId('kpi-pour').textContent).toContain('no serve could be counted');
  });
});

/* r114 drinks: the Serves sold card and the pour card's "Over X of Y serves sold" are one number. */
describe('a drink that nets negative (r114 drinks)', () => {
  it('Serves sold clamps each drink at 0 like the other cards, and says refunds net per drink', async () => {
    // The gateway's total already counts a drink that nets below zero as 0 (recipe-sold.ts), so it answers 100, not 99.
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) {
        return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { a: s(-1), b: s(100) }, totals: { sold: 100, given: 0, unreadLines: 0 }, buttons: 2, source: '' } };
      }
      if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
      if (url === '/settings/currency') return { data: { readable: false, reason: 'x' } };
      throw new Error(`unexpected GET ${url}`);
    });
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-pour').textContent).toContain('Over 100 of 100 serves sold'));
    const sold = screen.getByTestId('kpi-sold').textContent ?? '';
    expect(sold).toContain('100');
    expect(sold).not.toContain('99');
    expect(sold).toContain('refunds net within each drink');
  });
});

/* r115 drinks-r115-2: a pitcher's serves are valued at the list price, and both money cards say so. */
describe('a button that is not 1 serve a sale (r115 drinks-r115-2)', () => {
  const SAID = 'at list price per serve; the till price of a button that is not 1 serve a sale is not used.';
  const till = (severalServeLines: number) =>
    h.get.mockImplementation(async (url: string) => {
      if (url === `/recipes/${RID}/cocktails/sold`) {
        return { data: { readable: true, zone: 'UTC', from: '2026-11-08', to: '2026-12-07', drinks: { a: { ...s(8), severalServeLines }, b: s(5) }, totals: { sold: 13, given: 0, unreadLines: 0 }, buttons: 2, source: '' } };
      }
      if (url === `/recipes/${RID}/drinks/loose-lines`) return { data: { lineCount: 0, drinkCount: 0, groups: [], drinks: [] } };
      if (url === '/settings/currency') return { data: { readable: false, reason: 'x' } };
      throw new Error(`unexpected GET ${url}`);
    });

  it('pour cost and margin say the list price is used; the serves card does not', async () => {
    till(1);
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-pour').textContent).toContain(SAID));
    expect(screen.getByTestId('kpi-margin').textContent).toContain(SAID);
    expect(screen.getByTestId('kpi-sold').textContent).not.toContain('list price');
  });

  it('every button 1 serve a sale: nothing is said', async () => {
    till(0);
    mount(true);
    await waitFor(() => expect(screen.getByTestId('kpi-pour').textContent).toContain('Over 13 of 13 serves sold.'));
    // Main's margin card is labelled 'Margin at list prices', so the check is for the per-serve sentence itself.
    expect(screen.getByTestId('cocktails-kpi').textContent).not.toContain(SAID);
  });
});
