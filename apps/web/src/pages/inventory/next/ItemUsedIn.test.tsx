/**
 * "Used in" (ItemUsedIn.tsx): three groups by how sure the link is, a failed
 * group said as failed, and the unlinked group never counted in usage.
 */
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ItemUsedIn, {
  goodShareWords,
  SERVES_WHY,
  servesFromStockWords,
  DRINKS_DO_NOT_DRAW,
  DRINK_RECIPES_UNREAD,
  NAMED_NOT_LINKED,
  OLD_RECIPE_BOX,
  drinkHref,
  drinkGroups,
  type DishesLoad,
  type DrinksLoad,
} from './ItemUsedIn';
import { pourCostShare } from '../../cellar/next/recipe/DrinkCards';
import type { ListTax } from '../../cellar/next/recipe/listTax';
import type { ItemDish, ItemDrink } from '../../../services/api/itemDishes';
import type { ItemUsedIn as UsedIn } from '../../../services/api/inventory';

// The swap sheet is SwapGood.test's; here only that the drawer opens it with its own good.
vi.mock('../../cellar/next/recipe/SwapGood', () => ({
  SwapSheet: ({ initialFrom, onClose }: { initialFrom: { name: string }; onClose: () => void }) => (
    <div data-testid="swap-sheet">
      swapping {initialFrom.name}
      <button type="button" onClick={onClose}>
        close swap
      </button>
    </div>
  ),
}));
const EUR = { state: 'recorded', code: 'EUR' } as const;
const ok = <T,>(lines: T[]) => ({ readable: true, lines, source: 's' });
/** What the gateway sends when it read each drink's current recipe. */
const oldBox = <T,>(lines: T[]) => ({ ...ok(lines), withoutCurrentRecipe: true as const });
const line = (id: string, name: string) => ({ menuItemId: id, menuId: 'menu', name, byGlassPrice: 18, bottlePrice: 92 });

const NO_DISHES: DishesLoad = { status: 'ready', data: { dishes: [] } };

function load(over: Partial<UsedIn> = {}) {
  return {
    status: 'ready' as const,
    data: {
      item: { id: 'i1', kind: 'spirit', displayName: null },
      soldAs: ok([line('m1', 'Rakı, single')]),
      inCocktails: ok([{ cocktailId: 'c1', name: 'Rakı sour', quantity: 40, unit: 'ml' }]),
      namedNotLinked: ok([line('m2', 'Rakı table set')]),
      ...over,
    },
  };
}

describe('Used in', () => {
  it('says a drink that uses the good does not take it from stock at the till yet (ADR 0360)', () => {
    render(
      <MemoryRouter>
        <ItemUsedIn
        dishes={NO_DISHES}
        onRetryDishes={vi.fn()}
          load={load({ inDrinkRecipes: ok([{ cocktailId: 'c2', name: 'Lime sour', label: 'Lime', qtyEntered: 20, unitCode: 'ml' }]) })}
          canManage
          currency={EUR}
          onRetry={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('ivd-used-cocktails').textContent).toContain(DRINKS_DO_NOT_DRAW);
    expect(screen.getByTestId('ivd-used-drink-recipes').textContent).toContain(DRINKS_DO_NOT_DRAW);
  });

  const cardsText = (over: Partial<UsedIn>) => {
    render(<MemoryRouter><ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load(over)} canManage currency={EUR} onRetry={vi.fn()} /></MemoryRouter>);
    return screen.getByTestId('ivd-used-cocktails').textContent ?? '';
  };

  it('a drink only the old recipe box holds is marked read only, with its quantity (r103 need 7)', () => {
    expect(cardsText({ inCocktails: oldBox([{ cocktailId: 'c1', name: 'Rakı sour', quantity: 40, unit: 'ml' }]) })).toContain(`40 ml · ${OLD_RECIPE_BOX}`);
    expect(OLD_RECIPE_BOX).toBe('old recipe box, read only');
  });

  it('a card is not called old unless the gateway said so, even when the recipe list is read (r103 finding 5)', () => {
    const text = cardsText({ inDrinkRecipes: ok([]) });
    expect(text).toContain('40 ml');
    expect(text).not.toContain(OLD_RECIPE_BOX);
  });

  it('a card whose current recipe names the good without a link says so, and is not called old', () => {
    const text = cardsText({ inCocktails: oldBox([{ cocktailId: 'c1', name: 'Converted', quantity: 50, unit: 'ml', namedNotLinked: true as const }]) });
    expect(text).toContain(`Converted50 ml · ${NAMED_NOT_LINKED}`);
    expect(text).not.toContain(OLD_RECIPE_BOX);
  });

  it('a drink that uses the good opens that drink, in the app and outside it', () => {
    const withRecipe = load({
      inDrinkRecipes: ok([{ cocktailId: 'c 2', name: 'Rakı highball', label: 'Rakı', qtyEntered: 40, unitCode: 'ml' }]),
    });
    const { unmount } = render(
      <MemoryRouter>
        <ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={withRecipe} canManage currency={EUR} onRetry={vi.fn()} />
      </MemoryRouter>,
    );
    expect(within(screen.getByTestId('ivd-used-cocktails')).getByRole('link', { name: 'Rakı sour' }).getAttribute('href')).toBe('/cocktails?open=c1');
    expect(
      within(screen.getByTestId('ivd-used-drink-recipes')).getByRole('link', { name: /Rakı highball/ }).getAttribute('href'),
    ).toBe(drinkHref('c 2'));
    expect(drinkHref('c 2')).toBe('/cocktails?open=c%202');
    // A menu line has no page of its own to open yet, so it is not drawn as a link.
    expect(within(screen.getByTestId('ivd-used-sold')).queryByRole('link')).toBeNull();
    unmount();
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={withRecipe} canManage currency={EUR} onRetry={vi.fn()} />);
    expect(within(screen.getByTestId('ivd-used-cocktails')).getByRole('link', { name: 'Rakı sour' }).getAttribute('href')).toBe('/cocktails?open=c1');
  });

  it('(d) draws the three groups, and says the unlinked one is not counted in usage', () => {
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load()} canManage currency={EUR} onRetry={vi.fn()} />);
    expect(within(screen.getByTestId('ivd-used-sold')).getByText('Rakı, single')).toBeTruthy();
    expect(within(screen.getByTestId('ivd-used-cocktails')).getByText('Rakı sour')).toBeTruthy();
    const named = screen.getByTestId('ivd-used-named');
    expect(within(named).getByText('Rakı table set')).toBeTruthy();
    expect(named.textContent).toContain('not counted in usage');
    expect(screen.getByTestId('ivd-used-recipes').textContent).toContain('In dish recipes');
    expect(screen.queryByText(/Link this/)).toBeNull();
  });

  it('says a group that failed could not be read, and draws no lines for it', () => {
    render(
      <ItemUsedIn
        dishes={NO_DISHES}
        onRetryDishes={vi.fn()}
        load={load({ inCocktails: { readable: false, lines: null, source: 'permission denied for table cocktails' } })}
        canManage
        currency={EUR}
        onRetry={vi.fn()}
      />,
    );
    const g = screen.getByTestId('ivd-used-cocktails');
    expect(g.textContent).toContain('could not be read');
    expect(g.textContent).not.toContain('permission denied');
  });

  it('never says a food is used nowhere: each group says None under its own sentence, and the dish recipes say theirs', () => {
    const noMenu = 'This house has no current menu, so no line is on it. A menu that was read but never made current is not counted.';
    const notDrink = 'A cocktail recipe names a catalogue drink, and this item is not one.';
    render(
      <ItemUsedIn
        dishes={NO_DISHES}
        onRetryDishes={vi.fn()}
        load={load({
          item: { id: 'i1', kind: 'food', displayName: 'Flour' },
          soldAs: { readable: true, lines: [], source: noMenu },
          inCocktails: { readable: true, lines: [], source: notDrink },
          namedNotLinked: { readable: true, lines: [], source: noMenu },
        })}
        canManage
        currency={EUR}
        onRetry={vi.fn()}
      />,
    );
    const all = screen.getByTestId('ivd-used').textContent ?? '';
    expect(all).not.toMatch(/not on the menu|in a recipe yet|not used|used nowhere/i);
    expect(screen.getByTestId('ivd-used-sold-none').textContent).toBe('None.');
    expect(screen.getByTestId('ivd-used-sold').textContent).toContain(noMenu);
    expect(screen.getByTestId('ivd-used-cocktails-none').textContent).toBe('None.');
    expect(screen.getByTestId('ivd-used-cocktails').textContent).toContain(notDrink);
    // Nothing named and unlinked is nothing to link: that group stays out.
    expect(screen.queryByTestId('ivd-used-named')).toBeNull();
    expect(screen.getByTestId('ivd-used-recipes').textContent).toContain("No dish's current recipe uses this good.");
  });

  it('still shows the menu dish an item is sold as when it is in no cocktail', () => {
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load({ inCocktails: ok([]), namedNotLinked: ok([]) })} canManage currency={EUR} onRetry={vi.fn()} />);
    expect(within(screen.getByTestId('ivd-used-sold')).getByText('Rakı, single')).toBeTruthy();
    expect(screen.queryByTestId('ivd-used-sold-none')).toBeNull();
    expect(screen.getByTestId('ivd-used-cocktails-none')).toBeTruthy();
  });

  it('says a failed group failed even when every other group is empty, and draws no None for it', () => {
    render(
      <ItemUsedIn
        dishes={NO_DISHES}
        onRetryDishes={vi.fn()}
        load={load({ soldAs: { readable: false, lines: null, source: 'x' }, inCocktails: ok([]), namedNotLinked: ok([]) })}
        canManage
        currency={EUR}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByTestId('ivd-used-sold').textContent).toContain('could not be read');
    expect(screen.queryByTestId('ivd-used-sold-none')).toBeNull();
    expect(screen.getByTestId('ivd-used-cocktails-none')).toBeTruthy();
  });

  it('says a group marked unreadable failed even if it carries an empty list, never None', () => {
    render(
      <ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load({ inCocktails: { readable: false, lines: [], source: 'x' } })} canManage currency={EUR} onRetry={vi.fn()} />,
    );
    expect(screen.getByTestId('ivd-used-cocktails').textContent).toContain('could not be read');
    expect(screen.queryByTestId('ivd-used-cocktails-none')).toBeNull();
  });

  it('lists a cocktail that names the item twice as two lines, with no duplicate key, in written quantities', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ItemUsedIn
        dishes={NO_DISHES}
        onRetryDishes={vi.fn()}
        load={load({
          inCocktails: oldBox([
            { cocktailId: 'c1', name: 'Rakı sour', quantity: 0.1 + 0.2, unit: 'oz' },
            { cocktailId: 'c1', name: 'Rakı sour', quantity: 0.1 + 0.2, unit: 'oz' },
            { cocktailId: 'c2', name: 'Lion milk', quantity: 29.5735295625, unit: 'ml' },
          ]),
        })}
        canManage
        currency={EUR}
        onRetry={vi.fn()}
      />,
    );
    const items = within(screen.getByTestId('ivd-used-cocktails')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['Rakı sour0.3 oz · old recipe box, read only', 'Rakı sour0.3 oz · old recipe box, read only', 'Lion milk29.57 ml · old recipe box, read only']);
    expect(err.mock.calls.flat().join(' ')).not.toMatch(/same key/);
    err.mockRestore();
  });

  it('writes a recipe quantity in the house form: a lira house gets the decimal comma', () => {
    render(
      <ItemUsedIn
        dishes={NO_DISHES}
        onRetryDishes={vi.fn()}
        load={load({ inCocktails: ok([{ cocktailId: 'c2', name: 'Lion milk', quantity: 29.5735295625, unit: 'ml' }]) })}
        canManage
        currency={{ state: 'recorded', code: 'TRY' }}
        onRetry={vi.fn()}
      />,
    );
    // The old-box label is said once, in the side text here or, once #1989 moves it into the tag, beside the amount.
    expect(within(screen.getByTestId('ivd-used-cocktails')).getByRole('listitem').textContent).toMatch(/^Lion milk29,57 ml( · old recipe box, read only)?$/);
  });

  it('shows menu prices to owners and managers only', () => {
    const { unmount } = render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load()} canManage currency={EUR} onRetry={vi.fn()} />);
    expect(screen.getByTestId('ivd-used-sold').textContent).toMatch(/€/);
    unmount();
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load()} canManage={false} currency={EUR} onRetry={vi.fn()} />);
    expect(screen.getByTestId('ivd-used-sold').textContent).not.toMatch(/€/);
  });

  describe('In drink recipes', () => {
    const d = { cocktailId: 'c1', name: 'Rakı sour', label: 'Rakı', qtyEntered: 40, unitCode: 'ml' };
    const draw = (over: Partial<UsedIn>) =>
      render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load(over)} canManage currency={EUR} onRetry={vi.fn()} />);

    it('(i) draws each line as name, quantity, unit and label', () => {
      draw({ inDrinkRecipes: ok([d]) });
      const g = screen.getByTestId('ivd-used-drink-recipes');
      expect(g.textContent).toContain('In drink recipes');
      expect(within(g).getByText('Rakı sour — 40 ml (Rakı)')).toBeTruthy();
    });

    it('(ii) a group that could not be read says so and is never None', () => {
      draw({ inDrinkRecipes: { readable: false, lines: null, source: 'The drink recipes could not be read (x).' } });
      const g = screen.getByTestId('ivd-used-drink-recipes');
      expect(g.textContent).toContain(DRINK_RECIPES_UNREAD);
      expect(g.textContent).not.toContain('None');
    });

    it('(iii) a missing field from an older gateway reads as unread, never None', () => {
      draw({ inDrinkRecipes: undefined });
      const g = screen.getByTestId('ivd-used-drink-recipes');
      expect(g.textContent).toContain('could not be read here');
      expect(g.textContent).not.toContain('None');
    });
  });

  describe('the two drink groups never contradict each other (r5, R7)', () => {
    const d = (id: string, name: string) => ({ cocktailId: id, name, label: 'Rakı', qtyEntered: 40, unitCode: 'ml' });
    const c = (id: string, name: string) => ({ cocktailId: id, name, quantity: 40, unit: 'ml' });
    const draw = (over: Partial<UsedIn>) =>
      render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load(over)} canManage currency={EUR} onRetry={vi.fn()} />);

    it('says no "None." above a drink the recipes list', () => {
      draw({ inCocktails: ok([]), inDrinkRecipes: ok([d('c2', 'Lime sour')]) });
      expect(screen.queryByTestId('ivd-used-cocktails')).toBeNull();
      expect(screen.queryByText('None.', { selector: '[data-testid="ivd-used-cocktails-none"]' })).toBeNull();
      expect(within(screen.getByTestId('ivd-used-drink-recipes')).getByText(/Lime sour/)).toBeTruthy();
    });

    it('says no "None." under a drink its card lists', () => {
      draw({ inCocktails: ok([c('c1', 'Rakı sour')]), inDrinkRecipes: ok([]) });
      expect(within(screen.getByTestId('ivd-used-cocktails')).getByText('Rakı sour')).toBeTruthy();
      expect(screen.queryByTestId('ivd-used-drink-recipes')).toBeNull();
    });

    it('lists a drink once: its recipe line, not its card again', () => {
      draw({ inCocktails: oldBox([c('c1', 'Rakı sour'), c('c3', 'Old card')]), inDrinkRecipes: ok([d('c1', 'Rakı sour')]) });
      const cards = within(screen.getByTestId('ivd-used-cocktails')).getAllByRole('listitem');
      expect(cards.map((li) => li.textContent)).toEqual(['Old card40 ml · old recipe box, read only']);
      expect(within(screen.getByTestId('ivd-used-drink-recipes')).getByText(/Rakı sour/)).toBeTruthy();
    });

    it('when both are empty, says one None, under the recipes', () => {
      draw({ inCocktails: ok([]), inDrinkRecipes: ok([]) });
      expect(screen.queryByTestId('ivd-used-cocktails')).toBeNull();
      expect(screen.getByTestId('ivd-used-drink-recipes-none').textContent).toBe('None.');
    });

    it('never hides a group that could not be read', () => {
      draw({ inCocktails: { readable: false, lines: null, source: 'x' }, inDrinkRecipes: ok([d('c2', 'Lime sour')]) });
      expect(screen.getByTestId('ivd-used-cocktails').textContent).toContain('could not be read');
      expect(drinkGroups(ok([c('c1', 'A')]), { readable: false, lines: null, source: 'x' }).recipes?.readable).toBe(false);
      expect(drinkGroups(ok([c('c1', 'A')]), undefined)).toEqual({ cards: ok([c('c1', 'A')]), recipes: undefined });
    });
  });
});

const dish = (over: Partial<ItemDish> = {}): ItemDish => ({
  dishId: 'd1', name: 'Pide', section: 'Mains', price: 10, hasRecipe: true, yieldServes: 8, lineCount: 3,
  cost: { perServe: 2.5, perServeExact: 2.5, priced: 3, of: 3, complete: true, partial: 0 },
  uses: [{ label: 'Flour', qtyEntered: 250, unitCode: 'g' }],
  ...over,
});
const ready = (...dishes: ItemDish[]): DishesLoad => ({ status: 'ready', data: { dishes } });
const mount = (dishes: DishesLoad, canManage = true, onRetryDishes = vi.fn()) =>
  render(
    <MemoryRouter>
      <ItemUsedIn load={load()} dishes={dishes} canManage={canManage} currency={EUR} onRetry={vi.fn()} onRetryDishes={onRetryDishes} />
    </MemoryRouter>,
  );
const recipes = () => screen.getByTestId('ivd-used-recipes');
const t = (s: string) => screen.getByTestId(`ivd-dish-d1-${s}`).textContent ?? '';

describe('In dish recipes', () => {
  it('says it is reading', () => {
    mount({ status: 'reading' });
    expect(recipes().textContent).toContain('Reading which dishes use it');
  });

  it('a failed read says why, can be read again, and never says None', () => {
    const retry = vi.fn();
    mount({ status: 'failed', reason: 'the gateway is down' }, true, retry);
    expect(recipes().textContent).toContain('Which dishes use this good could not be read — the gateway is down.');
    expect(screen.queryByTestId('ivd-used-recipes-none')).toBeNull();
    expect(recipes().textContent).not.toContain('None');
    fireEvent.click(within(recipes()).getByRole('button', { name: 'Read again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('says None, and why, when no current recipe uses the good', () => {
    mount(ready());
    expect(screen.getByTestId('ivd-used-recipes-none').textContent).toBe('None.');
    expect(recipes().textContent).toContain("No dish's current recipe uses this good.");
  });

  it('draws a dish as a link with its cards, money for managers', () => {
    mount(ready(dish()));
    const link = within(screen.getByTestId('ivd-dish-d1')).getByRole('link', { name: 'Pide' });
    expect(link.getAttribute('href')).toBe('/dishes?open=d1');
    expect(t('per-plate')).toContain('Used per plate');
    expect(t('per-plate')).toContain('31.25 g');
    expect(t('per-plate')).toContain('in a batch of 8');
    expect(t('cost')).toContain('Cost per plate');
    expect(t('cost')).toContain('2.50');
    expect(t('price')).toContain('10');
    expect(t('food-cost')).toContain('25.0%');
    expect(t('food-cost')).toContain('Of the price as your list has it; whether that price includes tax is not recorded.');
    // Unset: the figure is in the warn tone, the sentence directly under it (r103 need 2).
    expect(screen.getByTestId('ivd-dish-d1-food-cost').querySelector('.ivd-card-v')).toHaveAttribute('data-warn', 'true');
  });

  it('an incomplete cost is Not known with how many lines are priced', () => {
    mount(ready(dish({ cost: { perServe: 1, perServeExact: 1, priced: 2, of: 3, complete: false, partial: 0 } })));
    expect(t('cost')).toContain('Not known');
    expect(t('cost')).toContain('2 of 3 lines priced');
    expect(t('food-cost')).toContain('Not known');
    expect(t('food-cost')).toContain('the cost is not complete');
  });

  it('a dish with no price says so and its food cost names the missing price', () => {
    mount(ready(dish({ price: null })));
    expect(t('price')).toContain('Not on the dish');
    expect(t('food-cost')).toContain('Not known');
    expect(t('food-cost')).toContain('your list has no price for it');
  });

  it('staff see no cost, price or food cost, only the quantity', () => {
    mount(ready(dish({ price: null, cost: null })), false);
    expect(screen.getByTestId('ivd-dish-d1-per-plate')).toBeTruthy();
    expect(screen.queryByTestId('ivd-dish-d1-cost')).toBeNull();
    expect(screen.queryByTestId('ivd-dish-d1-price')).toBeNull();
    expect(screen.queryByTestId('ivd-dish-d1-food-cost')).toBeNull();
  });

  it('an unknown yield is Not known, not a guess', () => {
    mount(ready(dish({ yieldServes: null })));
    expect(t('per-plate')).toContain('Not known');
  });
});

describe('Drawn by, through a house-made component (r110 g1)', () => {
  const syrup = dish({ dishId: 's1', name: 'Simple syrup', uses: [{ label: 'Sugar', qtyEntered: 500, unitCode: 'g' }], yieldServes: 1 });
  const owner = (kind: 'dish' | 'cocktail', id: string, name: string, q: number | null, why: 'no_yield' | 'unit_mismatch' | null = null) => ({
    kind, id, name, perServeQtyBase: q, baseUnit: q === null ? null : ('mg' as const), why,
    // A dish that is itself a component is read per batch, with what the batch makes.
    ...(kind === 'dish' ? { per: 'batch' as const, makesQtyBase: 10_000, makesBaseUnit: 'ml10' as const } : { per: 'serve' as const }),
  });
  // A plain dish that takes the good too, listed first: nothing draws it, so no line goes under it.
  const cake = dish({ dishId: 'c0', name: 'Almond cake' });
  const withThrough = (through: unknown): DishesLoad => ({ status: 'ready', data: { dishes: [cake, syrup], through: through as never } });

  it("lists every drink and dish that draws the component under its row, with the good a serve, each a link", () => {
    mount(withThrough([
      { componentId: 's1', componentName: 'Simple syrup', level: 1, owners: [owner('cocktail', 'k1', 'Daiquiri', 28_571.43), owner('cocktail', 'k2', 'Mojito', 14_285.71), owner('dish', 'b1', 'Punch batch', 142_857.14)] },
      { componentId: 'b1', componentName: 'Punch batch', level: 2, owners: [owner('cocktail', 'k3', 'Punch', 14_285.71)] },
    ]));
    const line = screen.getByTestId('ivd-drawn-s1');
    expect(line.textContent).toBe('Drawn by: Daiquiri 28.6 g a serve · Mojito 14.3 g a serve · Punch batch 142.9 g a batch (makes 1 l)');
    expect(within(line).getByRole('link', { name: 'Daiquiri' }).getAttribute('href')).toBe('/cocktails?open=k1');
    expect(within(line).getByRole('link', { name: 'Punch batch' }).getAttribute('href')).toBe('/dishes?open=b1');
    expect(screen.getByTestId('ivd-drawn-b1').textContent).toBe('Punch batch is drawn by: Punch 14.3 g a serve');
    // Under the syrup's own row, after its cards, and under no other dish's.
    expect(screen.getByTestId('ivd-dish-s1').nextElementSibling).toBe(line);
    expect(screen.getByTestId('ivd-dish-c0').nextElementSibling).toBe(screen.getByTestId('ivd-dish-s1'));
  });

  it('a missing amount says why, naming the component', () => {
    mount(withThrough([{ componentId: 's1', componentName: 'Simple syrup', level: 1, owners: [owner('cocktail', 'k1', 'Daiquiri', null, 'no_yield'), owner('cocktail', 'k4', 'Sour', null, 'unit_mismatch')] }]));
    expect(screen.getByTestId('ivd-drawn-s1').textContent).toBe(
      'Drawn by: Daiquiri how much is not known: Simple syrup has no yield set · Sour how much is not known: it is measured in another unit than Simple syrup is made in',
    );
  });

  it('a failed read says so, and never None; an older gateway says nothing', () => {
    mount(withThrough(null));
    expect(screen.getByTestId('ivd-drawn-unread').textContent).toBe('Which recipes draw this good through something the house makes could not be read.');
    expect(recipes().textContent).not.toContain('None');
    expect(screen.queryByTestId('ivd-drawn-s1')).toBeNull();
    cleanup();
    mount(ready(syrup));
    expect(screen.queryByTestId('ivd-drawn-unread')).toBeNull();
    expect(screen.queryByTestId('ivd-drawn-s1')).toBeNull();
  });

  it('staff read the same quantities, with no money', () => {
    mount(withThrough([{ componentId: 's1', componentName: 'Simple syrup', level: 1, owners: [owner('cocktail', 'k1', 'Daiquiri', 28_571.43)] }]), false);
    expect(screen.getByTestId('ivd-drawn-s1').textContent).toBe('Drawn by: Daiquiri 28.6 g a serve');
  });
});

describe('From stock (r108 g11): how many serves the stock on hand makes', () => {
  it('says how many plates, to staff as well, since a quantity is not money', () => {
    mount(ready(dish({ servesFromStock: 23, servesWhy: null })), false);
    expect(t('from-stock')).toContain('From stock');
    expect(t('from-stock')).toContain('Enough for 23 plates');
  });

  it('a drink says serves, and one is singular', () => {
    mountDrinks(drinksReady(drink({ servesFromStock: 1, servesWhy: null })));
    expect(dt('from-stock')).toContain('Enough for 1 serve');
    expect(dt('from-stock')).not.toContain('serves');
  });

  it('not known says Not known and why in words, never 0', () => {
    mount(ready(dish({ servesFromStock: null, servesWhy: 'pack_size_not_known' })));
    expect(t('from-stock')).toContain('Not known');
    expect(t('from-stock')).toContain('what one pack holds is not recorded');
    expect(t('from-stock')).not.toMatch(/\b0\b/);
  });

  it('every reason has words', () => {
    for (const why of ['size_not_known', 'pack_size_not_known', 'unit_mismatch', 'no_yield', 'stock_unread', 'never_counted'] as const) {
      expect(servesFromStockWords({ servesFromStock: null, servesWhy: why }, 'dish', null).sub).toBe(SERVES_WHY[why]);
    }
  });

  it('an empty shelf says not enough for one, and an older gateway draws no card', () => {
    expect(servesFromStockWords({ servesFromStock: 0, servesWhy: null }, 'dish', null).value).toBe('Not enough for one plate');
    mount(ready(dish()));
    expect(screen.queryByTestId('ivd-dish-d1-from-stock')).toBeNull();
  });

  it('writes the count the way the house writes its numbers', () => {
    expect(servesFromStockWords({ servesFromStock: 1250, servesWhy: null }, 'drink', 'TRY').value).toBe('Enough for 1.250 serves');
  });
});

describe('This good (r108 g17): its share of the serve cost', () => {
  const sh = (over = {}) => ({ costPerServe: 1.55, pct: 62, ofPricedPart: false, priced: 3, of: 3, unpriced: false, ...over });

  it('a manager reads the share of the cost', () => {
    mount(ready(dish({ goodShare: sh() })));
    expect(t('good-share')).toContain('This good');
    expect(t('good-share')).toContain('62%');
    expect(t('good-share')).toContain('of the cost');
  });

  it('an incomplete serve says it is a share of the priced part, with how many lines', () => {
    mount(ready(dish({ goodShare: sh({ ofPricedPart: true, priced: 2, of: 3, pct: 100 }) })));
    expect(t('good-share')).toContain('of the priced part (2 of 3 lines)');
  });

  it('an unpriced line of this good says Not priced, never 0%', () => {
    mount(ready(dish({ goodShare: sh({ unpriced: true, pct: null, costPerServe: null }) })));
    expect(t('good-share')).toContain('Not priced');
    expect(t('good-share')).not.toContain('0%');
  });

  it('staff see no share, even if one were sent', () => {
    mount(ready(dish({ price: null, cost: null, goodShare: sh() })), false);
    expect(screen.queryByTestId('ivd-dish-d1-good-share')).toBeNull();
  });

  it('a drink gets the card too, written the house way', () => {
    mountDrinks(drinksReady(drink({ goodShare: sh({ pct: 13 }) })), { code: 'TRY' });
    expect(dt('good-share')).toContain('%13');
    expect(goodShareWords(sh({ pct: null }), null).value).toBe('Not known');
  });
});

describe('the drawer share is the shared one (pourCostShare)', () => {
  const c = (over = {}) => ({ perServe: 2.5, perServeExact: 2.5, priced: 3, of: 3, complete: true, partial: 0, ...over });
  it('is the exact cost over the price, one decimal', () => {
    expect(pourCostShare(c(), 10)).toEqual({ pct: 25 });
    expect(pourCostShare(c({ perServeExact: 1 }), 3)).toEqual({ pct: 33.3 });
  });
  it('is missing when the price is 0 or null', () => {
    expect(pourCostShare(c(), 0)).toEqual({ missing: ['the price on your list is 0'] });
    expect(pourCostShare(c(), null)).toEqual({ missing: ['your list has no price for it'] });
  });
  it('is missing when the cost is incomplete, or null', () => {
    expect(pourCostShare(c({ complete: false }), 10)).toEqual({ missing: ['the cost is not complete'] });
    expect(pourCostShare(null, 10)).toEqual({ missing: ['the cost is not complete'] });
  });
  it('names both when both are missing', () => {
    expect(pourCostShare(c({ complete: false }), 0)).toEqual({ missing: ['the cost is not complete', 'the price on your list is 0'] });
  });
});

const drink = (over: Partial<ItemDrink> = {}): ItemDrink => ({
  cocktailId: 'c1', name: 'House G&T', section: 'Highballs', price: 12, hasRecipe: true, yieldServes: 1, lineCount: 2,
  cost: { perServe: 1.5, perServeExact: 1.5, priced: 1, of: 1, complete: true, partial: 0 },
  uses: [{ label: 'Gin', qtyEntered: 50, unitCode: 'ml' }],
  ...over,
});
const drinksReady = (...drinks: ItemDrink[]): DrinksLoad => ({ status: 'ready', data: { drinks } });
const textLine = { cocktailId: 'c1', name: 'House G&T', label: 'Gin', qtyEntered: 50, unitCode: 'ml' };
const mountDrinks = (drinks: DrinksLoad | undefined, opts: { canManage?: boolean; over?: Partial<UsedIn>; onRetryDrinks?: () => void; code?: string } = {}) =>
  render(
    <MemoryRouter>
      <ItemUsedIn
        load={load({ inCocktails: ok([]), inDrinkRecipes: ok([textLine]), ...opts.over })}
        dishes={NO_DISHES}
        drinks={drinks}
        canManage={opts.canManage ?? true}
        currency={opts.code ? { state: 'recorded', code: opts.code } : EUR}
        onRetry={vi.fn()}
        onRetryDishes={vi.fn()}
        onRetryDrinks={opts.onRetryDrinks}
      />
    </MemoryRouter>,
  );
const dt = (s: string, id = 'c1') => screen.getByTestId(`ivd-drink-${id}-${s}`).textContent ?? '';

describe('In drink recipes, with their cards (the same as a dish)', () => {
  it('draws a drink as a link with this good a serve, cost a serve, price and pour cost', () => {
    mountDrinks(drinksReady(drink()));
    const g = screen.getByTestId('ivd-used-drink-recipes');
    expect(g.textContent).toContain(DRINKS_DO_NOT_DRAW);
    expect(within(screen.getByTestId('ivd-drink-c1')).getByRole('link', { name: 'House G&T' }).getAttribute('href')).toBe(drinkHref('c1'));
    // r21 walk D5: "per", never "a" — the titles are drawn in capitals.
    expect(dt('per-serve')).toContain('Used per serve');
    expect(dt('per-serve')).toContain('50 ml');
    expect(dt('cost')).toContain('Cost per serve');
    expect(screen.getByTestId('ivd-drink-c1').textContent).not.toMatch(/\b(Cost|good) a serve\b/);
    expect(dt('cost')).toMatch(/1\.50/);
    expect(dt('price')).toContain('€12');
    expect(dt('pour-cost')).toContain('Pour cost');
    expect(dt('pour-cost')).toContain('12.5%');
    // The used-in line is not drawn a second time under the cards.
    expect(g.textContent).not.toContain('House G&T — 50 ml (Gin)');
  });

  it('a lira house writes the pour cost the way it writes its money: "%12,5", never "12.5%" (r23 walk)', () => {
    mountDrinks(drinksReady(drink()), { code: 'TRY' });
    expect(dt('pour-cost')).toContain('%12,5');
    expect(dt('pour-cost')).not.toContain('12.5%');
  });

  it('a pound house writes it the English way', () => {
    mountDrinks(drinksReady(drink()), { code: 'GBP' });
    expect(dt('pour-cost')).toContain('12.5%');
  });

  it('a batch drink says a serve of it and the batch', () => {
    mountDrinks(drinksReady(drink({ yieldServes: 10, uses: [{ label: 'Gin', qtyEntered: 700, unitCode: 'ml' }] })));
    expect(dt('per-serve')).toContain('70 ml');
    expect(dt('per-serve')).toContain('in a batch of 10');
  });

  it('an incomplete cost and no price name both, and never show a %', () => {
    mountDrinks(drinksReady(drink({ price: null, cost: { perServe: null, perServeExact: null, priced: 1, of: 2, complete: false, partial: 0 } })));
    expect(dt('cost')).toContain('Not known');
    expect(dt('cost')).toContain('1 of 2 lines priced');
    expect(dt('price')).toContain('Not on the drink');
    expect(dt('pour-cost')).toContain('the cost is not complete and your list has no price for it');
    expect(dt('pour-cost')).not.toMatch(/%/);
  });

  it('staff see only how much of the good a serve takes, even if money came with the read', () => {
    mountDrinks(drinksReady(drink()), { canManage: false });
    expect(dt('per-serve')).toContain('50 ml');
    expect(screen.queryByTestId('ivd-drink-c1-cost')).toBeNull();
    expect(screen.queryByTestId('ivd-drink-c1-price')).toBeNull();
    expect(screen.queryByTestId('ivd-drink-c1-pour-cost')).toBeNull();
  });

  it('while the cards are read, the drink is its used-in line', () => {
    mountDrinks({ status: 'reading' });
    expect(screen.getByTestId('ivd-used-drink-recipes').textContent).toContain('House G&T — 50 ml (Gin)');
    expect(screen.queryByTestId('ivd-drink-c1')).toBeNull();
  });

  it('a failed read keeps the used-in line, says the cards could not be read, and reads again', () => {
    const retry = vi.fn();
    mountDrinks({ status: 'failed', reason: 'the gateway is down' }, { onRetryDrinks: retry });
    const g = screen.getByTestId('ivd-used-drink-recipes');
    expect(g.textContent).toContain('House G&T — 50 ml (Gin)');
    const note = screen.getByTestId('ivd-used-drink-figures-unread');
    expect(note.textContent).toContain('could not be read — the gateway is down');
    fireEvent.click(within(note).getByRole('button', { name: 'Read again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('the figured list is the list: an empty one says one None under the recipes', () => {
    mountDrinks(drinksReady());
    expect(screen.getByTestId('ivd-used-drink-recipes-none').textContent).toBe('None.');
    expect(screen.queryByText(/House G&T/)).toBeNull();
  });

  it('a drink with cards is not listed again from its cocktail card', () => {
    mountDrinks(drinksReady(drink()), {
      over: { inCocktails: oldBox([{ cocktailId: 'c1', name: 'House G&T', quantity: 50, unit: 'ml' }, { cocktailId: 'c3', name: 'Old card', quantity: 1, unit: 'ml' }]) },
    });
    const cards = within(screen.getByTestId('ivd-used-cocktails')).getAllByRole('listitem');
    expect(cards.map((li) => li.textContent)).toEqual(['Old card1 ml · old recipe box, read only']);
    expect(screen.getByTestId('ivd-drink-c1')).toBeTruthy();
  });
});

describe('the drawer share follows the house tax basis (r103 need 2, DD-r102-32)', () => {
  const include = (ratePct: number | null): ListTax => ({ basis: 'prices_include_tax', ratePct });
  const withTax = (tax: ListTax) =>
    render(
      <MemoryRouter>
        <ItemUsedIn
          dishes={{ status: 'ready', data: { dishes: [dish()] } }}
          onRetryDishes={vi.fn()}
          load={load()}
          canManage
          currency={EUR}
          tax={tax}
          onRetry={vi.fn()}
        />
      </MemoryRouter>,
    );
  const food = () => screen.getByTestId('ivd-dish-d1-food-cost');

  it('[REVERT-FAILS] one dish card carries From stock, This good and the tax-basis share together (r110 inventory-6 merge)', () => {
    render(
      <MemoryRouter>
        <ItemUsedIn
          dishes={ready(
            dish({
              servesFromStock: 23,
              servesWhy: null,
              goodShare: { costPerServe: 1.55, pct: 62, ofPricedPart: false, priced: 3, of: 3, unpriced: false },
            }),
          )}
          onRetryDishes={vi.fn()}
          load={load()}
          canManage
          currency={EUR}
          tax={include(20)}
          onRetry={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('ivd-dish-d1-from-stock').textContent).toContain('Enough for 23 plates');
    expect(screen.getByTestId('ivd-dish-d1-good-share').textContent).toContain('62%');
    expect(food().textContent).toContain('30.0%');
    expect(food().textContent).toContain('of the price before tax');
  });

  it('a tax-inclusive house reads its food cost over the price before tax, and says so, in the plain tone', () => {
    withTax(include(20));
    // 10 on the list is 8.33 before 20 % tax: 2.5 / 8.333 = 30.0 %.
    expect(food().textContent).toContain('30.0%');
    expect(food().textContent).toContain('of the price before tax');
    expect(food().querySelector('.ivd-card-v')).not.toHaveAttribute('data-warn');
  });

  it('an unset or unread basis is in the warn tone with its sentence under it, never "before tax"', () => {
    for (const tax of [{ basis: 'unset' }, { basis: 'unread', failed: true }] as ListTax[]) {
      const { unmount } = withTax(tax);
      expect(food().querySelector('.ivd-card-v')).toHaveAttribute('data-warn', 'true');
      expect(food().textContent).not.toContain('before tax');
      expect(food().textContent).toContain('whether that price includes tax');
      unmount();
    }
  });

  it('a tax-inclusive house with no rate recorded gets no figure and says why', () => {
    withTax(include(null));
    expect(food().textContent).toContain('Not known');
    expect(food().textContent).toContain('no tax rate for them is recorded');
  });

  it('an owner or manager can replace the good in every recipe from here; staff are offered nothing (r110 g4)', () => {
    const good = { id: 'i-gin', name: 'House gin', kind: 'spirit', uom: 'bottle', bottleSizeMl: null };
    const { rerender } = render(
      <MemoryRouter>
        <ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load()} canManage currency={EUR} onRetry={vi.fn()} good={good} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('swap-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('ivd-used-replace'));
    expect(screen.getByTestId('swap-sheet')).toHaveTextContent('swapping House gin');
    fireEvent.click(screen.getByText('close swap'));
    expect(screen.queryByTestId('swap-sheet')).toBeNull();
    rerender(
      <MemoryRouter>
        <ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={load()} canManage={false} currency={EUR} onRetry={vi.fn()} good={good} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('ivd-used-replace')).toBeNull();
  });
});

describe('the Used in block while its reads are out (r108 g16)', () => {
  const mountUsed = (l: Parameters<typeof ItemUsedIn>[0]['load'], d: DishesLoad, dr?: DrinksLoad) =>
    render(
      <MemoryRouter>
        <ItemUsedIn load={l} dishes={d} drinks={dr} canManage currency={EUR} onRetry={vi.fn()} onRetryDishes={vi.fn()} />
      </MemoryRouter>,
    );
  it('opts out of scroll anchoring until the used-in, dish and drink reads have all answered', () => {
    const first = mountUsed({ status: 'reading' }, NO_DISHES, { status: 'ready', data: { drinks: [] } } as DrinksLoad);
    expect(screen.getByTestId('ivd-used').getAttribute('data-settling')).toBe('true');
    first.unmount();
    const second = mountUsed(load(), { status: 'reading' }, { status: 'ready', data: { drinks: [] } } as DrinksLoad);
    expect(screen.getByTestId('ivd-used').getAttribute('data-settling')).toBe('true');
    second.unmount();
    const third = mountUsed(load(), NO_DISHES, { status: 'reading' });
    expect(screen.getByTestId('ivd-used').getAttribute('data-settling')).toBe('true');
    third.unmount();
    mountUsed(load(), NO_DISHES, { status: 'ready', data: { drinks: [] } } as DrinksLoad);
    expect(screen.getByTestId('ivd-used').getAttribute('data-settling')).toBeNull();
  });
  it('the stylesheet sets overflow-anchor: none on the settling block, and only there', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/pages/inventory/next/item-drawer.css', 'utf8');
    expect(css).toMatch(/\.ivd-used\[data-settling='true'\] \{\s*overflow-anchor: none;/);
    expect(css.match(/overflow-anchor/g)).toHaveLength(1);
  });
});

describe('Link to this good (r109 g2)', () => {
  const linked = () =>
    load({
      item: { id: 'i1', kind: 'spirit', displayName: 'Rakı' },
      namedNotLinked: ok([{ ...line('m2', 'RAKI'), menuName: 'Bar list' }]),
    });

  it('links a named line: names the line and its menu, says what it changes, then links it', async () => {
    const onLink = vi.fn(async () => undefined);
    const { rerender } = render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={linked()} canManage currency={EUR} onRetry={vi.fn()} onLink={onLink} />);
    const named = screen.getByTestId('ivd-used-named');
    fireEvent.click(within(named).getByRole('button', { name: 'Link to this good' }));
    // Nothing is written by the first press: it asks first.
    expect(onLink).not.toHaveBeenCalled();
    const said = screen.getByTestId('ivd-link-sentence').textContent ?? '';
    expect(said).toContain('Link “RAKI” on the menu “Bar list” to Rakı?');
    expect(said).toContain('A menu made current later does not carry this link.');
    fireEvent.click(within(named).getByRole('button', { name: 'Link it' }));
    expect(onLink).toHaveBeenCalledWith('m2');
    // The groups hold their height while the link is answered.
    expect(screen.getByTestId('ivd-used-hold').style.minHeight).not.toBe('');
    // The fresh Used in lands: the line is in Sold as, and the hold is let go one frame later.
    const moved = load({ item: { id: 'i1', kind: 'spirit', displayName: 'Rakı' }, soldAs: ok([line('m1', 'Rakı, single'), line('m2', 'RAKI')]), namedNotLinked: ok([]) });
    rerender(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={moved} canManage currency={EUR} onRetry={vi.fn()} onLink={onLink} />);
    expect(screen.getByTestId('ivd-used-sold').textContent).toContain('RAKI');
    await new Promise((r) => window.requestAnimationFrame(() => r(null)));
    expect(screen.getByTestId('ivd-used-hold').style.minHeight).toBe('');
  });

  it('says a refusal under the line and links nothing; the height is let go', async () => {
    const onLink = vi.fn(async () => {
      throw new Error('"RAKI" is already linked to Raki yeni, so it was not linked again.');
    });
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={linked()} canManage currency={EUR} onRetry={vi.fn()} onLink={onLink} />);
    fireEvent.click(screen.getByRole('button', { name: 'Link to this good' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link it' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '"RAKI" is already linked to Raki yeni, so it was not linked again.');
    expect(screen.getByTestId('ivd-used-hold').style.minHeight).toBe('');
  });

  it('offers no Link to staff', () => {
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={linked()} canManage={false} currency={EUR} onRetry={vi.fn()} onLink={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Link to this good' })).toBeNull();
  });
});

describe('At the till (r109 g3)', () => {
  const till = (over: Partial<UsedIn> = {}) =>
    load({
      atTill: ok([
        { id: 'b1', source: 'square', itemName: 'Gin & Tonic', category: 'Cocktails', saleUnit: 'glass' },
        { id: 'b2', source: '*', itemName: 'Gin, bottle', category: null, saleUnit: null },
      ]),
      ...over,
    });

  it('lists each button as name · how it sells · which till, and says a recipe button is not listed', () => {
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={till()} canManage={false} currency={EUR} onRetry={vi.fn()} onMapTill={vi.fn()} />);
    const g = screen.getByTestId('ivd-used-till');
    expect(within(g).getByText('Gin & Tonic · by the glass · Square')).toBeTruthy();
    expect(within(g).getByText('Gin, bottle · every till')).toBeTruthy();
    expect(g.textContent).toContain('A button pointed at a drink recipe or a dish draws this good through that recipe and is not listed here.');
    // Staff see names only, and no way to change the mapping.
    expect(within(g).queryByRole('button', { name: 'Change on Map POS buttons' })).toBeNull();
  });

  it('says no button draws the good, and for a food that a dish sale draws it once the button names the dish (ADR 0412)', () => {
    const food = till({ item: { id: 'i1', kind: 'food', displayName: 'Lime' }, atTill: ok([]) });
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={food} canManage currency={EUR} onRetry={vi.fn()} />);
    const g = screen.getByTestId('ivd-used-till');
    expect(g.textContent).toContain('No till button draws this good, so a till sale does not move it.');
    expect(g.textContent).toContain('A dish sale draws its foods once its till button names the dish, on Map POS buttons.');
    expect(g.textContent).not.toContain('yet');
  });

  it('an unread or absent group says so, never None', () => {
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={till({ atTill: { readable: false, lines: null, source: 'x' } })} canManage currency={EUR} onRetry={vi.fn()} />);
    expect(screen.getByTestId('ivd-used-till').textContent).toContain('could not be read');
    expect(screen.queryByTestId('ivd-used-till-none')).toBeNull();
  });

  it('a manager opens Map POS buttons from it', () => {
    const onMapTill = vi.fn();
    render(<ItemUsedIn dishes={NO_DISHES} onRetryDishes={vi.fn()} load={till()} canManage currency={EUR} onRetry={vi.fn()} onMapTill={onMapTill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change on Map POS buttons' }));
    expect(onMapTill).toHaveBeenCalledTimes(1);
  });
});
