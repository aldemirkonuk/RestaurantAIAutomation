/**
 * r115 mail-r115-4 (web half of r114 g1): a thread opened with ?q= marks the words, draws
 * the letters that hold them open (a fold included), opens a quoted history that holds them,
 * and steps through them with a "1 of N" bar. Steps scroll at once (block: center, behavior:
 * auto), never smooth. Touch targets are 44 px below 768 px and on coarse pointers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import type { MailMessage } from './mail-format';

const PID = '7b000000-0000-4000-8000-000000000001';
const WITH = `vendor:${PID}`;
const letter = (id: string, at: string, text: string): MailMessage => ({
  id, direction: 'inbound', channel: 'email', text, aiGenerated: false, status: 'RECEIVED',
  sentAt: null, receivedAt: at, createdAt: at, rawDeletedAt: null, door: 'house_mailbox', automatic: false,
  noReplyMarkedAt: null, fromAddress: 'sales@bodega.example', toAddresses: ['house@x.example'], ccAddresses: [],
});
const QUOTED = 'Thanks.\n\nOn Mon, 3 Nov 2026 at 09:00, Bodega <sales@bodega.example> wrote:\n> the lemons arrive Friday\n> bring crates';
let letters: MailMessage[];
let hasEarlier = false;

function Where() {
  const l = useLocation();
  return <span data-testid="where">{l.search}</span>;
}
function mount(q: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[`/communications?tab=mail&with=${encodeURIComponent(WITH)}&thread=gm%3At1${q}`]}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} onAnswer={vi.fn()} />
        <Where />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
// The thread loads lazily; a loaded machine needs longer than the 1 s default.
configure({ asyncUtilTimeout: 8000 });
const scrollIntoView = vi.fn();

beforeEach(() => {
  auth.current = { user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'manager' };
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
  hasEarlier = false;
  // Six letters: the folds begin, so only the newest is open unless the words open one.
  letters = [
    letter('a', '2026-11-01T09:00:00Z', 'Hello, a plain first letter.'),
    letter('b', '2026-11-02T09:00:00Z', 'We have lemons today and lemons tomorrow.'),
    letter('c', '2026-11-03T09:00:00Z', 'Nothing here.'),
    letter('d', '2026-11-04T09:00:00Z', QUOTED),
    letter('e', '2026-11-05T09:00:00Z', 'Still nothing.'),
    letter('f', '2026-11-06T09:00:00Z', 'The newest says Lemons once.'),
  ];
  api.get.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/thread') {
      return {
        data: {
          key: 'gm:t1', subject: 'Friday order', person: { key: WITH, kind: 'vendor', providerId: PID, name: 'Bodega Álvaro' },
          order: null, messages: letters, before: hasEarlier ? 'c0' : null, waiting: false, notNow: null, notes: [], notesRead: true,
        },
      };
    }
    if (url === '/mail/summary') return { data: { waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null, doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } }, address: { configured: false, address: null }, zone: { zone: 'Europe/Istanbul', source: 'house' } } };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: ['vendor'] } };
    if (url === '/mail/threads') return { data: { person: { key: WITH, kind: 'vendor', providerId: PID, name: 'Bodega Álvaro' }, threads: [], next: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});
afterEach(() => cleanup());

const marks = () => Array.from(document.querySelectorAll('mark[data-mail-hit]'));

describe('a thread opened from a search', () => {
  it('marks the words, draws a folded letter that holds them open, and opens a quoted history that holds them', async () => {
    mount('&q=lemons');
    await screen.findByTestId('hit-bar');
    // b (folded by the thread's own rule) is drawn open because it holds the words; a, c and e stay folded.
    const open = screen.getAllByTestId('mail-letter').map((x) => x.getAttribute('data-letter-id'));
    expect(open).toEqual(expect.arrayContaining(['b', 'd', 'f']));
    expect(open).not.toContain('a');
    expect(open).not.toContain('c');
    // two in b, one in d's quoted history (opened), one in f (matched without regard to case).
    expect(marks().map((m) => m.textContent)).toEqual(['lemons', 'lemons', 'lemons', 'Lemons']);
    expect(screen.getByTestId('letter-quoted')).toBeInTheDocument();
  });

  it('says "1 of 4", lands on the first at once, and steps without smooth scrolling, wrapping both ways', async () => {
    mount('&q=lemons');
    expect(await screen.findByTestId('hit-count')).toHaveTextContent('1 of 4');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center', behavior: 'auto' });
    expect(marks()[0]).toHaveAttribute('data-mail-hit-current');
    fireEvent.click(screen.getByTestId('hit-next'));
    expect(screen.getByTestId('hit-count')).toHaveTextContent('2 of 4');
    expect(marks()[1]).toHaveAttribute('data-mail-hit-current');
    expect(marks()[0]).not.toHaveAttribute('data-mail-hit-current');
    fireEvent.click(screen.getByTestId('hit-prev'));
    fireEvent.click(screen.getByTestId('hit-prev'));
    expect(screen.getByTestId('hit-count')).toHaveTextContent('4 of 4');
    fireEvent.click(screen.getByTestId('hit-next'));
    expect(screen.getByTestId('hit-count')).toHaveTextContent('1 of 4');
    for (const c of scrollIntoView.mock.calls) expect(c[0]).toEqual({ block: 'center', behavior: 'auto' });
  });

  it('Enter and Shift+Enter step when nothing else holds the keyboard', async () => {
    mount('&q=lemons');
    await screen.findByTestId('hit-count');
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(screen.getByTestId('hit-count')).toHaveTextContent('2 of 4');
    fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true });
    expect(screen.getByTestId('hit-count')).toHaveTextContent('4 of 4');
  });

  it('the acts are 44 px below 768 px and on coarse pointers', async () => {
    mount('&q=lemons');
    for (const id of ['hit-prev', 'hit-next']) {
      const cls = (await screen.findByTestId(id)).className;
      expect(cls).toContain('max-md:min-h-[44px]');
      expect(cls).toContain('max-md:min-w-[44px]');
      expect(cls).toContain('[@media(pointer:coarse)]:min-h-[44px]');
      expect(cls).toContain('[@media(pointer:coarse)]:min-w-[44px]');
    }
  });

  it('says when earlier letters are not open yet, and when no letter shown holds the words', async () => {
    hasEarlier = true;
    letters = letters.map((m) => ({ ...m, text: 'no match' }));
    mount('&q=lemons');
    expect(await screen.findByTestId('hit-none')).toHaveTextContent('are not in the letters shown');
    expect(screen.getByTestId('hit-earlier')).toBeInTheDocument();
    expect(screen.queryByTestId('hit-next')).toBeNull();
  });

  it('Stop marking removes q and the marks, and the thread stays', async () => {
    mount('&q=lemons');
    fireEvent.click(await screen.findByTestId('hit-clear'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).not.toContain('q='));
    expect(screen.getByTestId('where').textContent).toContain('thread=gm');
    expect(marks()).toHaveLength(0);
    expect(screen.queryByTestId('hit-bar')).toBeNull();
  });

  it('with no term there is no bar, no marks and no scroll', async () => {
    mount('');
    await screen.findAllByTestId('mail-letter');
    expect(screen.queryByTestId('hit-bar')).toBeNull();
    expect(marks()).toHaveLength(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
