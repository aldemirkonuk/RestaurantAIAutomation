/**
 * Copy link on a thread (r112 mail-r112-g7), rendered for real against a
 * stubbed gateway. The link is the thread's own address; it carries
 * `with=vendor:<uuid>` for a vendor and never `with=` for a team member or a guest; "Link copied" shows for 1600 ms in a polite live region; a refused
 * clipboard shows a selected read-only field; a thread the reader may not see
 * says one sentence and offers Back to Mail, the same for every reason.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import { MAIL_MOTION_CSS } from './mail-motion';
import type { MailMessage } from './mail-format';

const THANKS: MailMessage = {
  id: 'v1',
  direction: 'inbound',
  channel: 'email',
  text: 'Can you confirm Friday?',
  aiGenerated: false,
  status: 'RECEIVED',
  sentAt: null,
  receivedAt: '2026-11-06T09:00:00Z',
  createdAt: '2026-11-06T09:00:00Z',
  rawDeletedAt: null,
  door: 'house_mailbox',
  automatic: false,
  noReplyMarkedAt: null,
};
const WITH = 'vendor:7b000000-0000-4000-8000-000000000001';
const thread = (waiting: boolean, notNow: unknown = null) => ({
  key: 'gm:t1',
  subject: 'Friday order',
  person: { key: WITH, kind: 'vendor', providerId: '7b000000-0000-4000-8000-000000000001', name: 'Bodega Álvaro' },
  order: null,
  messages: [THANKS],
  before: null,
  waiting,
  notNow,
});
let threadNow: () => unknown;

function mount(at = '/communications?with=vendor%3A7b000000-0000-4000-8000-000000000001&thread=gm%3At1') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} onAnswer={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const as = (role: string) => {
  auth.current = { user: { role, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: role };
};

beforeEach(() => {
  as('manager');
  threadNow = () => thread(true);
  api.get.mockReset();
  api.post.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/thread') return { data: threadNow() };
    if (url === '/mail/summary') return { data: { waitingPeople: 1, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null, doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } }, address: { configured: false, address: null } } };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: ['vendor'] } };
    if (url === '/mail/threads') return { data: { person: { key: WITH, kind: 'vendor', providerId: null, name: 'Bodega Álvaro' }, threads: [], next: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});
const clipboard = (writeText: unknown) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
const LINK = `${window.location.origin}/communications?tab=mail&thread=gm%3At1&with=${encodeURIComponent(WITH)}`;

describe('Copy link on a thread', () => {
  it('is a 44 px target on a phone, like every other button in the tab (r113 mail-r113-6)', async () => {
    mount();
    const b = await screen.findByTestId('thread-copy-link');
    expect(b.className).toContain('max-md:min-h-[44px]');
    // That utility alone loses to the later-injected .mail-act { min-height: 24px } (walk r113 F-A, 54x24 at 375):
    // the button is a standalone .mail-act, and the injected sheet carries the narrow 44 px rule for exactly that.
    expect(b.className).toContain('mail-act');
    expect(b.matches('.mail-act:not(.mail-act-inline)')).toBe(true);
    expect(MAIL_MOTION_CSS).toContain(
      '@media (max-width: 767px) { .mail-act:not(.mail-act-inline) { min-height: 44px } }',
    );
  });

  it('a vendor thread link names the vendor by id, so a shared Gmail thread opens that vendor\'s letters', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    clipboard(write);
    mount();
    fireEvent.click(await screen.findByTestId('thread-copy-link'));
    await waitFor(() => expect(write).toHaveBeenCalledWith(LINK));
    expect(write.mock.calls[0][0]).not.toContain('@');
  });

  it('one Gmail thread sent to two vendors copies two different links', async () => {
    const other = 'vendor:7b000000-0000-4000-8000-000000000002';
    const links: string[] = [];
    for (const [id, key] of [['7b000000-0000-4000-8000-000000000001', WITH], ['7b000000-0000-4000-8000-000000000002', other]]) {
      const write = vi.fn().mockResolvedValue(undefined);
      clipboard(write);
      threadNow = () => ({ ...thread(false), person: { key, kind: 'vendor', providerId: id, name: id } });
      cleanup();
      mount(`/communications?with=${encodeURIComponent(key)}&thread=gm%3At1`);
      fireEvent.click(await screen.findByTestId('thread-copy-link'));
      await waitFor(() => expect(write).toHaveBeenCalled());
      links.push(write.mock.calls[0][0]);
    }
    expect(links[0]).not.toBe(links[1]);
    expect(links[1]).toContain(`with=${encodeURIComponent(other)}`);
  });

  it('a guest thread link holds the key and no address of the guest', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    clipboard(write);
    threadNow = () => ({ ...thread(false), key: 'mid:<a@b>', person: { key: 'guest:ana@example.com', kind: 'guest', providerId: null, name: 'Ana' } });
    mount('/communications?with=guest%3Aana%40example.com&thread=mid%3A%3Ca%40b%3E');
    fireEvent.click(await screen.findByTestId('thread-copy-link'));
    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(write.mock.calls[0][0]).toBe(`${window.location.origin}/communications?tab=mail&thread=${encodeURIComponent('mid:<a@b>')}`);
    expect(write.mock.calls[0][0]).not.toContain('ana');
  });

  it('says Link copied in a polite live region for 1600 ms, then goes back', async () => {
    clipboard(vi.fn().mockResolvedValue(undefined));
    mount();
    const btn = await screen.findByTestId('thread-copy-link');
    expect(btn).toHaveTextContent('Copy link');
    expect(btn.querySelector('[aria-live="polite"]')).not.toBeNull();
    vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(btn).toHaveTextContent('Link copied');
    act(() => {
      vi.advanceTimersByTime(1599);
    });
    expect(btn).toHaveTextContent('Link copied');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(btn).toHaveTextContent('Copy link');
  });

  it('a refused clipboard shows a selected read-only field holding the link', async () => {
    clipboard(vi.fn().mockRejectedValue(new Error('denied')));
    mount();
    fireEvent.click(await screen.findByTestId('thread-copy-link'));
    const field = (await screen.findByTestId('thread-link-field')) as HTMLInputElement;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe(LINK);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(LINK.length);
    expect(screen.getByTestId('thread-copy-link')).toHaveTextContent('Copy link');
  });

  it('no clipboard at all is a refusal too', async () => {
    mount();
    fireEvent.click(await screen.findByTestId('thread-copy-link'));
    expect(await screen.findByTestId('thread-link-field')).toBeInTheDocument();
  });

  it.each(['owner', 'manager', 'staff'])('%s sees Copy link on a vendor thread', async (role) => {
    as(role);
    mount();
    expect(await screen.findByTestId('thread-copy-link')).toBeInTheDocument();
  });
});

describe('a thread the reader may not see', () => {
  const empty = { key: 'gm:zzz', subject: null, person: null, order: null, messages: [], before: null };
  it.each([
    ['another house or a missing key', 'manager'],
    ['staff on a guest thread', 'staff'],
  ])('%s: one sentence, Back to Mail, no Copy link, no letters', async (_why, role) => {
    as(role);
    threadNow = () => empty;
    mount('/communications?tab=mail&thread=gm%3Azzz');
    expect(await screen.findByTestId('thread-missing')).toHaveTextContent("This thread is not in your house's mail.");
    expect(screen.queryByTestId('thread-copy-link')).toBeNull();
    expect(screen.queryByTestId('mail-letter')).toBeNull();
    expect(screen.queryByText(/Back to everyone/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Back to Mail/ }));
    await waitFor(() => expect(screen.queryByTestId('thread-missing')).toBeNull());
  });

  it('Back to Mail leaves the person too, not only the thread', async () => {
    threadNow = () => empty;
    mount('/communications?with=vendor%3A7b000000-0000-4000-8000-000000000001&thread=gm%3Azzz');
    await screen.findByTestId('thread-missing');
    fireEvent.click(screen.getByTestId('thread-missing-back'));
    await waitFor(() => expect(screen.queryByTestId('thread-missing')).toBeNull());
    // The person's own threads page (its "← Everyone" link) is not where Back to Mail lands.
    expect(screen.queryByRole('region', { name: 'Threads' })).toBeNull();
  });
});
