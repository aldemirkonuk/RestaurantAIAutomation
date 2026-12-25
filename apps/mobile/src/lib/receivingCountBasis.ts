import type { ProcurementOrder } from "@/api/types";
import { readShelfReceived } from "./shelfReceived";

/**
 * The two facts the founder asked to travel BESIDE the count (ADR 0192): what
 * the door rejected, and what it counted that is not on the shelf yet. Never
 * folded into the count: a truck the door counted whose booking failed is not
 * on the shelf, and the receiver has to be told so before confirming.
 */
function besideTheShelf(rejected: number | null, pending: number | null): string {
  const bottles = (n: number) => `${n} ${n === 1 ? "bottle was" : "bottles were"}`;
  let out = "";
  if (rejected !== null && rejected > 0) out += ` ${bottles(rejected)} rejected at the door.`;
  if (pending !== null && pending > 0)
    out += ` ${bottles(pending)} counted at the door and ${pending === 1 ? "is" : "are"} not on the shelf yet.`;
  return out;
}

/** Why there is no shelf count in bottles; only "unread" can pass by itself. */
export type ShelfGap = "unread" | "unit" | "absent";

/**
 * What is known about an order before anyone counts it.
 *
 * `shelfBottles` is what the stock LEDGER booked for the order (ADR 0192,
 * founder 2026-09-21): the `received` block, in the item's stock unit, which
 * for wine is bottles, "5 cases + 5 bottles" as 65. Null when the read failed
 * or the route sent none; it is never read as zero, and `shelfGap` says why.
 * `deskRejectedBottles` is what the last full count refused. The next count
 * replaces it, while the door's own refusals stay recorded apart.
 */
export function receivingCountBasis(order?: ProcurementOrder) {
  const unit = (order?.unitType || "bottle").toLowerCase();
  const ordered =
    unit === "bottle" || unit === "each"
      ? order?.quantity
      : ["case", "pack", "split_case"].includes(unit)
        ? order?.bottlesTotal
        : null;
  const orderedBottles =
    typeof ordered === "number" && Number.isSafeInteger(ordered) && ordered >= 0
      ? ordered
      : null;
  const shelf = readShelfReceived(order?.received);
  const shelfBottles =
    shelf?.readable === true &&
    (shelf.stockUom === "bottle" || shelf.stockUom === "each")
      ? shelf.quantityInStockUom
      : null;
  const shelfGap: ShelfGap | null =
    shelfBottles !== null
      ? null
      : shelf?.readable === false
        ? "unread"
        : shelf
          ? "unit"
          : "absent";
  const desk = (order?.received as { rejectedAtDeskBottles?: unknown } | undefined)
    ?.rejectedAtDeskBottles;
  const deskRejectedBottles =
    shelfBottles !== null &&
    typeof desk === "number" &&
    Number.isSafeInteger(desk) &&
    desk >= 0
      ? desk
      : null;
  const note =
    shelf?.readable === false
      ? `What is already on the shelf for this order could not be read (${shelf.why}).`
      : shelfBottles !== null && shelf
        ? (
            (shelfBottles > 0
              ? `Already on the shelf for this order: ${shelf.words}.`
              : "") +
            besideTheShelf(
              shelf.rejectedAtDoorBottles,
              shelf.countedNotBookedBottles,
            )
          ).trim() || null
        : null;
  return {
    orderedBottles,
    shelfBottles,
    shelfGap,
    deskRejectedBottles,
    doorRejectedBottles: shelf?.rejectedAtDoorBottles ?? null,
    note,
  };
}
