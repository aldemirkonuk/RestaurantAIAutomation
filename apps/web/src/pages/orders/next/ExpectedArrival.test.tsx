/** A confirmed order says what the gateway knows of its arrival, and never that it is moving. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/hooks/queries/useOrderQueries', () => ({
  useApproveOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMarkOrderDelivered: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { LedgerRow } from './LedgerRow';
import { toRow } from './useOrdersNextData';

const draw = (over: object) =>
  render(
    <LedgerRow
      row={toRow({ id: 'o1', orderNumber: 'SYN-1', wineName: 'Item', providerName: 'SYN', quantity: 2, unitType: 'bottle', status: 'CONFIRMED', requestedAt: '2026-12-20T10:00:00Z', ...over } as never, new Map())}
      expanded
      onToggle={() => {}}
      selected={false}
      onSelectChange={() => {}}
      bulkRunning={false}
    />,
  );

describe('expectedArrival', () => {
  it('prints the gateway sentence and the day', () => {
    const sentence = 'The vendor confirmed it and it is expected on 2026-12-29. Nobody has said it has left the vendor.';
    draw({ expectedArrival: { state: 'expected', date: '2026-12-29', sentence } });
    expect(screen.getByTestId('expected-arrival')).toHaveTextContent(sentence);
    expect(screen.getByTestId('row-click')).toHaveTextContent(/Expected 29 Dec/);
    expect(screen.queryByText('Ordered', { selector: 'small' })).toBeNull();
  });
  it('a day gone by is said to have gone by', () => {
    draw({ expectedArrival: { state: 'date_passed', date: '2026-12-22', sentence: 'It was expected on 2026-12-22 and nobody has recorded it arriving.' } });
    expect(screen.getByTestId('row-click')).toHaveTextContent(/Was expected 22 Dec/);
  });
  it('with nothing sent, nothing about arrival is claimed', () => {
    draw({ expectedArrival: null });
    expect(screen.queryByTestId('expected-arrival')).toBeNull();
    expect(screen.getByText('Ordered', { selector: 'small' })).toBeInTheDocument();
  });
});
