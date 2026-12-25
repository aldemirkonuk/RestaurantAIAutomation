/**
 * The page's lists: what waits for a person first, what is not here yet next.
 *
 *   1. orders land in the list their stage names, and a long list shows its
 *      first rows until asked for all of them.
 *   2. an opened order is never left behind "Show all".
 *   3. an empty book names the one next step, an unread vendor list is never
 *      called an empty one, and cancelled orders are still counted.
 *
 * What an approval's answer does to the lists: `OrdersNext.answers.test.tsx`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({
  current: null as unknown,
  vendors: { data: [] as unknown[] | undefined, isError: false, isLoading: false },
}));

vi.mock('./useOrdersNextData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useOrdersNextData')>()),
  useOrdersNextData: () => state.current,
}));
vi.mock('@/hooks/queries/useOrderQueries', () => ({
  useApproveOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMarkOrderDelivered: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/queries/useDraftEmailQueries', () => ({
  useActiveConversations: () => ({ data: [], isError: false }),
}));
vi.mock('@/hooks/queries/useProviderQueries', () => ({ useProviders: () => state.vendors }));
vi.mock('@/lib/mudavym/motion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mudavym/motion')>()),
  useReducedMotion: () => true,
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'rest-A', user: { userId: 'u1', restaurantId: 'rest-A', role: 'owner' } }),
}));

import OrdersNext from './OrdersNext';
import { toRow, type OrderRowVM, type OrdersNextData } from './useOrdersNextData';

const wire = (id: string, status: string) =>
  toRow({
    id, orderNumber: id, wineName: `Item ${id}`, providerName: 'Urla', quantity: 2, unitType: 'bottle', bottlesTotal: 2,
    finalPrice: 100, totalCost: 200, currency: 'TRY', priceUom: 'bottle', pricePackSize: 1, status, requestedAt: '2026-12-20T10:00:00Z',
  } as never, new Map());

function book(rows: OrderRowVM[]): OrdersNextData {
  return {
    rows, counts: { pending: 0, approved: 0, ordered: 0, delivered: 0 }, recurringCount: 0, recurrenceReadCount: 0, cancelledCount: 0,
    month: { thisMonth: 0, lastMonth: null, unpricedThisMonth: 0 }, hasData: true, isLoading: false, isError: false, errorMessage: null,
    refetch: vi.fn(), approvalByOrder: new Map(), approvalGateError: null, approvalPolicyNote: null, dataUpdatedAt: null,
  };
}
const open = (path = '/orders') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <OrdersNext />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const list = (name: string) => within(screen.getByRole('region', { name }));

beforeEach(() => {
  state.vendors = { data: [{ id: 'p1', name: 'Urla' }], isError: false, isLoading: false };
});
afterEach(() => vi.clearAllMocks());

describe('the lists', () => {
  it('puts each order under what it waits for, and shows the first few', () => {
    const pending = Array.from({ length: 7 }, (_, i) => wire(`p${i}`, 'PENDING'));
    state.current = book([...pending, wire('a1', 'APPROVED'), wire('s1', 'ORDERED'), wire('d1', 'DELIVERED')]);
    open();
    expect(list('To approve').getAllByTestId(/^order-row-p/)).toHaveLength(5);
    fireEvent.click(list('To approve').getByRole('button', { name: 'Show all 7' }));
    expect(list('To approve').getAllByTestId(/^order-row-p/)).toHaveLength(7);
    expect(list('Not here yet').getAllByTestId(/^order-row-/)).toHaveLength(2);
    expect(list('Delivered').getAllByTestId(/^order-row-/)).toHaveLength(1);
    expect(screen.getByText('7 to approve · 2 not here yet')).toBeInTheDocument();
  });

  it('shows an opened order even when it stands past the first few', () => {
    state.current = book(Array.from({ length: 9 }, (_, i) => wire(`p${i}`, 'PENDING')));
    open('/orders?order=p8');
    expect(screen.getByTestId('order-row-p8')).toBeInTheDocument();
  });

  it('prints the money the order states', () => {
    state.current = book([wire('p1', 'PENDING')]);
    open();
    expect(within(screen.getByTestId('row-click')).getByText('₺200')).toBeInTheDocument();
  });
});

describe('an empty book', () => {
  it('asks for a vendor first when there is none', () => {
    state.vendors = { data: [], isError: false, isLoading: false };
    state.current = book([]);
    open();
    expect(screen.getByText(/no active orders/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a vendor' })).toBeInTheDocument();
  });

  it('does not call an unread vendor list an empty one', () => {
    state.vendors = { data: undefined, isError: true, isLoading: false };
    state.current = book([]);
    open();
    expect(screen.queryByRole('button', { name: 'Add a vendor' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Write your first order' })).toBeInTheDocument();
  });

  it('still counts the cancelled orders a link may point at', () => {
    state.current = { ...book([wire('x1', 'CANCELLED')]), cancelledCount: 1 };
    open('/orders?order=x1');
    expect(screen.getByTestId('target-order-cancelled')).toHaveTextContent('cancelled count below');
    expect(list('This month').getByText('Cancelled, not counted')).toBeInTheDocument();
    expect(list('This month').queryByText(/so far/)).toBeNull();
  });
});
