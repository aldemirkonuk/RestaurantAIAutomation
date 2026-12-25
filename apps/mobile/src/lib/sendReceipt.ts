import { feedKey, papersKey, pulseKey } from "@/api/queries";
import type { ProcurementOrder } from "@/api/types";
import { draftKey, type ReceivingDraft } from "@/lib/receivingDraft";
import {
  paperBody,
  receiptBody,
  type ReceivingFigures,
} from "@/lib/receivingRequest";
import { entriesForOrder, useOutbox } from "@/state/outbox";
import { useSession } from "@/state/session";

/** Reading up to ten pages takes the gateway far longer than a tap. */
const PAPER_TIMEOUT_MS = 150_000;

export const isReceipt = (path: string) => path.endsWith("/verify-receipt");

/**
 * Hand a finished count, and its photos, to the outbox and return the count's
 * entry id. `keep` stores the draft once the queue owns its photos. Throws
 * when the count could not be saved; it can then be held again.
 */
export function sendReceipt(
  order: ProcurementOrder,
  draft: ReceivingDraft,
  figures: ReceivingFigures,
  keep: (draft: ReceivingDraft) => void,
  feedItemId?: string,
): string {
  const user = useSession.getState().user;
  if (!user?.restaurantId) throw new Error("Unlock this branch to save.");
  const outbox = useOutbox.getState();
  const itemKey = ["orders", "item", order.id];

  // The photos go into the queue first so that a phone without room for them
  // refuses before the count is spent. The queue sends the count ahead of them.
  if (draft.pages.length) {
    outbox.enqueue({
      path: "/procurement/documents",
      label: draft.pages.length === 1 ? "Invoice photo" : "Invoice photos",
      body: paperBody(order, draft.pages.length),
      pageKeys: draft.pages.map((p) => p.key),
      timeoutMs: PAPER_TIMEOUT_MS,
      invalidate: [itemKey, [...feedKey], [...papersKey]],
    });
    // The queue owns these pages now; the draft must not delete or resend them.
    keep({
      ...draft,
      pages: [],
      pagesSent: draft.pagesSent + draft.pages.length,
    });
  }

  const refused = entriesForOrder(outbox.entries, order.id, user).filter(
    (e) => e.status === "failed" && isReceipt(e.path),
  );
  const entryId = outbox.enqueue({
    path: `/procurement/orders/${order.id}/verify-receipt`,
    body: receiptBody(draft, figures),
    label: "Delivery count",
    invalidate: [
      [...feedKey],
      [...pulseKey],
      ["orders", "pending"],
      ["orders", "history"],
      itemKey,
      ["inventory", "list"],
    ],
    feedItemId,
    clearOnSuccess: [draftKey(user.id, user.restaurantId, order.id)],
  });
  // This count replaces the one the server turned down.
  for (const e of refused) outbox.dismissFailed(e.id);
  return entryId;
}
