/**
 * r114 drinks g1: Where the drinks money goes, the web sheet. Staff never see the button (it is money); a row opens to
 * the drinks that drew it; 'Reading…' holds three rows' height; a 'Not priced' row never says 0; refusals are sentences.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DrinkSpend } from '../../../../services/api/recipes';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn(), auth: {} as Record<string, unknown> }));
vi.mock('../../../../services/api/client', () => ({ apiClient: { get: h.get }, getErrorStatus: () => null }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => h.auth }));

import SpendByGood, { SPEND_ROW_PX, SPEND_UNREAD } from './SpendByGood';

const READ: DrinkSpend = {
  readable: true,
  zone: 'Europe/London',
  from: '2026-11-08',
  to: '2026-12-07',
  days: 30,
  source: 'From the till. Shares are rounded.',
  totalExact: 40,
  givenExact: 4,
  counted: { drinks: 2, serves: 12 },
  leftOut: { unread: { drinks: 1, serves: 5, lines: 2 }, noRecipe: { drinks: 0, serves: 0 }, untrackedLines: 0, unpriced: { lines: 1, serves: 2 } },
  rows: [
    {
      key: 'good:g1', kind: 'good', priced: true, inventoryId: 'g1', componentId: null, name: 'Plymouth gin', spendExact: 30, givenExact: 4, serves: 12, givenServes: 2,
      drinks: [
        { cocktailId: 'n', name: 'Negroni', serves: 10, given: 2, spendExact: 25 },
        { cocktailId: 'm', name: 'Martini', serves: 2, given: 0, spendExact: 5 },
      ],
    },
    { key: 'made:s', kind: 'made', priced: true, inventoryId: null, componentId: 's', name: 'Sour mix', spendExact: 10, givenExact: 0, serves: 10, givenServes: 0, drinks: [{ cocktailId: 'n', name: 'Negroni', serves: 10, given: 0, spendExact: 10 }], goods: ['Lemon', 'Sugar'] },
    { key: 'good:c1|unpriced', kind: 'good', priced: false, inventoryId: 'c1', componentId: null, name: 'Campari', spendExact: null, givenExact: null, serves: 10, givenServes: 2, drinks: [{ cocktailId: 'n', name: 'Negroni', serves: 10, given: 2, spendExact: null }] },
  ],
};

const mount = (role: string) => {
  h.auth = { activeRestaurantId: RID, activeRole: role, user: { userId: 'u', role } };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <SpendByGood />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  h.get.mockReset().mockImplementation((url: string) => (url.endsWith('/spend-by-good') ? Promise.resolve({ data: READ }) : Promise.resolve({ data: { readable: true, code: 'GBP' } })));
});

describe('Where the drinks money goes (r114 drinks g1)', () => {
  it('staff never see the button, and nothing is read for them', () => {
    mount('staff');
    expect(screen.queryByTestId('spend-open')).toBeNull();
    expect(h.get.mock.calls.some(([u]) => String(u).endsWith('/spend-by-good'))).toBe(false);
  });

  it("'Reading…' holds three rows' height under the headers from first paint", () => {
    h.get.mockImplementation((url: string) => (url.endsWith('/spend-by-good') ? new Promise(() => {}) : Promise.resolve({ data: { readable: true, code: 'GBP' } })));
    mount('owner');
    fireEvent.click(screen.getByTestId('spend-open'));
    const reading = screen.getByTestId('spend-reading');
    expect(reading.textContent).toBe('Reading…');
    expect(reading.style.height).toBe(`${3 * SPEND_ROW_PX}px`);
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Good', 'Spend', 'Share', 'of which given']);
  });

  it('ranks the goods, links a good to its inventory row, and a Not priced row carries no money', async () => {
    mount('manager');
    fireEvent.click(screen.getByTestId('spend-open'));
    const rows = await screen.findAllByTestId('spend-row');
    expect(rows.map((r) => r.getAttribute('data-key'))).toEqual(['good:g1', 'made:s', 'good:c1|unpriced']);
    expect(within(rows[0]).getByRole('link', { name: 'Plymouth gin' }).getAttribute('href')).toBe('/inventory?open=g1');
    expect(rows[0].textContent).toContain('75%');
    expect(rows[1].textContent).toContain('made');
    const unpriced = within(rows[2]).getByTestId('spend-cell').textContent;
    expect(unpriced).toBe('Not priced');
    expect(rows[2].textContent).not.toMatch(/0[.,]00|£0|0%/);
    expect(rows[2].textContent).toContain('2 serves');
    expect(screen.getByTestId('spend-total').textContent).toContain('Shares are rounded.');
    expect(screen.getByTestId('spend-left-out').textContent).toContain('lines with no readable quantity');
  });

  it('with unpriced lines the total and Share are said to be of priced lines, never of all of them (r114 drinks)', async () => {
    mount('owner');
    fireEvent.click(screen.getByTestId('spend-open'));
    await screen.findAllByTestId('spend-row');
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Good', 'Spend', 'Share of priced spend', 'of which given']);
    const total = screen.getByTestId('spend-total').textContent ?? '';
    expect(total).toContain('on priced lines across 2 drinks');
    expect(total).toContain('1 line (2 serves) have no price yet');
  });

  it('a row opens to the drinks that drew it, with serves and spend; a made row names its goods with no split', async () => {
    mount('owner');
    fireEvent.click(screen.getByTestId('spend-open'));
    const rows = await screen.findAllByTestId('spend-row');
    expect(screen.queryByTestId('spend-drawn')).toBeNull();
    fireEvent.click(within(rows[0]).getByRole('button', { name: /drinks that drew Plymouth gin/ }));
    const drawn = screen.getByTestId('spend-drawn').textContent ?? '';
    expect(drawn).toContain('Negroni · 10 serves, 2 given');
    expect(drawn).toContain('Martini · 2 serves');
    fireEvent.click(within(rows[0]).getByRole('button', { name: /Hide the drinks/ }));
    fireEvent.click(within(rows[1]).getByRole('button', { name: /drinks that drew Sour mix/ }));
    expect(screen.getByTestId('spend-drawn').textContent).toContain('Made from Lemon, Sugar. Its cost is one figure, not split by good.');
  });

  it('a refusal is its sentence and a failed read is unread: never a table of 0', async () => {
    h.get.mockImplementation((url: string) => (url.endsWith('/spend-by-good') ? Promise.resolve({ data: { readable: false, reason: 'No till button names any drink.' } }) : Promise.resolve({ data: { readable: true, code: 'GBP' } })));
    const r = mount('owner');
    fireEvent.click(screen.getByTestId('spend-open'));
    expect((await screen.findByTestId('spend-refused')).textContent).toBe('No till button names any drink.');
    expect(screen.queryByRole('table')).toBeNull();
    r.unmount();
    h.get.mockImplementation((url: string) => (url.endsWith('/spend-by-good') ? Promise.reject(new Error('503')) : Promise.resolve({ data: { readable: true, code: 'GBP' } })));
    mount('owner');
    fireEvent.click(screen.getByTestId('spend-open'));
    expect((await screen.findByTestId('spend-unread')).textContent).toBe(SPEND_UNREAD);
    expect(screen.queryByRole('table')).toBeNull();
  });
});
