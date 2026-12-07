/**
 * r112 mail-gap g2: who in the house has seen this thread, one line under the title for an owner or
 * a manager. Staff see no line. The slot holds 18 px from first paint (0 CLS); words drawn at first
 * paint do not animate, later ones take mail-fade-in; nothing under reduced motion. The gateway rule
 * (current owners and managers only, the reader left out) is proved in mail.seen-by.spec.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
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
  automatic: false,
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
    // Until the gateway serves the intake record, the route is simply not there.
    '/communications/letters/intake': () => {
      throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
    },
  };
  api.post.mockReset();
  api.get.mockReset();
  api.get.mockImplementation(async (url: string, cfg?: { params?: Record<string, string> }) => {
    const h = routes[url];
    if (!h) throw new Error(`unexpected GET ${url}`);
    return { data: h(cfg?.params ?? {}) };
  });
});

import { SeenByLine, seenByWords } from './SeenByLine';
import { MAIL_MOTION_CSS } from './mail-motion';

const AYSE = { name: 'Ayşe', at: new Date().toISOString(), current: true };
const MEHMET = { name: 'Mehmet', at: '2026-11-01T09:00:00Z', current: false };

describe('who in the house has seen this thread', () => {
  it('names them under the title for a manager, with a time or "before the newest letter"', async () => {
    routes['/mail/thread'] = () => ({ ...THREAD, seenBy: [AYSE, MEHMET] });
    mount('/communications?thread=gm%3Aabc');
    const line = await screen.findByTestId('thread-seen-by');
    expect(line.textContent).toMatch(/^Seen by Ayşe \S+ · Mehmet, before the newest letter$/);
    expect(line).toHaveStyle({ minHeight: '18px' });
    // There at first paint: part of the page, not news.
    expect(line.querySelector('.mail-fade-in')).toBeNull();
  });

  it('prints when they saw it, and no time at all when the gateway did not say (B5 post-sync walk)', () => {
    expect(seenByWords([{ name: 'Ayşe', at: null, current: true }])).toBe('Seen by Ayşe');
    const at = new Date().toISOString();
    expect(seenByWords([{ name: 'Ayşe', at, current: true }])).toMatch(/^Seen by Ayşe \S+/);
  });

  it('says no one else has opened it, or that it could not be read, never the same', async () => {
    routes['/mail/thread'] = () => ({ ...THREAD, seenBy: [] });
    mount('/communications?thread=gm%3Aabc');
    expect(await screen.findByTestId('thread-seen-by')).toHaveTextContent('No one else has opened this yet.');
    expect(seenByWords(null)).toBe('Who else has seen this could not be read.');
  });

  it('shows staff no line at all', async () => {
    auth.current = { user: { role: 'staff', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'staff' };
    routes['/mail/thread'] = () => ({ ...THREAD, seenBy: [] });
    mount('/communications?thread=gm%3Aabc');
    await screen.findByText('Standing order');
    expect(screen.queryByTestId('thread-seen-by')).toBeNull();
  });

  it('holds the slot before the gateway says anything, and words that come later fade in', () => {
    const { rerender } = render(<SeenByLine seenBy={undefined} />);
    expect(screen.getByTestId('thread-seen-by')).toHaveStyle({ minHeight: '18px' });
    expect(screen.getByTestId('thread-seen-by').textContent).toBe('');
    rerender(<SeenByLine seenBy={[MEHMET]} />);
    expect(screen.getByTestId('thread-seen-by').querySelector('.mail-fade-in')).not.toBeNull();
    expect(MAIL_MOTION_CSS).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.mail-fade-in[^}]*animation: none/);
  });
});
