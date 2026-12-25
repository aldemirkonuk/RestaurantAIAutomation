import type { FeedItem } from "@/api/types";
import type { OutboxEntry } from "@/state/outbox";

/** Decisions about the feed that need no renderer, so they can be tested. */

/**
 * Which card this is. The gateway gives every delivery card of an order the
 * same id, so the "delivery discrepancy" that follows a count arrives under
 * the id of the card just handled. Without the notification in the key, the
 * phone hid the shortage along with it.
 */
export function itemKey(item: Pick<FeedItem, "id" | "kind" | "notificationId">): string {
  return item.kind === "receipt_verification" && item.notificationId
    ? `${item.id}#${item.notificationId}`
    : item.id;
}

/** Remember which card each hidden id meant when it was hidden. */
export function pinHidden(
  items: readonly FeedItem[],
  hidden: Record<string, string>,
  before: Record<string, string>,
): Record<string, string> {
  const pins: Record<string, string> = {};
  for (const id of Object.keys(hidden)) {
    const item = items.find((i) => i.id === id);
    const pin = before[id] ?? (item ? itemKey(item) : undefined);
    if (pin) pins[id] = pin;
  }
  return pins;
}

export function visibleItems(
  items: readonly FeedItem[],
  gone: ReadonlySet<string>,
  pins: Record<string, string>,
): FeedItem[] {
  return items.filter((i) => {
    const key = itemKey(i);
    return !gone.has(key) && pins[i.id] !== key;
  });
}

/** Put back every card whose action the server refused. */
export function restore(gone: ReadonlySet<string>, feedItemIds: readonly string[]): Set<string> {
  return new Set(
    [...gone].filter((key) => !feedItemIds.some((id) => key === id || key.startsWith(`${id}#`))),
  );
}

/**
 * This person's action on a card that has not reached the server yet. The
 * outbox outlives the app and the card does not: a card scrolled away, or
 * shown again after a restart with no signal, must not offer the action twice.
 */
export function liveEntryFor(
  entries: readonly OutboxEntry[],
  feedItemId: string,
  who: { userId?: string; restaurantId?: string },
): OutboxEntry | undefined {
  return entries.find(
    (e) =>
      e.feedItemId === feedItemId &&
      e.status !== "failed" &&
      e.actorUserId === who.userId &&
      e.restaurantId === who.restaurantId,
  );
}

export type CardAct = "open" | "confirmCount" | "markRead";

export interface CardView {
  label: string;
  /** Null when the phone has no screen for it. */
  primary: { act: CardAct; label: string } | null;
  secondary: { act: CardAct; label: string } | null;
  /** Whether the card leads to a screen. */
  opens: boolean;
}

/**
 * What a card says it is and what it offers.
 *
 * `receipt_verification` covers three different notices from the gateway:
 * goods to count, a count that did NOT match (`matchStatus`), and a certified
 * paper that names no order. Only the first may offer "Counts match"; on the
 * second it would close a shortage, and on the third it posted to order
 * "null".
 */
export function cardView(item: FeedItem): CardView {
  switch (item.kind) {
    case "order_approval":
      return {
        label: "Order",
        primary: { act: "open", label: "Review" },
        secondary: null,
        opens: true,
      };
    case "draft_approval":
      return {
        label: "Vendor reply",
        // The draft screen is reached by its order, and a reply can have none.
        primary: item.orderId ? { act: "open", label: "Read and send" } : null,
        secondary: null,
        opens: !!item.orderId,
      };
    case "receipt_verification":
      if (!item.orderId)
        return {
          label: "Paper",
          primary: { act: "markRead", label: "Done" },
          secondary: null,
          opens: false,
        };
      if (item.meta?.matchStatus)
        return {
          label: "Delivery did not match",
          primary: { act: "open", label: "Review the count" },
          secondary: item.notificationId ? { act: "markRead", label: "Done" } : null,
          opens: true,
        };
      return {
        label: "Delivery",
        primary: { act: "confirmCount", label: "Counts match" },
        secondary: { act: "open", label: "Count it" },
        opens: true,
      };
    case "alert":
      return {
        label: "Alert",
        primary: { act: "markRead", label: "Done" },
        secondary: item.orderId ? { act: "open", label: "See order" } : null,
        opens: !!item.orderId,
      };
  }
}

/** The screen's one answer. Null while nothing is known. */
export function todayHeadline(state: {
  known: boolean;
  failed: boolean;
  count: number;
}): string | null {
  if (state.count > 0)
    return state.count === 1 ? "One thing needs you" : `${state.count} things need you`;
  // An empty list after a failed read is an old answer, not a clear desk.
  if (!state.known || state.failed) return null;
  return "Nothing needs you";
}
