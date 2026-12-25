/**
 * Everything the house composer needs to write one letter, and nothing it can
 * make up.
 *
 * FOUR READS, EACH WITH ITS OWN THREE STATES (ADR 0051 clause 3)
 *   sender    — which mailbox this house sends from, or why none does
 *   book      — every address the house may write to
 *   templates — the house's own letter templates
 *   insights  — the engine's sentences, WHOLE, with their provenance
 *
 * Every one of them is tenant-keyed by `activeRestaurantId`: a restaurant
 * switch must never leave the previous tenant's vendor addresses in a composer.
 *
 * THE MERGE UNIT IS THE SENTENCE, NOT THE FIGURE
 * ----------------------------------------------
 * `insights` returns rows the engine already computed, each with its
 * `candidate_key`, its window and its `computed_at`. The picker inserts the
 * whole `sentence`; nothing here parses a number back out of one. The reason is
 * the one `pages/recommendations/next/rec-forward.ts` gives for the same rule on
 * the recommendation side — a figure re-derived on the client is a second
 * arithmetic, and a letter a vendor keeps is the worst place for the two to
 * disagree. A sentence the engine withheld is simply not in this list, so there
 * is nothing to insert and nothing to invent.
 */

import type { SendAtChosen } from './SendAtMenu';
import { useCallback, useMemo } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { apiClient } from '../../../../services/api/client';
import { readSignature, signatureKey, type SignatureRead } from '../MailSignature';
import { isUnreachable, UNREACHABLE_WORDS } from '../../../../lib/unreachable';

export interface SenderIdentity {
  kind: 'house_mailbox' | 'mudavym_subdomain' | 'none' | 'unknown';
  address: string | null;
  sendable: boolean;
  ceremony: 'seal' | 'undo' | 'none';
  undoMs: number | null;
  words: string;
  missing: string[];
  deployment: { address: string; refusedBecause: string };
  subdomain: { provisioned: boolean; tier: 'paid'; words: string };
  categories: string[];
  /**
   * Where the house's conversation lives (HouseSenderService.conversation).
   * `answerReachesMail` (r36 mail audit, gap 1) is false when a vendor's
   * answer to a letter written here goes to a mailbox nothing reads; absent
   * on a gateway that predates it, and null when not known.
   */
  conversation?: { where: string; words: string; answerReachesMail?: boolean | null };
  /**
   * Whether THIS person's hold sends (ADR 0175 D10; 2026-09-21): an owner, a
   * manager or a grantee. Absent on a gateway that predates it — the sheet
   * then treats the standing as unknown and does not offer the send.
   */
  sendOrAsk?: {
    readable: boolean;
    maySend: boolean;
    mode: 'send' | 'ask' | null;
    basis: 'owner' | 'manager' | 'grant' | null;
    grant: {
      id: string;
      grantedBy: { userId: string; name: string | null };
      expiresAt: string | null;
      limitAmount: number | null;
      limitCurrency: string | null;
    } | null;
    sentence: string | null;
  };
  dispatcher: {
    at: string;
    considered: number;
    sent: number;
    failed: number;
    skipped: number;
    error: string | null;
  } | null;
}

export interface BookEntry {
  providerId: string;
  providerName: string;
  contactName: string | null;
  email: string;
  source: 'provider' | 'contact';
}

export interface LetterTemplate {
  id: string;
  name: string;
  subject: string | null;
  body: string;
  category: string | null;
  mergeFields: { key: string }[] | null;
  lastEditedBy: string | null;
  lastEditedAt: string | null;
  lastUsedAt: string | null;
}

export interface InsightSentence {
  candidateKey: string;
  category: string | null;
  sentence: string;
  periodStart: string | null;
  periodEnd: string | null;
  computedAt: string | null;
}

export interface QueuedLetter {
  id: string;
  providerId: string;
  subject: string | null;
  to: string | null;
  dispatchAt: string | null;
  /** A time on the house's clock (r110 g1); absent on an older gateway. */
  sendAtChosen?: SendAtChosen | null;
}

export interface GuardrailHit {
  rule: string;
  says: string;
  blocking: boolean;
}

/**
 * The server's own sentence, terminated.
 *
 * Every surface here RELAYS this and then adds its own consequence clause, so
 * the two must not run together. A gateway message is already a sentence; an
 * axios fallback ("Unauthorized", "Network Error") is a bare word, and
 * "Unauthorized This is a failed read" is what that reads like on screen —
 * measured in the first browser capture of the letter library. The full stop is
 * added here, once, rather than in four pieces of copy.
 */
function errText(e: unknown): string {
  const raw = pickMessage(e);
  return /[.!?]$/.test(raw) ? raw : `${raw}.`;
}

function pickMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'response' in e) {
    const body = (e as { response?: { data?: { message?: unknown } } }).response?.data;
    const message = body?.message;
    if (typeof message === 'string' && message.trim()) return message.trim();
    if (Array.isArray(message) && message.length > 0) return message.join(' ');
  }
  if (isUnreachable(e)) return UNREACHABLE_WORDS;
  if (e instanceof Error && e.message.trim()) return e.message.trim();
  return 'unknown error';
}

/** The guardrail sentences a 422 carried, when it carried any. */
export function guardrailsFrom(e: unknown): GuardrailHit[] {
  if (!e || typeof e !== 'object' || !('response' in e)) return [];
  const body = (e as { response?: { data?: { guardrails?: unknown } } }).response?.data;
  const hits = body?.guardrails;
  return Array.isArray(hits) ? (hits as GuardrailHit[]) : [];
}

/**
 * Why a reply leaves from the address it does (r111 mail-gap g1), as
 * `GET /communications/letters/sender?answers=` reports it. Null on a fresh
 * letter or a reply to the house's own letter.
 */
export interface ReplyFrom {
  reason: 'their_letter' | 'same_person' | 'unproven' | 'asked' | 'shared_mailbox' | 'mailbox_gone' | 'ambiguous' | 'unreadable';
  /** The address the reply leaves from, when one is recorded. */
  address: string | null;
  /** The address their letter came to, when the reading mailbox recorded it. */
  cameTo: string | null;
}

export type ReplySenderIdentity = SenderIdentity & { replyFrom?: ReplyFrom | null };

/**
 * The sender a reply leaves from (r111 mail-gap g1): the mailbox their letter
 * came to, or the house's own address when the writer asks for it. Its own
 * cache entry, so the house's sender readout other panels share is untouched.
 */
function useReplySenderQuery(restaurantId: string, answers: string | undefined, fromHouseChoice: boolean) {
  return useQuery<ReplySenderIdentity>({
    queryKey: ['house-letter-sender', restaurantId, 'reply', answers ?? null, fromHouseChoice],
    queryFn: async () => {
      const { data } = await apiClient.get<ReplySenderIdentity>('/communications/letters/sender', {
        params: { answers, ...(fromHouseChoice ? { fromHouseChoice: 'true' } : {}) },
      });
      return data;
    },
    staleTime: 60_000,
    // The line keeps what it said while the switch is read again, so it never blanks.
    placeholderData: keepPreviousData,
    enabled: Boolean(restaurantId && answers),
  });
}

/**
 * `enabled` is false while the composer is shut: a page that mounts the sheet
 * closed (Mail does) asks for the sender, the book, the templates and the queue
 * only when someone opens it (r108 mail-r108-2).
 */
export function useComposeData(
  enabled = true,
  /** A reply to their letter: which letter, and whether the writer asked for the house's address (g1). */
  reply?: { answers?: string; fromHouseChoice: boolean },
) {
  const { user, activeRestaurantId } = useAuth();
  const restaurantId = activeRestaurantId ?? user?.restaurantId ?? '';
  const queryClient = useQueryClient();
  const replyQ = useReplySenderQuery(restaurantId, enabled ? reply?.answers : undefined, reply?.fromHouseChoice === true);

  const senderQ = useQuery<SenderIdentity>({
    queryKey: ['house-letter-sender', restaurantId],
    queryFn: async () => {
      const { data } = await apiClient.get<SenderIdentity>('/communications/letters/sender');
      return data;
    },
    staleTime: 60_000,
    // Ask once the house is known: the key carries it, so a read made before
    // the session answered was a second request under a new key (perf-p1-5).
    enabled: enabled && Boolean(restaurantId),
    // App.tsx's global 'always' would override the staleTime above.
    refetchOnMount: true,
  });

  // r110 g3: the signature of the address letters leave from; the server answers owners and managers only.
  const sigAddress = senderQ.data?.sendable ? (senderQ.data.address ?? '').toLowerCase() : '';
  const standingBasis = senderQ.data?.sendOrAsk?.readable ? senderQ.data.sendOrAsk.basis : null;
  const signatureQ = useQuery<SignatureRead>({
    queryKey: signatureKey(restaurantId, sigAddress),
    queryFn: () => readSignature(sigAddress),
    enabled: enabled && Boolean(restaurantId && sigAddress) && (standingBasis === 'owner' || standingBasis === 'manager'),
    staleTime: 60_000,
    retry: false,
  });
  // A reply to their letter signs as the mailbox it leaves from (r112 mail-fix):
  // that address's signature, read under the same key, so the house's own
  // address shares one read. A pinned mailbox with no recorded address
  // (same_person) has no signature to read, so the reply carries none.
  const replySender = replyQ.data?.sendable ? replyQ.data : null;
  const replySigAddress = replySender ? (replySender.address ?? '').toLowerCase() : '';
  const replySignatureQ = useQuery<SignatureRead>({
    queryKey: signatureKey(restaurantId, replySigAddress),
    queryFn: () => readSignature(replySigAddress),
    enabled:
      enabled && Boolean(restaurantId && reply?.answers && replySigAddress) && (standingBasis === 'owner' || standingBasis === 'manager'),
    staleTime: 60_000,
    retry: false,
  });
  const replySignature: SignatureRead | null = !replySender
    ? null
    : !replySigAddress
      ? { address: '', body: null, updatedAt: null }
      : replySignatureQ.data && replySignatureQ.data.address.toLowerCase() === replySigAddress
        ? replySignatureQ.data
        : null;

  const bookQ = useQuery<BookEntry[]>({
    queryKey: ['house-letter-book', restaurantId],
    queryFn: async () => {
      const { data } = await apiClient.get<{ entries: BookEntry[] }>(
        '/communications/letters/book',
      );
      return data.entries;
    },
    staleTime: 60_000,
    enabled: enabled && Boolean(restaurantId),
    // App.tsx's global 'always' would override the staleTime above.
    refetchOnMount: true,
  });

  const templatesQ = useQuery<LetterTemplate[]>({
    queryKey: ['house-letter-templates', restaurantId],
    queryFn: async () => {
      const { data } = await apiClient.get<{ templates: LetterTemplate[] }>(
        '/communications/letters/templates',
      );
      return data.templates;
    },
    staleTime: 60_000,
    enabled: enabled && Boolean(restaurantId),
    // App.tsx's global 'always' would override the staleTime above.
    refetchOnMount: true,
  });

  const queuedQ = useQuery<QueuedLetter[]>({
    queryKey: ['house-letter-queued', restaurantId],
    queryFn: readQueued,
    staleTime: 15_000,
    enabled: enabled && Boolean(restaurantId),
  });

  const insightsQ = useQuery<InsightSentence[]>({
    queryKey: ['house-letter-insights', restaurantId],
    enabled: enabled && Boolean(restaurantId),
    queryFn: async () => {
      const { data } = await apiClient.get<
        | { insights?: Record<string, unknown>[] }
        | Record<string, unknown>[]
      >(`/analytics/insights/${restaurantId}?limit=30`);
      const rows = Array.isArray(data)
        ? data
        : ((data.insights ?? []) as Record<string, unknown>[]);
      // The endpoint answers in two shapes — stored rows (snake_case columns)
      // and a fresh compute (the generator's camelCase records) — because it
      // falls through to `generate()` on a cold cache
      // (analytics.controller.ts:318-326). Both are read, and a row missing a
      // candidate key is DROPPED rather than inserted without provenance.
      return rows
        .map((r) => ({
          candidateKey: String(r.candidate_key ?? r.candidateKey ?? ''),
          category: (r.category as string | null) ?? null,
          sentence: String(r.sentence ?? ''),
          periodStart: (r.period_start ?? r.periodStart ?? null) as string | null,
          periodEnd: (r.period_end ?? r.periodEnd ?? null) as string | null,
          computedAt: (r.computed_at ?? r.computedAt ?? null) as string | null,
        }))
        .filter((r) => r.candidateKey !== '' && r.sentence !== '');
    },
    staleTime: 5 * 60_000,
  });

  const refetchQueued = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['house-letter-queued', restaurantId] });
    void queryClient.invalidateQueries({ queryKey: ['house-letter-templates', restaurantId] });
  }, [queryClient, restaurantId]);

  // A staff member's ask lands in the waiting letters a manager releases
  // (founder answer 3, 2026-09-21; `LetterRequestsPanel`).
  const refetchRequests = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: letterRequestKeys.forHouse(restaurantId) });
  }, [queryClient, restaurantId]);

  const byProvider = useMemo(() => {
    const map = new Map<string, BookEntry[]>();
    for (const entry of bookQ.data ?? []) {
      const list = map.get(entry.providerId);
      if (list) list.push(entry);
      else map.set(entry.providerId, [entry]);
    }
    return map;
  }, [bookQ.data]);

  return {
    restaurantId,
    sender: senderQ.data ?? null,
    senderFailed: senderQ.isError,
    senderError: senderQ.isError ? errText(senderQ.error) : null,
    /** The signature of the address letters leave from, once read; never another address's. */
    signature: signatureQ.data && signatureQ.data.address.toLowerCase() === sigAddress ? signatureQ.data : null,
    book: bookQ.data ?? null,
    bookFailed: bookQ.isError,
    bookError: bookQ.isError ? errText(bookQ.error) : null,
    byProvider,
    templates: templatesQ.data ?? null,
    templatesFailed: templatesQ.isError,
    templatesError: templatesQ.isError ? errText(templatesQ.error) : null,
    insights: insightsQ.data ?? null,
    insightsFailed: insightsQ.isError,
    insightsError: insightsQ.isError ? errText(insightsQ.error) : null,
    queued: queuedQ.data ?? null,
    queuedFailed: queuedQ.isError,
    refetchQueued,
    refetchRequests,
    // The sender a reply to their letter leaves from (g1); null on any other letter.
    reply: reply?.answers
      ? {
          sender: replyQ.data ?? null,
          failed: replyQ.isError && !replyQ.data,
          error: replyQ.isError ? errText(replyQ.error) : null,
          fetching: replyQ.isFetching,
          /** The signature of the address the reply leaves from; never another address's. */
          signature: replySignature,
        }
      : null,
  };
}

/**
 * Whether this person's hold sends composer letters — read from the same
 * sender readout (and the same cache entry) the composer reads, so the
 * requests panel offers a release exactly when the composer would offer a
 * send. `restaurantId` is the key both share.
 */
export function useLetterSenderStanding(): {
  restaurantId: string;
  canRelease: boolean;
  /** This person may send, but the house has no mailbox to send from (COMMS-W11). */
  noMailbox: boolean;
  /** Why this person may send: owner, manager or a grant (COMMS-W11b). */
  basis: 'owner' | 'manager' | 'grant' | null;
  /** The mailbox is being read again right now. */
  checking: boolean;
  /** When the mailbox was last read (ms), 0 when it never was. */
  checkedAt: number;
  /** Read the mailbox again, so a mailbox connected elsewhere unlocks the send here. */
  recheck: () => void;
} {
  const { user, activeRestaurantId } = useAuth();
  const restaurantId = activeRestaurantId ?? user?.restaurantId ?? '';
  const senderQ = useQuery<SenderIdentity>({
    queryKey: ['house-letter-sender', restaurantId],
    queryFn: async () => {
      const { data } = await apiClient.get<SenderIdentity>('/communications/letters/sender');
      return data;
    },
    staleTime: 60_000,
    // App.tsx's global 'always' would override the staleTime above.
    refetchOnMount: true,
    enabled: Boolean(restaurantId),
  });
  const standing = senderQ.data?.sendOrAsk;
  return {
    restaurantId,
    canRelease: Boolean(senderQ.data?.sendable && standing?.readable && standing.maySend),
    noMailbox: Boolean(senderQ.data && !senderQ.data.sendable && standing?.readable && standing.maySend),
    basis: standing?.readable ? standing.basis : null,
    checking: senderQ.isFetching,
    checkedAt: senderQ.dataUpdatedAt,
    recheck: () => void senderQ.refetch(),
  };
}

async function readQueued(): Promise<QueuedLetter[]> {
  const { data } = await apiClient.get<{ queued: QueuedLetter[] }>('/communications/letters/queued');
  return data.queued;
}

/**
 * The letters still inside their undo window, read by the conversation book
 * so a queued row can be pulled back after the sheet is closed (COMMS-W23).
 * Same cache entry as the composer's read: one request serves both.
 */
export function useQueuedLetters(): {
  restaurantId: string;
  queued: QueuedLetter[] | null;
  failed: boolean;
} {
  const { user, activeRestaurantId } = useAuth();
  const restaurantId = activeRestaurantId ?? user?.restaurantId ?? '';
  const queuedQ = useQuery<QueuedLetter[]>({
    queryKey: ['house-letter-queued', restaurantId],
    queryFn: readQueued,
    staleTime: 15_000,
    enabled: Boolean(restaurantId),
  });
  return { restaurantId, queued: queuedQ.data ?? null, failed: queuedQ.isError };
}

/** The waiting letters' query key, shared by the composer and the requests panel. */
export const letterRequestKeys = {
  forHouse: (restaurantId: string) => ['house-letter-requests', restaurantId] as const,
};

export { errText };
