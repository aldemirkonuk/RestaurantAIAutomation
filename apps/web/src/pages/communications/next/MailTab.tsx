/**
 * The Mail tab of /communications (founder /goal 2026-11-07: "a little tab as
 * mail inside /communication to access all the convos with people"; sw-walk
 * mail proposal §2.1-2.3, Phase C L9 narrowed). A people page, so it stays
 * simple: one sentence of who is waiting, one status line ("Connected · last
 * letter 4 min ago" or "Not connected"), one row per person, their threads,
 * then the thread. The only dense surface is the intake sheet behind the
 * status line.
 *
 * The address is the state (proposal F11): `?with=vendor:<id>` opens a
 * person's threads and `?thread=<thread_key>` opens a thread, so a refresh, a
 * shared link and Back all keep it. Opening one pushes a history entry, so
 * the browser's Back steps thread → person → everyone and stays on
 * /communications (QA round 16, N2). The in-app Back steps that history, or
 * replaces the address on a link opened cold, so it never leaves the page.
 *
 * `?setup=1` opens the mail setup (MailSetup.tsx): reached from the status
 * line, from an empty list, from "Not connected", and from Connections.
 *
 * Only vendor mail is stored as threads (`storedKinds`), so there are no Team,
 * Guests or Strangers chips; a quiet line says what the list does not cover
 * (F5). A stranger's letter and a letter held because its sender could not be
 * confirmed live in "Who is writing" (email_prospects), which the page hands
 * in as `whoIsWriting` and this tab draws under the people list (r21,
 * 2026-11-13): the tab is where every person who writes is reached.
 * `?senders=open` opens that register, which is where those notices link.
 */

import { MailNoticeAct } from '../../../components/notifications/MailNoticeAct';
import { type CSSProperties, lazy, type ReactNode, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MailForward } from './Compose/ForwardBits';
import { ReplyHoldsContext } from './held-words';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Mail, MessageCircle } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { EM, MONO, SANS, failedReadWords, fmtWhen, managesHouse } from './cm-format';
import { IntakeHealthSheet } from './IntakeHealthSheet';
import { FadeAway, MailMotionStyles, enterDelay, prefersReducedMotion, useArriveFocus, useEnteringKeys, useViewPlace } from './mail-motion';
import { PersonHeldBy } from './PersonHeldBy';
import type { LetterFacts } from './MailThread';
import { CODE_HOLD_PANEL_PX, CodeHold, loaders, warmMailSetup, warmMailThread, whoSlotPx } from './mail-code';

// The letters are read only once a thread is opened, so their code is fetched then;
// the tab says it is opening them while it arrives.
const MailThread = lazy(() => loaders.thread().then((m) => ({ default: m.MailThread })));
// The setup page is read only after its entry is clicked, so its code is too.
const MailSetup = lazy(() => loaders.setup().then((m) => ({ default: m.MailSetup })));
import {
  BACK_FROM_NOT_NOW,
  MAIL_KIND_FILTERS,
  READS_ALL_SWITCH_OFF_WORDS,
  READ_ALL_OFFER,
  READ_ALL_OFFER_WORDS,
  readScopeLine,
  kindEmptyWords,
  kindPartialWords,
  mailKindOf,
  readAllConsentPath,
  type MailKindFilter,
  NEW_TO_YOU,
  channelWords,
  emptyListWords,
  headerSentence,
  waitingChipWords,
  noAnswerWords,
  NO_ANSWER_CHIP,
  NO_ANSWER_EMPTY,
  waitingOn,
  type WaitingOn,
  lastWriterWords,
  NOTES_ONLY_TITLE,
  NOTES_ONLY_WORDS,
  firstWords,
  houseMailboxStatus,
  MAIL_SEARCH_MAX,
  MAIL_HEADER_RESERVE,
  MAIL_HEADER_RESERVE_HELD,
  MAIL_HEADLINE_HOLD,
  READ_SCOPE_HOLD,
  mailSearchTerm,
  markedParts,
  mailStatusLine,
  searchEmptyWords,
  setupLinkWords,
  storedKindsLine,
  storesNonVendor,
  threadCountWords,
  todayLine,
  unsentWords,
  unsentChipRefused,
  unsentChipText,
  threadHeading,
  type MailAnswer,
  type MailboxReader,
  type MailPersonRow,
  type TestArrival,
} from './mail-format';
import {
  useMailIntake,
  useMailListsFollowSummary,
  useMailLookAhead,
  useMailPeople,
  useReadAllGrants,
  useReadAllOffered,
  useStopReadingAll,
  useMailSender,
  useHouse,
  useMailSummary,
  useMailThreads,
  useMailPerson,
} from './useMailData';
import { useMailSetup } from './useMailSetup';
import { RetryRead, useReadAgain } from './MailRetry';
import { hasModifier, inOverlay, isTypingTarget, listMove } from './mail-keys';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RemindersDue, remindersQueryOptions } from './RemindersDue';
import { TheyAreAVendor } from './GuestIsVendor';
import { MailPersonCard } from './MailPersonCard';
import { ChooseBox, MailChoose, useChooseRow, useGoneKeys } from './MailChoose';
import { PersonFiles } from './MailPersonFiles';

const SR_ONLY = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const;
const QUIET = { fontSize: 11.5, color: 'var(--ink-4, #665D50)' } as const;
const LINK_BUTTON = {
  background: 'none',
  border: 0,
  padding: 0,
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--seal-deep, #14515C)',
} as const;

function Glyphs({ channels }: { channels: string[] }) {
  return (
    <span className="flex items-center gap-1" style={{ color: 'var(--ink-4, #665D50)' }}>
      {channels.map((c) =>
        c.toLowerCase() === 'whatsapp' ? (
          <MessageCircle key={c} size={12} strokeWidth={1.75} aria-label={channelWords(c)} role="img" />
        ) : (
          <Mail key={c} size={12} strokeWidth={1.75} aria-label={channelWords(c)} role="img" />
        ),
      )}
    </span>
  );
}

function WaitingDot({ on }: { on: WaitingOn }) {
  return (
    <span
      role="img"
      aria-label={`waiting on ${on}`}
      style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--seal, #1A5E6B)', flex: 'none', alignSelf: 'center' }}
    />
  );
}

/**
 * "New" on a row whose newest vendor letter this person has not been shown
 * (r36 mail gap 6). Drawn only for `true`: unknown (null) and an older
 * gateway (absent) draw nothing, and the row's other facts still stand.
 */
function NewChip({ on }: { on: boolean | null | undefined }) {
  return (
    <FadeAway show={on === true}>
      <span
        data-testid="new-to-you"
        style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--seal, #1A5E6B)', alignSelf: 'center', flex: 'none', position: 'relative' }}
      >
        <span style={SR_ONLY}>{NEW_TO_YOU}</span>
      </span>
    </FadeAway>
  );
}

/** The newest letter to this person has not left; the row says so (r43 w3 finding 4). */
/** "No answer · 4 days": quiet, still, and only when the house wrote last (r108 mail-gap g7). */
function NoAnswerChip({ p }: { p: MailPersonRow }) {
  const words = noAnswerWords(p, Date.now());
  if (words === null) return null;
  return (
    <span
      data-testid="mail-no-answer"
      style={{
        fontFamily: MONO,
        fontSize: 11,
        padding: '2px 7px',
        borderRadius: 4,
        border: '1px solid var(--paper-2, #EAE4D8)',
        color: 'var(--ink-4, #665D50)',
        alignSelf: 'center',
      }}
    >
      {words}
    </span>
  );
}

function UnsentChip({ status }: { status: string | null | undefined }) {
  const words = unsentChipText(status);
  if (words === null) return null;
  // Refused tone (the thread's letter-refused colour) for a letter that did not leave or did not arrive.
  const refused = unsentChipRefused(status);
  return (
    <span
      data-testid="mail-unsent"
      data-tone={refused ? 'refused' : 'pending'}
      style={{
        fontFamily: MONO,
        fontSize: 11,
        padding: '2px 7px',
        borderRadius: 4,
        border: refused ? '1px solid var(--alarm-deep, #8C3322)' : '1px dashed var(--ink-4, #665D50)',
        color: refused ? 'var(--alarm-deep, #8C3322)' : 'var(--ink-2, #4F473C)',
        alignSelf: 'center',
      }}
    >
      {words}
    </span>
  );
}

/**
 * What the list shows while its first read is in flight (r41 mail gap 7): the
 * words, and four quiet bars the height of a person's row, so the page does not
 * collapse to one line and jump when the people arrive. The bars are for the
 * eye only; the words are what is read aloud.
 */
/** The search box's hint: the all-kinds view finds a person by the name the row shows (r104 walk finding 2). */
const SEARCH_PLACEHOLDER_ALL = 'Find someone by name, address, subject, order number or word';
const SEARCH_PLACEHOLDER_VENDOR = 'Find a vendor, subject, order number or word';

/** A person's row measured at 60 px at 375, 768 and 1280 wide (r54 walk); a long snippet wraps to 83 at 375. */
const PERSON_ROW_MIN = 60;

/** How many placeholder bars to draw when this house has not been read yet in this tab. */
const PLACEHOLDER_DEFAULT = 4;
/** A long list is not drawn as a long block of bars: the page below the fold does not need holding. */
const PLACEHOLDER_MAX = 10;

function rowCountKey(house: string): string {
  return `mail-people-rows:${house}`;
}

/** The row count last seen for this house in this tab, or the default. Storage may be absent or throw. */
export function readLastRowCount(house: string): number {
  try {
    const raw = house ? window.sessionStorage.getItem(rowCountKey(house)) : null;
    const n = raw === null ? NaN : Number(raw);
    if (!Number.isInteger(n) || n < 1) return PLACEHOLDER_DEFAULT;
    return Math.min(n, PLACEHOLDER_MAX);
  } catch {
    return PLACEHOLDER_DEFAULT;
  }
}

export function rememberRowCount(house: string, count: number): void {
  if (!house || !Number.isInteger(count) || count < 0) return;
  try {
    // An empty house draws the default again, not a stale count.
    if (count === 0) window.sessionStorage.removeItem(rowCountKey(house));
    else window.sessionStorage.setItem(rowCountKey(house), String(Math.min(count, PLACEHOLDER_MAX)));
  } catch {
    /* storage blocked: the next load draws the default count */
  }
}

/** The first-page list is a different height on a phone (long snippets wrap), so the height is kept per width class. */
function listHeightKey(house: string): string {
  const narrow = typeof window !== 'undefined' && window.innerWidth < 640;
  return `mail-people-height:${house}:${narrow ? 'narrow' : 'wide'}`;
}

/** The height the settled first-page list measured last time in this tab, or null when unknown. Storage may throw. */
export function readLastListHeight(house: string): number | null {
  try {
    const raw = house ? window.sessionStorage.getItem(listHeightKey(house)) : null;
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 1 ? n : null;
  } catch {
    return null;
  }
}

export function rememberListHeight(house: string, px: number): void {
  if (!house || !Number.isFinite(px) || px < 1) return;
  try {
    window.sessionStorage.setItem(listHeightKey(house), String(Math.round(px)));
  } catch {
    /* storage blocked: the bars hold their own height instead */
  }
}

/**
 * The header block's own settled height, kept per house and width class as the
 * list's is (r108 mail-r108-6): a repeat load starts at the height the block
 * settled at, so a headline or status line that wraps differently from the
 * class reserve moves nothing.
 */
function headerHeightKey(house: string): string {
  const narrow = typeof window !== 'undefined' && window.innerWidth < 768;
  return `mail-header-height:${house}:${narrow ? 'narrow' : 'wide'}`;
}

export function readLastHeaderHeight(house: string): number | null {
  try {
    const raw = house ? window.sessionStorage.getItem(headerHeightKey(house)) : null;
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 1 ? n : null;
  } catch {
    return null;
  }
}

export function rememberHeaderHeight(house: string, px: number): void {
  if (!house || !Number.isFinite(px) || px < 1) return;
  try {
    window.sessionStorage.setItem(headerHeightKey(house), String(Math.ceil(px)));
  } catch {
    /* storage blocked: the next load holds the class reserve */
  }
}

/**
 * The status line is placed over the bars, not above them, so it adds no height:
 * the list is exactly as tall as the rows that will replace it. role="status" is
 * a polite live region, so the words are still read aloud.
 */
function PeoplePlaceholder({ rows, heldHeight }: { rows: number; heldHeight: number | null }) {
  return (
    // heldHeight is what the settled list measured last time: bars of one fixed height cannot match rows that wrap.
    <div data-testid="people-placeholder" style={{ position: 'relative', minHeight: heldHeight ?? undefined }}>
      <p
        role="status"
        aria-live="polite"
        data-testid="people-placeholder-status"
        style={{ position: 'absolute', top: 8, right: 4, margin: 0, padding: '0 4px', background: 'var(--paper-0, #FAF7F1)', ...QUIET }}
      >
        Reading the mail…
      </p>
      <ul aria-hidden="true" style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
        {Array.from({ length: rows }, (_, i) => i).map((i) => (
          <li
            key={i}
            data-testid="people-placeholder-row"
            aria-hidden="true"
            style={{ borderBottom: '1px solid var(--paper-2, #EAE4D8)', padding: '10px 4px', display: 'grid', gap: 6, minHeight: PERSON_ROW_MIN }}
          >
            <span style={{ height: 13, width: `${42 + ((i * 17) % 30)}%`, borderRadius: 4, background: 'var(--paper-2, #EAE4D8)' }} />
            <span style={{ height: 11, width: '30%', borderRadius: 4, background: 'var(--paper-2, #EAE4D8)', opacity: 0.4 }} />
            <span style={{ height: 11, width: '70%', borderRadius: 4, background: 'var(--paper-2, #EAE4D8)', opacity: 0.6 }} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const KIND_WORD = { vendor: 'vendor', team: 'team', guest: 'guest' } as const;
const NO_NAME = {
  vendor: 'A vendor with no name on file',
  team: 'A team member with no name on file',
  guest: 'A guest with no name on file',
} as const;

function PersonRow({
  p,
  on,
  onOpen,
  onLook,
  enterPlace,
  tabStop = true,
  term = '',
}: {
  p: MailPersonRow;
  on: WaitingOn;
  onOpen: () => void;
  onLook: () => void;
  /** The search term, '' for none: with one, a row that has the words shows them marked. */
  term?: string;
  enterPlace?: number;
  /** The one row in the Tab order; the arrows reach the rest (roving tabindex). */
  tabStop?: boolean;
}) {
  const unsent = unsentWords(p.unsentStatus ?? null);
  const draft = useContext(ReplyHoldsContext)?.people.has(p.key) ?? false;
  // r114 mail-gap g4: in Choose the whole row is the checkbox; it fades out after "No reply needed".
  const choose = useChooseRow(p.key);
  const choosing = choose?.choosing === true;
  return (
    <li
      className={choose?.leaving ? 'mail-leave' : enterPlace === undefined ? undefined : 'mail-fade-in'}
      data-entering={enterPlace === undefined ? undefined : ''}
      style={{ borderBottom: '1px solid var(--paper-2, #EAE4D8)', ...(enterPlace === undefined ? {} : enterDelay(enterPlace)) }}
    >
      <button
        type="button"
        data-testid="mail-person"
        data-mail-key={p.key}
        tabIndex={tabStop ? 0 : -1}
        onClick={choosing ? choose!.toggle : onOpen}
        {...(choosing ? { role: 'checkbox', 'aria-checked': choose!.checked } : {})}
        // The person's threads are read ahead (#1791) and the thread's code is fetched (#2094) on one look.
        onPointerEnter={() => {
          onLook();
          warmMailThread();
        }}
        onFocus={() => {
          onLook();
          warmMailThread();
        }}
        onTouchStart={onLook}
        className="cm-row grid w-full gap-0.5 px-1 py-2.5 text-left"
        style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: SANS, minHeight: PERSON_ROW_MIN }}
      >
        {/* Line one holds three things: the waiting dot, the name, the time (r102 critic 4). */}
        <span className="flex items-baseline gap-2">
          {choosing && <ChooseBox checked={choose!.checked} />}
          {p.waiting && <WaitingDot on={on} />}
          <NewChip on={p.newToYou} />
          <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-1, #211C16)', overflowWrap: 'anywhere' }}>
            {p.name ?? NO_NAME[mailKindOf(p)]}
          </span>
          {draft && (
            // r109 mail-gap g2: a reply to them is held in this tab. Quiet, and drawn with no motion.
            <span data-testid="mail-person-draft" style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', flex: 'none' }}>
              Draft
            </span>
          )}
          <span className="ml-auto" style={{ fontFamily: MONO, fontSize: 12, color: 'var(--ink-4, #665D50)', flex: 'none' }}>
            {fmtWhen(p.lastAt)}
          </span>
        </span>
        {/* Line two is quiet: what kind, by what road, which order, how many threads, unsent. */}
        <span data-testid="person-facts" className="flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ fontSize: 11.5, color: 'var(--ink-4, #665D50)' }}>
          <span data-testid="person-kind" style={QUIET}>
            {KIND_WORD[mailKindOf(p)]}
          </span>
          <Glyphs channels={p.channels} />
          {p.newestOpenOrderNumber && (
            <span
              style={{
                fontFamily: MONO,
                fontSize: 11,
                letterSpacing: '0.06em',
                padding: '2px 7px',
                borderRadius: 4,
                border: '1px solid var(--paper-2, #EAE4D8)',
                color: 'var(--ink-2, #4F473C)',
              }}
            >
              order {p.newestOpenOrderNumber}
            </span>
          )}
          {typeof p.heldThreads === 'number' ? (
            p.heldThreads > 1 && <span style={QUIET}>{p.heldThreads} threads you have</span>
          ) : (
            p.openThreads > 1 && <span style={QUIET}>{p.openThreads} open threads</span>
          )}
          <UnsentChip status={p.unsentStatus} />
          <NoAnswerChip p={p} />
          {p.backFromNotNow && (
            <span data-testid="person-back-from-not-now" style={QUIET}>
              {BACK_FROM_NOT_NOW}
            </span>
          )}
          <PersonHeldBy heldBy={p.heldBy} fade={!prefersReducedMotion()} />
        </span>
        {term && p.hitLine ? (
          // The words that matched, in the newest letter that holds them: the term is marked, nothing animates.
          // It may run to three lines, so a match in the middle is never cut off at a phone's width.
          <span
            data-testid="person-hit"
            style={{
              fontSize: 12,
              color: 'var(--ink-2, #4F473C)',
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              overflowWrap: 'anywhere',
              maxWidth: '100%',
            }}
          >
            {markedParts(p.hitLine, term).map((part, i) =>
              part.hit ? (
                <mark
                  key={i}
                  style={{ background: 'var(--seal-tint, rgba(26,94,107,.14))', color: 'var(--ink-1, #211C16)', borderRadius: 2 }}
                >
                  {part.text}
                </mark>
              ) : (
                <span key={i}>{part.text}</span>
              ),
            )}
          </span>
        ) : (
          <span
            style={{
              fontSize: 12,
              color: 'var(--ink-2, #4F473C)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '100%',
            }}
          >
            {p.lastLine ?? EM}
          </span>
        )}
        {unsent && (
          <span data-testid="person-unsent" style={{ fontSize: 11.5, color: 'var(--warn, #96601A)', overflowWrap: 'anywhere' }}>
            {unsent}
          </span>
        )}
      </button>
    </li>
  );
}

function PersonThreads({
  on,
  withKey,
  search = '',
  onClearSearch,
  onBack,
  onOpenThread,
  onWriteTo,
  onRefiled,
  arrivedKey = null,
  mayReadHouseAddresses = false,
  showFiles = false,
  onShowFiles,
}: {
  on: WaitingOn;
  withKey: string;
  /** The search term in the address (r115 mail-r115-4): threads that hold its words lead the list. */
  search?: string;
  onClearSearch?: () => void;
  onBack: () => void;
  onOpenThread: (key: string) => void;
  /** Present only for an owner or a manager; a vendor person page then offers "Write to". */
  onWriteTo?: (providerId: string) => void;
  /** Present only for an owner or a manager; a guest's page then offers "They are a vendor…" (r112 g6). */
  onRefiled?: (key: string) => void;
  /** The thread just marked as new: its row takes `.mail-arrive` once. */
  arrivedKey?: string | null;
  /** An owner or a manager: the "Who they are" block reads the house's own addresses (r113 g1). */
  mayReadHouseAddresses?: boolean;
  /** The Files view instead of the threads (r113 g2); kept in the address as `files=1`. */
  showFiles?: boolean;
  onShowFiles?: (on: boolean) => void;
}) {
  const q = useMailThreads(withKey, search);
  // Asked with the threads, not after them, so "Who they are" is usually there with the h2.
  useMailPerson(withKey);
  const lookAhead = useMailLookAhead();
  const pages = q.data?.pages ?? [];
  const person = pages[0]?.person ?? null;
  const loaded = pages.flatMap((p) => p.threads);
  // With words: the page names every thread that holds them (null = that read failed, which is not
  // "none"). Those lead the list, and the list reads on until each of them is in.
  const hits = search ? pages[0]?.hits : undefined;
  const hitSet = Array.isArray(hits) ? new Set(hits) : null;
  const [onlyHits, setOnlyHits] = useState(false);
  const heldKeys = new Set(loaded.map((t) => t.key));
  const missingHit = hitSet !== null && [...hitSet].some((k) => !heldKeys.has(k));
  const readingOn = missingHit && q.hasNextPage;
  useEffect(() => {
    if (readingOn && !q.isFetchingNextPage && !q.isFetchNextPageError) void q.fetchNextPage();
  }, [readingOn, q.isFetchingNextPage, q.isFetchNextPageError, loaded.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const threads = hitSet
    ? onlyHits
      ? loaded.filter((t) => hitSet.has(t.key))
      : [...loaded.filter((t) => hitSet.has(t.key)), ...loaded.filter((t) => !hitSet.has(t.key))]
    : loaded;
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const again = useReadAgain(q, headingRef, withKey);
  const arrive = useArriveFocus();
  return (
    <section aria-label="Threads" className="grid gap-3" style={{ fontFamily: SANS }}>
      <button type="button" onClick={onBack} className="mail-act" style={{ ...LINK_BUTTON, justifySelf: 'start' }}>
        ← Everyone
      </button>
      {again.failed ? (
        <p role="alert" data-testid="threads-unread" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
          These threads could not be read ({failedReadWords(again.error)}). That does not mean there are none.{' '}
          <RetryRead testId="threads-read-again" busy={again.busy} onClick={again.onPress} onRetry={() => void q.refetch()} />
        </p>
      ) : !q.data ? (
        <p style={{ margin: 0, ...QUIET }}>Reading the threads…</p>
      ) : !person ? (
        <p role="status" data-testid="threads-missing" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
          This house has no mail with that person.
        </p>
      ) : (
        <>
          <h2
            ref={(el) => {
              headingRef.current = el;
              arrive(el);
            }}
            tabIndex={-1} style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--ink-1, #211C16)', overflowWrap: 'anywhere', outline: 'none' }}>
            {person.name ?? 'A vendor with no name on file'} <span style={QUIET}>{KIND_WORD[mailKindOf(person)]}</span>
          </h2>
          <MailPersonCard withKey={withKey} kind={mailKindOf(person)} mayReadHouseAddresses={mayReadHouseAddresses} />
          {onWriteTo && mailKindOf(person) === 'vendor' && person.providerId ? (
            <button
              type="button"
              data-testid="mail-write-to"
              onClick={() => onWriteTo(person.providerId as string)}
              className="mail-act"
              style={{ ...LINK_BUTTON, justifySelf: 'start' }}
            >
              Write to {person.name ?? 'this vendor'}
            </button>
          ) : null}
          {onRefiled && mailKindOf(person) === 'guest' ? (
            <TheyAreAVendor withKey={withKey} name={person.name} houseName={null} onRefiled={onRefiled} />
          ) : null}
          {onShowFiles && (
            <div role="group" aria-label="Show" data-testid="person-view" className="flex flex-wrap gap-2">
              <Chip on={!showFiles} onClick={() => onShowFiles(false)}>
                Threads
              </Chip>
              <Chip on={showFiles} onClick={() => onShowFiles(true)}>
                Files
              </Chip>
            </div>
          )}
          {showFiles ? (
            <PersonFiles withKey={withKey} name={person.name} onOpenThread={onOpenThread} />
          ) : (
          <>
          {search !== '' && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="threads-search-line" style={{ fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
              <span>Words: “{search}”</span>
              {hits === null ? (
                <span role="alert" data-testid="threads-hits-unread">
                  Which threads hold the words could not be read.{' '}
                  <RetryRead testId="threads-hits-read-again" busy={q.isFetching} onRetry={() => void q.refetch()} />
                </span>
              ) : hitSet ? (
                <Chip on={onlyHits} onClick={() => setOnlyHits((v) => !v)}>
                  Only threads with the words
                </Chip>
              ) : null}
              {onClearSearch && (
                <button type="button" data-testid="threads-search-clear" onClick={onClearSearch} className="mail-act" style={LINK_BUTTON}>
                  Clear
                </button>
              )}
            </div>
          )}
          {hitSet && hitSet.size === 0 && (
            <p role="status" data-testid="threads-no-hits" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
              No thread with this person holds those words.
            </p>
          )}
          {readingOn && !q.isFetchNextPageError && (
            <p role="status" data-testid="threads-hits-reading" style={{ margin: 0, ...QUIET }}>
              Reading on for the threads that hold the words…
            </p>
          )}
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
            {threads.map((t) => (
              <li key={t.key} style={{ borderBottom: '1px solid var(--paper-2, #EAE4D8)' }}>
                <button
                  type="button"
                  data-testid="mail-thread-row"
                  data-mail-key={t.key}
                  onClick={() => onOpenThread(t.key)}
                  onPointerEnter={() => {
                    lookAhead.thread(t.key, withKey);
                    warmMailThread();
                  }}
                  onFocus={() => {
                    lookAhead.thread(t.key, withKey);
                    warmMailThread();
                  }}
                  onTouchStart={() => lookAhead.thread(t.key, withKey)}
                  className={`cm-row grid w-full gap-0.5 px-1 py-2.5 text-left${arrivedKey === t.key ? ' mail-arrive' : ''}`}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: SANS }}
                >
                  <span className="flex flex-wrap items-baseline gap-2">
                    {t.waiting && <WaitingDot on={on} />}
                    <NewChip on={t.newToYou} />
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-1, #211C16)', overflowWrap: 'anywhere' }}>
                      <ThreadRowTitle subject={t.subject} name={person.name} words={t.firstWords} notesOnly={t.notesOnly === true} />
                    </span>
                    {t.orderNumber && (
                      <span style={{ fontFamily: MONO, fontSize: 11, color: 'var(--ink-2, #4F473C)' }}>order {t.orderNumber}</span>
                    )}
                    <span className="ml-auto" style={{ fontFamily: MONO, fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
                      {fmtWhen(t.lastAt)}
                    </span>
                  </span>
                  <span data-testid="mail-thread-count" style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
                    {threadCountWords(t) && <>{threadCountWords(t)} · </>}
                    {t.notesOnly ? NOTES_ONLY_WORDS : lastWriterWords(t.lastDirection, person.name, t.messageCount, mailKindOf(person))}
                    {hitSet?.has(t.key) && <span data-testid="thread-row-hit"> · Holds the words</span>}
                    {t.backFromNotNow ? (
                      <span data-testid="thread-back-from-not-now"> · {BACK_FROM_NOT_NOW}</span>
                    ) : t.notNowUntil ? (
                      <span data-testid="thread-not-now-until"> · Not now until {fmtWhen(t.notNowUntil)}</span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {q.hasNextPage && (
            <button
              type="button"
              onClick={() => void q.fetchNextPage()}
              disabled={q.isFetchingNextPage}
              className="mail-act"
              style={{ ...LINK_BUTTON, justifySelf: 'start' }}
            >
              {q.isFetchingNextPage ? 'Reading older threads…' : 'Show older threads'}
            </button>
          )}
          {q.isFetchNextPageError && (
            <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              The older threads could not be read ({failedReadWords(q.error)}).
            </p>
          )}
          </>
          )}
        </>
      )}
    </section>
  );
}

function People({
  on,
  waitingOnly,
  awaiting = false,
  mine = false,
  kind,
  readsEverything,
  canReply,
  search,
  onClearSearch,
  reader,
  summary,
  reading,
  holdForReminders,
  onOpenPerson,
  onSetup,
  setupWords,
  onSettled,
  onStoredKinds,
}: {
  /** The list has answered, with people or with a failure (r107 g6: "Who is writing" waits for it). */
  onSettled?: () => void;
  /** Who a waiting vendor waits on, in this reader's words (r36 mail gap 14). */
  on: WaitingOn;
  waitingOnly: boolean;
  /** Only the people the house wrote to who have not answered (r108 mail-gap g7). */
  awaiting?: boolean;
  /** Only the people one of whose threads the reader has (r112 mail-fix, g2). */
  mine?: boolean;
  /** Which kind of conversation the list is narrowed to. */
  kind: MailKindFilter;
  /** The house said yes to reading every conversation. */
  readsEverything: boolean;
  /** Owners and managers; staff are shown vendor mail only. */
  canReply: boolean;
  /** The trimmed search term, '' for none (r28 mail gap 16). */
  search: string;
  onClearSearch: () => void;
  reader: MailboxReader | null;
  summary: Parameters<typeof emptyListWords>[1];
  /** Which of the two reads is still in flight (not failed). */
  reading: { reader: boolean; summary: boolean };
  /** No answer yet: the reminders read is still out, so the placeholder stays up and the block and list land together. */
  holdForReminders: boolean;
  onOpenPerson: (key: string) => void;
  onSetup: () => void;
  /** setupLinkWords(canReply): staff are not told to set up what they cannot change. */
  setupWords: string;
  /** Which kinds the house holds stored mail from, so the scope line can speak for the rows. */
  onStoredKinds: (kinds: string[] | null) => void;
}) {
  const q = useMailPeople(waitingOnly, search, kind, awaiting, mine);
  const lookAhead = useMailLookAhead();
  const pages = q.data?.pages ?? [];
  // The gateway filters by kind; the same narrowing here keeps an older gateway, which ignores `kind`, right.
  const gone = useGoneKeys();
  const people = pages
    .flatMap((p) => p.people)
    .filter((p) => (kind === 'all' || mailKindOf(p) === kind) && !gone.has(p.key));
  const listIdentity = `${kind}|${waitingOnly ? 'w' : awaiting ? 'n' : mine ? 'm' : 'a'}|${search}`;
  const ready = Boolean(q.data) && !q.isPlaceholderData;
  const entering = useEnteringKeys(
    people.map((p) => p.key),
    listIdentity,
    ready,
  );
  // Re-key only when the new read lands, not while the old list stands in as a placeholder.
  const shown = useRef(listIdentity);
  if (ready) shown.current = listIdentity;
  const storedKinds = pages[0]?.storedKinds ?? null;
  const storedKey = storedKinds ? storedKinds.join(',') : null;
  useEffect(() => {
    onStoredKinds(storedKey === null ? null : storedKey.split(',').filter(Boolean));
  }, [storedKey, onStoredKinds]);
  const house = useHouse();
  // Remember the unfiltered first-page count so the next cold load draws that many bars: a kind's page is shorter.
  const settled = Boolean(q.data) && !q.isPlaceholderData && !waitingOnly && !awaiting && !mine && !search && kind === 'all';
  const firstPageCount = pages[0]?.people.length ?? 0;
  useEffect(() => {
    if (settled) rememberRowCount(house, firstPageCount);
  }, [settled, house, firstPageCount]);
  const peopleListRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (settled && peopleListRef.current) rememberListHeight(house, peopleListRef.current.getBoundingClientRect().height);
  }, [settled, house, firstPageCount]);
  const settledNow = Boolean(q.data) || q.isError;
  useEffect(() => {
    if (settledNow) onSettled?.();
  }, [settledNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // Roving tabindex: the row last focused (else the first) is the list's one Tab stop.
  const [roving, setRoving] = useState<string | null>(null);
  const tabStopKey = people.some((p) => p.key === roving) ? roving : (people[0]?.key ?? null);
  const listRef = useRef<HTMLElement>(null);
  const again = useReadAgain(q, listRef, listIdentity);
  return (
    <section ref={listRef} tabIndex={-1} aria-label="People" className="grid gap-2" style={{ fontFamily: SANS, outline: 'none' }}>
      <MailMotionStyles />
      <p data-testid="stored-kinds" style={{ ...QUIET, margin: 0 }}>
        {storedKindsLine(storedKinds)}
      </p>
      {again.failed ? (
        <p role="alert" data-testid="people-unread" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
          The people this house has mail with could not be read ({failedReadWords(again.error)}). That does not mean there
          are none.{' '}
          <RetryRead testId="people-read-again" busy={again.busy} onClick={again.onPress} onRetry={() => void q.refetch()} />
        </p>
      ) : !q.data || holdForReminders ? (
        <PeoplePlaceholder rows={readLastRowCount(house)} heldHeight={readLastListHeight(house)} />
      ) : people.length === 0 && search ? (
        <p data-testid="search-empty" role="status" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)', maxWidth: '68ch', overflowWrap: 'anywhere' }}>
          {searchEmptyWords(search, { waitingOnly, on })}{' '}
          <button type="button" data-testid="search-clear-empty" onClick={onClearSearch} className="mail-act mail-act-inline" style={LINK_BUTTON}>
            Clear the search
          </button>
        </p>
      ) : people.length === 0 && kind !== 'all' && q.hasNextPage ? (
        // More people are still to be read: not "none" (ADR 0020).
        <p data-testid="people-partial-kind" role="status" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)', maxWidth: '68ch' }}>
          {kindPartialWords(kind)}
        </p>
      ) : people.length === 0 && mine ? (
        <p data-testid="people-empty-mine" role="status" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)', maxWidth: '68ch' }}>
          You have no threads. Open one and choose Take it, or ask to be given one.
        </p>
      ) : people.length === 0 && awaiting ? (
        <p data-testid="people-empty-awaiting" role="status" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)', maxWidth: '68ch' }}>
          {NO_ANSWER_EMPTY}
        </p>
      ) : people.length === 0 && kind !== 'all' ? (
        <p data-testid="people-empty-kind" role="status" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)', maxWidth: '68ch' }}>
          {kindEmptyWords(kind, readsEverything, { canReply, waitingOnly })}
        </p>
      ) : people.length === 0 ? (
        <p data-testid="people-empty" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)', maxWidth: '68ch' }}>
          {emptyListWords(reader, summary, { waitingOnly, on, reading })}{' '}
          {!waitingOnly && (
            <button type="button" data-testid="empty-setup" onClick={onSetup} onPointerEnter={warmMailSetup} onFocus={warmMailSetup} className="mail-act mail-act-inline" style={LINK_BUTTON}>
              {setupWords}
            </button>
          )}
        </p>
      ) : (
        <ul
          // A new search, filter or kind is a different list: it crossfades in as a whole. More of the same list
          // adds only the new rows, each fading in; the rows already there never move (r102 mail-motion-4).
          key={shown.current}
          ref={peopleListRef}
          className="mail-fade-in"
          style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '1px solid var(--paper-2, #EAE4D8)' }}
          onFocus={(e) => {
            const k = (e.target as HTMLElement).getAttribute?.('data-mail-key');
            if (k) setRoving(k);
          }}
          onKeyDown={(e) => {
            if (hasModifier(e) || e.shiftKey) return;
            const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-testid="mail-person"]'));
            const to = listMove(e.key, rows.indexOf(e.target as HTMLElement), rows.length);
            if (to === null || !rows.includes(e.target as HTMLElement)) return;
            e.preventDefault();
            rows[to].focus();
          }}
        >
          {people.map((p) => (
            <PersonRow
              key={p.key}
              p={p}
              on={on}
              onOpen={() => onOpenPerson(p.key)}
              onLook={() => lookAhead.threads(p.key)}
              enterPlace={entering.get(p.key)}
              tabStop={p.key === tabStopKey}
              term={search}
            />
          ))}
        </ul>
      )}
      {q.isError && q.data && !q.isFetchNextPageError && (
        <p role="status" style={{ ...QUIET, margin: 0 }}>
          The list could not be read again just now ({failedReadWords(q.error)}). It is as it was.
        </p>
      )}
      {q.hasNextPage && (
        <button
          type="button"
          onClick={() => void q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
          className="mail-act"
          style={{ ...LINK_BUTTON, justifySelf: 'start' }}
        >
          {q.isFetchingNextPage ? 'Reading older people…' : 'Show older people'}
        </button>
      )}
      {q.isFetchNextPageError && (
        <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
          The older people could not be read ({failedReadWords(q.error)}).
        </p>
      )}
    </section>
  );
}

/** One address in a form two entries can be compared by, whatever the key order. */
function sameAddress(p: URLSearchParams): string {
  const q = new URLSearchParams(p);
  q.sort();
  return q.toString();
}

function Chip({ on, onClick, onWarm, children }: { on: boolean; onClick: () => void; onWarm?: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      onPointerEnter={onWarm}
      onFocus={onWarm}
      className="mail-chip max-md:inline-flex max-md:min-h-[44px] max-md:items-center"
      style={{
        fontSize: 12,
        fontWeight: 600,
        padding: '4px 12px',
        borderRadius: 999,
        cursor: 'pointer',
        border: on ? '1px solid var(--seal-ring, rgba(26,94,107,.32))' : '1px solid var(--paper-2, #EAE4D8)',
        background: on ? 'var(--seal-tint, rgba(26,94,107,.1))' : 'transparent',
        color: on ? 'var(--seal-deep, #14515C)' : 'var(--ink-2, #4F473C)',
      }}
    >
      {children}
    </button>
  );
}

/**
 * What this tab reads, said plainly, and the one offer to widen it. Until a
 * member's wider Gmail connection is in use by the house it shows vendor mail
 * only and says so. Only an owner or a manager sees the offer or can stop the
 * house reading; agreeing is done on the consent screen, the gateway's own
 * words in full, and this tab learns of it by reading the house's grants back.
 */
function ReadScope({ canAnswer, inboxSwitchedOff, storedKinds }: { canAnswer: boolean; inboxSwitchedOff: boolean; storedKinds: string[] | null }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const grants = useReadAllGrants(canAnswer);
  const offered = useReadAllOffered(canAnswer);
  const stop = useStopReadingAll();
  // Hold the line's place while the grants are read, so it does not pop in and shift the list (r77 w3 finding 2).
  if (grants.isPending) return <div aria-hidden="true" data-testid="read-scope-pending" className={inboxSwitchedOff ? READ_SCOPE_HOLD.two : READ_SCOPE_HOLD.one} />;
  if (grants.isError) {
    return (
      <p data-testid="read-scope" style={{ ...QUIET, margin: 0 }}>
        What this tab reads could not be read just now. That does not mean it reads only vendors.
      </p>
    );
  }
  const all = grants.reads;
  // The line for a vendors-only reading speaks for the rows kept (readScopeLine), which arrive with
  // the first people page. Until then they are unknown, so hold the place: drawing "vendor mail
  // only" first and swapping it for a longer sentence would claim what the rows may contradict.
  // (A failed people read says so in the list itself.)
  if (!all && storedKinds === null) return <div aria-hidden="true" data-testid="read-scope-pending" className={inboxSwitchedOff ? READ_SCOPE_HOLD.two : READ_SCOPE_HOLD.one} />;
  return (
    <div className="grid gap-1.5" data-testid="read-scope" data-state={all ? 'all' : 'vendors'}>
      <p style={{ ...QUIET, margin: 0 }}>
        {readScopeLine(all, storedKinds)}{' '}
        {canAnswer && all && (
          <button
            type="button"
            data-testid="read-all-stop"
            disabled={stop.isPending}
            onClick={() => stop.mutate({ connectionIds: grants.liveIds })}
            className="mail-act"
            style={LINK_BUTTON}
          >
            {stop.isPending ? 'Stopping…' : 'Stop reading every conversation'}
          </button>
        )}
        {canAnswer && !all && offered && !open && (
          <button type="button" data-testid="read-all-offer" onClick={() => setOpen(true)} className="mail-act" style={LINK_BUTTON}>
            {READ_ALL_OFFER}
          </button>
        )}
      </p>
      {all && inboxSwitchedOff && (
        <p data-testid="read-scope-switch-off" style={{ ...QUIET, margin: 0 }}>
          {READS_ALL_SWITCH_OFF_WORDS}{' '}
          {canAnswer && (
            <button
              type="button"
              data-testid="read-scope-open-switch"
              onClick={() => navigate('/settings?tab=features')}
              className="mail-act max-md:min-h-[44px]"
              style={LINK_BUTTON}
            >
              Open the switch in Settings
            </button>
          )}
        </p>
      )}
      {canAnswer && !all && offered && open && (
        <div
          role="group"
          aria-label={READ_ALL_OFFER}
          data-testid="read-all-consent"
          className="grid gap-2 rounded-lg px-3 py-2.5"
          style={{ background: 'var(--paper-1, #F3EFE6)', border: '1px solid var(--paper-2, #EAE4D8)', maxWidth: '68ch' }}
        >
          <p data-testid="read-all-text" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-2, #4F473C)' }}>
            {READ_ALL_OFFER_WORDS}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-testid="read-all-accept"
              onClick={() => navigate(readAllConsentPath())}
              className="max-md:min-h-[44px]"
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: '5px 12px',
                borderRadius: 999,
                border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                background: 'var(--seal-tint, rgba(26,94,107,.1))',
                color: 'var(--seal-deep, #14515C)',
                cursor: 'pointer',
              }}
            >
              Review and agree
            </button>
            <button type="button" data-testid="read-all-decline" onClick={() => setOpen(false)} className="mail-act" style={LINK_BUTTON}>
              Not now
            </button>
          </div>
        </div>
      )}
      {stop.isError && (
        <p role="alert" data-testid="read-all-failed" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
          That was not saved ({failedReadWords(stop.error)}). The tab still reads every conversation.
        </p>
      )}
    </div>
  );
}

export function MailTab({
  draftedOrderIds,
  onOpenReply,
  onAnswer,
  onForward,
  onWriteTo,
  bookFacts,
  whoIsWriting = null,
}: {
  /** Orders with a drafted reply waiting (useCommsNextData's drafts). */
  draftedOrderIds: ReadonlySet<string>;
  /** The page's own openReply: the drafted reply and its sealed approve, untouched. */
  onOpenReply: (orderId: string) => void;
  /** The page's composer, opened on a reply to a thread's newest letter (gap 3). */
  onAnswer?: (answer: MailAnswer, at?: { threadKey: string; personKey: string | null }) => void;
  /** The page's composer, forwarding one stored letter (r112 g5). */
  onForward?: (forward: MailForward) => void;
  /**
   * The page's composer, opened on a new letter to a vendor from the vendor's
   * person page (r107 DD-r106-8). The recipient is the vendor-book address, which
   * the composer resolves from the provider; the server's recipient rule is unchanged.
   */
  onWriteTo?: (providerId: string) => void;
  /** Why a recent letter was held or refused, by letter id, from the book (see MailThread). */
  bookFacts?: ReadonlyMap<string, LetterFacts>;
  /**
   * The page's "Who is writing" section (strangers, trusted senders, held
   * letters), drawn under the people list only — never inside a person, a
   * thread or the setup.
   */
  whoIsWriting?: ReactNode;
}) {
  // Owners and managers only; staff and an unknown role see no composer act
  // (ADR 0357 answer 3, proposal F6) — read as the rest of this page reads it.
  const { user, activeRole } = useAuth();
  const canReply = managesHouse(activeRole, user?.role);
  // Staff cannot answer a vendor from Mail, so they are told who waits on the
  // house, never "on you" (r36 mail gap 14).
  const on = waitingOn(canReply);
  const [params, setParams] = useSearchParams();
  // Which people the list shows: everyone, those waiting on the house, or (r108 mail-gap g7) those who
  // have not answered the house. The last is the house's own letters, so owners and managers only.
  const [show, setShow] = useState<'all' | 'waiting' | 'awaiting' | 'mine'>('all');
  const waitingOnly = show === 'waiting';
  const awaiting = show === 'awaiting' && canReply;
  // r112 mail-fix (g2): staff hold no threads, and the gateway refuses them Mine (403).
  const mine = show === 'mine' && canReply;
  const [storedKinds, setStoredKinds] = useState<string[] | null>(null);
  const [kind, setKind] = useState<MailKindFilter>('all');
  const readAll = useReadAllGrants(canReply);
  // r28 mail gap 16: what is typed, and the term sent 300 ms after typing stops.
  // r115 mail-r115-4: the applied term is held in the address (`?q=`, replaced as it changes), so the
  // person page and an open thread can mark its words, and Back keeps it.
  const search = mailSearchTerm(params.get('q') ?? '');
  const [typed, setTyped] = useState(search);
  // r104 mail-4: "Who is writing" sits under the people. A search that matches
  // nobody collapses a 50-row list and the strip below it jumps up (CLS 0.012-
  // 0.021 at 1440). So while a search is applied the people region keeps the
  // height it had when no search was; clearing the search lets it go. Capped at
  // one viewport: CLS counts only movement inside the viewport, so a held height
  // above it buys nothing and leaves screens of blank above "Who is writing".
  const peopleRef = useRef<HTMLDivElement>(null);
  const [peopleHeld, setPeopleHeld] = useState(0);
  useLayoutEffect(() => {
    if (search || !peopleRef.current) return;
    setPeopleHeld(peopleRef.current.offsetHeight);
  });
  const [sheet, setSheet] = useState(false);
  // r107 mail-gap g6: "Who is writing" reads its own two lists when it mounts. It mounts once the
  // people list has answered, in an idle moment (a 200 ms timer where there is no idle callback),
  // so the list is not queued behind it. It is the last thing in the flow: nothing below it moves.
  const [peopleSettled, setPeopleSettled] = useState(false);
  const [whoOn, setWhoOn] = useState(false);
  useEffect(() => {
    if (!peopleSettled || whoOn) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(() => setWhoOn(true), { timeout: 1000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(() => setWhoOn(true), 200);
    return () => clearTimeout(t);
  }, [peopleSettled, whoOn]);
  const searchRef = useRef<HTMLInputElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const summaryQ = useMailSummary(true);
  // Only the summary polls; the lists are read again when it moves.
  useMailListsFollowSummary(summaryQ.data);
  const senderQ = useMailSender(true);
  const now = Date.now();
  const intake = useMailIntake(sheet);

  const summary = summaryQ.data ?? null;
  const reader: MailboxReader | null = senderQ.data?.reader ?? null;
  // A reply with no reader is as unread as a failed one (QA S5b).
  const readerFailed = senderQ.isError || (senderQ.data !== undefined && !senderQ.data.reader);
  // The test letter is the one proof that the Mudavym address works (QA
  // round 26, #977); the line reads it from the setup page's own read.
  const setupQ = useMailSetup();
  const test: TestArrival = setupQ.data
    ? setupQ.data.testLetter.failed
      ? { state: 'failed' }
      : {
          state: 'known',
          // Any arrived check proves the address, not only the newest one (QA round 26, #974).
          arrivedAt: setupQ.data.testLetter.lastArrival?.arrivedAt ?? setupQ.data.testLetter.latest?.arrivedAt ?? null,
        }
    : setupQ.isError
      ? { state: 'failed' }
      : { state: 'checking' };
  const status = mailStatusLine(reader, summary, { readerFailed, summaryFailed: summaryQ.isError, now, test });
  const mailboxDoor = houseMailboxStatus(reader, { readFailed: readerFailed, now });
  // The block's content height once every read that words it has answered; the
  // class reserve is the floor on a first visit, this is the floor after it.
  const headerRef = useRef<HTMLElement>(null);
  const headerSettled =
    (summaryQ.isSuccess || summaryQ.isError) &&
    (senderQ.isSuccess || senderQ.isError) &&
    (Boolean(setupQ.data) || setupQ.isError);
  const headerHouse = useHouse();
  const queryClient = useQueryClient();
  // r113 g8: in No answer yet the list waits for the reminders read, so the block and the list paint together.
  const remindersQ = useQuery({ ...remindersQueryOptions(headerHouse), enabled: Boolean(headerHouse) && awaiting && !search });
  const holdForReminders = awaiting && !search && Boolean(headerHouse) && remindersQ.isPending;
  const headerHeld = useMemo(() => readLastHeaderHeight(headerHouse), [headerHouse]);
  useEffect(() => {
    const el = headerRef.current;
    const last = el?.lastElementChild;
    if (!headerSettled || !el || !last) return;
    rememberHeaderHeight(headerHouse, last.getBoundingClientRect().bottom - el.getBoundingClientRect().top);
  }, [headerSettled, headerHouse, status.words, status.state]);
  const withKey = params.get('with');
  const threadKey = params.get('thread');
  // r111 mail-gap g6: an order's answers lead here with `order=<id>`. Once the person's threads are
  // read, the thread that names that order opens; with none (or a stale address) the person page stays.
  const orderParam = params.get('order');
  const orderQ = useMailThreads(orderParam && withKey && !threadKey ? withKey : null);
  const setup = params.get('setup') === '1';

  const addressWith = (set: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    next.set('tab', 'mail');
    for (const [k, v] of Object.entries(set)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    return next;
  };
  // The address is the state; opening pushes an entry that remembers the
  // address it was opened from.
  const go = (set: Record<string, string | null>, how: 'push' | 'replace' = 'push') => {
    const next = addressWith(set);
    setParams(next, how === 'push' ? { state: { mailFrom: sameAddress(addressWith({})) } } : { replace: true });
  };
  const setSearch = (term: string) => go({ q: term === '' ? null : term }, 'replace');
  useEffect(() => {
    const term = mailSearchTerm(typed);
    if (term === search) return;
    const t = setTimeout(() => setSearch(term), 300);
    return () => clearTimeout(t);
  }, [typed, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const clearSearch = () => {
    setTyped('');
    setSearch('');
  };
  useEffect(() => {
    if (!orderParam) return;
    // An address with no person to look in, or already on a thread, has nothing to resolve.
    if (!withKey || threadKey) {
      go({ order: null }, 'replace');
      return;
    }
    // Wait for a read that is settled: a held list may be older than the order's letters. A failed
    // read keeps the address, so "Try again" on the person page can still lead to the thread.
    if (!orderQ.data || orderQ.isFetching || orderQ.isError) return;
    const hit = orderQ.data.pages.flatMap((p) => p.threads).find((t) => t.orderId === orderParam);
    go(hit ? { thread: hit.key, order: null } : { order: null }, 'replace');
  }, [orderParam, withKey, threadKey, orderQ.data, orderQ.isFetching, orderQ.isError]); // eslint-disable-line react-hooks/exhaustive-deps
  // In-app Back names a place ("Everyone", "their threads"), so it goes
  // there. It steps the history only when the entry behind is that very
  // place, so it piles up no entries; otherwise (a link opened cold, or a
  // person opened from inside a thread) it replaces the address and never
  // leaves the page.
  const back = (set: Record<string, string | null>) => {
    const from = (location.state as { mailFrom?: string } | null)?.mailFrom;
    if (from !== undefined && from === sameAddress(addressWith(set))) navigate(-1);
    else go(set, 'replace');
  };

  const openSetup = () => go({ setup: '1', with: null, thread: null });
  // One name per view, so a view change keeps the place (g2): deeper = further from the list.
  const view = setup ? 'setup' : threadKey ? `thread:${threadKey}` : withKey ? `with:${withKey}` : 'list';
  const place = useViewPlace(view, setup || threadKey ? 2 : withKey ? 1 : 0);
  // "Mark as new" returns to the list; the list says it took, by name, in its status slot, until the
  // view changes. The row takes `.mail-arrive` once (nothing animates under reduced motion; the words stay).
  const [announced, setAnnounced] = useState<{ words: string; view: string; from: string } | null>(null);
  const [arrivedKey, setArrivedKey] = useState<string | null>(null);
  const landed = useRef(false);
  useEffect(() => {
    if (!announced) return;
    // Said until the reader moves on from the view it returns to. A browser's Back (navigate(-1)) lands a
    // task late, so for a moment the view is still the thread's: that is not moving on, unless the list was
    // already reached (then the thread is being opened again).
    if (view === announced.view) {
      landed.current = true;
      return;
    }
    if (landed.current || view !== announced.from) {
      setAnnounced(null);
      setArrivedKey(null);
    }
  }, [view, announced]);
  useEffect(() => {
    if (!arrivedKey) return;
    const t = setTimeout(() => setArrivedKey(null), 320 + 160);
    return () => clearTimeout(t);
  }, [arrivedKey]);
  const backWithSaying = (then?: { announce: string; title: string }) => {
    if (then) {
      setAnnounced({ words: `${then.announce}: ${then.title}`, view: withKey ? `with:${withKey}` : 'list', from: view });
      setArrivedKey(threadKey);
      landed.current = false;
    }
    back({ thread: null });
  };
  // Keys that are the page's, not the reader's typing: `/` finds, Escape goes back (g3).
  const keyAct = useRef<(e: KeyboardEvent) => void>(() => {});
  keyAct.current = (e) => {
    if (e.defaultPrevented || hasModifier(e) || isTypingTarget(e.target) || inOverlay(e.target) || sheet || setup) return;
    if (e.key === '/' && view === 'list') {
      if (!searchRef.current) return;
      e.preventDefault();
      searchRef.current.focus();
    } else if (e.key === 'Escape' && view !== 'list') {
      e.preventDefault();
      if (threadKey) back({ thread: null });
      else back({ with: null, files: null });
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyAct.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const tone = status.tone === 'warn' ? 'var(--warn, #96601A)' : status.tone === 'alarm' ? 'var(--alarm, #A33A2B)' : 'var(--ink-2, #4F473C)';

  return (
    <div ref={place.root} className="grid gap-4" data-testid="mail-tab" style={{ fontFamily: SANS }}>
      <MailMotionStyles />
      <header
        ref={headerRef}
        className={`grid gap-1 content-start ${headerHeld ? MAIL_HEADER_RESERVE_HELD : MAIL_HEADER_RESERVE}`}
        style={headerHeld ? ({ '--mail-held': `${headerHeld}px` } as CSSProperties) : undefined}
        data-testid="mail-header-block"
      >
        <p data-testid="mail-header" className={MAIL_HEADLINE_HOLD} style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--ink-1, #211C16)' }}>
          {headerSentence(summary, {
            failed: summaryQ.isError,
            reason: summaryQ.isError ? failedReadWords(summaryQ.error) : undefined,
            now,
            on,
          })}
        </p>
        <p data-testid="mail-today" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
          {todayLine(summary)}
        </p>
        <p data-tour="mail-status" className="flex flex-wrap items-baseline gap-x-3 gap-y-1" style={{ margin: 0 }}>
          <span data-testid="mail-status" data-state={status.state} role="status" style={{ fontSize: 12.5, fontWeight: 500, color: tone }}>
            {status.words}
          </span>
          <button
            type="button"
            data-testid="intake-line"
            onClick={() => setSheet(true)}
            className="mail-act"
            style={{ ...LINK_BUTTON, fontWeight: 500, textDecoration: 'underline', textUnderlineOffset: 3 }}
          >
            How mail reaches the house
          </button>
          {!setup && (
            <button type="button" data-testid="setup-link" onClick={openSetup} onPointerEnter={warmMailSetup} onFocus={warmMailSetup} className="mail-act" style={{ ...LINK_BUTTON, fontWeight: 500 }}>
              Mail setup
            </button>
          )}
          <MailNoticeAct />
        </p>
        {!setup && (
          // A fixed-height slot, there before it is used, so a polite reader hears it and nothing below moves.
          <p data-testid="mail-announce" aria-live="polite" style={{ margin: 0, minHeight: 18, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
            {announced && !threadKey ? announced.words : ''}
          </p>
        )}
        {!setup && (status.state === 'not_connected' || status.state === 'switched_off' || status.state === 'unproven') && (
          <button
            type="button"
            data-testid="status-setup"
            onClick={openSetup}
            onPointerEnter={warmMailSetup}
            onFocus={warmMailSetup}
            style={{
              justifySelf: 'start',
              marginTop: 4,
              fontSize: 12,
              fontWeight: 600,
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
              background: 'transparent',
              color: 'var(--seal-deep, #14515C)',
              cursor: 'pointer',
            }}
          >
            {setupLinkWords(canReply)}
          </button>
        )}
        {/* An empty vendor book is fixed on Vendors, not in Mail setup (r36
            mail gap 5), whatever else the line says. Only an owner or a
            manager is sent there. */}
        {!setup && mailboxDoor.state === 'nothing_to_read' && canReply && (
          <button
            type="button"
            data-testid="status-vendors"
            onClick={() => navigate('/vendors')}
            style={{
              justifySelf: 'start',
              marginTop: 4,
              fontSize: 12,
              fontWeight: 600,
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
              background: 'transparent',
              color: 'var(--seal-deep, #14515C)',
              cursor: 'pointer',
            }}
          >
            Add a vendor&apos;s email address
          </button>
        )}
      </header>

      <div key={view} className={`grid gap-4 ${place.fade ?? ''}`.trim()}>
      {setup ? (
        <Suspense fallback={<CodeHold testId="setup-opening" height={CODE_HOLD_PANEL_PX}>Opening the setup…</CodeHold>}>
          <MailSetup
            status={status}
            sender={senderQ.data ?? null}
            senderFailed={senderQ.isError}
            conversationWords={senderQ.data?.conversation?.words ?? null}
            mailboxSwitchedOff={mailboxDoor.state === 'switched_off'}
            readerGranted={readerFailed || !reader ? 'unknown' : reader.granted}
            onBack={() => back({ setup: null })}
          />
        </Suspense>
      ) : threadKey ? (
        <Suspense fallback={<CodeHold testId="letters-opening" height={CODE_HOLD_PANEL_PX}>Opening the letters…</CodeHold>}>
        <MailThread
          threadKey={threadKey}
          withKey={withKey}
          backLabel={withKey ? 'Back to their threads' : 'Back to everyone'}
          onBack={backWithSaying}
          onBackToMail={() => go({ thread: null, with: null }, 'replace')}
          onOpenPerson={(key) => go({ with: key, thread: null, files: null })}
          canReply={canReply}
          draftedOrderIds={draftedOrderIds}
          onOpenReply={onOpenReply}
          onAnswer={onAnswer}
          onForward={onForward}
          onOpenThread={(key) => go({ thread: key })}
          term={search}
          onClearTerm={clearSearch}
          bookFacts={bookFacts}
          houseAddress={summary?.address?.address ?? null}
          houseZone={summary?.zone?.zone ?? null}
        />
        </Suspense>
      ) : withKey ? (
        <PersonThreads
          on={on}
          withKey={withKey}
          search={search}
          onClearSearch={clearSearch}
          onBack={() => back({ with: null, files: null })}
          arrivedKey={arrivedKey}
          onOpenThread={(key) => {
            place.remember(key);
            go({ thread: key });
          }}
          onWriteTo={canReply ? onWriteTo : undefined}
          onRefiled={canReply ? (key) => go({ with: key, thread: null }, 'replace') : undefined}
          mayReadHouseAddresses={canReply}
          showFiles={params.get('files') === '1'}
          onShowFiles={(on) => go({ files: on ? '1' : null }, 'replace')}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" role="search">
            <input
              type="search"
              data-testid="mail-search"
              ref={searchRef}
              aria-label="Search mail"
              placeholder={readAll.reads || storesNonVendor(storedKinds) ? SEARCH_PLACEHOLDER_ALL : SEARCH_PLACEHOLDER_VENDOR}
              value={typed}
              maxLength={MAIL_SEARCH_MAX}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') clearSearch();
              }}
              style={{
                flex: '1 1 16rem',
                minWidth: 0,
                fontSize: 13,
                fontFamily: SANS,
                padding: '6px 10px',
                borderRadius: 8,
                border: '1px solid var(--paper-2, #EAE4D8)',
                background: 'var(--paper-0, #FAF7F1)',
                color: 'var(--ink-1, #211C16)',
              }}
            />
            {typed && (
              <button type="button" data-testid="search-clear" onClick={clearSearch} className="mail-act" style={LINK_BUTTON}>
                Clear
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            <Chip on={!waitingOnly && !awaiting && !mine} onClick={() => setShow('all')}>
              All
            </Chip>
            <Chip on={waitingOnly} onClick={() => setShow('waiting')}>
              {waitingChipWords(on)}
            </Chip>
            {canReply && (
              <Chip
                on={awaiting}
                onClick={() => setShow('awaiting')}
                onWarm={() => void queryClient.prefetchQuery(remindersQueryOptions(headerHouse)).catch(() => {})}
              >
                {NO_ANSWER_CHIP}
              </Chip>
            )}
            {canReply && (
              <Chip on={mine} onClick={() => setShow('mine')}>
                Mine
              </Chip>
            )}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Who the mail is with" data-testid="kind-filter">
            {MAIL_KIND_FILTERS.map((f) => (
              <Chip key={f.id} on={kind === f.id} onClick={() => setKind(f.id)}>
                {f.label}
              </Chip>
            ))}
          </div>
          {/* r114 mail-gap g4: Choose many waiting people; the bar sits under the chips. */}
          <MailChoose enabled={canReply && waitingOnly}>
          <ReadScope canAnswer={canReply} inboxSwitchedOff={mailboxDoor.state === 'switched_off'} storedKinds={storedKinds} />
          {/* r112 g3: the caller's own due reminders top the "No answer yet" view. */}
          {awaiting && !search && (
            <RemindersDue
              onOpenPerson={(key) => {
                place.remember(key);
                go({ with: key, files: null });
              }}
            />
          )}
          <div
            ref={peopleRef}
            data-testid="people-hold"
            style={search && peopleHeld > 0 ? { minHeight: Math.min(peopleHeld, window.innerHeight) } : undefined}
          >
          <People
            on={on}
            waitingOnly={waitingOnly}
            awaiting={awaiting}
            mine={mine}
            kind={kind}
            readsEverything={readAll.reads}
            canReply={canReply}
            search={search}
            onClearSearch={clearSearch}
            reader={reader}
            summary={summary}
            holdForReminders={holdForReminders}
            reading={{ reader: senderQ.isPending, summary: summaryQ.isPending }}
            onOpenPerson={(key) => {
              place.remember(key);
              go({ with: key, files: null });
            }}
            onSetup={openSetup}
            setupWords={setupLinkWords(canReply)}
            onSettled={() => setPeopleSettled(true)}
            onStoredKinds={setStoredKinds}
          />
          </div>
          </MailChoose>
          {whoIsWriting && (
            // r109 mail-6: the strip's place is kept from the first frame on a wide page, so it
            // arriving (and its code's hold) moves nothing below the Mail column. No motion.
            <div data-testid="who-is-writing-slot" style={{ minHeight: whoSlotPx() }}>
              {whoOn ? whoIsWriting : null}
            </div>
          )}
        </>
      )}
      </div>

      <IntakeHealthSheet
        open={sheet}
        onClose={() => setSheet(false)}
        summary={summary}
        summaryFailed={summaryQ.isError}
        reader={reader}
        readerFailed={readerFailed}
        sender={senderQ.data ?? null}
        senderFailed={senderQ.isError}
        conversationWords={senderQ.data?.conversation?.words ?? null}
        intake={intake}
        now={now}
        canCheck={canReply}
      />
    </div>
  );
}

/**
 * A thread row's title (r114 mail-r113-3): the subject, or the first letter's
 * words with a quiet "no subject line", as the thread's own header (#2683).
 */
function ThreadRowTitle({
  subject,
  name,
  words,
  notesOnly = false,
}: {
  subject: string | null;
  name: string | null;
  words?: string | null;
  notesOnly?: boolean;
}) {
  const bare = !(subject ?? '').trim() && !firstWords(words);
  // A note-only thread has no letter: the person-based title would say there is one.
  const heading = notesOnly && bare ? { title: NOTES_ONLY_TITLE, quiet: null } : threadHeading(subject, name, words);
  return (
    <>
      {heading.title}
      {heading.quiet && (
        <span data-testid="thread-row-no-subject" style={{ fontSize: 12, fontWeight: 400, color: 'var(--ink-4, #665D50)', marginLeft: 6 }}>
          {heading.quiet}
        </span>
      )}
    </>
  );
}
