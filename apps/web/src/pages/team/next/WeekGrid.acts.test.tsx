/** An act belongs to the shift it was pressed on: opening another shift never shows its tick, its words or its refusal. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ callout: vi.fn(), cover: vi.fn() }));
vi.mock('../../../services/api/team', async (original) => ({
  ...(await original<typeof import('../../../services/api/team')>()),
  reportCallout: api.callout,
  offerCover: api.cover,
  getMemberPerformance: () => Promise.resolve({ hasData: false }),
}));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'r1', activeRole: 'owner', user: { id: 'u1', restaurantId: 'r1', role: 'owner' } }),
}));

import { WeekGrid } from './WeekGrid';

const person = (id: string, name: string) => ({
  id, restaurant_id: 'r1', display_name: name, role: 'staff', position: 'Server', employment_type: 'full_time',
  avatar_url: null, status: 'active', skills: [], accountLinked: true,
});
const shift = (id: string, day: string, role: string) => ({
  id, restaurant_id: 'r1', schedule_id: 'sch1', member_id: 'm1', shift_date: day, start_time: '09:00', end_time: '17:00',
  role, shift_type: 'am', state: 'scheduled', note: null, shift_breaks: [],
});

const draw = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WeekGrid
        weekStart="2026-08-31"
        shifts={[shift('one', '2026-08-31', 'Bar'), shift('two', '2026-09-01', 'Floor')] as never}
        members={[person('m1', 'Sam'), person('m2', 'Ada')] as never}
        membersFailed={false}
        certs={[]}
        coverage={[]}
        weekFailed={false}
        engineIdle
        lens="coverage"
        labourEnabled
        moneyVisible={false}
        money={null}
        scheduleId="sch1"
        onEditShift={() => {}}
        onChanged={() => {}}
      />
    </QueryClientProvider>,
  );
const open = (role: string) => fireEvent.click(screen.getAllByText(role)[0]);
const button = (name: RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  api.callout.mockReset().mockResolvedValue({});
  api.cover.mockReset().mockResolvedValue({ offered: 1, notified: 1 });
});

describe('the acts under a shift', () => {
  it.each([
    [/Report a call-out/, () => api.callout],
    [/Offer cover to/, () => api.cover],
  ])('%s ticks on its own shift only', async (name, sent) => {
    draw();
    open('Bar');
    fireEvent.click(button(name));
    await waitFor(() => expect(button(name)).toHaveAttribute('data-state', 'done'));
    open('Floor');
    expect(button(name)).toHaveAttribute('data-state', 'idle');
    expect(screen.queryByText(/Offered just now/)).toBeNull();
    expect(sent()).toHaveBeenCalledTimes(1);
  });

  it('says a refusal in its own panel, and by name once another shift is open', async () => {
    api.callout.mockRejectedValue(new Error('boom'));
    draw();
    open('Bar');
    fireEvent.click(button(/Report a call-out/));
    expect(await screen.findByText(/^The call-out was not reported/)).toBeInTheDocument();
    open('Floor');
    expect(screen.queryByText(/^The call-out was not reported/)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Sam, .*at 09:00: the call-out was not reported/);
  });

  it('does not say offered when the offer reached nobody', async () => {
    api.cover.mockResolvedValue({ offered: 1, notified: 0 });
    draw();
    open('Bar');
    fireEvent.click(button(/Offer cover to/));
    expect(await screen.findByText(/Nobody was asked/)).toBeInTheDocument();
    expect(button(/Offer cover to/)).toHaveAttribute('data-state', 'failed');
    expect(screen.queryByText(/Offered just now/)).toBeNull();
  });
});
