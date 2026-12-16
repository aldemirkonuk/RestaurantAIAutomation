/**
 * 'Sold (30 days)' on a drink's sheet (r112 inventory g2). A dish never shows
 * 0, an unread card shows no figure, a read card says serves a day and the
 * 30-day total, and pressing it opens its days. Fixtures are synthetic.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CocktailRecipe, RecipeSold } from '../../../../services/api/recipes';

const api = vi.hoisted(() => ({ sold: vi.fn() }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: 'r1' }) }));
vi.mock('../../../../services/api/recipes', async (orig) => {
  const real = await orig<Record<string, any>>();
  return { ...real, dishesApi: { ...real.dishesApi, drinkSold: api.sold } };
});

import DrinkCards from './DrinkCards';
import { DISH_SALES_NOT_READ, SOLD_UNREAD_WORDS, useDrinkSold, type SoldState } from './DrinkSold';

const say1 = (n: number) => String(Math.round(n * 10) / 10);

function drink(kind: 'cocktail' | 'dish' = 'cocktail'): CocktailRecipe {
  return {
    kind,
    cocktail: { id: 'c1', name: 'Gin Sour', price: 10, glass: null, garnish: null, method: null, description: null },
    current: { versionId: 'v1', version: 1, yieldServes: 1, method: null, glass: null, garnish: null, createdAt: '', lines: [] },
    cost: null,
    versionCount: 1,
    legacyLines: [],
  } as CocktailRecipe;
}

function days(cells: Record<string, [number, number]>): Extract<RecipeSold, { readable: true }> {
  const out: Array<{ day: string; sold: number; given: number; unread: number }> = [];
  for (let i = 0; i < 30; i++) {
    const day = new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10);
    const [sold, given] = cells[day] ?? [0, 0];
    out.push({ day, sold, given, unread: 0 });
  }
  const sum = (k: 'sold' | 'given') => out.reduce((a, d) => a + d[k], 0);
  return {
    readable: true,
    zone: 'Europe/Istanbul',
    from: out[0].day,
    to: out[29].day,
    days: out,
    totals: { sold: sum('sold'), given: sum('given'), unread: 0 },
    buttons: 1,
    source: 'Counted from the till as each sale was rung.',
  };
}

const card = () => screen.getByTestId('drink-card-sold');
const figure = () => card().querySelector('.cl-rcp-card-fig')!.textContent ?? '';

afterEach(() => {
  cleanup();
  api.sold.mockReset();
});

describe("DrinkCards: 'Sold (30 days)'", () => {
  it('a dish never shows 0: it says its sales are not read from the till yet', () => {
    render(<DrinkCards data={drink('dish')} sayMoney={null} unsaved={false} sold={{ status: 'dish' }} saySold={say1} />);
    expect(figure()).toBe('Not read');
    expect(card().textContent).toContain(DISH_SALES_NOT_READ);
    expect(figure() + card().querySelector('.cl-rcp-card-said')!.textContent).not.toMatch(/\d/);
    expect(card().dataset.known).toBe('false');
    expect(screen.queryByTestId('drink-card-sold-open')).toBeNull();
  });

  it('an unread card shows no figure and says it could not be read', () => {
    render(<DrinkCards data={drink()} sayMoney={null} unsaved={false} sold={{ status: 'unread', reason: 'no time zone set' }} saySold={say1} />);
    expect(figure()).not.toMatch(/\d/);
    expect(card().textContent).toContain(`${SOLD_UNREAD_WORDS}: no time zone set`);
    expect(screen.queryByTestId('drink-card-sold-open')).toBeNull();
    cleanup();
    render(<DrinkCards data={drink()} sayMoney={null} unsaved={false} sold={{ status: 'reading' }} saySold={say1} />);
    expect(figure()).not.toMatch(/\d/);
  });

  it('a read card is serves a day plus the 30-day total, one decimal when fractional; staff see it too', () => {
    const sold: SoldState = { status: 'read', data: days({ '2026-11-10': [3.5, 1], '2026-11-20': [2, 0], '2026-11-21': [-2, 0] }) };
    render(<DrinkCards data={drink()} sayMoney={null} unsaved={false} sold={sold} saySold={say1} />);
    expect(figure()).toBe('0.1 a day');
    expect(card().textContent).toContain('3.5 in 30 days; 1 given.');
    expect(card().textContent).toContain('Counted from the till');
  });

  it('a read drink with no sale is 0, because the till was read', () => {
    render(<DrinkCards data={drink()} sayMoney={null} unsaved={false} sold={{ status: 'read', data: days({}) }} saySold={say1} />);
    expect(figure()).toBe('0 a day');
  });

  it('pressing the card opens its 30 days, bars and given strip, and lands on them', async () => {
    const sold: SoldState = { status: 'read', data: days({ '2026-11-10': [6, 2], '2026-11-20': [3, 0] }) };
    render(<DrinkCards data={drink()} sayMoney={null} unsaved={false} sold={sold} saySold={say1} nutritionId="rcp-whatisin-c1" />);
    expect(screen.queryByTestId('drink-sold-days')).toBeNull();
    const btn = screen.getByTestId('drink-card-sold-open');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    const box = screen.getByTestId('drink-sold-days');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.getAttribute('aria-controls')).toBe(box.id);
    const bars = box.querySelectorAll('.cl-rcp-sold-bars > i > b');
    expect(bars).toHaveLength(30);
    expect((bars[6] as HTMLElement).style.height).toBe('100%');
    expect((bars[16] as HTMLElement).style.height).toBe('50%');
    expect(box.querySelector('[role="img"]')!.getAttribute('aria-label')).toContain('the most, 6, on 2026-11-10');
    await waitFor(() => expect(document.activeElement).toBe(box));
  });

  it('a second press closes the days, unmounts them, and focus stays on the card', async () => {
    const sold: SoldState = { status: 'read', data: days({ '2026-11-10': [6, 2] }) };
    render(<DrinkCards data={drink()} sayMoney={null} unsaved={false} sold={sold} saySold={say1} nutritionId="rcp-whatisin-c1" />);
    const btn = screen.getByTestId('drink-card-sold-open');
    fireEvent.click(btn);
    const box = screen.getByTestId('drink-sold-days');
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('drink-sold-days')).toBeNull();
    expect(document.activeElement).toBe(btn);
    // and it opens again
    fireEvent.click(btn);
    expect(screen.getByTestId('drink-sold-days')).toBeTruthy();
  });

  it('a dish sheet never asks the till', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let seen: SoldState | null = null;
    function Probe({ kind }: { kind: 'cocktail' | 'dish' }) {
      seen = useDrinkSold(kind, 'c1');
      return null;
    }
    render(
      <QueryClientProvider client={qc}>
        <Probe kind="dish" />
      </QueryClientProvider>,
    );
    expect(seen).toEqual({ status: 'dish' });
    expect(api.sold).not.toHaveBeenCalled();
    cleanup();
    api.sold.mockResolvedValue({ readable: false, reason: 'boom' });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Probe kind="cocktail" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(seen).toEqual({ status: 'unread', reason: 'boom' }));
  });

  it('the days box enters once, released at its end, and not at all under reduced motion', () => {
    const css = readFileSync(resolve(__dirname, '../cellar-next.css'), 'utf8');
    const block = css.slice(css.indexOf('.cl-rcp-sold-days'), css.indexOf('@keyframes cl-rcp-sold-in'));
    const anims = [...block.matchAll(/animation:[^;]+;/g)].map((m) => m[0]);
    expect(anims).toEqual(['animation: cl-rcp-sold-in 200ms cubic-bezier(0.16, 1, 0.3, 1) backwards;']);
    expect(block).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.cl-rcp-sold-bars-wrap \{ animation/);
    expect(block).toContain('.cl-rcp-sold-box { height: 56px; }');
  });
});
