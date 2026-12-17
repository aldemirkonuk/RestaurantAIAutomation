/**
 * r112 mail-fix: a reply from the mailbox their letter came to, together
 * with r110's Send at… and signature (the union of #2798/#2799 with send-at,
 * newer-in-thread and the signature block).
 *
 * - Send at and the reply-from switch chosen together: the queue gets the
 *   letter it answers, fromHouseChoice and the choice key; the seal gets
 *   fromHouseChoice and never the time.
 * - The signature is the one of the address the letter leaves from: the
 *   mailbox their letter came to signs as itself, the house's choice signs
 *   as the house, and a mailbox with no recorded address (same_person) signs
 *   with nothing rather than with the house's block.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockReply = vi.hoisted(() => ({ current: null as null | ((h: boolean) => Record<string, unknown>) }));
const mockPost = vi.hoisted(() => vi.fn());
const mockGet = vi.hoisted(() => vi.fn());
const real = vi.hoisted(() => ({ hook: null as null | ((...a: unknown[]) => unknown) }));

vi.mock('./useComposeData', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useComposeData')>();
  real.hook = mod.useComposeData as (...a: unknown[]) => unknown;
  return {
    ...mod,
    useComposeData: (_open: boolean, reply?: { answers?: string; fromHouseChoice: boolean }) => ({
      ...mockData.current,
      reply: reply?.answers && mockReply.current ? mockReply.current(reply.fromHouseChoice) : null,
    }),
    useLetterSenderStanding: () => ({
      restaurantId: 'r1', canRelease: true, noMailbox: false, basis: 'owner', checking: false, checkedAt: 0, recheck: () => {},
    }),
  };
});
vi.mock('../../../../services/api/client', () => ({ apiClient: { post: mockPost, get: mockGet } }));
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'owner', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'owner' }),
}));

import { ComposeSheet } from './ComposeSheet';

const MAY_SEND = { readable: true, maySend: true, mode: 'send' as const, basis: 'owner' as const, grant: null, sentence: null };
const MAILBOX = (address: string | null, extra: Record<string, unknown> = {}) => ({
  kind: 'house_mailbox' as const,
  address,
  sendable: true,
  ceremony: 'undo' as const,
  undoMs: 120000,
  words: `Sends from ${address ?? 'a connected mailbox'}.`,
  missing: [],
  deployment: { address: 'notifications@mudavym.com', refusedBecause: 'not the house' },
  subdomain: { provisioned: false, tier: 'paid' as const, words: 'paid' },
  categories: [],
  dispatcher: null,
  sendOrAsk: MAY_SEND,
  ...extra,
});
const HOUSE = MAILBOX('mehmet@lokanta.test');
const THEIRS = MAILBOX('orders@lokanta.test', {
  replyFrom: { reason: 'their_letter', address: 'orders@lokanta.test', cameTo: 'orders@lokanta.test' },
});
const ASKED = MAILBOX('mehmet@lokanta.test', {
  replyFrom: { reason: 'asked', address: 'mehmet@lokanta.test', cameTo: 'orders@lokanta.test' },
});
const SAME_PERSON = MAILBOX(null, {
  replyFrom: { reason: 'same_person', address: null, cameTo: 'orders@lokanta.test' },
});
const sig = (address: string, body: string | null) => ({ address, body, updatedAt: null });
const HOUSE_SIG = sig('mehmet@lokanta.test', 'Mehmet\nLokanta');
const ORDERS_SIG = sig('orders@lokanta.test', 'Orders desk\nLokanta');
const NONE = sig('', null);

const BOOK = [{ providerId: 'p1', providerName: 'Fikri', contactName: 'Fikri', email: 'fikri@fikritarim.com', source: 'provider' as const }];
const base = {
  restaurantId: 'r1',
  sender: HOUSE,
  senderFailed: false,
  senderError: null,
  signature: HOUSE_SIG,
  book: BOOK,
  bookFailed: false,
  bookError: null,
  byProvider: new Map(),
  templates: [],
  templatesFailed: false,
  templatesError: null,
  insights: [],
  insightsFailed: false,
  insightsError: null,
  queued: [],
  queuedFailed: false,
  refetchQueued: vi.fn(),
  refetchRequests: vi.fn(),
};
// No body in the prefill, so the sheet owns a signature block (r110 g3).
const REPLY = { providerId: 'p1', subject: 'Re: Order PO-12', answers: 'm6' };
const replyOf = (sender: unknown, signature: unknown) => ({ sender, failed: false, error: null, fetching: false, signature });
const bodyBox = () => screen.getByLabelText('The letter') as HTMLTextAreaElement;

function open() {
  return render(
    <MemoryRouter initialEntries={['/communications']}>
      <ComposeSheet open onClose={() => {}} prefill={REPLY} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockData.current = { ...base };
  mockReply.current = (houseChoice) => (houseChoice ? replyOf(ASKED, HOUSE_SIG) : replyOf(THEIRS, ORDERS_SIG));
  mockPost.mockReset();
  mockGet.mockReset();
  mockPost.mockImplementation(async (url: string) =>
    String(url).endsWith('seal-challenge')
      ? { data: { challenge: 'c-1' } }
      : {
          data: {
            id: 'l-1', dispatchAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), says: 'Queued.', undoMs: 120000,
            notices: [], insightsRecorded: 0, sendAtChosen: { choice: 'monday_0800', local: '2027-03-29 08:00', zone: 'Europe/Istanbul' },
          },
        },
  );
});

describe('a reply from where their letter came, with Send at (r112 mail-fix)', () => {
  it('the switch and Send at go out together: the queue has both, the seal has the switch and no time', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: "Send from the house's address instead" }));
    fireEvent.change(bodyBox(), { target: { value: 'Thursday is fine.' + bodyBox().value } });
    fireEvent.click(screen.getByTestId('letter-send-at'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Monday, 08:00 house time' }));
    await waitFor(() => expect(mockPost.mock.calls.some(([u]) => u === '/communications/letters')).toBe(true));
    const queued = mockPost.mock.calls.find(([u]) => u === '/communications/letters')![1];
    expect(queued).toMatchObject({ answers: 'm6', fromHouseChoice: true, sendAt: 'monday_0800' });
    const sealed = mockPost.mock.calls.find(([u]) => String(u).endsWith('seal-challenge'))![1];
    expect(sealed).toMatchObject({ fromHouseChoice: true });
    expect(sealed).not.toHaveProperty('sendAt');
  });
});

describe('the signature is the one of the address the reply leaves from (r112 mail-fix)', () => {
  it('signs as the mailbox their letter came to, and as the house once the writer asks for it', () => {
    open();
    expect(bodyBox().value).toBe('\n\n-- \nOrders desk\nLokanta');
    fireEvent.click(screen.getByRole('button', { name: "Send from the house's address instead" }));
    expect(bodyBox().value).toBe('\n\n-- \nMehmet\nLokanta');
  });

  it('a mailbox with no recorded address signs with nothing, never with the house block', () => {
    mockReply.current = (houseChoice) => (houseChoice ? replyOf(ASKED, HOUSE_SIG) : replyOf(SAME_PERSON, NONE));
    open();
    expect(bodyBox().value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: "Send from the house's address instead" }));
    expect(bodyBox().value).toBe('\n\n-- \nMehmet\nLokanta');
  });
});

describe('useComposeData reads the reply sender’s signature (r112 mail-fix)', () => {
  function wrapper() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  }
  const routes = (replySender: unknown) => (url: string, cfg?: { params?: Record<string, string> }) => {
    if (url === '/communications/letters/sender') {
      return Promise.resolve({ data: cfg?.params?.answers ? replySender : { ...HOUSE, sendOrAsk: MAY_SEND } });
    }
    if (url === '/communications/letters/signature') {
      const a = cfg?.params?.address;
      return Promise.resolve({ data: a === 'orders@lokanta.test' ? ORDERS_SIG : HOUSE_SIG });
    }
    return Promise.resolve({ data: { entries: [], templates: [], queued: [], insights: [] } });
  };

  it("a reply's signature is its own address's, read for that address", async () => {
    mockGet.mockImplementation(routes(THEIRS));
    const { result } = renderHook(() => (real.hook as typeof import('./useComposeData').useComposeData)(true, { answers: 'm6', fromHouseChoice: false }), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.reply?.signature).toEqual(ORDERS_SIG));
    expect(result.current.signature).toEqual(HOUSE_SIG);
    expect(mockGet).toHaveBeenCalledWith('/communications/letters/signature', { params: { address: 'orders@lokanta.test' } });
  });

  it('a pinned mailbox with no address answers no signature and reads none', async () => {
    mockGet.mockImplementation(routes(SAME_PERSON));
    const { result } = renderHook(() => (real.hook as typeof import('./useComposeData').useComposeData)(true, { answers: 'm6', fromHouseChoice: false }), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.reply?.signature).toEqual(NONE));
    const addresses = mockGet.mock.calls.filter(([u]) => u === '/communications/letters/signature').map(([, c]) => c?.params?.address);
    expect(addresses).not.toContain('');
  });
});
