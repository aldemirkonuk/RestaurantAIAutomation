/**
 * "Remind me if no answer" (r112 mail-gap g3). The composer sends a choice key,
 * never a clock, outside the seal; it is offered to an owner or a manager only;
 * the reminders that are due top the "No answer yet" view.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockQueued = vi.hoisted(() => ({ current: [] as unknown[] }));
const mockPost = vi.hoisted(() => vi.fn());

vi.mock('./useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useComposeData')>()),
  useComposeData: () => mockData.current,
  useQueuedLetters: () => ({ restaurantId: 'r1', queued: mockQueued.current, failed: false }),
  useLetterSenderStanding: () => ({ restaurantId: 'r1', canRelease: true, noMailbox: false, basis: 'owner', checking: false, checkedAt: 0, recheck: () => {} }),
}));
vi.mock('../../../../services/api/client', () => ({ apiClient: { post: mockPost, get: vi.fn() } }));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

import { ComposeSheet } from './ComposeSheet';
import { heardBackWords } from '../RemindersDue';

const standing = (basis: string) => ({ readable: true, maySend: true, mode: 'send', basis, grant: null, sentence: null });
const sender = (over: Record<string, unknown> = {}) => ({
  kind: 'house_mailbox',
  address: 'owner@house.test',
  sendable: true,
  ceremony: 'undo',
  undoMs: 120000,
  words: '',
  missing: [],
  categories: [],
  dispatcher: null,
  sendOrAsk: standing('owner'),
  ...over,
});
const data = (s: Record<string, unknown>) => ({
  restaurantId: 'r1',
  sender: s,
  senderFailed: false,
  senderError: null,
  book: [{ providerId: 'p1', providerName: 'Fikri Tarım Gıda', contactName: null, email: 'fikri@fikritarim.com', source: 'provider' }],
  bookFailed: false,
  bookError: null,
  byProvider: new Map(),
  templates: [],
  templatesFailed: false,
  templatesError: null,
  insights: [],
  insightsFailed: false,
  insightsError: null,
  queued: [],
  queuedFailed: false,
  refetchQueued: vi.fn(),
});

const CHOSEN = { choice: 'monday_0800', local: '2027-03-29 08:00', zone: 'Europe/Berlin' };
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

function open(onClose = vi.fn()) {
  render(
    <MemoryRouter>
      <ComposeSheet open onClose={onClose} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('Fikri Tarım Gıda'));
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Order' } });
  fireEvent.change(screen.getByLabelText('The letter'), { target: { value: 'Two cases.' } });
  return { onClose };
}

beforeEach(() => {
  mockData.current = data(sender());
  mockQueued.current = [];
  mockPost.mockReset();
  mockPost.mockImplementation(async (url: string) =>
    url.endsWith('seal-challenge')
      ? { data: { challenge: 'c-1' } }
      : { data: { id: 'l-1', dispatchAt: inDays(2), says: 'Queued to leave at 2027-03-29 08:00.', undoMs: 120000, notices: [], insightsRecorded: 0, sendAtChosen: CHOSEN } },
  );
});

describe('Remind me if no answer, in the composer', () => {
  it('sends the choice key outside the seal, with plain Send or a time', async () => {
    open();
    const pick = screen.getByTestId('letter-remind') as HTMLSelectElement;
    expect(Array.from(pick.options).map((o) => o.textContent)).toEqual([
      'No',
      'In 2 days, 09:00 house time',
      'Monday, 09:00 house time',
      'In a week, 09:00 house time',
    ]);
    fireEvent.change(pick, { target: { value: 'monday_0900' } });
    fireEvent.click(screen.getByTestId('letter-send'));
    await waitFor(() => expect(screen.getByTestId('letter-queued')).toBeTruthy());
    const queued = mockPost.mock.calls.find(([u]) => u === '/communications/letters');
    expect(queued?.[1]).toMatchObject({ to: 'fikri@fikritarim.com', remindIfSilent: 'monday_0900' });
    const sealed = mockPost.mock.calls.find(([u]) => String(u).endsWith('seal-challenge'));
    expect(JSON.stringify(sealed?.[1] ?? {})).not.toMatch(/remind/i);
  });

  it('left at No, the letter carries no reminder', async () => {
    open();
    fireEvent.click(screen.getByTestId('letter-send'));
    await waitFor(() => expect(mockPost.mock.calls.some(([u]) => u === '/communications/letters')).toBe(true));
    expect(mockPost.mock.calls.find(([u]) => u === '/communications/letters')?.[1]).not.toHaveProperty('remindIfSilent');
  });

  it('is offered to an owner or a manager only', () => {
    for (const [s, shown] of [
      [sender({ sendOrAsk: standing('manager') }), true],
      [sender({ sendOrAsk: standing('grant') }), false],
      [sender({ sendOrAsk: { readable: true, maySend: false, mode: 'ask', basis: 'staff', grant: null, sentence: null } }), false],
    ] as const) {
      mockData.current = data(s);
      const { unmount } = render(
        <MemoryRouter>
          <ComposeSheet open onClose={vi.fn()} />
        </MemoryRouter>,
      );
      expect(Boolean(screen.queryByTestId('letter-remind'))).toBe(shown);
      unmount();
    }
  });
});

describe('the reminder line', () => {
  it("says the house's own wall time, never the browser's", () => {
    expect(heardBackWords({ local: '2027-03-31 09:00', zone: 'Europe/Berlin' })).toBe('You asked to hear back by Wed 09:00');
    expect(heardBackWords({ local: 'garbled', zone: 'Europe/Berlin' })).toBe('You asked to hear back');
  });
});
