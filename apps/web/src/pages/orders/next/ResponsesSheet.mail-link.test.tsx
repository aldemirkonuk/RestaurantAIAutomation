/**
 * r111 mail-gap g6: an order's answers lead into Mail. The sheet offers "Open the thread in Mail",
 * to the vendor's page with `&order=<id>` (Mail resolves the thread that names the order; see
 * MailTab.order-param.test.tsx). A row with no vendor id has no way in, and the sheet says nothing
 * of one rather than offering a link that cannot lead anywhere.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('@/services/api/orders', () => ({ mintOrderSeal: vi.fn(), mintOrderCancelSeal: vi.fn() }));
vi.mock('@/hooks/queries/useOrderQueries', () => ({
  useApproveOrder: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useCancelOrder: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/queries/useDraftEmailQueries', () => ({
  useOrderConversations: () => ({ data: [], isLoading: false, isError: false, error: null, refetch: vi.fn() }),
  useDealProposal: () => ({ data: null, isLoading: false, isError: false }),
}));

import { ResponsesSheet } from './ResponsesSheet';
import { RECURRENCE_UNREAD } from './recurrence';
import { toRow, type OrderRowVM } from './useOrdersNextData';

const row = (over: Partial<OrderRowVM> = {}): OrderRowVM => ({
  id: 'o-1',
  orderNumber: 'ORD-1',
  wineName: 'Barolo',
  producer: null,
  providerName: 'Anadolu',
  quantity: 5,
  unitPrice: 420,
  bottlesTotal: 60,
  unitType: 'case',
  priceUnit: { read: true, stated: { priceUom: 'case', pricePackSize: 12 } },
  fees: { read: true, fees: { allowance: null, deposit: null, freight: null } },
  agreement: { ok: true, goods: 2100, total: 2100, working: '5 cases at $420.00 per case.' },
  computedTotal: 2100,
  listedTotal: 2100,
  total: 2100,
  stage: 'pending',
  status: 'pending',
  recurring: false,
  recurrence: RECURRENCE_UNREAD,
  recurrenceLabel: null,
  requestedAt: '2026-09-01T10:00:00Z',
  approvedAt: null,
  notes: null,
  deliveredAt: null,
  ...over,
});

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
function mount(over: Partial<OrderRowVM>) {
  return render(
    <MemoryRouter initialEntries={['/orders']}>
      <ResponsesSheet open onClose={() => {}} row={row(over)} />
      <Where />
    </MemoryRouter>,
  );
}

describe('Open the thread in Mail', () => {
  it('leads to the vendor in Mail with the order named', () => {
    mount({ providerId: 'p-9', id: 'o 1/2' });
    const link = screen.getByTestId('responses-open-in-mail');
    expect(link.textContent).toBe('Open the thread in Mail ›');
    expect(link.getAttribute('href')).toBe('/communications?tab=mail&with=vendor%3Ap-9&order=o%201%2F2');
  });

  it('goes there when pressed', () => {
    mount({ providerId: 'p-9' });
    fireEvent.click(screen.getByTestId('responses-open-in-mail'));
    expect(screen.getByTestId('where').textContent).toBe('/communications?tab=mail&with=vendor%3Ap-9&order=o-1');
  });

  it('is not offered for a row with no vendor id', () => {
    mount({ providerId: null });
    expect(screen.queryByTestId('responses-open-in-mail')).toBeNull();
    mount({});
    expect(screen.queryByTestId('responses-open-in-mail')).toBeNull();
  });
});

describe('the row carries the vendor\'s id from the wire', () => {
  const wire = (over: Record<string, unknown> = {}) =>
    ({
      id: 'o-1', orderNumber: 'ORD-1', restaurantId: 'r-1', inventoryId: 'inv-1', providerId: 'prov-1',
      quantity: 5, unitType: 'case', bottlesTotal: 60, finalPrice: 38.99, totalCost: 194.95, status: 'APPROVED',
      ...over,
    }) as never;
  it('keeps providerId, and null when the wire names none', () => {
    expect(toRow(wire(), new Map()).providerId).toBe('prov-1');
    expect(toRow(wire({ providerId: '' }), new Map()).providerId).toBeNull();
    expect(toRow(wire({ providerId: null }), new Map()).providerId).toBeNull();
  });
});
