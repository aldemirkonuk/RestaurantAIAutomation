/**
 * CommunicationsNext data — the MERGE verdict's two halves reconciled at the
 * data layer: everything the old page showed at a glance is derived from the
 * same live sources (no new endpoints, no invented figures), and each glance
 * figure stays null until its query has actually answered.
 *
 * Sources — the TWO this page owns here (ADR 0083, amended 2026-09-25 and
 * 2026-10-01): useProcurementConversationHistory (the conversation book) and
 * the drafts awaiting action.
 *
 * The thread index left on 2026-10-01 (walk-through COMMS-W3, founder:
 * "Approve"): its only use was a "Threads" figure counting a list this page
 * never shows.
 *
 * "Vendor replies · 30 days" is counted by the server, from the same rows and the
 * same flag as the Mail tab (`GET /mail/summary`, migration
 * the_mail_list_is_read_by_person, `in_30d`) — D6, mail-receipts lane
 * 2026-11-11. It used to be counted here over the book's newest 100 rows,
 * where every INBOUND row was a "reply": a bounce, an auto-reply and the
 * second copy of one letter each counted, and the strip read 7 beside Mail's
 * 4. One count, one source: the two tabs cannot disagree, and the figure is
 * exact (no 100-row floor). "Sent · 30 days" stays on the book: an outbound
 * row is never a bounce or a copy, and the book's `sendState` is what decides
 * a letter left.
 *
 * Two sources left this page on that date, by the founder's answer
 * ("amend ADR 0083", option a):
 *   - the report schedules. `public.scheduled_reports` is created by no
 *     migration in `supabase/migrations/`, so `GET /reports/schedules` failed
 *     for every house and the banner below alarmed on every visit. The card
 *     returns when a real table exists (v3.0-TECH-DEBT, "Scheduled reports
 *     is a dead feature"); `check_queried_tables_exist.py` KNOWN_MISSING keeps
 *     the missing table visible to CI without this page having to say it.
 *   - the Gmail watch status. It is one deployment-wide Pub/Sub credential,
 *     not a fact about this house; it now reads on the admin desk
 *     (`pages/admin/next/AdminDesk.tsx`, ADR 0143).
 * Neither query is issued from here any more: a read this page cannot show
 * is a read it should not make.
 *
 * THREE STATES, NEVER TWO (ADR 0051 clause 3). Every source here can be
 * unanswered, failed, or answered, and this hook keeps all three apart:
 *
 *   unanswered  the figure is null and no failure is named
 *   failed      the figure is null AND `failed.<source>` is true
 *   answered    the figure is a number, zero included
 *
 * The rebuild originally collapsed the first two — `schedulesKnown = data !==
 * undefined` and `isError = historyQ.isError` — so a permanent 500 rendered as
 * latency forever and four of the then five sources had no failure surface.
 */

import { useMemo } from 'react';
import {
  useProcurementConversationHistory,
  type ProcurementHistoryItem,
} from '../../../hooks/queries/useConversationQueries';
import { useActiveConversations } from '../../../hooks/queries/useDraftEmailQueries';
import { failedReadWords, sendState } from './cm-format';
import { lettersLast30 } from './mail-format';
import { useMailSummary } from './useMailData';
import { allRead } from './all-read';

/**
 * Server-imposed windows this page renders behind. Each entry cites the query
 * that imposes it, and `scripts/check_windowed_figures.py` (W1) re-reads that
 * citation on every CI run: move the server's cap and the guard fails rather
 * than letting the page's floor prose become a confident falsehood.
 */
export const COMMS_SERVER_WINDOWS = {
  /**
   * procurement.service.ts:4208 — `getConversationHistory` ends
   * `.or(…).or(…).order("created_at", { ascending: false }).limit(100)`. The
   * 30-day sent figure is filtered from that page, so once the page is full the
   * figure is a floor and the strip prints `≥`. (The replies figure left this
   * window on 2026-11-11, D6: the server counts it.)
   *
   * WHAT THIS CITATION DOES AND DOES NOT BUY. `check_windowed_figures.py`
   * requires the `<file>.ts:<line>` form and re-reads the cited FILE for a
   * matching `.limit(N)` — it does not re-read the cited LINE. This citation
   * said `:3820` and quoted `.in("status", HISTORY_STATUSES)`; within six hours
   * ADR 0084 replaced that status allow-list with the two `.or()` deny-list
   * filters above and moved the query, and the guard stayed green over a
   * citation that no longer described anything. The line is corrected here, and
   * the prose is kept to what the query still actually does.
   */
  HISTORY_ROWS: 100,
} as const;

export interface CommsGlance {
  /** null = the query behind the figure has not answered (or has failed). */
  draftsPending: number | null;
  sentLast30: number | null;
  /** Letters in over the last 30 days, as Mail counts them (GET /mail/summary). Exact. */
  repliesLast30: number | null;
  /** True when the history window hit its server cap — the sent figure is a floor. */
  sentLast30Truncated: boolean;
}

/** Which of the three owned sources returned a failure. Never merged with "unknown". */
export interface CommsFailures {
  history: boolean;
  drafts: boolean;
  /** GET /mail/summary, the source of "Vendor replies · 30 days". */
  mail: boolean;
}

/** Reader-facing names, in strip order, for the sentence the banner prints. */
const SOURCE_LABELS: Array<[keyof CommsFailures, string]> = [
  ['history', 'the conversation book'],
  // COMMS-W33: named as the page heads them ("The house has written").
  ['drafts', 'the replies the house has written'],
  ['mail', 'the count of letters in'],
];

/**
 * One waiting draft per order, the newest (COMMS-W24). The panel and the send
 * both act on an order's newest pending draft (`getPendingDraft`: newest
 * PENDING_APPROVAL, limit 1), so an older one on the same order used to be
 * listed and counted but could never be opened, sent or thrown away here.
 * `replaces` says how many older ones it stands in front of. Closing those
 * rows on the server is the INV-W26 branch's (founder, 2026-10-01).
 */
export function newestDraftPerOrder<T extends { orderId: string; createdAt: string }>(
  rows: readonly T[],
): (T & { replaces: number })[] {
  const byOrder = new Map<string, T & { replaces: number }>();
  const newestFirst = [...rows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  for (const row of newestFirst) {
    const kept = byOrder.get(row.orderId);
    if (kept) kept.replaces += 1;
    else byOrder.set(row.orderId, { ...row, replaces: 0 });
  }
  return [...byOrder.values()];
}

export function useCommsNextData({ enabled = true }: { enabled?: boolean } = {}) {
  // r107 mail-gap g6: Mail's list reads neither the book nor the drafts, so a cold
  // load of ?tab=mail asks for neither; a thread, a person, a draft or a reply, or
  // Letters, asks for them (once; they are the same cache entries after that).
  // Every query this page reads lives in a shared hook whose key carries the
  // house (`scripts/check_windowed_figures.py` W7 reads those keys). The two
  // page-local keys that also carried it left with their sources, 2026-09-25.
  const historyQ = useProcurementConversationHistory({ enabled });
  // Drafts awaiting action come from the same live source the orders DraftRail
  // uses — the history endpoint filters drafts out at the SQL level, so
  // deriving "drafts waiting" from it was a structurally guaranteed false
  // zero (communications-audit.md, BLOCKER 2).
  const activeQ = useActiveConversations({ enabled });
  // "Vendor replies · 30 days" (D6). The same query the tab label reads, so it is one
  // fetch however many places read it; it polls only while Mail is shown.
  const mailQ = useMailSummary(false);
  const drafts = useMemo(() => newestDraftPerOrder(activeQ.data ?? []), [activeQ.data]);

  const rows: ProcurementHistoryItem[] = useMemo(() => {
    const items = historyQ.data ?? [];
    return [...items].sort(
      (a, b) => new Date(b.sentAt ?? b.createdAt).getTime() - new Date(a.sentAt ?? a.createdAt).getTime(),
    );
  }, [historyQ.data]);

  const glance: CommsGlance = useMemo(() => {
    const cutoff = Date.now() - 30 * 86_400_000;
    const within30 = (i: ProcurementHistoryItem) => new Date(i.sentAt ?? i.createdAt).getTime() >= cutoff;
    return {
      draftsPending: activeQ.data === undefined ? null : drafts.length,
      sentLast30:
        historyQ.data === undefined
          ? null
          : historyQ.data.filter((i) => i.direction !== 'INBOUND' && sendState(i.status) === 'sent' && within30(i))
              .length,
      // A server older than D6 sends no inLast30: unknown, never 0.
      repliesLast30: lettersLast30(mailQ.data),
      // The history endpoint serves at most COMMS_SERVER_WINDOWS.HISTORY_ROWS;
      // when the window is full the sent figure is a floor, and the strip says
      // so with GE. The replies figure is counted by the server and is exact.
      sentLast30Truncated: (historyQ.data?.length ?? 0) >= COMMS_SERVER_WINDOWS.HISTORY_ROWS,
    };
  }, [historyQ.data, activeQ.data, drafts, mailQ.data]);

  const failed: CommsFailures = {
    history: historyQ.isError,
    drafts: activeQ.isError,
    mail: mailQ.isError,
  };

  const failedSources = SOURCE_LABELS.filter(([k]) => failed[k]).map(([, label]) => label);

  return {
    rows,
    glance,
    /**
     * The drafts themselves, not just how many there are.
     *
     * The strip has counted them since the rebuild; nothing could OPEN one,
     * which is what packet 2 owed. Same query, so the count and the list can
     * never disagree — a figure and a list from two reads is how a page ends up
     * saying "3 waiting" over an empty column.
     */
    drafts,
    /** True only when the drafts register actually answered. */
    draftsKnown: activeQ.data !== undefined,
    hasData: historyQ.data !== undefined,
    isError: historyQ.isError,
    /** The server's words for why the book failed (COMMS-W33), never "status code 500". */
    errorMessage: failedReadWords(historyQ.error),
    /** When each read last answered (`dataUpdatedAt`, 0 = never): a failed refresh says it (COMMS-W33). */
    historyAt: historyQ.dataUpdatedAt,
    draftsAt: activeQ.dataUpdatedAt,
    /** When the letters-in count last answered (0 = never). */
    mailAt: mailQ.dataUpdatedAt,
    draftsError: activeQ.isError ? failedReadWords(activeQ.error) : null,
    /** Per-source failure. The banner and the strip both read this. */
    failed,
    /**
     * Reader-facing names of the failed sources, for the banner's sentence.
     * Its emptiness IS the banner's condition — one source of truth, so a
     * banner can never appear naming nothing, nor a failure go unnamed.
     */
    failedSources,
    /** Rejects when any of the three was refused, once all three have answered. */
    refetch: () => allRead([historyQ, activeQ, mailQ].map((q) => q.refetch({ throwOnError: true }))),
  };
}
