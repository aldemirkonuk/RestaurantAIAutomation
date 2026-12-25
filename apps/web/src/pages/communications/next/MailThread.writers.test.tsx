/**
 * "Mia is writing a reply" in a Mail thread (r114 mail-gap g3, web r115),
 * rendered for real against a stubbed gateway. Who counts as writing is SQL and
 * the gateway's (#3173 / #3207 specs); this pins what the screen asks and says:
 * owners and managers only, a failed read is "not known", never "nobody",
 * never the vendor section's "Who is writing", and nothing moves.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const thread = {
  key: 'gm:t1',
  subject: 'Friday order',
  person: { key: 'vendor:p1', kind: 'vendor', name: 'Bodega Álvaro' },
  order: null,
  messages: [
    {
      id: 'v1', direction: 'inbound', channel: 'email', text: 'A letter.', aiGenerated: false, status: 'RECEIVED',
      sentAt: null, receivedAt: '2026-11-06T09:00:00Z', createdAt: '2026-11-06T09:00:00Z', rawDeletedAt: null,
      door: 'house_mailbox', automatic: false, noReplyMarkedAt: null,
    },
  ],
  before: null,
  waiting: true,
};

let writing: () => Promise<{ data: unknown }>;
let reduced = false;

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/communications?thread=gm%3At1']}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const as = (role: string) => {
  auth.current = { user: { role, restaurantId: 'r1', userId: 'u-me' }, activeRestaurantId: 'r1', activeRole: role };
};
const writingReads = () => api.get.mock.calls.filter(([u]) => u === '/mail/thread/writing');

beforeEach(() => {
  as('manager');
  reduced = false;
  writing = async () => ({ data: { writers: [{ name: 'Mia', since: '2026-12-11T10:00:00Z' }] } });
  window.matchMedia = ((q: string) => ({
    matches: reduced && q.includes('reduce'),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  api.get.mockReset();
  api.post.mockReset();
  api.delete.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/thread') return { data: thread };
    if (url === '/mail/thread/writing') return writing();
    if (url === '/mail/summary') return { data: { waitingPeople: 1, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null, doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } }, address: { configured: false, address: null } } };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: [] } };
    if (url === '/mail/threads') return { data: { person: null, threads: [], next: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});

describe('is writing a reply, in the thread', () => {
  it('a manager reads who else writes on this thread and person, and sees their name', async () => {
    mount();
    const line = await screen.findByTestId('thread-writers');
    expect(line).toHaveTextContent('Mia is writing a reply.');
    expect(writingReads()[0]?.[1]).toEqual({ params: { key: 'gm:t1', with: 'vendor:p1' } });
    expect(screen.queryByRole('region', { name: 'Who is writing' })).toBeNull();
    expect(api.post).not.toHaveBeenCalledWith('/mail/thread/writing', expect.anything());
  });

  it('two at once are named together', async () => {
    writing = async () => ({ data: { writers: [{ name: 'Mia', since: 'x' }, { name: 'Ali', since: 'y' }] } });
    mount();
    expect(await screen.findByTestId('thread-writers')).toHaveTextContent('Mia and Ali are writing a reply.');
  });

  it('nobody else writing: no line at all', async () => {
    writing = async () => ({ data: { writers: [] } });
    mount();
    await screen.findByText(/A letter\./);
    await waitFor(() => expect(writingReads().length).toBeGreaterThan(0));
    expect(screen.queryByTestId('thread-writers')).toBeNull();
    expect(screen.queryByTestId('thread-writers-unknown')).toBeNull();
  });

  it('writers: null says "not known", never an empty, reassuring thread', async () => {
    writing = async () => ({ data: { writers: null } });
    mount();
    expect(await screen.findByTestId('thread-writers-unknown')).toHaveTextContent(/not known/);
    expect(screen.queryByTestId('thread-writers')).toBeNull();
  });

  it('a failed read is "not known" too', async () => {
    writing = async () => {
      throw Object.assign(new Error('down'), { response: { status: 503 } });
    };
    mount();
    expect(await screen.findByTestId('thread-writers-unknown')).toBeInTheDocument();
  });

  it('staff never ask and never see a name', async () => {
    as('staff');
    mount();
    await screen.findByText(/A letter\./);
    expect(writingReads()).toHaveLength(0);
    expect(screen.queryByTestId('thread-writers')).toBeNull();
    expect(screen.queryByText(/Mia/)).toBeNull();
  });

  it('under reduced motion the line simply shows, with no animation', async () => {
    reduced = true;
    mount();
    const line = await screen.findByTestId('thread-writers');
    expect(line.className).toBe('');
    expect(line.getAttribute('style') ?? '').not.toMatch(/animation|transition/);
  });
});
