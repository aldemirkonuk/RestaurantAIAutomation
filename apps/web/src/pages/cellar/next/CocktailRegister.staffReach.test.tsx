/**
 * What the floor must reach on /cocktails whatever the list does: the allergen
 * chart does its own read, so it opens while the list loads and when its read
 * failed; a drink's method is on its record for every role.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ role: 'staff', list: {} as Record<string, unknown> }));
vi.mock('../../../services/api/client', () => ({
  apiClient: { get: vi.fn(() => Promise.reject(new Error('no gateway'))), put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getErrorStatus: () => null,
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'r1', activeRole: h.role, user: { role: h.role } }),
}));
vi.mock('./recipe/RecipeSheet', () => ({ default: ({ saidMethod }: { saidMethod?: string | null }) => <div data-testid="sheet">{saidMethod}</div> }));
vi.mock('./useCellarNextData', () => {
  const m = { mutateAsync: vi.fn(), isPending: false };
  return {
    useCocktailRegister: () => h.list,
    useCocktailManages: () => h.role !== 'staff',
    useCocktailWrites: () => ({ create: m, amend: m, retire: m }),
  };
});

import CocktailRegister from './CocktailRegister';

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/cocktails']}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CocktailRegister register={null} registerLoading={false} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
const read = {
  data: {
    rows: [{ id: 'c1', name: 'Negroni', display_name: null, menu_section: null, method: 'Stir on ice, strain.', glass: null, garnish: null, price: 450 }],
    count: 1, truncated: false, referenceRows: 0, recipesAvailable: true, scopeNote: '',
  },
  loading: false,
  error: null,
};

beforeEach(() => { h.role = 'staff'; h.list = read; });

describe('the allergen chart on /cocktails', () => {
  it.each([
    ['while the list loads', { data: null, loading: true, error: null }],
    ['when the list could not be read', { data: null, loading: false, error: 'boom' }],
    ['once it is read', read],
  ])('%s, every role finds it in the head, once', (_when, list) => {
    for (const role of ['staff', 'manager']) {
      h.role = role;
      h.list = list;
      const { unmount } = mount();
      expect(screen.getAllByRole('button', { name: /Allergen chart/ })).toHaveLength(1);
      unmount();
    }
  });
});

describe('a cocktail record', () => {
  it('shows staff how the drink is made, and the sheet under it is told so', async () => {
    mount();
    fireEvent.click(screen.getByText('Negroni'));
    expect(await screen.findByTestId('cocktail-method')).toHaveTextContent('Method: Stir on ice, strain.');
    expect(await screen.findByTestId('sheet')).toHaveTextContent('Stir on ice, strain.');
  });
});
