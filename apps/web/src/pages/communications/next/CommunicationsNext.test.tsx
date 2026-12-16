/**
 * CommunicationsNext render contract — the MERGE verdict's promises: the
 * glance strip answers only from settled queries (EM otherwise), rows stay
 * short with prose inside the expansion, an AI draft can never look sent
 * (prc-02), and the template sheet says what is going on before anything else.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ProcurementHistoryItem } from '../../../hooks/queries/useConversationQueries';

const mockAuth = vi.hoisted(() => ({ current: { user: { role: 'staff' }, activeRole: 'staff' } as Record<string, unknown> }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth.current }));
const mockData = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
// What the page asked of the hook (r107 mail-gap g6).
const mockAsked = vi.hoisted(() => ({ last: undefined as { enabled?: boolean } | undefined }));

// Only the HOOK is replaced. `COMMS_SERVER_WINDOWS` passes through from the real
// module so the strip's floor note reads the same register the guard checks —
// a mock that restated the cap would be a second, silently-drifting copy of it.
vi.mock('./useCommsNextData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useCommsNextData')>()),
  useCommsNextData: (o?: { enabled?: boolean }) => {
    mockAsked.last = o;
    return mockData.current;
  },
}));

// ADR 0118 — the two legacy builders are no longer mounted from this page, so
// there is nothing to stub for them. What the page owns now is the composer and
// the house library; both are proved in their own files, and here they are
// stubbed so this file stays a test of the PAGE.
// COMMS-W34: "Leave with words" stands for Escape, a click outside or Close on
// a changed letter — the sheet hands its words to the page, then closes.
const HELD_LETTER = vi.hoisted(() => ({
  to: { providerId: 'p1', providerName: 'Bodega Álvaro', email: 'orders@bodega.example' },
  subject: 'Standing order',
  body: 'Six cases, as every week.',
  insights: [],
  templateId: '',
}));
// Each mount of the composer gets a number, so a test can see that Discard
// gave the page a fresh, empty composer rather than the one still holding words.
const composerMounts = vi.hoisted(() => ({ n: 0 }));
// What the composer hands back when left; a test may swap it for its own words.
const mockHeld = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
// r115 g4: who the thread offers as copies when its stub's "Write a reply" is pressed.
const mockOffer = vi.hoisted(() => ({ current: undefined as string[] | undefined }));
vi.mock('./Compose/ComposeSheet', async () => {
  const { useState } = await import('react');
  return { ComposeSheet: function ComposeSheet({
    open,
    prefill,
    onClose,
    onHold,
    onQueued,
  }: {
    open: boolean;
    prefill?: { draftId?: string; subject?: string; body?: string; writeToVendor?: boolean; answers?: unknown; [k: string]: unknown } | null;
    onClose: () => void;
    onHold?: (w: typeof HELD_LETTER) => void;
    onQueued?: () => void;
  }) {
    const [mount] = useState(() => ++composerMounts.n);
    return open ? (
      <div data-testid="composer" data-draft={prefill?.draftId ?? ''} data-body={prefill?.body ?? ''} data-mount={mount}
        data-write-to={prefill?.writeToVendor ? 'true' : ''} data-answers={prefill?.answers ? 'true' : ''}
        data-whole={JSON.stringify({ providerId: prefill?.providerId, files: prefill?.files, copied: prefill?.copied, remind: prefill?.remind, alsoTo: prefill?.alsoTo })}>
        <button type="button" onClick={onClose}>
          Close empty
        </button>
        <button
          type="button"
          onClick={() => {
            onHold?.((mockHeld.current ?? HELD_LETTER) as typeof HELD_LETTER);
            onClose();
          }}
        >
          Leave with words
        </button>
        <button type="button" onClick={() => onQueued?.()}>
          Queue it
        </button>
        <button type="button" onClick={onClose}>
          Leave unchanged
        </button>
      </div>
    ) : null;
  } };
});

// ADR 0230 — the drafts list is its own module; only its hook is replaced, so
// the list's own three states render for real.
const mockDrafts = vi.hoisted(() => ({
  current: { drafts: [], failed: false, error: null, refetch: () => {} } as {
    drafts: unknown[] | null;
    failed: boolean;
    error: string | null;
    refetch: () => void;
    withheld?: boolean;
  },
}));
vi.mock('./Compose/HouseDrafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./Compose/HouseDrafts')>()),
  useHouseDrafts: () => mockDrafts.current,
}));
const HELD_TEMPLATE = vi.hoisted(() => ({
  draft: { name: 'Price ask', category: 'price_query', subject: '', body: 'Could you quote' },
  opened: { name: '', category: 'price_query', subject: '', body: '' },
}));
vi.mock('./TemplateSheet', () => ({
  TemplateSheet: ({
    onClose,
    onHold,
    held,
  }: {
    onClose: () => void;
    onHold?: (h: typeof HELD_TEMPLATE) => void;
    held?: typeof HELD_TEMPLATE | null;
  }) => (
    <div data-testid="letter-library" data-held={held?.draft.body ?? ''}>
      <button
        type="button"
        onClick={() => {
          onHold?.(HELD_TEMPLATE);
          onClose();
        }}
      >
        Leave the template
      </button>
    </div>
  ),
}));
// The letters staff asked a manager to send (founder answer 3) are proved in
// LetterRequests.test.tsx; here the panel is stubbed and its standing is fixed.
const mockLetters = vi.hoisted(() => ({
  current: {
    data: { requests: [] as unknown[] } as { requests: unknown[] } | undefined,
    isError: false,
    dataUpdatedAt: 0,
    refetch: () => {},
  } as { data: { requests: unknown[] } | undefined; isError: boolean; dataUpdatedAt: number; refetch: () => void },
}));
vi.mock('./LetterRequestsPanel', () => ({
  LetterRequestsPanel: () => <div data-testid="letter-requests-stub" />,
  useLetterRequests: () => mockLetters.current,
}));
vi.mock('./Compose/useComposeData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./Compose/useComposeData')>()),
  useLetterSenderStanding: () => ({ restaurantId: 'r1', canRelease: true }),
  // COMMS-W23: the pull-back itself is proved in QueuedPullBack.test.tsx.
  useQueuedLetters: () => ({ restaurantId: 'r1', queued: [], failed: false }),
}));

// ADR 0160 §113 Open item 3: senders and strangers live on this page now. The
// section is proved in `WhoIsWriting.test.tsx`; here it is a stub so this file
// stays a test of the PAGE and needs no auth context.
vi.mock('./WhoIsWriting', () => ({
  default: () => <section aria-label="Who is writing" data-testid="who-is-writing" />,
}));

// The Mail tab (founder /goal 2026-11-07) is proved in MailTab.test.tsx; here it
// is a stub that shows the props the page hands it, and the summary that names
// the tab's waiting count is fixed per test.
const mockMailSummary = vi.hoisted(() => ({
  current: { data: undefined } as { data: unknown },
}));
vi.mock('./useMailData', () => ({
  useMailSummary: () => mockMailSummary.current,
}));
vi.mock('./MailTab', () => ({
  MailTab: ({
    draftedOrderIds,
    onOpenReply,
    onAnswer,
    onWriteTo,
    whoIsWriting,
  }: {
    draftedOrderIds: ReadonlySet<string>;
    onOpenReply: (id: string) => void;
    onAnswer?: (a: unknown, at?: { threadKey: string; personKey: string | null }) => void;
    onWriteTo: (providerId: string) => void;
    whoIsWriting?: React.ReactNode;
  }) => (
    <section aria-label="Mail" data-testid="mail-tab-stub" data-drafted={[...draftedOrderIds].join(',')}>
      <button type="button" onClick={() => onOpenReply([...draftedOrderIds][0] ?? '')}>
        stub open reply
      </button>
      <button
        type="button"
        onClick={() => onAnswer?.({ providerId: 'p1', answers: 'v1', subject: 'Re: Friday', alsoTo: mockOffer.current }, { threadKey: 'gm:t1', personKey: 'vendor:p1' })}
      >
        stub write a reply
      </button>
      <button type="button" onClick={() => onWriteTo('p1')}>
        stub write to vendor
      </button>
      <button type="button" onClick={() => onAnswer?.({ providerId: 'p1', subject: 'Re: stock', answers: 'm1', person: null })}>
        stub answer
      </button>
      {whoIsWriting}
    </section>
  ),
}));

import CommunicationsNext from './CommunicationsNext';
import { communicationsTour } from '../../../guidance/content/communications';
import { roomForAct } from '../../../lib/mudavym/counterRead';

// The template sheet persists through `useTemplates` (P1), so the page tree now
// needs a query client. A fresh one per render keeps the tests independent.
function render(ui: React.ReactElement, at = '/communications?tab=letters') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
    </MemoryRouter>,
  );
}

function item(over: Partial<ProcurementHistoryItem>): ProcurementHistoryItem {
  return {
    id: 'c1',
    orderId: 'o1',
    providerId: 'p1',
    direction: 'OUTBOUND',
    emailType: 'PRICE_INQUIRY',
    status: 'SENT',
    roundCount: 1,
    createdAt: '2026-08-29T10:00:00Z',
    sentAt: '2026-08-29T10:00:00Z',
    draftContent: 'Dear Bodega, could you hold 6 at $18.40?',
    constraintFlags: null,
    rollingSummary: null,
    relayRefusalReason: null,
    orderNumber: 'PO-014',
    quantity: 6,
    wineName: 'Albariño 2022',
    providerName: 'Bodega Álvaro',
    ...over,
  };
}

const noFailures = {
  history: false,
  drafts: false,
  mail: false,
};

const base = {
  rows: [] as ProcurementHistoryItem[],
  glance: { draftsPending: 1, sentLast30: 9, repliesLast30: 4 },
  // The drafts THEMSELVES, added 2026-09-06 with the drafted-reply panel: the
  // strip's figure and this list come from one read, so a mock that carries the
  // count and not the rows is a mock of a state the hook cannot produce.
  drafts: [] as unknown[],
  draftsKnown: true,
  hasData: true,
  isError: false,
  errorMessage: '',
  failed: { ...noFailures },
  failedSources: [] as string[],
  refetch: vi.fn(),
};

beforeEach(() => {
  mockAuth.current = { user: { role: 'staff' }, activeRole: 'staff' };
  mockData.current = { ...base };
  mockLetters.current = { data: { requests: [] }, isError: false, dataUpdatedAt: 0, refetch: () => {} };
  mockDrafts.current = { drafts: [], failed: false, error: null, refetch: () => {} };
});

describe('CommunicationsNext', () => {
  it('says vendor replies to staff, whose 30-day figure is the vendors\' alone', () => {
    mockAuth.current = { user: { role: 'staff' }, activeRole: 'staff' };
    mockData.current = { ...base, glance: { draftsPending: 1, sentLast30: 9, repliesLast30: 18 } };
    render(<CommunicationsNext />);
    expect(screen.getByText('Vendor replies · 30 days')).toBeInTheDocument();
    expect(screen.queryByText('Letters in · 30 days')).toBeNull();
  });

  it('shows the glance strip from settled queries and EM for unanswered ones', () => {
    mockData.current = {
      ...base,
      glance: { draftsPending: 1, sentLast30: null, repliesLast30: null },
    };
    render(<CommunicationsNext />);
    expect(screen.getByText('Vendor replies · 30 days')).toBeInTheDocument();
    // r104 mail-3: the 30-day figure counts vendor letters only, while the Mail
    // header's "Today" counts every kind an owner may read, so the strip says
    // whose letters it counts rather than showing a month smaller than a day.
    expect(screen.queryByText('Replies · 30 days')).toBeNull();
    // COMMS-W3: no figure counts a list the page does not show
    expect(screen.queryByText('Threads')).toBeNull();
    // two unanswered figures render as em dashes, never zeros
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  // The conversation book's row tests (row short, COMMS-W22 held words and
  // order link, COMMS-W23 pull-back, prc-02 a draft never looks sent, ADR 0099
  // refusal sentence, APPROVED is not dispatch) moved with the book to the Mail
  // thread on 2026-11-07: MailTab.test.tsx and mail-format.test.ts prove them.

  it('a truncated history window renders the sent figure as a floor', () => {
    mockData.current = {
      ...base,
      glance: { draftsPending: 1, sentLast30: 97, repliesLast30: 3, sentLast30Truncated: true },
    };
    render(<CommunicationsNext />);
    expect(screen.getByText('≥97')).toBeInTheDocument();
    // D6: replies are the server's exact count, never a floor of the book.
    expect(screen.queryByText('≥3')).toBeNull();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('labels the 30-day figure by who reads it: owners and managers see every kind, staff vendor replies only (r105 mail-1)', () => {
    mockData.current = { ...base, glance: { draftsPending: 1, sentLast30: null, repliesLast30: 90 } };
    mockAuth.current = { user: { role: 'staff' }, activeRole: 'owner' };
    const { unmount } = render(<CommunicationsNext />);
    expect(screen.getByText('Letters in · 30 days')).toBeInTheDocument();
    expect(screen.queryByText('Vendor replies · 30 days')).toBeNull();
    unmount();
    mockAuth.current = { user: { role: 'owner' }, activeRole: 'staff' };
    render(<CommunicationsNext />);
    expect(screen.getByText('Vendor replies · 30 days')).toBeInTheDocument();
    expect(screen.queryByText('Letters in · 30 days')).toBeNull();
  });

  it('a failed count of letters in fails the replies figure alone (D6)', () => {
    mockData.current = {
      ...base,
      glance: { draftsPending: 1, sentLast30: 9, repliesLast30: null },
      failed: { ...noFailures, mail: true },
      failedSources: ['the count of letters in'],
    };
    render(<CommunicationsNext />);
    expect(screen.getByLabelText('Vendor replies · 30 days: could not be read')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Sent · 30 days: could not be/i)).toBeNull();
  });

  // ── ADR 0118: the legacy builders are retired from the rebuilt page ───────
  it('opens the house composer, not a template builder', () => {
    render(<CommunicationsNext />);
    expect(screen.queryByTestId('composer')).toBeNull();
    fireEvent.click(screen.getByText('Write a letter'));
    expect(screen.getByTestId('composer')).toBeInTheDocument();
  });

  it('opens the house letter library', () => {
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText("The house's letter templates"));
    expect(screen.getByTestId('letter-library')).toBeInTheDocument();
  });

  it('offers no template workshop at all', () => {
    render(<CommunicationsNext />);
    expect(screen.queryByText('Email template workshop')).toBeNull();
    expect(screen.queryByText('SMS template workshop')).toBeNull();
  });

  /**
   * The retirement as a RULE, not a habit.
   *
   * The two legacy builders still exist and the legacy `/communications` still
   * mounts them — that is ADR 0042's byte-for-byte promise and it is deliberate.
   * What must not come back is a rebuilt page importing them: the flag was
   * supposed to retire them, and a single `lazy(() => import(...))` slipped back
   * into any `next` file would quietly un-retire them with nothing failing.
   * Reading the source is the only check that can see that.
   */
  it('no rebuilt page imports the legacy template builders', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = join(process.cwd(), 'src', 'pages');
    const offenders: string[] = [];
    const walk = (dir: string, insideNext: boolean) => {
      // withFileTypes: the kind comes back WITH the entry, so there is no
      // separate stat of the same path to go stale between check and read.
      for (const dirent of readdirSync(dir, { withFileTypes: true })) {
        const entry = dirent.name;
        const full = join(dir, entry);
        if (dirent.isDirectory()) {
          walk(full, insideNext || entry === 'next');
          continue;
        }
        if (!insideNext || !/\.tsx?$/.test(entry)) continue;
        if (/\.test\.tsx?$/.test(entry)) continue;
        const source = readFileSync(full, 'utf8');
        // An IMPORT, not a mention: this file's own header explains what was
        // retired and names both builders, and a substring match would flag
        // the explanation as the offence.
        if (
          /(?:from|import\()\s*['"][^'"]*components\/documents\/(?:Gmail|SMS)TemplateBuilder/.test(
            source,
          )
        ) {
          offenders.push(full);
        }
      }
    };
    walk(root, false);
    expect(offenders).toEqual([]);
  });

  // ── ADR 0160 §113, Open item 3: senders and strangers moved here ──────────
  // r21 (2026-11-13): "Who is writing" moved into the Mail tab, so the tab
  // reaches strangers and held letters too. MailTab mounts it (MailTab.test).
  it('Letters no longer carries "Who is writing"; Mail does', async () => {
    render(<CommunicationsNext />);
    expect(screen.queryByTestId('who-is-writing')).toBeNull();
    render(<CommunicationsNext />, '/communications?tab=mail');
    // Its code arrives when the Mail tab draws it (a lazy chunk), behind a held place.
    expect(await within(screen.getByTestId('mail-tab-stub')).findByTestId('who-is-writing')).toBeInTheDocument();
  });

  /**
   * The sender and stranger reads must key their caches by house. The shared
   * `usePromotionsQueries` hooks do not (`['sender-reputation']`, `['prospects']`
   * are bare) and the house switcher does not clear the query cache — so a
   * value import of them here would show one house's trust ledger under another,
   * with a "Hold to trust" on it. Types may be imported; hooks may not.
   */
  it('no file here imports a HOOK from the un-keyed promotions queries', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(process.cwd(), 'src', 'pages', 'communications', 'next');
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const dirent of readdirSync(d, { withFileTypes: true })) {
        const full = join(d, dirent.name);
        if (dirent.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(dirent.name) && !/\.test\.tsx?$/.test(dirent.name)) {
          const source = readFileSync(full, 'utf8');
          if (/import\s+(?!type\b)[^;]*from\s*['"][^'"]*usePromotionsQueries['"]/.test(source)) offenders.push(full);
        }
      }
    };
    walk(dir);
    expect(offenders).toEqual([]);
  });

  it('says a gateway failure in words', () => {
    mockData.current = {
      ...base,
      hasData: false,
      isError: true,
      errorMessage: 'down',
      failed: { ...noFailures, history: true },
      failedSources: ['the letter counts'],
    };
    render(<CommunicationsNext />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Part of this page could not be read: the letter counts. That does not mean there is nothing there.',
    );
  });

  // ── ADR 0083, amended 2026-09-25 (founder: "amend ADR 0083") ─────────────
  // The house page names the three sources it owns. The report schedules (a
  // table no migration creates) and the Gmail watch (deployment plumbing, now
  // on the admin desk) are not on it, so neither can raise its banner.
  it('does not render the schedules card, the schedules figure or the Gmail watch line', () => {
    render(<CommunicationsNext />);
    expect(screen.queryByText(/Report schedules/i)).toBeNull();
    expect(screen.queryByText(/Scheduled reports/i)).toBeNull();
    expect(screen.queryByText(/Saved schedules could not be loaded/i)).toBeNull();
    expect(screen.queryByText(/Gmail inbound watch/i)).toBeNull();
    expect(screen.queryByText(/NOT configured/i)).toBeNull();
    // healthy owned sources: no banner at all
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // ── P4: every figure can say it failed, not only the history ──────────────
  it('a failed figure is distinguishable from an unanswered one', () => {
    mockData.current = {
      ...base,
      glance: { draftsPending: null, sentLast30: 9, repliesLast30: 2 },
      drafts: [],
      draftsKnown: false,
      failed: { ...noFailures, drafts: true },
      failedSources: ['the replies the house has written'],
    };
    render(<CommunicationsNext />);
    // the failed figure names its failure
    expect(screen.getByLabelText('To send: could not be read')).toBeInTheDocument();
    // the answered ones do not
    expect(screen.queryByLabelText(/Sent · 30 days: could not be/i)).toBeNull();
  });

  it('the banner names every failed owned source, not only the letter counts', () => {
    mockData.current = {
      ...base,
      glance: { draftsPending: null, sentLast30: null, repliesLast30: null },
      hasData: false,
      isError: true,
      errorMessage: 'history 500',
      drafts: [],
      draftsKnown: false,
      failed: { history: true, drafts: true },
      failedSources: ['the letter counts', 'the replies the house has written'],
    };
    render(<CommunicationsNext />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      'Part of this page could not be read: the letter counts and the replies the house has written. That does not mean there is nothing there.',
    );
    // COMMS-W33: no protocol, no bare dash standing for a word, no "in flight".
    expect(alert.querySelector('span')?.textContent).not.toMatch(/status code|in flight|—/);
    // and the retry is reachable when something other than the history failed
    expect(screen.getByText('Try again')).toBeInTheDocument();
  });

  // ── COMMS-W4 (2026-10-01): the rail says nothing about a channel it lacks ──
  it('the rail holds the two write acts and no paragraph about SMS', () => {
    render(<CommunicationsNext />);
    expect(screen.getByText('Write to a vendor')).toBeInTheDocument();
    expect(screen.queryByText(/SMS/)).toBeNull();
    expect(screen.queryByText(/stage for the messaging channel/i)).toBeNull();
  });

  // ── COMMS-W2 (2026-10-01): one place for everything waiting on a person ──
  it('counts the three waiting lists in one figure, and the heading agrees', () => {
    mockLetters.current = { ...mockLetters.current, data: { requests: [{ id: 'r1' }] } };
    mockDrafts.current = { ...mockDrafts.current, drafts: [
      { id: 'D1', providerId: 'p1', providerName: 'Bodega Álvaro', orderId: null, subject: 'A letter', to: 'v@x.example', category: null, creditId: null, body: 'Hello', createdAt: '2026-09-25T09:00:00Z' },
    ] };
    mockData.current = { ...base, drafts: [{ id: 'a1', orderId: 'o1' }, { id: 'a2', orderId: 'o2' }] };
    render(<CommunicationsNext />);
    expect(screen.getByText('To send · 4')).toBeInTheDocument();
    expect(screen.getByLabelText('To send')).toContainElement(screen.getByTestId('letter-requests-stub'));
  });

  it('says when an order’s draft stands in front of older ones (COMMS-W24)', () => {
    mockData.current = {
      ...base,
      drafts: [
        { id: 'a1', orderId: 'o1', orderNumber: 'PO-014', providerName: 'Bodega Álvaro', wineName: null, replaces: 1 },
        { id: 'a2', orderId: 'o2', orderNumber: 'PO-015', providerName: 'Cave Ruiz', wineName: null, replaces: 0 },
      ],
    };
    render(<CommunicationsNext />);
    expect(screen.getAllByTestId('draft-replaces')).toHaveLength(1);
    expect(screen.getByTestId('draft-replaces').textContent).toBe(
      'An earlier draft for this order was replaced by this one.',
    );
  });

  it('the waiting figure is unknown while any of its lists is unanswered', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: null };
    render(<CommunicationsNext />);
    expect(screen.getByText('To send · —')).toBeInTheDocument();
    expect(screen.queryByText('Nothing is waiting to be sent.')).toBeNull();
  });

  it('holds the room of the "Nothing is waiting" line while the count is unread, and lets go once it lands (p15-2)', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: null };
    const { unmount } = render(<CommunicationsNext />);
    const held = screen.getByRole('region', { name: 'To send' });
    expect(held).toHaveAttribute('data-hold', 'true');
    expect(held.style.minHeight).toBe('62px');
    unmount();
    mockDrafts.current = { ...mockDrafts.current, drafts: [] };
    render(<CommunicationsNext />);
    const settled = screen.getByRole('region', { name: 'To send' });
    expect(settled).not.toHaveAttribute('data-hold');
    expect(settled.style.minHeight).toBe('');
  });

  it('says plainly when nothing is waiting, once every list has answered', () => {
    render(<CommunicationsNext />);
    expect(screen.getByText('To send · 0')).toBeInTheDocument();
    expect(screen.getByText('Nothing is waiting to be sent.')).toBeInTheDocument();
  });

  // 2026-11-12: Mail says "waiting on you" for vendors owed a reply. Letters
  // counts letters not yet sent, so it never borrows those words.
  it('Letters never says "waiting on you": that is Mail’s count of vendors owed a reply', () => {
    mockLetters.current = { ...mockLetters.current, data: { requests: [{ id: 'r1' }] } };
    const { container } = render(<CommunicationsNext />);
    expect(screen.getByText('To send · 1')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/waiting on you/i);
    expect(container.querySelector('[aria-label*="waiting on you" i]')).toBeNull();
  });
});

describe('drafted letters (ADR 0230)', () => {
  const DRAFT = {
    id: 'D1',
    providerId: 'p1',
    providerName: 'Bodega Álvaro',
    orderId: null,
    subject: 'Credit request — invoice INV-77',
    to: 'orders@bodega.example',
    category: 'invoice_mismatch',
    creditId: 'c1',
    body: 'We are asking for a credit.',
    createdAt: '2026-09-25T09:00:00Z',
  };
  beforeEach(() => {
    mockDrafts.current = { drafts: [], failed: false, error: null, refetch: () => {} };
  });

  it('lists a waiting draft and opens it in the composer', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    expect(screen.getByTestId('composer').getAttribute('data-draft')).toBe('D1');
  });

  it("the credit's link opens its draft", () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    render(<CommunicationsNext />, '/communications?draft=D1');
    expect(screen.getByTestId('composer').getAttribute('data-draft')).toBe('D1');
  });

  it('a link to a letter that is no longer a draft says so', () => {
    render(<CommunicationsNext />, '/communications?draft=D1');
    expect(screen.queryByTestId('composer')).toBeNull();
    expect(screen.getByText(/no longer a draft/)).toBeInTheDocument();
  });

  it('a failed drafts read is unknown, not none', () => {
    mockDrafts.current = { drafts: null, failed: true, error: 'boom', refetch: () => {} };
    render(<CommunicationsNext />);
    expect(screen.getByText('The drafted letters could not be read (boom). That does not mean none are waiting.')).toBeInTheDocument();
    expect(screen.queryByText('No drafted letters are waiting.')).toBeNull();
  });

  it('for a staff member the drafts are not theirs: no card, no failure, and the link says whose they are (COMMS-W31)', () => {
    mockDrafts.current = { drafts: [], withheld: true, failed: false, error: null, refetch: () => {} };
    render(<CommunicationsNext />, '/communications?draft=D1');
    expect(screen.getByText('The letter this link points to is opened by an owner or manager of this house.')).toBeInTheDocument();
    expect(screen.queryByText(/no longer a draft/)).toBeNull();
    expect(screen.queryByText('Drafted, not sent')).toBeNull();
    expect(screen.queryByText(/unknown, not none/)).toBeNull();
  });
});

// COMMS-W19: the house counter's "Vendors waiting for a reply" act links here with
// `?reply=<orderId>` (shared batch 2, DASH-W16e).
describe('the counter link to a waiting reply', () => {
  const waiting = {
    id: 'a1',
    orderId: 'o1',
    orderNumber: 'PO-014',
    wineName: 'Albariño 2022',
    providerName: 'Bodega Álvaro',
    providerEmail: 'v@x.example',
    emailType: 'PRICE_INQUIRY',
    roundCount: 1,
    draftContent: 'Dear Bodega, could you hold 6 at $18.40?',
    createdAt: '2026-10-01T09:00:00Z',
    subject: 'Albariño 2022',
  };

  it('opens that order\'s drafted reply, as clicking its row does', () => {
    mockData.current = { ...base, drafts: [waiting] };
    render(<CommunicationsNext />, '/communications?reply=o1');
    expect(screen.getByText("The house's reply, drafted")).toBeInTheDocument();
    expect(screen.queryByTestId('reply-link-missing')).toBeNull();
  });

  // #567 audit note 2: the reader must match the link the counter builds, so
  // this one renders roomForAct's own path, with a key that needs encoding.
  // Since r36 mail gap 7 the counter counts the vendors Mail says are waiting,
  // and its link opens that vendor in Mail, not a drafted reply on Letters.
  it('the counter\'s own link opens Mail on the vendor (roomForAct)', () => {
    const room = roomForAct('threads', {
      id: 'vendor:p 1/é', vendor: null, orderNumber: null, channel: null,
      waitingSince: null, orderId: 'o1',
    });
    expect(room?.path).toBe(`/communications?tab=mail&with=${encodeURIComponent('vendor:p 1/é')}`);
    render(<CommunicationsNext />, room?.path ?? '');
    expect(screen.getByTestId('mail-tab-stub')).toBeInTheDocument();
    expect(screen.queryByText("The house's reply, drafted")).toBeNull();
  });

  it('says so when that reply is no longer waiting, and the note can be put away', () => {
    mockData.current = { ...base, drafts: [waiting] };
    render(<CommunicationsNext />, '/communications?reply=o9');
    expect(screen.queryByText("The house's reply, drafted")).toBeNull();
    expect(screen.getByTestId('reply-link-missing')).toHaveTextContent('That reply is no longer waiting.');
    fireEvent.click(screen.getByText('Dismiss'));
    expect(screen.queryByTestId('reply-link-missing')).toBeNull();
  });

  it('says the lookup failed, not that the reply is gone, when the drafts did not load', () => {
    mockData.current = { ...base, drafts: [], draftsKnown: false, failed: { ...noFailures, drafts: true } };
    render(<CommunicationsNext />, '/communications?reply=o1');
    expect(screen.getByTestId('reply-link-missing')).toHaveTextContent('could not be looked up');
    expect(screen.queryByText(/no longer waiting/)).toBeNull();
  });

  it('does not call a reply it opened "gone" once it is sent and leaves the list', () => {
    mockData.current = { ...base, drafts: [waiting] };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <MemoryRouter initialEntries={['/communications?reply=o1']}>
        <QueryClientProvider client={qc}>
          <CommunicationsNext />
        </QueryClientProvider>
      </MemoryRouter>
    );
    const { rerender } = rtlRender(tree());
    expect(screen.getByText("The house's reply, drafted")).toBeInTheDocument();
    mockData.current = { ...base, drafts: [] };
    rerender(tree());
    expect(screen.queryByTestId('reply-link-missing')).toBeNull();
  });

  it('drops the link from the address when the reply is closed', () => {
    mockData.current = { ...base, drafts: [waiting] };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Where() {
      const l = useLocation();
      return <output data-testid="where">{l.pathname + l.search}</output>;
    }
    rtlRender(
      <MemoryRouter initialEntries={['/communications?reply=o1']}>
        <QueryClientProvider client={qc}>
          <CommunicationsNext />
          <Where />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?reply=o1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave it waiting' })[0]);
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/communications\?tab=letters$/);
  });

  it('says nothing while the drafts are still being read', () => {
    mockData.current = { ...base, drafts: [], draftsKnown: false };
    render(<CommunicationsNext />, '/communications?reply=o1');
    expect(screen.queryByTestId('reply-link-missing')).toBeNull();
  });
});

// COMMS-W33 (founder, 2026-10-01: "A: keep, say when"). A page left open whose
// reads then fail keeps what it read, and every part says when that was.
describe('a read that fails after it answered (COMMS-W33)', () => {
  const AT = new Date();
  AT.setHours(20, 43, 0, 0);
  const at = AT.getTime();
  const reply = { id: 'a1', orderId: 'o1', orderNumber: 'PO-014', providerName: 'Bodega Álvaro', wineName: null, replaces: 0 };

  it('the figures keep their values and say when they are from', () => {
    mockData.current = {
      ...base,
      rows: [item({})],
      isError: true,
      hasData: true,
      errorMessage: 'Internal server error',
      historyAt: at,
      failed: { ...noFailures, history: true },
    };
    render(<CommunicationsNext />);
    expect(screen.getByLabelText('Sent · 30 days: 9 as it was at 20:43. It could not be read again.')).toHaveTextContent('9');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Part of this page could not be read again just now: the letter counts. What you see is as it was at 20:43.',
    );
  });

  it('the replies it read stay openable, under a line saying when, and the figure agrees', () => {
    mockData.current = { ...base, drafts: [reply], failed: { ...noFailures, drafts: true }, draftsError: 'boom', draftsAt: at };
    render(<CommunicationsNext />);
    expect(screen.getByTestId('open-drafted-reply')).toBeEnabled();
    expect(screen.getByTestId('drafts-stale')).toHaveTextContent(
      'Could not be read again (boom). This is as it was at 20:43; there may be more or fewer now.',
    );
    expect(screen.queryByText(/none can be opened/)).toBeNull();
    // one line under the rows, never a second one claiming there were none
    expect(screen.queryByTestId('drafts-unread')).toBeNull();
    expect(screen.getByLabelText('To send: 1 as it was at 20:43. It could not be read again.')).toBeInTheDocument();
  });

  it('a zero that could not be read again is not "nothing waiting"', () => {
    mockData.current = { ...base, drafts: [], failed: { ...noFailures, drafts: true }, draftsError: 'boom', draftsAt: at };
    render(<CommunicationsNext />);
    expect(screen.queryByText('Nothing is waiting to be sent.')).toBeNull();
    expect(screen.getByTestId('drafts-unread')).toHaveTextContent(
      'The replies the house has written could not be read again (boom). At 20:43 there were none; there may be some now.',
    );
  });

  it('a first read that failed says so, and a link to a reply is "could not be looked up"', () => {
    mockData.current = { ...base, drafts: [], draftsKnown: false, failed: { ...noFailures, drafts: true }, draftsError: 'boom' };
    render(<CommunicationsNext />, '/communications?reply=o1');
    expect(screen.getByTestId('drafts-unread')).toHaveTextContent(
      'The replies the house has written could not be read (boom). That does not mean none are waiting.',
    );
    expect(screen.getByTestId('reply-link-missing')).toHaveTextContent(
      'That reply could not be looked up: the replies the house has written could not be read.',
    );
  });

  it('a link to a reply is not called gone when the replies could not be read again', () => {
    mockData.current = { ...base, drafts: [reply], failed: { ...noFailures, drafts: true }, draftsError: 'boom', draftsAt: at };
    render(<CommunicationsNext />, '/communications?reply=o9');
    expect(screen.queryByText('That reply is no longer waiting.')).toBeNull();
    expect(screen.getByTestId('reply-link-missing')).toHaveTextContent('could not be looked up');
  });

  it('"Try again" re-reads every read on the page', () => {
    const book = vi.fn();
    const letters = vi.fn();
    const drafted = vi.fn();
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    mockData.current = { ...base, refetch: book, drafts: [], draftsKnown: false, failed: { ...noFailures, drafts: true }, draftsError: 'boom' };
    mockLetters.current = { ...mockLetters.current, refetch: letters };
    mockDrafts.current = { ...mockDrafts.current, refetch: drafted };
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Try again'));
    expect(book).toHaveBeenCalledTimes(1);
    expect(letters).toHaveBeenCalledTimes(1);
    expect(drafted).toHaveBeenCalledTimes(1);
    const keys = invalidate.mock.calls.map(([f]) => JSON.stringify((f as { queryKey?: unknown })?.queryKey));
    expect(keys).toEqual(expect.arrayContaining(['["comms-senders"]', '["comms-strangers"]', '["house-letter-queued"]']));
    invalidate.mockRestore();
  });
});

describe('words left in a sheet stay on the page (COMMS-W34)', () => {
  const DRAFT = {
    id: 'D1',
    providerId: 'p1',
    providerName: 'Bodega Álvaro',
    orderId: null,
    subject: 'Credit request — invoice INV-77',
    to: 'orders@bodega.example',
    category: 'invoice_mismatch',
    creditId: 'c1',
    body: 'We are asking for a credit.',
    createdAt: '2026-09-25T09:00:00Z',
  };
  beforeEach(() => {
    mockData.current = { ...base };
    mockDrafts.current = { drafts: [], failed: false, error: null, refetch: () => {} };
    mockHeld.current = null;
  });

  it("a drafted letter's stub quotes the paragraph that was changed, not the draft's opening", () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    mockHeld.current = { ...HELD_LETTER, subject: DRAFT.subject, body: `${DRAFT.body}\n\nFor both bottles, please.` };
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    fireEvent.click(screen.getByText('Leave with words'));
    const stub = screen.getByRole('group', { name: 'Held here · unwritten' });
    expect(stub).toHaveTextContent('“For both bottles, please.”');
    expect(stub).not.toHaveTextContent('We are asking for a credit.');
  });

  it('a letter left with words is held under Write a letter, and Resume opens it again', () => {
    render(<CommunicationsNext />);
    expect(screen.queryByRole('group', { name: 'Held here · unwritten' })).toBeNull();
    fireEvent.click(screen.getByText('Write a letter'));
    fireEvent.click(screen.getByText('Leave with words'));
    expect(screen.queryByTestId('composer')).toBeNull();
    const stub = screen.getByRole('group', { name: 'Held here · unwritten' });
    expect(stub).toHaveTextContent('Standing order — Six cases, as every week.');
    expect(stub).toHaveTextContent('To Bodega Álvaro. Not sent. Kept on this page until you leave it.');
    fireEvent.click(screen.getByText('Resume'));
    expect(screen.getByTestId('composer')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Held here · unwritten' })).toBeNull();
    // The stub (and its Resume button) is gone; the sheet's opener is the row's own button.
    expect(screen.getByText('Write a letter').closest('button')).toHaveFocus();
  });

  it('Discard empties the composer, and Put it back returns the words to it', () => {
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Write a letter'));
    const holding = screen.getByTestId('composer').getAttribute('data-mount');
    fireEvent.click(screen.getByText('Leave with words'));
    fireEvent.click(screen.getByText('Discard'));
    expect(screen.getByText('Discarded · nothing was written')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Write a letter'));
    // A fresh composer, not the one that was still holding the words.
    expect(screen.getByTestId('composer').getAttribute('data-mount')).not.toBe(holding);
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('');
    fireEvent.click(screen.getByText('Leave with words'));
    fireEvent.click(screen.getByText('Discard'));
    fireEvent.click(screen.getByText('Put it back'));
    expect(screen.getByRole('group', { name: 'Held here · unwritten' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Resume'));
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('Six cases, as every week.');
  });

  it('changes to a drafted letter are held under that letter, and reopen it with them', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('We are asking for a credit.');
    fireEvent.click(screen.getByText('Leave with words'));
    const stub = screen.getByRole('group', { name: 'Held here · unwritten' });
    expect(stub.closest('li')).toHaveTextContent('Credit request — invoice INV-77');
    expect(stub).toHaveTextContent('The drafted letter itself stays as it was');
    expect(screen.getByText('Discard my changes')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Resume'));
    expect(screen.getByTestId('composer').getAttribute('data-draft')).toBe('D1');
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('Six cases, as every week.');
    expect(screen.getByText('Credit request — invoice INV-77').closest('button')).toHaveFocus();
  });

  it('a drafted letter hands back its held file and reminder, and its stub says the file (r115 g4)', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    const WHOLE = { files: [{ id: 'f1', name: 'invoice.pdf', size: 1, uploadedAt: 5 }], remind: 'monday_0900' };
    mockHeld.current = { ...HELD_LETTER, ...WHOLE };
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    fireEvent.click(screen.getByText('Leave with words'));
    expect(screen.getByRole('group', { name: 'Held here · unwritten' })).toHaveTextContent('1 file attached');
    fireEvent.click(screen.getByText('Resume'));
    expect(JSON.parse(screen.getByTestId('composer').getAttribute('data-whole') ?? '')).toMatchObject(WHOLE);
  });

  it('discarded changes to a drafted letter reopen it as it was drafted', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    fireEvent.click(screen.getByText('Leave with words'));
    fireEvent.click(screen.getByText('Discard my changes'));
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('We are asking for a credit.');
  });

  it('discarded changes to a drafted letter can be put back inside the window', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    fireEvent.click(screen.getByText('Leave with words'));
    fireEvent.click(screen.getByText('Discard my changes'));
    expect(screen.getByText('Discarded · nothing was written')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Put it back'));
    fireEvent.click(screen.getByText('Resume'));
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('Six cases, as every week.');
  });

  it('a held letter and a held template sit side by side as two stubs, each with its own identity', () => {
    // Each hold counts from 1 in its own store; the two stubs are siblings, so
    // their keys must not collide (seen live: React's duplicate-key warning).
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText('Write a letter'));
    fireEvent.click(screen.getByText('Leave with words'));
    fireEvent.click(screen.getByText("The house's letter templates"));
    fireEvent.click(screen.getByText('Leave the template'));
    expect(screen.getAllByRole('group', { name: 'Held here · unwritten' })).toHaveLength(2);
    expect(err.mock.calls.flat().join(' ')).not.toMatch(/same key/);
    err.mockRestore();
  });

  it('an unsaved template is held under the templates, said as not saved, and handed back on Resume', () => {
    render(<CommunicationsNext />);
    fireEvent.click(screen.getByText("The house's letter templates"));
    expect(screen.getByTestId('letter-library').getAttribute('data-held')).toBe('');
    fireEvent.click(screen.getByText('Leave the template'));
    const stub = screen.getByRole('group', { name: 'Held here · unwritten' });
    expect(stub).toHaveTextContent('Price ask — Could you quote');
    expect(stub).toHaveTextContent('Not saved. Kept on this page until you leave it.');
    fireEvent.click(screen.getByText('Resume'));
    expect(screen.getByTestId('letter-library').getAttribute('data-held')).toBe('Could you quote');
    expect(screen.getByText("The house's letter templates").closest('button')).toHaveFocus();
    expect(screen.queryByRole('group', { name: 'Held here · unwritten' })).toBeNull();
  });
});

// COMMS-W35 (founder, 2026-10-01: "A: page + queue back"). What is open is in
// the address its links already use, so a refresh or a shared link keeps it.
describe('what the address keeps (COMMS-W35)', () => {
  const DRAFT = {
    id: 'D1',
    providerId: 'p1',
    providerName: 'Bodega Álvaro',
    orderId: null,
    subject: 'Credit request — invoice INV-77',
    to: 'orders@bodega.example',
    category: 'invoice_mismatch',
    creditId: 'c1',
    body: 'We are asking for a credit.',
    createdAt: '2026-09-25T09:00:00Z',
  };
  const waiting = {
    id: 'a1',
    orderId: 'o1',
    orderNumber: 'PO-014',
    wineName: 'Albariño 2022',
    providerName: 'Bodega Álvaro',
    providerEmail: 'v@x.example',
    emailType: 'PRICE_INQUIRY',
    roundCount: 1,
    draftContent: 'Dear Bodega, could you hold 6 at $18.40?',
    createdAt: '2026-10-01T09:00:00Z',
    subject: 'Albariño 2022',
  };
  function Where() {
    const l = useLocation();
    return <output data-testid="where">{l.pathname + l.search}</output>;
  }
  const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (client: QueryClient, at = '/communications?tab=letters') => (
    <MemoryRouter initialEntries={[at]}>
      <QueryClientProvider client={client}>
        <CommunicationsNext />
        <Where />
      </QueryClientProvider>
    </MemoryRouter>
  );
  beforeEach(() => {
    mockData.current = { ...base };
    mockDrafts.current = { drafts: [], failed: false, error: null, refetch: () => {} };
    mockHeld.current = null;
  });

  it('a drafted letter opened from its row is in the address until it closes', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    rtlRender(tree(qc()));
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?tab=letters&draft=D1');
    fireEvent.click(screen.getByText('Leave with words'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/communications\?tab=letters$/);
    // Resume writes it again; the held words still come back with it.
    fireEvent.click(screen.getByText('Resume'));
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?tab=letters&draft=D1');
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('Six cases, as every week.');
  });

  it('a letter sent from its sheet is not called "no longer a draft" while the sheet is still open', () => {
    mockDrafts.current = { ...mockDrafts.current, drafts: [DRAFT] };
    const client = qc();
    const { rerender } = rtlRender(tree(client));
    fireEvent.click(screen.getByText('Credit request — invoice INV-77'));
    mockDrafts.current = { ...mockDrafts.current, drafts: [] };
    rerender(tree(client));
    expect(screen.getByTestId('composer')).toBeInTheDocument();
    expect(screen.queryByText(/no longer a draft/)).toBeNull();
  });

  it('a drafted reply opened from its row is in the address until it closes, and sending it is not a lost link', () => {
    mockData.current = { ...base, drafts: [waiting] };
    const client = qc();
    const { rerender } = rtlRender(tree(client));
    fireEvent.click(screen.getByTestId('open-drafted-reply'));
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?tab=letters&reply=o1');
    mockData.current = { ...base, drafts: [] };
    rerender(tree(client));
    expect(screen.queryByTestId('reply-link-missing')).toBeNull();
    mockData.current = { ...base, drafts: [waiting] };
    rerender(tree(client));
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave it waiting' })[0]);
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/communications\?tab=letters$/);
  });
});

// COMMS-W36 (founder: "Page + queue shared", "Visible label"): the title names
// its own ink, so the old Dark theme a browser may still keep (`html.dark`,
// no control left since #576) cannot turn it pale on paper (it
// measured 1.13:1); the two lists inside "To send" are a level below
// it; and the tabs, which replaced the book (2026-11-07), name themselves.
describe('the outline and the title’s ink (COMMS-W36)', () => {
  beforeEach(() => {
    mockData.current = { ...base };
    mockDrafts.current = { drafts: [], failed: false, error: null, refetch: () => {} };
  });

  it('the title names its own ink', () => {
    render(<CommunicationsNext />);
    expect(screen.getByRole('heading', { level: 1, name: 'Communications' }).style.color).toBe('var(--ink-1, #211C16)');
  });

  it('reads as one outline: the waiting lists under "To send", the tabs named', () => {
    mockData.current = { ...base, drafts: [{ id: 'a1', orderId: 'o1' }, { id: 'a2', orderId: 'o2' }] };
    render(<CommunicationsNext />);
    // Only its level changed: the line it had as an h2 is kept, so nothing below it moves.
    expect(screen.getByRole('heading', { level: 3, name: 'The house has written · 2 waiting' }).style.lineHeight).toBe('2rem');
    expect(screen.queryByRole('heading', { level: 2, name: /The house has written/ })).toBeNull();
    const tabs = screen.getByRole('navigation', { name: 'Mail and letters' });
    expect(within(tabs).getAllByRole('tab').map((b) => b.textContent)).toEqual(['Mail · —', 'Letters']);
  });
});

// COMMS-W38 (founder: "#571's order, step 2 widened"): the tour keeps #571's job
// order; its second step points at the whole waiting region, so on a day with no
// drafted reply no step drops out ("Drafts waiting" is drawn only while one waits).
describe('the tour finds every step (COMMS-W38)', () => {
  beforeEach(() => {
    mockData.current = { ...base };
    mockDrafts.current = { drafts: [], failed: false, error: null, refetch: () => {} };
  });

  it('every Letters step’s element is on the page with nothing drafted, and no Mail step’s', () => {
    const { container } = render(<CommunicationsNext />);
    expect(container.querySelector('section[aria-label="Drafts waiting"]')).toBeNull();
    const found = communicationsTour.steps.map((s) => s.element).filter((el) => container.querySelector(el));
    expect(found).toEqual([
      'nav[aria-label="Mail and letters"]',
      'section[aria-label="To send"]',
      '[data-tour="comms-write"]',
    ]);
    expect(container.querySelector('[data-tour="comms-write"]')?.textContent).toMatch(/Write a letter/);
  });

  // r23 walk: started from Mail, the tour kept only its first step ("1/1"),
  // because both later steps are Letters' own. Mail's steps are proved on the
  // real tab in MailTab.test.tsx; here, Letters' steps must not be drawn on
  // Mail, and the shared first step must be.
  it('on Mail, the shared step is drawn and none of Letters’ steps', () => {
    const { container } = render(<CommunicationsNext />, '/communications?tab=mail');
    const letters = ['section[aria-label="To send"]', '[data-tour="comms-write"]'];
    expect(container.querySelector('nav[aria-label="Mail and letters"]')).not.toBeNull();
    for (const el of letters) expect(container.querySelector(el), el).toBeNull();
    expect(communicationsTour.steps.map((s) => s.element)).toEqual([
      'nav[aria-label="Mail and letters"]',
      '[data-tour="mail-status"]',
      'section[aria-label="People"]',
      'section[aria-label="Who is writing"]',
      ...letters,
    ]);
  });
});

// Mail and Letters (founder /goal 2026-11-07). The tab is URL state: Mail opens
// on a click or on ?tab=mail, ?with= or ?thread=; ?draft= and ?reply= keep
// opening on Letters exactly as before (spec h).
describe('Mail and Letters', () => {
  const waiting = {
    id: 'a1',
    orderId: 'o1',
    orderNumber: 'PO-014',
    wineName: 'Albariño 2022',
    providerName: 'Bodega Álvaro',
    providerEmail: 'v@x.example',
    emailType: 'PRICE_INQUIRY',
    roundCount: 1,
    draftContent: 'Dear Bodega, could you hold 6 at $18.40?',
    createdAt: '2026-10-01T09:00:00Z',
    subject: 'Albariño 2022',
  };
  function Where() {
    const l = useLocation();
    return <output data-testid="where">{l.pathname + l.search}</output>;
  }
  const at = (url: string) =>
    rtlRender(
      <MemoryRouter initialEntries={[url]}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <CommunicationsNext />
          <Where />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  const tabs = () => within(screen.getByRole('navigation', { name: 'Mail and letters' })).getAllByRole('tab');
  beforeEach(() => {
    mockData.current = { ...base };
    mockDrafts.current = { drafts: [], failed: false, error: null, refetch: () => {} };
    mockMailSummary.current = { data: undefined };
  });

  // A letter held on Letters, then a Mail sheet (write to a vendor, or a reply) opened and
  // closed empty: Resume on the stub must still hand back the held letter, not a blank sheet.
  it.each([
    ['stub write to vendor', 'data-write-to'],
    ['stub answer', 'data-answers'],
  ])('a held letter survives %s opened from Mail and closed empty', (opener, flag) => {
    at('/communications?tab=letters');
    fireEvent.click(screen.getByText('Write a letter'));
    fireEvent.click(screen.getByText('Leave with words'));
    expect(screen.getByRole('group', { name: 'Held here · unwritten' })).toBeInTheDocument();
    fireEvent.click(tabs()[0]);
    fireEvent.click(screen.getByText(opener));
    expect(screen.getByTestId('composer').getAttribute(flag)).toBe('true');
    fireEvent.click(screen.getByText('Close empty'));
    fireEvent.click(tabs()[1]);
    fireEvent.click(screen.getByText('Resume'));
    const composer = screen.getByTestId('composer');
    expect(composer.getAttribute('data-body')).toBe('Six cases, as every week.');
    expect(composer.getAttribute(flag)).toBe('');
  });

  // A reply opened from a Mail thread adds `reply=` to a Mail address; closing it leaves Mail.
  it('closing a reply opened from a Mail thread keeps the Mail tab and its person and thread', () => {
    mockData.current = { ...base, drafts: [waiting] };
    at('/communications?tab=mail&with=vendor:p1&thread=gm:t1');
    fireEvent.click(screen.getByText('stub open reply'));
    expect(screen.getByTestId('where')).toHaveTextContent(/reply=o1/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave it waiting' })[0]);
    const where = screen.getByTestId('where').textContent ?? '';
    expect(where).toContain('tab=mail');
    expect(where).not.toContain('tab=letters');
    expect(where).toMatch(/with=vendor/);
    expect(where).toMatch(/thread=gm/);
    expect(where).not.toContain('reply=');
    expect(screen.getByTestId('mail-tab-stub')).toBeInTheDocument();
  });

  // r107 mail-gap g4: a bare address opens Mail; only an address that names Letters opens Letters.
  it('a bare /communications opens on Mail and fires no Letters act', () => {
    at('/communications');
    expect(screen.getByTestId('mail-tab-stub')).toBeInTheDocument();
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Write a letter')).toBeNull();
    expect(screen.queryByText('Replies · 30 days')).toBeNull();
  });

  it('?tab=letters opens on Letters, with the one line that points to Mail where the book was', () => {
    at('/communications?tab=letters');
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('mail-tab-stub')).toBeNull();
    expect(screen.getByRole('region', { name: 'Every letter' })).toHaveTextContent(
      'Every letter in and out, by vendor and by thread, is under Mail.',
    );
    fireEvent.click(within(screen.getByRole('region', { name: 'Every letter' })).getByRole('button', { name: 'Mail' }));
    expect(screen.getByTestId('mail-tab-stub')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?tab=mail');
  });

  // r107 mail-gap g6: Mail's list reads neither the book nor the drafts.
  it.each([
    ['/communications', false],
    ['/communications?tab=mail', false],
    ['/communications?tab=mail&setup=1', false],
    ['/communications?tab=mail&thread=gm%3Aabc', true],
    ['/communications?tab=mail&with=vendor%3Ap1', true],
    ['/communications?tab=letters', true],
    ['/communications?draft=D1', true],
    ['/communications?reply=o1', true],
  ])('%s asks the data hook with enabled=%s', (url, enabled) => {
    at(url);
    expect(mockAsked.last).toEqual({ enabled });
  });

  it('from a bare address, Letters is named in the address, so a refresh keeps it', () => {
    at('/communications');
    fireEvent.click(tabs()[1]);
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?tab=letters');
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
  });

  it.each([['?tab=mail'], ['?with=vendor%3Ap1'], ['?thread=gm%3Aabc'], ['?setup=1'], ['?senders=open']])('%s opens on Mail', (q) => {
    at(`/communications${q}`);
    expect(screen.getByTestId('mail-tab-stub')).toBeInTheDocument();
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true');
    // Letters' own figures and lists stand with Letters.
    expect(screen.queryByText('Vendor replies · 30 days')).toBeNull();
    expect(screen.queryByRole('region', { name: 'To send' })).toBeNull();
  });

  // r107 mail-gap g3: the two places are a tablist; the arrows move and select as a click does.
  it('is a tablist with one Tab stop; ArrowRight/ArrowLeft/Home/End switch tab and the address, like a click', () => {
    at('/communications?tab=mail');
    expect(tabs().map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1']);
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    const list = screen.getByRole('tablist', { name: 'Mail and letters' });
    tabs()[0].focus();
    fireEvent.keyDown(tabs()[0], { key: 'ArrowRight' });
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs().map((t) => t.getAttribute('tabindex'))).toEqual(['-1', '0']);
    expect(document.activeElement).toBe(tabs()[1]);
    expect(screen.getByTestId('where')).not.toHaveTextContent('tab=mail');
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('where')).toHaveTextContent('/communications?tab=mail');
    expect(document.activeElement).toBe(tabs()[0]);
    fireEvent.keyDown(list, { key: 'End' });
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(tabs()[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs()[0].id);
  });

  // Spec (h): the counter's and the credit's links still land where they did.
  it('?reply= still opens the drafted reply on Letters', () => {
    mockData.current = { ...base, drafts: [waiting] };
    at('/communications?reply=o1');
    expect(screen.queryByTestId('mail-tab-stub')).toBeNull();
    expect(tabs()[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText("The house's reply, drafted")).toBeInTheDocument();
  });

  it('?draft= still opens the drafted letter on Letters', () => {
    mockDrafts.current = {
      ...mockDrafts.current,
      drafts: [
        {
          id: 'D1',
          providerId: 'p1',
          providerName: 'Bodega Álvaro',
          orderId: null,
          subject: 'Credit request — invoice INV-77',
          to: 'orders@bodega.example',
          category: 'invoice_mismatch',
          creditId: 'c1',
          body: 'We are asking for a credit.',
          createdAt: '2026-09-25T09:00:00Z',
        },
      ],
    };
    at('/communications?draft=D1');
    expect(screen.queryByTestId('mail-tab-stub')).toBeNull();
    expect(screen.getByTestId('composer').getAttribute('data-draft')).toBe('D1');
  });

  it('the Mail label carries the waiting count, and an em dash while it is unknown', () => {
    at('/communications');
    expect(tabs()[0]).toHaveTextContent('Mail · —');
  });

  it('the Mail label says the count once the summary answers', () => {
    mockMailSummary.current = {
      data: {
        waitingPeople: 3,
        oldestWaitAt: null,
        inToday: 0,
        outToday: 0,
        heldAtDoor: null,
        doors: { houseMailbox: { lastStoredAt: null }, whatsapp: { lastStoredAt: null }, mudavymMail: { lastStoredAt: null } },
        address: { configured: false, address: null },
      },
    };
    at('/communications');
    expect(tabs()[0]).toHaveTextContent('Mail · 3');
  });

  it('Letters leaves the person, thread, mail setup and the senders register behind', () => {
    at('/communications?tab=mail&with=vendor%3Ap1&thread=gm%3Aabc&setup=1&senders=open');
    fireEvent.click(tabs()[1]);
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/communications\?tab=letters$/);
    expect(screen.getByText('Vendor replies · 30 days')).toBeInTheDocument();
  });

  it("hands Mail the orders that have a drafted reply, and Mail's reply act opens it", () => {
    mockData.current = { ...base, drafts: [waiting] };
    at('/communications?thread=gm%3Aabc');
    expect(screen.getByTestId('mail-tab-stub').getAttribute('data-drafted')).toBe('o1');
    fireEvent.click(screen.getByText('stub open reply'));
    expect(screen.getByText("The house's reply, drafted")).toBeInTheDocument();
  });
});

// r109 mail-gap g2: a reply torn in a thread is held on that thread, in this tab.
describe('a half-written reply stays on its own thread (r109 g2)', () => {
  const KEY = 'mail-reply:u1:r1:gm:t1';
  const REPLY = { ...HELD_LETTER, to: null, subject: 'Re: Friday', body: 'Six cases, and the Rioja.', answers: 'v1' };
  beforeEach(() => {
    window.sessionStorage.clear();
    mockAuth.current = { user: { userId: 'u1', role: 'manager', restaurantId: 'r1' }, activeRole: 'manager', activeRestaurantId: 'r1' };
    mockHeld.current = REPLY;
  });

  it('a torn reply is held under its thread, never as a new letter, and Write a reply resumes it', () => {
    render(<CommunicationsNext />, '/communications?tab=mail');
    fireEvent.click(screen.getByText('stub write a reply'));
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('');
    fireEvent.click(screen.getByText('Leave with words'));
    expect(screen.queryByTestId('composer')).toBeNull();
    expect(JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null')).toMatchObject({
      words: { body: 'Six cases, and the Rioja.' },
      answer: { answers: 'v1' },
      personKey: 'vendor:p1',
    });
    fireEvent.click(screen.getByText('stub write a reply'));
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('Six cases, and the Rioja.');
    // Resumed, not let go: the words stay in the tab while the sheet is open.
    expect(window.sessionStorage.getItem(KEY)).not.toBeNull();
    // Write a letter opens on its own (empty) sheet, not on the reply.
    fireEvent.click(screen.getByRole('tab', { name: /Letters/ }));
    fireEvent.click(screen.getByText('Write a letter'));
    expect(screen.getByTestId('composer').getAttribute('data-body')).toBe('');
    expect(screen.queryByText(/Six cases, and the Rioja/)).toBeNull();
  });

  it('a held reply hands back its files, copies and reminder; who may be copied is the thread’s now (r115 g4)', () => {
    const WHOLE = { files: [{ id: 'f1', name: 'invoice.pdf', size: 1, uploadedAt: 5 }], copied: ['ali@x.example'], remind: 'monday_0900' };
    mockHeld.current = { ...REPLY, ...WHOLE };
    mockOffer.current = ['ali@x.example'];
    render(<CommunicationsNext />, '/communications?tab=mail');
    fireEvent.click(screen.getByText('stub write a reply'));
    fireEvent.click(screen.getByText('Leave with words'));
    mockOffer.current = ['deniz@x.example'];
    fireEvent.click(screen.getByText('stub write a reply'));
    // Held with no address chosen: still that vendor's reply.
    expect(JSON.parse(screen.getByTestId('composer').getAttribute('data-whole') ?? '')).toEqual({ providerId: 'p1', ...WHOLE, alsoTo: ['deniz@x.example'] });
    mockOffer.current = undefined;
  });

  it('a queued reply (202) lets the words go', () => {
    render(<CommunicationsNext />, '/communications?tab=mail');
    fireEvent.click(screen.getByText('stub write a reply'));
    fireEvent.click(screen.getByText('Leave with words'));
    fireEvent.click(screen.getByText('stub write a reply'));
    fireEvent.click(screen.getByText('Queue it'));
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a reply closed with nothing to keep leaves nothing in the tab', () => {
    render(<CommunicationsNext />, '/communications?tab=mail');
    fireEvent.click(screen.getByText('stub write a reply'));
    fireEvent.click(screen.getByText('Leave with words'));
    fireEvent.click(screen.getByText('stub write a reply'));
    fireEvent.click(screen.getByText('Leave unchanged'));
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });
});
