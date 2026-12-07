/** r111 drinks-g1: a bartender puts a recipe's lines in the order they are poured. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';
import type { CocktailRecipe, RecipeLine } from '../../../../services/api/recipes';

const RID = '11111111-1111-4111-8111-111111111111';
const CID = '22222222-2222-4222-8222-222222222222';
const h = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), auth: {} as Record<string, unknown>, taste: vi.fn() }));
vi.mock('../../../../services/api/client', () => ({ apiClient: { get: h.get, put: h.put, post: h.post }, getErrorStatus: () => null }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('../../../../services/api/taste', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getTaste: h.taste, rollupTaste: vi.fn() }));

import RecipeSheet from './RecipeSheet';
import { forgetDrafts } from './drafts';

const NAMES = ['Gin', 'Campari', 'Vermouth', 'Soda'];
const line = (name: string, i: number): RecipeLine => ({
  id: `l${i}`, position: i, role: 'stocked', inventoryId: `g${i}`, label: name, itemName: name, itemKind: 'spirit',
  qtyEntered: 30, unitCode: 'ml', qtyBase: 300, baseUnit: 'ml10', status: 'linked', costPerServe: 1, costBasis: 'lot_wac',
});

function mount(kind: 'cocktail' | 'dish' = 'cocktail') {
  h.auth = { activeRestaurantId: RID, activeRole: 'manager', user: { userId: 'u', role: 'manager' } };
  const recipe: CocktailRecipe = {
    cocktail: { id: CID, name: 'Negroni', price: 12, glass: null, garnish: null, method: null, description: null },
    current: { versionId: 'v2', version: 2, yieldServes: 1, method: null, glass: null, garnish: null, createdAt: '2026-11-07T10:00:00Z', lines: NAMES.map(line) },
    cost: { perServe: 4, perServeExact: 4, priced: 4, of: 4, complete: true },
    versionCount: 2,
    legacyLines: [],
  } as CocktailRecipe;
  h.get.mockImplementation(async (url: string) => {
    if (url === '/settings/currency') return { data: { restaurantId: RID, code: 'GBP', country: null, readable: true, reason: null, statedAt: null } };
    if (url === `/recipes/${RID}/cocktails/${CID}` && kind === 'cocktail') return { data: recipe };
    if (url === `/recipes/${RID}/dishes/${CID}` && kind === 'dish') {
      const { cocktail: _c, ...rest } = recipe;
      return { data: { ...rest, dish: { id: CID, name: 'Lamb shank', section: 'Mains', price: 900, description: null } } };
    }
    if (url === `/recipes/${RID}/shelf`) return { data: [] };
    throw new Error(`unexpected GET ${url}`);
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return render(kind === 'dish' ? <RecipeSheet dishId={CID} /> : <RecipeSheet cocktailId={CID} />, { wrapper: wrap });
}

const order = () => screen.getAllByTestId('recipe-line').map((li) => within(li).getAllByRole('button', { name: /^Move .* up$/ })[0].getAttribute('aria-label')!.replace(/^Move (.*) up$/, '$1'));
const btn = (name: string, dir: 'up' | 'down') => screen.getByRole('button', { name: `Move ${name} ${dir}` });

let reduced = false;
const animate = vi.fn();
beforeEach(() => {
  h.get.mockReset();
  h.put.mockReset().mockResolvedValue({ data: { versionId: 'v3', version: 3 } });
  h.post.mockReset().mockRejectedValue(new Error('no preview in this test'));
  h.taste.mockReset().mockResolvedValue({ state: 'absent' });
  forgetDrafts();
  reduced = false;
  animate.mockReset();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (q: string) => ({ matches: q.includes('reduce') ? reduced : false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }),
  });
  // Each line is 50 px tall, drawn in DOM order, so a move is a real distance.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const i = this.matches('li[data-row]') ? Array.from(this.parentElement!.children).filter((c) => c.matches('li[data-row]')).indexOf(this) : 0;
    return { top: i * 50, bottom: i * 50 + 50, left: 0, right: 0, width: 0, height: 50, x: 0, y: i * 50, toJSON: () => ({}) } as DOMRect;
  });
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  // A browser drops focus when a focused node is moved in the DOM (the focus fixup on removal); jsdom does not, so do it here.
  const insertBefore = Node.prototype.insertBefore;
  vi.spyOn(Node.prototype, 'insertBefore').mockImplementation(function <T extends Node>(this: Node, node: T, child: Node | null): T {
    const had = node.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const out = insertBefore.call(this, node, child) as T;
    had?.blur();
    return out;
  });
});
afterEach(() => vi.restoreAllMocks());

describe('build order on the recipe sheet', () => {
  it('each editable line has Move up / Move down, the first cannot go up and the last cannot go down', async () => {
    mount();
    await screen.findAllByTestId('recipe-line');
    expect(order()).toEqual(NAMES);
    expect(btn('Gin', 'up')).toHaveAttribute('aria-disabled', 'true');
    expect(btn('Gin', 'down')).toHaveAttribute('aria-disabled', 'false');
    expect(btn('Soda', 'down')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(btn('Gin', 'up'));
    expect(order()).toEqual(NAMES);
  });

  it('Move up swaps the line with the one above, says where it is now, and keeps focus on the same control', async () => {
    mount();
    await screen.findAllByTestId('recipe-line');
    const up = btn('Campari', 'up');
    up.focus();
    fireEvent.click(up);
    expect(order()).toEqual(['Campari', 'Gin', 'Vermouth', 'Soda']);
    expect(screen.getByTestId('recipe-order-said')).toHaveTextContent('Campari is now 1 of 4');
    expect(screen.getByTestId('recipe-order-said')).toHaveAttribute('aria-live', 'polite');
    expect(document.activeElement).toBe(btn('Campari', 'up'));
    expect(btn('Campari', 'up')).toHaveAttribute('aria-disabled', 'true');
  });

  it('Alt+ArrowDown moves the line while focus is in its amount; focus stays in that box', async () => {
    mount();
    await screen.findAllByTestId('recipe-line');
    const box = within(screen.getAllByTestId('recipe-line')[1]).getByLabelText('Amount');
    box.focus();
    fireEvent.keyDown(box, { key: 'ArrowDown', altKey: true });
    expect(order()).toEqual(['Gin', 'Vermouth', 'Campari', 'Soda']);
    expect(screen.getByTestId('recipe-order-said')).toHaveTextContent('Campari is now 3 of 4');
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(order()).toEqual(['Gin', 'Vermouth', 'Campari', 'Soda']);
  });

  it('only the two lines that trade places slide, by transform, 180 ms on the house curve, each the way it moved', async () => {
    mount();
    await screen.findAllByTestId('recipe-line');
    fireEvent.click(btn('Vermouth', 'up'));
    await waitFor(() => expect(animate).toHaveBeenCalledTimes(2));
    const moved = (animate.mock.contexts as Element[]).map((el) => el.getAttribute('data-row'));
    const keyOf = (name: string) => screen.getAllByTestId('recipe-line').find((li) => within(li).queryByRole('button', { name: `Move ${name} up` }))!.getAttribute('data-row');
    expect(moved.sort()).toEqual([keyOf('Vermouth'), keyOf('Campari')].sort());
    for (const [i, el] of (animate.mock.contexts as Element[]).entries()) {
      const [frames, opts] = animate.mock.calls[i];
      expect(opts).toEqual({ duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      expect(Object.keys(frames[0])).toEqual(['transform']);
      // Vermouth went up 50 px, so it starts 50 px below; Campari went down, so it starts 50 px above.
      expect(frames[0].transform).toBe(el.getAttribute('data-row') === keyOf('Vermouth') ? 'translateY(50px)' : 'translateY(-50px)');
    }
  });

  it('under reduced motion the lines swap at once: no animation at all', async () => {
    reduced = true;
    mount();
    await screen.findAllByTestId('recipe-line');
    fireEvent.click(btn('Vermouth', 'up'));
    expect(order()).toEqual(['Gin', 'Vermouth', 'Campari', 'Soda']);
    await act(async () => {});
    expect(animate).not.toHaveBeenCalled();
  });

  it('a reorder-only save is a new version: the PUT sends the lines in the new order with expectedVersionId', async () => {
    mount();
    await screen.findAllByTestId('recipe-line');
    fireEvent.click(btn('Soda', 'up'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    await waitFor(() => expect(h.put).toHaveBeenCalledTimes(1));
    const [url, body] = h.put.mock.calls[0];
    expect(url).toBe(`/recipes/${RID}/cocktails/${CID}`);
    expect(body.expectedVersionId).toBe('v2');
    expect(body.lines.map((l: { label: string }) => l.label)).toEqual(['Gin', 'Campari', 'Soda', 'Vermouth']);
  });

  it('an unsaved draft keeps the order when the sheet is opened again', async () => {
    const view = mount();
    await screen.findAllByTestId('recipe-line');
    fireEvent.click(btn('Gin', 'down'));
    view.unmount();
    mount();
    await screen.findAllByTestId('recipe-line');
    await waitFor(() => expect(order()).toEqual(['Campari', 'Gin', 'Vermouth', 'Soda']));
  });

  it('a dish sheet (/dishes mounts the same sheet) has the same controls', async () => {
    mount('dish');
    await screen.findAllByTestId('recipe-line');
    fireEvent.click(btn('Campari', 'down'));
    expect(order()).toEqual(['Gin', 'Vermouth', 'Campari', 'Soda']);
  });

  it('the move buttons are 44 px at 719 px and below or on a coarse pointer', () => {
    const css = readFileSync(`${__dirname}/../cellar-next.css`, 'utf8').replace(/\s+/g, ' ');
    expect(css).toContain('@media (max-width: 719px), (pointer: coarse) { .cl-rcp-move { min-width: 44px; min-height: 44px; } }');
  });
});
