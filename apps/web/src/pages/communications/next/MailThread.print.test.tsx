/**
 * Print a thread (r114 mail-r113-8), rendered for real against a stubbed
 * gateway: every letter held prints unfolded (folded ones too), notes never
 * print and the page says so, To and Cc print apart when the gateway told
 * them apart, times are on the house's clock with its zone named, the house is
 * named, earlier pages are read first up to 200 letters, and a failed read
 * prints nothing.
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
import type { MailMessage } from './mail-format';
import { NOTES_LEFT_OUT } from './MailThreadPrint';

const PID = '7b000000-0000-4000-8000-000000000001';
const WITH = `vendor:${PID}`;
const letter = (id: string, at: string, over: Partial<MailMessage> = {}): MailMessage => ({
  id, direction: 'inbound', channel: 'email', text: `words of ${id}`, aiGenerated: false, status: 'RECEIVED',
  sentAt: null, receivedAt: at, createdAt: at, rawDeletedAt: null, door: 'house_mailbox', automatic: false,
  noReplyMarkedAt: null, fromAddress: 'sales@bodega.example', toAddresses: ['house@x.example'], ccAddresses: [], ...over,
});
const page = (messages: MailMessage[], before: string | null, over: Record<string, unknown> = {}) => ({
  key: 'gm:t1', subject: 'Friday order',
  person: { key: WITH, kind: 'vendor', providerId: PID, name: 'Bodega Álvaro' },
  order: null, messages, before, waiting: false, notNow: null,
  notes: [{ id: 'n1', body: 'SECRET HOUSE NOTE', createdAt: '2026-11-06T09:30:00Z', writtenBy: { id: 'u1', name: 'Ayşe' }, mine: false }],
  notesRead: true, ...over,
});
let pages: Record<string, () => unknown>;
const print = vi.fn();

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[`/communications?with=${encodeURIComponent(WITH)}&thread=gm%3At1`]}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} onAnswer={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const root = () => document.querySelector('[data-testid="mail-print-root"]') as HTMLElement | null;
const clickPrint = async () => {
  fireEvent.click(await screen.findByTestId('thread-more'));
  fireEvent.click(await screen.findByRole('button', { name: 'Print' }));
};

beforeEach(() => {
  auth.current = {
    user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'manager',
    availableRestaurants: [{ id: 'r1', name: 'Meyhane Kadıköy', city: null, chain_id: null, chain_name: null }],
  };
  print.mockReset();
  window.print = print;
  pages = {
    '': () => page([
      letter('a', '2026-11-06T09:00:00Z', { ccAddresses: ['ali@x.example'], toAddresses: ['house@x.example', 'ali@x.example'] }),
      letter('b', '2026-11-06T10:00:00Z', { ccAddresses: null, toAddresses: ['house@x.example', 'ece@x.example'] }),
      letter('c', '2026-11-06T11:00:00Z', { rawDeletedAt: '2026-11-07T00:00:00Z', text: 'Removed under the house mail retention rule.' }),
    ], null),
  };
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    if (url === '/mail/thread') {
      const at = pages[cfg?.params?.before ?? ''];
      if (!at) throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
      return { data: at() };
    }
    if (url === '/mail/summary') return { data: { waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null, doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } }, address: { configured: false, address: null }, zone: { zone: 'Europe/Istanbul', source: 'house' } } };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: ['vendor'] } };
    if (url === '/mail/threads') return { data: { person: { key: WITH, kind: 'vendor', providerId: PID, name: 'Bodega Álvaro' }, threads: [], next: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});
afterEach(() => cleanup());

describe('Print a thread', () => {
  it('prints every letter, folded ones too, with To and Cc apart, the house and its zone, and no notes', async () => {
    mount();
    await screen.findByText('SECRET HOUSE NOTE');
    await clickPrint();
    await waitFor(() => expect(root()).not.toBeNull());
    expect(print).toHaveBeenCalledTimes(1);
    const r = root()!;
    expect(r.querySelectorAll('[data-testid="print-letter"]')).toHaveLength(3);
    expect(r.textContent).toContain('words of a');
    expect(r.textContent).toContain('Meyhane Kadıköy · with Bodega Álvaro');
    expect(r.textContent).toContain('(Europe/Istanbul)');
    // 09:00Z is noon in Istanbul (GMT+3), with the year.
    expect(r.textContent).toMatch(/Nov 6, 2026, 12:00 PM GMT\+3/);
    const [a, b] = Array.from(r.querySelectorAll('[data-testid="print-letter"]')).map((x) => x.textContent ?? '');
    expect(a).toContain('To: house@x.example');
    expect(a).toContain('Cc: ali@x.example');
    expect(a).not.toContain('To: house@x.example, ali@x.example');
    expect(b).toContain('To and Cc: house@x.example, ece@x.example');
    expect(r.textContent).toContain('Its words were deleted');
    expect(r.textContent).not.toContain('SECRET HOUSE NOTE');
    expect(r.textContent).toContain(NOTES_LEFT_OUT);
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(root()).toBeNull();
  });

  it('reads the earlier pages first, then prints from the first letter', async () => {
    pages = {
      '': () => page([letter('new', '2026-11-06T11:00:00Z')], 'c1'),
      c1: () => page([letter('old', '2026-11-05T11:00:00Z')], null, { notes: [] }),
    };
    mount();
    await clickPrint();
    await waitFor(() => expect(root()).not.toBeNull());
    const texts = Array.from(root()!.querySelectorAll('[data-testid="print-letter"]')).map((x) => x.textContent ?? '');
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain('words of old');
    expect(root()!.textContent).not.toContain('earlier letters are not');
  });

  it('stops at the newest 200 letters and says so', async () => {
    const many = (p: string, n: number, day: string) => Array.from({ length: n }, (_, i) => letter(`${p}${i}`, `${day}T${String(10 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z`));
    const third = vi.fn(() => page(many('z', 5, '2026-11-01'), null));
    pages = {
      '': () => page(many('n', 150, '2026-11-06'), 'c1'),
      c1: () => page(many('m', 100, '2026-11-05'), 'c2', { notes: [] }),
      c2: third,
    };
    mount();
    await clickPrint();
    await waitFor(() => expect(root()).not.toBeNull());
    const r = root()!;
    expect(r.querySelectorAll('[data-testid="print-letter"]')).toHaveLength(200);
    expect(r.textContent).toContain('The 200 newest letters are printed; earlier letters are not.');
    expect(r.textContent).not.toContain('words of m49');
    expect(r.textContent).toContain('words of m50');
    expect(third).not.toHaveBeenCalled();
  });

  it('prints nothing when an earlier page cannot be read, and says so', async () => {
    pages = { '': () => page([letter('new', '2026-11-06T11:00:00Z')], 'gone') };
    mount();
    await clickPrint();
    expect(await screen.findByText('The earlier letters could not be read, so nothing was printed. Try again.')).toBeTruthy();
    expect(root()).toBeNull();
    expect(print).not.toHaveBeenCalled();
  });

  it('keeps the 44 px touch floor on a phone and under a coarse pointer', async () => {
    pages = { '': () => page([letter('new', '2026-11-06T11:00:00Z')], null) };
    mount();
    fireEvent.click(await screen.findByTestId('thread-more'));
    const b = await screen.findByRole('button', { name: 'Print' });
    expect(b.className).toContain('max-md:min-h-[44px]');
    expect(b.className).toContain('[@media(pointer:coarse)]:min-h-[44px]');
  });
});
