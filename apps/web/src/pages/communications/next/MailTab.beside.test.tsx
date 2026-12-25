/**
 * The list beside the conversation on a wide page, and what an empty Mail says
 * about the mailbox it can read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import { emptyListLead } from './mail-format';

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
const NOW_WAITING = '2026-11-20T10:00:00Z';
const SEVEN = [1, 2, 3, 4, 5, 6, 7].map((n) =>
  person(n, n <= 5 ? { waiting: true, waitingSince: n === 5 ? NOW_WAITING : '2026-11-26T10:00:00Z' } : {}),
);
let people: unknown[] = [];
let reader: Record<string, unknown> | null = null;
let next: string | null = null;
let wide = true;

function mount(at = '/communications?tab=mail', role = 'owner') {
  auth.current = { user: { role, restaurantId: 'r1', userId: 'u-me' }, activeRestaurantId: 'r1', activeRole: role };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  people = SEVEN;
  reader = { granted: true, enabled: true, lastReadAt: null, lastError: null, bookAddresses: 4 };
  next = null;
  wide = true;
  window.matchMedia = ((q: string) => ({
    matches: q.includes('min-width: 1180px') && wide, media: q, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  api.get.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/people') return { data: { people, next, storedKinds: ['vendor'] } };
    if (url === '/mail/summary') return { data: { ...SUMMARY, waitingPeople: 5, oldestWaitAt: NOW_WAITING } };
    if (url === '/mail/threads') return { data: { person: { key: 'vendor:p7', kind: 'vendor', providerId: 'p7', name: 'Vendor 7' }, threads: [], next: null } };
    if (url === '/communications/letters/sender') return { data: { address: null, words: null, reader } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});

describe('a summary that came back without its doors', () => {
  it('draws the page and says what was not read, with no zero in its place', async () => {
    reader = { ...reader, lastReadAt: new Date(Date.now() - 60_000).toISOString() };
    const base = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) =>
      url === '/mail/summary' ? { data: { ...SUMMARY, doors: undefined } } : base(url),
    );
    mount();
    expect(await screen.findAllByTestId('mail-person')).toHaveLength(7);
    expect(screen.queryByText('No vendor letter has reached Mail yet.')).toBeNull();
    expect(await screen.findByText(/when the last letter came could not be read/)).toBeInTheDocument();
  });
});

describe('the list beside the conversation', () => {
  it('nothing open: the whole list, and a place that opens the longest wait', async () => {
    mount();
    expect(await screen.findAllByTestId('mail-person')).toHaveLength(7);
    fireEvent.click(within(screen.getByTestId('mail-pick')).getByRole('button', { name: 'Open the longest wait' }));
    const rows = await screen.findAllByTestId('mail-person');
    expect(rows.find((r) => r.getAttribute('aria-current') === 'true')).toHaveAttribute('data-mail-key', 'vendor:p5');
  });

  it('somebody open: the first few and the open one, who and when only, and it says how many are not shown', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap7');
    const rows = await screen.findAllByTestId('mail-person');
    expect(rows.map((r) => r.getAttribute('data-mail-key'))).toEqual(['vendor:p1', 'vendor:p2', 'vendor:p3', 'vendor:p7']);
    expect(rows[3]).toHaveAttribute('aria-current', 'true');
    expect(within(rows[0]!).queryByText('Line 1')).toBeNull();
    expect(screen.getByTestId('beside-more')).toHaveTextContent('3 more under Everyone.');
    fireEvent.click(screen.getByTestId('beside-all'));
    expect(await screen.findAllByTestId('mail-person')).toHaveLength(7);
    expect(screen.queryByTestId('beside-more')).toBeNull();
  });

  it('the words that say how many more bring them back', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap7');
    fireEvent.click(await screen.findByRole('button', { name: '3 more under Everyone.' }));
    expect(await screen.findAllByTestId('mail-person')).toHaveLength(7);
  });

  it('a mark that asks for something stays on the row beside an open conversation, for the eye and the ear', async () => {
    people = [
      person(1, { waiting: true, waitingSince: NOW_WAITING, unsentStatus: 'failed' }),
      person(2, { newToYou: true }),
      person(3, { heldBy: { name: 'Deniz', mine: false, at: '2026-11-27T10:00:00Z', by: 'u-2' } }),
      person(7, {}),
    ];
    mount('/communications?tab=mail&with=vendor%3Ap7');
    const rows = await screen.findAllByTestId('mail-person');
    const of = (n: number) => rows.find((r) => r.getAttribute('data-mail-key') === `vendor:p${n}`)!.closest('li, [role="listitem"], div')!.parentElement!;
    expect(within(of(1)).getAllByTestId('person-unsent').length).toBeGreaterThan(0);
    expect(of(2)).toHaveTextContent(/New/);
    expect(of(3)).toHaveTextContent(/Deniz/);
  });

  it('older people not read yet are not counted', async () => {
    next = 'older';
    mount('/communications?tab=mail&with=vendor%3Ap7');
    expect(await screen.findByTestId('beside-more')).toHaveTextContent('More under Everyone.');
  });

  it('a narrow page shows one at a time', async () => {
    wide = false;
    mount('/communications?tab=mail&with=vendor%3Ap7');
    await screen.findByRole('region', { name: 'Threads' });
    expect(screen.queryByTestId('mail-person')).toBeNull();
    expect(screen.queryByTestId('mail-pick')).toBeNull();
  });

  it('a long last line is cut at a word', async () => {
    people = [person(1, { lastLine: `${'levrek '.repeat(20)}` })];
    mount();
    const line = (await screen.findByTestId('mail-person')).querySelector('.cx-row__line')!.textContent!;
    expect(line).toMatch(/^(levrek )*levrek…$/);
    expect(line.length).toBeLessThanOrEqual(73);
  });
});

describe('an empty Mail', () => {
  it('never tells an owner whose mailbox is connected to connect it', async () => {
    people = [];
    mount();
    const empty = await screen.findByTestId('people-empty');
    expect(await within(empty).findByText(/Your mailbox is connected\./)).toBeInTheDocument();
    expect(empty).not.toHaveTextContent(/Connect the mailbox/);
    expect(screen.getByTestId('empty-setup')).not.toHaveClass('cx-btn--main');
  });

  it('makes the setup the main act only when the mailbox is known not to be connected', async () => {
    people = [];
    reader = { granted: false, enabled: false, lastReadAt: null, lastError: null };
    mount();
    expect(await screen.findByText(/^Connect the mailbox your vendors write to/)).toBeInTheDocument();
    expect(screen.getByTestId('empty-setup')).toHaveClass('cx-btn--main');
  });

  it.each([
    [{ granted: true, enabled: true, bookAddresses: 0 }, /connected, but no vendor has an email address/, false],
    [{ granted: true, enabled: false }, /connected but is not being read/, true],
    [null, /could not be read/, false],
  ])('%j', (r, words, fix) => {
    const lead = emptyListLead(r as never, { canReply: true, reading: false });
    expect(lead.words).toMatch(words);
    expect(lead.fix).toBe(fix);
  });

  it('a read still out is not a failed one', () => {
    expect(emptyListLead(null, { canReply: true, reading: true }).words).toMatch(/still being read/);
  });
});
