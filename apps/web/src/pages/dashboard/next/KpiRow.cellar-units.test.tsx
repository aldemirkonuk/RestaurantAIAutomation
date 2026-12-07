/**
 * "In the cellar" adds only goods kept in bottles, and names the rest (B4
 * merge-train verify, 2026-12-05: the gateway summed 2,000 g of flour into
 * the bottle figure; it now sends `itemsInBottles` / `itemsInOtherUnits`).
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { KpiRow } from './KpiRow';
import type { DashboardStats } from '@/services/api/types';

function renderWith(stats: Partial<DashboardStats>) {
  return render(
    <MemoryRouter>
      <KpiRow stats={stats as DashboardStats} pendingCount={0} lowStockCount={0} />
    </MemoryRouter>,
  );
}

describe('In the cellar', () => {
  it('[REVERT-FAILS] names the goods kept in other units under the bottle figure, never adding them in', () => {
    renderWith({ totalWines: 3, totalBottles: 12, itemsInBottles: 1, itemsInOtherUnits: 2 });
    expect(screen.getByText('across 1 in bottles; 2 kept in other units not added in')).toBeTruthy();
  });

  it('keeps the plain line when every good is in bottles, or an older gateway does not say', () => {
    const { unmount } = renderWith({ totalWines: 4, totalBottles: 30, itemsInBottles: 4, itemsInOtherUnits: 0 });
    expect(screen.getByText('across 4 items')).toBeTruthy();
    unmount();
    renderWith({ totalWines: 1, totalBottles: 6 });
    expect(screen.getByText('across 1 item')).toBeTruthy();
  });
});
