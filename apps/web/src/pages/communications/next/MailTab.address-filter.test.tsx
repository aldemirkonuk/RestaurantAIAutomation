/**
 * r115 mail-gap g6: the Mail list, narrowed to the people who wrote to one of the house's addresses.
 * An owner or a manager of a house whose letters came to two addresses picks one; the gateway filters
 * (address=), every page and every re-read asks for the same address, and an empty list names it.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const ORDERS = 'orders@house.example';
const BAR = 'bar@house.example';
const summaryOf = (inToday: number) => ({
  waitingPeople: 0, oldestWaitAt: null, inToday, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: false, address: null },
});
const person = (n: number) => ({
  key: `vendor:p${n}`, kind: 'vendor', providerId: `p${n}`, name: `Vendor ${n}`, lastLine: 'Line', lastAt: `2026-11-2${9 - n}T10:00:00Z`,
  lastDirection: 'inbound', waiting: false, waitingSince: null, channels: ['email'], openThreads: 1, newestOpenOrderId: null, newestOpenOrderNumber: null, unsentStatus: null,
});
type Params = Record<string, string>;
let calls: Params[];
let summary: ReturnType<typeof summaryOf>;
let addresses: () => Promise<unknown>;
let people: (p: Params) => Promise<{ people: unknown[]; next: string | null }>;
let qc: QueryClient;

const tree = () => (
  <MemoryRouter initialEntries={['/communications?tab=mail']}>
    <QueryClientProvider client={qc}>
      <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
    </QueryClientProvider>
  </MemoryRouter>
);
const as = (role: string, house = 'r1') => {
  auth.current = { user: { role, restaurantId: house, userId: 'u-me' }, activeRestaurantId: house, activeRole: role };
};
const names = () => screen.queryAllByTestId('mail-person').map((r) => /Vendor \d/.exec(r.textContent ?? '')?.[0]);
const pick = (value: string) => fireEvent.change(screen.getByTestId('address-filter'), { target: { value } });
const asked = () => api.get.mock.calls.filter((c) => c[0] === '/mail/addresses').length;

beforeEach(() => {
  window.sessionStorage.clear();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  as('manager');
  calls = [];
  summary = summaryOf(1);
  addresses = async () => ({ addresses: [{ address: ORDERS, lastAt: '2026-12-11T09:00:00Z' }, { address: BAR, lastAt: '2026-12-01T09:00:00Z' }] });
  people = async (p) => (p.address === ORDERS ? { people: p.after ? [person(4)] : [person(2)], next: p.after ? null : 'c1' } : p.address === BAR ? { people: [], next: null } : { people: [person(1), person(2), person(3)], next: null });
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Params }) => {
    if (url === '/mail/people') {
      calls.push(cfg?.params ?? {});
      return { data: { ...(await people(cfg?.params ?? {})), storedKinds: ['vendor'] } };
    }
    if (url === '/mail/addresses') return { data: await addresses() };
    if (url === '/mail/summary') return { data: summary };
    if (url === '/communications/letters/sender') return { data: { address: null, words: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});

describe('the mail of one house address', () => {
  it('lists the house’s addresses, and one picked is asked of the gateway on every page', async () => {
    render(tree());
    const filter = await screen.findByTestId('address-filter');
    expect(Array.from(filter.querySelectorAll('option')).map((o) => o.textContent)).toEqual(['To: every address', `To: ${ORDERS}`, `To: ${BAR}`]);
    expect(filter).toHaveAccessibleName('The address letters came to');
    expect(filter.className.split(/\s+/)).toContain('max-md:min-h-[44px]');
    await waitFor(() => expect(names()).toEqual(['Vendor 1', 'Vendor 2', 'Vendor 3']));
    expect(calls.every((p) => !('address' in p))).toBe(true);
    pick(ORDERS);
    await waitFor(() => expect(names()).toEqual(['Vendor 2']));
    fireEvent.click(screen.getByRole('button', { name: 'Show older people' }));
    await waitFor(() => expect(names()).toEqual(['Vendor 2', 'Vendor 4']));
    expect(calls.slice(-2)).toEqual([{ address: ORDERS }, { address: ORDERS, after: 'c1' }]);
    pick('');
    await waitFor(() => expect(names()).toEqual(['Vendor 1', 'Vendor 2', 'Vendor 3']));
  });

  it('everyone’s list never stands in for one address while it is read', async () => {
    render(tree());
    await waitFor(() => expect(names()).toHaveLength(3));
    await screen.findByTestId('address-filter');
    people = () => new Promise(() => {});
    pick(ORDERS);
    await waitFor(() => expect(calls.at(-1)).toEqual({ address: ORDERS }));
    expect(names()).toEqual([]);
  });

  it('when the summary moves, the list is read again for the same address, and no one else joins it', async () => {
    render(tree());
    await screen.findByTestId('address-filter');
    pick(ORDERS);
    await waitFor(() => expect(names()).toEqual(['Vendor 2']));
    calls = [];
    people = async (p) => (p.address === ORDERS ? { people: [person(2), person(5)], next: null } : { people: [person(1), person(2), person(3)], next: null });
    summary = summaryOf(2);
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ['mail-summary'] });
    });
    await waitFor(() => expect(names()).toEqual(['Vendor 2', 'Vendor 5']));
    expect(calls.filter((p) => p.address !== ORDERS)).toEqual([]);
  });

  it.each<[string, (() => void) | null, string]>([
    ['the address alone', null, `No one has written to ${BAR}.`],
    ['the address and who waits', () => fireEvent.click(screen.getByRole('button', { name: 'Waiting on you' })), `No one who wrote to ${BAR} is in this list.`],
    ['the address and a search', () => fireEvent.change(screen.getByTestId('mail-search'), { target: { value: 'lamb' } }), `No one who wrote to ${BAR} matches “lamb”.`],
  ])('an empty list says what narrowed it: %s', async (_, also, words) => {
    render(tree());
    await screen.findByTestId('address-filter');
    pick(BAR);
    also?.();
    await waitFor(() => expect(screen.getByTestId('people-empty-address')).toHaveTextContent(words));
  });
});

describe('when there is no address to choose', () => {
  it.each(['staff', 'waiter', ''])('role %p has no filter, and the addresses are never asked for', async (role) => {
    // An owner used this same tab before: the place kept for the filter is not staff's.
    window.sessionStorage.setItem('mail-address-filter:r1', '1');
    as(role);
    render(tree());
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(screen.queryByTestId('address-filter')).toBeNull();
    expect(screen.queryByTestId('addresses-unread')).toBeNull();
    expect(asked()).toBe(0);
  });

  it('one address is no choice', async () => {
    addresses = async () => ({ addresses: [{ address: ORDERS, lastAt: '2026-12-11T09:00:00Z' }] });
    render(tree());
    await waitFor(() => expect(names()).toHaveLength(3));
    await waitFor(() => expect(asked()).toBe(1));
    expect(screen.queryByTestId('address-filter')).toBeNull();
  });

  it('a failed read says so on one line, with no filter, and the list is still everyone', async () => {
    addresses = async () => {
      throw Object.assign(new Error('x'), { response: { status: 503 } });
    };
    render(tree());
    expect(await screen.findByTestId('addresses-unread')).toHaveTextContent("This house's addresses could not be read just now, so the list cannot be narrowed to one.");
    expect(screen.queryByTestId('address-filter')).toBeNull();
    await waitFor(() => expect(names()).toHaveLength(3));
  });

  it('its place is kept while the addresses are read again, only where it was shown before', async () => {
    const first = render(tree());
    await waitFor(() => expect(screen.getByTestId('address-filter')).toBeEnabled());
    first.unmount();
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    addresses = () => new Promise(() => {});
    const again = render(tree());
    expect(screen.getByTestId('address-filter')).toBeDisabled();
    again.unmount();
    as('manager', 'r2');
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(tree());
    expect(screen.queryByTestId('address-filter')).toBeNull();
  });

  it('an address chosen in one house never narrows another', async () => {
    const view = render(tree());
    await screen.findByTestId('address-filter');
    pick(ORDERS);
    await waitFor(() => expect(names()).toEqual(['Vendor 2']));
    calls = [];
    as('manager', 'r2');
    addresses = async () => ({ addresses: [{ address: 'a@two.example', lastAt: '2026-12-11T09:00:00Z' }, { address: 'b@two.example', lastAt: '2026-12-01T09:00:00Z' }] });
    view.rerender(tree());
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(calls.filter((p) => 'address' in p)).toEqual([]);
  });
});
