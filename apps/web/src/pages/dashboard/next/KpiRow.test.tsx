/**
 * KpiRow — the spend tiles say what they leave out (F5, ADR 0290).
 *
 * The founder's pick, verbatim: "Keep out, say so (Recommended)". A
 * part-delivered order stays out of the spend (its money columns still
 * describe the whole purchase order), the tiles are labelled "settled
 * deliveries", and the sub-line says "N part-delivered orders not counted
 * yet" instead of hiding them.
 */

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { DashboardStats } from '@/services/api/types';
import { KpiRow, partDeliveredSub } from './KpiRow';

const BASE: DashboardStats = {
  totalWines: 3,
  totalBottles: 40,
  totalVolumeMl: 30000,
  totalVolumeOz: 1014.42,
  lowStockItems: 0,
  pendingOrders: 0,
  todayProcurementSpend: 500,
  weekProcurementSpend: 900,
  monthProcurementSpend: 2400,
};

function renderRow(stats: DashboardStats) {
  return render(
    <MemoryRouter>
      <KpiRow stats={stats} pendingCount={0} lowStockCount={0} />
    </MemoryRouter>,
  );
}

describe('KpiRow — settled deliveries (F5)', () => {
  it('labels both spend tiles as settled deliveries, never plain "paid to vendors"', () => {
    renderRow(BASE);
    expect(screen.getByText('Settled deliveries · today')).toBeInTheDocument();
    expect(screen.getByText('Settled deliveries · month')).toBeInTheDocument();
    expect(screen.queryByText('Paid to vendors · today')).not.toBeInTheDocument();
    expect(screen.queryByText('Paid to vendors · month')).not.toBeInTheDocument();
  });

  it('names the part-delivered orders each tile leaves out, in its own window', () => {
    renderRow({ ...BASE, todayPartDeliveredOrders: 1, weekPartDeliveredOrders: 2, monthPartDeliveredOrders: 3 });
    const today = screen.getByText('Settled deliveries · today').parentElement!;
    const month = screen.getByText('Settled deliveries · month').parentElement!;
    expect(today).toHaveTextContent('1 part-delivered order not counted yet');
    expect(month).toHaveTextContent('3 part-delivered orders not counted yet');
  });

  it('says nothing is left out only by not saying it: zero keeps the plain sub', () => {
    renderRow({ ...BASE, todayPartDeliveredOrders: 0, monthPartDeliveredOrders: 0 });
    expect(screen.queryByText(/part-delivered/)).not.toBeInTheDocument();
    expect(screen.getByText('paid to vendors')).toBeInTheDocument();
    expect(screen.getByText('paid to vendors, not sales')).toBeInTheDocument();
  });

  it('claims no count a gateway did not send', () => {
    renderRow(BASE);
    expect(screen.queryByText(/part-delivered/)).not.toBeInTheDocument();
  });

  it('words the count in the founder\'s own shape', () => {
    expect(partDeliveredSub(2, 'x')).toBe('2 part-delivered orders not counted yet');
    expect(partDeliveredSub(1, 'x')).toBe('1 part-delivered order not counted yet');
    expect(partDeliveredSub(0, 'x')).toBe('x');
    expect(partDeliveredSub(null, 'x')).toBe('x');
  });
});
