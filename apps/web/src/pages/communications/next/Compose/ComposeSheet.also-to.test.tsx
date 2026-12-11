/**
 * r112 mail-gap g1 (ADR 0396 note): "Also write to the N others on their letter".
 * Off by default; on, the people the thread page offered become removable chips, and the letter
 * the seal is minted over carries exactly those (alsoTo). See it as it leaves shows the Cc line.
 * The chips row fades in with mail-fade-in (opacity only); nothing under reduced motion.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const mockPost = vi.hoisted(() => vi.fn());

vi.mock('./useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useComposeData')>()),
  useComposeData: () => mockData.current,
  useLetterSenderStanding: () => ({
    restaurantId: 'r1',
    canRelease: false,
    noMailbox: true,
    basis: 'owner',
    checking: false,
    checkedAt: 0,
    recheck: () => {},
  }),
}));

vi.mock('../../../../services/api/client', () => ({
  apiClient: { post: mockPost, get: vi.fn() },
}));

import { ComposeSheet } from './ComposeSheet';
import { MAIL_MOTION_CSS } from '../mail-motion';

const NO_SENDER = {
  kind: 'none' as const,
  address: null,
  sendable: false,
  ceremony: 'none' as const,
  undoMs: null,
  words:
    'No house sender. This house has not connected a mailbox of its own, and a Mudavym address is a paid-tier option that is not provisioned yet. Connect a mailbox on /connections; nothing is sent until one exists.',
  missing: ['No connected Google account for this house has granted gmail.send.'],
  deployment: {
    address: 'notifications@mudavym.com',
    refusedBecause: 'This mailbox belongs to the deployment, not to this house.',
  },
  subdomain: {
    provisioned: false,
    tier: 'paid' as const,
    words:
      'A Mudavym address on our own sending domain is a paid-tier option and is not provisioned for any house yet.',
  },
  categories: ['price_query'],
  dispatcher: null,
};

/** An owner or a manager: their hold sends (ADR 0175 D10, 2026-09-21). */
const MAY_SEND = {
  readable: true,
  maySend: true,
  mode: 'send' as const,
  basis: 'manager' as const,
  grant: null,
  sentence: null,
};

const HOUSE_MAILBOX = {
  ...NO_SENDER,
  sendOrAsk: MAY_SEND,
  kind: 'house_mailbox' as const,
  address: 'siparis@lokantamudavim.com',
  sendable: true,
  ceremony: 'undo' as const,
  undoMs: 120000,
  words: 'Sends as siparis@lokantamudavim.com, this house’s own connected mailbox.',
  missing: [],
};

const BOOK = [
  {
    providerId: 'p1',
    providerName: 'Fikri Tarım Gıda',
    contactName: 'Fikri',
    email: 'fikri@fikritarim.com',
    source: 'provider' as const,
  },
];

const base = {
  restaurantId: 'r1',
  sender: NO_SENDER,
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

const GUEST = 'jane@x.example';
const OFFERED = ['ali@x.example', 'deniz@x.example', 'Jane@X.example'];

function open(alsoTo: string[] | undefined = OFFERED) {
  return render(
    <MemoryRouter initialEntries={['/communications']}>
      <ComposeSheet
        open
        onClose={() => {}}
        prefill={{ subject: 'Re: A table for four', answers: 'm6', person: { address: GUEST, name: 'Jane' }, body: 'Friday works.', alsoTo }}
      />
    </MemoryRouter>,
  );
}

const sentLetter = () => mockPost.mock.calls.find((c) => c[0] === '/communications/letters/preview')?.[1];

beforeEach(() => {
  mockData.current = { ...base, sender: HOUSE_MAILBOX };
  mockPost.mockReset();
  mockPost.mockResolvedValue({ data: { from: { name: null, address: 'siparis@lokantamudavim.com' }, to: GUEST, cc: ['ali@x.example'], replyTo: null, subject: 'Re: A table for four', inReplyTo: null, answersAt: null, body: 'Friday works.' } });
});

describe('Also write to the others on their letter', () => {
  it('is a switch, off, counting the others but not the writer already in To; the letter copies no one', () => {
    open();
    const sw = screen.getByRole('switch', { name: 'Also write to the 2 others on their letter' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('also-to-chips')).toBeNull();
    fireEvent.click(screen.getByTestId('letter-see'));
    expect(sentLetter()?.alsoTo).toBeUndefined();
  });

  it('on, shows each other as a chip that fades in; a removed one leaves the letter', () => {
    open();
    fireEvent.click(screen.getByRole('switch', { name: /Also write to/ }));
    const chips = screen.getByTestId('also-to-chips');
    expect(chips).toHaveClass('mail-fade-in');
    expect(chips).toHaveTextContent('ali@x.example');
    expect(chips).toHaveTextContent('deniz@x.example');
    expect(chips).not.toHaveTextContent(/jane@x\.example/i);
    fireEvent.click(screen.getByRole('button', { name: 'Do not write to deniz@x.example' }));
    expect(screen.getByTestId('also-to-chips')).not.toHaveTextContent('deniz@x.example');
    fireEvent.click(screen.getByTestId('letter-see'));
    expect(sentLetter()).toMatchObject({ to: GUEST, answers: 'm6', alsoTo: ['ali@x.example'] });
  });

  it('See it as it leaves shows the Cc line', async () => {
    open();
    fireEvent.click(screen.getByRole('switch', { name: /Also write to/ }));
    fireEvent.click(screen.getByTestId('letter-see'));
    expect(await screen.findByTestId('letter-as-it-leaves')).toHaveTextContent('Ccali@x.example');
  });

  it('offers nothing when the thread page offered no one', () => {
    open([]);
    expect(screen.queryByRole('switch', { name: /Also write to/ })).toBeNull();
  });

  it('draws the chips without motion under reduced motion', () => {
    expect(MAIL_MOTION_CSS).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.mail-fade-in[^}]*animation: none/);
  });
});

describe('the reply Mail opens carries what the thread page offered', () => {
  it('answerFor passes alsoTo through, and nothing when none was offered', async () => {
    const { answerFor } = await import('../mail-format');
    const letter = { id: 'm6', direction: 'inbound', channel: 'email', text: 'Hi', sentAt: null, receivedAt: '2026-11-20T09:30:00Z', createdAt: '2026-11-20T09:30:00Z', automatic: false, rawDeletedAt: null } as never;
    const head = { subject: 'A table', person: { key: `guest:${GUEST}`, kind: 'guest', providerId: null, name: 'Jane' } } as never;
    expect(answerFor({ ...(head as object), alsoTo: ['ali@x.example'] } as never, [letter])?.alsoTo).toEqual(['ali@x.example']);
    expect(answerFor(head, [letter])).not.toHaveProperty('alsoTo');
  });
});
