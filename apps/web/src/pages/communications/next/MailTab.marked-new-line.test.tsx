/**
 * r112 mail-r112-g8: "Mark as new" says it took, by name. The threads list shows
 * "Marked as new: <title>" in a polite live region in its fixed-height status
 * slot until the next view change, and the row takes .mail-arrive once. Under
 * reduced motion nothing animates and the words stay. A failed mark says
 * nothing here: its own alert stays on the thread.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAIL_MOTION_CSS } from './mail-motion';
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

const slot = () => screen.getByTestId('mail-announce');
const markNew = async () => {
  mount();
  await openThread();
  await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
  fireEvent.click(await screen.findByTestId('thread-mark-new'));
  await waitFor(() => expect(at()).not.toContain('thread='));
};

describe('Marked as new, said on the list', () => {
  it('the slot is a polite live region that is there, empty, before anything is said', async () => {
    mount();
    await screen.findByText('Standing order');
    expect(slot().getAttribute('aria-live')).toBe('polite');
    expect(slot().textContent).toBe('');
    expect(slot().getAttribute('style')).toMatch(/min-height:\s*18px/);
  });

  it('names the thread: "Marked as new: Standing order"', async () => {
    await markNew();
    await waitFor(() => expect(slot().textContent).toBe('Marked as new: Standing order'));
  });

  it('the row takes .mail-arrive once: not before, not after its ink step, not on its neighbours', async () => {
    await markNew();
    const rows = await screen.findAllByTestId('mail-thread-row');
    expect(rows[0].className).toContain('mail-arrive');
    await waitFor(() => expect(screen.getAllByTestId('mail-thread-row')[0].className).not.toContain('mail-arrive'), { timeout: 2000 });
    // The words stay after the row has settled.
    expect(slot().textContent).toBe('Marked as new: Standing order');
  });

  it('goes at the next view change: open the thread, come back, and the slot is empty again', async () => {
    await markNew();
    await waitFor(() => expect(slot().textContent).toMatch(/Marked as new/));
    fireEvent.click(await screen.findByText('Standing order'));
    await screen.findByRole('heading', { level: 2 });
    fireEvent.click(screen.getByRole('button', { name: /Back to their threads/ }));
    await waitFor(() => expect(at()).not.toContain('thread='));
    await screen.findByText('Standing order');
    expect(slot().textContent).toBe('');
    expect(screen.getAllByTestId('mail-thread-row')[0].className).not.toContain('mail-arrive');
  });

  it('a plain Back says nothing and animates nothing', async () => {
    mount();
    await openThread();
    fireEvent.click(screen.getByRole('button', { name: /Back to their threads/ }));
    await waitFor(() => expect(at()).not.toContain('thread='));
    expect(slot().textContent).toBe('');
    expect(screen.getAllByTestId('mail-thread-row')[0].className).not.toContain('mail-arrive');
  });

  it('a mark that did not take says nothing on the list and keeps the thread', async () => {
    api.post.mockImplementation(async (url: string) => {
      if (url === '/mail/thread/unseen') throw { response: { status: 404 } };
      return { data: {} };
    });
    mount();
    await openThread();
    await waitFor(() => expect(posted('/mail/thread/seen')).toHaveLength(1));
    fireEvent.click(await screen.findByTestId('thread-mark-new'));
    await screen.findByTestId('mark-new-failed');
    expect(slot().textContent).toBe('');
    expect(at()).toContain('thread=');
  });

  it('under reduced motion .mail-arrive is switched off, so the words are all there is', () => {
    const reduced = MAIL_MOTION_CSS.slice(MAIL_MOTION_CSS.indexOf('prefers-reduced-motion'));
    expect(reduced).toMatch(/\.mail-arrive[^}]*animation:\s*none/);
    expect(MAIL_MOTION_CSS).toMatch(/\.mail-arrive\s*\{[^}]*mail-fade-in[^}]*mail-ink-step/);
  });
});
