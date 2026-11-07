/**
 * The Mail tab (founder /goal 2026-11-07; proposal Phase C, L9 narrowed),
 * rendered for real against a stubbed gateway: the address is the state
 * (`?with=`, `?thread=`), paging never caps, the reply act is an owner's or a
 * manager's, a door with no record of its reads cannot tell, and a failed read
 * is an em dash and words — never 0, never a score or a percentage.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));

const auth = vi.hoisted(() => ({
  current: { user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'manager' } as Record<
    string,
    unknown
  >,
}));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));

// The pull-back itself is proved in QueuedPullBack.test.tsx.
vi.mock('./QueuedPullBack', () => ({
  QueuedPullBack: ({ id }: { id: string }) => <span data-testid="pull-back" data-id={id} />,
}));

import { MailTab } from './MailTab';
import type { MailMessage, MailSummary } from './mail-format';

const SUMMARY: MailSummary = {
  waitingPeople: 2,
  oldestWaitAt: new Date(Date.now() - 2 * 86_400_000 - 60_000).toISOString(),
  inToday: 4,
  outToday: 2,
  heldAtDoor: null,
  doors: {
    houseMailbox: { lastStoredAt: new Date(Date.now() - 3_600_000).toISOString() },
    whatsapp: { lastStoredAt: null },
    mudavymMail: { lastStoredAt: null },
  },
  address: { configured: true, address: 'bodega@in.mudavym.com' },
};

const SENDER = {
  address: 'siparis@mail.mudavym.com',
  words: null,
  conversation: { where: 'mudavym', words: "Vendors reply to Mudavym's mailbox." },
  reader: { granted: true, enabled: true, lastReadAt: null, lastError: null },
};

const person = (n: number, over: Record<string, unknown> = {}) => ({
  key: `vendor:p${n}`,
  kind: 'vendor',
  name: `Vendor ${n}`,
  lastLine: `Line ${n}`,
  lastAt: '2026-11-06T09:00:00Z',
  lastDirection: 'inbound',
  waiting: n === 1,
  channels: ['email'],
  openThreads: 1,
  newestOpenOrderNumber: n === 1 ? 'PO-014' : null,
  ...over,
});

const letter = (over: Partial<MailMessage>): MailMessage => ({
  id: 'm1',
  direction: 'outbound',
  channel: 'email',
  text: 'Six cases, as every week.',
  aiGenerated: false,
  status: 'SENT',
  sentAt: '2026-11-06T09:00:00Z',
  receivedAt: null,
  createdAt: '2026-11-06T08:59:00Z',
  rawDeletedAt: null,
  door: 'from_house',
  ...over,
});

const THREAD = {
  key: 'gm:abc',
  subject: 'Standing order',
  person: { key: 'vendor:p1', kind: 'vendor', name: 'Bodega Álvaro' },
  order: { id: 'o1', number: 'PO-014', status: 'SENT' },
  messages: [
    letter({ id: 'm1', direction: 'inbound', door: 'house_mailbox', status: 'DRAFT', text: 'First, from the vendor.', receivedAt: '2026-11-01T09:00:00Z' }),
    letter({ id: 'm2', status: 'PENDING_APPROVAL', aiGenerated: true, text: 'Drafted answer.' }),
    letter({ id: 'm3', status: 'HOUSE_QUEUED', text: 'Queued letter.' }),
    letter({ id: 'm4', status: 'RELAY_REFUSED', text: 'Refused letter.' }),
    letter({ id: 'm5', direction: 'inbound', door: 'mudavym_mail', status: 'DRAFT', text: '', rawDeletedAt: '2026-10-02T10:00:00Z' }),
  ],
  before: null as string | null,
};

type Routes = Record<string, (params: Record<string, string>) => unknown>;
let routes: Routes;
const fail503 = () => {
  throw Object.assign(new Error('Request failed with status code 503'), {
    isAxiosError: true,
    response: { status: 503, data: { message: 'The mail could not be read.' } },
  });
};

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}

function mount(at = '/communications?tab=mail', props: Partial<Parameters<typeof MailTab>[0]> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenReply = vi.fn();
  render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={onOpenReply} {...props} />
        <Where />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { onOpenReply };
}

beforeEach(() => {
  auth.current = { user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'manager' };
  routes = {
    '/mail/summary': () => SUMMARY,
    '/communications/letters/sender': () => SENDER,
    '/mail/people': () => ({ people: [person(1), person(2)], next: null, storedKinds: ['vendor'] }),
    '/mail/threads': () => ({ person: THREAD.person, threads: [], next: null }),
    '/mail/thread': () => THREAD,
  };
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    const h = routes[url];
    if (!h) throw new Error(`unexpected GET ${url}`);
    return { data: h(cfg?.params ?? {}) };
  });
});

const calls = (url: string) =>
  api.get.mock.calls.filter(([u]) => u === url).map(([, cfg]) => (cfg as { params?: Record<string, string> })?.params ?? {});

describe('the list', () => {
  it('says who waits, today, and one row per person with their marks', async () => {
    mount();
    expect(await screen.findByText('2 vendors are waiting on you. The oldest has been waiting 2 days.')).toBeInTheDocument();
    expect(screen.getByTestId('mail-today')).toHaveTextContent('Today: 4 letters in, 2 out.');
    const rows = await screen.findAllByTestId('mail-person');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Vendor 1');
    expect(rows[0]).toHaveTextContent('vendor');
    expect(rows[0]).toHaveTextContent('order PO-014');
    expect(rows[0]).toHaveTextContent('Line 1');
    expect(within(rows[0]).getByRole('img', { name: 'waiting on you' })).toBeInTheDocument();
    expect(within(rows[1]).queryByRole('img', { name: 'waiting on you' })).toBeNull();
    expect(within(rows[0]).getByRole('img', { name: 'mail' })).toBeInTheDocument();
    expect(screen.getByTestId('stored-kinds')).toHaveTextContent('Only vendor mail reaches Mudavym for now');
    // Two chips only: All and Waiting on you.
    expect(within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All',
      'Waiting on you',
    ]);
  });

  it('Waiting on you asks for only the waiting people', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.click(screen.getByRole('button', { name: 'Waiting on you' }));
    await waitFor(() => expect(calls('/mail/people').some((p) => p.waiting === '1')).toBe(true));
  });

  // Spec (c): no cap — the next cursor is asked for and the page appends.
  it('"Show older people" asks for the next cursor and appends', async () => {
    routes['/mail/people'] = (p) =>
      p.after === 'CUR2'
        ? { people: [person(3)], next: null, storedKinds: ['vendor'] }
        : { people: [person(1), person(2)], next: 'CUR2', storedKinds: ['vendor'] };
    mount();
    expect(await screen.findAllByTestId('mail-person')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Show older people' }));
    await waitFor(() => expect(screen.getAllByTestId('mail-person')).toHaveLength(3));
    expect(calls('/mail/people').some((p) => p.after === 'CUR2')).toBe(true);
    expect(screen.getAllByTestId('mail-person')[2]).toHaveTextContent('Vendor 3');
    expect(screen.queryByRole('button', { name: 'Show older people' })).toBeNull();
  });

  it('an empty list names which doors are connected', async () => {
    routes['/mail/people'] = () => ({ people: [], next: null, storedKinds: ['vendor'] });
    mount();
    expect(await screen.findByTestId('people-empty')).toHaveTextContent(
      'No vendor mail has been stored yet. Mail is read from your mailbox and your Mudavym address (bodega@in.mudavym.com).',
    );
  });

  it('opening a person replaces the address with ?with=', async () => {
    mount();
    fireEvent.click((await screen.findAllByTestId('mail-person'))[0]);
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?tab=mail&with=vendor%3Ap1');
  });

  // Spec (g): a failed summary is an em dash and words, never 0.
  it('a failed summary is an em dash and words, never 0', async () => {
    routes['/mail/summary'] = fail503;
    mount();
    const header = await screen.findByText(/could not be read/);
    expect(header).toHaveTextContent(
      '— Who is waiting on you could not be read (The mail could not be read). That does not mean no one is.',
    );
    expect(screen.getByTestId('mail-today')).toHaveTextContent('Today: —');
    expect(screen.getByTestId('mail-header').textContent).not.toMatch(/\b0\b|No one is waiting/);
  });

  it('a failed list says so in words', async () => {
    routes['/mail/people'] = fail503;
    mount();
    expect(await screen.findByTestId('people-unread')).toHaveTextContent(
      'The people this house has mail with could not be read (The mail could not be read). That does not mean there are none.',
    );
  });
});

describe("a person's threads (spec b)", () => {
  it('?with= shows that person\'s threads: subject, count, who wrote last, order', async () => {
    routes['/mail/threads'] = (p) => ({
      person: { key: p.with, kind: 'vendor', name: 'Bodega Álvaro' },
      threads: [
        {
          key: 'gm:abc',
          subject: 'Standing order',
          messageCount: 3,
          lastAt: '2026-11-06T09:00:00Z',
          lastDirection: 'inbound',
          waiting: true,
          orderId: 'o1',
          orderNumber: 'PO-014',
        },
      ],
      next: null,
    });
    mount('/communications?tab=mail&with=vendor%3Ap1');
    const row = await screen.findByTestId('mail-thread-row');
    expect(calls('/mail/threads')[0]).toMatchObject({ with: 'vendor:p1' });
    expect(row).toHaveTextContent('Standing order');
    expect(row).toHaveTextContent('order PO-014');
    expect(row).toHaveTextContent('3 letters · Bodega Álvaro wrote last');
    fireEvent.click(row);
    expect(screen.getByTestId('where')).toHaveTextContent('with=vendor%3Ap1&thread=gm%3Aabc');
    fireEvent.click(await screen.findByRole('button', { name: /Back to their threads/ }));
    expect(screen.getByTestId('where')).toHaveTextContent(/with=vendor%3Ap1$/);
  });

  it('a person the house has no mail with says so', async () => {
    routes['/mail/threads'] = () => ({ person: null, threads: [], next: null });
    mount('/communications?tab=mail&with=vendor%3Anobody');
    expect(await screen.findByTestId('threads-missing')).toHaveTextContent('This house has no mail with that person.');
  });
});

describe('a thread', () => {
  // Spec (a): the thread key in the address is the key the gateway is asked for.
  it('?thread=gm%3Aabc asks /mail/thread for key gm:abc', async () => {
    mount('/communications?thread=gm%3Aabc');
    await screen.findByText('Standing order');
    expect(calls('/mail/thread')[0]).toEqual({ key: 'gm:abc' });
  });

  it('letters run oldest to newest, each with its provenance in words', async () => {
    mount('/communications?thread=gm%3Aabc');
    const letters = await screen.findAllByTestId('mail-letter');
    expect(letters.map((l) => l.getAttribute('data-testid'))).toHaveLength(5);
    expect(letters[0]).toHaveTextContent('First, from the vendor.');
    expect(within(letters[0]).getByTestId('letter-provenance')).toHaveTextContent('arrived in your mailbox');
    expect(within(letters[1]).getByTestId('letter-chip')).toHaveTextContent('Draft · not sent');
    expect(within(letters[1]).getByTestId('letter-provenance')).toHaveTextContent('not sent · written by Mudavym');
    expect(within(letters[4]).getByTestId('letter-provenance')).toHaveTextContent(
      "arrived at Mudavym's mailbox or your Mudavym address",
    );
    expect(within(letters[4]).getByTestId('letter-removed')).toHaveTextContent(
      'Original removed on 2 Oct 2026; the facts stay.',
    );
    expect(screen.getByRole('link', { name: 'order PO-014' })).toHaveAttribute('href', '/orders/o1');
  });

  it('only a queued house letter carries the pull-back (COMMS-W23)', async () => {
    mount('/communications?thread=gm%3Aabc');
    await screen.findAllByTestId('mail-letter');
    expect(screen.getAllByTestId('pull-back').map((b) => b.getAttribute('data-id'))).toEqual(['m3']);
  });

  it("says why a letter was held or refused, from the book's facts, never the rule code (ADR 0099, COMMS-W22)", async () => {
    const said = "gateway refused the send: HTTP 403 — Conversation m4 is not one of this house's conversations.";
    mount('/communications?thread=gm%3Aabc', {
      bookFacts: new Map([
        ['m2', { relayRefusalReason: null, constraintFlags: { hard: ['C-20', 'C-21', 'C-99'] } }],
        ['m4', { relayRefusalReason: said, constraintFlags: null }],
      ]),
    });
    await screen.findAllByTestId('mail-letter');
    expect(screen.getByTestId('letter-held')).toHaveTextContent(
      'Held because its tone is heated, it holds personal details, and a rule this page has no words for yet.',
    );
    expect(screen.queryByText(/C-2[01]|C-99/)).toBeNull();
    const refused = screen.getByTestId('letter-refused');
    expect(refused).toHaveTextContent(`Not sent — it was refused on the way out: ${said}`);
    expect(refused.style.overflowWrap).toBe('anywhere');
  });

  it('a refused letter outside the book says the reason could not be read, not that none exists', async () => {
    mount('/communications?thread=gm%3Aabc');
    expect(await screen.findByTestId('letter-refused')).toHaveTextContent(
      'Not sent — it was refused on the way out: the reason could not be read with this thread.',
    );
  });

  it('"Show earlier letters" asks for the page before, and puts it first', async () => {
    routes['/mail/thread'] = (p) =>
      p.before === 'B1'
        ? { ...THREAD, messages: [letter({ id: 'm0', text: 'The very first letter.' })], before: null }
        : { ...THREAD, before: 'B1' };
    mount('/communications?thread=gm%3Aabc');
    await screen.findAllByTestId('mail-letter');
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier letters' }));
    await waitFor(() => expect(screen.getAllByTestId('mail-letter')).toHaveLength(6));
    expect(calls('/mail/thread').some((p) => p.before === 'B1' && p.key === 'gm:abc')).toBe(true);
    expect(screen.getAllByTestId('mail-letter')[0]).toHaveTextContent('The very first letter.');
    expect(screen.getByText('This is the first letter of the thread.')).toBeInTheDocument();
  });

  it('Back returns to the list and drops the thread from the address', async () => {
    mount('/communications?tab=mail&thread=gm%3Aabc');
    fireEvent.click(await screen.findByRole('button', { name: /Back to everyone/ }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/communications\?tab=mail$/);
  });

  it('an owner or manager sees "Open the drafted reply" when the order has one, and it opens it', async () => {
    const { onOpenReply } = mount('/communications?thread=gm%3Aabc', { draftedOrderIds: new Set(['o1']) });
    fireEvent.click(await screen.findByTestId('open-thread-reply'));
    expect(onOpenReply).toHaveBeenCalledWith('o1');
  });

  it('no reply act when the order has no drafted reply', async () => {
    mount('/communications?thread=gm%3Aabc', { draftedOrderIds: new Set(['o9']) });
    await screen.findAllByTestId('mail-letter');
    expect(screen.queryByText('Open the drafted reply')).toBeNull();
  });

  // Spec (d): staff, and a role that could not be read, see no composer act.
  it.each([
    ['staff', { user: { role: 'staff', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'staff' }],
    ['an unknown role', { user: { restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: null }],
  ])('%s sees no "Open the drafted reply"', async (_who, a) => {
    auth.current = a;
    mount('/communications?thread=gm%3Aabc', { draftedOrderIds: new Set(['o1']) });
    await screen.findAllByTestId('mail-letter');
    expect(screen.queryByText('Open the drafted reply')).toBeNull();
  });

  it('a thread that is not this house\'s says so', async () => {
    routes['/mail/thread'] = () => ({ key: 'gm:zzz', subject: null, person: null, order: null, messages: [], before: null });
    mount('/communications?thread=gm%3Azzz');
    expect(await screen.findByTestId('thread-missing')).toHaveTextContent("This thread is not in this house's mail.");
  });
});

describe('the intake sheet', () => {
  const open = async () => {
    fireEvent.click(await screen.findByTestId('intake-line'));
    return screen.findByTestId('door-house-mailbox');
  };

  // Spec (e): a door with no durable record of its reads says "cannot tell".
  it('a door with no record of its reads cannot tell; never "reading"', async () => {
    mount();
    await open();
    for (const id of ['door-mudavym', 'door-whatsapp']) {
      expect(screen.getByTestId(id)).toHaveAttribute('data-state', 'cannot_tell');
      expect(screen.getByTestId(`${id}-status`)).toHaveTextContent('Cannot tell: this door keeps no record of its reads yet.');
    }
    // The house mailbox has no recorded read in this fixture, so it cannot tell either.
    expect(screen.getByTestId('door-house-mailbox')).toHaveAttribute('data-state', 'cannot_tell');
    expect(screen.getByTestId('intake-line')).toHaveTextContent('Mail arrival: cannot tell yet');
    expect(screen.getByTestId('held-at-door')).toHaveTextContent(/^Held at a door: — not recorded yet\.$/);
    expect(screen.getByTestId('sender-address')).toHaveTextContent('Letters leave from siparis@mail.mudavym.com.');
  });

  it('the house mailbox reads as reading only on a recent recorded read', async () => {
    routes['/communications/letters/sender'] = () => ({
      ...SENDER,
      reader: { granted: true, enabled: true, lastReadAt: new Date(Date.now() - 2 * 60_000).toISOString(), lastError: null },
    });
    mount();
    await open();
    expect(screen.getByTestId('door-house-mailbox')).toHaveAttribute('data-state', 'reading');
    expect(screen.getByTestId('door-mudavym')).toHaveAttribute('data-state', 'cannot_tell');
  });

  it('the Mudavym address can be copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    mount();
    await open();
    const addr = screen.getByTestId('mudavym-address');
    expect(addr).toHaveTextContent('bodega@in.mudavym.com');
    fireEvent.click(within(addr).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('bodega@in.mudavym.com'));
    expect(await within(addr).findByText('Copied.')).toBeInTheDocument();
  });

  // Spec (i): no inbound domain means no address, said in words, nothing to copy.
  it('an address with configured: false says so and offers no copy', async () => {
    routes['/mail/summary'] = () => ({ ...SUMMARY, address: { configured: false, address: null } });
    mount();
    await open();
    const addr = screen.getByTestId('mudavym-address');
    expect(addr).toHaveTextContent('No Mudavym address yet: the inbound mail domain is not set up');
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
  });
});

// Spec (f): the Mail tab carries no percentage, score or confidence (ADR 0104).
describe('no confidence numbers', () => {
  // Everything on screen but the test's own address probe (which prints `%3A`).
  const shown = () => {
    const where = screen.getByTestId('where').textContent ?? '';
    return (document.body.textContent ?? '').replace(where, '');
  };
  it('neither the list nor the sheet says %, score or confidence', async () => {
    mount();
    await screen.findAllByTestId('mail-person');
    fireEvent.click(screen.getByTestId('intake-line'));
    await screen.findByTestId('door-house-mailbox');
    expect(shown()).not.toMatch(/%|score|confidence/i);
  });
  it('a thread does not say %, score or confidence', async () => {
    mount('/communications?thread=gm%3Aabc');
    await screen.findAllByTestId('mail-letter');
    expect(shown()).not.toMatch(/%|score|confidence/i);
  });
});
