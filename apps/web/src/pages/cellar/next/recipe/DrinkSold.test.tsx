/**
 * r114 drinks g5: a drink no till button names says 'Not counted', never
 * '0 a day'. Ingest stamps a till line with a drink only through such a
 * button, so with none and nothing stamped in the window the till cannot say
 * how many were sold. A window that holds sales from a button removed since
 * keeps its figures and gains a note. Fixtures are synthetic.
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecipeSold } from '../../../../services/api/recipes';

const api = vi.hoisted(() => ({ sold: vi.fn() }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: 'r1' }) }));
vi.mock('../../../../services/api/recipes', async (orig) => {
  const real = await orig<Record<string, any>>();
  return { ...real, dishesApi: { ...real.dishesApi, drinkSold: api.sold } };
});

import { NO_TILL_BUTTON, NO_TILL_BUTTON_NOW, soldFace, tillCannotCount, useDrinkSold, type SoldState } from './DrinkSold';

type Read = Extract<RecipeSold, { readable: true }>;
const say = (n: number) => String(Math.round(n * 10) / 10);

function read(buttons: number, cells: Record<number, [number, number, number]> = {}): Read {
  const days = Array.from({ length: 30 }, (_, i) => {
    const [sold, given, unread] = cells[i] ?? [0, 0, 0];
    return { day: new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10), sold, given, unread };
  });
  const sum = (k: 'sold' | 'given' | 'unread') => days.reduce((a, d) => a + d[k], 0);
  return {
    readable: true,
    zone: 'Europe/Istanbul',
    from: days[0].day,
    to: days[29].day,
    days,
    totals: { sold: sum('sold'), given: sum('given'), unread: sum('unread') },
    buttons,
    source: 'Counted from the till.',
  };
}

async function stateOf(answer: RecipeSold): Promise<SoldState> {
  api.sold.mockResolvedValue(answer);
  let seen: SoldState | null = null;
  function Probe() {
    seen = useDrinkSold('cocktail', 'c1');
    return null;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Probe />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(seen?.status).not.toBe('reading'));
  return seen!;
}

afterEach(() => {
  cleanup();
  api.sold.mockReset();
});

describe('a drink no till button names (r114 drinks g5)', () => {
  it('no button and nothing sold is Not counted, with the reason, never 0 and no days', async () => {
    const s = await stateOf(read(0));
    expect(s).toEqual({ status: 'notCounted' });
    const face = soldFace(s, say);
    expect(face).toEqual({ figure: 'Not counted', said: NO_TILL_BUTTON, known: false });
    expect(face.figure).not.toMatch(/\d/);
  });

  it('a button that sold nothing is a true 0, because the till could count it', async () => {
    const s = await stateOf(read(1));
    expect(s.status).toBe('read');
    expect(soldFace(s, say).figure).toBe('0 a day');
    expect(soldFace(s, say).said).not.toContain(NO_TILL_BUTTON_NOW);
  });

  it('a button removed since keeps the window’s figures and says so', async () => {
    const s = await stateOf(read(0, { 3: [6, 0, 0] }));
    expect(s.status).toBe('read');
    const face = soldFace(s, say);
    expect(face.figure).toBe('0.2 a day');
    expect(face.said).toContain('6 in 30 days');
    expect(face.said).toContain(NO_TILL_BUTTON_NOW);
  });

  it('a gift, an unreadable line, or a sale netted by a refund on another day is something the till stamped', () => {
    expect(tillCannotCount(read(0, { 2: [0, 1, 0] }))).toBe(false);
    expect(tillCannotCount(read(0, { 2: [0, 0, 1] }))).toBe(false);
    expect(tillCannotCount(read(0, { 2: [1, 0, 0], 5: [-1, 0, 0] }))).toBe(false);
    expect(tillCannotCount(read(0))).toBe(true);
    expect(tillCannotCount(read(2))).toBe(false);
  });

  it('an answer with no button count is unread, never guessed either way', async () => {
    const real = (await vi.importActual<typeof import('../../../../services/api/recipes')>('../../../../services/api/recipes')).dishesApi;
    const { apiClient } = await import('../../../../services/api/client');
    const spy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { ...read(1), buttons: undefined } } as never);
    await expect(real.drinkSold('r1', 'c1')).rejects.toThrow(/till buttons/);
    spy.mockRestore();
  });
});
