/**
 * Who has a Mail thread, in the thread (r111 mail-gap g2; web r112 mail-fix),
 * rendered for real against a stubbed gateway. The take, the take-over, the
 * give and the let-go are decided by the gateway (mail.hold*.spec.ts) and the
 * holder row by SQL (20290110100000 test); this pins what the screen sends and
 * says: the holder it was shown goes back as `expect`, staff see the name only,
 * and a 409 names who has it now.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';
import type { MailHeldBy } from './mail-format';

const ME = 'u-me';
const AYSE: MailHeldBy = { name: 'Ayşe', mine: false, at: '2026-12-01T09:00:00Z', by: 'u-ayse' };
const MINE: MailHeldBy = { name: 'Deniz', mine: true, at: '2026-12-01T09:00:00Z', by: ME };

const thread = (heldBy: MailHeldBy | null | undefined) => ({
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
  ...(heldBy === undefined ? {} : { heldBy }),
});

let heldNow: MailHeldBy | null | undefined;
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
  auth.current = { user: { role, restaurantId: 'r1', userId: ME }, activeRestaurantId: 'r1', activeRole: role };
};

beforeEach(() => {
  as('manager');
  heldNow = null;
  reduced = false;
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
    if (url === '/mail/thread') return { data: thread(heldNow) };
    if (url === '/mail/thread/hold/people')
      return { data: [{ userId: 'u-ayse', name: 'Ayşe' }, { userId: ME, name: 'Deniz' }, { userId: 'u-selin', name: 'Selin' }] };
    if (url === '/mail/summary') return { data: { waitingPeople: 1, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null, doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } }, address: { configured: false, address: null } } };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: [] } };
    if (url === '/mail/threads') return { data: { person: null, threads: [], next: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});

const threadReads = () => api.get.mock.calls.filter(([u]) => u === '/mail/thread').length;
const holdArea = async () => screen.findByTestId('thread-hold');

describe('who has a Mail thread, in the thread', () => {
  it('nobody has it: a manager can take it, and the thread is read again', async () => {
    api.post.mockResolvedValue({ data: { key: 'gm:t1', with: 'vendor:p1', heldBy: MINE } });
    mount();
    const area = await holdArea();
    expect(within(area).queryByTestId('thread-held-by')).toBeNull();
    expect(within(area).queryByTestId('thread-let-go')).toBeNull();
    expect(within(area).queryByTestId('thread-take-over')).toBeNull();
    const before = threadReads();
    fireEvent.click(within(area).getByTestId('thread-take'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/mail/thread/hold', { key: 'gm:t1', with: 'vendor:p1' }));
    await waitFor(() => expect(threadReads()).toBeGreaterThan(before));
  });

  it('someone else has it: their name shows, and a take-over names them as the holder it saw', async () => {
    heldNow = AYSE;
    api.post.mockResolvedValue({ data: { key: 'gm:t1', with: 'vendor:p1', heldBy: MINE } });
    mount();
    expect(await screen.findByTestId('thread-held-by')).toHaveTextContent('Ayşe has it');
    expect(screen.queryByTestId('thread-take')).toBeNull();
    expect(screen.queryByTestId('thread-let-go')).toBeNull();
    fireEvent.click(screen.getByTestId('thread-take-over'));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/mail/thread/hold', { key: 'gm:t1', with: 'vendor:p1', takeOver: true, expect: 'u-ayse' }),
    );
  });

  it('I have it: "You have it", and letting it go names me as the holder', async () => {
    heldNow = MINE;
    api.delete.mockResolvedValue({ data: { key: 'gm:t1', with: 'vendor:p1', heldBy: null } });
    mount();
    expect(await screen.findByTestId('thread-held-by')).toHaveTextContent('You have it');
    expect(screen.queryByTestId('thread-take-over')).toBeNull();
    fireEvent.click(screen.getByTestId('thread-let-go'));
    await waitFor(() =>
      expect(api.delete).toHaveBeenCalledWith('/mail/thread/hold', { params: { key: 'gm:t1', with: 'vendor:p1', expect: ME } }),
    );
  });

  it('"Give to…" lists the owners and managers but the holder, gives with the holder it saw, and Escape closes', async () => {
    heldNow = AYSE;
    api.post.mockResolvedValue({ data: { key: 'gm:t1', with: 'vendor:p1', heldBy: { ...AYSE, name: 'Selin', by: 'u-selin' } } });
    mount();
    const give = await screen.findByTestId('thread-give');
    expect(api.get.mock.calls.some(([u]) => u === '/mail/thread/hold/people')).toBe(false);
    fireEvent.click(give);
    const list = await screen.findByRole('list', { name: 'Give this thread to' });
    const names = within(list).getAllByTestId('thread-give-to').map((b) => b.textContent);
    expect(names).toEqual(['Deniz', 'Selin']);
    await waitFor(() => expect(document.activeElement).toBe(within(list).getAllByTestId('thread-give-to')[0]));
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByRole('list', { name: 'Give this thread to' })).toBeNull();
    expect(document.activeElement).toBe(give);
    expect(api.post.mock.calls.filter(([u]) => u === '/mail/thread/hold')).toHaveLength(0);

    fireEvent.click(give);
    fireEvent.click(within(await screen.findByRole('list', { name: 'Give this thread to' })).getByText('Selin'));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/mail/thread/hold', { key: 'gm:t1', with: 'vendor:p1', to: 'u-selin', takeOver: true, expect: 'u-ayse' }),
    );
  });

  it('giving a thread nobody has sends no take-over', async () => {
    api.post.mockResolvedValue({ data: { key: 'gm:t1', with: 'vendor:p1', heldBy: AYSE } });
    mount();
    fireEvent.click(await screen.findByTestId('thread-give'));
    fireEvent.click(within(await screen.findByRole('list', { name: 'Give this thread to' })).getByText('Ayşe'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/mail/thread/hold', { key: 'gm:t1', with: 'vendor:p1', to: 'u-ayse' }));
  });

  it('a take that finds someone has it now says who, and changes nothing', async () => {
    api.post.mockRejectedValue(
      Object.assign(new Error('Conflict'), { response: { status: 409, data: { code: 'HELD_BY_OTHER', name: 'Selin', by: 'u-selin' } } }),
    );
    mount();
    fireEvent.click(await screen.findByTestId('thread-take'));
    expect(await screen.findByTestId('thread-hold-failed')).toHaveTextContent('Selin has it now. Nothing was changed.');
  });

  it.each(['staff', 'waiter', ''])('role %p sees the name only, never an act', async (role) => {
    as(role);
    heldNow = AYSE;
    mount();
    const area = await holdArea();
    expect(within(area).getByTestId('thread-held-by')).toHaveTextContent('Ayşe has it');
    expect(within(area).queryAllByRole('button')).toHaveLength(0);
    expect(api.get.mock.calls.some(([u]) => u === '/mail/thread/hold/people')).toBe(false);
  });

  it('staff see nothing when nobody has it, and nobody sees anything when the holder was not read', async () => {
    as('staff');
    mount();
    await screen.findAllByTestId('mail-letter');
    expect(screen.queryByTestId('thread-hold')).toBeNull();
  });

  it('a holder that could not be read draws nothing, even for a manager', async () => {
    heldNow = undefined;
    mount();
    await screen.findAllByTestId('mail-letter');
    expect(screen.queryByTestId('thread-hold')).toBeNull();
  });

  it('the line fades in (opacity only), and not at all under reduced motion', async () => {
    heldNow = AYSE;
    mount();
    expect(await screen.findByTestId('thread-held-by')).toHaveClass('mail-fade-in');
  });

  it('under reduced motion the line has no animation class', async () => {
    reduced = true;
    heldNow = AYSE;
    mount();
    expect((await screen.findByTestId('thread-held-by')).className).toBe('');
  });
});

describe('where the keyboard is after an act (r112 w-mail walk: it fell to <body>)', () => {
  it('Take it: focus lands on the line that says you have it', async () => {
    api.post.mockImplementation(async () => {
      heldNow = MINE;
      return { data: { key: 'gm:t1', with: 'vendor:p1', heldBy: MINE } };
    });
    mount();
    const take = within(await holdArea()).getByTestId('thread-take');
    take.focus();
    fireEvent.click(take);
    const line = await screen.findByTestId('thread-held-by');
    await waitFor(() => expect(document.activeElement).toBe(line));
  });

  it('Let it go: focus lands on Take it, the button that is there now', async () => {
    heldNow = MINE;
    api.delete.mockImplementation(async () => {
      heldNow = null;
      return { data: { key: 'gm:t1', with: 'vendor:p1', heldBy: null } };
    });
    mount();
    await screen.findByTestId('thread-held-by');
    const letGo = screen.getByTestId('thread-let-go');
    letGo.focus();
    fireEvent.click(letGo);
    const take = await screen.findByTestId('thread-take');
    await waitFor(() => expect(document.activeElement).toBe(take));
  });

  it('Give to a person: focus lands on the line that names them', async () => {
    heldNow = MINE;
    const SELIN: MailHeldBy = { name: 'Selin', mine: false, at: '2026-12-01T10:00:00Z', by: 'u-selin' };
    api.post.mockImplementation(async () => {
      heldNow = SELIN;
      return { data: { key: 'gm:t1', with: 'vendor:p1', heldBy: SELIN } };
    });
    mount();
    await screen.findByTestId('thread-held-by');
    fireEvent.click(screen.getByTestId('thread-give'));
    const to = (await screen.findAllByTestId('thread-give-to')).find((b) => b.textContent === 'Selin')!;
    fireEvent.click(to);
    await waitFor(() => expect(screen.getByTestId('thread-held-by')).toHaveTextContent('Selin has it'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('thread-held-by')));
  });
});
