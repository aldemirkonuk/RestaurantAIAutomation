import { ApiError } from "@/api/client";
import type { ListedPaper, PaperDetail, PaperLine } from "@/api/types";
import { unitWords } from "@/lib/orderWords";

/**
 * Stored and never read, by the gateway's own rule (`isUnread` in
 * document-intake.service.ts): no kind, nothing extracted, still waiting.
 */
export function isUnreadPaper(p: ListedPaper): boolean {
  return (
    p.doc_type === "unknown" &&
    (p.status === "needs_review" || p.status === "received") &&
    p.extraction_confidence != null &&
    Number(p.extraction_confidence) === 0
  );
}

const KIND: Record<string, string> = {
  invoice: "Invoice",
  packing_slip: "Packing slip",
  credit_memo: "Credit note",
  statement: "Statement",
  delivery_receipt: "Delivery receipt",
  delivery_note: "Delivery note",
  price_list: "Price list",
  purchase_order: "Order form",
};

/** "Invoice 4471". An unread paper has no kind and no number to print. */
export function paperTitle(p: ListedPaper): string {
  if (isUnreadPaper(p)) return "Paper";
  return [KIND[p.doc_type] ?? "Paper", p.doc_number].filter(Boolean).join(" ");
}

/** What the paper says about itself under its title. */
export function paperStanding(p: ListedPaper): string {
  if (isUnreadPaper(p)) return "Kept, not read yet";
  const missing = (p.extracted?.lines ?? []).filter((l) => l.unreadQty).length;
  const n = p.line_count;
  const lines = n == null ? null : n === 0 ? "No lines on it" : `${n} ${n === 1 ? "line" : "lines"}`;
  return [
    lines,
    missing ? `${missing} ${missing === 1 ? "quantity" : "quantities"} not read` : null,
  ]
    .filter(Boolean)
    .join("  ·  ");
}

/** On an order "each" is a bottle; on a vendor's paper it is one of anything. */
const UNIT: Record<string, string> = { each: "piece", floz: "fl oz" };

export interface PaperLineView {
  id: string;
  name: string;
  quantity: string;
  unread: boolean;
}

/**
 * The lines as a person may read them. `unreadQty` lives on the parse and the
 * quantity on the line's own row, so a quantity somebody typed in later wins;
 * a 0 nobody read is "not read" and never a count of none.
 */
export function paperLines(detail: PaperDetail): PaperLineView[] {
  const unread = new Set(
    (detail.document.extracted?.lines ?? [])
      .filter((l) => l.unreadQty)
      .map((l) => Number(l.lineNo)),
  );
  return detail.lines.map((l: PaperLine, i) => {
    const qty = l.qty == null ? NaN : Number(l.qty);
    const missing = !Number.isFinite(qty) || (qty === 0 && unread.has(Number(l.line_no)));
    return {
      id: l.id ?? String(i),
      name: l.description?.trim() || `Line ${l.line_no ?? i + 1}, no name read`,
      quantity: missing ? "not read" : unitWords(qty, UNIT[l.uom ?? ""] ?? l.uom),
      unread: missing,
    };
  });
}

/** Why a paper was not read again, in the gateway's own sentence where it gave one. */
export function readAgainRefusal(error: unknown): { words: string; reload: boolean } {
  if (error instanceof ApiError)
    // 409: somebody has read it, or is reading it, so the list here is old.
    return { words: error.message, reload: error.status === 409 };
  return {
    words: "No answer came back. The paper is still kept. Check it here before trying again.",
    reload: true,
  };
}
