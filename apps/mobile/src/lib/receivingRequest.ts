import type { ProcurementOrder } from "@/api/types";
import {
  computeMatch,
  currencyCode,
  money,
  sameMoney,
  type MatchResult,
} from "@/lib/invoiceMatch";
import { receivingCountBasis, type ShelfGap } from "@/lib/receivingCountBasis";
import type {
  CountBase,
  ReceivingDraft,
  ReceivingStep,
} from "@/lib/receivingDraft";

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
  startGap: ShelfGap | null;
  /** Refused by the last full count; the next one restates or drops them. */
  startRejected: number;
  doorRejected: number;
  /** A full count, not only the door's, was already recorded. */
  countedBefore: boolean;
  /** A person must first say if these bottles are new or counted again. */
  needsBase: boolean;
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
  const partReceived = order?.status === "PARTIALLY_RECEIVED";
  const startBottles = partReceived ? basis.shelfBottles : 0;
  const startRejected = (partReceived && basis.deskRejectedBottles) || 0;
  const base = draft.base;
  const perPack =
    order?.bottlesTotal && order?.quantity
      ? order.bottlesTotal / order.quantity
      : null;
  return {
    orderedBottles: basis.orderedBottles,
    startBottles,
    startGap: partReceived ? basis.shelfGap : null,
    startRejected,
    doorRejected: basis.doorRejectedBottles ?? 0,
    countedBefore: partReceived && basis.deskRejectedBottles !== null,
    needsBase: !base
      ? (startBottles ?? 0) > 0 || startRejected > 0
      : // Something else was booked since the person answered.
        (base.good > 0 || base.rejected > 0) &&
        (base.good !== startBottles || base.rejected !== startRejected),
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

export type CountKind = "again" | "more" | "paper";

/** The draft once a person has said what this count is of. */
export function withBase(
  draft: ReceivingDraft,
  figures: ReceivingFigures,
  kind: CountKind,
): Partial<ReceivingDraft> {
  const base: CountBase =
    kind === "again"
      ? { good: 0, rejected: 0 }
      : { good: figures.startBottles ?? 0, rejected: figures.startRejected };
  if (kind === "paper")
    return { base, accepted: base.good, rejected: base.rejected };
  const was = draft.base ?? { good: 0, rejected: 0 };
  return {
    base,
    accepted:
      draft.accepted == null
        ? null
        : Math.max(0, draft.accepted - was.good) + base.good,
    rejected: Math.max(0, draft.rejected - was.rejected) + base.rejected,
  };
}

const START_GAP: Record<ShelfGap, string> = {
  unread:
    "What earlier deliveries of this order booked could not be read. Try again before counting.",
  unit: "This item is not stocked in bottles, so a bottle count cannot be added to it here. Record this delivery on the web.",
  absent:
    "This phone was not told what earlier deliveries of this order booked. Record this delivery on the web.",
};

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
      return START_GAP[figures.startGap ?? "unread"];
    if (figures.needsBase)
      return "Say first if these bottles are new or counted again.";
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

type Say = { text: string; tone: "secondary" | "success" | "warning" | "danger" };

/** What the phone can and cannot say about the price, beside its field. */
export function priceNote(draft: ReceivingDraft, figures: ReceivingFigures): Say {
  const { poUnitPrice, poCurrency, invoiceUnitPrice: billed } = figures;
  if (poUnitPrice == null)
    return {
      text: "Agreed bottle price not available here, so this phone cannot compare it.",
      tone: "warning",
    };
  const agreed = money(poUnitPrice, poCurrency);
  if (billed == null || !Number.isFinite(billed))
    return { text: `Agreed: ${agreed} a bottle.`, tone: "secondary" };
  const billedIn = currencyCode(draft.currency);
  if (!sameMoney(billedIn, poCurrency))
    return {
      text: `Billed in ${billedIn}, agreed ${agreed}. Nothing here converts them.`,
      tone: "danger",
    };
  if (figures.priceDiffers) {
    const gap = billed - poUnitPrice;
    return {
      text: `Agreed: ${agreed} a bottle. Billed: ${money(Math.abs(gap), billedIn)} ${gap > 0 ? "more" : "less"}.`,
      tone: "danger",
    };
  }
  if (!billedIn)
    return { text: `Agreed: ${agreed} a bottle.`, tone: "secondary" };
  return poCurrency
    ? { text: `Matches the agreed ${agreed} a bottle.`, tone: "success" }
    : {
        text: "Same figure as agreed, but the order states no currency.",
        tone: "warning",
      };
}

/** Everything a person should know before holding to record, in order. */
export function verdictLines(
  draft: ReceivingDraft,
  figures: ReceivingFigures,
): Say[] {
  const { match } = figures;
  const good = draft.accepted ?? 0;
  const arrived = good + draft.rejected;
  const lines: Say[] = [{ text: match.summary, tone: "secondary" }];
  if (match.effectiveUnitCost != null)
    lines.push({
      text: `Real cost: ${money(match.effectiveUnitCost, draft.currency)} a good bottle.`,
      tone: "secondary",
    });
  if (match.creditDue)
    lines.push({ text: "Credit due from the vendor.", tone: "warning" });
  if (draft.invoiceQty != null && arrived !== draft.invoiceQty && draft.rejected)
    lines.push({
      text: `${arrived} arrived (${good} good, ${draft.rejected} rejected), ${draft.invoiceQty} billed.`,
      tone: "secondary",
    });
  if (
    figures.invoiceUnitPrice != null &&
    Number.isFinite(figures.invoiceUnitPrice)
  ) {
    const note = priceNote(draft, figures);
    if (note.tone !== "success") lines.push(note);
    if (figures.priceDiffers && !match.requiresOverride)
      lines.push({
        text: "Accepted for your reason. The price stays marked unverified.",
        tone: "secondary",
      });
  }
  const off = (figures.startBottles ?? 0) - good;
  if (off > 0)
    lines.push({
      text: `${off} fewer than already on the shelf. Recording takes ${off === 1 ? "it" : "them"} off.`,
      tone: "warning",
    });
  lines.push({ text: whatHappensNext(draft, match), tone: "secondary" });
  return lines;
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
      : price != null && figures.poUnitPrice == null
        ? draft.overrideReason.trim() || undefined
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
