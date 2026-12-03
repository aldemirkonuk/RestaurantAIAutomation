/**
 * r112 mail-gap g5: forward a stored letter. The sheet is titled for a forward and starts from "Fwd:",
 * copies the original's files for an owner or a manager (422 names what does not fit, and the letter
 * goes on without them), offers the members it may go to besides the book, names the stored letter in
 * `forwardOf` (the gateway writes it below the words), and says "This sends <name>'s letter to
 * <vendor>" when a guest's letter goes to a vendor.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockPost = vi.hoisted(() => vi.fn());
const mockGet = vi.hoisted(() => vi.fn());

vi.mock('./useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useComposeData')>()),
  useComposeData: () => mockData.current,
  useLetterSenderStanding: () => ({
    restaurantId: 'r1',
    canRelease: true,
    noMailbox: false,
    basis: 'manager',
    checking: false,
    checkedAt: 0,
    recheck: () => {},
  }),
}));

vi.mock('../../../../services/api/client', () => ({
  apiClient: { post: mockPost, get: mockGet },
}));

import { ComposeSheet } from './ComposeSheet';
import { fmtDay } from './compose-format';
import { forwardSendsLine, forwardSubject, type MailForward } from './ForwardBits';

const SENDER = (basis: 'manager' | 'staff') => ({
  kind: 'house_mailbox' as const,
  address: 'siparis@lokanta.example',
  sendable: true,
  ceremony: 'undo' as const,
  undoMs: 120000,
  words: '',
  missing: [],
  categories: [],
  dispatcher: null,
  sendOrAsk: { readable: true, maySend: basis === 'manager', mode: basis === 'manager' ? 'send' : 'ask', basis, grant: null, sentence: null },
});

const BOOK = [{ providerId: 'p1', providerName: 'Ege Balik', contactName: null, email: 'orders@ege.example', source: 'provider' as const }];

const base = {
  restaurantId: 'r1',
  sender: SENDER('manager'),
  senderFailed: false,
  senderError: null,
  book: BOOK,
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
};

const GUEST: MailForward = { letterId: 'L1', subject: 'Peanuts', at: '2026-12-03T10:00:00Z', kind: 'guest', writer: 'Jane' };
const SHOWN = { from: { name: null, address: 'siparis@lokanta.example' }, to: 'chef@lokanta.example', replyTo: null, subject: 'Fwd: Peanuts', inReplyTo: null, answersAt: null, body: 'x' };
const FILE = { id: 'f1', name: 'menu.pdf', contentType: 'application/pdf', size: 9, sha256: 'x' };

function open(forward: MailForward = GUEST) {
  return render(
    <MemoryRouter initialEntries={['/communications']}>
      <ComposeSheet open onClose={() => {}} prefill={{ forward }} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockData.current = { ...base };
  mockPost.mockReset();
  mockGet.mockReset();
  mockGet.mockResolvedValue({ data: { members: [{ name: 'Ayse', email: 'chef@lokanta.example' }] } });
  mockPost.mockImplementation(async (url: string) =>
    url === '/communications/letters/forward-files' ? { data: { files: [FILE], removed: [] } } : { data: SHOWN },
  );
});

describe('forwarding a letter', () => {
  it('is titled for a forward, starts from Fwd:, and copies the letter’s files once', async () => {
    const { rerender } = open();
    // The page hands a new object for the same letter on a re-render: the files are not copied twice.
    rerender(
      <MemoryRouter initialEntries={['/communications']}>
        <ComposeSheet open onClose={() => {}} prefill={{ forward: { ...GUEST } }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Forward a letter' })).toBeInTheDocument();
    expect(screen.getByText(`Forwards the letter of ${fmtDay(GUEST.at!)}`)).toBeInTheDocument();
    expect(screen.getByLabelText('Subject')).toHaveValue('Fwd: Peanuts');
    expect(await screen.findByText('menu.pdf')).toBeInTheDocument();
    expect(mockPost.mock.calls.filter((c) => c[0] === '/communications/letters/forward-files')).toEqual([
      ['/communications/letters/forward-files', { letterId: 'L1' }],
    ]);
    expect(screen.getByTestId('forward-below')).toHaveTextContent("Jane's letter goes below your words");
  });

  it('offers the members besides the book, and names the stored letter on the letter it previews', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Ayse' }));
    expect(screen.queryByTestId('forward-members')).toBeNull();
    fireEvent.change(screen.getByLabelText('The letter'), { target: { value: 'Chef, can you answer this?' } });
    await screen.findByText('menu.pdf');
    fireEvent.click(screen.getByTestId('letter-see'));
    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith(
        '/communications/letters/preview',
        expect.objectContaining({ to: 'chef@lokanta.example', forwardOf: 'L1', fileIds: ['f1'] }),
      ),
    );
    expect(mockPost.mock.calls.find((c) => c[0] === '/communications/letters/preview')![1]).not.toHaveProperty('providerId', expect.anything());
    // To a member, nothing is said about a vendor.
    expect(screen.queryByTestId('forward-sends')).toBeNull();
  });

  it('says whose letter goes to which vendor when a guest’s letter goes to the book', async () => {
    open();
    fireEvent.click(screen.getByText('Ege Balik'));
    expect(await screen.findByTestId('forward-sends')).toHaveTextContent("This sends Jane's letter to Ege Balik");
  });

  it('over the caps: the gateway’s sentence names the files, and the letter goes on without them', async () => {
    mockPost.mockImplementation(async (url: string) => {
      if (url !== '/communications/letters/forward-files') return { data: SHOWN };
      throw { response: { status: 422, data: { message: 'A letter carries 3 files and 5 MB at most, so these do not fit: big.pdf. Nothing was copied.', doNotFit: ['big.pdf'] } } };
    });
    open();
    expect(await screen.findByTestId('forward-files-note')).toHaveTextContent(
      'these do not fit: big.pdf. Nothing was copied. The letter goes on without its files.',
    );
  });

  it('staff copy nothing and are offered no members', async () => {
    mockData.current = { ...base, sender: SENDER('staff') };
    open();
    await Promise.resolve();
    expect(mockPost).not.toHaveBeenCalledWith('/communications/letters/forward-files', expect.anything());
    expect(mockGet).not.toHaveBeenCalled();
    expect(screen.queryByTestId('forward-members')).toBeNull();
  });
});

describe('the forward words', () => {
  it('Fwd: once, and the vendor line only for a guest’s letter to a vendor', () => {
    expect(forwardSubject('Peanuts')).toBe('Fwd: Peanuts');
    expect(forwardSubject('Fwd: Peanuts')).toBe('Fwd: Peanuts');
    const vendor = { providerId: 'p1', providerName: 'Ege Balik', email: 'orders@ege.example' };
    expect(forwardSendsLine(GUEST, vendor)).toBe("This sends Jane's letter to Ege Balik");
    expect(forwardSendsLine({ ...GUEST, kind: 'vendor' }, vendor)).toBeNull();
    expect(forwardSendsLine(GUEST, { providerId: null, providerName: 'Ayse', email: 'chef@lokanta.example' })).toBeNull();
  });
});
