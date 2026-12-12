/**
 * A person's thread rows (r114 mail-r113-3): a subject-less thread is named by
 * its first letter's words with a quiet "no subject line", as its header is; a
 * thread the house has only notes on says so instead of "Only automatic mail".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'owner', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'owner' }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import { NOTES_ONLY_TITLE, NOTES_ONLY_WORDS } from './mail-format';

const SUMMARY = {
  waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
  doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
  address: { configured: false, address: null },
};
const row = (over: Record<string, unknown>) => ({
  key: 'gm:x', subject: null, messageCount: 1, letterCount: 1, lastAt: '2026-11-06T09:00:00Z', lastDirection: 'inbound',
  waiting: false, orderId: null, orderNumber: null, newToYou: false, ...over,
});

beforeEach(() => {
  api.get.mockReset();
  api.get.mockImplementation(async (url: string) => {
    const routes: Record<string, () => unknown> = {
      '/mail/summary': () => SUMMARY,
      '/communications/letters/sender': () => ({ address: null, words: null }),
      '/mail/people': () => ({ people: [], next: null, storedKinds: ['vendor'] }),
      '/mail/threads': () => ({
        person: { key: 'vendor:p1', kind: 'vendor', providerId: 'p1', name: 'Bodega' },
        threads: [
          row({ key: 'gm:n', notesOnly: true, messageCount: 0, letterCount: 0, lastDirection: null, firstWords: null }),
          row({ key: 'gm:w', firstWords: 'Hello there friend, can you bring lemons' }),
          row({ key: 'gm:s', subject: 'Order 12', firstWords: null }),
          row({ key: 'gm:o' }),
        ],
        next: null,
      }),
    };
    const h = routes[url];
    if (!h) throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
    return { data: h() };
  });
});

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/communications?tab=mail&with=vendor%3Ap1']}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('thread rows name a subject-less thread and a note-only one', () => {
  it('first words with a quiet "no subject line"; a subject as it is; an older gateway falls back to the person', async () => {
    mount();
    const rows = await screen.findAllByTestId('mail-thread-row');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent('Hello there friend, can you bring lemons');
    expect(within(rows[1]).getByTestId('thread-row-no-subject')).toHaveTextContent('no subject line');
    expect(rows[2]).toHaveTextContent('Order 12');
    expect(within(rows[2]).queryByTestId('thread-row-no-subject')).toBeNull();
    expect(rows[3]).toHaveTextContent('A letter from Bodega, with no subject line');
    expect(within(rows[3]).queryByTestId('thread-row-no-subject')).toBeNull();
  });

  it('a note-only thread says it holds the house’s notes, never "Only automatic mail"', async () => {
    mount();
    const rows = await screen.findAllByTestId('mail-thread-row');
    expect(within(rows[0]).getByTestId('mail-thread-count')).toHaveTextContent(NOTES_ONLY_WORDS);
    expect(rows[0]).not.toHaveTextContent('Only automatic mail');
    // Line one claims no letter either: not "A letter from X, with no subject line".
    expect(rows[0]).toHaveTextContent(NOTES_ONLY_TITLE);
    expect(rows[0]).not.toHaveTextContent('A letter from');
    expect(within(rows[1]).getByTestId('mail-thread-count')).not.toHaveTextContent(NOTES_ONLY_WORDS);
  });
});
