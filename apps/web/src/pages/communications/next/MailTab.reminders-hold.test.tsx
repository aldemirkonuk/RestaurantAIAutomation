/**
 * r113 mail-gap g8: in "No answer yet" the people list used to jump down when "You asked to hear back" arrived.
 * Now the No answer chip warms the read on pointer-enter and focus, the people placeholder stays up until the
 * reminders read settles (success or error), and the block fades in only if it lands after the view was drawn.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'owner', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'owner' }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const PEOPLE = {
  people: [
    {
      key: 'vendor:p1', kind: 'vendor', providerId: 'p1', name: 'Vendor 1', lastLine: 'Line', lastAt: '2026-11-20T12:00:00Z',
      lastDirection: 'outbound', waiting: false, waitingSince: null, channels: ['email'], openThreads: 0,
      newestOpenOrderId: null, newestOpenOrderNumber: null, unsentStatus: null, awaitingSince: '2026-11-20T12:00:00Z',
    },
  ],
  next: null,
  storedKinds: ['vendor'],
};
const DUE = [
  { letterId: 'l1', with: 'vendor:p1', subject: 'Order', sentAt: '2027-03-29T06:00:00Z', dueAt: '2027-03-31T07:00:00Z', local: '2027-03-31 09:00', zone: 'Europe/Berlin', due: true },
];

let reminders: { resolve: (v: unknown) => void; reject: (e: unknown) => void } | null = null;
let reminderCalls = 0;
let reduced = false;

function mount() {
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
  reminders = null;
  reminderCalls = 0;
  reduced = false;
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
  api.get.mockReset();
  api.get.mockImplementation((url: string) => {
    if (url === '/mail/reminders') {
      reminderCalls += 1;
      return new Promise((resolve, reject) => {
        reminders = { resolve: (v) => resolve({ data: v }), reject };
      });
    }
    if (url === '/mail/people') return Promise.resolve({ data: PEOPLE });
    if (url === '/mail/summary')
      return Promise.resolve({ data: { waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null, doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } }, address: { configured: false, address: null } } });
    if (url === '/communications/letters/sender') return Promise.resolve({ data: { address: null, words: null } });
    return Promise.reject(Object.assign(new Error('Not Found'), { response: { status: 404 } }));
  });
});
afterEach(cleanup);

const chip = () => screen.getByRole('button', { name: 'No answer yet' });

describe('No answer yet holds the people list until the reminders read settles', () => {
  it('warms the reminders read on pointer-enter, and again only once while fresh', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    expect(reminderCalls).toBe(0);
    fireEvent.pointerEnter(chip());
    await waitFor(() => expect(reminderCalls).toBe(1));
    fireEvent.focus(chip());
    fireEvent.pointerEnter(chip());
    expect(reminderCalls).toBe(1);
  });

  it('warms on focus too', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.focus(chip());
    await waitFor(() => expect(reminderCalls).toBe(1));
  });

  it('keeps the placeholder up while the read is out, then paints block and list together', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.click(chip());
    await waitFor(() => expect(reminders).not.toBeNull());
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByTestId('people-placeholder')).toBeInTheDocument();
    expect(screen.queryAllByTestId('mail-person')).toHaveLength(0);
    reminders!.resolve(DUE);
    expect(await screen.findByTestId('reminders-due')).toBeInTheDocument();
    expect(screen.getAllByTestId('mail-person')).toHaveLength(1);
    expect(screen.queryByTestId('people-placeholder')).toBeNull();
  });

  it('a failed read releases the list and the error line keeps its place above it', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.click(chip());
    await waitFor(() => expect(reminders).not.toBeNull());
    reminders!.reject(new Error('boom'));
    const line = await screen.findByTestId('reminders-unread');
    expect(line.textContent).toMatch(/could not be read/);
    expect(await screen.findAllByTestId('mail-person')).toHaveLength(1);
    expect(line.compareDocumentPosition(screen.getByTestId('people-hold')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('the block fades in only when it arrives after the view was drawn', () => {
  it('a late block takes mail-fade-in', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.click(chip());
    await waitFor(() => expect(reminders).not.toBeNull());
    reminders!.resolve(DUE);
    expect(await screen.findByTestId('reminders-due')).toHaveClass('mail-fade-in');
  });

  it('a warmed block is simply there, with no fade', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.pointerEnter(chip());
    await waitFor(() => expect(reminders).not.toBeNull());
    reminders!.resolve(DUE);
    await waitFor(() => expect(api.get.mock.calls.filter((c) => c[0] === '/mail/reminders')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    fireEvent.click(chip());
    const block = await screen.findByTestId('reminders-due');
    expect(block).not.toHaveClass('mail-fade-in');
  });

  it('under reduced motion nothing animates, not even a late block', async () => {
    reduced = true;
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.click(chip());
    await waitFor(() => expect(reminders).not.toBeNull());
    reminders!.resolve(DUE);
    expect(await screen.findByTestId('reminders-due')).not.toHaveClass('mail-fade-in');
  });
});
