import { comparableUnits, DocType, toBottles, Uom } from "./document-types";

/**
 * What a line IS, as the paper presents it.
 *
 * `goods` is the default and the overwhelming case. The other two exist because
 * a returnable-container deposit and a delivery fee are frequently printed AS
 * LINES — the Turkish invoice read on 2026-09-04 prints its ₺180 depozito as
 * line 4 and again as a subtotal row — and a line that IS the deposit must not
 * be counted inside BT-106 goods, or every month's beverage-cost percentage is
 * inflated by refundable money (ADR 0103 D7 `DEPOSIT_OR_FEE`).
 *
 * THIS IS NOT `ParsedLine.deposit`. That field is a deposit charged ON a goods
 * line IN ADDITION to its net — twelve bottles of wine plus ₺5 per bottle of
 * crate deposit. The two are added in opposite directions and the extractor
 * prompt states the distinction.
 */
export const LINE_KINDS = ["goods", "deposit", "fee"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/**
 * What the extraction model says it SAW as this document's currency, and where.
 *
 * Declared HERE rather than in `invoice-currency.ts` so the two files are not
 * circular: the rules module needs `ParsedDocument`, and `ParsedDocument` needs
 * this shape. The rules that read it — glyph resolution, agreement, the hold —
 * all live in `documents/invoice-currency.ts`.
 *
 * `code` is the model's own reading when the page prints an unambiguous ISO
 * 4217 code; `asPrinted` is the literal glyph or word kept exactly as printed
 * (the same contract as `ParsedLine.printed`, ADR 0104 D1); `where` is the
 * location on the page, in the words a person would use.
 */
export interface CurrencySeen {
  code: string | null;
  asPrinted: string;
  where: string;
}

/** One row of BG-23, as the paper prints it, before any canonical mapping. */
export interface ParsedTaxBreakdownRow {
  /** BT-119 — the rate as a percentage: 20 for `KDV %20`, 8.625 for `8.625%`. */
  rate: number | null;
  /** BT-116 — the amount that rate was applied TO (`matrah`). */
  taxableBase: number | null;
  /** BT-117 — the tax that rate produced. */
  amount: number | null;
  /** BT-118 — the VAT category code (S, Z, E, AE, K, G, O), when printed. */
  category?: string | null;
}

/**
 * ParsedDocument — what every intake channel produces, and the ONLY thing the
 * rest of procurement consumes.
 *
 * A vendor document reaches us as an X12 810, an emailed PDF, a photograph taken
 * in a stairwell, or a file dropped on SFTP. Those are wildly different problems
 * — but only at the edge. Everything downstream (line matching, the four-way
 * match, the credit ledger) must be unable to tell which one it is looking at,
 * because the moment a verdict depends on the channel, "we photographed it" and
 * "they sent it electronically" start producing different answers about the same
 * delivery, and the restaurant loses the argument with its distributor.
 *
 * A parse is a PROPOSAL. Nothing here has touched inventory, the ledger, or an
 * order. `confidence` and `warnings` exist so a human sees what the machine was
 * unsure about instead of discovering it in a cost report three months later.
 */

export interface ParsedLine {
  lineNo: number;
  vendorSku?: string | null;
  description?: string | null;
  vintage?: number | null;
  formatMl?: number | null;

  /** Quantity in the unit the document stated it in. */
  qty: number;
  /** The quantity was not read, so `qty` 0 is an absence and never a count of none. */
  unreadQty?: true;
  uom: Uom;
  /** Bottles per case/pack. 1 when the document sells by the bottle. */
  packSize: number;
  /** Bottle-equivalent. Every quantity comparison uses this, never `qty`. */
  qtyBottles: number;
  /** Units supplied free under an agreed deal, so a bonus is not an overage. */
  freeGoodsQty: number;

  unitPrice?: number | null;
  lineTotal?: number | null;
  /** Post-offs, depletion allowances, bill-backs. A discount, not an error. */
  allowance?: number | null;
  /**
   * The discount a line prints only as a percentage: [10] for "%10", [10, 5]
   * for "10+5", each taken off what the one before left. No amount is worked
   * out of it; it only says which line total is honest.
   */
  discountPercents?: number[];
  /**
   * A deposit charged on THIS line IN ADDITION to its net — the ₺5-per-bottle
   * crate charge printed beside twelve bottles of wine. It ADDS to the line.
   *
   * A line that IS the deposit carries `lineKind: "deposit"` and no `deposit`
   * amount: the line's own `lineTotal` is the deposit, and adding the figure
   * twice is exactly the failure the 2026-09-04 corpus run named
   * (`line_net_amount` expected 360 against a stated 180).
   */
  deposit?: number | null;

  /**
   * What the line IS. Absent means the parser did not classify it, which the
   * mapper reads as `goods` unless the description says otherwise — never as a
   * confident claim that a CRV row is wine.
   */
  lineKind?: LineKind | null;

  /**
   * BT-149 — the quantity `unitPrice` is stated FOR, when the document prints
   * one. `142,00 / KS(12)` is a price base of 12; a plain per-bottle price is 1
   * or null. NULL MEANS THE PAPER DID NOT SAY, never "assume one unit made of
   * twelve" — the same rule `packSize` already carries, and for the same reason:
   * a guessed twelve is wrong by a factor of twelve.
   */
  priceBaseQty: number | null;
  /** BT-150 — the unit `priceBaseQty` is counted in. Null when not printed. */
  priceBaseUom: Uom | null;

  /**
   * BT-152 — the tax rate printed BESIDE THIS LINE, a percentage (10 for a
   * till receipt's "%10"). Null or absent when the line prints none; never a
   * rate taken from the tax rows or from the country. Read by the landed cost
   * only when the rates make the paper's own tax (paper-tax-facts.ts).
   */
  vatRatePercent?: number | null;

  /**
   * The literal glyphs the document printed, keyed by the field they belong to
   * (`qty`, `unitPrice`, `lineTotal`, `allowance`, `deposit`).
   *
   * ADR 0104 D1: the screen must be able to show `142,00 / KS(12)` beside the
   * 142 we concluded. NOTHING here is ever reformatted — a normaliser that
   * rewrote `1.234,56` to `1234.56` would turn the provenance trail into a
   * second copy of our own answer. ABSENT means we did not keep it; it never
   * means the paper was blank.
   */
  printed?: Record<string, string>;

  /** Purchase order this line cites, when the document says so. */
  poNumber?: string | null;

  /**
   * Where this line sits on a PDF original: the page and a [x0, y0, x1, y1] box
   * in 0..1 of that page, y from the top. Set ONLY by `pdf-line-geometry`, only
   * when exactly one text row holds the line's printed amount and a word of its
   * description — a citation, never an estimate (ADR 0104). Absent means no
   * position was kept (a photo, a scan, an ambiguous row).
   */
  geometry?: { page: number; bbox: [number, number, number, number] } | null;
}

/** One row of a vendor statement: the paper it names and the amount it says. */
export interface ParsedStatementEntry {
  docNumber: string | null;
  docDate: string | null;
  /** As printed, unsigned; `kind` says which way it runs. */
  amount: number | null;
  kind: "invoice" | "credit" | "payment";
}

/**
 * r113 invoices-r113-7: one item line of the till's Z or PLU report, as read.
 * A value the reader could not read is null, never 0 and never dropped: the
 * day import refuses the report in words rather than bring in a smaller day.
 */
export interface ParsedSalesReportLine {
  name: string | null;
  qty: number | null;
  net: number | null;
}

/** The till's own end-of-day item-sales report (docType "sales_report" only). */
export interface ParsedSalesReport {
  /** The house day the report covers, ISO, or null when not printed or not read. */
  reportDate: string | null;
  lines: ParsedSalesReportLine[];
  /** The total the report prints for these item lines, or null. */
  printedTotal: number | null;
  /** The item count the report prints (units sold), or null when it prints none. */
  printedQtyTotal?: number | null;
}

export interface ParsedDocument {
  docType: DocType;
  /** Vendor's own number — what their AR desk quotes on the phone. */
  docNumber?: string | null;
  docDate?: string | null;
  /**
   * BG-13 / BT-72 — the date the goods were actually DELIVERED, when the paper
   * prints one ("DELIVERED Aug 12, 2026"; `TESLİM TARİHİ`; the date printed
   * against a referenced irsaliye when that date is presented as the delivery).
   *
   * NOT `docDate`. §A11 of the invoice research: a Turkish invoice is issued up
   * to seven days after the despatch it bills, and every response-window clock
   * in ADR 0103 A8 runs from delivery, not from issuance. NULL means the paper
   * printed no delivery date — never "assume the invoice date".
   */
  deliveredDate?: string | null;
  /** An 810 cites the 856/850 it bills for; following that chain self-assembles a delivery. */
  referencesDocNumber?: string | null;
  poNumber?: string | null;

  /**
   * The e-invoice's own number (ETTN, UBL `cbc:UUID`), read from the e-Fatura,
   * e-Arşiv or e-İrsaliye FILE. Unique per house: the same ETTN again is the
   * same paper (ADR 0261 W43). NULL for every paper not read from that file.
   */
  ettn?: string | null;
  /**
   * What the e-invoice file said about itself, for the screen's origin words
   * ("From the e-invoice file"). `signatureChecked` is false on every read
   * today: the file's XAdES signature is NOT verified (proposal row 3.3 /
   * ADR 0104 D14 owes that), and the screen says so rather than implying it.
   */
  einvoice?: {
    kind: "e-fatura" | "e-arsiv" | "e-irsaliye";
    profile: string | null;
    typeCode: string | null;
    signed: boolean;
    signatureChecked: false;
  } | null;
  /** Despatch notes (irsaliye numbers) the paper cites, for linking later. */
  despatchRefs?: string[];

  vendorName?: string | null;
  /** Vendor's own account number for this restaurant, when stated. */
  vendorAccount?: string | null;

  /**
   * BT-31 / BT-32 — the SELLER's printed tax identity, exactly as printed.
   *
   * ADR 0104 D15 resolves the document's vendor from this and from nothing
   * else: a tax id is a legal identifier, a trading name is a description.
   * NULL means the page printed none, which is a real answer (the document
   * stays unresolved) and never an invitation to fall back on the name.
   */
  vendorTaxId?: string | null;
  /** The tax office / registration authority beside it (`Vergi Dairesi`). */
  vendorTaxOffice?: string | null;
  /** BG-5 flattened — the seller's address as printed. */
  vendorAddress?: string | null;
  /** ISO-3166 alpha-2 for the seller, when the address states a country. */
  vendorCountry?: string | null;

  /**
   * BT-48 — the BUYER's tax identity. Not used to resolve a vendor; used to
   * REFUSE one. A document whose seller id equals its buyer id is self-billed
   * or returned, and must never create a provider out of the restaurant itself.
   */
  buyerTaxId?: string | null;
  buyerName?: string | null;

  /**
   * The currency this document's money is FILED under. Empty string means the
   * money was refused or held and there is none to file — never `USD` by
   * default (ADR 0104 amendment 2026-09-06; `documents/invoice-currency.ts`).
   */
  currency: string;
  /**
   * WHERE that currency came from, in the words a person would use: the
   * document's own `CUR02`, or this house's stated `restaurants.currency`.
   *
   * Absent means nobody recorded it — it never means "the document said so".
   * A screen that shows a currency without its provenance cannot tell a manager
   * whether the vendor stated it or the house's own row supplied it, and those
   * two are exactly the difference between a bill and an assumption.
   */
  currencyFiledFrom?: string | null;
  /**
   * What the extraction model says it SAW on the page, with the location.
   *
   * Founder, 2026-09-06: *"AI needs to ... if the invoice is other than their
   * default"*. This is evidence and never authority: it can HOLD the money
   * (`moneyHeld`) but it can never set `currency`. NULL means the model saw no
   * currency at all, which is a stated absence; ABSENT means no model ran (EDI,
   * or an unread document).
   */
  currencySeen?: CurrencySeen | null;
  /**
   * Set when the money on this document was refused or held, with the sentence
   * saying why. Every money field is `null` while this is set, and the figures
   * that were stripped are kept verbatim in `moneyWithheld` so a person naming
   * the currency re-files them.
   */
  moneyHeld?: string | null;
  /**
   * The figures `withholdMoney` took off this parse, kept so they can be put
   * back.
   *
   * MEASURED, and it is the reason this field exists. `moneyHeld`'s comment used
   * to say the full reading stayed in `procurement_documents.extracted` — but
   * `document-intake.service.ts` writes `extracted` from the SAME object it
   * writes the money columns from, and by then `withholdMoney` had nulled both.
   * So a held invoice's figures were gone, and the restatement restored a
   * document of nulls while `refilingSentence` announced that the money "was
   * held and is now filed". A restatement that reports a re-filing it did not
   * perform is worse than one that refuses, because the manager stops looking.
   *
   * IT IS THE FALLBACK, NOT THE SOURCE (corrected 2026-09-06). `planRefile`
   * reads a restatement's figures off the document's CURRENT rows — which is
   * what `editLine` writes — and reaches for this field only when there is no
   * money on them at all, which is exactly the state a hold leaves. Reading it
   * first, as the first version did, reverted every hand correction made
   * between intake and the restatement.
   *
   * Nothing here is ever READ as money. It is the un-denominated reading, held
   * aside until a person says what currency it is in; every consumer of this
   * document's money reads the top-level fields, which stay `null` until then.
   */
  moneyWithheld?: {
    subtotal: number | null;
    freight: number | null;
    fuelSurcharge: number | null;
    splitCaseFee: number | null;
    deliveryFee: number | null;
    depositTotal: number | null;
    tax: number | null;
    otherCharges: number | null;
    discountTotal: number | null;
    total: number | null;
    lines: Array<{
      lineNo: number | null;
      unitPrice: number | null;
      lineTotal: number | null;
      allowance: number | null;
      deposit: number | null;
    }>;
  } | null;
  subtotal?: number | null;
  freight?: number | null;
  fuelSurcharge?: number | null;
  splitCaseFee?: number | null;
  deliveryFee?: number | null;
  depositTotal?: number | null;
  tax?: number | null;
  otherCharges?: number | null;
  discountTotal?: number | null;
  total?: number | null;

  /**
   * BG-23 — the VAT breakdown, one row per (category, rate), as printed.
   *
   * `tax` alone is one number and cannot be checked against anything: BR-CO-14,
   * BR-S-08 and BR-CO-17 all need a rate and the base it was applied to. A
   * document that prints ONE tax line with a rate and a base
   * (`KDV %20 (matrah 9.172,00) 1.834,40`, `Sales tax 8.625% on 2,940.00`)
   * yields ONE row here — a single row is a breakdown, not an absence.
   *
   * ABSENT means the paper printed no rate/base pair. It never means zero VAT,
   * and the mapper does not fabricate a row that would reproduce the total.
   */
  taxBreakdown?: ParsedTaxBreakdownRow[];

  /**
   * r109 g5: a vendor STATEMENT's rows, as printed, for docType "statement"
   * only (absent on every other paper). Tied out against the house's own
   * papers by `statement-tieout.ts`; nothing here marks anything paid.
   */
  statementEntries?: ParsedStatementEntry[];

  /**
   * r113 invoices-r113-7: the till's Z or PLU report, for docType
   * "sales_report" only. Its item lines are never purchase `lines` (those stay
   * empty), so nothing about a sales report is costed, matched or sealed.
   */
  salesReport?: ParsedSalesReport;

  lines: ParsedLine[];

  /**
   * Arithmetic self-check. A model that hallucinated a quantity, or a mis-scaled
   * implied-decimal field, usually breaks the sum — so this is a free,
   * deterministic detector for the failure mode that matters most. It is also
   * what lets a bookkeeper tie our number to the vendor's statement, without
   * which they keep keying the invoice by hand and the customer pays twice.
   */
  computedLinesTotal: number | null;
  tieOutDelta: number | null;
  tiesOut: boolean | null;

  /** 0..1. Never used to auto-accept anything; it decides what a human sees first. */
  confidence: number;
  /**
   * Which figures to look at on the paper, line by line. The same facts are in
   * `warnings` as sentences; this names the field, so a screen can mark it.
   */
  fieldChecks?: Array<{ lineNo: number | null; field: string; why: string }>;
  /** Human-readable reasons this parse might be wrong. Surfaced, never swallowed. */
  warnings: string[];

  /**
   * Printed literals for the DOCUMENT's own money fields (`total`, `subtotal`,
   * `tax`, `freight`, …). Same contract as `ParsedLine.printed`.
   */
  printed?: Record<string, string>;

  /**
   * Which model read this document (ADR 0059).
   *
   * `procurement_documents.extraction_model` has existed since the document
   * spine and had no writer at all, so every row said NULL — which reads as
   * "no model was involved" rather than "nobody recorded which one". The
   * extractor always knew the value; it simply never travelled this far.
   *
   * NULL is honest and load-bearing: an EDI parse and an unreadable document
   * genuinely had no model.
   */
  extractionModel?: string | null;

  /**
   * The neural-footprint row id for the extraction call, once its
   * fire-and-forget emit lands (ADR 0059). NULL when the emit was dropped or
   * there was no model call — attribution is lost, the document is not.
   */
  eventId?: string | null;
}

/** Money comparison in cents, so 528.0000001 !== 528 never fires. */
export function moneyEquals(a: number, b: number, toleranceCents = 1): boolean {
  return Math.abs(Math.round(a * 100) - Math.round(b * 100)) <= toleranceCents;
}

/**
 * Tolerance is one cent per line rather than a flat cent: vendors round per line
 * and the rounding accumulates, so a 40-line invoice can legitimately be off by
 * a few cents while a 2-line one cannot. A flat tolerance would either cry wolf
 * on long invoices or wave through real errors on short ones.
 *
 * Exported because the `reconciliation_v1` doneability verdict (OD-59) records
 * the tolerance it judged against as evidence. Two copies of this rule would
 * drift, and the verdict would then cite a threshold it did not actually use.
 */
export function tieOutToleranceCents(lineCount: number): number {
  return Math.max(1, lineCount);
}

/**
 * A line's net from its price and quantity, honouring the printed price base.
 *
 * WHY THIS IS NOT `unitPrice × qty`. EN 16931 states the rule as
 * `BT-131 = BT-129 × (BT-146 ÷ BT-149)`: the price is stated FOR some quantity
 * (BT-149) in some unit (BT-150), and the invoiced quantity is stated in its own
 * unit (BT-130). When those two units differ — a Turkish invoice reading
 * `12 şişe @ 142,00 / KS(12)` — the naive product is 1.704,00 against a real
 * 142,00. That factor of twelve is the single most expensive silent error in
 * beverage receiving, and nothing downstream can see it.
 *
 * HOW packSize AND qtyBottles FIT. Dividing by BT-149 alone is not enough
 * either: `2 KS @ 264,00 / KS(12)` divided naively is 2 ÷ 12 × 264 = 44,00. The
 * quantity has to be expressed in the price base's OWN unit first, and
 * `packSize` (bottles per case) is the only conversion we have. So both sides
 * go to bottle-equivalents through the existing `toBottles`, and the ratio
 * between them is dimensionless:
 *
 *     net = toBottles(qty, uom, packSize) ÷ toBottles(base, baseUom, packSize)
 *           × unitPrice
 *
 * Both real arrangements come out right: quantity in cases (2 KS → 24 bottles,
 * base 12 bottles → 2 × 264 = 528,00) and quantity in bottles (12 şişe → 12
 * bottles, base 12 bottles → 1 × 142 = 142,00).
 *
 * IT REFUSES RATHER THAN GUESSING. A case quantity against a bottle price base
 * with no stated pack size, a base of zero, and a keg quantity against a bottle
 * base are all unresolvable. Each returns `net: null` WITH a `problem`, because
 * a silent 0 would move the discrepancy onto the document total and send a
 * bookkeeper to argue the wrong number.
 */
export interface PriceBaseResolution {
  /** The line net before allowances, or null when it cannot be computed. */
  net: number | null;
  /** Why not, when `net` is null and the reason is not simply "no price". */
  problem: string | null;
}

/** Units whose bottle-equivalent depends on packSize. */
const PACKED_UNITS = new Set<Uom>(["case", "pack", "split_case"]);

export function lineNetFromPrice(l: ParsedLine): PriceBaseResolution {
  const none: PriceBaseResolution = { net: null, problem: null };
  if (l.unitPrice == null || !Number.isFinite(l.unitPrice)) return none;

  const base = l.priceBaseQty;
  // No printed base: the price is per invoiced unit. This is what the extractor
  // has always assumed; it is now stated instead of implied.
  if (base == null) return { net: l.unitPrice * l.qty, problem: null };

  if (!Number.isFinite(base) || base <= 0)
    return {
      net: null,
      problem: `price base quantity of ${base} cannot be divided by`,
    };

  const baseUom = l.priceBaseUom ?? l.uom;
  if (baseUom === l.uom)
    return { net: (l.qty / base) * l.unitPrice, problem: null };

  if (!comparableUnits(l.uom, baseUom))
    return {
      net: null,
      problem: `a price stated per ${baseUom} cannot be reconciled with a quantity in ${l.uom}`,
    };

  // Different units, and the conversion between them IS the pack size. A
  // packSize of 1 on a packed unit means the document never stated it.
  const packUnknown =
    l.packSize <= 1 && (PACKED_UNITS.has(l.uom) || PACKED_UNITS.has(baseUom));
  if (packUnknown)
    return {
      net: null,
      problem: `the pack size is not stated, so a price per ${baseUom} cannot be reconciled with a quantity in ${l.uom}`,
    };

  const qtyEquiv = toBottles(l.qty, l.uom, l.packSize);
  const baseEquiv = toBottles(base, baseUom, l.packSize);
  if (!baseEquiv)
    return {
      net: null,
      problem: `price base quantity of ${base} ${baseUom} resolves to zero`,
    };
  return { net: (qtyEquiv / baseEquiv) * l.unitPrice, problem: null };
}

/** True when this line IS a deposit rather than a line carrying one. */
export function isDepositLine(l: ParsedLine): boolean {
  return l.lineKind === "deposit";
}

/** What one line contributes, before allowances. */
function lineContribution(
  l: ParsedLine,
  index: number,
  problems: string[],
): number {
  if (l.lineTotal != null)
    return Number.isFinite(l.lineTotal) ? l.lineTotal : 0;
  const { net, problem } = lineNetFromPrice(l);
  // Surfaced, never swallowed: a line that could not be resolved contributes
  // 0, and without this the tie-out would blame the document TOTAL for a
  // problem that lives in the line.
  if (problem)
    problems.push(
      `Line ${index + 1}: the printed price base could not be applied — ${problem}.`,
    );
  const lt = (net ?? 0) - (l.allowance ?? 0);
  return Number.isFinite(lt) ? lt : 0;
}

/**
 * The tax a document STATES, for the tie-out.
 *
 * `tax` when it was read. When it was not, the printed VAT breakdown's own
 * amounts — a document that prints `Sales tax 8.625% on 504.00 = 43.47` and no
 * separate tax line has stated its tax exactly once, in the breakdown. Leaving
 * it out made every such invoice "off by" precisely its tax (founder
 * walk-through, 2026-10-01, RECEIPTS-W5: 6 of 8 documents in a Sim house).
 *
 * Only when EVERY row carries an amount: a breakdown with a row whose amount
 * was not read is a partial figure, and a partial tax would turn an honest
 * "does not tie out" into a wrong one. Nothing is derived from a rate.
 */
export function statedTax(doc: ParsedDocument): number {
  if (doc.tax != null) return doc.tax;
  const rows = doc.taxBreakdown ?? [];
  if (!rows.length) return 0;
  if (!rows.every((r) => r.amount != null && Number.isFinite(r.amount))) return 0;
  return rows.reduce((acc, r) => acc + (r.amount as number), 0);
}

/** Every tax row prints its base, and the bases come to `net`. */
function basesAddUpTo(doc: ParsedDocument, net: number, toleranceCents: number): boolean {
  const rows = doc.taxBreakdown ?? [];
  if (!rows.length || !rows.every((r) => r.taxableBase != null)) return false;
  return moneyEquals(rows.reduce((acc, r) => acc + (r.taxableBase as number), 0), net, toleranceCents);
}

/** Fill in computedLinesTotal / tieOutDelta / tiesOut. */
export function applyTieOut(doc: ParsedDocument): ParsedDocument {
  const priceBaseProblems: string[] = [];

  /**
   * THE DEPOSIT IS COUNTED EXACTLY ONCE.
   *
   * A returnable-container deposit is routinely printed twice — as a line AND
   * as a `depositTotal` subtotal row (measured on the Turkish invoice read
   * 2026-09-04, which then reported "off by ₺180"). Counting the line in
   * `computedLinesTotal` and the subtotal again in `charges` invents ₺180 of
   * goods that nobody billed. So a `lineKind: "deposit"` line leaves the goods
   * sum and is carried in the charge term instead, whether or not the document
   * also printed the subtotal.
   */
  const depositLinesTotal = doc.lines.reduce(
    (acc, l, i) =>
      isDepositLine(l) ? acc + lineContribution(l, i, priceBaseProblems) : acc,
    0,
  );

  const lineSum = doc.lines.reduce(
    (acc, l, i) =>
      isDepositLine(l) ? acc : acc + lineContribution(l, i, priceBaseProblems),
    0,
  );

  // A fee printed as a line AND in the totals block is one fee. Only when both
  // say the same amount, and only when counting it twice is what breaks the sum.
  const feeLines = doc.lines.reduce(
    (acc, l) => (l.lineKind === "fee" ? acc + (l.lineTotal ?? 0) : acc),
    0,
  );
  const headerFees =
    (doc.freight ?? 0) +
    (doc.fuelSurcharge ?? 0) +
    (doc.splitCaseFee ?? 0) +
    (doc.deliveryFee ?? 0) +
    (doc.otherCharges ?? 0);
  // A discount lowers the bill however its sign was printed ("İskonto -50,00").
  // A credit prints every figure negative, and there the sign is its own.
  const discount =
    doc.total != null && doc.total < 0
      ? (doc.discountTotal ?? 0)
      : Math.abs(doc.discountTotal ?? 0);

  const charges =
    statedTax(doc) +
    headerFees +
    (doc.depositTotal ?? depositLinesTotal) -
    discount;

  const computedLinesTotal = Math.round(lineSum * 100) / 100;
  const warnings = priceBaseProblems.length
    ? [...doc.warnings, ...priceBaseProblems]
    : doc.warnings;

  if (doc.total == null) {
    // No stated total is not a failed tie-out — it is an untestable one. Saying
    // "does not tie out" here would train people to ignore the flag.
    return {
      ...doc,
      computedLinesTotal,
      tieOutDelta: null,
      tiesOut: null,
      warnings,
    };
  }

  const total = doc.total;
  const toleranceCents = tieOutToleranceCents(doc.lines.length);
  const off = (expected: number) => Math.round((total - expected) * 100) / 100;
  const holds = (d: number) => Math.abs(Math.round(d * 100)) <= toleranceCents;

  let expected = computedLinesTotal + charges;
  if (
    !holds(off(expected)) &&
    feeLines !== 0 &&
    moneyEquals(feeLines, headerFees) &&
    holds(off(expected - headerFees))
  )
    expected -= headerFees;
  // Prices with the tax inside. Proven only by the printed bases: a paper whose
  // pre-tax figure was read as its total has lines that add up to it as well.
  const tax = statedTax(doc);
  const taxIsInside = tax !== 0 && holds(off(expected - tax));
  if (!holds(off(expected)) && taxIsInside && basesAddUpTo(doc, total - tax, toleranceCents))
    expected -= tax;

  const delta = off(expected);
  const tiesOut = holds(delta);

  return {
    ...doc,
    computedLinesTotal,
    tieOutDelta: delta,
    tiesOut,
    warnings: tiesOut
      ? warnings
      : [
          ...warnings,
          `Lines plus charges come to ${expected.toFixed(2)} but the document states ${doc.total.toFixed(2)} (off by ${delta.toFixed(2)}).${
            taxIsInside
              ? ` The difference is exactly the tax: either the prices already include it, or the total read is the one before tax. Check which on the paper.`
              : ""
          }`,
        ],
  };
}
