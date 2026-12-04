/**
 * r111 mail-gap g6: `?tab=mail&with=vendor:<id>&order=<id>` (the way in from an order's answers).
 * Once the person's threads are read, the thread that names that order opens, in place of the person
 * page (replacing the address, so Back does not step through the hop); with none, the person page
 * stays and the stray `order=` goes. A failed read keeps the address so "Try again" can still lead to
 * the thread. A `thread=` already named wins, and an `order=` with no person has nothing to look in.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'manager' }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import { mailKeys } from './useMailData';

const SUMMARY = {
  waitingPeople: 1, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: true, address: 'a@b.c' },
};
const PERSON = { key: 'vendor:p2', kind: 'vendor', name: 'Vendor 2', providerId: 'p2' };
const row = (key: string, subject: string, orderId: string | null) => ({
  key, subject, orderId, orderNumber: orderId ? `N-${orderId}` : null, lastAt: '2026-11-06T09:00:00Z',
  lastDirection: 'inbound', messageCount: 1, waiting: false,
});
const THREADS = [row('gm:new', 'Newest on o-7', 'o-7'), row('gm:other', 'Another order', 'o-8'), row('gm:old', 'Older on o-7', 'o-7'), row('gm:none', 'No order', null)];
const THREAD = (key: string) => ({
  key, subject: 'Opened', person: PERSON, order: null, before: null,
  messages: [{
    id: 'm1', direction: 'inbound', channel: 'email', text: 'Six cases.', aiGenerated: false, status: 'DELIVERED',
    sentAt: null, receivedAt: '2026-11-01T09:00:00Z', createdAt: '2026-11-01T09:00:00Z', rawDeletedAt: null, door: 'house_mailbox',
  }],
});

const read = vi.hoisted(() => ({ threads: 'ok' as 'ok' | 'fail' | 'slow', release: () => {} }));
function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
function Back() {
  const go = useNavigate();
  return <button type="button" data-testid="history-back" onClick={() => go(-1)}>history back</button>;
}
function mount(at: string, held?: unknown) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (held) qc.setQueryData(mailKeys.threads('r1', 'vendor:p2'), held, { updatedAt: 0 });
  render(
    <MemoryRouter initialEntries={['/orders', at]} initialIndex={1}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} onAnswer={vi.fn()} />
        <Where />
        <Back />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const at = () => screen.getByTestId('where').textContent ?? '';

beforeEach(() => {
  read.threads = 'ok';
  api.get.mockReset();
  api.post.mockReset();
  api.post.mockResolvedValue({ data: {} });
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    if (url === '/mail/threads') {
      if (read.threads === 'fail') throw { response: { status: 500 } };
      return { data: { person: PERSON, threads: THREADS, next: null } };
    }
    const ok: Record<string, unknown> = {
      '/mail/summary': SUMMARY,
      '/communications/letters/sender': {
        address: 'a@b.c', words: null, conversation: { where: 'mudavym', words: 'x' },
        reader: { granted: true, enabled: true, lastReadAt: null, lastError: null },
      },
      '/mail/people': { people: [], next: null, storedKinds: ['vendor'] },
      '/mail/thread': THREAD(cfg?.params?.key ?? 'gm:x'),
    };
    if (!(url in ok)) throw new Error(`unexpected GET ${url}`);
    return { data: ok[url] };
  });
});

describe('order= in the Mail address', () => {
  it('opens the newest thread that names the order, and the address says so, order= gone', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap2&order=o-7');
    await waitFor(() => expect(at()).toContain('thread=gm%3Anew'));
    expect(at()).not.toContain('order=');
    expect(at()).toContain('with=vendor%3Ap2');
    await screen.findByRole('heading', { level: 2 });
  });

  it('replaces the address: Back from the thread is the person page, not the order hop', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap2&order=o-7');
    await waitFor(() => expect(at()).toContain('thread=gm%3Anew'));
    fireEvent.click(await screen.findByRole('button', { name: /back to their threads/i }));
    await waitFor(() => expect(at()).not.toContain('thread='));
    expect(at()).toContain('with=vendor%3Ap2');
    expect(at()).not.toContain('order=');
  });

  it('replaces the address in the history too: the browser\'s back leaves Mail, not the hop', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap2&order=o-7');
    await waitFor(() => expect(at()).toContain('thread=gm%3Anew'));
    fireEvent.click(screen.getByTestId('history-back'));
    await waitFor(() => expect(at()).toBe('/orders'));
  });

  it('waits for a settled read: a held list older than the order\'s letters does not decide', async () => {
    const stale = { pages: [{ person: PERSON, threads: [row('gm:old', 'Older', null)], next: null }], pageParams: [null] };
    mount('/communications?tab=mail&with=vendor%3Ap2&order=o-7', stale);
    await waitFor(() => expect(at()).toContain('thread=gm%3Anew'));
  });

  it('with no thread for the order, the person page stays and order= goes', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap2&order=o-404');
    await waitFor(() => expect(at()).not.toContain('order='));
    expect(at()).toContain('with=vendor%3Ap2');
    expect(at()).not.toContain('thread=');
    expect(await screen.findByText('Another order')).toBeTruthy();
  });

  it('a thread already named wins, and order= is dropped', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap2&thread=gm%3Aother&order=o-7');
    await waitFor(() => expect(at()).not.toContain('order='));
    expect(at()).toContain('thread=gm%3Aother');
  });

  it('with no person there is nothing to look in: order= goes, the list stays', async () => {
    mount('/communications?tab=mail&order=o-7');
    await waitFor(() => expect(at()).not.toContain('order='));
    expect(at()).not.toContain('thread=');
    expect(api.get.mock.calls.some((c) => c[0] === '/mail/threads')).toBe(false);
  });

  it('a failed read keeps the address, says so, and does not guess a thread', async () => {
    read.threads = 'fail';
    mount('/communications?tab=mail&with=vendor%3Ap2&order=o-7');
    expect(await screen.findByTestId('threads-unread')).toBeTruthy();
    expect(at()).toContain('order=o-7');
    expect(at()).not.toContain('thread=');
  });

  it('after Try again succeeds, the thread opens', async () => {
    read.threads = 'fail';
    mount('/communications?tab=mail&with=vendor%3Ap2&order=o-7');
    await screen.findByTestId('threads-unread');
    read.threads = 'ok';
    fireEvent.click(await screen.findByTestId('threads-read-again'));
    await waitFor(() => expect(at()).toContain('thread=gm%3Anew'));
  });

  it('an address with no order= is left exactly as it is', async () => {
    mount('/communications?tab=mail&with=vendor%3Ap2');
    expect(await screen.findByText('Another order')).toBeTruthy();
    expect(at()).toBe('/communications?tab=mail&with=vendor%3Ap2');
  });
});
