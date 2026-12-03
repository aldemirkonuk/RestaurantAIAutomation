/**
 * r111 mail-gap g5: "Mark as new". A reader keeps a thread as new for themselves (Gmail's
 * "Mark as unread", key `u`). It goes back to the list so the page's own mark-as-seen cannot undo it
 * on the next render; the row's New chip is there on return and focus is on the row. Personal, so
 * staff have it too. A failed act says so and stays. No motion of its own: the view change is the
 * page's existing fade.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const who = vi.hoisted(() => ({ role: 'manager' }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: who.role, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: who.role }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import { threadKey } from './mail-keys';
import { unseenFailWords, unseenMarkFor } from './mail-format';

const SUMMARY = {
  waitingPeople: 1, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: true, address: 'a@b.c' },
};
const PERSON = { key: 'vendor:p2', kind: 'vendor', name: 'Vendor 2', providerId: 'p2' };
const letter = (id: string, direction: 'inbound' | 'outbound', at: string) => ({
  id, direction, channel: 'email', text: 'Six cases.', aiGenerated: false, status: direction === 'inbound' ? 'DELIVERED' : 'SENT',
  sentAt: direction === 'outbound' ? at : null, receivedAt: direction === 'inbound' ? at : null, createdAt: at, rawDeletedAt: null, door: 'house_mailbox',
});
const thread = (messages: unknown[]) => ({ key: 'gm:a', subject: 'Standing order', person: PERSON, order: null, messages, before: null });
const INBOUND_LAST = thread([letter('m1', 'inbound', '2027-01-05 09:00:00.123456+00')]);
const OUTBOUND_LAST = thread([letter('m1', 'inbound', '2027-01-05 09:00:00+00'), letter('m2', 'outbound', '2027-01-05 10:00:00+00')]);

const row = (newToYou: boolean) => ({
  key: 'gm:a', subject: 'Standing order', orderNumber: null, lastAt: '2027-01-05 09:00:00.123456+00', lastDirection: 'inbound',
  messageCount: 1, waiting: true, newToYou,
});
const state = vi.hoisted(() => ({ thread: null as unknown, marked: false }));

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  render(
    <MemoryRouter initialEntries={['/communications?tab=mail&with=vendor%3Ap2']}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} onAnswer={vi.fn()} />
        <Where />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const at = () => screen.getByTestId('where').textContent ?? '';
const posted = (path: string) => api.post.mock.calls.filter((c) => c[0] === path);
async function openThread() {
  fireEvent.click(await screen.findByText('Standing order'));
  await screen.findByRole('heading', { level: 2 });
}

beforeEach(() => {
  who.role = 'manager';
  state.thread = INBOUND_LAST;
  state.marked = false;
  api.get.mockReset();
  api.post.mockReset();
  api.get.mockImplementation(async (url: string) => {
    const ok: Record<string, unknown> = {
      '/mail/summary': SUMMARY,
      '/communications/letters/sender': {
        address: 'a@b.c', words: null, conversation: { where: 'mudavym', words: 'x' },
        reader: { granted: true, enabled: true, lastReadAt: null, lastError: null },
      },
      '/mail/people': { people: [], next: null, storedKinds: ['vendor'] },
      '/mail/threads': { person: PERSON, threads: [row(state.marked)], next: null },
      '/mail/thread': state.thread,
    };
    if (!(url in ok)) throw new Error(`unexpected GET ${url}`);
    return { data: ok[url] };
  });
  api.post.mockImplementation(async (url: string) => {
    if (url === '/mail/thread/unseen') state.marked = true;
    return { data: {} };
  });
});

describe('the rules', () => {
  it('u is mark as new, and only a thread whose newest letter came in offers it', () => {
    expect(threadKey('u')).toBe('unseen');
    expect(threadKey('U')).toBeNull();
    expect(unseenMarkFor(INBOUND_LAST as never)).toEqual({ key: 'gm:a', with: 'vendor:p2' });
    expect(unseenMarkFor(OUTBOUND_LAST as never)).toBeNull();
    expect(unseenMarkFor({ ...INBOUND_LAST, person: null } as never)).toBeNull();
    expect(unseenMarkFor(null)).toBeNull();
  });
  it('says why it did not take, in the house\'s words', () => {
    expect(unseenFailWords({})).toMatch(/No answer/);
    expect(unseenFailWords({ response: { status: 404 } })).toMatch(/no letter from them/);
    expect(unseenFailWords({ response: { status: 500 } })).toMatch(/nothing changed/);
  });
});

describe('Mark as new', () => {
  it('posts the thread and its person, no time, and goes back to the list with the New chip and focus on the row', async () => {
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    fireEvent.click(await screen.findByTestId('thread-mark-new'));
    await waitFor(() => expect(at()).not.toContain('thread='));
    const call = posted('/mail/thread/unseen')[0];
    expect(call[2]).toEqual({ params: { key: 'gm:a', with: 'vendor:p2' } });
    // The list is read again, so the row says New, and the opened row has focus.
    expect(await screen.findByTestId('new-to-you')).toBeTruthy();
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.getAttribute('data-mail-key')).toBe('gm:a'));
  });

  it('says it took: a quiet "Marked as new." line on the list, none when it failed', async () => {
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    expect(screen.queryByTestId('marked-new-note')).toBeNull();
    fireEvent.click(await screen.findByTestId('thread-mark-new'));
    await waitFor(() => expect(at()).not.toContain('thread='));
    const note = await screen.findByTestId('marked-new-note');
    expect(note.textContent).toBe('Marked as new.');
    expect(note.getAttribute('role')).toBe('status');
  });

  it('is not undone by the page: no mark-as-seen is sent after the mark, back in the list', async () => {
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    fireEvent.click(await screen.findByTestId('thread-mark-new'));
    await waitFor(() => expect(at()).not.toContain('thread='));
    await screen.findByTestId('new-to-you');
    const order = api.post.mock.calls.map((c) => c[0]);
    expect(order[order.length - 1]).toBe('/mail/thread/unseen');
    expect(order.filter((u) => u === '/mail/thread/seen')).toHaveLength(1);
  });

  it('u does the same, and stays the reader\'s while typing, in a dialog or with a modifier', async () => {
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    const field = document.createElement('input');
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: 'u' });
    fireEvent.keyDown(document.body, { key: 'u', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'u', metaKey: true });
    expect(posted('/mail/thread/unseen')).toHaveLength(0);
    field.remove();
    fireEvent.keyDown(document.body, { key: 'u' });
    await waitFor(() => expect(at()).not.toContain('thread='));
    expect(posted('/mail/thread/unseen')).toHaveLength(1);
  });

  it('is the staff\'s too: the mark is personal', async () => {
    who.role = 'staff';
    mount();
    await openThread();
    expect(screen.queryByRole('button', { name: /write a reply/i })).toBeNull();
    fireEvent.click(await screen.findByTestId('thread-mark-new'));
    await waitFor(() => expect(posted('/mail/thread/unseen')).toHaveLength(1));
  });

  it('is not offered on a thread whose newest letter is the house\'s own, and u does nothing there', async () => {
    state.thread = OUTBOUND_LAST;
    mount();
    await openThread();
    expect(screen.queryByTestId('thread-mark-new')).toBeNull();
    // Not the page's key here, so the browser keeps it.
    expect(fireEvent.keyDown(document.body, { key: 'u' })).toBe(true);
    expect(posted('/mail/thread/unseen')).toHaveLength(0);
    expect(at()).toContain('thread=gm%3Aa');
  });

  it('waits for the opening mark: the two would land in either order', async () => {
    let release: () => void = () => {};
    api.post.mockImplementation(async (url: string) => {
      if (url === '/mail/thread/seen') await new Promise<void>((r) => { release = r; });
      return { data: {} };
    });
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    fireEvent.keyDown(document.body, { key: 'u' });
    expect((await screen.findByTestId('thread-mark-new')).hasAttribute('disabled')).toBe(true);
    expect(posted('/mail/thread/unseen')).toHaveLength(0);
    release();
    await waitFor(() => expect((screen.getByTestId('thread-mark-new') as HTMLButtonElement).disabled).toBe(false));
  });

  it('says so when it did not take, and stays on the thread', async () => {
    api.post.mockImplementation(async (url: string) => {
      if (url === '/mail/thread/unseen') throw { response: { status: 404 } };
      return { data: {} };
    });
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    fireEvent.click(await screen.findByTestId('thread-mark-new'));
    expect((await screen.findByTestId('mark-new-failed')).textContent).toMatch(/no letter from them/);
    expect(screen.queryByTestId('marked-new-note')).toBeNull();
    expect(at()).toContain('thread=gm%3Aa');
  });

  it('reads the list again by itself, even when the opening mark did not take', async () => {
    api.post.mockImplementation(async (url: string) => {
      if (url === '/mail/thread/seen') throw { response: { status: 503 } };
      if (url === '/mail/thread/unseen') state.marked = true;
      return { data: {} };
    });
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    await waitFor(() => expect((screen.getByTestId('thread-mark-new') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('thread-mark-new'));
    await waitFor(() => expect(at()).not.toContain('thread='));
    expect(await screen.findByTestId('new-to-you')).toBeTruthy();
  });

  it('adds no animation of its own', async () => {
    mount();
    await openThread();
    const button = await screen.findByTestId('thread-mark-new');
    expect(button.getAttribute('style') ?? '').not.toMatch(/transition|animation/);
    expect(button.className).not.toMatch(/animate|fade|transition/);
  });
});
