/**
 * The house allergen chart (r112 inventory-g5): every dish and drink against
 * the 14 allergens, read from the lists' own RowAllergens. Nothing is printed
 * blank, a read that failed says so on every row it touches, a line that states
 * nothing is Not stated (never Free), and staff open it with no money on it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ALLERGEN_KEYS } from './ListAllergens';
import { CHART_WORDS, cellWord, chartRead, sayReadAt } from './AllergenChart';

const RID = '11111111-1111-4111-8111-111111111111';
const BAKLAVA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SOUP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TART = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const NEGRONI = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SOUR = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const h = vi.hoisted(() => ({ get: vi.fn(), auth: {} as Record<string, unknown> }));
vi.mock('../../../../services/api/client', () => ({
  apiClient: { get: h.get, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getErrorStatus: () => null,
}));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => h.auth }));

import AllergenChartButton from './AllergenChart';

const free = Object.fromEntries(ALLERGEN_KEYS.map((k) => [k, 'free']));
const fig = (id: string, key: 'dishId' | 'cocktailId', allergens: unknown) => ({
  [key]: id, price: null, hasRecipe: allergens !== null, yieldServes: 1, lineCount: 2, cost: null, allergens,
});
const dishFigures = () => ({
  costsUnread: false,
  dishes: [
    fig(BAKLAVA, 'dishId', { readable: true, status: { ...free, tree_nuts: 'contains', gluten: 'contains', sesame: 'may_contain' }, unstatedBy: [] }),
    fig(SOUP, 'dishId', null),
    // Lemons say nothing of milk; lupin is missing from the answer altogether.
    fig(TART, 'dishId', { readable: true, status: { ...free, milk: 'not_stated', lupin: undefined }, unstatedBy: ['Lemons'] }),
  ],
});
let drinkFiguresAnswer: () => Promise<unknown>;
let dishesAnswer: () => Promise<unknown>;

beforeEach(() => {
  drinkFiguresAnswer = async () => ({
    data: {
      costsUnread: false,
      drinks: [
        fig(NEGRONI, 'cocktailId', { readable: true, status: { ...free, sulphites: 'contains' }, unstatedBy: [] }),
        fig(SOUR, 'cocktailId', { readable: false }),
      ],
    },
  });
  dishesAnswer = async () => ({
    data: [
      { id: BAKLAVA, name: 'Baklava', section: 'Desserts', price: 180 },
      { id: SOUP, name: 'Soup', section: 'Starters', price: 90 },
      { id: TART, name: 'Lemon tart', section: 'Desserts', price: 150 },
    ],
  });
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/settings/time-zone') return { data: { restaurantId: RID, zone: 'Europe/Istanbul', readable: true } };
    if (url === `/recipes/${RID}/dishes`) return dishesAnswer();
    if (url === `/recipes/${RID}/dishes/figures`) return { data: dishFigures() };
    if (url === `/recipes/${RID}/drinks/figures`) return drinkFiguresAnswer();
    if (url === `/cocktails/${RID}`) {
      return {
        data: {
          rows: [
            { id: NEGRONI, name: 'negroni', display_name: 'Negroni', menu_section: 'Classics', method: null, glass: null, garnish: null, price: 420, description: null },
            { id: SOUR, name: 'Whisky sour', display_name: null, menu_section: 'Classics', method: null, glass: null, garnish: null, price: 380, description: null },
          ],
          count: 2, truncated: false, referenceRows: 0, recipesAvailable: false, scopeNote: '',
        },
      };
    }
    throw new Error(`unexpected GET ${url}`);
  });
  h.auth = { activeRestaurantId: RID, activeRole: 'staff', user: { userId: 'u1', role: 'staff' } };
});

afterEach(() => {
  document.documentElement.removeAttribute('data-print-chart');
});

async function openChart() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AllergenChartButton />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByTestId('allergen-chart-open'));
  return screen.findByTestId('allergen-chart');
}

const cell = (id: string, k: string) => screen.getByTestId(`chart-${id}-${k}`);

describe('the allergen chart', () => {
  it('staff open one chart holding a dish and a drink, with no money on it', async () => {
    const chart = await openChart();
    await screen.findByTestId(`chart-row-${NEGRONI}`);
    expect(screen.getByTestId(`chart-row-${BAKLAVA}`)).toBeInTheDocument();
    expect(cell(BAKLAVA, 'tree_nuts')).toHaveTextContent('Contains');
    expect(cell(BAKLAVA, 'sesame')).toHaveTextContent('May contain');
    expect(cell(BAKLAVA, 'fish')).toHaveTextContent('Free');
    expect(cell(NEGRONI, 'sulphites')).toHaveTextContent('Contains');
    // One table per section, dishes then drinks, each with the 14 allergens as columns.
    const captions = within(chart).getAllByRole('table').map((t) => t.querySelector('caption')?.textContent);
    expect(captions).toEqual(['Dishes · Desserts', 'Dishes · Starters', 'Drinks · Classics']);
    expect(within(chart).getAllByRole('table')[0].querySelectorAll('thead th')).toHaveLength(15);
    // Staff: no price and no cost reach the chart (the list held 180, 420).
    expect(chart.textContent).not.toMatch(/180|420|₺|\$/);
    expect(screen.getByTestId('chart-read-at')).toHaveTextContent(/^Read at .+\. From recipes as recorded\.$/);
  });

  it('a line that states nothing reads Not stated, never Free; a missing status too', async () => {
    await openChart();
    await screen.findByTestId(`chart-row-${TART}`);
    expect(cell(TART, 'milk')).toHaveTextContent('Not stated');
    expect(cell(TART, 'milk')).not.toHaveTextContent('Free');
    expect(cell(TART, 'lupin')).toHaveTextContent('Not stated');
    expect(cell(TART, 'eggs')).toHaveTextContent('Free');
  });

  it('an unread row prints Could not be read across it; no recipe prints No recipe; no cell is blank', async () => {
    const chart = await openChart();
    await screen.findByTestId(`chart-row-${SOUR}`);
    expect(cell(SOUR, 'all')).toHaveTextContent('Could not be read');
    expect(cell(SOUR, 'all')).toHaveAttribute('colspan', String(ALLERGEN_KEYS.length));
    expect(cell(SOUP, 'all')).toHaveTextContent('No recipe');
    for (const td of chart.querySelectorAll('tbody td')) expect(td.textContent?.trim()).not.toBe('');
  });

  it('a failed figures read still opens, and every row of that list says so', async () => {
    drinkFiguresAnswer = async () => {
      throw new Error('gateway down');
    };
    await openChart();
    await screen.findByTestId('chart-drinks-allergens-unread');
    expect(cell(NEGRONI, 'all')).toHaveTextContent('Could not be read');
    expect(cell(SOUR, 'all')).toHaveTextContent('Could not be read');
    // The dishes, read fine, keep their words.
    expect(cell(BAKLAVA, 'tree_nuts')).toHaveTextContent('Contains');
  });

  it('a failed names read says the list is unread, not absent', async () => {
    dishesAnswer = async () => {
      throw new Error('gateway down');
    };
    await openChart();
    expect(await screen.findByTestId('chart-dishes-unread')).toHaveTextContent(/Could not be read.*unread, not absent/);
    await screen.findByTestId(`chart-row-${NEGRONI}`);
  });

  it('Print draws the chart alone: it sets the flag, prints, and takes the flag off after', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    await openChart();
    await screen.findByTestId(`chart-row-${NEGRONI}`);
    fireEvent.click(screen.getByTestId('chart-print'));
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.documentElement.hasAttribute('data-print-chart')).toBe(true);
    expect(document.querySelector('body > .cl-print-chart')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(document.documentElement.hasAttribute('data-print-chart')).toBe(false);
    expect(document.querySelector('body > .cl-print-chart')).toBeNull();
    print.mockRestore();
  });
});

describe('the chart’s words', () => {
  it('an unread or absent row is Could not be read, never blank', () => {
    expect(chartRead({ hasRecipe: true, allergens: { readable: false } }, true)).toEqual({ kind: 'unread' });
    expect(chartRead({ hasRecipe: true }, true)).toEqual({ kind: 'unread' });
    expect(chartRead(undefined, true)).toEqual({ kind: 'unread' });
    expect(chartRead({ hasRecipe: true, allergens: { readable: true, status: free as never, unstatedBy: [] } }, false)).toEqual({ kind: 'unread' });
    expect(chartRead({ hasRecipe: false, allergens: null }, true)).toEqual({ kind: 'no_recipe' });
    expect(CHART_WORDS.unread).toBe('Could not be read');
    expect(CHART_WORDS.no_recipe).toBe('No recipe');
  });

  it('only a stated status is said; anything else is Not stated', () => {
    expect(cellWord({ milk: 'not_stated' }, 'milk')).toBe('not_stated');
    expect(cellWord({}, 'milk')).toBe('not_stated');
    expect(cellWord({ milk: 'whatever' as never }, 'milk')).toBe('not_stated');
    expect(cellWord({ milk: 'free' }, 'milk')).toBe('free');
  });

  it('Read at is on the house’s clock, and says when it is the device’s', () => {
    const at = Date.UTC(2026, 11, 3, 9, 5);
    // The reader's locale writes the hour (18:05 or 06:05 PM); the zone decides which hour.
    expect(sayReadAt(at, 'Asia/Tokyo')).toMatch(/18.05|06.05\s?PM/);
    expect(sayReadAt(at, 'UTC')).toMatch(/09.05/);
    expect(sayReadAt(at, 'UTC')).not.toMatch(/device/);
    expect(sayReadAt(at, null)).toMatch(/this device’s clock/);
  });
});

describe('the chart on paper', () => {
  const css = readFileSync(resolve(__dirname, '../cellar-next.css'), 'utf8');
  // The chart's own block, from its comment to the recipe card's.
  const print = css.slice(css.indexOf('/* The house allergen chart'), css.indexOf('/* The recipe card (r104'));

  it('prints alone, repeats each table’s header row on every page, and keeps a row whole', () => {
    expect(print).toMatch(/html\[data-print-chart\] body > \*:not\(\.cl-print-chart\) \{ display: none !important; \}/);
    expect(print).toMatch(/\.cl-print-chart thead \{ display: table-header-group; \}/);
    expect(print).toMatch(/\.cl-print-chart tr \{ break-inside: avoid; \}/);
    expect(css).toMatch(/\.cl-print-chart \{ display: none; \}/);
  });
});
