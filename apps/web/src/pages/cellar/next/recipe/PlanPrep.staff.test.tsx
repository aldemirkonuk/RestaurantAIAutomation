/**
 * r111 drinks-r111-7: Plan prep is any-role (PlanPrep.tsx:2; DD-r110-42's "owner-only" was a wrong premise, corrected).
 * Staff open it and get the same pull list as the owner, and no money: not on screen, not on paper, even when the
 * read carries money the cards endpoint promises it never sends.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DrinkCard } from '../../../../services/api/recipes';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), auth: {} as Record<string, unknown> }));
vi.mock('../../../../services/api/client', () => ({ apiClient: { get: h.get }, getErrorStatus: () => null }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => h.auth }));

import PlanPrep from './PlanPrep';

// Money a leaky read could carry; 47.25 and 13.5 appear nowhere else in the fixture.
const MONEY = { costPerServe: 47.25, price: 13.5, unitCost: 47.25, costBasis: 'lot_wac' };
const line = (label: string, name: string, inventoryId: string, qtyBase: number): DrinkCard['lines'][number] =>
  ({ label, qty: qtyBase / 10, unit: 'ml', name, role: 'stocked', inventoryId, componentId: null, qtyBase, baseUnit: 'ml10', usablePct: null, ...MONEY }) as DrinkCard['lines'][number];
const drink = (id: string, name: string, lines: DrinkCard['lines']) =>
  ({ cocktailId: id, name, section: null, glass: null, method: null, garnish: null, yieldServes: 1, version: 1, versionDate: null, lines, allergens: { readable: false }, price: 13.5, cost: { perServe: 47.25 } }) as unknown as DrinkCard;
const cards = {
  drinks: [
    drink('n', 'Negroni', [line('gin', 'Plymouth gin', 'g1', 300), line('Campari', 'Campari', 'c1', 300)]),
    drink('m', 'Martini', [line('gin', 'Plymouth gin', 'g1', 600)]),
  ],
  components: [],
};

const plan = async (role: string) => {
  h.auth = { activeRestaurantId: RID, activeRole: role, user: { userId: 'u', role } };
  const r = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><PlanPrep /></MemoryRouter></QueryClientProvider>);
  fireEvent.click(screen.getByTestId('prep-open'));
  fireEvent.change(await screen.findByLabelText('Negroni'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Martini'), { target: { value: '4' } });
  const pull = screen.getByTestId('prep-pull').textContent;
  fireEvent.click(screen.getByTestId('prep-print'));
  const paper = screen.getByTestId('prep-paper').textContent ?? '';
  const sheet = screen.getByTestId('prep-sheet').textContent ?? '';
  r.unmount();
  return { pull, paper, sheet };
};

const NO_MONEY = /47[.,]25|13[.,]5|cost|price|margin|£|\$|€|₺/i;

beforeEach(() => {
  h.get.mockReset().mockResolvedValue({ data: cards });
  window.localStorage.clear();
});

describe('Plan prep for staff (r111)', () => {
  it('staff open Plan prep and read the pull list: quantities and drinks, no money on screen or paper', async () => {
    const staff = await plan('staff');
    // 10 x 30 + 4 x 60 = 540 ml gin; 10 x 30 = 300 ml Campari.
    expect(staff.pull).toContain('540 ml Plymouth gin · Negroni, Martini');
    expect(staff.pull).toContain('300 ml Campari · Negroni');
    expect(staff.sheet).not.toMatch(NO_MONEY);
    expect(staff.paper).toContain('540 ml');
    expect(staff.paper).not.toMatch(NO_MONEY);
  });

  it('the staff pull list and paper are the owner\'s', async () => {
    const staff = await plan('staff');
    window.localStorage.clear();
    const owner = await plan('owner');
    expect(staff.pull).toBe(owner.pull);
    expect(staff.paper).toBe(owner.paper);
  });
});
