/**
 * The ItemDrawer chain on one tree (r115 inventory-5): #3184 (the frozen step order and its left-the-list line),
 * #3185 (the recipe peek over "Used in") and #3167 (the phone swipe) each edit ItemDrawer.tsx and were merged by hand
 * in the walk. Each has its own suite; nothing pinned the three together. Here one mounted drawer, on a phone with a
 * coarse pointer, must (1) step by swipe through the frozen ids, the same ones the buttons use, and keep the
 * "left the list" line inside the swiped body; (2) hand a good link inside the recipe peek to steps.onStep.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InvRow } from './useInventoryNextData';
import type { HouseFields } from '../../../services/api/inventory';

const api = vi.hoisted(() => ({ figures: vi.fn(), usedIn: vi.fn(), nutrition: vi.fn(), dishes: vi.fn(), drinks: vi.fn(), taste: vi.fn() }));
vi.mock('../../../services/api/taste', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getTaste: api.taste }));
vi.mock('../../../services/api/itemDishes', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getItemDishes: api.dishes, getItemDrinks: api.drinks }));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemFigures: api.figures,
  getItemUsedIn: api.usedIn,
  getItemNutrition: api.nutrition,
}));
vi.mock('./RowDropdown', () => ({ default: () => <div data-testid="row-dropdown" /> }));
vi.mock('../../cellar/next/recipe/RecipeSheet', () => ({
  default: () => (
    <div data-testid="recipe-stub">
      <a href="/inventory?open=c">Open in Inventory</a>
    </div>
  ),
}));

import ItemDrawer from './ItemDrawer';
import { SHEET_PHONE_QUERY } from './useStepSwipe';

class FakePointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    super(type, { bubbles: true, cancelable: true, ...init });
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'touch';
  }
}
function stubMedia() {
  window.matchMedia = vi.fn((q: string) => ({
    matches: q === SHEET_PHONE_QUERY || q === '(pointer: coarse)',
    media: q,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

const mk = (id: string, name: string) =>
  ({
    id, wineId: null, name, libraryName: null, producer: null, type: 'red', kind: 'wine', vintage: null, grape: null, bottleSizeMl: 750,
    stock: 3, shadow: 0, par: 1, reorderPoint: null, analyticsReadable: true, velocity: 1, runway: 3, daysSinceSale: 1, deadStock: false,
    usageSource: null, usageSince: null, usageUntil: null, usageQty: null, bottle: 50, glass: 10, pourMl: 150, wac: 20, costProvenance: 'invoice',
    value: 60, lastCountedAt: null, openMl: null, zones: [], providerId: null, providerName: null, standing: 'above', active: true, rollupReadable: true, locationsReadable: true,
  }) as InvRow;
const ROWS = [mk('a', 'Ankara Red'), mk('b', 'Bodrum White'), mk('c', 'Cappadocia Rose')];
const NO_HOUSE: HouseFields = { kind: null, uom: null, displayName: null };
const FROZEN = ['a', 'b', 'c'] as const;
const LEFT = 'This good no longer matches the list it was opened from.';

const dish = {
  dishId: 'd1', name: 'Pide', section: 'Mains', price: 10, hasRecipe: true, yieldServes: 8, lineCount: 3,
  cost: { perServe: 2.5, perServeExact: 2.5, priced: 3, of: 3, complete: true, partial: 0 },
  uses: [{ label: 'Flour', qtyEntered: 250, unitCode: 'g' }],
};
const used = {
  item: { id: 'b', kind: 'spirit', displayName: null },
  soldAs: { readable: true, lines: [], source: 's' },
  inCocktails: { readable: true, lines: [], source: 's' },
  namedNotLinked: { readable: true, lines: [], source: 's' },
};

const onStep = vi.fn();
function Harness() {
  const [open, setOpen] = useState('b');
  return (
    <ItemDrawer
      row={ROWS.find((r) => r.id === open) ?? null}
      house={NO_HOUSE}
      canManage
      currency={{ state: 'recorded', code: 'EUR' }}
      zoneName={() => 'Cave'}
      locations={[]}
      locationsUnavailable={false}
      providers={[]}
      providersError={null}
      restaurantId="r1"
      onClose={vi.fn()}
      steps={{ ids: FROZEN, leftList: LEFT, onStep: (id) => { onStep(id); setOpen(id); } }}
    />
  );
}
const mount = () =>
  render(
    <MemoryRouter initialEntries={['/inventory?open=b']}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Harness />
      </QueryClientProvider>
    </MemoryRouter>,
  );
const body = () => screen.getByTestId('ivd-stepbody') as HTMLElement;
const ptr = (type: string, x: number) => fireEvent(body(), new FakePointerEvent(type, { clientX: x, clientY: 100 }));
const swipeLeft = () => {
  ptr('pointerdown', 200);
  ptr('pointermove', 185);
  ptr('pointermove', 140);
  ptr('pointermove', 80);
  ptr('pointerup', 80);
};

beforeEach(() => {
  cleanup();
  onStep.mockReset();
  stubMedia();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 300, height: 400, top: 0, left: 0, right: 300, bottom: 400, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
  for (const f of [api.figures, api.nutrition, api.drinks]) {
    f.mockReset();
    f.mockImplementation(() => new Promise(() => undefined));
  }
  api.usedIn.mockReset();
  api.usedIn.mockResolvedValue(used);
  api.dishes.mockReset();
  api.dishes.mockResolvedValue({ dishes: [dish] });
  api.taste.mockReset();
  api.taste.mockResolvedValue({ state: 'absent' });
});
afterEach(() => vi.restoreAllMocks());

describe('the drawer chain on one tree (r115 inventory-5)', () => {
  it('a swipe left steps to the next id of the frozen order and the left-the-list line rides inside the swiped body', () => {
    mount();
    expect(within(body()).getByTestId('ivd-stepleft').textContent).toBe(LEFT);
    expect(body().getAttribute('data-swipe')).toBe('true');
    swipeLeft();
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith('c'); // the frozen ids, the same ones the Next button uses
    expect(screen.getByTestId('ivd-steppos').textContent).toBe('3 of 3');
    expect(within(body()).getByTestId('ivd-stepleft').textContent).toBe(LEFT);
  });

  it('at the last id a swipe left steps nowhere, as the disabled Next button does', () => {
    mount();
    swipeLeft();
    onStep.mockClear();
    swipeLeft();
    expect(onStep).not.toHaveBeenCalled();
    expect((screen.getByTestId('ivd-next') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a good link inside the recipe peek calls steps.onStep with that good and closes the peek', async () => {
    mount();
    fireEvent.click(within(await screen.findByTestId('ivd-dish-d1')).getByRole('link', { name: 'Pide' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Open in Inventory' }));
    expect(onStep).toHaveBeenCalledWith('c');
    await waitFor(() => expect(screen.queryByTestId('recipe-stub')).toBeNull());
  });
});
