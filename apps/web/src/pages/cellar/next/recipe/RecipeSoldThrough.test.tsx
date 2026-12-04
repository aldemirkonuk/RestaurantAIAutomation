/**
 * Where it is sold (r112 inventory g1). "Not on a current menu" is said only
 * when the menu was read; staff see names and sections, never a price; a
 * dish says a till button cannot sell it yet. Fixtures are synthetic.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SoldThrough } from '../../../../services/api/recipes';

const api = vi.hoisted(() => ({ sold: vi.fn() }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: 'r1' }) }));
vi.mock('../../../../services/api/recipes', async (orig) => {
  const real = await orig<Record<string, any>>();
  return { ...real, dishesApi: { ...real.dishesApi, soldThrough: api.sold } };
});

import RecipeSoldThrough, { MENU_UNREAD, NOT_ON_MENU, NO_CURRENT_MENU, TILL_UNREAD, COMPONENT_NO_BLOCK } from './RecipeSoldThrough';

const say = (n: number) => `€${n.toFixed(2)}`;
function mount(kind: 'cocktail' | 'dish' = 'cocktail') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RecipeSoldThrough kind={kind} id="c1" sayMoney={say} />
    </QueryClientProvider>,
  );
}
const answer = (over: Partial<SoldThrough> = {}): SoldThrough => ({
  kind: 'drink',
  onMenu: { readable: true, currentMenus: 1, lines: [{ menuId: 'm1', menuName: 'Dinner', section: 'Cocktails', lineName: 'Gin Sour' }] },
  atTill: { readable: true, lines: [{ id: 'b1', source: 'square', itemName: 'GIN SOUR', category: 'Bar', saleUnit: 'serve' }] },
  drawnBy: null,
  ...over,
});

afterEach(() => {
  cleanup();
  api.sold.mockReset();
});

describe('RecipeSoldThrough', () => {
  it('an unread menu never prints "Not on a current menu"', async () => {
    api.sold.mockResolvedValue(answer({ onMenu: { readable: false, reason: 'boom' } }));
    mount();
    await screen.findByText(MENU_UNREAD);
    expect(document.body.textContent).not.toContain(NOT_ON_MENU);
    expect(screen.getByText('GIN SOUR')).toBeTruthy();
  });

  it('a failed read says both groups are unread and never none', async () => {
    api.sold.mockRejectedValue(new Error('down'));
    mount();
    await screen.findByText(MENU_UNREAD);
    expect(screen.getByText(TILL_UNREAD)).toBeTruthy();
    expect(document.body.textContent).not.toContain(NOT_ON_MENU);
    expect(document.body.textContent).not.toMatch(/No till button/);
  });

  it('a read menu with no line says "Not on a current menu"; no current menu says so', async () => {
    api.sold.mockResolvedValueOnce(answer({ onMenu: { readable: true, currentMenus: 2, lines: [] } }));
    mount();
    await screen.findByText(`${NOT_ON_MENU}.`);
    cleanup();
    api.sold.mockResolvedValueOnce(answer({ onMenu: { readable: true, currentMenus: 0, lines: [] } }));
    mount();
    await screen.findByText(NO_CURRENT_MENU);
    expect(document.body.textContent).not.toContain(NOT_ON_MENU);
  });

  it('staff see the menu and section and no price; a money role sees the menu price', async () => {
    api.sold.mockResolvedValueOnce(answer());
    mount();
    await screen.findByText('Dinner');
    expect(screen.getByText(/Cocktails/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/€|asks/);
    cleanup();
    const priced = answer();
    if (priced.onMenu.readable) priced.onMenu.price = { found: 'one', prices: [9, 12], agrees: true };
    api.sold.mockResolvedValueOnce(priced);
    mount();
    expect((await screen.findByTestId('sold-menu-price')).textContent).toBe('The menu asks €9.00 or €12.00.');
  });

  it('a dish says a till button cannot sell it yet; a component without its block says so', async () => {
    api.sold.mockResolvedValue(
      answer({ kind: 'dish', atTill: { readable: true, lines: [], why: 'A till button cannot sell a dish yet' }, drawnBy: { component: true } }),
    );
    mount('dish');
    expect((await screen.findByTestId('sold-till-note')).textContent).toBe('A till button cannot sell a dish yet.');
    await waitFor(() => expect(screen.getByTestId('sold-drawn-by').textContent).toBe(COMPONENT_NO_BLOCK));
    expect(api.sold).toHaveBeenCalledWith('r1', 'dish', 'c1');
  });

  it('a component on a sheet with its Drawn by block links to it', async () => {
    api.sold.mockResolvedValue(answer({ kind: 'dish', drawnBy: { component: true } }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <section data-testid="recipe-sheet">
          <RecipeSoldThrough kind="dish" id="c1" sayMoney={say} />
          <section data-testid="drawn-by">Drawn by</section>
        </section>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Drawn by' })).toBeTruthy();
  });
  it.each([
    [true, 'instant'],
    [false, 'smooth'],
  ])('Drawn by scrolls with %s reduced motion as %s (auto would follow html scroll-smooth and glide)', async (reduce, behavior) => {
    api.sold.mockResolvedValue(answer({ kind: 'dish', drawnBy: { component: true } }));
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <section data-testid="recipe-sheet">
          <RecipeSoldThrough kind="dish" id="c1" sayMoney={say} />
          <section data-testid="drawn-by">Drawn by</section>
        </section>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Drawn by' }));
    window.matchMedia = was;
    expect(scroll).toHaveBeenCalledWith({ behavior, block: 'start' });
  });
});
