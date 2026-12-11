/**
 * r110's three composer siblings on one sheet (r111 mail-gap g7): "Send at…"
 * (#2660), the newer-in-thread notice (#2664) and the signature (#2671) each
 * pass alone; the r111 union is the first place they meet. These pin the
 * footer holding all three, and what passes between them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockPost = vi.hoisted(() => vi.fn());

vi.mock('./useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useComposeData')>()),
  useComposeData: () => mockData.current,
  useLetterSenderStanding: () => ({ restaurantId: 'r1', canRelease: true, noMailbox: false, basis: 'owner', checking: false, checkedAt: 0, recheck: () => {} }),
}));
vi.mock('../../../../services/api/client', () => ({ apiClient: { post: mockPost, get: vi.fn() } }));

import { ComposeSheet } from './ComposeSheet';

const SEEN = { id: 'a-1', createdAt: '2027-03-27T10:00:00.000Z' };
const AYSE = { id: 'n-1', who: 'Ayşe', at: '2027-03-27T11:00:00.000Z', direction: 'outbound', status: 'SENT', firstLine: 'Thursday works.' };
const SIG = 'Deniz\nKitchenette, Antalya';
const BLOCK = `\n\n-- \n${SIG}`;
const CHOSEN = { choice: 'monday_0800', local: '2027-03-29 08:00', zone: 'Europe/Berlin' };

const data = {
  restaurantId: 'r1',
  sender: {
    kind: 'house_mailbox', address: 'me@house.test', sendable: true, ceremony: 'undo', undoMs: 120000, words: '', missing: [], categories: [], dispatcher: null,
    sendOrAsk: { readable: true, maySend: true, mode: 'send', basis: 'owner', grant: null, sentence: null },
  },
  senderFailed: false, senderError: null,
  signature: { address: 'me@house.test', body: SIG, updatedAt: null },
  book: [{ providerId: 'p1', providerName: 'Fikri Tarım Gıda', contactName: null, email: 'fikri@fikritarim.com', source: 'provider' }],
  bookFailed: false, bookError: null, byProvider: new Map(), templates: [], templatesFailed: false, templatesError: null,
  insights: [], insightsFailed: false, insightsError: null, queued: [], queuedFailed: false, refetchQueued: vi.fn(),
};

const conflict = (items: unknown[]) => Object.assign(new Error('409'), { response: { status: 409, data: { code: 'NEWER_IN_THREAD', message: 'Someone wrote.', items } } });
const queuedBodies = () => mockPost.mock.calls.filter(([u]) => u === '/communications/letters').map(([, b]) => b);
const bodyBox = () => screen.getByLabelText('The letter') as HTMLTextAreaElement;

function answers(...outcomes: Array<'ok' | unknown[]>) {
  mockPost.mockImplementation(async (url: string) => {
    if (url.endsWith('seal-challenge')) return { data: { challenge: 'c-1' } };
    const next = outcomes.shift() ?? 'ok';
    if (next !== 'ok') throw conflict(next as unknown[]);
    return { data: { id: 'l-1', dispatchAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), says: 'Queued.', undoMs: 120000, notices: [], insightsRecorded: 0, sendAtChosen: CHOSEN } };
  });
}

function sheet(prefill?: Record<string, unknown>) {
  render(
    <MemoryRouter>
      <ComposeSheet open onClose={() => {}} onHold={() => {}} prefill={prefill} />
    </MemoryRouter>,
  );
}

function chooseMonday() {
  fireEvent.click(screen.getByTestId('letter-send-at'));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Monday, 08:00 house time' }));
}

beforeEach(() => {
  mockData.current = data;
  mockPost.mockReset();
});

describe('the footer holds Send at…, the newer notice and the signature together', () => {
  it('a signed reply shows all three, with the notice slot above Send', async () => {
    answers('ok');
    sheet({ providerId: 'p1', subject: 'Re: Delivery', answers: 'a-1', seenThrough: SEEN });
    await waitFor(() => expect(bodyBox().value).toBe(BLOCK));
    const slot = screen.getByTestId('letter-newer-slot');
    const send = screen.getByTestId('letter-send');
    const at = screen.getByTestId('letter-send-at');
    expect(slot.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(send.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the signature alone is not a letter: Send at… waits for words too', async () => {
    answers('ok');
    sheet({ providerId: 'p1', subject: 'Re: Delivery', answers: 'a-1', seenThrough: SEEN });
    await waitFor(() => expect(bodyBox().value).toBe(BLOCK));
    expect(screen.getByTestId('letter-send-at')).toBeDisabled();
    fireEvent.change(bodyBox(), { target: { value: `Thursday is fine.${BLOCK}` } });
    expect(screen.getByTestId('letter-send-at')).toBeEnabled();
  });

  it("a reply set for Monday over a thread that moved on: 'Send mine as well' keeps Monday and the signature", async () => {
    answers([AYSE], 'ok');
    sheet({ providerId: 'p1', subject: 'Re: Delivery', answers: 'a-1', seenThrough: SEEN });
    await waitFor(() => expect(bodyBox().value).toBe(BLOCK));
    fireEvent.change(bodyBox(), { target: { value: `Thursday is fine.${BLOCK}` } });
    chooseMonday();
    await screen.findByTestId('letter-newer');
    expect(queuedBodies()[0]).toMatchObject({ sendAt: 'monday_0800', seenThrough: SEEN });
    fireEvent.click(screen.getByTestId('letter-newer-send'));
    await waitFor(() => expect(screen.getByTestId('letter-queued')).toBeTruthy());
    expect(queuedBodies()[1]).toMatchObject({ sendAt: 'monday_0800', seenThrough: SEEN, acknowledged: ['n-1'], body: `Thursday is fine.${BLOCK}` });
    expect(screen.getByTestId('letter-queued').textContent).toContain('Leaves Mon 08:00');
  });

  it('a new letter has Send at… and the signature, and no notice slot', async () => {
    answers('ok');
    sheet();
    await waitFor(() => expect(bodyBox().value).toBe(BLOCK));
    expect(screen.getByTestId('letter-send-at')).toBeTruthy();
    expect(screen.queryByTestId('letter-newer-slot')).toBeNull();
  });
});
