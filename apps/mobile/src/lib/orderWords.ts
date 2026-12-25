import type { ProcurementOrder } from "@/api/types";
import { orderMoney } from "@/lib/houseMoney";

export const OPEN_STATUSES: readonly string[] = [
  "PENDING",
  "APPROVAL_NEEDED",
  "NEGOTIATING",
  "APPROVED",
  "CONFIRMED",
  "IN_TRANSIT",
  "DELIVERED",
  // Some of it is still owed, or its invoice is: the gateway holds it open.
  "PARTIALLY_RECEIVED",
];

export const isOpenOrder = (status: string): boolean =>
  OPEN_STATUSES.includes(status);

const PLURAL: Record<string, [string, string]> = {
  bottle: ["bottle", "bottles"],
  each: ["bottle", "bottles"],
  case: ["case", "cases"],
  pack: ["pack", "packs"],
  split_case: ["split case", "split cases"],
  keg: ["keg", "kegs"],
  liter: ["litre", "litres"],
};

/** "5 cases (60 bottles)": the order's own unit, never a guessed bottle. */
export function orderQuantityWords(order: ProcurementOrder): string | null {
  const n = order.quantity;
  if (n == null || !Number.isFinite(n)) return null;
  const unit = (order.unitType || "bottle").toLowerCase();
  const [one, many] = PLURAL[unit] ?? [unit, unit];
  const words = `${n} ${n === 1 ? one : many}`;
  const inBottles =
    one !== "bottle" && order.bottlesTotal
      ? ` (${order.bottlesTotal} bottles)`
      : "";
  return words + inBottles;
}

/** The order's total; or, when none is stated, its price said as a unit price. */
export function orderAmount(order: ProcurementOrder): string | null {
  if (order.totalCost != null && Number.isFinite(Number(order.totalCost)))
    return orderMoney(Number(order.totalCost), order.currency);
  const price = order.finalPrice ?? order.negotiatedPrice ?? order.quotedPrice;
  if (price == null || !Number.isFinite(Number(price))) return null;
  return `${orderMoney(Number(price), order.currency, 2)} a ${order.priceUom || "unit"}`;
}

export interface ThreadLine {
  id: string;
  ours: boolean;
  who: string;
  at: string | null;
  text: string | null;
  /** Said when an outgoing letter has not gone, so it never reads as sent. */
  notSent: string | null;
}

const NOT_SENT: Record<string, string> = {
  PENDING_APPROVAL: "Draft, not sent",
  AUTO_SEND_SCHEDULED: "Waiting to be sent",
  SCHEDULED: "Waiting to be sent",
  AUTO_SENDING: "Being sent",
  SENDING: "Being sent",
  SEND_REFUSED: "Refused, not sent",
  SEND_UNCONFIRMED: "Not confirmed as sent",
  DISCARDED: "Discarded, not sent",
  CANCELLED: "Cancelled, not sent",
  DRAFT: "Draft, not sent",
  APPROVED: "Approved, not sent yet",
  REJECTED: "Refused, not sent",
  FAILED: "Failed, not sent",
  RELAY_REFUSED: "Refused, not sent",
  HOUSE_DRAFT: "Draft, not sent",
  HOUSE_QUEUED: "Waiting to be sent",
  HOUSE_SENDING: "Being sent",
  HOUSE_FAILED: "Failed, not sent",
  HOUSE_CANCELLED: "Cancelled, not sent",
};
const SENT = new Set(["SENT", "AUTO_SENT", "HOUSE_SENT", "DELIVERED", "COMPLETED", "CLOSED"]);

/** Null only for a letter known to have gone; a status nobody listed here is said to be unknown. */
function notSentWords(status: unknown): string | null {
  const s = String(status ?? "").toUpperCase();
  return SENT.has(s) ? null : (NOT_SENT[s] ?? "Not known if sent");
}

/** `GET /procurement/orders/:id/conversations`, newest first. */
export function threadLines(rows: unknown[]): ThreadLine[] {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return rows
    .map((raw, i) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const ours = String(r.direction ?? "").toUpperCase() !== "INBOUND";
      return {
        id: str(r.id) ?? String(i),
        ours,
        who: ours
          ? (str(r.sentByName) ?? "This house")
          : (str(r.providerName) ?? "Vendor"),
        at: str(r.sentAt) ?? str(r.createdAt),
        text: str(r.draftContent),
        notSent: ours ? notSentWords(r.status) : null,
      };
    })
    .reverse();
}
