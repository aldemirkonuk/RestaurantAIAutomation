/**
 * Look at a recipe without leaving the good (r114 g5). A plain click on a dish or drink name in "Used in" opens its
 * recipe in a Sheet stacked over the drawer; a modified click keeps the link. Closing it leaves the drawer as it was.
 * A good link inside the peek closes it and steps the drawer to that good. The recipe sheet is stubbed: it owns its
 * own tests.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import ItemUsedIn, { type DishesLoad } from './ItemUsedIn';
import type { ItemDish } from '../../../services/api/itemDishes';

vi.mock('../../cellar/next/recipe/RecipeSheet', () => ({
  default: (p: { dishId?: string; cocktailId?: string }) => (
    <div data-testid="recipe-stub" data-dish={p.dishId} data-cocktail={p.cocktailId}>
      <a href="/inventory?open=g-lemon">Open in Inventory</a>
    </div>
  ),
}));
const EUR = { state: 'recorded', code: 'EUR' } as const;
const dish: ItemDish = {
  dishId: 'd1', name: 'Pide', section: 'Mains', price: 10, hasRecipe: true, yieldServes: 8, lineCount: 3,
  cost: { perServe: 2.5, perServeExact: 2.5, priced: 3, of: 3, complete: true, partial: 0 },
  uses: [{ label: 'Flour', qtyEntered: 250, unitCode: 'g' }],
};
const dishes: DishesLoad = { status: 'ready', data: { dishes: [dish] } };
const used = {
  status: 'ready' as const,
  data: {
    item: { id: 'i1', kind: 'spirit', displayName: null },
    soldAs: { readable: true, lines: [], source: 's' },
    inCocktails: { readable: true, lines: [{ cocktailId: 'c1', name: 'Rakı sour', quantity: 40, unit: 'ml' }], source: 's' },
    namedNotLinked: { readable: true, lines: [], source: 's' },
  },
};
const onOpenGood = vi.fn();
function Where() {
  return <span data-testid="where">{useLocation().pathname + useLocation().search}</span>;
}
function Harness() {
  const [n, setN] = useState(0);
  return (
    <MemoryRouter initialEntries={['/inventory?open=i1']}>
      <button type="button" data-testid="card" onClick={() => setN(n + 1)}>card {n}</button>
      <ItemUsedIn load={used} dishes={dishes} canManage currency={EUR} onRetry={vi.fn()} onRetryDishes={vi.fn()} onOpenGood={onOpenGood} />
      <Where />
    </MemoryRouter>
  );
}
afterEach(() => {
  cleanup();
  onOpenGood.mockReset();
});

describe('the recipe peek over the drawer', () => {
  it('a plain click on a dish name opens its recipe in a dialog and does not navigate', async () => {
    render(<Harness />);
    fireEvent.click(within(screen.getByTestId('ivd-dish-d1')).getByRole('link', { name: 'Pide' }));
    const stub = await screen.findByTestId('recipe-stub');
    expect(stub.getAttribute('data-dish')).toBe('d1');
    expect(screen.getByRole('dialog', { name: /The recipe of Pide/ })).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/inventory?open=i1');
    expect(screen.getByRole('link', { name: 'Open on its page' }).getAttribute('href')).toBe('/dishes?open=d1');
  });

  it('a drink name opens the drink recipe', async () => {
    render(<Harness />);
    fireEvent.click(within(screen.getByTestId('ivd-used-cocktails')).getByRole('link', { name: 'Rakı sour' }));
    expect((await screen.findByTestId('recipe-stub')).getAttribute('data-cocktail')).toBe('c1');
    expect(screen.getByTestId('where').textContent).toBe('/inventory?open=i1');
  });

  it('a meta, ctrl or shift click keeps the link and opens no peek', () => {
    render(<Harness />);
    const a = within(screen.getByTestId('ivd-dish-d1')).getByRole('link', { name: 'Pide' });
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) fireEvent.click(a, mod);
    expect(screen.queryByTestId('recipe-stub')).toBeNull();
    expect(a.getAttribute('href')).toBe('/dishes?open=d1');
  });

  it('closing the peek returns to the drawer as it was', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('card'));
    fireEvent.click(within(screen.getByTestId('ivd-dish-d1')).getByRole('link', { name: 'Pide' }));
    await screen.findByTestId('recipe-stub');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('recipe-stub')).toBeNull());
    expect(screen.getByTestId('card').textContent).toBe('card 1');
    expect(screen.getByTestId('ivd-dish-d1')).toBeTruthy();
  });

  it('a good link inside the peek closes it and steps the drawer to that good', async () => {
    render(<Harness />);
    fireEvent.click(within(screen.getByTestId('ivd-dish-d1')).getByRole('link', { name: 'Pide' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Open in Inventory' }));
    expect(onOpenGood).toHaveBeenCalledWith('g-lemon');
    expect(screen.getByTestId('where').textContent).toBe('/inventory?open=i1');
    await waitFor(() => expect(screen.queryByTestId('recipe-stub')).toBeNull());
  });
});
