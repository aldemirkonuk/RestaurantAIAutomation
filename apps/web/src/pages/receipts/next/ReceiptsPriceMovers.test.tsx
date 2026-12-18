/**
 * Price movers on the Verified lane (r112 invoices-r112-2, DD-r111-43).
 *
 * Pinned: at most five increases and five decreases, each row the gateway's
 * exact strings (name, first -> last, signed impact with its currency); the
 * window is the last 90 days; "See all" lists every good, the totals and each
 * line not compared with its cause in words; staff make no call.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext } from 'react';
import type { PriceMover, PriceMovers } from '../../../services/api/documents';

const api = vi.hoisted(() => ({
  role: 'owner' as string | null,
  data: null as unknown,
  priceMovers: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'rest-A', activeRole: api.role, user: null, isAuthenticated: true }),
  AuthContext: createContext(null),
}));

vi.mock('../../../services/api/documents', () => ({
  documentsApi: { priceMovers: (...a: unknown[]) => api.priceMovers(...a) },
}));

import { ReceiptsPriceMovers, lastDays, signed } from './ReceiptsPriceMovers';

const mover = (name: string, first: string, last: string, impact: string): PriceMover => ({
  inventoryId: `inv-${name}`, formatMl: 750, name, currency: 'USD', taxBasis: 'exclusive', first, last, impact, lines: 2,
});
const ups = Array.from({ length: 6 }, (_, i) => mover(`Up${i + 1}`, '10.00', `1${i + 1}.00`, `${(6 - i) * 100}.00`));
const downs = Array.from({ length: 6 }, (_, i) => mover(`Down${i + 1}`, '20.00', '19.00', `-${(6 - i) * 10}.10`));
const movers = (o: Partial<PriceMovers> = {}): PriceMovers => ({
  from: '2026-09-04', to: '2026-12-03',
  increases: ups, decreases: downs, all: [...ups, ...downs],
  hiddenUnderThreshold: 3,
  totals: [{ currency: 'USD', taxBasis: 'exclusive', impact: '2034.90' }],
  notCompared: [
    { lineId: 'l1', goodName: 'Rioja', cause: 'no_tax_basis' },
    { lineId: 'l2', goodName: 'Pils', cause: 'unit_differs' },
  ],
  ...o,
});

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsPriceMovers today={new Date(2026, 11, 3)} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.role = 'owner';
  api.data = movers();
  api.priceMovers.mockReset().mockImplementation(() => Promise.resolve(api.data));
});

describe('price movers on the Verified lane', () => {
  it('the window is the last 90 days', () => {
    expect(lastDays(new Date(2026, 11, 3))).toEqual({ from: '2026-09-04', to: '2026-12-03' });
  });

  it('signs an impact by string, never by number', () => {
    expect(signed('12.40')).toBe('+12.40');
    expect(signed('-3.10')).toBe('-3.10');
    expect(signed('0.00')).toBe('0.00');
    expect(signed('90071992547409.93')).toBe('+90071992547409.93');
  });

  it('shows at most five increases and five decreases, 44 px each', async () => {
    mount();
    const upList = await screen.findByRole('list', { name: 'Biggest increases' });
    const downList = screen.getByRole('list', { name: 'Biggest decreases' });
    expect(within(upList).getAllByTestId('mover-row')).toHaveLength(5);
    expect(within(downList).getAllByTestId('mover-row')).toHaveLength(5);
    expect(screen.queryByText('Up6')).toBeNull();
    expect(screen.queryByText('Down6')).toBeNull();
    for (const r of screen.getAllByTestId('mover-row')) expect(r.style.minHeight).toBe('44px');
    expect(api.priceMovers).toHaveBeenCalledWith('2026-09-04', '2026-12-03');
  });

  it('each row prints the gateway strings exactly', async () => {
    api.data = movers({
      increases: [mover('Barolo', '41.20', '44.05', '90071992547409.93')],
      decreases: [mover('Gin', '18.00', '17.40', '-0.07')],
    });
    mount();
    const [up] = within(await screen.findByRole('list', { name: 'Biggest increases' })).getAllByTestId('mover-row');
    expect(up.textContent).toBe('Barolo41.20 → 44.05USD +90071992547409.93');
    const [down] = within(screen.getByRole('list', { name: 'Biggest decreases' })).getAllByTestId('mover-row');
    expect(down.textContent).toBe('Gin18.00 → 17.40USD -0.07');
  });

  it('See all is at least 44 wide and 44 tall, with 6 px of side padding', async () => {
    mount();
    const b = await screen.findByRole('button', { name: 'See all' });
    expect(b.style.minWidth).toBe('44px');
    expect(b.style.minHeight).toBe('44px');
    expect(b.style.padding).toBe('0px 6px');
  });

  it('See all lists every good, the totals and each line not compared in words', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'See all' }));
    const every = await screen.findByRole('list', { name: 'Every good compared' });
    expect(within(every).getAllByTestId('mover-row')).toHaveLength(12);
    expect(within(screen.getByRole('list', { name: 'Totals' })).getByText('+2034.90')).toBeTruthy();
    const nc = screen.getByRole('list', { name: 'Not compared' });
    expect(within(nc).getByText('Rioja: the paper does not say if its prices include tax')).toBeTruthy();
    expect(within(nc).getByText('Pils: the line is sold in a different unit from the good’s other lines')).toBeTruthy();
    expect(screen.queryByText(/no_tax_basis/)).toBeNull();
    expect(screen.getByText(/3 more moved by under a cent/)).toBeTruthy();
  });

  it('the sheet says how many credits in another money were not taken off these prices', async () => {
    api.data = movers({ creditsNotApplied: 2 });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'See all' }));
    expect((await screen.findByTestId('credits-not-applied')).textContent).toBe(
      '2 credits are in another money and are not taken off these prices.',
    );
  });

  it('one credit is said in the singular, and none is said nowhere', async () => {
    api.data = movers({ creditsNotApplied: 1 });
    const one = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'See all' }));
    expect((await screen.findByTestId('credits-not-applied')).textContent).toBe(
      '1 credit is in another money and is not taken off these prices.',
    );
    one.unmount();
    for (const none of [{ creditsNotApplied: 0 }, {}]) {
      api.data = movers(none);
      const r = mount();
      fireEvent.click(await screen.findByRole('button', { name: 'See all' }));
      await screen.findByRole('list', { name: 'Totals' });
      expect(screen.queryByTestId('credits-not-applied')).toBeNull();
      r.unmount();
    }
  });

  it('staff render nothing and make no call', async () => {
    api.role = 'staff';
    const { container } = mount();
    await act(async () => {});
    expect(container.textContent).toBe('');
    expect(api.priceMovers).not.toHaveBeenCalled();
  });

  it('a refusal prints the gateway sentence', async () => {
    api.priceMovers.mockRejectedValue(new Error('A window is at most 366 days; ask for a shorter one.'));
    mount();
    expect(await screen.findByText(/A window is at most 366 days; ask for a shorter one\./)).toBeTruthy();
  });
});
