/**
 * CommunicationsNext — the Mudavym redesign of `/communications` (ADR 0045 §5
 * wave, MAKEOVER-VERDICTS: MERGE with a warning on both sides).
 *
 * The verdict, enforced: today's page won on at-a-glance completeness ("shows
 * basically everything"); the redesign lost on "too much text". So the page
 * leads with a three-figure glance strip (all derived from live queries, each
 * an em dash until its query answers), every letter in and out reads under the
 * Mail tab (2026-11-07; it replaced the conversation book's ledger) — and the
 * founder's two named additions are built in: the channels rail makes the
 * page's integrations visible, and the template builders open inside a sheet
 * whose header says exactly what is going on (TemplateSheet).
 *
 * Honesty rules: an AI draft can never look sent (prc-02) — draft rows wear
 * "AI draft · not sent"; unknown figures are em dashes; a gateway failure is
 * said in words.
 *
 * Motions (06-pages/communications.md §1b): hover = ink. The ledger row's
 * settle left with the book (2026-11-07). Nothing else moves.
 *
 * ── 2026-09-04, ADR 0118: the house writes its own mail ────────────────────
 * The two legacy template workshops are gone from this page. Where they were,
 * there is now the house composer (sketch 100) and the house's own letter
 * library. The builders themselves are untouched and the legacy
 * `/communications` still mounts them, so ADR 0042's byte-for-byte promise for
 * the flag-off page holds; what changed is that nothing under `next/` imports
 * them any more.
 */

import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import { useSearchParams } from 'react-router-dom';
import { PenLine, Library } from 'lucide-react';
import { Stub } from '@/components/mudavym';
import { PageHead } from '../../../components/mudavym/PageHead';
import { Why } from '../../../components/mudavym/Why';
import './communications.css';
import { ink } from '../../../lib/mudavym/motion';
import {
  EM,
  GE,
  SANS,
  failedReadsSentence,
  fmtAsOf,
  managesHouse,
  readAgainFailed,
  type FailedRead,
} from './cm-format';
import { TemplateSheet, type HeldTemplate } from './TemplateSheet';
import { changedLine, heldLine, ReplyHoldsContext, useHeldWords, useReplyHolds } from './held-words';
import type { MailForward } from './Compose/ForwardBits';
import { ComposeSheet, type HeldLetter } from './Compose/ComposeSheet';
import { DraftedReplyPanel, type DraftedReply } from './DraftedReplyPanel';
import { LetterRequestsPanel, PILL, useLetterRequests } from './LetterRequestsPanel';
import { useLetterSenderStanding } from './Compose/useComposeData';
import { HouseDrafts, useHouseDrafts, type HouseDraft } from './Compose/HouseDrafts';
import { COMMS_SERVER_WINDOWS, useCommsNextData } from './useCommsNextData';
import { MailTab } from './MailTab';
import { CodeHold, loaders, whoHoldPx } from './mail-code';
import { composerLayout, type MailAnswer, mailTabLabel } from './mail-format';
import { revealLetter } from './Compose/newer-in-thread';
import { tabMove } from './mail-keys';
import { useMailSummary } from './useMailData';
import { useWritingBeat } from './useMailWriters';
import { PressAct } from '@/pages/receiving/next/PressAct';
import { useKeptNotice } from '@/pages/receiving/next/useKeptNotice';
import { useSettled } from '@/pages/receiving/next/useSettled';
import { allRead } from './all-read';
import { SkeletonRows } from '@/components/mudavym/Skeletons';
import { Figure } from '@/components/mudavym/Figure';
import { useReflow } from '@/lib/mudavym/pageMotion';

// Who is writing is drawn only on the Mail list, so its code is fetched when that list shows it.
const WhoIsWriting = lazy(() => loaders.whoIsWriting());

function GlanceFigure({
  label,
  value,
  floor = false,
  failed = false,
  floorNote,
  at = 0,
}: {
  label: string;
  value: number | null;
  /** When the figure's reads last answered (`dataUpdatedAt`); said when a later read failed. */
  at?: number;
  /** Says, on hover, WHY the figure is a floor — the cap and where it comes from. */
  floorNote?: string;
  /** True when the figure is a floor (its source window was truncated). */
  floor?: boolean;
  /**
   * True when this figure's query FAILED, as distinct from not having answered.
   * Both render the em dash — the figure is genuinely unknown either way — but
   * they must not be the same state to a reader (ADR 0051 clause 3), so a
   * failed figure carries its own accessible name and colour, and the banner
   * above names the source in words. The alternative, four failure sentences
   * inside a strip built to be scanned, would bury the distinction it exists
   * to draw.
   */
  failed?: boolean;
}) {
  const unknown = value === null;
  // COMMS-W33 (founder: "A: keep, say when"): a figure whose read failed after
  // answering keeps its number, and says when it is from. It used to show 4 in
  // red while its accessible name said only "could not be loaded" and the
  // banner said it showed an em dash.
  const said = failed
    ? unknown
      ? `${label}: could not be read`
      : `${label}: ${floor ? GE : ''}${value} as it was ${fmtAsOf(at)}. It could not be read again.`
    : unknown
      ? `${label}: has not answered yet`
      : undefined;
  return (
    <div style={{ minWidth: 96 }}>
      <span className="cx-small" style={{ display: 'block', ...(failed ? { color: 'var(--alarm-deep, #8C3322)' } : {}) }}>
        {label}
      </span>
      <span
        data-state={failed ? 'failed' : unknown ? 'unanswered' : 'measured'}
        aria-label={said}
        title={failed ? said : floor ? floorNote : undefined}
        style={{
          fontSize: 20,
          fontWeight: 600,
          fontVariantNumeric: 'tabular-nums',
          color: failed ? 'var(--alarm-deep, #8C3322)' : 'var(--ink-1, #211C16)',
        }}
      >
        <Figure value={value} format={(n) => (floor ? `${GE}${n}` : String(n))} empty={EM} />
      </span>
    </div>
  );
}

export default function CommunicationsNext() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  // r107 mail-gap g4: a bare /communications opens Mail (the founder's goal: a Mail
  // tab inside /communications), so the sidebar, the palette and a one-tap notice land
  // where every conversation is. Only an address that names Letters opens Letters: the
  // tab itself, or the drafted letter (`?draft=`) or the drafted reply (`?reply=`) that
  // live there. A person, thread, setup or senders link is Mail whatever else it carries.
  const mailLink = params.has('with') || params.has('thread') || params.has('setup') || params.has('senders');
  const tab: 'mail' | 'letters' =
    tabParam === 'letters'
      ? 'letters'
      : tabParam === 'mail' || mailLink
        ? 'mail'
        : params.has('draft') || params.has('reply')
          ? 'letters'
          : 'mail';
  // r107 mail-gap g6: the book and the drafts are Letters' own reads. Mail's list needs
  // neither, so a cold ?tab=mail asks for neither; a thread (its facts and its drafted
  // reply), a person, a draft or a reply asks for them, once.
  const lettersRead = tab === 'letters' || params.has('thread') || params.has('with') || params.has('draft') || params.has('reply');
  const data = useCommsNextData({ enabled: lettersRead });
  const { user, activeRole, activeRestaurantId } = useAuth();
  const manages = managesHouse(activeRole, user?.role);
  // Letters staff asked a manager to send (founder answer 3, 2026-09-21).
  const letterStanding = useLetterSenderStanding();
  const [compose, setCompose] = useState(false);
  const [library, setLibrary] = useState(false);
  /* Which drafted reply is open. One panel for the page, keyed off the row the
     page still holds, so a draft that vanishes under a refetch closes the panel
     rather than leaving it describing a letter that has gone. */
  const [draftOpen, setDraftOpen] = useState<string | null>(null);
  // Drafts Mudavym wrote (ADR 0230). `?draft=<id>` is the credit claim's link
  // to its letter; it opens that draft once the drafts list has answered.
  const houseDrafts = useHouseDrafts(lettersRead);
  const [draft, setDraft] = useState<HouseDraft | null>(null);
  // COMMS-W34: words a person left a sheet with stay on a stub where it was
  // opened — "new" for Write a letter, a drafted letter by its id, "t" for the
  // templates. Opening the sheet again hands them back and takes the stub away.
  const letters = useHeldWords<HeldLetter>();
  const templatesHeld = useHeldWords<HeldTemplate>();
  const [draftFrom, setDraftFrom] = useState<HeldLetter | null>(null);
  const [composeKey, setComposeKey] = useState(0);
  const [composeFrom, setComposeFrom] = useState<HeldLetter | null>(null);
  // r112 g5: the stored letter the open sheet forwards.
  const [forwardFrom, setForwardFrom] = useState<MailForward | null>(null);
  // "Write a reply" in a Mail thread (r28 gap 3): the composer opens on an
  // answer to that thread's newest letter.
  const [answerFrom, setAnswerFrom] = useState<MailAnswer | null>(null);
  // r109 mail-gap g2: a reply is held on its own thread, never under 'new'. Which
  // thread the open reply sheet answers, and whether this close held its words.
  const replies = useReplyHolds<HeldLetter, MailAnswer>(user?.userId, activeRestaurantId ?? user?.restaurantId);
  const [replyOn, setReplyOn] = useState<{ threadKey: string; personKey: string | null } | null>(null);
  const heldOnClose = useRef(false);
  // "Is writing a reply" (r114 g3): the open reply sheet beats on its thread while typed in.
  const writingBeat = useWritingBeat(compose && replyOn?.personKey ? replyOn : null);
  // A new letter to a vendor, opened from the vendor's person page in Mail (r107 DD-r106-8).
  const [writeTo, setWriteTo] = useState<{ providerId: string } | null>(null);
  const [templateFrom, setTemplateFrom] = useState<HeldTemplate | null>(null);
  // Resume takes its own stub away, and the button with it. Focus moves to the
  // row's own opener first, so the sheet hands focus back there when it closes
  // instead of dropping it on the page (ADR 0112: focus returns to the opener).
  const writeRef = useRef<HTMLButtonElement>(null);
  const libraryRef = useRef<HTMLButtonElement>(null);
  const openDraft = (d: HouseDraft) => {
    setDraftFrom(letters.words(d.id));
    letters.drop(d.id);
    setDraft(d);
    // COMMS-W35 (founder: "A: page + queue back"): an opened letter is in the
    // address its links already use, so a refresh reopens it. In place, not a
    // new step back.
    if (params.get('draft') !== d.id) {
      params.set('draft', d.id);
      setParams(params, { replace: true });
    }
  };
  const openCompose = () => {
    // The composer stays mounted, so a held letter is still in it. A reply
    // opened from Mail and left unwritten is not a new letter: a fresh sheet.
    if (replyOn) {
      // The mounted sheet holds a reply, which is its thread's: the new letter
      // opens on its own held words, or empty.
      setComposeFrom(letters.words('new'));
      setAnswerFrom(null);
      setWriteTo(null);
      setForwardFrom(null);
      setReplyOn(null);
      setComposeKey((k) => k + 1);
    } else if (answerFrom || writeTo || forwardFrom) {
      // A reply or a write-to sheet replaced the composer that held letter A, so A
      // lives only in the stub. With A held, Resume hands A back on a fresh sheet
      // (dropping the stub below must not lose it); with none, it is a blank sheet.
      setComposeFrom(letters.words('new'));
      setAnswerFrom(null);
      setWriteTo(null);
      setForwardFrom(null);
      setComposeKey((k) => k + 1);
    }
    letters.drop('new');
    setCompose(true);
  };
  const openWriteTo = (providerId: string) => {
    // A fresh sheet for the new letter: a letter held from before is left held.
    setComposeFrom(null);
    setAnswerFrom(null);
    setReplyOn(null);
    setForwardFrom(null);
    setWriteTo({ providerId });
    setComposeKey((k) => k + 1);
    setCompose(true);
  };
  const openAnswer = (a: MailAnswer, at?: { threadKey: string; personKey: string | null }) => {
    // A reply held on this thread opens with its words (g2); otherwise a fresh
    // sheet, and a letter held from before is left held.
    const held = at ? replies.take(at.threadKey) : null;
    setComposeFrom(held ? held.words : null);
    setWriteTo(null);
    setForwardFrom(null);
    setReplyOn(at ?? null);
    // A held reply is asked about what is newer than the thread shown NOW (r110 g2).
    setAnswerFrom(held ? { ...held.answer, seenThrough: a.seenThrough ?? held.answer.seenThrough } : a);
    setComposeKey((k) => k + 1);
    setCompose(true);
  };
  // r112 g5: a forward opens a fresh sheet on that stored letter; a letter held from before is left held.
  const openForward = (f: MailForward) => {
    setComposeFrom(null);
    setAnswerFrom(null);
    setWriteTo(null);
    setForwardFrom(null);
    setReplyOn(null);
    setForwardFrom(f);
    setComposeKey((k) => k + 1);
    setCompose(true);
  };
  const openLibrary = () => {
    setTemplateFrom(templatesHeld.words('t'));
    templatesHeld.drop('t');
    setLibrary(true);
  };
  const linked = params.get('draft');
  useEffect(() => {
    if (!linked || !houseDrafts.drafts) return;
    const hit = houseDrafts.drafts.find((d) => d.id === linked);
    if (hit && draft?.id !== hit.id) openDraft(hit);
  }, [linked, houseDrafts.drafts]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeDraft = () => {
    setDraft(null);
    rereadDrafts();
    if (linked) {
      // The link was what put the page on Letters; the tab is named before it goes (g4).
      // Only when Letters is what is showing: a letter opened from a Mail thread leaves Mail.
      if (tab === 'letters') params.set('tab', 'letters');
      params.delete('draft');
      setParams(params, { replace: true });
    }
  };

  /* `?reply=<orderId>` is the house counter's "Vendors waiting for a reply" link (COMMS-W19,
     shared batch 2 / DASH-W16e). Once the drafts read has answered it opens that
     order's drafted reply, as clicking its row does; when no draft matches, the
     page says so rather than opening nothing. The param goes when the panel or
     the note closes. */
  const replyLinked = params.get('reply');
  const replyHit = !!replyLinked && data.drafts.some((d) => d.orderId === replyLinked);
  // The draft the link already opened: once it is sent from the panel it leaves
  // the list, and that is not a link that found nothing.
  const [replyOpened, setReplyOpened] = useState<string | null>(null);
  useEffect(() => {
    if (!replyLinked || !replyHit) return;
    setDraftOpen(replyLinked);
    setReplyOpened(replyLinked);
  }, [replyLinked, replyHit]);
  const dropReply = () => {
    if (!params.has('reply')) return;
    // Name the tab only when it is Letters that shows: a reply opened from a Mail
    // thread adds `reply=` to a Mail address, and closing it leaves Mail where it was.
    if (tab === 'letters') params.set('tab', 'letters');
    params.delete('reply');
    setParams(params, { replace: true });
  };
  // A reply opened from its row writes the same link (COMMS-W35); the effect
  // above then counts it as opened here, so sending it is not later called a
  // link that found nothing.
  const openReply = (orderId: string) => {
    setDraftOpen(orderId);
    params.set('reply', orderId);
    setParams(params, { replace: true });
  };

  /* Everything not yet sent, from the three reads that list it: letters staff
     asked a manager to send, replies the house drafted on orders, and the
     house's own drafted letters. The count is null until all three have
     answered, so it can never undercount a list still in flight.
     2026-11-12: named "To send", not "Waiting on you". Mail says "waiting on
     you" for vendors owed a reply, and a staff member's own request waits on
     a manager, not on them; the same words never mean two things here. */
  const letterQ = useLetterRequests(letterStanding.restaurantId, lettersRead);
  const waitingParts = [
    letterStanding.restaurantId ? letterQ.data?.requests.length ?? null : 0,
    data.draftsKnown ? data.drafts.length : null,
    houseDrafts.drafts ? houseDrafts.drafts.length : null,
  ];
  const waitingCount = waitingParts.some((n) => n === null)
    ? null
    : waitingParts.reduce<number>((a, n) => a + (n ?? 0), 0);
  const waitingFailed = letterQ.isError || data.failed.drafts || houseDrafts.failed;
  // Three reads fill "To send"; they land together and the rest of the page comes under them.
  const toSendLanded = useSettled(waitingCount !== null || waitingFailed, 2500);
  const draftRows = useReflow<HTMLUListElement>(toSendLanded ? data.drafts.map((d) => d.id).join('|') : '');
  // COMMS-W33: every read on the page that could not be read, for the banner.
  // Each part of the page says its own reason and when its rows are from.
  const failedReads: FailedRead[] = [
    ...(data.failed.history ? [{ name: 'the letter counts', stale: data.hasData, at: data.historyAt ?? 0 }] : []),
    ...(data.failed.drafts
      ? [{ name: 'the replies the house has written', stale: data.draftsKnown, at: data.draftsAt ?? 0 }]
      : []),
    ...(letterQ.isError
      ? [{ name: 'the letters waiting for a manager', stale: letterQ.data !== undefined, at: letterQ.dataUpdatedAt ?? 0 }]
      : []),
    ...(houseDrafts.failed
      ? [{ name: 'the drafted letters', stale: houseDrafts.drafts !== null, at: houseDrafts.at ?? 0 }]
      : []),
  ];
  const waitingAt = Math.min(
    ...failedReads.filter((r) => r.name !== 'the letter counts' && r.stale).map((r) => r.at),
  );
  const waitingSaid = !waitingFailed
    ? undefined
    : waitingCount === null
      ? 'To send: could not be read'
      : `To send: ${waitingCount} as it was ${fmtAsOf(waitingAt)}. It could not be read again.`;
  // "Try again" re-reads everything on the page; it used to re-read two of six.
  const queryClient = useQueryClient();
  // Any of them refused is a refusal: the button never ticks beside a banner that still stands.
  const banner = useKeptNotice(failedReads.length > 0 ? failedReadsSentence(failedReads) : null, () =>
    allRead([
      data.refetch(),
      houseDrafts.refetch(),
      ...(letterStanding.restaurantId ? [letterQ.refetch({ throwOnError: true })] : []),
      ...['comms-senders', 'comms-strangers', 'house-letter-queued'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }, { throwOnError: true }),
      ),
    ]),
  );
  // Read again behind a sheet that has closed: the page's own banner says a refusal.
  const rereadDrafts = () => void Promise.resolve(houseDrafts.refetch()).catch(() => undefined);
  const rereadBook = () => void Promise.resolve(data.refetch()).catch(() => undefined);

  /* Mail and Letters (founder /goal 2026-11-07). The tab is in the address so
     a refresh, a shared link and Back keep it: `?tab=mail`, or a person
     (`?with=`) or thread (`?thread=`) link, opens Mail, and so does a bare
     `/communications` (r107 g4); `?tab=letters`, `?draft=` and `?reply=` open
     Letters. Switching tabs is a
     step Back can undo, so it pushes; opening inside Mail replaces. */
  // The label's waiting count: read once on Letters, polled only on Mail.
  const mailSummary = useMailSummary(tab === 'mail');
  const showTab = (next: 'mail' | 'letters') => {
    if (next === tab) return;
    const p = new URLSearchParams(params);
    if (next === 'mail') p.set('tab', 'mail');
    else {
      for (const k of ['with', 'thread', 'setup', 'senders']) p.delete(k);
      // A bare address is Mail now, so Letters is named (g4).
      p.set('tab', 'letters');
    }
    setParams(p);
  };
  const draftedOrderIds = new Set(data.drafts.map((d) => d.orderId));
  // What the book already read about why a letter was held or refused (ADR
  // 0099, COMMS-W22); the Mail thread shows it beside the letter it names.
  const bookFacts = new Map(
    data.rows.map((r) => [r.id, { relayRefusalReason: r.relayRefusalReason, constraintFlags: r.constraintFlags }]),
  );

  // The letters and templates held on this page, under the buttons that opened them.
  const heldNew = (
    <div className="cx-held">
                {(() => {
                  const h = letters.get('new');
                  return h ? (
                    <Stub
                      key={`new-${h.n}`}
                      words={heldLine(h.words.subject, h.words.body)}
                      onResume={() => {
                        writeRef.current?.focus();
                        openCompose();
                      }}
                      onDiscard={() => {
                        // The composer is emptied by mounting a fresh one; Put it back mounts it with these words.
                        letters.discard('new');
                        setComposeFrom(null);
                        setAnswerFrom(null);
                        setWriteTo(null);
                        setForwardFrom(null);
                        setComposeKey((k) => k + 1);
                      }}
                      onRestore={() => {
                        letters.restore('new');
                        setComposeFrom(h.words);
                        setAnswerFrom(null);
                        setWriteTo(null);
                        setForwardFrom(null);
                        setComposeKey((k) => k + 1);
                      }}
                      footer={`${h.words.to ? `To ${h.words.to.providerName}. ` : ''}Not sent. Kept on this page until you leave it.`}
                    />
                  ) : null;
                })()}
      {tab === 'letters' &&
        (() => {
                  const h = templatesHeld.get('t');
                  return h ? (
                    <Stub
                      key={`t-${h.n}`}
                      words={heldLine(h.words.draft.name || 'A new template', h.words.draft.body)}
                      onResume={() => {
                        libraryRef.current?.focus();
                        openLibrary();
                      }}
                      onDiscard={() => templatesHeld.discard('t')}
                      onRestore={() => templatesHeld.restore('t')}
                      footer="Not saved. Kept on this page until you leave it."
                    />
                  ) : null;
                })()}
    </div>
  );

  return (
    <div
      className="mudavym min-h-screen"
      style={{ background: 'var(--paper-0, #FAF7F1)', color: 'var(--ink-1, #211C16)' }}
    >
      <style>{`
        .cm-row { transition: background ${ink.ms}ms ${ink.easing} }
        .cm-row:hover { background: var(--paper-1, #F3EFE6) }
        .cm-row:focus-visible { outline: 2px solid var(--seal, #1A5E6B); outline-offset: -2px }
        /* the two template-workshop buttons rest on a card fill rather than
           transparent — the value lives here, not inline, so .cm-row:hover
           above still governs them instead of being dead-cascaded under a
           style attribute (2026-08-31 follow-up to the wave-polish pass). */
        .cm-card { background: var(--paper-0, #FAF7F1) }
        @media (prefers-reduced-motion: reduce) { .cm-row { transition: none !important } }
      `}</style>
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <PageHead
          title="Communications"
          action={
            <button type="button" ref={writeRef} data-tour={tab === 'letters' ? 'comms-write' : undefined} onClick={openCompose} className="cx-btn cx-btn--main">
              <PenLine size={16} strokeWidth={1.75} aria-hidden />
              Write a letter
            </button>
          }
          more={
            tab === 'letters' ? (
              <button type="button" ref={libraryRef} onClick={openLibrary} className="cx-btn">
                <Library size={16} strokeWidth={1.75} aria-hidden />
                Letter templates
              </button>
            ) : null
          }
        />
        <nav
          aria-label="Mail and letters"
          data-tour="comms-tabs"
          className="cx"
          style={{ marginBottom: 24, borderBottom: '1px solid var(--paper-2, #EAE4D8)' }}
        >
        <div
          role="tablist"
          aria-label="Mail and letters"
          className="flex gap-1"
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            const order = ['mail', 'letters'] as const;
            const to = tabMove(e.key, order.indexOf(tab), order.length);
            if (to === null) return;
            e.preventDefault();
            showTab(order[to]);
            document.getElementById(`comms-tab-${order[to]}`)?.focus();
          }}
        >
          {(['mail', 'letters'] as const).map((t) => (
            <button
              key={t}
              id={`comms-tab-${t}`}
              type="button"
              role="tab"
              className="cx-tab comms-tab"
              aria-selected={tab === t}
              aria-controls="comms-panel"
              tabIndex={tab === t ? 0 : -1}
              onClick={() => showTab(t)}
            >
              {t === 'mail' ? mailTabLabel(mailSummary.data ?? null) : 'Letters'}
            </button>
          ))}
        </div>
        </nav>

        <div role="tabpanel" id="comms-panel" className="cx" aria-labelledby={`comms-tab-${tab}`}>
        {heldNew}
        {tab === 'mail' ? (
          <ReplyHoldsContext.Provider value={replies}>
          <MailTab
            draftedOrderIds={draftedOrderIds}
            onOpenReply={openReply}
            onAnswer={openAnswer}
            onForward={openForward}
            onWriteTo={openWriteTo}
            bookFacts={bookFacts}
            // ADR 0160 §113, Open item 3 (founder, 2026-09-18): senders and
            // strangers are mail, not money. Drawn in the Mail tab since r21
            // (2026-11-13), so Mail reaches every person who writes.
            whoIsWriting={
              <Suspense fallback={<CodeHold testId="who-is-writing-opening" height={whoHoldPx()}>Opening who is writing…</CodeHold>}>
                <WhoIsWriting />
              </Suspense>
            }
          />
          </ReplyHoldsContext.Provider>
        ) : (
        <>

        {/* The banner covers EVERY source this page owns, not just the
            letter counts. Before ADR 0083 it read `historyQ.isError`
            alone, so a failed thread index or drafts fetch rendered as a bare
            em dash — the mark ADR 0051 reserves for "has not answered".
            Extending the one banner rather than giving each figure its own
            sentence keeps the strip scannable AND puts every failure in words
            in one place; "Try again" refetches all of them.

            ADR 0083, amended 2026-09-25 (founder: "amend ADR 0083"): the page
            owns THREE sources — the book, the threads, the drafts. The report
            schedules and the Gmail watch status used to be named here too; the
            first reads a table no migration creates, so this banner fired for
            every house on every visit, and the second is deployment plumbing
            that now reads on the admin desk. A real failure of any of the
            three owned sources still raises this banner. */}
        {/* COMMS-W33: the banner now names every read on the page that failed
            and says when what is on screen is from (`failedReadsSentence`). It
            said "Request failed with status code 500" and "those figures show —
            because they failed, not because they are still in flight" over
            figures that showed 4, 3 and 3. */}
        {banner.notice && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"
            style={{
              fontFamily: SANS,
              border: '1px solid var(--paper-2, #EAE4D8)',
              background: 'var(--paper-1, #F3EFE6)',
            }}
          >
            <span style={{ fontSize: 13, color: 'var(--ink-2, #4F473C)' }}>{banner.notice}</span>
            <PressAct
              doneLabel=""
              onAct={banner.again}
              className="cx-btn"
            >
              Try again
            </PressAct>
          </div>
        )}

        {/* p15-2: while the count is unread the section holds the room its "Nothing is waiting to be sent." line
            will take (32 -> 62 px measured at 375), so the page below does not drop when the count lands.
            Held only while the read is in flight; a failed read lets go, as it never draws the line. */}
        <section
          aria-label="To send"
          className="mb-6"
          data-hold={waitingCount === null && !waitingFailed ? 'true' : undefined}
          style={waitingCount === null && !waitingFailed ? { minHeight: 64 } : undefined}
        >
          <h2 className="cx-h2" style={{ marginBottom: 16 }} aria-label={waitingSaid} title={waitingSaid}>
            To send · <Figure value={waitingCount} empty={EM} />
          </h2>
          {replyLinked && !replyHit && replyOpened !== replyLinked && (data.draftsKnown || data.failed.drafts) && (
            <p
              role="status"
              data-testid="reply-link-missing"
              className="mb-3 flex flex-wrap items-baseline gap-2"
              style={{ fontFamily: SANS, fontSize: 13, color: 'var(--ink-2, #4F473C)', margin: '0 0 12px' }}
            >
              {data.draftsKnown && !data.failed.drafts
                ? 'That reply is no longer waiting.'
                : 'That reply could not be looked up: the replies the house has written could not be read.'}
              <button
                type="button"
                onClick={dropReply}
                className="cx-link"
              >
                Dismiss
              </button>
            </p>
          )}
          {/* COMMS-W33: a zero from a read that then failed is not "nothing waiting"; the failed part says it. */}
          {waitingCount === 0 && !waitingFailed && (
            <p style={{ fontFamily: SANS, fontSize: 14, color: 'var(--ink-2, #4F473C)', margin: 0 }}>
              Nothing is waiting to be sent.
            </p>
          )}
          {!toSendLanded && <SkeletonRows rows={4} rowHeight={72} />}
          {toSendLanded && letterStanding.restaurantId && (
            <LetterRequestsPanel
              restaurantId={letterStanding.restaurantId}
              canRelease={letterStanding.canRelease}
              noMailbox={letterStanding.noMailbox}
              mailbox={letterStanding}
            />
          )}

          {/* ── the drafts waiting, which the strip could only count ────
              The act the census calls owed: a letter the house drafted, read and
              sent by a person's hold (ADR 0118). The list and the strip's figure
              come from the SAME read, so they cannot disagree. */}
          {toSendLanded && data.draftsKnown && data.drafts.length > 0 && (
            <section
              aria-label="Drafts waiting"
              style={{ marginBottom: 32 }}
            >
              {/* COMMS-W36: under "To send", so one level below it. */}
              <h3 className="cx-h3" style={{ marginBottom: 4 }}>
                The house has written · {data.drafts.length} waiting
              </h3>
              <ul ref={draftRows} className="cx-list" style={{ position: 'relative' }}>
                {data.drafts.map((d) => (
                  <li key={d.id} data-key={d.id} className="cx-draft">
                    <span className="cx-draft__what">
                      <span className="cx-row__name" style={{ fontWeight: 600 }}>{d.wineName ?? 'An order'}</span>
                      <span className="cx-small">
                        {[d.providerName, d.orderNumber].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {/* COMMS-W24: one row per order; the older drafts it stands in front of are said, not hidden. */}
                    {d.replaces > 0 && (
                      <span
                        data-testid="draft-replaces"
                        className="cx-meta"
                        style={{ order: 3, flexBasis: '100%' }}
                      >
                        {d.replaces === 1
                          ? 'An earlier draft for this order was replaced by this one.'
                          : `${d.replaces} earlier drafts for this order were replaced by this one.`}
                      </span>
                    )}
                    {/* COMMS-W13: a draft in a house with no mailbox cannot leave. */}
                    {letterStanding.noMailbox && (
                      <span
                        data-testid="draft-row-blocked"
                        className="cx-tag"
                        data-tone="warn"
                      >
                        {PILL.blocked.words}
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid="open-drafted-reply"
                      onClick={() => openReply(d.orderId)}
                      className="cx-btn"
                    >
                      Read it
                    </button>
                  </li>
                ))}
              </ul>
              {letterStanding.noMailbox && (
                <p className="cx-small">This house has no mailbox to send from yet, so none of these can leave.</p>
              )}
              {/* COMMS-W33: the rows above stay openable; this says when they are from. It used
                  to say "none can be opened from here" under rows that could be. */}
              {data.failed.drafts && (
                <p role="status" data-testid="drafts-stale" style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
                  {readAgainFailed(data.draftsError ?? '', data.draftsAt ?? 0, false)}
                </p>
              )}
            </section>
          )}
          {data.failed.drafts && !(data.draftsKnown && data.drafts.length > 0) && (
            <p
              role="status"
              data-testid="drafts-unread"
              className="mb-6"
              style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-2, #4F473C)' }}
            >
              {data.draftsKnown
                ? readAgainFailed(data.draftsError ?? '', data.draftsAt ?? 0, true, 'the replies the house has written')
                : `The replies the house has written could not be read (${data.draftsError ?? ''}). That does not mean none are waiting.`}
            </p>
          )}
          {toSendLanded && (houseDrafts.failed || (houseDrafts.drafts?.length ?? 0) > 0) && (
            <div>
              <HouseDrafts
                drafts={houseDrafts.drafts}
                failed={houseDrafts.failed}
                error={houseDrafts.error}
                at={houseDrafts.at}
                onOpen={openDraft}
                below={(d, focusRow) => {
                  const h = letters.get(d.id);
                  return h ? (
                    <Stub
                      key={h.n}
                      words={changedLine(h.words, { subject: d.subject ?? '', body: d.body })}
                      onResume={() => {
                        focusRow();
                        openDraft(d);
                      }}
                      onDiscard={() => letters.discard(d.id)}
                      onRestore={() => letters.restore(d.id)}
                      discardLabel="Discard my changes"
                      footer="The drafted letter itself stays as it was; only your changes are held here, until you leave this page."
                    />
                  ) : null;
                }}
              />
            </div>
          )}
          {/* Not while that letter is open here: one sent from its sheet leaves the
              list before the sheet closes, and the address goes with the sheet. */}
          {linked && draft?.id !== linked && houseDrafts.drafts && !houseDrafts.drafts.some((d) => d.id === linked) && (
            <p role="status" style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' }}>
              {/* COMMS-W31: for staff the letter may well still be a draft — it is just not theirs to open. */}
              {houseDrafts.withheld
                ? 'The letter this link points to is opened by an owner or manager of this house.'
                : 'The letter this link points to is no longer a draft — it was sent or discarded. Its thread under Mail says which.'}
            </p>
          )}
        </section>

        {/* What is behind the page: the last 30 days, and the rule every letter follows. */}
        {toSendLanded && (
        <section aria-label="Letters in the last 30 days">
          <h2 className="cx-h3">Last 30 days</h2>
          <div className="cx-figures">
            <GlanceFigure
              label="Sent"
              value={data.glance.sentLast30}
              floor={data.glance.sentLast30Truncated}
              floorNote={`At least this many: the book holds only the latest ${COMMS_SERVER_WINDOWS.HISTORY_ROWS} letters, and it is full.`}
              failed={data.failed.history}
              at={data.historyAt}
            />
            {/* Every kind for an owner or manager; staff are shown vendors' only (r105 mail-1).
                Counted by the server with Mail's own rule (D6), so the two tabs agree. */}
            <GlanceFigure
              label={manages ? 'Letters in' : 'Vendor replies'}
              value={data.glance.repliesLast30}
              failed={data.failed.mail}
              at={data.mailAt}
            />
          </div>
          <Why label="How a letter leaves">
            Nothing waiting here has been sent. A letter reaches a vendor only when a person holds the seal on it. Every letter in and out, by
            vendor and by thread, is under{' '}
            <button type="button" onClick={() => showTab('mail')} className="cx-link" style={{ fontSize: 14, minHeight: 0 }}>
              Mail
            </button>
            .
          </Why>
        </section>
        )}

        {/* "Who is writing" moved into the Mail tab on 2026-11-13 (r21);
            the page still mounts it, as MailTab's whoIsWriting. */}
        </>
        )}
        </div>
      </div>

      <ComposeSheet
        key={composeKey}
        open={compose}
        onClose={() => {
          setCompose(false);
          // A reply closed with nothing to keep (or queued) leaves no words in the tab.
          if (replyOn && !heldOnClose.current) replies.clear(replyOn.threadKey);
          heldOnClose.current = false;
        }}
        onHold={(w) => {
          if (replyOn && answerFrom) {
            heldOnClose.current = true;
            replies.hold(replyOn.threadKey, w, answerFrom, replyOn.personKey);
          } else letters.hold('new', w);
        }}
        onQueued={() => {
          if (replyOn) replies.clear(replyOn.threadKey);
        }}
        // "Read it first" (r110 g2): the thread is read again and the newer letter brought into view.
        onReadNewer={(id) => {
          void queryClient.invalidateQueries({ queryKey: ['mail-thread'] });
          revealLetter(id);
        }}
        // Beside the thread, on a desktop, from Mail only: a reply is written with the letter in view.
        layout={composerLayout(tab, composeFrom, answerFrom)}
        onTyping={writingBeat}
        prefill={
          composeFrom
            ? {
                providerId: composeFrom.to?.providerId ?? undefined,
                to: composeFrom.to?.email ?? null,
                subject: composeFrom.subject,
                body: composeFrom.body,
                insights: composeFrom.insights,
                templateId: composeFrom.templateId,
                answers: composeFrom.answers,
                person: composeFrom.person,
                answerContext: composeFrom.answerContext,
                ...(composeFrom.forward ? { forward: composeFrom.forward } : {}),
                ...(composeFrom.answers && answerFrom?.seenThrough ? { seenThrough: answerFrom.seenThrough } : {}),
              }
            : answerFrom
              ? {
                  providerId: answerFrom.providerId ?? undefined,
                  subject: answerFrom.subject,
                  answers: answerFrom.answers,
                  person: answerFrom.person,
                  answerContext: answerFrom.context,
                  seenThrough: answerFrom.seenThrough,
                  alsoTo: answerFrom.alsoTo,
                  // "Draft a reply" (r113): the written words, unsent, and what in them reads as a promise.
                  ...(answerFrom.drafted
                    ? { subject: answerFrom.drafted.subject, body: answerFrom.drafted.body, draftNotices: answerFrom.drafted.notices }
                    : {}),
                }
              : writeTo
                ? { providerId: writeTo.providerId, writeToVendor: true }
                : forwardFrom
                  ? { forward: forwardFrom }
                  : null
        }
      />
      {draft && (
        <ComposeSheet
          key={draft.id}
          open
          onClose={closeDraft}
          onHold={(w) => letters.hold(draft.id, w)}
          onDiscarded={rereadDrafts}
          prefill={{
            draftId: draft.id,
            providerId: draftFrom?.to?.providerId ?? draft.providerId,
            to: draftFrom?.to?.email ?? draft.to,
            subject: draftFrom?.subject ?? draft.subject ?? '',
            body: draftFrom?.body ?? draft.body,
            insights: draftFrom?.insights,
            templateId: draftFrom?.templateId,
            baseline: { subject: draft.subject ?? '', body: draft.body, to: draft.to },
          }}
        />
      )}
      {library && (
        <TemplateSheet held={templateFrom} onHold={(h) => templatesHeld.hold('t', h)} onClose={() => setLibrary(false)} />
      )}

      <DraftedReplyPanel
        open={draftOpen !== null}
        reply={
          (data.drafts.find((d) => d.orderId === draftOpen) as DraftedReply | undefined) ?? null
        }
        onClose={() => {
          setDraftOpen(null);
          dropReply();
        }}
        onSent={rereadBook}
        onDiscarded={rereadBook}
      />
    </div>
  );
}
