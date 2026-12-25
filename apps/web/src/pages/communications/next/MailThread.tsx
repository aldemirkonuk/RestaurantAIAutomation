/**
 * One thread of mail (proposal §2.3), opened by `?thread=<thread_key>`.
 *
 * Letters run oldest to newest, 50 a page; "Show earlier letters" reads the
 * page before the oldest one held. Each letter carries a quiet provenance line
 * in words (which door it came by, or how far an outbound letter got), and an
 * outbound letter that has not left wears its state — a draft never looks sent
 * (prc-02). A letter whose original was removed under the retention rule says
 * so; its facts stay.
 *
 * The reply acts: an owner or manager sees "Open the drafted reply" when this
 * thread's order has one waiting (its sealed approve), and "Write a reply" on
 * any thread with a vendor, which opens the composer on an answer to the
 * thread's newest letter (r28 gap 3: it joins this thread and carries
 * In-Reply-To). Staff and an unknown role see no composer act (ADR 0357
 * answer 3, proposal F6).
 *
 * "No reply needed" (r28 gap 4): while the thread waits, an owner or manager
 * can say its newest received letter needs no answer — a "Thanks!", or a
 * reply given by phone or from Gmail. That letter and the earlier ones stop
 * waiting; a later letter waits again. The marked letter says so, and the
 * mark can be taken back from it. Staff see the mark, never the acts.
 *
 * Files (r28 gap 13): each letter lists the files it carried, and any reader
 * of the letter can open one (LetterFiles.tsx). When the files could not be
 * read with the page, it says so, never that the letters carried none.
 *
 * Notes (r110 mail-gap g5): the house's own notes sit between the letters in
 * time order (MailThreadNotes.tsx). An owner or manager writes one; the writer
 * deletes their own; staff read them. A note is never a letter: it is not in
 * `letters`, so the composer, its preview and the seal never see it.
 */

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MailThreadHold } from './MailThreadHold';
import { useThreadWriters, writersLine } from './useMailWriters';
import { Stub } from '@/components/mudavym';
import { ArrowLeft } from 'lucide-react';
import { EM, MONO, SANS, SERIF, failedReadWords, fmtWhen, heldBecause } from './cm-format';
import { CopyThreadLink } from './CopyThreadLink';
import { PrintThreadAct } from './MailThreadPrint';
import {
  addressLine,
  answerFor,
  deliveryLine,
  draftFailWords,
  personWords,
  letterAt,
  filedFromHeldWords,
  letterLook,
  letterDetails,
  ARRIVED_ONLY,
  STACK_AT,
  foldedLine,
  openLettersOf,
  AUTOMATIC_LETTER_WORDS,
  mailKindOf,
  noReplyFailWords,
  noReplyTarget,
  notNowFailWords,
  NOT_NOW_CHOICES,
  seenMarkFor,
  unseenFailWords,
  unseenMarkFor,
  type MailAnswer,
  type MailMessage,
  type MailThreadsPage,
  threadHeading,
} from './mail-format';
import type { MailForward } from './Compose/ForwardBits';
import { heldLine, ReplyHoldsContext } from './held-words';
import { LetterFiles } from './LetterFiles';
import { LetterText } from './LetterText';
import { FindableWords } from './FindableWords';
import { ThreadHitBar } from './MailThreadHits';
import { holdsWords } from './mail-hit-style';
import { FadeAway, MailMotionStyles, prefersReducedMotion, useArriveFocus, useEnteringKeys } from './mail-motion';
import { QueuedPullBack } from './QueuedPullBack';
import { SeenByLine } from './SeenByLine';
import { mailKeys, useHouse, useMailThread, useMarkThreadSeen, useMarkThreadUnseen, useNoReplyMark, useNotNow, useThreadDraft } from './useMailData';
import { hasModifier, inOverlay, isTypingTarget, nextWaiting, threadKey as threadKeyOf } from './mail-keys';
import { RetryRead, useReadAgain } from './MailRetry';
import { NoteItem, NoteWriter, noteFailWords, useAddNote, useDeleteNote, withNotes } from './MailThreadNotes';

/**
 * A reply is written beside the thread, not over it (r109 mail-gap g3). The sheet tells the page its
 * width through --sheet-width (0px on a phone, where it rests on the bottom edge); the thread gives
 * that width up at once. No transition: the page does not slide, and nothing moves under reduced motion.
 */
export const MAIL_THREAD_PAGE_CSS =
  '.mudavym[data-sheet-open=compress] .mail-thread { padding-right: var(--sheet-width) }';

const QUIET = { fontSize: 12, color: 'var(--ink-4, #665D50)' } as const;

/**
 * "Mia is writing a reply" (r114 mail-gap g3): owners and managers only, who
 * are the ones who reply; staff never ask. Shown at once, never animated. A
 * read that failed says so instead of reading as "nobody".
 */
function ThreadWriters({ threadKey, personKey, enabled }: { threadKey: string; personKey: string | null; enabled: boolean }) {
  const writers = useThreadWriters(threadKey, personKey, enabled);
  if (!enabled || writers === undefined) return null;
  if (writers === null) {
    return (
      <p data-testid="thread-writers-unknown" style={{ ...QUIET, margin: 0 }}>
        Whether anyone else is writing a reply is not known just now.
      </p>
    );
  }
  if (writers.length === 0) return null;
  return (
    <p data-testid="thread-writers" role="status" style={{ ...QUIET, margin: 0 }}>
      {writersLine(writers)}.
    </p>
  );
}

/**
 * Why a letter was held or refused. GET /mail/thread does not carry these
 * (the gateway's MailMessage has no relayRefusalReason or constraintFlags),
 * so the page hands over what its conversation book already read, keyed by
 * the same procurement_conversations id. A letter outside the book's window
 * says the reason could not be read with the thread — never that none exists.
 */
export interface LetterFacts {
  relayRefusalReason: string | null;
  constraintFlags: { hard: readonly string[] } | null;
}

function Letter({
  m,
  vendor,
  facts,
  onTakeBack,
  takingBack,
  house,
  unfolded,
  onWriteAgain,
  onForward,
  term = '',
}: {
  m: MailMessage;
  /** The search term whose words are marked in this letter (r115 mail-r115-4); '' for none. */
  term?: string;
  /** Set for an owner or manager: Forward this letter (r112 g5). Shown on a letter that arrived or left. */
  onForward?: () => void;
  /** Opened from a fold by the reader: it fades in once (opacity only, none under reduced motion). */
  unfolded?: boolean;
  vendor: string;
  /** Set for an owner or manager who may write on this thread: a letter that did not arrive offers Write again. */
  onWriteAgain?: () => void;
  /** The house's Mudavym address and time zone, for the letter's Details (r108 mail-gap g8). */
  house: { address?: string | null; zone?: string | null };
  facts: LetterFacts | undefined;
  /** Set only on the newest marked letter, for an owner or manager. */
  onTakeBack?: () => void;
  takingBack?: boolean;
}) {
  const look = letterLook(m);
  const addresses = addressLine(m);
  const inbound = m.direction === 'inbound';
  const [open, setOpen] = useState(false);
  const detailsId = `letter-details-${m.id}`;
  const held = facts?.constraintFlags?.hard ?? [];
  return (
    <li
      data-testid="mail-letter"
      data-letter-id={m.id}
      tabIndex={-1}
      className={`grid gap-1.5 rounded-lg px-3 py-2.5${unfolded && !prefersReducedMotion() ? ' mail-fade-in' : ''}`}
      style={{
        background: inbound ? 'var(--paper-1, #F3EFE6)' : 'var(--paper-0, #FAF7F1)',
        border: look.dashed ? '1px dashed var(--ink-3, #7C7365)' : '1px solid var(--paper-2, #EAE4D8)',
        marginLeft: inbound ? 0 : 'min(10%, 48px)',
        marginRight: inbound ? 'min(10%, 48px)' : 0,
        outline: 'none',
      }}
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <span data-letter-name={m.id} tabIndex={-1} style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-1, #211C16)', outline: 'none' }}>
          {inbound ? vendor : 'The house'}
        </span>
        <span style={{ fontFamily: MONO, fontSize: 12, color: 'var(--ink-4, #665D50)' }}>{fmtWhen(letterAt(m))}</span>
        {look.chip && (
          <span
            data-testid="letter-chip"
            style={{
              marginLeft: 'auto',
              fontFamily: MONO,
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              padding: '2px 7px',
              borderRadius: 4,
              color: 'var(--ink-2, #4F473C)',
              border: look.dashed ? '1px dashed var(--ink-3, #7C7365)' : '1px solid var(--paper-2, #EAE4D8)',
              whiteSpace: 'nowrap',
            }}
          >
            {look.chip}
          </span>
        )}
      </div>
      {addresses && (
        <p data-testid="letter-addresses" style={{ ...QUIET, margin: 0, overflowWrap: 'anywhere' }}>
          {addresses}
        </p>
      )}
      {m.text ? (
        <LetterText text={m.text} term={term} />
      ) : (
        <p style={{ ...QUIET, margin: 0 }}>{look.removed ? '' : 'No text was recorded for this letter.'}</p>
      )}
      <LetterFiles files={m.attachments} />
      <div className="flex flex-wrap items-center gap-x-2">
        <p data-testid="letter-provenance" style={{ ...QUIET, margin: 0 }}>
          {look.line}
        </p>
        {inbound && (
          <button
            type="button"
            data-testid="letter-details-toggle"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center"
            // A 44 px hit area that does not make the line 44 px tall.
            style={{ minHeight: 44, margin: '-14px 0', background: 'none', border: 0, padding: '0 6px', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
          >
            Details
          </button>
        )}
        {onForward && (inbound || m.sentAt) && !m.rawDeletedAt && (
          <button
            type="button"
            data-testid="letter-forward"
            onClick={onForward}
            className="inline-flex items-center"
            style={{ minHeight: 44, margin: '-14px 0', background: 'none', border: 0, padding: '0 6px', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
          >
            Forward
          </button>
        )}
      </div>
      {inbound && m.filedFromHeld && (
        <p data-testid="letter-filed-from-held" style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: 0 }}>
          {filedFromHeldWords(m.filedFromHeld, vendor)}
        </p>
      )}
      {!inbound && m.delivery && (
        // r109 mail-gap g1: a checked delivery notice came back about this letter. A failure in the refused
        // tone, with Write again; a delay in the letter's own ink, never refused. Static text, no motion.
        <p
          data-testid="letter-delivery"
          data-state={m.delivery.state}
          className="flex flex-wrap items-center gap-x-2"
          style={{
            fontSize: 12,
            margin: 0,
            overflowWrap: 'anywhere',
            color: m.delivery.state === 'did_not_arrive' ? 'var(--alarm-deep, #8C3322)' : 'var(--ink-2, #4F473C)',
          }}
        >
          <span>{deliveryLine(m.delivery, house.zone)}</span>
          {m.delivery.state === 'did_not_arrive' && onWriteAgain && (
            <button
              type="button"
              data-testid="letter-write-again"
              onClick={onWriteAgain}
              className="inline-flex items-center"
              // A 44 px hit area that does not make the line 44 px tall.
              style={{ minHeight: 44, margin: '-14px 0', background: 'none', border: 0, padding: '0 6px', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
            >
              Write again
            </button>
          )}
        </p>
      )}
      {inbound && open && (
        // In place, under the provenance line: one 160 ms opacity fade in, no exit, no height animation (ADR 0112).
        <ul id={detailsId} data-testid="letter-details" className="mail-fade-in grid gap-0.5" style={{ ...QUIET, margin: 0, padding: 0, listStyle: 'none', overflowWrap: 'anywhere' }}>
          {letterDetails(m, house).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {m.automatic === true && (
        // r103 mail-6: the gateway names an out-of-office or a bounce; the letter says so too, so it is not read as
        // a person's answer. Static text, no motion, 11.5px like the lines around it.
        <p data-testid="letter-automatic" style={{ ...QUIET, margin: 0 }}>
          {AUTOMATIC_LETTER_WORDS}
        </p>
      )}
      {!inbound && m.status === 'RELAY_REFUSED' && (
        // ADR 0099, founder 2026-09-21: the draft closed, not retried, and
        // the manager sees why — the gateway's own sentence, verbatim.
        <p
          data-testid="letter-refused"
          style={{ fontSize: 12, color: 'var(--alarm-deep, #8C3322)', margin: 0, overflowWrap: 'anywhere' }}
        >
          Not sent — it was refused on the way out:{' '}
          {facts
            ? facts.relayRefusalReason || 'no reason was recorded with this refusal.'
            : 'the reason could not be read with this thread.'}
        </p>
      )}
      {!inbound && held.length > 0 && (
        // COMMS-W22: why it was held, in words, never the rule code.
        <p data-testid="letter-held" style={{ ...QUIET, margin: 0 }}>
          {heldBecause(held)}
        </p>
      )}
      {look.removed && (
        <p data-testid="letter-removed" style={{ ...QUIET, margin: 0 }}>
          {look.removed}
        </p>
      )}
      {look.queued && <QueuedPullBack id={m.id} />}
      <FadeAway block show={Boolean(inbound && m.noReplyMarkedAt)}>
        <p data-testid="letter-no-reply" className="flex flex-wrap items-baseline gap-2" style={{ ...QUIET, margin: 0 }}>
          <span>Marked as needing no reply, {fmtWhen(m.noReplyMarkedAt)}.</span>
          {onTakeBack && (
            <button
              type="button"
              data-testid="letter-no-reply-undo"
              onClick={onTakeBack}
              disabled={takingBack}
              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
            >
              {takingBack ? 'Taking it back…' : 'It needs a reply after all'}
            </button>
          )}
        </p>
      </FadeAway>
    </li>
  );
}

const FOLD_BUTTON = {
  height: 44,
  width: '100%',
  textAlign: 'left',
  background: 'none',
  border: 0,
  borderTop: '1px solid var(--paper-2, #EAE4D8)',
  cursor: 'pointer',
  fontFamily: SANS,
  fontSize: 12.5,
  color: 'var(--ink-2, #4F473C)',
} as const;

/** One earlier letter, folded to a single 44 px row. */
function FoldedLetter({ m, vendor, onOpen, onFound }: { m: MailMessage; vendor: string; onOpen: () => void; onFound: () => void }) {
  return (
    <li data-testid="mail-letter-folded" data-letter-id={m.id} style={{ listStyle: 'none' }}>
      <button type="button" aria-expanded={false} onClick={onOpen} className="flex items-baseline gap-2" style={FOLD_BUTTON}>
        <span style={{ fontWeight: 600, color: 'var(--ink-1, #211C16)', whiteSpace: 'nowrap' }}>
          {m.direction === 'inbound' ? vendor : 'The house'}
        </span>
        <span style={{ fontFamily: MONO, fontSize: 12, color: 'var(--ink-4, #665D50)', whiteSpace: 'nowrap' }}>{fmtWhen(letterAt(m))}</span>
        <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{foldedLine(m)}</span>
      </button>
      <FindableWords text={m.text} onMatch={onFound} testId="folded-findable" />
    </li>
  );
}

export function MailThread({
  threadKey,
  withKey = null,
  onBack,
  onBackToMail,
  backLabel,
  onOpenPerson,
  canReply,
  draftedOrderIds,
  onOpenReply,
  onAnswer,
  onForward,
  onOpenThread,
  bookFacts,
  houseAddress = null,
  houseZone = null,
  term = '',
  onClearTerm,
}: {
  threadKey: string;
  /** The search term in the address: its words are marked, the letters that hold them open, a bar steps through them. */
  term?: string;
  /** Takes the term out of the address. */
  onClearTerm?: () => void;
  /** The person the thread was opened from (`vendor:`, `team:` or `guest:`); null reads by key alone. */
  withKey?: string | null;
  /** Back to the list. `announce` is said there once, with the thread's title, when "Mark as new" took. */
  onBack: (then?: { announce: string; title: string }) => void;
  /** Mail's own list, for a thread this reader cannot see: it clears the person too. */
  onBackToMail?: () => void;
  backLabel: string;
  onOpenPerson: (key: string) => void;
  /** Owner or manager of this house; staff and an unknown role are false. */
  canReply: boolean;
  /** Orders with a drafted reply waiting (useCommsNextData's drafts). */
  draftedOrderIds: ReadonlySet<string>;
  onOpenReply: (orderId: string) => void;
  /**
   * Opens the composer on a reply to this thread's newest letter (gap 3). The
   * thread and its person are named, so a reply held here resumes (r109 g2).
   */
  onAnswer?: (answer: MailAnswer, at?: { threadKey: string; personKey: string | null }) => void;
  /** Opens the composer forwarding one stored letter (r112 g5); owner or manager only. */
  onForward?: (forward: MailForward) => void;
  /** Opens another thread of the same person (the `n` key). */
  onOpenThread?: (key: string) => void;
  bookFacts?: ReadonlyMap<string, LetterFacts>;
  /** The house's Mudavym address and time zone, from the summary, for each letter's Details (r108 mail-gap g8). */
  houseAddress?: string | null;
  houseZone?: string | null;
}) {
  const house = { address: houseAddress, zone: houseZone };
  const q = useMailThread(threadKey, withKey);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const again = useReadAgain(q, headingRef, `${threadKey}|${withKey}`);
  const arrive = useArriveFocus();
  const pages = q.data?.pages ?? [];
  const head = pages[0] ?? null;
  // Pages are held newest-first; the reader joins them oldest-first.
  const letters = pages
    .slice()
    .reverse()
    .flatMap((p) => p.messages);
  // A thread the reader may not see reads as one that is not there: the page says no more.
  const missing = !again.failed && !!q.data && (!head || (!head.person && letters.length === 0));
  // The first letter's words name a thread with no subject, but only once the oldest page is in:
  // while older letters are unloaded, the first one held is not the thread's first.
  const heading = threadHeading(
    head?.subject,
    head?.person?.name,
    q.hasNextPage ? null : letters.find((m) => m.text.trim())?.text,
  );
  const vendor = personWords(head?.person?.name, mailKindOf(head?.person));
  const order = head?.order ?? null;
  const replyOrder = canReply && order && draftedOrderIds.has(order.id) ? order.id : null;
  // Any thread with a vendor can be answered by hand, order or not; the
  // drafted reply, when there is one, stays the first act.
  const answer = canReply && onAnswer ? answerFor(head, letters) : null;
  // r108 mail-r108-8: `n` opens the next thread waiting on the house, `r` writes
  // a reply. They read the person's thread list the page already holds; with no
  // list held, or nothing else waiting, `n` does nothing. Typing, a dialog or a
  // modifier makes the key the reader's. No motion of its own: the view change
  // is the page's existing cross-fade, none under reduced motion.
  const qc = useQueryClient();
  const houseId = useHouse();
  const keyAct = useRef<(e: KeyboardEvent) => void>(() => {});
  const markNewRef = useRef<() => void>(() => {});
  // `g` then a letter is the app's go-to (the provider's own 1.2 s window): the
  // second key is its, not ours.
  const gAt = useRef(0);
  keyAct.current = (e) => {
    if (e.defaultPrevented || hasModifier(e) || isTypingTarget(e.target) || inOverlay(e.target) || inOverlay(document.activeElement)) return;
    const afterG = Date.now() - gAt.current < 1200;
    gAt.current = e.key === 'g' || e.key === 'G' ? Date.now() : 0;
    if (afterG) return;
    const act = threadKeyOf(e.key);
    if (act === 'reply' && answer && onAnswer) {
      e.preventDefault();
      // The reply is written on this thread, so it is held on it too (#2419 g2).
      onAnswer(answer, { threadKey, personKey: head?.person?.key ?? null });
    } else if (act === 'unseen' && unseenMark) {
      e.preventDefault();
      markNewRef.current();
    } else if (act === 'next' && withKey && onOpenThread) {
      const held = qc.getQueryData<InfiniteData<MailThreadsPage>>(mailKeys.threads(houseId, withKey));
      const next = nextWaiting(held?.pages.flatMap((p) => p.threads) ?? [], threadKey);
      if (!next) return;
      e.preventDefault();
      onOpenThread(next);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyAct.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const noReply = useNoReplyMark();
  // "Mark as new" (r111 mail-gap g5): the reader keeps this thread as a reminder. It goes back to the
  // list (Gmail's way), so the page's own mark-as-seen cannot undo it on the next render; the row's
  // New chip is there when the list is read again. Not while the opening mark is still on its way:
  // the two would land in either order. The view change is the page's own fade, none added.
  const unseen = useMarkThreadUnseen();
  const unseenMark = unseenMarkFor(head);
  const markNew = () => {
    if (!unseenMark || seen.isPending || unseen.isPending) return;
    unseen.mutate(unseenMark, {
      onSuccess: () => {
        onBack({ announce: 'Marked as new', title: head?.subject ?? 'No subject' });
      },
    });
  };
  markNewRef.current = markNew;
  // r109 mail-gap g2: a reply torn on this thread stays here, on the Stub.
  const replies = useContext(ReplyHoldsContext);
  const heldReply = canReply ? replies?.get(threadKey) : undefined;
  // Discarded words are not taken by the page (`take` skips them), so only live kept words stand in the way of a draft.
  const keptWords = Boolean(heldReply && !heldReply.discarded);
  const writeReplyRef = useRef<HTMLButtonElement | null>(null);
  const at = { threadKey, personKey: head?.person?.key ?? null };
  // "Draft a reply" (r113, DD-r112-19): the words come back and the composer opens holding them.
  // Nothing moves while it works; the label says "Drafting…" (ADR 0112).
  const drafting = useThreadDraft();
  // Earlier letters fold (r108 mail g9). The reader's unfolds are kept for this thread only.
  const [opened, setOpened] = useState<{ key: string; ids: ReadonlySet<string> }>({ key: threadKey, ids: new Set() });
  const unfoldedIds = opened.key === threadKey ? opened.ids : new Set<string>();
  const focusAfter = useRef<string | null>(null);
  // A letter that was drawn open stays open for as long as this thread is on screen: the
  // newest one folding when a newer one arrives would collapse the letter the reader is on.
  const shownOpen = useRef<{ key: string; ids: Set<string> }>({ key: threadKey, ids: new Set() });
  if (shownOpen.current.key !== threadKey) shownOpen.current = { key: threadKey, ids: new Set() };
  const open = new Set([...openLettersOf(letters, head), ...shownOpen.current.ids]);
  open.forEach((id) => shownOpen.current.ids.add(id));
  // Letters opened because the browser's find landed in them: no fade, and focus stays put,
  // so the match stays under the highlight.
  const foundOpen = useRef<{ key: string; ids: Set<string> }>({ key: threadKey, ids: new Set() });
  if (foundOpen.current.key !== threadKey) foundOpen.current = { key: threadKey, ids: new Set() };
  const unfoldFound = (ids: string[]) => {
    ids.forEach((id) => foundOpen.current.ids.add(id));
    setOpened({ key: threadKey, ids: new Set([...unfoldedIds, ...ids]) });
  };
  const unfold = (ids: string[]) => {
    focusAfter.current = ids[0] ?? null;
    setOpened({ key: threadKey, ids: new Set([...unfoldedIds, ...ids]) });
  };
  useLayoutEffect(() => {
    const id = focusAfter.current;
    if (!id) return;
    focusAfter.current = null;
    document.querySelector<HTMLElement>(`[data-letter-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }, [opened]);
  // r115 mail-r115-4: with a search term in the address, the letters that hold its words are drawn
  // open (no fade: nothing was pressed), so the marked words can be seen and stepped to.
  const hitIds = new Set(term ? letters.filter((m) => holdsWords(m.text, term)).map((m) => m.id) : []);
  const scopeRef = useRef<HTMLElement | null>(null);
  // Runs of folded letters; three or more in a row are one stack.
  const rows: Array<{ kind: 'open'; m: MailMessage } | { kind: 'fold'; m: MailMessage } | { kind: 'stack'; ms: MailMessage[] }> = [];
  for (let i = 0; i < letters.length; ) {
    const m = letters[i]!;
    if (open.has(m.id) || unfoldedIds.has(m.id) || hitIds.has(m.id)) {
      rows.push({ kind: 'open', m });
      i += 1;
      continue;
    }
    const run: MailMessage[] = [];
    while (i < letters.length && !open.has(letters[i]!.id) && !unfoldedIds.has(letters[i]!.id) && !hitIds.has(letters[i]!.id)) run.push(letters[i++]!);
    if (run.length >= STACK_AT) rows.push({ kind: 'stack', ms: run });
    else run.forEach((r) => rows.push({ kind: 'fold', m: r }));
  }
  // "N new letters below" (r108 mail g11): vendor letters that arrived after the first read, while the thread
  // is open. Only the first page can gain one; "Show earlier letters" adds old letters, not arrivals.
  const headIds = (head?.messages ?? []).map((m) => m.id);
  const entering = useEnteringKeys(headIds, threadKey, Boolean(head));
  // An auto-reply or a bounce is not waiting on anyone (the fold rule says the same), so it is no arrival.
  const arrived = letters.filter((m) => m.direction === 'inbound' && m.automatic !== true && entering.has(m.id));
  const newestArrived = arrived.length ? arrived[arrived.length - 1]!.id : null;
  const [cleared, setCleared] = useState<{ key: string; ids: ReadonlySet<string> }>({ key: threadKey, ids: new Set() });
  const clearedIds = cleared.key === threadKey ? cleared.ids : new Set<string>();
  const below = arrived.filter((m) => !clearedIds.has(m.id));
  const belowKey = below.map((m) => m.id).join('|');
  useEffect(() => {
    if (!newestArrived || below.length === 0) return;
    const el = document.querySelector<HTMLElement>(`[data-letter-id="${CSS.escape(newestArrived)}"]`);
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setCleared({ key: threadKey, ids: new Set([...clearedIds, ...arrived.map((m) => m.id)]) });
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [newestArrived, belowKey, threadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const jumpToArrived = () => {
    if (!newestArrived) return;
    const el = document.querySelector<HTMLElement>(`[data-letter-id="${CSS.escape(newestArrived)}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    el?.focus({ preventScroll: true });
    setCleared({ key: threadKey, ids: new Set([...clearedIds, ...arrived.map((m) => m.id)]) });
  };
  // The house's notes, oldest page first like the letters; a new one fades in.
  // The house's notes are not for staff (DD-r114-10): none is drawn for them,
  // whatever an older gateway served.
  const notes = canReply
    ? pages
        .slice()
        .reverse()
        .flatMap((p) => p.notes ?? [])
    : [];
  const enteringNotes = useEnteringKeys(notes.map((n) => n.id), threadKey, Boolean(head));
  const addNote = useAddNote(threadKey, withKey);
  const deleteNote = useDeleteNote(threadKey);
  const items = withNotes(rows, (r) => letterAt(r.kind === 'stack' ? r.ms[0]! : r.m), notes);
  const settleId = canReply ? noReplyTarget(head, letters) : null;
  // Only the newest marked letter offers to take its mark back: an older
  // mark is behind it in the thread, and taking it back changes nothing.
  const undoId = canReply
    ? (letters.filter((m) => m.direction === 'inbound' && m.noReplyMarkedAt).slice(-1)[0]?.id ?? null)
    : null;

  // "Not now" (r110 mail): a vendor thread that waits can be put off until a
  // time on the house's clock; while it is, it says until when, with Undo.
  // No motion: the choices and the line appear and go at once (ADR 0112).
  const notNow = useNotNow();
  const [choosing, setChoosing] = useState(false);
  const notNowOpenRef = useRef<HTMLButtonElement | null>(null);
  // r112 mail-r112-8: with the Not now choices open, Escape closes them and nothing else; the page's
  // own Escape (Back) comes on the next press. Capture phase, so it runs first and marks the key
  // handled. Not while typing or in a dialog. No motion: the choices just go.
  useEffect(() => {
    if (!choosing) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || hasModifier(e) || isTypingTarget(e.target) || inOverlay(e.target)) return;
      e.preventDefault();
      setChoosing(false);
      notNowOpenRef.current?.focus();
    };
    window.addEventListener('keydown', onEsc, true);
    return () => window.removeEventListener('keydown', onEsc, true);
  }, [choosing]);
  const vendorWith =
    head?.person?.kind === 'vendor' && head.person.providerId ? `vendor:${head.person.providerId}` : null;
  const canPutOff = Boolean(settleId && vendorWith);
  const putOffUntil = canReply && vendorWith && head?.notNow?.state === 'on' ? head.notNow.until : null;
  // A thread that came back is "Back from Not now" on its row until an owner
  // or manager opens it: opening it clears the snooze, once.
  const clearBack = useNotNow();
  const backId = canReply && vendorWith && head?.notNow?.state === 'back' ? `${vendorWith}|${head.key}` : null;
  useEffect(() => {
    if (backId && head && vendorWith) clearBack.mutate({ key: head.key, with: vendorWith, choice: null });
  }, [backId]); // eslint-disable-line react-hooks/exhaustive-deps

  // "New to you" (r36 mail gap 6): a thread on screen is read by this person
  // through the newest vendor letter it shows. Once per letter (the effect
  // runs only when that letter changes): a poll that brings nothing new sends
  // nothing; a letter that arrives while the thread is open is marked when it
  // is drawn. Every member keeps their own mark. The mark is idempotent, so a
  // remount sending it again changes nothing.
  const seen = useMarkThreadSeen();
  const mark = seenMarkFor(head);
  const markId = mark ? `${mark.with}|${mark.key}|${mark.through}` : null;
  useEffect(() => {
    if (mark) seen.mutate(mark);
  }, [markId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section ref={scopeRef} aria-label="Thread" className="mail-thread grid gap-3" style={{ fontFamily: SANS }}>
      <style>{MAIL_THREAD_PAGE_CSS}</style>
      <MailMotionStyles />
      {!missing && (
      <button
        type="button"
        onClick={() => onBack()}
        className="flex items-center gap-1"
        style={{ justifySelf: 'start', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
      >
        <ArrowLeft size={13} strokeWidth={1.75} aria-hidden />
        {backLabel}
      </button>
      )}

      {again.failed ? (
        <p role="alert" data-testid="thread-unread" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
          This thread could not be read ({failedReadWords(again.error)}). That does not mean it is empty.{' '}
          <RetryRead testId="thread-read-again" busy={again.busy} onClick={again.onPress} onRetry={() => void q.refetch()} />
        </p>
      ) : !q.data ? (
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-4, #665D50)' }}>Reading the thread…</p>
      ) : !head || (!head.person && letters.length === 0) ? (
        <div className="grid gap-2">
          <p role="status" data-testid="thread-missing" style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2, #4F473C)' }}>
            This thread is not in your house's mail.
          </p>
          <button
            type="button"
            data-testid="thread-missing-back"
            onClick={onBackToMail ?? (() => onBack())}
            className="flex items-center gap-1"
            style={{ justifySelf: 'start', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
          >
            <ArrowLeft size={13} strokeWidth={1.75} aria-hidden />
            Back to Mail
          </button>
        </div>
      ) : (
        <>
          <header className="grid gap-1">
            <h2
              ref={(el) => {
                headingRef.current = el;
                arrive(el);
              }}
              tabIndex={-1}
              style={{
                outline: 'none',
                fontFamily: SERIF,
                fontSize: 20,
                fontWeight: 600,
                margin: 0,
                color: 'var(--ink-1, #211C16)',
                overflowWrap: 'anywhere',
              }}
            >
              {heading.title}
              {heading.quiet && (
                <span
                  data-testid="thread-no-subject"
                  style={{ fontFamily: SANS, fontSize: 12, fontWeight: 400, color: 'var(--ink-4, #665D50)', marginLeft: 8 }}
                >
                  {heading.quiet}
                </span>
              )}
            </h2>
            {/* r112 g2: who else in the house has seen it; the slot is held from first paint. */}
            {canReply && <SeenByLine seenBy={head.seenBy} />}
            <p className="flex flex-wrap items-baseline gap-2" style={{ margin: 0, fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
              {head.person ? (
                <button
                  type="button"
                  onClick={() => onOpenPerson(head.person!.key)}
                  style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
                >
                  {vendor}
                </button>
              ) : (
                <span>{EM}</span>
              )}
              <span data-testid="thread-kind" style={QUIET}>{mailKindOf(head.person)}</span>
              {order && (
                <Link to={`/orders/${order.id}`} style={{ fontFamily: MONO, fontSize: 11, color: 'var(--seal-deep, #14515C)' }}>
                  order {order.number ?? EM}
                </Link>
              )}
              <CopyThreadLink threadKey={threadKey} vendorKey={vendorWith} />
              <PrintThreadAct q={q} title={heading.title} person={vendor} zone={houseZone} />
            </p>
          </header>
          {term !== '' && onClearTerm && (
            <ThreadHitBar term={term} scope={scopeRef} threadKey={threadKey} earlierNotOpen={q.hasNextPage} onClear={onClearTerm} />
          )}
          {head.person && mailKindOf(head.person) !== 'vendor' && (
            <p data-testid="thread-arrived-only" style={{ ...QUIET, margin: 0 }}>
              {ARRIVED_ONLY}
            </p>
          )}

          {/* The cursor to the earlier page is on the oldest page read, the last one held. */}
          {q.hasNextPage && (
            <div>
              <button
                type="button"
                onClick={() => void q.fetchNextPage()}
                disabled={q.isFetchingNextPage}
                style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
              >
                {q.isFetchingNextPage ? 'Reading earlier letters…' : 'Show earlier letters'}
              </button>
            </div>
          )}
          {!q.hasNextPage && pages.length > 1 && (
            <p style={{ ...QUIET, margin: 0 }}>This is the first letter of the thread.</p>
          )}
          {q.isFetchNextPageError && (
            <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              The earlier letters could not be read ({failedReadWords(q.error)}).
            </p>
          )}

          {pages.some((p) => p.heldMarksRead === false) && (
            <p role="status" data-testid="thread-held-marks-unread" style={{ ...QUIET, margin: 0 }}>
              Whether a person filed any of these letters after it was held could not be read just now.
            </p>
          )}

          {pages.some((p) => p.attachmentsRead === false) && (
            <p role="status" data-testid="thread-files-unread" style={{ ...QUIET, margin: 0 }}>
              The files these letters carried could not be read just now. That does not mean there are none.
            </p>
          )}

          {pages.some((p) => p.notesRead === false) && (
            <p role="status" data-testid="thread-notes-unread" style={{ ...QUIET, margin: 0 }}>
              The house's notes on this thread could not be read just now. That does not mean there are none.
            </p>
          )}

          <ul className="grid gap-2" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map((item) => {
              if (item.kind === 'note') {
                const n = item.n;
                return (
                  <NoteItem
                    key={`note-${n.id}`}
                    note={n}
                    entering={enteringNotes.has(n.id)}
                    onDelete={n.mine ? () => deleteNote.mutate(n.id) : undefined}
                  />
                );
              }
              const r = item.r;
              return r.kind === 'open' ? (
                <Letter
                  key={r.m.id}
                  m={r.m}
                  vendor={vendor}
                  facts={bookFacts?.get(r.m.id)}
                  term={term}
                  unfolded={(unfoldedIds.has(r.m.id) && !foundOpen.current.ids.has(r.m.id)) || entering.has(r.m.id)}
                  onTakeBack={r.m.id === undoId ? () => noReply.mutate({ id: r.m.id, marked: false }) : undefined}
                  takingBack={noReply.isPending && noReply.variables?.marked === false}
                  house={house}
                  onWriteAgain={answer ? () => onAnswer?.(answer, at) : undefined}
                  onForward={
                    canReply && onForward
                      ? () =>
                          onForward({
                            letterId: r.m.id,
                            subject: head?.subject ?? null,
                            at: r.m.receivedAt ?? r.m.sentAt,
                            kind: r.m.kind ?? 'vendor',
                            writer: r.m.direction === 'inbound' ? vendor : 'The house',
                          })
                      : undefined
                  }
                />
              ) : r.kind === 'fold' ? (
                <FoldedLetter key={r.m.id} m={r.m} vendor={vendor} onOpen={() => unfold([r.m.id])} onFound={() => unfoldFound([r.m.id])} />
              ) : (
                <li key={`stack-${r.ms[0]!.id}`} data-testid="mail-letter-stack" style={{ listStyle: 'none' }}>
                  <button
                    type="button"
                    aria-expanded={false}
                    onClick={() => unfold(r.ms.map((x) => x.id))}
                    style={{ ...FOLD_BUTTON, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
                  >
                    {r.ms.length} earlier letters
                  </button>
                  {r.ms.map((x) => (
                    <FindableWords
                      key={x.id}
                      text={x.text}
                      testId="stack-findable"
                      onMatch={() => unfoldFound(r.ms.map((y) => y.id))}
                    />
                  ))}
                </li>
              );
            })}
          </ul>
          {deleteNote.isError && (
            <p role="alert" data-testid="mail-note-delete-failed" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              {noteFailWords(deleteNote.error, true)}
            </p>
          )}

          {/* The announcement is its own quiet region; the button below it is the act. */}
          <div
            role="status"
            aria-live="polite"
            data-testid="new-letter-live"
            style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
          >
            {below.length === 0 ? '' : below.length === 1 ? `A new letter from ${vendor}` : `${below.length} new letters from ${vendor}`}
          </div>
          {below.length > 0 && (
            // Zero height, so its arrival moves nothing; it sticks to the section's bottom edge while the letter is off screen.
            <div style={{ position: 'sticky', bottom: 12, height: 0, zIndex: 2, overflow: 'visible' }}>
              <button
                type="button"
                data-testid="new-letter-below"
                onClick={jumpToArrived}
                className={prefersReducedMotion() ? undefined : 'mail-fade-in'}
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  margin: '0 auto',
                  width: 'fit-content',
                  minHeight: 44,
                  padding: '0 16px',
                  borderRadius: 22,
                  border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                  background: 'var(--paper-0, #FAF7F1)',
                  color: 'var(--seal-deep, #14515C)',
                  fontFamily: SANS,
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {below.length === 1 ? '1 new letter below' : `${below.length} new letters below`}
              </button>
            </div>
          )}

          {q.isError && q.data && !q.isFetchNextPageError && (
            <p role="status" style={{ ...QUIET, margin: 0 }}>
              This thread could not be read again just now ({failedReadWords(q.error)}). It is as it was.
            </p>
          )}

          {noReply.isError && (
            <p role="alert" data-testid="no-reply-failed" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              {noReplyFailWords(noReply.error, noReply.variables?.marked !== false)}
            </p>
          )}

          {unseen.isError && (
            <p role="alert" data-testid="mark-new-failed" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              {unseenFailWords(unseen.error)}
            </p>
          )}

          {heldReply && (
            <Stub
              key={`reply-${heldReply.n}`}
              words={heldLine(heldReply.words.subject, heldReply.words.body)}
              onResume={() => {
                writeReplyRef.current?.focus();
                // The words held, over the thread as it is shown now (r110 g2).
                onAnswer?.(answer ? { ...heldReply.answer, seenThrough: answer.seenThrough } : heldReply.answer, at);
              }}
              onDiscard={() => replies?.discard(threadKey)}
              onRestore={() => replies?.restore(threadKey)}
              footer="Not sent. Kept in this tab."
            />
          )}

          <MailThreadHold threadKey={threadKey} personKey={head?.person?.key ?? withKey} heldBy={head?.heldBy} canDecide={canReply} />

          <ThreadWriters threadKey={threadKey} personKey={head?.person?.key ?? withKey} enabled={canReply && Boolean(head)} />

          {putOffUntil && vendorWith && head && (
            <p data-testid="thread-not-now" className="flex flex-wrap items-baseline gap-2" style={{ ...QUIET, margin: 0 }}>
              <span>Not now until {fmtWhen(putOffUntil)}.</span>
              <button
                type="button"
                data-testid="thread-not-now-undo"
                className="max-sm:min-h-[44px]"
                onClick={() => notNow.mutate({ key: head.key, with: vendorWith, choice: null })}
                disabled={notNow.isPending}
                style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}
              >
                {notNow.isPending && notNow.variables?.choice === null ? 'Taking it back…' : 'Undo'}
              </button>
            </p>
          )}

          {notNow.isError && (
            <p role="alert" data-testid="not-now-failed" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              {notNowFailWords(notNow.error, notNow.variables?.choice != null)}
            </p>
          )}

          {(replyOrder || answer || settleId || unseenMark) && (
            <div className="flex flex-wrap gap-2">
              {replyOrder && (
                <button
                  type="button"
                  data-testid="open-thread-reply"
                  className="max-sm:min-h-[44px]"
                  onClick={() => onOpenReply(replyOrder)}
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                    background: 'var(--seal-tint, rgba(26,94,107,.1))',
                    color: 'var(--seal-deep, #14515C)',
                    cursor: 'pointer',
                  }}
                >
                  Open the drafted reply
                </button>
              )}
              {answer && (
                <button
                  type="button"
                  data-testid="write-thread-reply"
                  ref={writeReplyRef}
                  className="max-sm:min-h-[44px]"
                  onClick={() => onAnswer?.(answer, at)}
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--rule, rgba(33,28,22,.14))',
                    background: 'transparent',
                    color: 'var(--seal-deep, #14515C)',
                    cursor: 'pointer',
                  }}
                >
                  Write a reply
                </button>
              )}
              {answer && keptWords && (
                // Kept words open the composer in place of a draft (the page takes them), so a draft would
                // spend an allowance-gated model call and then be dropped. Say what to do first instead.
                <span data-testid="draft-held-note" style={{ ...QUIET, alignSelf: 'center' }}>
                  Resume or discard your kept words to draft a reply.
                </span>
              )}
              {answer && !keptWords && (
                <button
                  type="button"
                  data-testid="draft-thread-reply"
                  className="max-sm:min-h-[44px]"
                  disabled={drafting.isPending}
                  aria-busy={drafting.isPending || undefined}
                  onClick={() =>
                    drafting.mutate(
                      { key: threadKey, with: withKey ?? head?.person?.key ?? null },
                      { onSuccess: (drafted) => onAnswer?.({ ...answer, drafted }, at) },
                    )
                  }
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--rule, rgba(33,28,22,.14))',
                    background: 'transparent',
                    color: 'var(--seal-deep, #14515C)',
                    cursor: drafting.isPending ? 'default' : 'pointer',
                  }}
                >
                  {drafting.isPending ? 'Drafting\u2026' : 'Draft a reply'}
                </button>
              )}
              {settleId && (
                <button
                  type="button"
                  data-testid="thread-no-reply"
                  className="max-sm:min-h-[44px]"
                  onClick={() => noReply.mutate({ id: settleId, marked: true })}
                  disabled={noReply.isPending}
                  title="The newest letter and the ones before it stop waiting. A later letter waits again."
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--rule, rgba(33,28,22,.14))',
                    background: 'transparent',
                    color: 'var(--ink-2, #4F473C)',
                    cursor: 'pointer',
                  }}
                >
                  {noReply.isPending && noReply.variables?.marked ? 'Saving…' : 'No reply needed'}
                </button>
              )}
              {canPutOff && (
                <button
                  type="button"
                  data-testid="thread-not-now-open"
                  ref={notNowOpenRef}
                  className="max-sm:min-h-[44px]"
                  aria-expanded={choosing}
                  onClick={() => setChoosing((v) => !v)}
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--rule, rgba(33,28,22,.14))',
                    background: 'transparent',
                    color: 'var(--ink-2, #4F473C)',
                    cursor: 'pointer',
                  }}
                >
                  Not now
                </button>
              )}
              {unseenMark && (
                <button
                  type="button"
                  data-testid="thread-mark-new"
                  className="max-sm:min-h-[44px]"
                  onClick={markNew}
                  disabled={unseen.isPending || seen.isPending}
                  aria-keyshortcuts="u"
                  title="Keep this thread as new for you, and go back to the list."
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--rule, rgba(33,28,22,.14))',
                    background: 'transparent',
                    color: 'var(--ink-2, #4F473C)',
                    cursor: 'pointer',
                  }}
                >
                  {unseen.isPending ? 'Saving…' : 'Mark as new'}
                </button>
              )}
            </div>
          )}

          {/* Below the action row, not above it: a failure arriving above would push the buttons 32 px
              down under the cursor (r113 walk F-B). No fade: nothing moves, nothing animates. */}
          {drafting.isError && (
            <p role="alert" data-testid="draft-failed" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              {draftFailWords(drafting.error)}
            </p>
          )}

          {canPutOff && choosing && vendorWith && head && (
            <div role="group" aria-label="Not now until" data-testid="thread-not-now-choices" className="flex flex-wrap items-center gap-2">
              {NOT_NOW_CHOICES.map((c) => (
                <button
                  key={c.choice}
                  type="button"
                  data-testid={`thread-not-now-${c.choice}`}
                  className="max-sm:min-h-[44px]"
                  disabled={notNow.isPending}
                  onClick={() =>
                    notNow.mutate(
                      { key: head.key, with: vendorWith, choice: c.choice },
                      { onSuccess: () => setChoosing(false) },
                    )
                  }
                  style={{
                    fontSize: 12,
                    padding: '6px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--rule, rgba(33,28,22,.14))',
                    background: 'transparent',
                    color: 'var(--ink-2, #4F473C)',
                    cursor: 'pointer',
                  }}
                >
                  {c.label}
                </button>
              ))}
              <span style={QUIET}>09:00 house time</span>
            </div>
          )}

          {canReply && head.person && (
            <NoteWriter
              pending={addNote.isPending}
              onKeep={(body) => addNote.mutateAsync({ person: head.person!.key, body })}
            />
          )}
          {addNote.isError && (
            <p role="alert" data-testid="mail-note-failed" style={{ margin: 0, fontSize: 12, color: 'var(--alarm-deep, #8C3322)' }}>
              {noteFailWords(addNote.error, false)}
            </p>
          )}
        </>
      )}
    </section>
  );
}
