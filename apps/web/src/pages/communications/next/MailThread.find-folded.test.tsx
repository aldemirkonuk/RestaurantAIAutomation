/**
 * r113 mail-gap g4: the browser's find reaches words inside folded letters, the
 * "N earlier letters" stack and opened-later quoted history, where the browser
 * supports hidden="until-found". A match opens the fold at once, with no fade
 * and no focus move. A browser without support gets no hidden words at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1', activeRole: 'manager' }),
}));
vi.mock('./QueuedPullBack', () => ({ QueuedPullBack: () => null }));

import { MailThread } from './MailThread';
import { LetterText } from './LetterText';
import type { MailMessage } from './mail-format';

const L = (i: number, over: Partial<MailMessage> = {}): MailMessage => ({
  id: `m${i}`,
  direction: 'inbound',
  channel: 'email',
  text: `Letter number ${i}`,
  aiGenerated: false,
  status: 'RECEIVED',
  sentAt: null,
  receivedAt: `2026-11-0${i}T09:00:00Z`,
  createdAt: `2026-11-0${i}T09:00:00Z`,
  rawDeletedAt: null,
  door: 'house_mailbox',
  automatic: false,
  noReplyMarkedAt: null,
  ...over,
});
const OUT = (i: number, over: Partial<MailMessage> = {}) =>
  L(i, { direction: 'outbound', status: 'SENT', sentAt: `2026-11-0${i}T09:00:00Z`, receivedAt: null, door: 'from_house', ...over });

// Oldest to newest: m1..m6. m6 (newest) is a vendor letter that waits.
const SIX = [L(1), OUT(2), L(3), OUT(4), OUT(5), L(6)];

function mount(messages: MailMessage[], waiting = true, reduced = false) {
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
  api.get.mockImplementation(async (url: string) => {
    if (url === '/mail/thread') {
      return { data: { key: 'gm:t1', subject: 'Friday', person: { key: 'vendor:p1', kind: 'vendor', name: 'Bodega' }, order: null, messages, before: null, waiting } };
    }
    return { data: {} };
  });
  api.post.mockResolvedValue({ data: {} });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <MailThread threadKey="gm:t1" onBack={vi.fn()} backLabel="Back" onOpenPerson={vi.fn()} canReply draftedOrderIds={new Set()} onOpenReply={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}


// jsdom may or may not carry onbeforematch; each test says which browser it is.
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onbeforematch');
const support = (on: boolean) => {
  if (on) {
    if (!('onbeforematch' in HTMLElement.prototype)) {
      Object.defineProperty(HTMLElement.prototype, 'onbeforematch', { value: null, configurable: true, writable: true });
    }
  } else {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).onbeforematch;
  }
};
const found = (el: Element) => act(() => void el.dispatchEvent(new Event('beforematch')));

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
});
afterEach(() => {
  support(false);
  if (original) Object.defineProperty(HTMLElement.prototype, 'onbeforematch', original);
});

describe('find in folds', () => {
  it('a stack draws its letters\' words under hidden=until-found; a match opens the stack, instantly and without moving focus', async () => {
    support(true);
    mount(SIX);
    const stack = await screen.findByTestId('mail-letter-stack');
    const words = within(stack).getAllByTestId('stack-findable');
    expect(words).toHaveLength(5);
    expect(words.every((w) => w.getAttribute('hidden') === 'until-found')).toBe(true);
    expect(words[1]!.textContent).toBe('Letter number 2');
    const before = document.activeElement;
    found(words[1]!);
    expect(screen.queryByTestId('mail-letter-stack')).toBeNull();
    expect(screen.getAllByTestId('mail-letter')).toHaveLength(6);
    expect(document.querySelector('[data-letter-id="m2"]')!.className).not.toContain('mail-fade-in');
    expect(document.activeElement).toBe(before);
  });

  it('a folded row opens just its letter on a match', async () => {
    support(true);
    mount([L(1), OUT(2, { status: 'HOUSE_QUEUED' }), L(3), L(4), OUT(5, { status: 'HOUSE_QUEUED' }), L(6)], false);
    const rows = await screen.findAllByTestId('mail-letter-folded');
    const w = within(rows[0]!).getByTestId('folded-findable');
    expect(w.getAttribute('hidden')).toBe('until-found');
    found(w);
    expect(screen.queryAllByTestId('mail-letter-folded')).toHaveLength(rows.length - 1);
    expect(document.querySelector('[data-letter-id="m1"]')!.className).not.toContain('mail-fade-in');
  });

  it('a button press still fades the letter in (only a find is instant)', async () => {
    support(true);
    mount(SIX);
    fireEvent.click(within(await screen.findByTestId('mail-letter-stack')).getByRole('button'));
    expect(document.querySelector('[data-letter-id="m2"]')!.className).toContain('mail-fade-in');
  });

  it('a browser without support gets no hidden words', async () => {
    support(false);
    mount(SIX);
    await screen.findByTestId('mail-letter-stack');
    expect(screen.queryByTestId('stack-findable')).toBeNull();
    expect(screen.queryByTestId('folded-findable')).toBeNull();
  });

  it('quoted history opens on a match, and its hidden copy goes so find sees the words once', () => {
    support(true);
    render(<LetterText text={'Thanks!\n\nOn Mon, Sam <s@d.io> wrote:\n> the old price was 12'} />);
    const w = screen.getByTestId('quoted-findable');
    expect(w.getAttribute('hidden')).toBe('until-found');
    expect(screen.queryByTestId('letter-quoted')).toBeNull();
    found(w);
    expect(screen.getByTestId('letter-quoted')).toBeTruthy();
    expect(screen.queryByTestId('quoted-findable')).toBeNull();
  });

  it('quoted history with no support draws no hidden copy', () => {
    support(false);
    render(<LetterText text={'Thanks!\n\nOn Mon, Sam <s@d.io> wrote:\n> the old price was 12'} />);
    expect(screen.queryByTestId('quoted-findable')).toBeNull();
  });
});
