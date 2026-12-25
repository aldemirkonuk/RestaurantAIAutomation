/**
 * r113 mail-gap g1: a person page says who they are under the h2 — the addresses they write from,
 * the house's addresses they write to (owner or manager only), and for a vendor the book contacts,
 * "Open in Vendors" and the open orders. The slot is held from the first frame; text that lands
 * late fades in (mail-fade-in), and the gateway's numbers are shown whole.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn(), put: vi.fn() }));
const role = vi.hoisted(() => ({ value: 'owner' }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: role.value, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: role.value }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import { houseDay, personCardReservePx } from './MailPersonCard';

const VENDOR = 'c0000000-0000-4000-8000-000000000001';
const SUMMARY = {
  waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: true, address: 'bodega@in.mudavym.com' },
};
const THREADS = (kind: string, key: string) => ({
  person: { key, kind, providerId: kind === 'vendor' ? VENDOR : null, name: kind === 'vendor' ? 'Anatolia Wines' : 'jane@x.example' },
  threads: [{ key: 'gm:abc', subject: 'Price list', orderNumber: null, lastAt: '2027-02-03T09:00:00Z', lastDirection: 'inbound', messageCount: 1, waiting: false }],
  next: null,
});
const CARD = {
  key: `vendor:${VENDOR}`,
  zone: 'Pacific/Auckland',
  writesFrom: [
    { address: 'sales@anatolia.example', letters: 1200, lastAt: '2027-02-03T11:30:00Z' },
    { address: 'billing@anatolia.example', letters: 3, lastAt: '2027-01-10T09:00:00Z' },
  ],
  lettersWithNoAddress: 2,
  writesTo: [{ address: 'bodega@in.mudavym.com', letters: 1203, lastAt: '2027-02-03T11:30:00Z' }],
  vendor: {
    providerId: VENDOR,
    contacts: [{ name: 'Ayşe Demir', email: 'ayse@anatolia.example', phone: '+90 555 000 0000', role: 'Sales', primary: true }],
    openOrders: 2,
  },
};

let person: () => Promise<unknown>;
function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}
function mount(at: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route path="/communications" element={<MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  role.value = 'owner';
  person = async () => CARD;
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    if (url === '/mail/summary') return { data: SUMMARY };
    if (url === '/mail/threads') return { data: THREADS(cfg?.params?.with?.split(':')[0] ?? 'vendor', cfg?.params?.with ?? '') };
    if (url === '/mail/person') return { data: await person() };
    if (url === '/communications/letters/sender') return { data: { address: 'a@b.c', words: null, conversation: { where: 'mudavym', words: 'x' }, reader: { granted: true, enabled: true, lastReadAt: null, lastError: null } } };
    return new Promise(() => {});
  });
});
afterEach(cleanup);

const vendorPage = `/communications?tab=mail&with=vendor%3A${VENDOR}`;

/** Who they are is one tap under the threads. */
const openCard = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Who they are' }));
  return screen.findByRole('region', { name: 'Who they are' });
};

describe('Who they are on a person page', () => {
  it('asks GET /mail/person for this person, with the threads', async () => {
    mount(vendorPage);
    await screen.findByRole('heading', { name: /Anatolia Wines/ });
    expect(api.get).toHaveBeenCalledWith('/mail/person', { params: { with: `vendor:${VENDOR}` } });
  });

  it('says the addresses whole, in the house zone, then the house addresses, the book and the portals', async () => {
    mount(vendorPage);
    const card = await openCard();
    const from = await within(card).findByTestId('person-writes-from');
    // 1,200 is the gateway's SQL count, shown whole (no 1000-row cap on the page).
    expect(from).toHaveTextContent('sales@anatolia.example · 1,200 letters · last 4 Feb 2027');
    expect(from).toHaveTextContent('billing@anatolia.example · 3 letters · last 10 Jan 2027');
    expect(within(card).getByTestId('person-no-address')).toHaveTextContent('and 2 letters from before addresses were kept');
    expect(within(card).getByTestId('person-writes-to')).toHaveTextContent('bodega@in.mudavym.com · 1,203 letters');
    expect(within(card).getByTestId('person-contacts')).toHaveTextContent('Ayşe Demir (Sales) · main contact · ayse@anatolia.example · +90 555 000 0000');
    expect(within(card).getByTestId('person-open-in-vendors')).toHaveAttribute('href', `/vendors?vendor=${VENDOR}`);
    expect(within(card).getByTestId('person-open-orders')).toHaveAttribute('href', '/orders');
    expect(within(card).getByTestId('person-open-orders')).toHaveTextContent('2 open orders');
  });

  it('sits after the thread list, which comes first', async () => {
    mount(vendorPage);
    const card = await openCard();
    const h2 = screen.getByRole('heading', { name: /Anatolia Wines/ });
    const list = screen.getAllByTestId('mail-thread-row')[0];
    expect(h2.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('holds its slot while the answer is pending, and fades the late text in', async () => {
    let land!: (v: unknown) => void;
    person = () => new Promise((r) => (land = r));
    mount(vendorPage);
    const card = await openCard();
    expect(card).toHaveStyle({ minHeight: `${personCardReservePx('vendor', true)}px` });
    expect(personCardReservePx('vendor', true)).toBe(92);
    expect(within(card).getByTestId('person-card-pending')).toBeInTheDocument();
    land(CARD);
    const from = await within(card).findByTestId('person-writes-from');
    expect(from.closest('.mail-fade-in')).not.toBeNull();
    expect(card).toHaveStyle({ minHeight: '92px' });
  });

  it('an answer already there when the h2 paints (asked with the threads) does not fade', async () => {
    // The card is asked for beside the threads; when it lands first, the block paints with the h2.
    let threadsLand!: (v: unknown) => void;
    api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
      if (url === '/mail/summary') return { data: SUMMARY };
      if (url === '/mail/person') return { data: CARD };
      if (url === '/mail/threads') return new Promise((r) => (threadsLand = () => r({ data: THREADS('vendor', cfg?.params?.with ?? '') })));
      return new Promise(() => {});
    });
    mount(vendorPage);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/mail/person', expect.anything()));
    await new Promise((r) => setTimeout(r, 0));
    threadsLand(undefined);
    const again = await screen.findByTestId('person-writes-from');
    expect(again.closest('.mail-fade-in')).toBeNull();
  });

  it('a staff reader sees the vendor, never the house addresses, and a smaller slot', async () => {
    role.value = 'staff';
    person = async () => ({ ...CARD, writesTo: null });
    mount(vendorPage);
    const card = await openCard();
    await within(card).findByTestId('person-writes-from');
    expect(within(card).queryByTestId('person-writes-to')).toBeNull();
    expect(card.textContent).not.toMatch(/Writes to/);
    expect(card).toHaveStyle({ minHeight: '68px' });
    expect(personCardReservePx('vendor', false)).toBe(68);
  });

  it('a guest page for an owner has no vendor block and no Vendors link', async () => {
    person = async () => ({ ...CARD, key: 'guest:jane@x.example', writesFrom: [{ address: 'jane@x.example', letters: 2, lastAt: '2027-01-06T10:00:00Z' }], lettersWithNoAddress: 0, vendor: null });
    mount('/communications?tab=mail&with=guest%3Ajane%40x.example');
    const card = await openCard();
    await within(card).findByTestId('person-writes-from');
    expect(within(card).queryByTestId('person-open-in-vendors')).toBeNull();
    expect(within(card).queryByTestId('person-no-address')).toBeNull();
    expect(card).toHaveStyle({ minHeight: '44px' });
  });

  it('a failed read says so in words with a way to read again, and the threads still show', async () => {
    person = async () => {
      throw Object.assign(new Error('503'), { response: { status: 503 } });
    };
    mount(vendorPage);
    const alert = await screen.findByTestId('person-card-unread');
    expect(alert).toHaveTextContent(/Who they are could not be read/);
    // Polite: a side block failing must not interrupt like the page's own failures (role=alert).
    expect(alert).toHaveAttribute('role', 'status');
    await openCard();
    expect(within(alert).getByRole('button', { name: 'Read again' })).toBeInTheDocument();
    expect(screen.getAllByTestId('mail-thread-row')).toHaveLength(1);
  });

  it('no open orders is said, not linked', async () => {
    person = async () => ({ ...CARD, vendor: { ...CARD.vendor, openOrders: 0, contacts: [] } });
    mount(vendorPage);
    const none = await screen.findByTestId('person-open-orders');
    expect(none.tagName).toBe('SPAN');
    expect(none).toHaveTextContent('No open orders');
    expect(screen.getByText('No contacts in the vendor book.')).toBeInTheDocument();
  });
});

describe('houseDay', () => {
  it('uses the house zone, and says when it cannot', () => {
    expect(houseDay('2027-02-03T11:30:00Z', 'Pacific/Auckland').text).toBe('4 Feb 2027');
    expect(houseDay('2027-02-03T11:30:00Z', 'America/Los_Angeles').text).toBe('3 Feb 2027');
    expect(houseDay('2027-02-03T11:30:00Z', null).title).toMatch(/device's clock/);
    expect(houseDay('2027-02-03T11:30:00Z', 'Not/AZone').title).toMatch(/device's clock/);
    expect(houseDay(null, 'UTC').text).toBe('no date');
  });
});
