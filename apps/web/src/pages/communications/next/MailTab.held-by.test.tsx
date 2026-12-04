/**
 * Who has a thread, on the Mail list (r111 mail-gap g2; web r112 mail-fix).
 * Line two of a row ends in a fixed-width slot: "Ayşe has it", "You have it",
 * or empty when nobody has one. Every role sees the name. An owner or a
 * manager can keep only their own threads with "Mine", which asks the gateway
 * (mine=1, filtered in SQL by #2865); staff never see the chip.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import { HELD_SLOT_CH } from './PersonHeldBy';

const SUMMARY = {
  waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: false, address: null },
};
const person = (n: number, extra: Record<string, unknown>) => ({
  key: `vendor:p${n}`, kind: 'vendor', providerId: `p${n}`, name: `Vendor ${n}`, lastLine: `Line ${n}`,
  lastAt: '2026-11-27T10:00:00Z', lastDirection: 'inbound', waiting: false, waitingSince: null, channels: ['email'],
  openThreads: 1, newestOpenOrderId: null, newestOpenOrderNumber: null, unsentStatus: null, ...extra,
});
const AYSE = { name: 'Ayşe', mine: false, at: '2026-12-01T09:00:00Z', by: 'u-ayse' };
const MINE = { name: 'Deniz', mine: true, at: '2026-12-01T09:00:00Z', by: 'u-me' };

let peopleCalls: Array<Record<string, string>> = [];
let reduced = false;
let mineRows: unknown[] = [];

function mount(role: string) {
  auth.current = { user: { role, restaurantId: 'r1', userId: 'u-me' }, activeRestaurantId: 'r1', activeRole: role };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/communications?tab=mail']}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  peopleCalls = [];
  reduced = false;
  mineRows = [];
  window.matchMedia = ((q: string) => ({
    matches: reduced && q.includes('reduce'), media: q, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    if (url === '/mail/people') {
      const params = cfg?.params ?? {};
      peopleCalls.push(params);
      const people =
        params.mine === '1'
          ? mineRows
          : [person(1, { heldBy: AYSE }), person(2, { heldBy: MINE }), person(3, { heldBy: null }), person(4, {})];
      return { data: { people, next: null, storedKinds: ['vendor'] } };
    }
    if (url === '/mail/summary') return { data: SUMMARY };
    if (url === '/communications/letters/sender') return { data: { address: null, words: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});

describe('who has a thread, on line two of the Mail list', () => {
  it.each(['owner', 'staff'])('%s sees the name in a fixed-width slot; nobody keeps the slot empty; unread draws none', async (role) => {
    mount(role);
    const rows = await screen.findAllByTestId('mail-person');
    const facts = rows.map((r) => within(r).getByTestId('person-facts'));
    const slot = (f: HTMLElement) => within(f).queryByTestId('person-held-slot');
    expect(facts.map((f) => slot(f)?.textContent ?? null)).toEqual(['Ayşe has it', 'You have it', '', null]);
    for (const f of facts.slice(0, 3)) expect(slot(f)!.style.width).toBe(`${HELD_SLOT_CH}ch`);
    expect(within(facts[0]).getByTestId('person-held-by')).toHaveClass('mail-fade-in');
  });

  it('under reduced motion the name has no animation class', async () => {
    reduced = true;
    mount('owner');
    const rows = await screen.findAllByTestId('mail-person');
    expect(within(rows[0]).getByTestId('person-held-by').className).toBe('');
  });

  it('"Mine" asks the gateway for my threads only, and says so plainly when there are none', async () => {
    mount('manager');
    await screen.findAllByTestId('mail-person');
    expect(peopleCalls.every((p) => !('mine' in p))).toBe(true);
    fireEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Mine' }));
    await waitFor(() => expect(peopleCalls.some((p) => p.mine === '1')).toBe(true));
    expect(await screen.findByTestId('people-empty-mine')).toHaveTextContent('You have no threads.');
    expect(screen.queryAllByTestId('mail-person')).toHaveLength(0);
  });

  it('under Mine a row counts the threads I have, not every open one', async () => {
    mineRows = [person(1, { heldBy: MINE, openThreads: 2, heldThreads: 1 }), person(2, { heldBy: MINE, openThreads: 4, heldThreads: 3 })];
    mount('manager');
    await screen.findAllByTestId('mail-person');
    fireEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Mine' }));
    await waitFor(() => expect(screen.getAllByTestId('mail-person')).toHaveLength(2));
    const rows = screen.getAllByTestId('mail-person');
    expect(within(rows[0]).queryByText(/open threads/)).toBeNull();
    expect(within(rows[0]).queryByText(/threads you have/)).toBeNull();
    expect(within(rows[1]).getByText('3 threads you have')).toBeInTheDocument();
    expect(within(rows[1]).queryByText(/open threads/)).toBeNull();
  });

  it.each(['staff', 'waiter', ''])('role %p has no Mine chip', async (role) => {
    mount(role);
    await screen.findAllByTestId('mail-person');
    expect(within(screen.getByRole('group', { name: 'Show' })).queryByRole('button', { name: 'Mine' })).toBeNull();
  });
});
