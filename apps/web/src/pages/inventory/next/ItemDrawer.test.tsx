/**
 * The /inventory item drawer (ItemDrawer.tsx): eight cards, a failed read
 * said as failed and never 0, no money for staff, a food in its own unit.
 * The page wiring (a row opens it, Back closes it) is in InventoryNext.test.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InvRow } from './useInventoryNextData';
import { ALLERGENS, type HouseFields, type ItemFigures, type ItemNutrition } from '../../../services/api/inventory';

const api = vi.hoisted(() => ({ figures: vi.fn(), usedIn: vi.fn(), nutrition: vi.fn(), dishes: vi.fn(), drinks: vi.fn(), taste: vi.fn() }));
vi.mock('../../../services/api/taste', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getTaste: api.taste,
}));
vi.mock('../../../services/api/itemDishes', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemDishes: api.dishes,
  getItemDrinks: api.drinks,
}));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemFigures: api.figures,
  getItemUsedIn: api.usedIn,
  getItemNutrition: api.nutrition,
}));
vi.mock('./RowDropdown', () => ({
  default: (p: { sections?: string[]; actions?: boolean; uom?: string | null; kind?: string | null; settled?: unknown; wasted?: unknown; onOrder?: unknown }) => (
    <div
      data-testid="row-dropdown"
      data-settled={p.settled === undefined ? 'absent' : JSON.stringify(p.settled)}
      data-wasted={p.wasted === undefined ? 'absent' : JSON.stringify(p.wasted)}
      data-onorder={p.onOrder === undefined ? 'absent' : typeof p.onOrder === 'string' ? p.onOrder : 'read'}
      data-sections={p.sections === undefined ? 'all' : p.sections.join(',')}
      data-actions={String(p.actions !== false)}
      data-uom={p.uom ?? ''}
      data-kind={p.kind ?? ''}
    />
  ),
}));

import ItemDrawer, { type NutritionCardProps } from './ItemDrawer';

const row = (over: Partial<InvRow> = {}) =>
  ({
    id: 'i1', wineId: 'w1', name: 'Gravner Ribolla', libraryName: null, producer: 'Gravner', type: 'orange', kind: 'wine',
    vintage: 2016, grape: null, bottleSizeMl: 750, stock: 12, shadow: 0, par: 6, reorderPoint: null, analyticsReadable: true,
    velocity: 1, runway: 12, daysSinceSale: 1, deadStock: false, usageSource: null, usageSince: null, usageUntil: null, usageQty: null, bottle: 92, glass: 18, pourMl: 150, wac: 40,
    costProvenance: 'invoice', value: 480, lastCountedAt: '2026-09-30T10:00:00Z', openMl: null,
    zones: [{ locationId: 'z1', qty: 12 }], providerId: null, providerName: null, standing: 'above', active: true, ...over,
  }) as InvRow;

const figures = (over: Partial<ItemFigures> = {}): ItemFigures => ({
  waste: { readable: true, qty30d: 2, given30d: 1, value30d: 80, source: 'Written off in the last 30 days.' },
  countGap: {
    readable: true,
    last: [{ countedAt: '2026-09-30T10:00:00Z', expected: 13, counted: 12, variance: -1, by: 'Ayşe', money: -40 }],
    source: 'The last counts.',
  },
  costTrend: {
    readable: true,
    points: [
      { receivedAt: '2026-08-01T10:00:00Z', unitCost: 37 },
      { receivedAt: '2026-09-01T10:00:00Z', unitCost: 40 },
    ],
    changePct: 8,
    source: 'What each delivery cost.',
  },
  ...over,
});

const nothingStated: ItemNutrition = {
  item: { id: 'i1', name: 'Gravner Ribolla', kind: 'wine', uom: 'bottle' },
  suggestedBasis: '100ml',
  figures: null,
  allergens: ALLERGENS.map((a) => ({ allergen: a, status: 'not_stated' as const, statedByName: null, statedAt: null })),
};

const NO_HOUSE: HouseFields = { kind: null, uom: null, displayName: null };
const CURRENCY = /€|EUR|\$|£|₺|TRY|USD/;

function open(
  r: InvRow | null,
  opts: { canManage?: boolean; house?: HouseFields; NutritionCard?: (p: NutritionCardProps) => JSX.Element; TasteCard?: (p: NutritionCardProps) => JSX.Element; code?: string; country?: string | null } = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ItemDrawer
        row={r}
        house={opts.house ?? NO_HOUSE}
        canManage={opts.canManage ?? true}
        currency={{ state: 'recorded', code: opts.code ?? 'EUR', country: opts.country }}
        zoneName={() => 'Cave'}
        locations={[]}
        locationsUnavailable={false}
        providers={[]}
        providersError={null}
        restaurantId="r1"
        onClose={vi.fn()}
        NutritionCard={opts.NutritionCard}
        TasteCard={opts.TasteCard}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.figures.mockReset();
  api.figures.mockResolvedValue(figures());
  api.usedIn.mockReset();
  api.usedIn.mockImplementation(() => new Promise(() => undefined));
  api.dishes.mockReset();
  api.dishes.mockImplementation(() => new Promise(() => undefined));
  api.drinks.mockReset();
  api.drinks.mockImplementation(() => new Promise(() => undefined));
  api.nutrition.mockReset();
  api.nutrition.mockResolvedValue(nothingStated);
  api.taste.mockReset();
  api.taste.mockResolvedValue({ state: 'absent' });
});

describe('the item drawer', () => {
  it('a lira house says the cost change the way it writes its money: "Up %8", never "8%" (r23 walk)', async () => {
    open(row(), { code: 'TRY' });
    await waitFor(() => expect(screen.getByTestId('ivd-card-cost').textContent).toContain('Up %8 since August'));
    expect(screen.getByTestId('ivd-card-cost').textContent).not.toContain('8%');
  });


  it('(a) shows the nine cards (On order since r109 g1), in order, from the row and the figures read', async () => {
    open(row());
    const ids = [...screen.getByTestId('ivd-cards').querySelectorAll('[data-testid^="ivd-card-"]')].map((c) => c.getAttribute('data-testid'));
    expect(ids).toEqual(['onhand', 'value', 'usage', 'cover', 'onorder', 'cost', 'waste', 'gap', 'inside'].map((k) => `ivd-card-${k}`));
    expect(api.figures).toHaveBeenCalledWith('i1', 'r1');
    await waitFor(() => expect(screen.getByTestId('ivd-card-cost').textContent).toContain('Up 8% since August'));
    expect(screen.getByTestId('ivd-card-onhand').textContent).toContain('12 bottles');
    expect(screen.getByTestId('ivd-card-gap').textContent).toContain('−1 bottle');
    expect(screen.getByTestId('ivd-head').textContent).toContain('Orange wine · 750 ml bottle · Cave · counted');
  });

  it('(b) a waste read that failed says so, shows no 0 and no database words', async () => {
    api.figures.mockResolvedValue(
      figures({ waste: { readable: false, qty30d: null, given30d: null, value30d: null, source: 'relation "x" does not exist' } }),
    );
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-card-waste').textContent).toContain('could not be read'));
    const text = (screen.getByTestId('ivd-card-waste').textContent ?? '').replace('Waste (30 days)', '');
    expect(text).not.toMatch(/\b0\b/);
    expect(text).not.toContain('does not exist');
  });

  it('says every figures card failed when the whole read failed', async () => {
    api.figures.mockRejectedValue(new Error('Network Error'));
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-card-gap').textContent).toContain('could not be read'));
    expect(screen.getByTestId('ivd-card-waste').textContent).toContain('could not be read');
  });

  it('says why there is no cost trend when the server keeps none, not "too few receipts"', async () => {
    const why = "What each delivery cost is not shown yet: no record here keeps a delivery's final price.";
    api.figures.mockResolvedValue(figures({ costTrend: { readable: true, points: null, changePct: null, source: why } }));
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-card-cost').textContent).toContain(why));
    expect(screen.getByTestId('ivd-card-cost').textContent).not.toContain('Not enough receipts');
  });

  it('(c) staff see no currency and no Value card', async () => {
    api.figures.mockResolvedValue(
      figures({
        waste: { readable: true, qty30d: 2, given30d: 1, value30d: null, source: 'Written off.' },
        costTrend: { readable: true, points: null, changePct: null, source: 'Cost is shown to owners and managers.' },
      }),
    );
    open(row(), { canManage: false });
    await waitFor(() => expect(screen.getByTestId('ivd-card-waste').textContent).toContain('given away'));
    const panel = screen.getByTestId('ivd-cards').closest('.mdv-ovl__panel') as HTMLElement;
    expect(panel.textContent).not.toMatch(CURRENCY);
    expect(within(panel).queryByTestId('ivd-card-value')).toBeNull();
  });

  it('draws a food with no library row in kg, without bottle words', () => {
    open(row({ wineId: null, name: 'Un', type: null, kind: null, stock: 12400 }), { house: { kind: 'food', uom: 'g', displayName: 'Un' } });
    expect(screen.getByTestId('ivd-card-onhand').textContent).toContain('12.4 kg');
    expect(screen.getByTestId('ivd-head').textContent).toContain('Food');
    expect(screen.getByTestId('ivd-head').textContent).not.toContain('ml bottle');
  });

  it('keeps every gram a count wrote: 1750 g reads 1.75 kg, never 1.8 kg', () => {
    open(row({ wineId: null, name: 'Sugar', type: null, kind: null, stock: 1750, wac: 0.0024 }), { house: { kind: 'food', uom: 'g', displayName: 'Sugar' } });
    expect(screen.getByTestId('ivd-card-onhand').textContent).toContain('1.75 kg');
    expect(screen.getByTestId('ivd-card-cost').textContent).toContain('2.40 a kg');
  });

  it('prices a good kept as items "each", never "a item"', () => {
    open(row({ wineId: null, name: 'Lemons', type: null, kind: null, stock: 40, wac: 0.35 }), { house: { kind: 'food', uom: 'each', displayName: 'Lemons' } });
    const cost = screen.getByTestId('ivd-card-cost').textContent ?? '';
    expect(cost).toContain('0.35 each');
    expect(cost).not.toContain('a item');
  });

  it('prices a good kept in litres "a litre"', () => {
    open(row({ wineId: null, name: 'Oil', type: null, kind: null, stock: 4, wac: 9 }), { house: { kind: 'food', uom: 'l', displayName: 'Oil' } });
    expect(screen.getByTestId('ivd-card-cost').textContent).toContain('a litre');
  });

  it('gives the drawer body its side gutter', () => {
    open(row());
    expect(screen.getByTestId('ivd-head').closest('.iv-sheet-body')).not.toBeNull();
  });

  it('says an id not on the list is not on the list, and reads nothing', () => {
    open(null);
    expect(screen.getByTestId('ivd-gone')).toBeTruthy();
    expect(screen.queryByTestId('ivd-cards')).toBeNull();
    expect(api.figures).not.toHaveBeenCalled();
  });

  it('keeps the acts under the cards with no card open, and no evidence panel drawn', () => {
    open(row(), { house: { kind: 'food', uom: 'g', displayName: 'Un' } });
    const acts = screen.getAllByTestId('row-dropdown');
    expect(acts).toHaveLength(1);
    expect(acts[0].dataset).toMatchObject({ sections: '', actions: 'true', uom: 'g', kind: 'food' });
    expect(screen.queryByTestId('ivd-evidence')).toBeNull();
  });

  it('a card opens its own evidence, without a second set of acts', () => {
    open(row());
    const opened = (id: string) => {
      fireEvent.click(screen.getByTestId(`ivd-card-${id}`));
      const panel = within(screen.getByTestId('ivd-evidence')).queryByTestId('row-dropdown');
      const sections = panel?.dataset.sections ?? null;
      if (panel) expect(panel.dataset.actions).toBe('false');
      fireEvent.click(screen.getByTestId(`ivd-card-${id}`));
      return sections;
    };
    expect(opened('gap')).toBe('where');
    expect(opened('waste')).toBe('wasted,where');
    expect(opened('usage')).toBe('pace');
    expect(opened('cost')).toBe('cost,paper');
    expect(opened('onhand')).toBe('where,facts');
    // "What's in it" opens the nutrition card alone.
    expect(opened('inside')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All the evidence' }));
    expect(within(screen.getByTestId('ivd-evidence')).getByTestId('row-dropdown').dataset.sections).toBe('facts,where,pace,cost,paper');
  });

  it('the Waste card opens what was written off, handed the figures read (r110 g3)', async () => {
    const waste = {
      readable: true, qty30d: 2, given30d: 1, value30d: 80, source: 's', total: 3,
      entries: [{ at: '2026-11-03T10:00:00Z', type: 'waste' as const, qty: 2, reason: 'Spoiled', by: 'Ayşe', value: 80 }],
      byReason: [{ reason: 'Spoiled', type: 'waste' as const, qty: 2 }, { reason: 'Staff', type: 'comp' as const, qty: 1 }],
    };
    api.figures.mockResolvedValue(figures({ waste }));
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-card-waste').textContent).toContain('given away'));
    fireEvent.click(screen.getByTestId('ivd-card-waste'));
    const panel = within(screen.getByTestId('ivd-evidence')).getByTestId('row-dropdown');
    expect(panel.dataset.sections).toBe('wasted,where');
    expect(JSON.parse(panel.dataset.wasted!)).toEqual(waste);
  });

  it('the Waste evidence says the figures read failed, never an empty list (r110 g3)', async () => {
    api.figures.mockRejectedValue(new Error('down'));
    open(row());
    fireEvent.click(screen.getByTestId('ivd-card-waste'));
    await waitFor(() => expect(within(screen.getByTestId('ivd-evidence')).getByTestId('row-dropdown').dataset.wasted).toBe('"failed"'));
  });

  it('the cost evidence is handed the settled prices the figures read, and says it reads or failed rather than nothing (r36, gap 9)', async () => {
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-card-cost').textContent).toContain('Up 8% since August'));
    fireEvent.click(screen.getByTestId('ivd-card-cost'));
    const panel = within(screen.getByTestId('ivd-evidence')).getByTestId('row-dropdown');
    expect(JSON.parse(panel.dataset.settled!)).toEqual([
      { receivedAt: '2026-08-01T10:00:00Z', unitCost: 37 },
      { receivedAt: '2026-09-01T10:00:00Z', unitCost: 40 },
    ]);
    // The acts' own instance draws no cost panel, so it is not handed them.
    const acts = screen.getAllByTestId('row-dropdown').find((el) => el.dataset.actions === 'true')!;
    expect(acts.dataset.settled).toBe('absent');
    cleanup();
    api.figures.mockRejectedValue(new Error('Network Error'));
    open(row());
    fireEvent.click(screen.getByTestId('ivd-card-cost'));
    expect(within(screen.getByTestId('ivd-evidence')).getByTestId('row-dropdown').dataset.settled).toBe('"reading"');
    await waitFor(() =>
      expect(within(screen.getByTestId('ivd-evidence')).getByTestId('row-dropdown').dataset.settled).toBe('"failed"'),
    );
  });

  it('a food its counts have not measured says how to measure it, never "not enough history"', () => {
    open(row({ velocity: 0, runway: null, kind: 'food' }), { house: { kind: 'food', uom: 'g', displayName: 'Un' } });
    expect(screen.getByTestId('ivd-card-usage').textContent).toContain('Not measured yet');
    expect(screen.getByTestId('ivd-card-usage').textContent).toContain('count it twice, at least 3 days apart');
    expect(screen.getByTestId('ivd-card-cover').textContent).toContain('Not known');
    expect(screen.getByTestId('ivd-card-usage').textContent).not.toContain('Not enough history');
  });

  it('a food measured by its counts says its use a day, where it came from, and its days of cover', () => {
    open(
      row({
        velocity: 290,
        runway: 28,
        stock: 8200,
        kind: null,
        usageSource: 'counts',
        usageSince: '2026-10-22T09:00:00Z',
        usageUntil: '2026-11-11T09:00:00Z',
        usageQty: 5800,
      }),
      { house: { kind: 'food', uom: 'g', displayName: 'Flour' } },
    );
    const usage = screen.getByTestId('ivd-card-usage').textContent ?? '';
    expect(usage).toContain('290 g');
    expect(usage).toContain('5.8 kg used between the counts of 22 Oct 2026 and 11 Nov 2026 (20 days)');
    expect(usage).not.toContain('Not measured yet');
    const cover = screen.getByTestId('ivd-card-cover').textContent ?? '';
    expect(cover).toContain('28 days');
    expect(cover).toContain('On hand less what was used since the last count (11 Nov 2026), at its usage a day between its last counts.');
  });

  it('counts that show nothing used say so, and that it is not running down', () => {
    open(
      row({ velocity: 0, runway: null, usageSource: 'counts', usageSince: '2026-10-28T09:00:00Z', usageUntil: '2026-11-07T09:00:00Z', usageQty: 0 }),
      { house: { kind: 'supply', uom: 'each', displayName: 'Napkins' } },
    );
    expect(screen.getByTestId('ivd-card-usage').textContent).toContain('None used');
    expect(screen.getByTestId('ivd-card-cover').textContent).toContain('Not running down');
  });

  it('a good the till sells says what was sold and over how many days it was carried', () => {
    open(
      row({ velocity: 1, runway: 10, stock: 10, usageSource: 'sales', usageSince: '2026-11-02T09:00:00Z', usageUntil: '2026-11-12T09:00:00Z', usageQty: 10 }),
    );
    const usage = screen.getByTestId('ivd-card-usage').textContent ?? '';
    expect(usage).toContain('10 bottles sold in the last 10 days, from the stock ledger, less voids.');
    expect(screen.getByTestId('ivd-card-cover').textContent).toContain('10 days');
  });

  it('a food whose pace could not be read stays unread, never "not drawn by sales"', () => {
    open(row({ velocity: null, runway: null, kind: 'food', analyticsReadable: false }), {
      house: { kind: 'food', uom: 'g', displayName: 'Un' },
    });
    const usage = screen.getByTestId('ivd-card-usage').textContent ?? '';
    expect(usage).not.toContain('Not drawn by sales');
    expect(usage).not.toContain('A sale does not draw');
    expect(usage).toContain('The sales pace could not be read');
    expect(screen.getByTestId('ivd-card-cover').textContent).not.toContain('not measured by sales');
  });

  it('a wine with no sales yet still says not enough history', () => {
    open(row({ velocity: null, runway: null }));
    expect(screen.getByTestId('ivd-card-usage').textContent).toContain('Not enough history');
  });
  it('opens the item detail card, with the NutritionCard slot, from every KPI card', () => {
    open(row());
    for (const id of ['onhand', 'value', 'usage', 'cover', 'onorder', 'cost', 'waste', 'gap', 'inside']) {
      const card = screen.getByTestId(`ivd-card-${id}`);
      expect(card.tagName).toBe('BUTTON');
      fireEvent.click(card);
      const detail = screen.getByTestId('ivd-evidence');
      expect(card.getAttribute('aria-expanded')).toBe('true');
      expect(card.getAttribute('aria-controls')).toBe('ivd-evidence');
      const slot = within(detail).getByTestId('ivd-nutrition-slot');
      expect(slot.getAttribute('data-slot')).toBe('NutritionCard');
      // The slot holds the nutrition card: reading, or what is recorded. Never empty, never 0.
      expect(within(slot).getByTestId('ivn')).toBeTruthy();
      expect(slot.textContent).not.toMatch(/\b0 (kcal|g)\b/);
      fireEvent.click(card);
      expect(screen.queryByTestId('ivd-evidence')).toBeNull();
      expect(card.getAttribute('aria-controls')).toBeNull();
    }
  });

  it('says how many dishes and drinks use the good in one line, and goes to them; says nothing while a read fails (r102 critic-4)', async () => {
    const used = { section: null, price: 10, hasRecipe: true, yieldServes: 1, lineCount: 1, cost: null, uses: [{ label: 'Flour', qtyEntered: 5, unitCode: 'g' }] };
    api.dishes.mockResolvedValue({ dishes: ['d1', 'd2', 'd3'].map((dishId) => ({ ...used, dishId, name: dishId })) });
    api.drinks.mockResolvedValue({ drinks: ['k1', 'k2'].map((cocktailId) => ({ ...used, cocktailId, name: cocktailId })) });
    // Two catalogue cocktail cards: k2 is also a recipe drink (counted once), k9 only a card (counted).
    const group = (lines: unknown[], readable = true) => ({ readable, lines: readable ? lines : null, source: 's' });
    const usedInData = (cards: unknown[], readable = true) => ({
      item: { id: 'i1', kind: 'spirit', displayName: 'x' },
      soldAs: group([]),
      inCocktails: group(cards, readable),
      inDrinkRecipes: group([]),
      namedNotLinked: group([]),
    });
    const card = (cocktailId: string) => ({ cocktailId, name: cocktailId, quantity: 25, unit: 'ml' });
    api.usedIn.mockResolvedValue(usedInData([card('k2'), card('k9')]));
    const spy = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = spy;
    try {
      open(row());
      const chip = await screen.findByTestId('ivd-used-chip');
      expect(chip.textContent).toBe('Used in 3 dishes, 3 drinks');
      fireEvent.click(chip);
      expect(spy.mock.contexts.some((el) => (el as HTMLElement).id === 'ivd-used')).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = was;
    }
    cleanup();
    api.drinks.mockRejectedValue(new Error('down'));
    open(row());
    await screen.findByTestId('ivd-used');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('ivd-used-chip')).toBeNull();
    // The cocktail cards unread: the line would say fewer drinks than the block, so it says nothing.
    cleanup();
    api.drinks.mockResolvedValue({ drinks: ['k1'].map((cocktailId) => ({ ...used, cocktailId, name: cocktailId })) });
    api.usedIn.mockResolvedValue(usedInData([], false));
    open(row());
    await screen.findByTestId('ivd-used');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('ivd-used-chip')).toBeNull();
  });

  it('holds the used-in line from first paint: the slot is there reading, and settles in place as the chip, a failure or none (r103)', async () => {
    const used = { section: null, price: 10, hasRecipe: true, yieldServes: 1, lineCount: 1, cost: null, uses: [{ label: 'Flour', qtyEntered: 5, unitCode: 'g' }] };
    const none = { readable: true, lines: [], source: 's' };
    const usedInNone = { item: { id: 'i1', kind: 'spirit', displayName: 'x' }, soldAs: none, inCocktails: none, inDrinkRecipes: none, namedNotLinked: none };
    api.usedIn.mockResolvedValue(usedInNone);
    api.dishes.mockResolvedValue({ dishes: [{ ...used, dishId: 'd1', name: 'd1' }] });
    api.drinks.mockResolvedValue({ drinks: [] });
    open(row());
    // First paint: the three reads have not answered, and the line's room is already there.
    const slot = screen.getByTestId('ivd-used-slot');
    expect(slot.getAttribute('data-state')).toBe('reading');
    expect(slot.textContent).toBe('Reading where it is used…');
    expect(screen.getByTestId('ivd-cards').nextElementSibling).toBe(slot);
    expect(screen.queryByTestId('ivd-used-chip')).toBeNull();
    // The same element settles into the chip; it is not inserted above the cards later.
    const chip = await screen.findByTestId('ivd-used-chip');
    expect(screen.getByTestId('ivd-used-slot')).toBe(slot);
    expect(slot.contains(chip)).toBe(true);
    cleanup();
    api.dishes.mockResolvedValue({ dishes: [] });
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-used-slot').getAttribute('data-state')).toBe('none'));
    expect(screen.getByTestId('ivd-used-slot').textContent).toBe('Not used in a dish or drink');
    cleanup();
    api.drinks.mockRejectedValue(new Error('down'));
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-used-slot').getAttribute('data-state')).toBe('unread'));
    expect(screen.getByTestId('ivd-used-slot').textContent).toBe('Where it is used could not be read.');
  });

  it('counts what the wine list sells as, and says an unread sold-as group is unread, not none (r102 review)', async () => {
    const sold = { readable: true, lines: [{ name: 'House Red', bottlePrice: 40, byGlassPrice: 9 }], source: 's' };
    const none = { readable: true, lines: [], source: 's' };
    const base = { item: { id: 'i1', kind: 'wine', displayName: 'x' }, soldAs: sold, inCocktails: none, inDrinkRecipes: none, namedNotLinked: none };
    api.dishes.mockResolvedValue({ dishes: [] });
    api.drinks.mockResolvedValue({ drinks: [] });
    // On the list, no recipe use: the block below shows "Sold as", so the line must not say none.
    api.usedIn.mockResolvedValue(base);
    open(row());
    const chip = await screen.findByTestId('ivd-used-chip');
    expect(chip.textContent).toBe('Used in 1 on the menu');
    cleanup();
    // The sold-as group unread: an unread group is not none.
    api.usedIn.mockResolvedValue({ ...base, soldAs: { readable: false, lines: null, source: 's' } });
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-used-slot').getAttribute('data-state')).toBe('unread'));
    expect(screen.getByTestId('ivd-used-slot').textContent).toBe('Where it is used could not be read.');
  });

  it('the used-in slot holds 44 px in the stylesheet (r103)', () => {
    const css = readFileSync(resolve(__dirname, 'item-drawer.css'), 'utf8');
    expect(css).toMatch(/\.ivd-usedslot \{[^}]*min-height: 44px;/);
  });

  it('the detail card sits in a wrapper that stays mounted: data-open flips, the content mounts and goes at once (r102 motion-1)', () => {
    open(row());
    const wrap = screen.getByTestId('ivd-evwrap');
    expect(wrap.getAttribute('data-open')).toBe('false');
    expect(within(wrap).queryByTestId('ivd-evidence')).toBeNull();
    const card = screen.getByTestId('ivd-card-onhand');
    fireEvent.click(card);
    expect(screen.getByTestId('ivd-evwrap')).toBe(wrap);
    expect(wrap.getAttribute('data-open')).toBe('true');
    expect(within(wrap).getByTestId('ivd-evidence')).toBeTruthy();
    fireEvent.click(card);
    expect(screen.getByTestId('ivd-evwrap')).toBe(wrap);
    expect(wrap.getAttribute('data-open')).toBe('false');
    expect(within(wrap).queryByTestId('ivd-evidence')).toBeNull();
  });

  it('a second card pressed while the card is open remounts the evidence (so its fade replays), moves data-on in one frame, and holds the old height for one frame (r108 g15)', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(321);
    try {
      open(row());
      fireEvent.click(screen.getByTestId('ivd-card-value'));
      const first = screen.getByTestId('ivd-evidence');
      expect(first.getAttribute('data-card')).toBe('value');
      expect(first.getAttribute('data-switched')).toBeNull();
      const clip = screen.getByTestId('ivd-evwrap').firstElementChild as HTMLElement;
      expect(clip.style.minHeight).toBe('');
      fireEvent.click(screen.getByTestId('ivd-card-usage'));
      const second = screen.getByTestId('ivd-evidence');
      expect(second).not.toBe(first);
      expect(second.getAttribute('data-card')).toBe('usage');
      expect(second.getAttribute('data-switched')).toBe('true');
      expect(screen.getByTestId('ivd-card-usage').getAttribute('data-on')).toBe('true');
      expect(screen.getByTestId('ivd-card-value').getAttribute('data-on')).toBe('false');
      expect(clip.style.minHeight).toBe('321px');
      await waitFor(() => expect(clip.style.minHeight).toBe(''));
      // Closing is not a switch.
      fireEvent.click(screen.getByTestId('ivd-card-usage'));
      fireEvent.click(screen.getByTestId('ivd-card-value'));
      expect(screen.getByTestId('ivd-evidence').getAttribute('data-switched')).toBeNull();
    } finally {
      height.mockRestore();
    }
  });

  it('brings the opened card into view only after its 200 ms open, and at once for reduced motion (r102 motion-1)', async () => {
    const spy = vi.fn();
    const was = Element.prototype.scrollIntoView;
    const wasMq = window.matchMedia;
    Element.prototype.scrollIntoView = spy;
    try {
      open(row());
      fireEvent.click(screen.getByTestId('ivd-card-onhand'));
      expect(spy).not.toHaveBeenCalled();
      await new Promise((r) => setTimeout(r, 100));
      expect(spy).not.toHaveBeenCalled();
      await waitFor(() => expect(spy.mock.contexts).toContain(screen.getByTestId('ivd-evidence')));
      spy.mockClear();
      cleanup();
      window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
      open(row());
      fireEvent.click(screen.getByTestId('ivd-card-onhand'));
      // At once: the scroll fires on the next tick, not after the 220 ms open (waitFor would wait a second).
      await new Promise((r) => setTimeout(r, 100));
      expect(spy).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = was;
      window.matchMedia = wasMq;
    }
  });

  it('a card press scrolls the detail smoothly, instantly under reduced motion (r109 g7)', async () => {
    const spy = vi.fn();
    const was = Element.prototype.scrollIntoView;
    const wasMq = window.matchMedia;
    Element.prototype.scrollIntoView = spy;
    const at = (el: Element) => spy.mock.calls.filter((_, i) => spy.mock.contexts[i] === el).map((c) => c[0]);
    try {
      open(row());
      fireEvent.click(screen.getByTestId('ivd-card-onhand'));
      await waitFor(() => expect(spy.mock.contexts).toContain(screen.getByTestId('ivd-evidence')));
      expect(at(screen.getByTestId('ivd-evidence'))).toEqual([{ block: 'nearest', behavior: 'smooth' }]);
      spy.mockClear();
      cleanup();
      window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
      open(row());
      fireEvent.click(screen.getByTestId('ivd-card-onhand'));
      await waitFor(() => expect(spy.mock.contexts).toContain(screen.getByTestId('ivd-evidence')));
      expect(at(screen.getByTestId('ivd-evidence'))).toEqual([{ block: 'nearest', behavior: 'auto' }]);
    } finally {
      Element.prototype.scrollIntoView = was;
      window.matchMedia = wasMq;
    }
  });

  it('shows energy per 100 ml on the "What’s in it" card, and the nutrition card in the slot', async () => {
    api.nutrition.mockResolvedValue({
      ...nothingStated,
      figures: {
        basis: '100ml', energyKcal: 69, fatG: null, saturatesG: null, carbohydrateG: null, sugarsG: null, proteinG: null,
        saltG: null, abvPct: 12.5, energyFromAbv: true, source: 'house', sourceRef: null, statedByName: 'Ayşe', statedAt: '2026-11-07T10:00:00Z',
      },
      allergens: nothingStated.allergens.map((a) => (a.allergen === 'sulphites' ? { ...a, status: 'contains' as const } : a)),
    });
    open(row(), { canManage: false });
    await waitFor(() => expect(screen.getByTestId('ivd-card-inside').textContent).toContain('69 kcal per 100 ml'));
    expect(screen.getByTestId('ivd-card-inside').textContent).toContain('Contains 1 of the 14 allergens');
    expect(api.nutrition).toHaveBeenCalledWith('i1', 'r1');
    fireEvent.click(screen.getByTestId('ivd-card-inside'));
    const slot = within(screen.getByTestId('ivd-evidence')).getByTestId('ivd-nutrition-slot');
    expect(within(slot).getByTestId('ivn-figures').textContent).toContain('from the alcohol alone');
    expect(within(slot).getByTestId('ivn-allergens').textContent).toContain('Contains sulphites.');
    // The drawer hands its canManage to the card: staff read only.
    expect(within(slot).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(api.nutrition).toHaveBeenCalledTimes(1);
  });

  it('says the "What’s in it" card could not be read, never "not recorded"', async () => {
    api.nutrition.mockRejectedValue(new Error('Network Error'));
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-card-inside').textContent).toContain('could not be read'));
    expect(screen.getByTestId('ivd-card-inside').textContent).not.toContain('Not recorded');
  });

  it('mounts a given NutritionCard once, in the slot, handed the item', () => {
    const seen: NutritionCardProps[] = [];
    const Nutrition = (p: NutritionCardProps) => {
      seen.push(p);
      return <div data-testid="nutrition-card">{p.row.name}</div>;
    };
    open(row(), { NutritionCard: Nutrition, house: { kind: 'food', uom: 'g', displayName: 'Flour' } });
    expect(screen.queryByTestId('nutrition-card')).toBeNull();
    fireEvent.click(screen.getByTestId('ivd-card-inside'));
    expect(screen.getAllByTestId('nutrition-card')).toHaveLength(1);
    expect(within(screen.getByTestId('ivd-nutrition-slot')).getByTestId('nutrition-card').textContent).toBe('Gravner Ribolla');
    expect(seen.at(-1)).toMatchObject({ row: { id: 'i1' }, house: { kind: 'food' }, restaurantId: 'r1', canManage: true, country: null });
  });

  it('hands the NutritionCard the house country its currency read answered (r109 inventory-g5)', () => {
    const seen: NutritionCardProps[] = [];
    const Nutrition = (p: NutritionCardProps) => {
      seen.push(p);
      return <div data-testid="nutrition-card" />;
    };
    open(row(), { NutritionCard: Nutrition, country: 'Türkiye' });
    fireEvent.click(screen.getByTestId('ivd-card-inside'));
    expect(seen.at(-1)?.country).toBe('Türkiye');
  });

  it('says a count-gap read that failed could not be read, never "Never counted"', async () => {
    api.figures.mockResolvedValue(figures({ countGap: { readable: false, last: null, source: 'timeout' } }));
    open(row());
    await waitFor(() => expect(screen.getByTestId('ivd-card-gap').textContent).toContain('could not be read'));
    expect(screen.getByTestId('ivd-card-gap').textContent).not.toContain('Never counted');
  });

  it('says on hand could not be read when the stock is unknown, never 0', () => {
    open(row({ stock: null, value: null }));
    const text = (screen.getByTestId('ivd-card-onhand').textContent ?? '').replace('On hand', '');
    expect(text).toContain('could not be read');
    expect(text).not.toMatch(/\d/);
  });

  it('reads a food kept in grams in kg, and gives it no bottle size', () => {
    open(row({ stock: 12400, kind: null, type: null, bottleSizeMl: 750 }), { house: { kind: 'food', uom: 'g', displayName: 'Flour' } });
    expect(screen.getByTestId('ivd-card-onhand').textContent).toContain('12.4 kg');
    expect(screen.getByTestId('ivd-card-onhand').textContent).not.toContain('bottle');
  });

  it('gives a food with no unit recorded no bottle size', () => {
    open(row({ kind: null, type: null, bottleSizeMl: 750 }), { house: { kind: 'food', uom: null, displayName: 'Flour' } });
    expect(screen.getByTestId('ivd-head').textContent).toMatch(/^Food · Cave/);
    expect(screen.getByTestId('ivd-head').textContent).not.toContain('ml bottle');
  });
  it('says where the item is used could not be read when that read fails, and reads it again on asking', async () => {
    api.usedIn.mockRejectedValueOnce(new Error('Network Error'));
    open(row());
    const used = await screen.findByText(/Where this item is used could not be read/);
    expect(screen.getByTestId('ivd-used').textContent).not.toContain('Reading where it is used');
    expect(api.usedIn).toHaveBeenCalledTimes(1);
    fireEvent.click(within(used).getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(api.usedIn).toHaveBeenCalledTimes(2));
  });
  it('lists the dishes whose recipe uses a food, and keeps the nutrition slot', async () => {
    api.dishes.mockResolvedValue({
      dishes: [
        {
          dishId: 'd1', name: 'Pide', section: null, price: 10, hasRecipe: true, yieldServes: 8, lineCount: 1,
          cost: { perServe: 2.5, perServeExact: 2.5, priced: 1, of: 1, complete: true, partial: 0 },
          uses: [{ label: 'Flour', qtyEntered: 250, unitCode: 'g' }],
        },
      ],
    });
    open(row(), { house: { kind: 'food', uom: 'g', displayName: 'Flour' } });
    fireEvent.click(screen.getByTestId('ivd-card-inside'));
    const recipes = await screen.findByTestId('ivd-used-recipes');
    await waitFor(() => expect(within(recipes).getByText('Pide')).toBeTruthy());
    expect(screen.getByTestId('ivd-nutrition-slot')).toBeTruthy();
  });
});

describe('the drinks that use a good have their cards', () => {
  const gin = { kind: 'spirit', uom: 'bottle', displayName: 'House Gin' } as HouseFields;
  const usedIn = {
    item: { id: 'i1', kind: 'spirit', displayName: 'House Gin' },
    soldAs: { readable: true, lines: [], source: 's' },
    inCocktails: { readable: true, lines: [], source: 's' },
    inDrinkRecipes: { readable: true, lines: [{ cocktailId: 'c1', name: 'House G&T', label: 'Gin', qtyEntered: 50, unitCode: 'ml' }], source: 's' },
    namedNotLinked: { readable: true, lines: [], source: 's' },
  };

  it('reads the drinks for the opened good and draws each with its pour cost', async () => {
    api.usedIn.mockResolvedValue(usedIn);
    api.drinks.mockResolvedValue({
      drinks: [
        {
          cocktailId: 'c1', name: 'House G&T', section: null, price: 12, hasRecipe: true, yieldServes: 1, lineCount: 2,
          cost: { perServe: 1.5, perServeExact: 1.5, priced: 1, of: 1, complete: true, partial: 0 },
          uses: [{ label: 'Gin', qtyEntered: 50, unitCode: 'ml' }],
        },
      ],
    });
    open(row({ kind: 'spirit', name: 'House Gin' }), { house: gin });
    expect(api.drinks).toHaveBeenCalledWith('i1', 'r1');
    await waitFor(() => expect(screen.getByTestId('ivd-drink-c1-pour-cost').textContent).toContain('12.5%'));
    expect(screen.getByTestId('ivd-drink-c1-per-serve').textContent).toContain('50 ml');
  });

  it('a failed drinks read keeps the drink lines, says why, and reads again on asking', async () => {
    api.usedIn.mockResolvedValue(usedIn);
    api.drinks.mockRejectedValueOnce(new Error('Network Error'));
    open(row({ kind: 'spirit', name: 'House Gin' }), { house: gin });
    const note = await screen.findByTestId('ivd-used-drink-figures-unread');
    expect(screen.getByTestId('ivd-used-drink-recipes').textContent).toContain('House G&T — 50 ml (Gin)');
    api.drinks.mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(within(note).getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(api.drinks).toHaveBeenCalledTimes(2));
  });
});

describe('a supply has nothing in it to state', () => {
  const napkins = { kind: 'supply', uom: 'each', displayName: 'Napkins' } as HouseFields;

  it('a supply shows no "What’s in it" card and never reads nutrition or allergens', async () => {
    open(row({ kind: 'supply', name: 'Napkins', bottleSizeMl: null }), { house: napkins });
    await waitFor(() => expect(api.figures).toHaveBeenCalled());
    expect(screen.queryByTestId('ivd-card-inside')).toBeNull();
    expect(screen.queryByText(/allergen/i)).toBeNull();
    expect(api.nutrition).not.toHaveBeenCalled();
  });

  it('all the evidence for a supply has no nutrition slot', () => {
    open(row({ kind: 'supply', name: 'Napkins', bottleSizeMl: null }), { house: napkins });
    fireEvent.click(screen.getByRole('button', { name: 'All the evidence' }));
    const detail = screen.getByTestId('ivd-evidence');
    expect(within(detail).queryByTestId('ivd-nutrition-slot')).toBeNull();
    expect(detail.textContent).not.toContain('What’s in it');
  });

  it('a food still states what is in it', async () => {
    open(row({ kind: 'food', name: 'Bread flour', bottleSizeMl: null }), { house: { kind: 'food', uom: 'g', displayName: 'Bread flour' } });
    await waitFor(() => expect(api.nutrition).toHaveBeenCalled());
    expect(screen.getByTestId('ivd-card-inside')).toBeTruthy();
  });
});

describe('the taste card slot', () => {
  const napkins = { kind: 'supply', uom: 'each', displayName: 'Napkins' } as HouseFields;
  const food = { kind: 'food', uom: 'g', displayName: 'Bread flour' } as HouseFields;

  it('mounts directly after the nutrition card, and reads taste for that good once', async () => {
    open(row({ kind: 'food', name: 'Bread flour', bottleSizeMl: null }), { house: food });
    fireEvent.click(screen.getByRole('button', { name: 'All the evidence' }));
    const detail = screen.getByTestId('ivd-evidence');
    const nutrition = within(detail).getByTestId('ivd-nutrition-slot');
    const taste = within(detail).getByTestId('ivd-taste-slot');
    expect(taste.getAttribute('data-slot')).toBe('TasteCard');
    expect(nutrition.nextElementSibling).toBe(taste);
    await waitFor(() => expect(within(taste).getByTestId('taste-absent')).toBeTruthy());
    expect(api.taste).toHaveBeenCalledWith('good', 'i1', 'r1');
    expect(api.taste).toHaveBeenCalledTimes(1);
  });

  it('hands the slot the row, so a house can mount its own card', () => {
    const Mine = (p: NutritionCardProps) => <p data-testid="mine">{p.row.id}</p>;
    open(row(), { TasteCard: Mine });
    fireEvent.click(screen.getByRole('button', { name: 'All the evidence' }));
    expect(within(screen.getByTestId('ivd-taste-slot')).getByTestId('mine').textContent).toBe('i1');
    expect(screen.queryByTestId('taste-card')).toBeNull();
  });

  it('a supply has neither the nutrition nor the taste slot, and taste is never read', async () => {
    open(row({ kind: 'supply', name: 'Napkins', bottleSizeMl: null }), { house: napkins });
    fireEvent.click(screen.getByRole('button', { name: 'All the evidence' }));
    await waitFor(() => expect(api.figures).toHaveBeenCalled());
    expect(screen.queryByTestId('ivd-taste-slot')).toBeNull();
    expect(screen.queryByTestId('ivd-nutrition-slot')).toBeNull();
    expect(screen.queryByTestId('taste-card')).toBeNull();
    expect(api.taste).not.toHaveBeenCalled();
  });
});

describe('the first-screen taste line', () => {
  const profile = {
    state: 'ready',
    data: {
      effective: { axes: { sweet: { v: 8, lo: null, hi: null, conf: 0.9, prov: [{ kind: 'staff_line', share: 1 }] } }, descriptors: [], texture: [], conflicts: [] },
      layers: [{ source: 'house', version: 1, method: 'ordinal', statedByName: 'Ayşe', statedAt: '2026-11-19T10:00:00Z', hasNote: false, noteText: null }],
    },
  };

  it('shows before the evidence is opened, and one tap opens the full card', async () => {
    api.taste.mockResolvedValue(profile);
    open(row());
    const line = await screen.findByTestId('taste-line-open');
    expect(line.textContent).toBe('Mainly sweet.');
    expect(screen.queryByTestId('ivd-evidence')).toBeNull();
    fireEvent.click(line);
    const detail = screen.getByTestId('ivd-evidence');
    expect(within(detail).getByTestId('ivd-taste-slot')).toBeTruthy();
    expect((await within(detail).findByTestId('taste-summary')).textContent).toBe('Mainly sweet.');
    expect(api.taste).toHaveBeenCalledTimes(1);
  });

  it('brings the taste card into view when the line opens it', async () => {
    api.taste.mockResolvedValue(profile);
    const spy = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = spy;
    try {
      open(row());
      fireEvent.click(await screen.findByTestId('taste-line-open'));
      await waitFor(() => expect(spy.mock.contexts).toContain(screen.getByTestId('ivd-taste-slot')));
      const slot = screen.getByTestId('ivd-taste-slot');
      expect(spy.mock.calls.find((_, i) => spy.mock.contexts[i] === slot)?.[0]).toEqual({ block: 'nearest', behavior: 'smooth' });
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('a taste ask closed before its 200 ms open does not replay on the next card (r102 review)', async () => {
    api.taste.mockResolvedValue(profile);
    const spy = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = spy;
    try {
      open(row());
      fireEvent.click(await screen.findByTestId('taste-line-open'));
      fireEvent.click(screen.getByRole('button', { name: 'Hide the evidence' }));
      await new Promise((r) => setTimeout(r, 300));
      fireEvent.click(screen.getByTestId('ivd-card-onhand'));
      await waitFor(() => expect(spy.mock.contexts).toContain(screen.getByTestId('ivd-evidence')));
      await new Promise((r) => setTimeout(r, 300));
      expect(spy.mock.contexts.some((el) => (el as HTMLElement).dataset?.testid === 'ivd-taste-slot')).toBe(false);
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('is above the evidence button, never inside the evidence', async () => {
    api.taste.mockResolvedValue(profile);
    open(row());
    const line = await screen.findByTestId('taste-line');
    const bar = screen.getByRole('button', { name: 'All the evidence' }).closest('p')!;
    expect(line.nextElementSibling).toBe(bar);
  });

  it('on a phone the head copy sits right under the header line, above the cards', async () => {
    api.taste.mockResolvedValue(profile);
    open(row());
    const head = await screen.findByTestId('taste-line-head');
    expect(screen.getByTestId('ivd-head').nextElementSibling).toBe(head);
    expect(head.nextElementSibling?.classList.contains('ivd-cards')).toBe(true);
    expect(screen.getByTestId('taste-line-head-open').textContent).toBe('Mainly sweet.');
    expect(api.taste).toHaveBeenCalledTimes(1);
  });

  it('holds a one-line slot while the read is pending, then keeps it for good when it says no profile (r101)', async () => {
    vi.useFakeTimers();
    try {
      let answer: (v: unknown) => void = () => undefined;
      api.taste.mockImplementation(() => new Promise((r) => (answer = r)));
      open(row());
      const hold = screen.getByTestId('taste-line-head-hold');
      expect(hold.getAttribute('aria-hidden')).toBe('true');
      expect(screen.getByTestId('ivd-head').nextElementSibling).toBe(hold);
      await act(async () => { answer({ state: 'ready', data: { effective: null, layers: [] } }); await vi.advanceTimersByTimeAsync(5000); });
      expect(api.taste).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('taste-line-head-hold')).toBe(hold);
      expect(screen.queryByTestId('taste-line-head')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a supply holds no slot', async () => {
    api.taste.mockImplementation(() => new Promise(() => undefined));
    open(row({ kind: 'supply', name: 'Napkins', bottleSizeMl: null }), { house: { kind: 'supply', uom: 'each', displayName: 'Napkins' } as HouseFields });
    await waitFor(() => expect(api.figures).toHaveBeenCalled());
    expect(screen.queryByTestId('taste-line-head-hold')).toBeNull();
  });

  it('is not there when nobody has described the good, or the house has taste notes off', async () => {
    for (const reply of [{ state: 'ready', data: { effective: null, layers: [] } }, { state: 'absent' }]) {
      let answer: (v: unknown) => void = () => undefined;
      api.taste.mockImplementationOnce(() => new Promise((r) => (answer = r)));
      open(row());
      expect(screen.getByTestId('taste-line-head-hold')).toBeTruthy();
      vi.useFakeTimers();
      try {
        await act(async () => { answer(reply); await vi.advanceTimersByTimeAsync(50); });
      } finally {
        vi.useRealTimers();
      }
      expect(screen.queryByTestId('taste-line')).toBeNull();
      expect(screen.queryByTestId('taste-line-head')).toBeNull();
      expect(screen.getByTestId('taste-line-head-hold')).toBeTruthy();
      cleanup();
    }
  });

  it('says so when it could not be read', async () => {
    api.taste.mockResolvedValue({ state: 'failed', reason: 'x' });
    open(row());
    expect((await screen.findByTestId('taste-line-open')).textContent).toBe('How it tastes could not be read just now.');
  });

  it('a supply has no taste line and taste is never read', async () => {
    open(row({ kind: 'supply', name: 'Napkins', bottleSizeMl: null }), { house: { kind: 'supply', uom: 'each', displayName: 'Napkins' } as HouseFields });
    await waitFor(() => expect(api.figures).toHaveBeenCalled());
    expect(screen.queryByTestId('taste-line')).toBeNull();
    expect(api.taste).not.toHaveBeenCalled();
  });
});

describe('the drawer hands the acts what is on order (r110 g5)', () => {
  it('an older gateway that sends no onOrder is handed on as unread, never as no orders at all', async () => {
    open(row({ stock: 4, par: 10 }));
    await waitFor(() => expect(screen.getByTestId('ivd-card-cost').textContent).toContain('Up 8% since August'));
    expect(screen.getAllByTestId('row-dropdown')[0].getAttribute('data-onorder')).toBe('failed');
  });

  it('a gateway that sends onOrder hands it on as read', async () => {
    api.figures.mockResolvedValue(figures({ onOrder: { readable: true, source: 'x', sent: [], unsent: [], arrivingInBookUnit: 0 } }));
    open(row({ stock: 4, par: 10 }));
    await waitFor(() => expect(screen.getAllByTestId('row-dropdown')[0].getAttribute('data-onorder')).toBe('read'));
  });
});
