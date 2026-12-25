/**
 * The Mail tab's reads (founder /goal 2026-11-07; proposal Phase C). Every
 * read goes through the shared `apiClient` and is house-scoped server-side
 * (GET /mail/* takes the house from the token, never a parameter).
 *
 * Freshness (proposal F13; r41 mail audit, gaps 4 and 5): only the summary
 * polls every 30 s, and only while the Mail tab is shown; the tab label's
 * count reads it once, without polling, while Letters is shown. The lists —
 * people, a person's threads, an open thread — are read again when the
 * summary says something moved ({@link useMailListsFollowSummary}), and
 * otherwise every {@link MAIL_LIST_FALLBACK_MS}. Each list re-read fetches
 * every page already loaded, one after another, and a search re-runs over
 * every letter, so a quiet house no longer pays for them every 30 s. A change
 * on the summary reads only page 1 of each open list and merges it into the
 * pages held (r104 mail-gap g4, `mail-merge.ts`); the whole re-read is for the
 * fallback and a manual refresh. React
 * Query already stops an interval in a hidden browser tab
 * (`refetchIntervalInBackground` is false).
 *
 * Paging never caps (proposal G5): people and threads follow the server's
 * `next` cursor; a thread pages backwards by `before`.
 */

import { useEffect, useRef } from 'react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../contexts/AuthContext';
import { apiClient } from '../../../services/api/client';
import { integrationsApi } from '../../../services/api/integrations';
import type { SenderIdentity } from './Compose/useComposeData';
import type {
  MailAttachment,
  IntakeRead,
  MailKindFilter,
  MailIntakeResponse,
  MailboxReader,
  MailPeoplePage,
  MailSummary,
  MailThreadPage,
  MailThreadsPage,
  NotNowChoice,
  SeenMark,
} from './mail-format';
import { READ_ALL_ID, type MailThreadDraft } from './mail-format';
import { MAIL_INTAKE_ROUTE_LIVE } from './mail-intake-route';
import { headWentBack, mergePeopleHead, mergeThreadHead, mergeThreadsHead } from './mail-merge';

export const MAIL_POLL_MS = 30_000;

/**
 * How often a list is read again when the summary says nothing moved. It
 * bounds what the summary cannot see: a letter that was refused or pulled
 * back, or a letter a colleague sent from a house with no zone (its "out
 * today" is unknown, so it does not move).
 */
export const MAIL_LIST_FALLBACK_MS = 120_000;

export function useHouse(): string {
  const { user, activeRestaurantId } = useAuth();
  return activeRestaurantId ?? user?.restaurantId ?? '';
}

export const mailKeys = {
  summary: (house: string) => ['mail-summary', house] as const,
  people: (house: string, waitingOnly: boolean, search = '', kind: MailKindFilter = 'all', awaiting = false, mine = false) =>
    ['mail-people', house, waitingOnly, search, kind, awaiting, mine] as const,
  threads: (house: string, withKey: string, q = '') => ['mail-threads', house, withKey, q] as const,
  thread: (house: string, key: string, withKey: string) => ['mail-thread', house, key, withKey] as const,
};

/** GET /mail/summary. `poll` is true only while the Mail tab is shown. */
export function useMailSummary(poll: boolean) {
  const house = useHouse();
  return useQuery<MailSummary>({
    queryKey: mailKeys.summary(house),
    queryFn: async () => (await apiClient.get<MailSummary>('/mail/summary')).data,
    enabled: Boolean(house),
    staleTime: 15_000,
    refetchInterval: poll ? MAIL_POLL_MS : false,
  });
}

async function fetchPeoplePage(
  waitingOnly: boolean,
  search: string,
  kind: MailKindFilter,
  after: string | null,
  awaiting = false,
  mine = false,
) {
  const params: Record<string, string> = {};
  // r112 mail-fix (g2): only the people one of whose threads the reader has; the gateway filters in SQL.
  if (mine) params.mine = '1';
  if (waitingOnly) params.waiting = '1';
  // r108 mail-gap g7: the people the house wrote to who have not answered.
  if (awaiting) params.awaiting = '1';
  if (search) params.q = search;
  // The kind is asked for, so a page holds that kind and the next page is the next of that kind (r103 mail-1).
  if (kind !== 'all') params.kind = kind;
  if (after) params.after = after;
  return (await apiClient.get<MailPeoplePage>('/mail/people', { params })).data;
}

async function fetchThreadsPage(withKey: string, after: string | null, q = '') {
  const params: Record<string, string> = { with: withKey };
  if (after) params.after = after;
  if (q) params.q = q;
  return (await apiClient.get<MailThreadsPage>('/mail/threads', { params })).data;
}

async function fetchThreadPage(key: string, withKey: string | null | undefined, before: string | null) {
  const params: Record<string, string> = { key };
  // A team or guest thread is read by its person; one key can also be two vendors' threads.
  if (withKey) params.with = withKey;
  if (before) params.before = before;
  return (await apiClient.get<MailThreadPage>('/mail/thread', { params })).data;
}

/**
 * Reads page 1 of one open list, once, and folds it into the pages held. A
 * list nobody is looking at, one with nothing loaded, or a thread whose new
 * letters leave a gap is marked stale and read whole when next shown, as before.
 */
async function refreshHead(qc: QueryClient, queryKey: readonly unknown[]): Promise<void> {
  const [root, , a, b, c, d] = queryKey as [string, string, unknown, unknown, unknown, unknown];
  const stale = () => void qc.invalidateQueries({ queryKey, exact: true });
  const cur = qc.getQueryData<InfiniteData<unknown, string | null>>(queryKey);
  if (!cur || cur.pages.length === 0) return stale();
  if (root === 'mail-people') {
    // A page 1 of a filtered list (waiting, a search, a kind, or awaiting an answer, r108 g7) cannot be
    // folded in: a row that stopped matching is absent from it and would stay. Only the unfiltered list merges.
    if (a === true || b !== '' || (c ?? 'all') !== 'all' || d === true) return stale();
    const fresh = await fetchPeoplePage(a as boolean, b as string, (c as MailKindFilter) ?? 'all', null, false);
    if (headWentBack(cur as InfiniteData<MailPeoplePage, string | null>, fresh)) return stale();
    qc.setQueryData<InfiniteData<MailPeoplePage, string | null>>(queryKey, (now) => (now ? mergePeopleHead(now, fresh) : now));
  } else if (root === 'mail-threads') {
    // A page 1 read with words in it cannot be folded into the list: a thread that stopped holding them stays.
    if (b !== '' && b !== undefined) return stale();
    const fresh = await fetchThreadsPage(a as string, null);
    if (headWentBack(cur as InfiniteData<MailThreadsPage, string | null>, fresh)) return stale();
    qc.setQueryData<InfiniteData<MailThreadsPage, string | null>>(queryKey, (now) => (now ? mergeThreadsHead(now, fresh) : now));
  } else {
    const fresh = await fetchThreadPage(a as string, b as string | undefined, null);
    const merged = mergeThreadHead(cur as InfiniteData<MailThreadPage, string | null>, fresh);
    if (!merged) return stale();
    qc.setQueryData<InfiniteData<MailThreadPage, string | null>>(queryKey, (now) => (now ? (mergeThreadHead(now, fresh) ?? now) : now));
  }
}

/**
 * What, in the summary, moves when a Mail list can have changed: who is
 * waiting and since when, the day's and the month's letters in and out, and
 * the last letter stored at each door. Null before the summary is read.
 */
export function mailChangeMark(summary: MailSummary | null | undefined): string | null {
  if (!summary) return null;
  return JSON.stringify([
    summary.waitingPeople,
    summary.oldestWaitAt,
    summary.inToday,
    summary.outToday,
    summary.inLast30 ?? null,
    summary.doors?.houseMailbox?.lastStoredAt ?? null,
    summary.doors?.whatsapp?.lastStoredAt ?? null,
    summary.doors?.mudavymMail?.lastStoredAt ?? null,
  ]);
}

/**
 * The lists follow the summary (r41 mail audit, gaps 4 and 5): when its mark
 * moves, the people, every person's threads and every open thread of this
 * house are read again. The first summary read, and a summary that answers
 * the same again, read nothing. Mounted once, by the Mail tab.
 */
export function useMailListsFollowSummary(summary: MailSummary | null | undefined): void {
  const house = useHouse();
  const qc = useQueryClient();
  const mark = mailChangeMark(summary);
  const last = useRef<{ house: string; mark: string } | null>(null);
  useEffect(() => {
    if (mark === null) return;
    const before = last.current;
    last.current = { house, mark };
    if (!before || before.house !== house || before.mark === mark) return;
    for (const root of ['mail-people', 'mail-threads', 'mail-thread']) {
      for (const query of qc.getQueryCache().findAll({ queryKey: [root, house] })) {
        // A list on screen reads page 1 only; one nobody shows is marked stale. A failed
        // head read is marked stale too, so the list says it failed the way it always did.
        if (query.getObserversCount() === 0) {
          void qc.invalidateQueries({ queryKey: query.queryKey, exact: true });
        } else {
          void refreshHead(qc, query.queryKey).catch(() => qc.invalidateQueries({ queryKey: query.queryKey, exact: true }));
        }
      }
    }
  }, [house, mark, qc]);
}

/**
 * keepPreviousData, within one kind and one show only (r108 g7): the last list
 * stands in while a new term is read, and nothing else ever does. Another kind's
 * pages narrowed to this kind leave nothing, and everyone's list standing in
 * under "No answer yet" would say all of them owe the house a reply, so across
 * a kind or a show the read is pending, not a stand-in. The list it lends is a
 * real earlier read (scripts/check_no_seeded_defaults.py S2), never a seed.
 */
function keepPreviousDataWithinShow(kind: MailKindFilter, awaiting: boolean, mine: boolean) {
  return <T>(previous: T | undefined, previousQuery?: { queryKey: readonly unknown[] }): T | undefined =>
    previousQuery?.queryKey[4] === kind && previousQuery?.queryKey[5] === awaiting && previousQuery?.queryKey[6] === mine
      ? keepPreviousData(previous)
      : undefined;
}

/**
 * GET /mail/people, cursor-paged; "Show older people" appends the next page.
 * `search` (r28 mail gap 16) is the trimmed term, '' for none: the server
 * searches, so a person past the first page is found too. While a new term
 * is read, the last list stays on screen instead of "Reading the mail…".
 */
export function useMailPeople(waitingOnly: boolean, search = '', kind: MailKindFilter = 'all', awaiting = false, mine = false) {
  const house = useHouse();
  return useInfiniteQuery<MailPeoplePage>({
    queryKey: mailKeys.people(house, waitingOnly, search, kind, awaiting, mine),
    initialPageParam: null as string | null,
    placeholderData: keepPreviousDataWithinShow(kind, awaiting, mine),
    queryFn: ({ pageParam }) => fetchPeoplePage(waitingOnly, search, kind, pageParam ? String(pageParam) : null, awaiting, mine),
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: Boolean(house),
    staleTime: 15_000,
    refetchInterval: MAIL_LIST_FALLBACK_MS,
  });
}

/**
 * Start the read a click is about to ask for, when the pointer reaches a row,
 * focus lands on it or a finger touches it (r56 mail). Both reads only read: the
 * "seen" mark is a separate POST sent by the open thread, so looking ahead marks
 * nothing. It shares the open view's cache entry and its 15 s freshness, so a
 * row passed over twice is read once, and a failed read just leaves the click
 * to read it, and say so, as it always did.
 */
export function useMailLookAhead() {
  const house = useHouse();
  const client = useQueryClient();
  return {
    threads: (withKey: string) => {
      if (!house || !withKey) return;
      void client.prefetchInfiniteQuery<MailThreadsPage>({
        queryKey: mailKeys.threads(house, withKey),
        initialPageParam: null as string | null,
        queryFn: ({ pageParam }) => fetchThreadsPage(withKey, pageParam ? String(pageParam) : null),
        staleTime: 15_000,
      });
    },
    thread: (key: string, withKey: string | null = null) => {
      if (!house || !key) return;
      void client.prefetchInfiniteQuery<MailThreadPage>({
        queryKey: mailKeys.thread(house, key, withKey ?? ''),
        initialPageParam: null as string | null,
        queryFn: ({ pageParam }) => fetchThreadPage(key, withKey, pageParam ? String(pageParam) : null),
        staleTime: 15_000,
      });
    },
  };
}

/** GET /mail/threads?with=<kind>:<id>[&q=<words>], newest first. With `q`, rows say `hit` and the page names every hit thread. */
export function useMailThreads(withKey: string | null, q = '') {
  const house = useHouse();
  return useInfiniteQuery<MailThreadsPage>({
    queryKey: mailKeys.threads(house, withKey ?? '', q),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchThreadsPage(withKey ?? '', pageParam ? String(pageParam) : null, q),
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: Boolean(house && withKey),
    staleTime: 15_000,
    refetchInterval: MAIL_LIST_FALLBACK_MS,
  });
}

/** One address on the "Who they are" block (r113 mail-gap g1). */
export interface MailPersonAddress {
  address: string;
  letters: number;
  lastAt: string | null;
}

/** GET /mail/person: who one person is. `writesTo` is null for staff; `vendor` only for a vendor. */
export interface MailPersonCard {
  key: string;
  zone: string | null;
  writesFrom: MailPersonAddress[];
  lettersWithNoAddress: number;
  writesTo: MailPersonAddress[] | null;
  vendor: {
    providerId: string;
    contacts: Array<{ name: string; email: string | null; phone: string | null; role: string | null; primary: boolean }>;
    openOrders: number;
  } | null;
}

/** GET /mail/person?with=<key> (r113 mail-gap g1). Read once a person page is open; no poll. */
export function useMailPerson(withKey: string | null) {
  const house = useHouse();
  return useQuery<MailPersonCard>({
    queryKey: ['mail-person', house, withKey ?? ''] as const,
    queryFn: async () => (await apiClient.get<MailPersonCard>('/mail/person', { params: { with: withKey ?? '' } })).data,
    enabled: Boolean(house && withKey),
    staleTime: 60_000,
    retry: false,
  });
}

/** One file on a person's Files list (GET /mail/person/files, r113 mail-gap g2). */
export interface MailPersonFile extends MailAttachment {
  at: string | null;
  letter: { id: string; at: string | null; direction: 'inbound' | 'outbound'; threadKey: string | null };
}
export interface MailPersonFilesPage {
  key: string;
  zone: string | null;
  files: MailPersonFile[];
  next: string | null;
}

/**
 * GET /mail/person/files?with=<key>[&before=<next>] (r113 mail-gap g2): 50 files a page, newest
 * first. Read only once the Files view is open; no poll.
 */
export function useMailPersonFiles(withKey: string | null) {
  const house = useHouse();
  return useInfiniteQuery<MailPersonFilesPage>({
    queryKey: ['mail-person-files', house, withKey ?? ''] as const,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      (
        await apiClient.get<MailPersonFilesPage>('/mail/person/files', {
          params: pageParam ? { with: withKey ?? '', before: String(pageParam) } : { with: withKey ?? '' },
        })
      ).data,
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: Boolean(house && withKey),
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * GET /mail/thread?key=<thread_key>[&with=<person key>]. The first page is the newest 50 letters;
 * "Show earlier letters" asks for the page `before` the oldest one held.
 * Pages are stored newest-first, so a reader joins them oldest-first.
 */
export function useMailThread(key: string | null, withKey: string | null = null) {
  const house = useHouse();
  return useInfiniteQuery<MailThreadPage>({
    queryKey: mailKeys.thread(house, key ?? '', withKey ?? ''),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchThreadPage(key ?? '', withKey, pageParam ? String(pageParam) : null),
    getNextPageParam: (last) => last.before ?? undefined,
    enabled: Boolean(house && key),
    staleTime: 15_000,
    refetchInterval: MAIL_LIST_FALLBACK_MS,
  });
}

/**
 * The house's sender and mailbox reader, from GET /communications/letters/sender.
 * The SAME cache entry the composer and the requests panel read
 * (`house-letter-sender`), so the tab adds no request. The route also answers
 * `conversation` and `reader`, which the composer's type does not name.
 */
export interface SenderWithReader extends SenderIdentity {
  reader?: MailboxReader & { lastRun?: unknown };
}

/** `poll`: re-read every 30 s while the Mail tab is shown (QA round 16, finding 6). */
export function useMailSender(poll = false) {
  const house = useHouse();
  return useQuery<SenderWithReader>({
    queryKey: ['house-letter-sender', house],
    queryFn: async () => (await apiClient.get<SenderWithReader>('/communications/letters/sender')).data,
    enabled: Boolean(house),
    staleTime: 60_000,
    refetchInterval: poll ? MAIL_POLL_MS : false,
  });
}

/** What the house-grants read says about `gmail_read_all`, the grant that reads every conversation. */
interface HouseGrantRow {
  connectionId: string;
  integrationId: string;
  houseAccess?: { revoked?: boolean } | null;
}

const readAllKey = (house: string) => ['mail-read-all', house] as const;

/**
 * Whether this house reads every conversation, from GET
 * /integrations/oauth/house-grants (owner or manager only, so `enabled` is
 * false for staff). It does when some member holds a `gmail_read_all` grant
 * that the house has not stopped using. A failed read is `isError`, never "no".
 */
export function useReadAllGrants(enabled: boolean) {
  const house = useHouse();
  const q = useQuery<{ grants: HouseGrantRow[] }>({
    queryKey: readAllKey(house),
    queryFn: async () => {
      const { data } = await apiClient.get<{ grants?: HouseGrantRow[] }>('/integrations/oauth/house-grants');
      return { grants: data.grants ?? [] };
    },
    enabled: Boolean(house) && enabled,
    staleTime: 30_000,
  });
  const live = (q.data?.grants ?? []).filter((g) => g.integrationId === READ_ALL_ID && g.houseAccess?.revoked !== true);
  return { isPending: q.isPending && enabled, isError: q.isError, reads: live.length > 0, liveIds: live.map((g) => g.connectionId) };
}

/**
 * Whether this deployment offers the grant at all, from GET
 * /integrations/oauth/catalog (the same read, and cache entry, the setup page
 * uses). An unread or unknown catalogue offers nothing.
 */
export function useReadAllOffered(enabled: boolean): boolean {
  const q = useQuery({
    queryKey: ['integration-catalog'],
    queryFn: () => integrationsApi.getCatalog(),
    enabled,
    staleTime: 300_000,
  });
  const rows = Array.isArray(q.data) ? q.data : [];
  return enabled && rows.some((r) => r.id === READ_ALL_ID && r.available === true);
}

/**
 * The house stops using every live `gmail_read_all` grant: PUT
 * /integrations/oauth/house-grants/:connectionId/access `{ houseUses: false }`.
 * The member keeps the grant; the reader stops on its next run. Done when the
 * grants have been read again, so the tab never shows the old answer.
 */
export function useStopReadingAll() {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<void, unknown, { connectionIds: string[] }>({
    mutationFn: async ({ connectionIds }) => {
      for (const id of connectionIds) {
        await apiClient.put(`/integrations/oauth/house-grants/${id}/access`, { houseUses: false });
      }
    },
    onSettled: () => {
      for (const root of ['mail-people', 'mail-summary']) void qc.invalidateQueries({ queryKey: [root, house] });
      return qc.invalidateQueries({ queryKey: readAllKey(house) });
    },
  });
}

const intakeKey = (house: string) => ['mail-intake', house] as const;

/**
 * GET /communications/letters/intake, read only while the intake sheet is open
 * and only once the gateway serves it (`MAIL_INTAKE_ROUTE_LIVE`; until then
 * nothing is asked and the record is `absent`).
 * A 404 or 403 (route not deployed, or staff) is `absent`, which the sheet
 * words as it always did; any other error is `failed`, which it never words as
 * "none". While the read is pending the sheet shows `absent`'s words.
 */
export function useMailIntake(enabled: boolean): IntakeRead {
  const house = useHouse();
  const q = useQuery<MailIntakeResponse>({
    queryKey: intakeKey(house),
    queryFn: async () => (await apiClient.get<MailIntakeResponse>('/communications/letters/intake')).data,
    enabled: Boolean(house) && enabled && MAIL_INTAKE_ROUTE_LIVE,
    retry: false,
    staleTime: 15_000,
  });
  if (q.isError) {
    const status = (q.error as { response?: { status?: unknown } } | null)?.response?.status;
    return status === 404 || status === 403 ? { kind: 'absent' } : { kind: 'failed' };
  }
  return q.data ? { kind: 'known', data: q.data } : { kind: 'absent' };
}

/** POST /communications/letters/intake/read-again: offers kept letters to their homes once more. */
export function useIntakeReadAgain() {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<{ queued: number }>({
    mutationFn: async () => (await apiClient.post<{ queued: number }>('/communications/letters/intake/read-again')).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: intakeKey(house) });
    },
  });
}

/** What a 'Check now' answered (POST communications/letters/reader/check). */
export interface CheckNowResult {
  outcome: 'read' | 'busy' | 'no_grant' | 'error';
  mirrored: number;
  says: string;
}

/**
 * 'Check now' (DD-r106-9 / DD-r108-47): one read of the house's mailbox,
 * sooner than the 5-minute run. The server holds the once-a-minute floor and
 * refuses staff. A read can file letters, so the reader's line, the summary
 * and the people list are read again.
 */
export function useCheckNow() {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<CheckNowResult>({
    mutationFn: async () => (await apiClient.post<CheckNowResult>('/communications/letters/reader/check')).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['house-letter-sender', house] });
      void qc.invalidateQueries({ queryKey: mailKeys.summary(house) });
      void qc.invalidateQueries({ queryKey: ['mail-people', house] });
    },
  });
}

/**
 * POST / DELETE /mail/letters/:id/no-reply-needed (r28 mail gap 4). On
 * success every read that says who is waiting is read again: the thread, the
 * person's threads, the people list and the header with its tab badge.
 */
export function useNoReplyMark() {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<{ id: string; marked: boolean }, unknown, { id: string; marked: boolean }>({
    mutationFn: async ({ id, marked }) => {
      const url = `/mail/letters/${encodeURIComponent(id)}/no-reply-needed`;
      return (marked ? await apiClient.post<{ id: string; marked: boolean }>(url) : await apiClient.delete<{ id: string; marked: boolean }>(url)).data;
    },
    // The act is not done until the thread on screen shows it (r35 mail,
    // M-F1): the mark answered at once, but the page read again 1-2 s later,
    // and in between the button read "No reply needed" again over a letter
    // still drawn as waiting. Returning the thread's refetch keeps the
    // mutation pending, so "Saving…" or "Taking it back…" holds until the
    // line appears. A failed refetch still settles (TanStack does not throw
    // from an invalidation), and the API client's 30 s timeout bounds a slow
    // one. The lists behind the thread are read again without waiting.
    onSuccess: () => {
      for (const root of ['mail-threads', 'mail-people', 'mail-summary']) {
        void qc.invalidateQueries({ queryKey: [root, house] });
      }
      return qc.invalidateQueries({ queryKey: ['mail-thread', house] });
    },
  });
}

/**
 * POST /mail/thread/draft (r113 mail, DD-r112-19): a reply written for the
 * composer to show. Nothing is queued, sent or stored, so nothing is read again.
 */
export function useThreadDraft() {
  return useMutation<MailThreadDraft, unknown, { key: string; with: string | null }>({
    mutationFn: async ({ key, with: withKey }) => {
      const params = withKey ? { key, with: withKey } : { key };
      return (await apiClient.post<MailThreadDraft>('/mail/thread/draft', undefined, { params })).data;
    },
  });
}

/**
 * POST / DELETE /mail/thread/not-now (r110 mail): put a vendor thread off
 * until a time on the house's clock (`choice`), or take that back (`choice`
 * null). Every read that says who is waiting is read again, as for "No reply
 * needed"; the thread's own read is awaited so the line holds until drawn.
 */
export function useNotNow() {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<unknown, unknown, { key: string; with: string; choice: NotNowChoice | null }>({
    mutationFn: async ({ key, with: withKey, choice }) => {
      const params = { key, with: withKey };
      return (
        choice
          ? await apiClient.post('/mail/thread/not-now', { choice }, { params })
          : await apiClient.delete('/mail/thread/not-now', { params })
      ).data;
    },
    onSuccess: () => {
      for (const root of ['mail-threads', 'mail-people', 'mail-summary']) {
        void qc.invalidateQueries({ queryKey: [root, house] });
      }
      return qc.invalidateQueries({ queryKey: ['mail-thread', house] });
    },
  });
}

/**
 * POST /mail/thread/seen (r36 mail gap 6): this person was shown this thread
 * through its newest vendor letter. On success the people list and the
 * person's threads are read again, so "New" leaves the rows behind it. A
 * failed mark changes nothing on screen: the row stays "New", which is the
 * side to err on.
 */
/**
 * "Mark as new" (r111 mail-gap g5): this reader keeps the thread as new again.
 * The lists behind are read again so the row's New chip is there on return.
 */
export function useMarkThreadUnseen() {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<unknown, unknown, { key: string; with: string }>({
    mutationFn: async (mark) => (await apiClient.post('/mail/thread/unseen', undefined, { params: { key: mark.key, with: mark.with } })).data,
    onSuccess: () => {
      for (const root of ['mail-people', 'mail-threads']) {
        void qc.invalidateQueries({ queryKey: [root, house] });
      }
    },
  });
}

export function useMarkThreadSeen() {
  const house = useHouse();
  const qc = useQueryClient();
  return useMutation<unknown, unknown, SeenMark>({
    mutationFn: async (mark) => {
      // Opening a thread again in the same session sends nothing when the
      // gateway already kept this very mark; the mark is idempotent, so this
      // only saves the round trip and the two list reads that follow it.
      const id = seenId(house, mark);
      const kept = keptMarks(qc);
      if (kept.has(id)) return NOT_SENT;
      const res = await apiClient.post('/mail/thread/seen', undefined, {
        params: { key: mark.key, with: mark.with, through: mark.through },
      });
      kept.add(id);
      return res.data;
    },
    onSuccess: (sent) => {
      // Nothing was sent, so nothing on screen can have changed.
      if (sent === NOT_SENT) return;
      for (const root of ['mail-people', 'mail-threads']) {
        void qc.invalidateQueries({ queryKey: [root, house] });
      }
    },
  });
}

const NOT_SENT = Symbol('mark already kept');

/** Marks the gateway kept, per query client (so per session, never shared across tests or users). */
const KEPT_MARKS = new WeakMap<object, Set<string>>();
function keptMarks(qc: object): Set<string> {
  let set = KEPT_MARKS.get(qc);
  if (!set) KEPT_MARKS.set(qc, (set = new Set()));
  return set;
}
const seenId = (house: string, m: SeenMark) => `${house}|${m.with}|${m.key}|${m.through}`;
