import { useMemo } from "react";
import { create } from "zustand";
import { useSession, type SessionUser } from "./session";
import { api, ApiError } from "@/api/client";
import {
  alreadyDeliveredRefusal,
  alreadyDeliveredWords,
} from "@/api/delivered-once";
import { GRACE_MS } from "@/design/motion";
import { outboxStorage } from "@/lib/mmkv";
import { queryClient } from "@/lib/queryClient";

/**
 * Durable outbox — the engine under every mutation in the app.
 *
 * Actions hit disk before the network, so a killed app or dead wifi never
 * loses work. Vendor-visible actions hold for a grace window (Ledger Fold's
 * countdown) during which Undo simply deletes the entry — the network call
 * has not happened yet, making undo perfectly safe. Each entry's id doubles
 * as its Idempotency-Key so replays after flaky sends cannot double-fire.
 */

export type OutboxStatus = "holding" | "pending" | "inflight" | "failed";

export interface OutboxEntry {
  id: string;
  actorUserId?: string;
  restaurantId?: string;
  path: string;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  label: string;
  createdAt: number;
  /** Epoch ms before which this entry must not dispatch. 0 = immediate. */
  holdUntil: number;
  attempts: number;
  status: OutboxStatus;
  lastError?: string;
  /**
   * True when the entry failed because the house had ALREADY done it — a 409
   * carrying the earlier delivery, not a rejection. `lastError` then holds what
   * already happened, so a screen must not head it "didn't go through".
   */
  alreadyDone?: boolean;
  /** Query keys to invalidate after success. */
  invalidate?: unknown[][];
  /** Feed item to restore if the entry is undone or permanently fails. */
  feedItemId?: string;
  /** Epoch ms before which a retry must not dispatch. */
  nextAttemptAt?: number;
  /** Uploads need longer than the client's 15s. */
  timeoutMs?: number;
  /**
   * Storage keys holding base64 JPEG pages, joined to the body at dispatch.
   * Kept outside the entry because the whole queue is rewritten on each change.
   */
  pageKeys?: string[];
  /** Storage keys to delete once the server has accepted this entry. */
  clearOnSuccess?: string[];
}

interface OutboxState {
  entries: OutboxEntry[];
  enqueue: (input: {
    path: string;
    method?: OutboxEntry["method"];
    body?: unknown;
    label: string;
    /** Vendor-visible actions pass GRACE_MS; instant ones pass 0. */
    graceMs?: number;
    invalidate?: unknown[][];
    feedItemId?: string;
    timeoutMs?: number;
    pageKeys?: string[];
    clearOnSuccess?: string[];
  }) => string;
  undo: (id: string) => boolean;
  dismissFailed: (id: string) => void;
  retryFailed: (id: string) => void;
  flush: () => void;
  hydrate: () => void;
}

const STORE_KEY = "outbox:v1";

function persist(entries: OutboxEntry[]) {
  outboxStorage.set(STORE_KEY, JSON.stringify(entries));
}

/**
 * For a change to what is already queued. A full phone keeps the older copy,
 * which at worst sends again under the same key; it must not stop the queue.
 */
function tryPersist(entries: OutboxEntry[]) {
  try {
    persist(entries);
  } catch {
    // The next change writes the whole queue again.
  }
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

let dispatchTimer: ReturnType<typeof setTimeout> | null = null;

export const useOutbox = create<OutboxState>((set, get) => ({
  entries: [],

  hydrate: () => {
    try {
      const raw = outboxStorage.getString(STORE_KEY);
      if (!raw) return;
      const entries = (JSON.parse(raw) as OutboxEntry[]).map((e) => ({
        ...e,
        // Anything mid-flight when the app died goes back to pending;
        // idempotency keys make the re-send safe.
        status:
          !e.actorUserId || !e.restaurantId
            ? ("failed" as const)
            : e.status === "inflight"
              ? ("pending" as const)
              : e.status,
        nextAttemptAt: undefined,
        ...(!e.actorUserId || !e.restaurantId
          ? {
              lastError:
                "Saved by an older app without an account and branch. Review the original action before submitting it again.",
            }
          : {}),
      }));
      set({ entries });
      scheduleDispatch();
    } catch {
      outboxStorage.delete(STORE_KEY);
    }
  },

  enqueue: (input) => {
    const session = useSession.getState();
    if (
      session.status !== "signedIn" ||
      !session.user?.id ||
      !session.user.restaurantId
    ) {
      throw new Error(
        "Unlock your account and select a branch before saving an action.",
      );
    }
    const method = input.method ?? "POST";
    // A second tap on the same action is the same action.
    const twin = get().entries.find(
      (e) =>
        e.status !== "failed" &&
        e.actorUserId === session.user!.id &&
        e.restaurantId === session.user!.restaurantId &&
        e.method === method &&
        e.path === input.path &&
        JSON.stringify([e.body, e.pageKeys]) ===
          JSON.stringify([input.body, input.pageKeys]),
    );
    if (twin) return twin.id;
    const graceMs = input.graceMs ?? 0;
    const entry: OutboxEntry = {
      id: makeId(),
      actorUserId: session.user.id,
      restaurantId: session.user.restaurantId,
      path: input.path,
      method,
      body: input.body,
      label: input.label,
      createdAt: Date.now(),
      holdUntil: graceMs > 0 ? Date.now() + graceMs : 0,
      attempts: 0,
      status: graceMs > 0 ? "holding" : "pending",
      invalidate: input.invalidate,
      feedItemId: input.feedItemId,
      timeoutMs: input.timeoutMs,
      pageKeys: input.pageKeys,
      clearOnSuccess: input.clearOnSuccess,
    };
    const entries = [...get().entries, entry];
    // Disk first: a full phone must refuse the action, not appear to save it.
    persist(entries);
    set({ entries });
    scheduleDispatch();
    return entry.id;
  },

  undo: (id) => {
    const entry = get().entries.find((e) => e.id === id);
    if (!entry || entry.status !== "holding") return false;
    try {
      // Disk first: an undone letter must not come back after a restart.
      persist(get().entries.filter((e) => e.id !== id));
    } catch {
      return false;
    }
    remove(id);
    return true;
  },

  dismissFailed: (id) => remove(id),

  retryFailed: (id) => {
    const entries = get().entries.map((e) =>
      e.id === id && e.actorUserId && e.restaurantId
        ? {
            ...e,
            status: "pending" as const,
            attempts: 0,
            nextAttemptAt: undefined,
          }
        : e,
    );
    set({ entries });
    tryPersist(entries);
    scheduleDispatch();
  },

  // Called when the phone is back online or in the foreground: waiting out an
  // old back-off would make a restored connection look broken.
  flush: () => {
    if (get().entries.some((e) => e.nextAttemptAt)) {
      const entries = get().entries.map((e) =>
        e.nextAttemptAt ? { ...e, nextAttemptAt: undefined } : e,
      );
      set({ entries });
      tryPersist(entries);
    }
    scheduleDispatch();
  },
}));

type Principal = { id: string; restaurantId: string };

function principal(): Principal | null {
  const { status, user } = useSession.getState();
  return status === "signedIn" && user?.id && user.restaurantId
    ? { id: user.id, restaurantId: user.restaurantId }
    : null;
}

const ownedBy = (e: OutboxEntry, who: Principal) =>
  e.actorUserId === who.id && e.restaurantId === who.restaurantId;

const orderIdOf = (e: OutboxEntry) =>
  (e.body as { orderId?: string } | undefined)?.orderId;

/** "/procurement/orders/42/deliver" and ".../42/verify-receipt" share "…/42". */
const subject = (e: OutboxEntry) =>
  e.path.match(/^\/[^/?]+\/[^/?]+\/[^/?]+/)?.[0] ??
  `${e.path}#${orderIdOf(e) ?? ""}`;

/** Photos can take a minute; a count or an approval must not wait for them. */
type Lane = "action" | "upload";
const laneOf = (e: OutboxEntry): Lane =>
  e.pageKeys?.length ? "upload" : "action";
const busy = new Set<Lane>();

const dueAt = (e: OutboxEntry) =>
  e.status === "holding" ? e.holdUntil : (e.nextAttemptAt ?? 0);

/**
 * What may go out next, earliest due first. Actions on one order keep their
 * order ("delivered" before "counted"); an entry the server keeps failing on
 * holds back only its own order, not the whole queue.
 */
function sendable(entries: OutboxEntry[], who: Principal): OutboxEntry[] {
  const seen = new Set<string>();
  const first: OutboxEntry[] = [];
  for (const e of entries) {
    if (e.status === "failed" || !ownedBy(e, who)) continue;
    const key = subject(e);
    if (seen.has(key)) continue;
    seen.add(key);
    if (e.status !== "inflight" && !busy.has(laneOf(e))) first.push(e);
  }
  return first;
}

function scheduleDispatch() {
  if (dispatchTimer) clearTimeout(dispatchTimer);
  dispatchTimer = null;
  const who = principal();
  if (!who) return;
  const due = sendable(useOutbox.getState().entries, who).map(dueAt);
  if (!due.length) return;
  const wait = Math.max(0, Math.min(...due) - Date.now());
  dispatchTimer = setTimeout(runDispatch, wait);
}

/**
 * The client raises these before or after the request without a server body:
 * the session lapsed, locked, or moved house. The server refused nothing.
 */
const sessionMoved = (err: ApiError) =>
  err.body === undefined && (err.status === 401 || err.status === 409);

const isPermanent = (err: unknown) =>
  err instanceof ApiError &&
  err.status >= 400 &&
  err.status < 500 &&
  ![408, 425, 429].includes(err.status) &&
  !sessionMoved(err);

const PAGES_GONE =
  "The photos are no longer on this phone. Take them again and resend.";

/** The request body, or null when its photo pages are gone from this phone. */
function bodyOf(e: OutboxEntry): unknown | null {
  if (!e.pageKeys?.length) return e.body;
  const pages = e.pageKeys.map((k) => outboxStorage.getString(k));
  if (pages.some((p) => !p)) return null;
  // The gateway takes one photo as `contentBase64` and 2 to 10 as `pages`.
  return pages.length === 1
    ? { ...(e.body as object), contentBase64: pages[0] }
    : { ...(e.body as object), pages };
}

async function runDispatch() {
  const who = principal();
  if (!who) return;
  const now = Date.now();
  const next = sendable(useOutbox.getState().entries, who)
    .filter((e) => dueAt(e) <= now)
    .sort(
      (a, b) =>
        Number(laneOf(a) === "upload") - Number(laneOf(b) === "upload") ||
        a.createdAt - b.createdAt,
    )[0];
  if (!next) return scheduleDispatch();

  const lane = laneOf(next);
  busy.add(lane);
  try {
    const body = bodyOf(next);
    if (body === null) {
      mark(next.id, { status: "failed", lastError: PAGES_GONE });
      return;
    }
    mark(next.id, { status: "inflight" });
    scheduleDispatch();
    await api(next.path, {
      method: next.method,
      body,
      idempotencyKey: next.id,
      scope: { userId: who.id, restaurantId: who.restaurantId },
      ...(next.timeoutMs ? { timeoutMs: next.timeoutMs } : {}),
    });
    remove(next.id);
    for (const key of next.clearOnSuccess ?? []) outboxStorage.delete(key);
    for (const key of next.invalidate ?? []) {
      queryClient.invalidateQueries({ queryKey: key });
    }
  } catch (err) {
    if (isPermanent(err)) {
      // A 409 naming the earlier delivery is "already done", not a failure:
      // a colleague booked the truck in while this entry waited (founder,
      // 2026-09-05). The line then says who took it in and when.
      const refused = alreadyDeliveredRefusal(err);
      mark(next.id, {
        status: "failed",
        lastError: refused
          ? alreadyDeliveredWords(refused)
          : err instanceof Error
            ? err.message
            : "Rejected",
        alreadyDone: refused != null,
      });
    } else {
      const attempts = next.attempts + 1;
      mark(next.id, {
        status: "pending",
        attempts,
        nextAttemptAt: Date.now() + Math.min(30_000, 2 ** attempts * 1000),
        // A server answer is worth showing; no signal is said by the screen.
        lastError:
          err instanceof ApiError && !sessionMoved(err)
            ? err.message
            : undefined,
      });
    }
  } finally {
    busy.delete(lane);
    scheduleDispatch();
  }
}

// Unlock/sign-in resumes only the queue belonging to the now-active principal.
useSession.subscribe(() => scheduleDispatch());

function mark(id: string, patch: Partial<OutboxEntry>) {
  const entries = useOutbox
    .getState()
    .entries.map((e) => (e.id === id ? { ...e, ...patch } : e));
  useOutbox.setState({ entries });
  tryPersist(entries);
}

/** Drop an entry and the photo pages only it needs. */
function remove(id: string) {
  const gone = useOutbox.getState().entries.find((e) => e.id === id);
  const entries = useOutbox.getState().entries.filter((e) => e.id !== id);
  useOutbox.setState({ entries });
  tryPersist(entries);
  for (const key of gone?.pageKeys ?? []) outboxStorage.delete(key);
}

/** This person's queued actions on one order, oldest first. */
export function entriesForOrder(
  entries: OutboxEntry[],
  orderId: string,
  user: SessionUser | null,
): OutboxEntry[] {
  if (!user?.restaurantId) return [];
  const who = { id: user.id, restaurantId: user.restaurantId };
  return entries.filter(
    (e) =>
      ownedBy(e, who) &&
      (subject(e) === `/procurement/orders/${orderId}` ||
        orderIdOf(e) === orderId),
  );
}

export function useOrderQueue(orderId: string): OutboxEntry[] {
  const entries = useOutbox((s) => s.entries);
  const user = useSession((s) => s.user);
  return useMemo(
    () => entriesForOrder(entries, orderId, user),
    [entries, orderId, user],
  );
}

export { GRACE_MS };
