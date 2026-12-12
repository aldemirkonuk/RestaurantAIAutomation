/**
 * The composer's keystroke hook for "is writing a reply" (r114 mail-gap g3,
 * web r115): each change to the letter calls onTyping with no argument, so the
 * beat can name the thread and never carry a word of the draft.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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

beforeEach(() => {
  mockData.current = data(sender());
  mockQueued.current = [];
  mockPost.mockReset();
});

describe('the letter calls onTyping', () => {
  it('once per change to the letter, with nothing in hand', () => {
    const onTyping = vi.fn();
    render(
      <MemoryRouter>
        <ComposeSheet open onClose={vi.fn()} onTyping={onTyping} />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Order' } });
    expect(onTyping).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('The letter'), { target: { value: 'T' } });
    fireEvent.change(screen.getByLabelText('The letter'), { target: { value: 'Tw' } });
    expect(onTyping).toHaveBeenCalledTimes(2);
    expect(onTyping.mock.calls.every((c) => c.length === 0)).toBe(true);
    expect(mockPost).not.toHaveBeenCalled();
  });
});
