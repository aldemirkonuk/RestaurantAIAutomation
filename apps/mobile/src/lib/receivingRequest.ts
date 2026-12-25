import type { ProcurementOrder } from "@/api/types";
import {
  computeMatch,
  currencyCode,
  type MatchResult,
} from "@/lib/invoiceMatch";
import { receivingCountBasis } from "@/lib/receivingCountBasis";
import type { ReceivingDraft, ReceivingStep } from "@/lib/receivingDraft";

/** The gateway composes at most 10 pages, inside one 15 MB request. */
export const MAX_PAGES = 10;
export const MAX_PAPER_CHARS = 14_000_000;

export interface ReceivingFigures {
  orderedBottles: number | null;
  /**
   * Where a new count starts. The server takes the order's TOTAL, so a second
   * truck adds to what the first one booked. Null when that cannot be read.
   */
  startBottles: number | null;
  /** What is already known about this order, said beside the count. */
  note: string | null;
  /** Loose bottles in one pack of this order, when it states one. */
  packSize: number | null;
  poUnitPrice: number | null;
  poCurrency: string | null;
  invoiceUnitPrice: number | null;
  priceDiffers: boolean;
  match: MatchResult;
}

/**
 * Turkish keypads type the decimal as a comma. Three digits after the only
 * mark ("1.250", "1,250") is a thousand, not 1.25: that is refused, not guessed.
 */
export function parsePrice(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  return /^\d+([.,]\d{1,2})?$/.test(t) ? Number(t.replace(",", ".")) : NaN;
}

export function receivingFigures(
  order: ProcurementOrder | undefined,
  draft: ReceivingDraft,
): ReceivingFigures {
  const basis = receivingCountBasis(order);
  const agreed =
    order?.finalPrice ?? order?.negotiatedPrice ?? order?.quotedPrice ?? null;
  // A header price with no stated unit cannot be compared per bottle.
  const poUnitPrice =
    agreed != null && order?.pricePackSize && order?.priceUom
      ? agreed / order.pricePackSize
      : null;
  const invoiceUnitPrice = parsePrice(draft.priceText);
  const poCurrency = currencyCode(order?.currency);
  const perPack =
    order?.bottlesTotal && order?.quantity
      ? order.bottlesTotal / order.quantity
      : null;
  return {
    orderedBottles: basis.orderedBottles,
    startBottles:
      order?.status === "PARTIALLY_RECEIVED" ? basis.shelfBottles : 0,
    note: basis.note,
    packSize:
      perPack !== null && Number.isInteger(perPack) && perPack > 1
        ? perPack
        : null,
    poUnitPrice,
    poCurrency,
    invoiceUnitPrice,
    priceDiffers:
      poUnitPrice != null &&
      invoiceUnitPrice != null &&
      Math.round(poUnitPrice * 100) !== Math.round(invoiceUnitPrice * 100),
    match: computeMatch({
      orderedQty: basis.orderedBottles ?? 0,
      poUnitPrice,
      invoiceQty: draft.invoiceQty,
      invoiceUnitPrice,
      invoiceCurrency: draft.currency,
      poCurrency,
      acceptedQty: draft.accepted ?? 0,
      rejectedQty: draft.rejected,
      priceOverrideReason: draft.overrideReason,
    }),
  };
}

/** What still has to be stated before this step is done, or null. */
export function stepBlock(
  step: ReceivingStep,
  draft: ReceivingDraft,
  figures: ReceivingFigures,
): string | null {
  if (figures.orderedBottles == null)
    return "This order does not say how many bottles it holds. Fix its unit on the web first.";
  if (step === "count") {
    if (figures.startBottles == null)
      return "What earlier deliveries of this order booked could not be read. Try again before counting.";
    return draft.accepted == null ? "Count the good bottles first." : null;
  }
  if (step === "rejected")
    return draft.rejected > 0 && !draft.rejectedReason.trim()
      ? "Say why they were rejected."
      : null;
  if (step === "paper") {
    const price = figures.invoiceUnitPrice;
    if (price != null && !Number.isFinite(price))
      return "Write the price without a thousands mark, like 1250.50.";
    if (price != null && !/^[A-Z]{3}$/.test(draft.currency))
      return "Add the currency printed on the invoice.";
    if (figures.match.requiresOverride)
      return "The price differs from the agreed one. Say why you accept it.";
    return null;
  }
  return (
    stepBlock("count", draft, figures) ??
    stepBlock("rejected", draft, figures) ??
    stepBlock("paper", draft, figures)
  );
}

/** What the gateway will do with the order (procurement.service `verifyReceipt`). */
export function whatHappensNext(
  draft: ReceivingDraft,
  match: MatchResult,
): string {
  if (match.backorderQty > 0)
    return `${match.backorderQty} still to come. The order stays open.`;
  if (draft.invoiceQty == null)
    return "The order stays open until its invoice is recorded.";
  return "The order will close.";
}

export function receiptBody(draft: ReceivingDraft, figures: ReceivingFigures) {
  const price = figures.invoiceUnitPrice;
  return {
    // Every count on the phone is single bottles, whatever the order's unit.
    countedUom: "bottle",
    invoiceUom: "bottle",
    invoiceCurrency: price != null ? draft.currency : undefined,
    invoiceQuantityInInvoiceUom: draft.invoiceQty ?? undefined,
    invoiceUnitPrice: price ?? undefined,
    acceptedQuantityInCountedUom: draft.accepted ?? undefined,
    rejectedQuantityInCountedUom: draft.rejected,
    rejectedReason:
      draft.rejected > 0 ? draft.rejectedReason.trim() : undefined,
    priceOverrideReason: figures.priceDiffers
      ? draft.overrideReason.trim()
      : undefined,
    note: draft.note.trim() || undefined,
  };
}

/** `POST /procurement/documents`; the outbox adds the pages when it sends. */
export function paperBody(order: ProcurementOrder, pageCount: number) {
  return {
    source: "photo",
    orderId: order.id,
    providerId: order.providerId || undefined,
    ...(pageCount === 1
      ? { filename: "invoice.jpg", mimeType: "image/jpeg" }
      : { filename: "invoice.pdf" }),
  };
}

/** Why another page cannot be added, or null. */
export function pageBlock(
  draft: ReceivingDraft,
  nextSize: number,
): string | null {
  if (draft.pages.length >= MAX_PAGES)
    return `One paper holds ${MAX_PAGES} pages. Send these, then add the rest on the web.`;
  const total = draft.pages.reduce((n, p) => n + p.size, nextSize);
  return total > MAX_PAPER_CHARS
    ? "These photos are too large to send together. Send these, then add the rest on the web."
    : null;
}
