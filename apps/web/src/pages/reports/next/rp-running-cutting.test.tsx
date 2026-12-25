/**
 * "Running total" on the till's card (r114 reports-g3): always by day, so the
 * grain pill is hidden while it is drawn; Takings or Checks, one at a time.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

vi.mock('./rp-plot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rp-plot')>()),
  // recharts measures a box jsdom does not have; the frame says what it was handed.
  CatPlot: ({ series, kind }: { series: { unit: string; data: Array<{ value: number }> }; kind: string }) => (
    <div data-testid="chart" data-kind={kind} data-unit={series.unit} data-last={series.data[series.data.length - 1].value} />
  ),
}));

import Cutting from './Cutting';
import { till, type TillWindow } from './rp-registers-trade';

const days = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 5, 1 + i));
  return { date: d.toISOString().slice(0, 10), revenue: 100, checks: 4 };
});
const answer = till.select({
  posConnected: true,
  revenue: 3000,
  checkCount: 120,
  from: days[0].date,
  to: days[29].date,
  days: 30,
  timezone: 'America/Los_Angeles',
  zoneUnset: false,
  dailySeries: days,
}) as TillWindow;

const ctx = { days: 30, grain: 'day' } as never;
const register = { data: answer, loading: false, failure: null, refetch: () => {} } as never;
const sheet = (graph: 'running' | 'area') => (
  <MemoryRouter>
    <Cutting
      id="till"
      graph={graph}
      register={register}
      ctx={ctx}
      arranging={false}
      swapOptions={[]}
      arrange={{ picked: null } as never}
      onGraph={() => {}}
      onSwap={() => {}}
      onRemove={() => {}}
      onDays={() => {}}
      onGrain={() => {}}
    />
  </MemoryRouter>
);

describe('the till drawn as a running total (r114 g3)', () => {
  it('[REVERT-FAILS] hides the grain pill, which the area drawing keeps', async () => {
    const { unmount } = render(sheet('area'));
    await screen.findByTestId('chart');
    fireEvent.click(screen.getByRole('button', { name: 'Compare and filter' }));
    expect(screen.queryByRole('button', { name: 'Week' })).not.toBeNull();
    unmount();
    render(sheet('running'));
    await screen.findByTestId('chart');
    expect(screen.queryByRole('button', { name: 'Week' })).toBeNull();
  });

  it('[REVERT-FAILS] draws the takings summed, and Checks on a press; never an average check', async () => {
    render(sheet('running'));
    const chart = await screen.findByTestId('chart');
    expect(chart.dataset.kind).toBe('line');
    expect(chart.dataset.unit).toBe('taken so far');
    expect(chart.dataset.last).toBe('3000');
    const group = screen.getByRole('group', { name: 'What is summed' });
    expect(Array.from(group.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Takings', 'Checks']);
    fireEvent.click(screen.getByRole('button', { name: 'Checks' }));
    expect(screen.getByTestId('chart').dataset.unit).toBe('checks so far');
    expect(screen.getByTestId('chart').dataset.last).toBe('120');
  });
});
