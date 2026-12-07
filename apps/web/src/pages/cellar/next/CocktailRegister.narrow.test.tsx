/**
 * An opened drink on a phone (B2 verify, 375px, owner/manager): Amend, Copy and
 * Take it off the list took the head's whole row and squeezed the drink's name
 * to two letters, because the name's box had a zero flex basis. The head now
 * wraps, and the name keeps a 12rem reading width before the acts sit beside
 * it, so on a narrow card the acts go under the name. jsdom has no layout, so
 * this pins the two rules that make the wrap; the 375px look was checked in
 * the browser on the local stack.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const RID = '11111111-1111-4111-8111-111111111111';
const SRC = '22222222-2222-4222-8222-222222222222';
const role = vi.hoisted(() => ({ edit: true }));
const h = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));

vi.mock('../../../services/api/client', () => ({
  apiClient: { get: h.get, put: h.put, post: h.post, patch: vi.fn(), delete: vi.fn() },
  getErrorStatus: () => null,
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: RID, activeRole: 'manager', user: { role: 'manager' } }),
}));
vi.mock('./recipe/RecipeSheet', () => ({ default: () => <div data-testid="sheet" /> }));
vi.mock('./recipe/useRecipe', async (orig) => ({
  ...(await orig<typeof import('./recipe/useRecipe')>()),
  useCanEditRecipe: () => role.edit,
  useDrinkFigures: () => ({ byId: null }),
  useMenuPrices: () => ({ byId: null, currentMenus: 0 }),
}));
vi.mock('./useCellarNextData', async (orig) => ({
  ...(await orig<typeof import('./useCellarNextData')>()),
  useCocktailRegister: () => ({
    data: {
      rows: [{ id: SRC, name: 'Whiskey Sour', display_name: null, menu_section: 'Sours', method: 'Shake', glass: 'Coupe', garnish: 'Cherry', price: 14 }],
      count: 1, truncated: false, referenceRows: 0, recipesAvailable: true, scopeNote: '',
    },
    loading: false,
    error: null,
  }),
}));

import CocktailRegister from './CocktailRegister';

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/cocktails?open=' + SRC]}>
        <CocktailRegister register={null} registerLoading={false} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  role.edit = true;
  h.get.mockReset(); h.put.mockReset(); h.post.mockReset();
  h.get.mockResolvedValue({ data: null });
});

describe('an opened drink on a narrow card', () => {
  it('wraps its acts under the name instead of squeezing the name', async () => {
    mount();
    const head = await screen.findByTestId('cocktail-leaf-head');
    expect(head.style.flexWrap).toBe('wrap');
    const name = screen.getByRole('heading', { name: 'Whiskey Sour' });
    const nameBox = name.parentElement as HTMLElement;
    // A zero basis (flex: 1) never wraps: the name shrinks to nothing first.
    expect(nameBox.style.flexBasis).toBe('12rem');
    expect(nameBox.style.minWidth).toBe('0px');
    const acts = screen.getByTestId('cocktail-leaf-acts');
    expect(acts.style.flexWrap).toBe('wrap');
    expect(acts.textContent).toContain('Amend');
    expect(acts.textContent).toContain('Take it off the list');
  });
});
