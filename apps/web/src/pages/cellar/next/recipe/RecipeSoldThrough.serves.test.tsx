/**
 * r115 drinks-g1: each till button says how many serves one sale of it is,
 * to every role; an owner or a manager sets it in a box that saves on blur.
 * Fixtures are synthetic.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SoldThrough } from '../../../../services/api/recipes';

const api = vi.hoisted(() => ({ sold: vi.fn(), setServes: vi.fn(), role: { value: 'owner' as string | null } }));
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'r1', activeRole: api.role.value, user: { role: api.role.value } }),
}));
vi.mock('../../../../services/api/recipes', async (orig) => {
  const real = await orig<Record<string, any>>();
  return { ...real, dishesApi: { ...real.dishesApi, soldThrough: api.sold } };
});
vi.mock('../../../../services/api/posHub', () => ({ setServesPerSale: api.setServes }));
vi.mock('./useHouseDate', () => ({
  useHouseDate: () => (iso: string | null | undefined) => (iso ? `day(${iso.slice(0, 10)})` : null),
}));

import RecipeSoldThrough, { SERVES_REFUSED, readServes, saleSaid } from './RecipeSoldThrough';

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RecipeSoldThrough kind="cocktail" id="c1" sayMoney={(n) => `€${n}`} />
    </QueryClientProvider>,
  );
}

const answer = (lines: Array<Record<string, unknown>>): SoldThrough =>
  ({
    kind: 'drink',
    onMenu: { readable: true, currentMenus: 1, lines: [] },
    atTill: { readable: true, lines },
    drawnBy: null,
  }) as unknown as SoldThrough;

const PITCHER = {
  id: 'b-pitcher',
  source: 'square',
  itemName: 'NEGRONI PITCHER',
  category: 'Bar',
  saleUnit: null,
  servesPerSale: 4,
  servesPerSaleFrom: '2026-12-01T09:00:00Z',
};
const GLASS = { id: 'b-glass', source: 'square', itemName: 'NEGRONI', category: 'Bar', saleUnit: null, servesPerSale: null, servesPerSaleFrom: null };

afterEach(() => {
  cleanup();
  api.sold.mockReset();
  api.setServes.mockReset();
  api.role.value = 'owner';
});

describe('the words', () => {
  it('says a sale in serves, and a button with no number is 1 serve', () => {
    expect(saleSaid(4)).toBe('1 sale = 4 serves');
    expect(saleSaid(0.5)).toBe('1 sale = 0.5 serves');
    expect(saleSaid(null)).toBe('1 sale = 1 serve');
    expect(saleSaid(undefined)).toBe('1 sale = 1 serve');
  });

  it('reads the box: the band in quarters, empty is 1, anything else is refused', () => {
    expect(readServes('4')).toBe(4);
    expect(readServes(' 0,5 ')).toBe(0.5);
    expect(readServes('')).toBeNull();
    for (const bad of ['0.2', '0.3', '51', 'four', '-1']) expect(readServes(bad)).toBe('bad');
  });
});

describe('every role reads how many serves a sale is', () => {
  it('staff see "1 sale = 4 serves" and no box', async () => {
    api.role.value = 'staff';
    api.sold.mockResolvedValue(answer([PITCHER, GLASS]));
    mount();
    expect((await screen.findByTestId('till-serves-b-pitcher')).textContent).toBe('1 sale = 4 serves');
    expect(screen.getByTestId('till-serves-b-glass').textContent).toBe('1 sale = 1 serve');
    expect(screen.queryByTestId('till-serves-box-b-pitcher')).toBeNull();
  });

  it('an older gateway that sends no number reads 1 serve, never blank', async () => {
    api.role.value = 'staff';
    api.sold.mockResolvedValue(answer([{ id: 'b0', source: '*', itemName: 'SOUR', category: null, saleUnit: null }]));
    mount();
    expect((await screen.findByTestId('till-serves-b0')).textContent).toBe('1 sale = 1 serve');
  });
});

describe('an owner or a manager sets it', () => {
  it.each(['owner', 'manager'])('%s: the box saves on blur and says from which day it counts', async (role) => {
    api.role.value = role;
    api.sold.mockResolvedValue(answer([PITCHER]));
    api.setServes.mockResolvedValue({ id: 'b-pitcher', servesPerSale: 6, servesPerSaleFrom: '2026-12-12T10:00:00Z' });
    mount();
    const box = (await screen.findByTestId('till-serves-box-b-pitcher')) as HTMLInputElement;
    expect(box.value).toBe('4');
    expect(screen.getByTestId('till-serves-from-b-pitcher').textContent).toContain('Counts from day(2026-12-01)');
    expect(screen.getByTestId('till-serves-from-b-pitcher').textContent).toContain('1 serve each before any number was set');
    fireEvent.change(box, { target: { value: '6' } });
    expect(api.setServes).not.toHaveBeenCalled();
    fireEvent.blur(box);
    await waitFor(() => expect(api.setServes).toHaveBeenCalledWith('b-pitcher', 6));
  });

  it('an unchanged box saves nothing', async () => {
    api.sold.mockResolvedValue(answer([PITCHER]));
    mount();
    const box = await screen.findByTestId('till-serves-box-b-pitcher');
    fireEvent.blur(box);
    // A mutation runs a tick later: wait it out before saying nothing was sent.
    await new Promise((r) => setTimeout(r, 30));
    expect(api.setServes).not.toHaveBeenCalled();
  });

  it('a number outside the band is refused in words and never sent', async () => {
    api.sold.mockResolvedValue(answer([PITCHER]));
    mount();
    const box = await screen.findByTestId('till-serves-box-b-pitcher');
    fireEvent.change(box, { target: { value: '0.3' } });
    fireEvent.blur(box);
    expect(screen.getByTestId('till-serves-refused-b-pitcher').textContent).toContain(SERVES_REFUSED);
    await new Promise((r) => setTimeout(r, 30));
    expect(api.setServes).not.toHaveBeenCalled();
  });

  it('text the number box cannot read is refused, never saved as 1 (r115 review)', async () => {
    api.sold.mockResolvedValue(answer([PITCHER]));
    api.setServes.mockResolvedValue({ id: 'b-pitcher', servesPerSale: null, servesPerSaleFrom: null });
    mount();
    const box = await screen.findByTestId('till-serves-box-b-pitcher');
    // What Chromium gives for '4e' and '-': value '' and badInput true.
    fireEvent.change(box, { target: { value: '' } });
    Object.defineProperty(box, 'validity', { configurable: true, value: { badInput: true } });
    fireEvent.blur(box);
    expect(screen.getByTestId('till-serves-refused-b-pitcher').textContent).toContain(SERVES_REFUSED);
    await new Promise((r) => setTimeout(r, 30));
    expect(api.setServes).not.toHaveBeenCalled();
  });

  it('a button whose number was cleared says from when, and never that earlier sales were 1 (r115 review)', async () => {
    api.sold.mockResolvedValue(answer([{ ...PITCHER, servesPerSale: null }]));
    mount();
    expect((await screen.findByTestId('till-serves-from-b-pitcher')).textContent).toBe(
      'Counts 1 serve from day(2026-12-01). A sale the till sent before then kept what it counted then.',
    );
  });

  it('emptying the box sets it back to 1 (null)', async () => {
    api.sold.mockResolvedValue(answer([PITCHER]));
    api.setServes.mockResolvedValue({ id: 'b-pitcher', servesPerSale: null, servesPerSaleFrom: null });
    mount();
    const box = await screen.findByTestId('till-serves-box-b-pitcher');
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    await waitFor(() => expect(api.setServes).toHaveBeenCalledWith('b-pitcher', null));
  });

  it('a refused save says why', async () => {
    api.sold.mockResolvedValue(answer([PITCHER]));
    api.setServes.mockRejectedValue({ response: { data: { message: 'This till button is another house’s.' } } });
    mount();
    const box = await screen.findByTestId('till-serves-box-b-pitcher');
    fireEvent.change(box, { target: { value: '2' } });
    fireEvent.blur(box);
    expect((await screen.findByTestId('till-serves-refused-b-pitcher')).textContent).toContain('Not saved: This till button is another house');
  });

  it('a button with no number says each sale counts 1 serve until one is set', async () => {
    api.sold.mockResolvedValue(answer([GLASS]));
    mount();
    expect((await screen.findByTestId('till-serves-from-b-glass')).textContent).toContain('Each sale counts 1 serve until a number is set');
  });
});
