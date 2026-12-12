/**
 * r115 mail-r115-4 (web half of r114 g1): search that lands on its words, on the person page.
 * The term lives in ?q= (replaced as it changes, removed by Clear); the threads read sends q;
 * threads that hold the words lead the list and the list reads on until every hit is in;
 * an unread hit list says so (ADR 0020); the chip narrows to the hits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const SUMMARY = {
  waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: false, address: null }, zone: { zone: 'Europe/Istanbul', source: 'house' },
};
const PERSON = { key: 'vendor:p1', kind: 'vendor', providerId: 'p1', name: 'Bodega' };
const row = (key: string, over: Record<string, unknown> = {}) => ({
  key, subject: `Subject ${key}`, messageCount: 1, letterCount: 1, lastAt: '2026-11-06T09:00:00Z', lastDirection: 'inbound',
  waiting: false, orderId: null, orderNumber: null, newToYou: false, ...over,
});
let threadsReply: (cfg: { params?: Record<string, string> }) => unknown;
const seen: Array<Record<string, string>> = [];

function Where() {
  const l = useLocation();
  return <span data-testid="where">{l.search}</span>;
}
function mount(search: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[`/communications?tab=mail${search}`]}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
        <Where />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const keys = () => screen.getAllByTestId('mail-thread-row').map((r) => r.getAttribute('data-mail-key'));

beforeEach(() => {
  seen.length = 0;
  auth.current = { user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'manager' };
  threadsReply = () => ({ person: PERSON, threads: [], next: null });
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    if (url === '/mail/summary') return { data: SUMMARY };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: ['vendor'] } };
    if (url === '/mail/threads') {
      seen.push(cfg?.params ?? {});
      return { data: threadsReply(cfg ?? {}) };
    }
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});
afterEach(() => cleanup());

describe('the person page with a search term', () => {
  it('sends q, puts hit threads first and reads on until every hit is held', async () => {
    threadsReply = (cfg) =>
      cfg.params?.after
        ? { person: PERSON, threads: [row('gm:c', { hit: true }), row('gm:d')], hits: ['gm:b', 'gm:c'], next: null }
        : { person: PERSON, threads: [row('gm:a'), row('gm:b', { hit: true })], hits: ['gm:b', 'gm:c'], next: 'cursor-1' };
    mount('&with=vendor%3Ap1&q=lemons');
    await waitFor(() => expect(keys()).toEqual(['gm:b', 'gm:c', 'gm:a', 'gm:d']));
    expect(seen[0]).toMatchObject({ with: 'vendor:p1', q: 'lemons' });
    expect(seen.some((p) => p.after === 'cursor-1' && p.q === 'lemons')).toBe(true);
    const rows = screen.getAllByTestId('mail-thread-row');
    expect(within(rows[0]!).getByTestId('thread-row-hit')).toBeInTheDocument();
    expect(within(rows[2]!).queryByTestId('thread-row-hit')).toBeNull();
  });

  it('says so when which threads hold the words could not be read, and does not order or filter', async () => {
    threadsReply = () => ({ person: PERSON, threads: [row('gm:a'), row('gm:b')], hits: null, next: null });
    mount('&with=vendor%3Ap1&q=lemons');
    expect(await screen.findByTestId('threads-hits-unread')).toHaveTextContent('Which threads hold the words could not be read.');
    expect(keys()).toEqual(['gm:a', 'gm:b']);
    expect(screen.queryByRole('button', { name: 'Only threads with the words' })).toBeNull();
    expect(screen.queryByTestId('threads-no-hits')).toBeNull();
  });

  it('the chip keeps only the hits', async () => {
    threadsReply = () => ({ person: PERSON, threads: [row('gm:a'), row('gm:b', { hit: true })], hits: ['gm:b'], next: null });
    mount('&with=vendor%3Ap1&q=lemons');
    const chip = await screen.findByRole('button', { name: 'Only threads with the words' });
    expect(keys()).toEqual(['gm:b', 'gm:a']);
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(keys()).toEqual(['gm:b']);
  });

  it('a search no thread holds says so', async () => {
    threadsReply = () => ({ person: PERSON, threads: [row('gm:a')], hits: [], next: null });
    mount('&with=vendor%3Ap1&q=lemons');
    expect(await screen.findByTestId('threads-no-hits')).toHaveTextContent('No thread with this person holds those words.');
  });

  it('with no term the read sends no q and shows no search line', async () => {
    threadsReply = () => ({ person: PERSON, threads: [row('gm:a')], next: null });
    mount('&with=vendor%3Ap1');
    await screen.findByTestId('mail-thread-row');
    expect(seen[0]).not.toHaveProperty('q');
    expect(screen.queryByTestId('threads-search-line')).toBeNull();
  });

  it('Clear takes q out of the address', async () => {
    threadsReply = () => ({ person: PERSON, threads: [row('gm:a')], hits: [], next: null });
    mount('&with=vendor%3Ap1&q=lemons');
    expect(screen.getByTestId('where').textContent).toContain('q=lemons');
    fireEvent.click(await screen.findByTestId('threads-search-clear'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).not.toContain('q='));
    expect(screen.getByTestId('where').textContent).toContain('with=vendor');
  });
});

describe('the search box and the address', () => {
  it('a typed term lands in ?q= by replace, and Clear removes it', async () => {
    mount('');
    const box = await screen.findByTestId('mail-search');
    fireEvent.change(box, { target: { value: 'lemons' } });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('q=lemons'), { timeout: 2000 });
    fireEvent.click(screen.getByTestId('search-clear'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).not.toContain('q='));
  });

  it('a held ?q= fills the box on a fresh load', async () => {
    mount('&q=lemons');
    expect(await screen.findByTestId('mail-search')).toHaveValue('lemons');
  });
});
