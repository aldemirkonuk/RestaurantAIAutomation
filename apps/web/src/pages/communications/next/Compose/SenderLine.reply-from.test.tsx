/**
 * r111 mail-gap g1: a reply leaves from the address their letter came to.
 *
 * The sender line of a reply says where it leaves from and why, with one
 * switch, "Send from the house's address instead", which asks the gateway
 * again with fromHouseChoice and puts fromHouseChoice:true on the letter the
 * seal and the queue receive. A fresh letter has no such line and asks for
 * the house's own sender exactly as before. The line keeps one 44 px slot
 * while it is read, so the switch never moves the sheet.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockReply = vi.hoisted(() => ({ current: null as null | ((h: boolean) => Record<string, unknown>) }));
const mockCalls = vi.hoisted(() => [] as Array<{ answers?: string; fromHouseChoice: boolean } | undefined>);
const mockPost = vi.hoisted(() => vi.fn());

vi.mock('./useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useComposeData')>()),
  useComposeData: (_open: boolean, reply?: { answers?: string; fromHouseChoice: boolean }) => {
    mockCalls.push(reply);
    return {
      ...mockData.current,
      reply: reply?.answers && mockReply.current ? mockReply.current(reply.fromHouseChoice) : null,
    };
  },
  useLetterSenderStanding: () => ({
    restaurantId: 'r1',
    canRelease: true,
    noMailbox: false,
    basis: 'manager',
    checking: false,
    checkedAt: 0,
    recheck: () => {},
  }),
}));

vi.mock('../../../../services/api/client', () => ({
  apiClient: { post: mockPost, get: vi.fn() },
}));

import { ComposeSheet } from './ComposeSheet';
import { replyFromWords } from './SenderLine';

const MAY_SEND = { readable: true, maySend: true, mode: 'send' as const, basis: 'manager' as const, grant: null, sentence: null };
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

const BOOK = [{ providerId: 'p1', providerName: 'Fikri', contactName: 'Fikri', email: 'fikri@fikritarim.com', source: 'provider' as const }];
const base = {
  restaurantId: 'r1',
  sender: HOUSE,
  senderFailed: false,
  senderError: null,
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
};
const REPLY = { providerId: 'p1', subject: 'Re: Order PO-12', body: 'Thursday is fine.', answers: 'm6' };

function open(prefill: React.ComponentProps<typeof ComposeSheet>['prefill']) {
  return render(
    <MemoryRouter initialEntries={['/communications']}>
      <ComposeSheet open onClose={() => {}} prefill={prefill} />
    </MemoryRouter>,
  );
}

const replyOf = (sender: unknown, fetching = false) => ({ sender, failed: false, error: null, fetching });

beforeEach(() => {
  mockData.current = { ...base };
  mockReply.current = (houseChoice) => replyOf(houseChoice ? ASKED : THEIRS);
  mockCalls.length = 0;
  mockPost.mockReset();
});

describe('a reply says where it leaves from (r111 mail-gap g1)', () => {
  it('leaves from where their letter came, said on the line, with one switch', () => {
    open(REPLY);
    expect(mockCalls.at(-1)).toEqual({ answers: 'm6', fromHouseChoice: false });
    expect(screen.getByTestId('sender-address')).toHaveTextContent('orders@lokanta.test');
    expect(screen.getByTestId('sender-reply-from')).toHaveTextContent('From orders@lokanta.test · where their letter came');
    expect(screen.getByRole('button', { name: "Send from the house's address instead" })).toBeInTheDocument();
  });

  it("the switch asks again for the house's address and the letter carries fromHouseChoice", async () => {
    mockPost.mockImplementation((path: string) =>
      Promise.resolve(
        path === '/communications/letters/seal-challenge'
          ? { data: { challenge: 'seal-1' } }
          : { data: { id: 'L1', dispatchAt: new Date(Date.now() + 120000).toISOString(), says: 'Queued.', undoMs: 120000, notices: [], insightsRecorded: 0 } },
      ),
    );
    open(REPLY);
    fireEvent.click(screen.getByRole('button', { name: "Send from the house's address instead" }));
    expect(mockCalls.at(-1)).toEqual({ answers: 'm6', fromHouseChoice: true });
    expect(screen.getByTestId('sender-address')).toHaveTextContent('mehmet@lokanta.test');
    expect(screen.getByTestId('sender-reply-from')).toHaveTextContent("From mehmet@lokanta.test · as you asked");
    expect(screen.getByRole('button', { name: 'Send from where their letter came' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('letter-send'));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/communications/letters', expect.anything(), expect.anything()));
    const queued = mockPost.mock.calls.find((c) => c[0] === '/communications/letters')![1];
    expect(queued).toMatchObject({ answers: 'm6', fromHouseChoice: true });
    const sealed = mockPost.mock.calls.find((c) => c[0] === '/communications/letters/seal-challenge')![1];
    expect(sealed).toMatchObject({ fromHouseChoice: true });
  });

  it('without the switch, the letter names no fromHouseChoice', async () => {
    mockPost.mockImplementation((path: string) =>
      Promise.resolve(
        path === '/communications/letters/seal-challenge'
          ? { data: { challenge: 'seal-1' } }
          : { data: { id: 'L1', dispatchAt: new Date(Date.now() + 120000).toISOString(), says: 'Queued.', undoMs: 120000, notices: [], insightsRecorded: 0 } },
      ),
    );
    open(REPLY);
    fireEvent.click(screen.getByTestId('letter-send'));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/communications/letters', expect.anything(), expect.anything()));
    const queued = mockPost.mock.calls.find((c) => c[0] === '/communications/letters')![1];
    expect(queued.fromHouseChoice).toBeUndefined();
  });

  it("when the house's address stands for a reason, the reason is said and there is nothing to switch", () => {
    mockReply.current = () =>
      replyOf(MAILBOX('mehmet@lokanta.test', { replyFrom: { reason: 'shared_mailbox', address: 'mehmet@lokanta.test', cameTo: null } }));
    open(REPLY);
    expect(screen.getByTestId('sender-reply-from')).toHaveTextContent('their letter came through the shared address');
    expect(screen.queryByRole('button', { name: /house's address instead/ })).toBeNull();
  });

  it('while it is read, the line holds its 44 px slot and says so', () => {
    mockReply.current = () => replyOf(null, true);
    open(REPLY);
    const line = screen.getByTestId('sender-reply-from');
    expect(line).toHaveTextContent('Reading where their letter came…');
    expect(line.style.minHeight).toBe('44px');
  });

  it("once read with no reason (the answered letter is the house's own), there is no reply line, not one that reads forever", () => {
    mockReply.current = () => replyOf({ ...MAILBOX('mehmet@lokanta.test'), replyFrom: null }, false);
    open(REPLY);
    expect(screen.queryByTestId('sender-reply-from')).toBeNull();
    expect(screen.queryByText('Reading where their letter came…')).toBeNull();
    expect(screen.getByTestId('sender-address')).toHaveTextContent('mehmet@lokanta.test');
  });

  it("a fresh letter asks for no reply sender and shows no reply line", () => {
    open({ providerId: 'p1', subject: 'Order', body: 'Two cases.' });
    expect(mockCalls.at(-1)).toEqual({ answers: undefined, fromHouseChoice: false });
    expect(screen.queryByTestId('sender-reply-from')).toBeNull();
    expect(screen.getByTestId('sender-address')).toHaveTextContent('mehmet@lokanta.test');
  });

  it('names every reason in the house’s words, never an unrecorded address as theirs', () => {
    expect(replyFromWords({ reason: 'same_person', address: null, cameTo: 'orders@lokanta.test' })).toBe(
      'From the sending mailbox of the person who reads where their letter came',
    );
    expect(replyFromWords({ reason: 'mailbox_gone', address: null, cameTo: null })).toBe(
      "From the house's address · the mailbox their letter came to can no longer send",
    );
    expect(replyFromWords({ reason: 'ambiguous', address: 'm@x.test', cameTo: null })).toContain('is not certain');
    expect(replyFromWords({ reason: 'unreadable', address: null, cameTo: null })).toContain('could not be read');
    expect(replyFromWords({ reason: 'unproven', address: 'mehmet@lokanta.test', cameTo: 'orders@lokanta.test' })).toBe(
      "From mehmet@lokanta.test · the house's chosen sender, as nothing shows that mailbox is theirs",
    );
  });
});
