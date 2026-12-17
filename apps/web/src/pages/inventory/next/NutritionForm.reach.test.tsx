/**
 * Allergen reach (r111 inventory g3), web half. Pins: the card says which
 * recipes each allergen is in, with links and the component it comes
 * through; an unread reach says so and never "no recipe"; the form previews
 * a save 300 ms after an allergen changes, lists only the changed rows, sends
 * the whole set; a failed preview says so and Save still saves; an unchanged
 * form asks nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ALLERGENS, inventoryItemKeys, type ItemNutrition } from '../../../services/api/inventory';

const api = vi.hoisted(() => ({ save: vi.fn(), reach: vi.fn(), preview: vi.fn() }));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  saveItemNutrition: api.save,
  getAllergenReach: api.reach,
  previewAllergenReach: api.preview,
}));

import NutritionForm from './NutritionForm';
import { ReachLines } from './AllergenReach';

const data: ItemNutrition = {
  item: { id: 'i1', name: 'Flour', kind: 'food', uom: 'g' },
  suggestedBasis: '100g',
  figures: null,
  allergens: ALLERGENS.map((a) => ({ allergen: a, status: a === 'gluten' ? 'contains' : 'free', statedByName: 'Ayşe', statedAt: '2026-11-07T10:00:00Z' })),
};

function wrap(node: React.ReactNode, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>{node}</QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  api.save.mockReset();
  api.reach.mockReset();
  api.preview.mockReset();
});

describe('the card says which recipes an allergen is in', () => {
  it('names each recipe with a link, and the component it comes through', async () => {
    api.reach.mockResolvedValue({
      recipes: [],
      reach: [
        {
          allergen: 'gluten',
          status: 'contains',
          recipes: [
            { kind: 'dish', id: 'd1', name: 'Bread plate', through: null },
            { kind: 'cocktail', id: 'c1', name: 'Walk Sour', through: 'Thick syrup' },
          ],
        },
        { allergen: 'sesame', status: 'may_contain', recipes: [] },
      ],
    });
    wrap(<ReachLines restaurantId="r1" itemId="i1" />);
    const list = await screen.findByTestId('ivn-reach');
    expect(list.textContent).toBe('Gluten is in Bread plate and Walk Sour (through Thick syrup).Sesame may be in no current recipe.');
    expect(screen.getByRole('link', { name: 'Walk Sour' }).getAttribute('href')).toBe('/cocktails?open=c1');
    expect(screen.getByRole('link', { name: 'Bread plate' }).getAttribute('href')).toBe('/dishes?open=d1');
  });

  it('a recipe that could not be read is said beside the list, and never lets it read as in no recipe', async () => {
    api.reach.mockResolvedValue({
      recipes: [],
      reach: [
        { allergen: 'gluten', status: 'contains', unread: 3, recipes: [{ kind: 'dish', id: 'd1', name: 'Bread plate', through: null }] },
        { allergen: 'sesame', status: 'may_contain', unread: 2, recipes: [] },
        { allergen: 'milk', status: 'contains', unread: 1, recipes: [] },
      ],
    });
    wrap(<ReachLines restaurantId="r1" itemId="i1" />);
    const list = await screen.findByTestId('ivn-reach');
    expect(list.textContent).toBe(
      'Gluten is in Bread plate. 3 recipes could not be read, so where it ends up is not fully known.' +
        'Sesame: 2 recipes could not be read, so where it ends up is not fully known.' +
        'Milk: 1 recipe could not be read, so where it ends up is not fully known.',
    );
    expect(screen.queryByText(/no current recipe/)).toBeNull();
  });

  it('an unread reach says so and never reads as in no recipe', async () => {
    api.reach.mockImplementation(() => Promise.reject(Object.assign(new Error('x'), { response: { status: 503, data: {} } })));
    wrap(<ReachLines restaurantId="r1" itemId="i1" />);
    expect((await screen.findByTestId('ivn-reach-unread')).textContent).toMatch(/could not be read/);
    expect(screen.queryByText(/no current recipe/)).toBeNull();
  });
});

describe('the form previews what a save would change', () => {
  const form = () => wrap(<NutritionForm restaurantId="r1" itemId="i1" data={data} startWithLookup={false} onDone={vi.fn()} />);
  const setGluten = (v: string) => fireEvent.change(screen.getByLabelText('Gluten'), { target: { value: v } });

  it('asks 300 ms after the last change, sends the whole set and lists only the changed rows', async () => {
    api.preview.mockResolvedValue({
      recipes: 2,
      unread: 1,
      changes: [{ kind: 'dish', recipeId: 'd1', name: 'Bread plate', allergen: 'gluten', before: 'contains', after: 'may_contain' }],
    });
    form();
    setGluten('free');
    setGluten('may_contain');
    expect(api.preview).not.toHaveBeenCalled();
    const said = await screen.findByTestId('ivn-preview');
    expect(api.preview).toHaveBeenCalledTimes(1);
    const sent = api.preview.mock.calls[0][1] as Array<{ allergen: string; status: string }>;
    expect(sent).toHaveLength(14);
    expect(sent.find((s) => s.allergen === 'gluten')!.status).toBe('may_contain');
    expect(said.textContent).toBe(
      'Saving changes the allergens of 1 recipe:Bread plate: gluten, contains to may contain1 recipe could not be checked, so what changes there is not known.',
    );
  });

  it('a failed preview says so and Save still saves', async () => {
    api.preview.mockImplementation(() => Promise.reject(Object.assign(new Error('x'), { response: { status: 503, data: {} } })));
    api.save.mockResolvedValue(data);
    form();
    setGluten('free');
    expect((await screen.findByTestId('ivn-preview-unread')).textContent).toMatch(/^Which recipes change could not be checked: .*Saving still works\.$/);
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
  });

  it('a save rereads the card\'s reach', async () => {
    api.save.mockResolvedValue(data);
    const qc = new QueryClient();
    qc.setQueryData(inventoryItemKeys.allergenReach('r1', 'i1'), { recipes: [], reach: [] });
    wrap(<NutritionForm restaurantId="r1" itemId="i1" data={data} startWithLookup={false} onDone={vi.fn()} />, qc);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(qc.getQueryState(inventoryItemKeys.allergenReach('r1', 'i1'))?.isInvalidated).toBe(true));
  });

  it('the save sends the token of the preview it saw, for that very set (r112)', async () => {
    api.preview.mockResolvedValue({ recipes: 1, unread: 0, changes: [], token: 't-free' });
    api.save.mockResolvedValue(data);
    form();
    setGluten('free');
    await screen.findByTestId('ivn-preview');
    // The preview tells the form its token from an effect that runs after the commit that drew it; on a loaded runner the
    // click could land first (red on #2995's CI: reachSeen undefined). Let that effect and the render it causes finish.
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    expect(api.save.mock.calls[0][1].reachSeen).toBe('t-free');
  });

  it('a set changed after the preview was read is saved without that token', async () => {
    api.preview.mockResolvedValue({ recipes: 1, unread: 0, changes: [], token: 't-free' });
    api.save.mockResolvedValue(data);
    form();
    setGluten('free');
    await screen.findByTestId('ivn-preview');
    setGluten('may_contain');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    expect(api.save.mock.calls[0][1].reachSeen).toBeUndefined();
  });

  it('a recipe changed while editing: the 409 says so in the gateway\'s words and the preview is read again (r112)', async () => {
    const said = 'The recipes this save changes are different now: a recipe or these allergens changed while you were editing. Check the list again. Nothing was saved.';
    api.preview.mockResolvedValue({ recipes: 1, unread: 0, changes: [], token: 't-old' });
    api.save.mockRejectedValue(Object.assign(new Error('409'), { isAxiosError: true, response: { status: 409, data: { message: said } } }));
    form();
    setGluten('free');
    await screen.findByTestId('ivn-preview');
    expect(api.preview).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(said)).toBeTruthy();
    await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(2));
  });

  it('an unchanged form asks nothing', async () => {
    form();
    await new Promise((r) => setTimeout(r, 400));
    expect(api.preview).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ivn-preview')).toBeNull();
  });
});
