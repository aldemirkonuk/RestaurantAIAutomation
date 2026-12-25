import { HttpException, HttpStatus } from "@nestjs/common";
import { policyFor } from "../../ask-readings/reading-data-classes";
import type {
  Adjudicated,
  AdjudicatedLine,
  AllowanceCharge,
  CanonicalDocument,
  Extracted,
  ExtractedLine,
  ExtractedTotals,
  FieldEnvelope,
  InvariantResult,
  VatBreakdownEntry,
} from "../canonical/canonical-types";
import { CORRECTABLE_PATHS, splitPath } from "../canonical/correctable-paths";
import type { CorrectionLogEntry } from "../canonical/document-correction.service";

/**
 * WHO MAY WRITE A VENDOR DOCUMENT'S MONEY, and what the door is told back.
 *
 * `DocumentsController` carries `JwtAuthGuard` and nothing else, on purpose:
 * the upload is the delivery door, and a runner photographs paper there (ADR
 * 0126). But the same controller also corrects a document's fields, edits its
 * lines, runs and confirms the match, fills an unread document and verifies the
 * transcription — the record the house pays its vendors from. Those acts
 * checked no role at all, and `SealChallengeService` does not either: its
 * header says the caller checks the role. So any signed-in person at the house,
 * staff included, could rewrite a unit price behind a seal they minted
 * themselves.
 *
 * ONE ANSWER TO "WHO HOLDS THE HOUSE'S MONEY": the `money` row of `ROLE_POLICY`
 * (ADR 0145), the same table Ask and the dashboard read. Owner and manager hold
 * it (`admin` reads the owner row); staff, an unknown role and a session with
 * no role at this house do not. The role is the token's, which `JwtStrategy`
 * re-derives from the access row on every request.
 *
 * Not every pairing goes through here: the upload still links and matches for
 * every caller, staff included (see `DocumentsController`'s class doc).
 *
 * Pure: no database, no Nest container. The controller calls it before any
 * seal is minted, redeemed or read, so a refusal spends nothing.
 */
export function holdsHouseMoney(role: string | null | undefined): boolean {
  return policyFor(role).sees.includes("money");
}

/** The document acts that write money, by the name the refusal speaks. */
export type DocumentMoneyAct =
  | "field_correct"
  | "field_verify"
  | "line_edit"
  | "verify"
  | "extraction"
  | "match"
  | "line_link"
  | "line_split"
  | "paper_split";

const ACT_WORDS: Readonly<Record<DocumentMoneyAct, string>> = {
  field_correct: "Correcting a field on a vendor document",
  field_verify: "Marking a field on a vendor document as checked",
  line_edit: "Correcting a line on a vendor document",
  verify: "Confirming a vendor document's transcription",
  extraction: "Filling a vendor document with a reading",
  match: "Pairing a vendor document's lines with the order",
  line_link: "Confirming or undoing a line pairing on a vendor document",
  line_split: "Splitting a mixed-case line on a vendor document into its goods",
  paper_split: "Splitting a vendor PDF into the papers it holds",
};

/**
 * Refuse a non-holder in words, or return.
 *
 * A 403 with a whole sentence: what the act is, who the session is at this
 * house, that nothing happened, and who can do it. The door is named because
 * the person refused here is usually standing at it, and what they came to do
 * there still works.
 */
export function assertHoldsHouseMoney(
  user: { role?: string | null } | null | undefined,
  act: DocumentMoneyAct,
): void {
  const role = user?.role ? String(user.role).trim() : "";
  if (holdsHouseMoney(role || null)) return;
  throw new HttpException(
    `${ACT_WORDS[act]} is desk work on the record this house pays its vendors from, so it is an owner's or a manager's act. ` +
      `${role ? `You are signed in as ${role} at this house` : "This session could not be shown to hold any role at this house"}, so nothing was sealed and nothing was changed. ` +
      (role
        ? "The photograph and the door count still go through for you; ask a manager or an owner to do this one."
        : "Ask a manager or an owner of this house to do this one."),
    HttpStatus.FORBIDDEN,
  );
}

/**
 * The keys of a parse the delivery door reads, and nothing else.
 *
 * `DoorModel.readPaper` (web) counts boxes and bottles from each line's `qty`,
 * `uom`, `packSize` and `qtyBottles`, names the paper by `docType` and
 * `docNumber`, and counts `lines`. That is the whole of what a non-holder is
 * sent back. AN ALLOWLIST, NOT A DENYLIST: a money field added to
 * `ParsedDocument` later stays withheld without anyone remembering to list it.
 * `warnings` is left out too, because a tie-out warning prints the figures it
 * compared.
 */
export const DOOR_ECHO_DOCUMENT_KEYS = [
  "docType",
  "docNumber",
  "lines",
] as const;
// unreadQty: whether anybody read that quantity. Without it the door reads 0.
export const DOOR_ECHO_LINE_KEYS = [
  "lineNo",
  "qty",
  "unreadQty",
  "uom",
  "packSize",
  "qtyBottles",
] as const;

function pick(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys)
    if (Object.prototype.hasOwnProperty.call(source, k)) out[k] = source[k];
  return out;
}

/**
 * The parse as the door may see it. Keys are OMITTED, never set to null: a
 * null price reads as "the paper printed none", which is a claim about the
 * paper, and this is a claim about the reader. `null` in, `null` out — a
 * duplicate upload has no parse, and the door already says so.
 */
export function doorEchoOf(
  parsed: object | null | undefined,
): Record<string, unknown> | null {
  if (!parsed) return null;
  const doc = pick(parsed as Record<string, unknown>, DOOR_ECHO_DOCUMENT_KEYS);
  if (Array.isArray(doc.lines))
    doc.lines = (doc.lines as unknown[]).map((l) =>
      l && typeof l === "object"
        ? pick(l as Record<string, unknown>, DOOR_ECHO_LINE_KEYS)
        : {},
    );
  return doc;
}

/**
 * The amount columns of a listed `procurement_documents` row (B4 merge-train
 * verify, 2026-12-05: /receipts showed staff every paper's total in its lanes,
 * because `GET /procurement/documents` sent `select *` to every role).
 *
 * The founder's line for staff is AMOUNTS, not free text (ADR 0257, DASH-W22
 * and G6: staff will later see their own tables' money, so nothing beyond the
 * amount fields is hardened). So this is a list of the money columns and the
 * two that carry money as text: `raw_payload` (the EDI or e-invoice the paper
 * came as) and `printed` (the literal glyphs a paper printed for each money
 * field). `extracted` is cut to the door's keys by `doorEchoOf`, the upload's
 * own rule. `ties_out` stays: it says whether the lines add up, not by how much.
 */
export const LISTED_AMOUNT_COLUMNS = [
  "subtotal",
  "freight",
  "fuel_surcharge",
  "split_case_fee",
  "delivery_fee",
  "deposit_total",
  "tax",
  "other_charges",
  "discount_total",
  "total",
  "computed_lines_total",
  "tie_out_delta",
  "raw_payload",
  "printed",
] as const;

/**
 * One listed row as a non-holder may read it, in place. Keys are OMITTED, not
 * nulled (see `doorEchoOf`): a null total reads as "the paper printed none",
 * and this is a claim about the reader. The list says so at its root with
 * `amountsWithheld: true`.
 */
export function withholdListedAmounts(row: Record<string, unknown>): void {
  for (const column of LISTED_AMOUNT_COLUMNS) delete row[column];
  if ("extracted" in row) row.extracted = doorEchoOf(row.extracted as object | null);
}

/**
 * The amount columns of a `procurement_document_lines` row (B4 merge-train
 * verify 2, 2026-12-05: `GET /procurement/documents/:id` sent `select *` of the
 * paper AND its lines to every role, so a staff session read by id every price
 * the list had just withheld from it).
 *
 * Same line as `LISTED_AMOUNT_COLUMNS`: amounts, not free text (ADR 0257,
 * DASH-W22/G6). `unit_price`, `line_total`, `allowance` and `deposit` are the
 * line's money; `printed` is the literal glyphs the paper printed for them.
 * Kept: quantities, units, pack sizes, the price BASIS (`price_base_qty`,
 * `price_base_uom`: "per 1 kg" says how the paper prices, not how much) and
 * the pairing columns the review card reads.
 */
export const LINE_AMOUNT_COLUMNS = [
  "unit_price",
  "line_total",
  "allowance",
  "deposit",
  "printed",
] as const;

/** One document line as a non-holder may read it, in place; keys OMITTED, not nulled. */
export function withholdLineAmounts(row: Record<string, unknown>): void {
  for (const column of LINE_AMOUNT_COLUMNS) delete row[column];
}

/**
 * THE CANONICAL DOCUMENT AS A NON-HOLDER MAY READ IT (B4 merge-train verify 3,
 * 2026-12-05). `GET :id/canonical` is the sheet behind `/documents/:id` and
 * the formatted sheet in `/receipts`, and it sent every role the paper's line
 * prices, line amounts, allowances, tax, totals and amount due — the same
 * figures `GET :id` had just been made to withhold from staff. Staff still need
 * this read: it is how the door frame counts a paper's lines against what the
 * door received (r24), so the route stays open and the AMOUNTS are cut.
 *
 * SHAPE-PRESERVING, UNLIKE THE LISTED ROWS. A listed row omits its money keys;
 * here an omitted envelope means "never looked" (ADR 0067) and every reader of
 * the canonical type treats the envelopes as present. So a withheld amount
 * keeps its envelope with `value: null` and no `as_printed` (the glyphs ARE the
 * figure), and the response says `amountsWithheld: true` at its root: the null
 * is a claim about the reader, and the root flag is where it is made.
 *
 * EVERY KEY IS CLASSIFIED, AT COMPILE TIME. Each table below is a
 * `Record<keyof T, ...>`, so a field added to a canonical type later does not
 * compile until somebody says whether it is an amount. That is the guard: the
 * failure it prevents is a new money field riding out to staff because nobody
 * remembered this list.
 *
 * What stays, and why: quantities, units, pack and price BASIS (how the paper
 * prices, not how much), descriptions, parties, references, dates, the VAT
 * category and rate (a rate the law sets, not an amount the house paid),
 * `tiesOut` (whether the lines add up, not by how much — the listed rows keep
 * `ties_out` on the same rule), and layer 2 whole (it holds no money).
 */
type Cut = "kept" | "amount";

const LINE_CUT: Record<keyof ExtractedLine, Cut | "charges"> = {
  lineId: "kept",
  description: "kept",
  sellerItemId: "kept",
  quantity: "kept",
  unit: "kept",
  netPrice: "amount",
  priceBaseQuantity: "kept",
  priceBaseUnit: "kept",
  netAmount: "amount",
  lineKind: "kept",
  allowancesCharges: "charges",
  vatCategory: "kept",
  vatRate: "kept",
  vintage: "kept",
  lot: "kept",
  formatMl: "kept",
  freeGoodsQty: "kept",
};

/** An allowance's percentage is the deal itself ("2% for paying early"), so it goes with the amount. */
const CHARGE_CUT: Record<keyof AllowanceCharge, Cut> = {
  isCharge: "kept",
  amount: "amount",
  baseAmount: "amount",
  percentage: "amount",
  reasonCode: "kept",
  reason: "kept",
  vatCategory: "kept",
  vatRate: "kept",
};

const VAT_CUT: Record<keyof VatBreakdownEntry, Cut> = {
  category: "kept",
  rate: "kept",
  taxableAmount: "amount",
  taxAmount: "amount",
  exemptionReason: "kept",
};

/** Every total is an amount; listed so a new one has to be classified too. */
const TOTALS_CUT: Record<keyof ExtractedTotals, Cut> = {
  linesNetTotal: "amount",
  allowancesTotal: "amount",
  chargesTotal: "amount",
  taxExclusiveAmount: "amount",
  taxAmount: "amount",
  taxInclusiveAmount: "amount",
  paidAmount: "amount",
  roundingAmount: "amount",
  amountDue: "amount",
};

const ADJUDICATED_LINE_CUT: Record<keyof AdjudicatedLine, Cut> = {
  lineIndex: "kept",
  ordered: "kept",
  shipped: "kept",
  received: "kept",
  billed: "kept",
  verdict: "kept",
  reason: "kept",
  moneyAtRisk: "amount",
};

/**
 * The invariants whose sentence and figures carry no amount, by id. AN
 * ALLOWLIST: every other verdict — the tie-outs, the VAT checks, the
 * printed-glyph check, and any invariant added later — keeps its id, rule, path
 * and `holds`, and loses `expected`, `found` and its sentence, which print the
 * figures they compared ("off by 43.47").
 */
export const VERDICTS_WITHOUT_AMOUNTS: ReadonlySet<string> = new Set([
  "received_never_assumed",
  "credit_memo_references_invoice",
  "currency_present_when_money",
]);

export const WITHHELD_VERDICT_SENTENCE =
  "This check compares the paper's amounts, which are kept for this house's owners and managers.";

/**
 * The correctable paths that are amounts (`correctable-paths.ts`). A
 * correction-log entry on one of these, or on any path this list cannot place,
 * loses its before and after values; the rest keep theirs. The `reason` a
 * person typed stays on every entry: the founder's line for staff is amounts,
 * not free text (ADR 0257, DASH-W22/G6), the same line the listed rows draw.
 */
export const AMOUNT_CORRECTION_TEMPLATES: ReadonlySet<string> = new Set([
  "totals.linesNetTotal",
  "totals.taxAmount",
  "totals.taxInclusiveAmount",
  "lines[].netPrice",
  "lines[].netAmount",
]);

function blankAmount<T>(env: FieldEnvelope<T> | null | undefined): FieldEnvelope<T> | null | undefined {
  if (!env || typeof env !== "object") return env;
  const { as_printed: _glyphs, ...rest } = env;
  return { ...rest, value: null };
}

function cutBy<T extends object>(
  source: T | null | undefined,
  table: Readonly<Record<string, string>>,
  nested: (key: string, value: unknown) => unknown = (_k, v) => v,
): T | null | undefined {
  if (!source || typeof source !== "object") return source;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    const cut = table[key];
    if (cut === "kept") out[key] = value;
    else if (cut === "amount")
      out[key] =
        value && typeof value === "object" ? blankAmount(value as FieldEnvelope<unknown>) : value == null ? value : null;
    else if (cut !== undefined) out[key] = nested(key, value);
    // A key no table names is not a field of the type: it is not sent.
  }
  return out as T;
}

const cutCharges = (rows: unknown): unknown =>
  Array.isArray(rows) ? rows.map((r) => cutBy(r as AllowanceCharge, CHARGE_CUT)) : rows;

export function withholdCanonicalAmounts(doc: CanonicalDocument): CanonicalDocument {
  const l1 = doc.layer1 as Partial<Extracted> | undefined;
  const l3 = doc.layer3 as Partial<Adjudicated> | undefined;
  return {
    ...doc,
    layer1: (l1
      ? {
          ...l1,
          ...(Array.isArray(l1.lines)
            ? {
                lines: l1.lines.map((l) =>
                  cutBy(l, LINE_CUT, (key, v) => (key === "allowancesCharges" ? cutCharges(v) : v)),
                ),
              }
            : {}),
          ...(l1.allowancesCharges !== undefined ? { allowancesCharges: cutCharges(l1.allowancesCharges) } : {}),
          ...(l1.totals !== undefined ? { totals: cutBy(l1.totals, TOTALS_CUT) } : {}),
          ...(Array.isArray(l1.vatBreakdown)
            ? { vatBreakdown: l1.vatBreakdown.map((v) => cutBy(v, VAT_CUT)) }
            : {}),
        }
      : l1) as Extracted,
    layer3: (l3
      ? {
          ...l3,
          ...(Array.isArray(l3.lines) ? { lines: l3.lines.map((l) => cutBy(l, ADJUDICATED_LINE_CUT)) } : {}),
          ...("tieOutDeltaCents" in l3 ? { tieOutDeltaCents: null } : {}),
          ...(Array.isArray(l3.verdicts)
            ? {
                verdicts: l3.verdicts.map((v): InvariantResult =>
                  VERDICTS_WITHOUT_AMOUNTS.has(v.id)
                    ? v
                    : { ...v, expected: null, found: null, explanation: WITHHELD_VERDICT_SENTENCE },
                ),
              }
            : {}),
        }
      : l3) as Adjudicated,
  };
}

/** A correction-log entry on an amount, its values blanked; any other entry as it was. */
export function withholdCorrectionAmounts(entry: CorrectionLogEntry): CorrectionLogEntry {
  const where = splitPath(entry.path);
  if (where && !AMOUNT_CORRECTION_TEMPLATES.has(where.template) && where.template in CORRECTABLE_PATHS) return entry;
  return {
    ...entry,
    before: (blankAmount(entry.before) ?? null) as CorrectionLogEntry["before"],
    after: (blankAmount(entry.after) ?? null) as CorrectionLogEntry["after"],
  };
}

/** A document on the delivery spine, its total OMITTED (a listed row, `withholdListedAmounts`' rule). */
export function withholdSpineDocumentAmounts<T extends { total?: unknown }>(row: T): Omit<T, "total"> {
  const { total: _total, ...rest } = row;
  return rest;
}
