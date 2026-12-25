/**
 * "Draft a reply" (r113 mail, DD-r112-19). An owner or a manager has it beside "Write a reply"; it asks
 * POST /mail/thread/draft for this thread and person, says "Drafting…" with nothing moving, and opens the
 * composer holding the words. A refusal is said in words and opens nothing. Staff have no button.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailTab } from './MailTab';

const base = {
  direction: 'inbound', channel: 'email', text: 'Prices for December', aiGenerated: false, status: 'RECEIVED',
  sentAt: null, receivedAt: '2026-11-06T09:00:00Z', createdAt: '2026-11-06T09:00:00Z', rawDeletedAt: null as string | null,
  automatic: false, noReplyMarkedAt: null, kind: 'vendor', fromAddress: 'ali@v.example',
  toAddresses: ['orders@house.example'], attachments: [], door: 'house_mailbox',
};
const LETTERS = [
  { ...base, id: 'in1' },
  { ...base, id: 'out1', door: 'from_house', direction: 'outbound', status: 'SENT', sentAt: '2026-11-06T10:00:00Z', receivedAt: null, createdAt: '2026-11-06T10:00:00Z' },
  { ...base, id: 'q1', door: 'from_house', direction: 'outbound', status: 'QUEUED', sentAt: null, receivedAt: null, createdAt: '2026-11-06T11:00:00Z' },
];

let shown = LETTERS;

function mount(onAnswer = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={['/communications?thread=gm%3At1']}>
      <QueryClientProvider client={qc}>
        <MailTab draftedOrderIds={new Set<string>()} onOpenReply={vi.fn()} onAnswer={onAnswer} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return onAnswer;
}

const asRole = (role: string) => {
  auth.current = { user: { role, restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: role };
};

beforeEach(() => {
  shown = LETTERS;
  api.post.mockReset();
  asRole('owner');
  api.get.mockReset();
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/thread')
      return {
        data: {
          key: 'gm:t1', subject: 'Prices', person: { key: 'vendor:p1', kind: 'vendor', providerId: 'p1', name: 'Ali' },
          order: null, messages: shown, before: null, waiting: false, attachmentsRead: true,
        },
      };
    if (url === '/mail/summary')
      return {
        data: {
          waitingPeople: 0, oldestWaitAt: null, inToday: 0, outToday: 0, heldAtDoor: null,
          doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
          address: { configured: true, address: 'kitchen@mail.mudavym.com' }, zone: { zone: 'Europe/Istanbul', source: 'house' },
        },
      };
    if (url === '/mail/people') return { data: { people: [], next: null, storedKinds: [] } };
    if (url === '/mail/threads') return { data: { person: null, threads: [], next: null } };
    throw Object.assign(new Error('Not Found'), { response: { status: 404 } });
  });
});

const DRAFT = { subject: 'Re: Prices', body: 'Thank you, we will look at them.', notices: [] as string[] };
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

describe('Draft a reply', () => {
  it('asks for this thread and person, is busy on its own button, and opens the composer holding the words', async () => {
    const d = deferred<{ data: typeof DRAFT }>();
    api.post.mockImplementation((url: string) => (url === '/mail/thread/draft' ? d.promise : Promise.resolve({ data: {} })));
    const onAnswer = mount();
    const button = await screen.findByTestId('draft-thread-reply');
    expect(button.textContent).toBe('Draft a reply');
    fireEvent.click(button);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/mail/thread/draft', undefined, { params: { key: 'gm:t1', with: 'vendor:p1' } }));
    await waitFor(() => expect(screen.getByTestId('draft-thread-reply')).toHaveAttribute('aria-busy', 'true'));
    const busy = screen.getByTestId('draft-thread-reply');
    expect(busy).toHaveAccessibleName('Draft a reply');
    fireEvent.click(busy);
    expect(api.post.mock.calls.filter((c) => c[0] === '/mail/thread/draft')).toHaveLength(1);
    expect(busy.style.transition).toBe('');
    expect(busy.style.animation).toBe('');
    expect(onAnswer).not.toHaveBeenCalled();
    d.resolve({ data: DRAFT });
    await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1));
    const [answer, at] = onAnswer.mock.calls[0];
    expect(answer.drafted).toEqual(DRAFT);
    expect(answer.providerId).toBe('p1');
    expect(at).toEqual({ threadKey: 'gm:t1', personKey: 'vendor:p1' });
  });

  it('says a switched-off house in words and opens nothing', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('409'), { response: { status: 409 } }));
    const onAnswer = mount();
    fireEvent.click(await screen.findByTestId('draft-thread-reply'));
    expect((await screen.findByTestId('draft-failed')).textContent).toBe(
      'Drafting is switched off for this house. An owner can switch it on in Settings, under \u201cLet AI handle vendor email\u201d.',
    );
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByTestId('draft-thread-reply').textContent).toBe('Draft a reply');
  });

  it('says a second ask inside 30 s in words', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('429'), { response: { status: 429 } }));
    mount();
    fireEvent.click(await screen.findByTestId('draft-thread-reply'));
    expect((await screen.findByTestId('draft-failed')).textContent).toBe(
      'A draft was asked for a moment ago. Wait a few seconds and ask again.',
    );
  });

  it('puts the failure sentence after the action row, so the buttons do not move, and fades nothing', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('429'), { response: { status: 429 } }));
    mount();
    const button = await screen.findByTestId('draft-thread-reply');
    fireEvent.click(button);
    const failed = await screen.findByTestId('draft-failed');
    // Same parent as the row would be wrong: the sentence sits after the whole row of acts.
    expect(button.compareDocumentPosition(failed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.parentElement!.contains(failed)).toBe(false);
    expect(failed.className).not.toMatch(/mail-(fade|arrive|note)/);
  });

  it('is not there for staff', async () => {
    asRole('staff');
    mount();
    await screen.findAllByTestId('mail-letter');
    expect(screen.queryByTestId('draft-thread-reply')).toBeNull();
    expect(api.post.mock.calls.some((c) => c[0] === '/mail/thread/draft')).toBe(false);
  });
});
