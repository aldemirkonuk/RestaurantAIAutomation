/**
 * VERIFIED PURCHASES BY CATEGORY (r110 invoices-g4).
 *
 * What the house bought, by kind, from papers a person checked. MarginEdge's
 * rule: every cent of a paper lands in exactly one class, so the classes plus
 * the deposits equal the paper's total to the cent.
 *
 * INVARIANTS
 *  1. Two currencies are never added: one result per currency, and a paper
 *     that states no currency is added to nothing (DD-r109-8b).
 *  2. Per paper, Σ classes + deposits = the paper total, in integer cents.
 *     The paper's charges, discounts and paper-level tax (the residual: total
 *     − Σ line nets − deposits) are spread over the classes pro rata to each
 *     class's line-net share, by largest remainder. When the paper prints no
 *     total, the residual is the charges it printed plus its tax less its
 *     discount. By value, not by quantity: by quantity a case of water would
 *     carry the wine's freight.
 *  3. A line's class is read from the good it is linked to, at read time
 *     (restaurant_inventory.kind, else the catalogue's beverages.beverage_type
 *     when the good says only 'other'). An unlinked line is 'Not classed'.
 *     Nothing is stored, so a corrected link moves the figure.
 *  4. VAT is summed per printed rate (vat_rate_percent, #1501). A line with
 *     no rate goes to 'rate not printed'; a rate is never assumed.
 *  5. A credit memo's figures are negative within their class, however its
 *     minus was stored (`asCredited`).
 *  6. Only invoices and credit memos are purchases. A statement, packing slip,
 *     delivery receipt, PO or price list that was checked repeats money an
 *     invoice already holds, so it is left out and counted by type
 *     (`papersLeftOut`), never added.
 *  7. A line whose total was not read is money of unknown class. When any line
 *     of a paper has no total, the paper's unexplained residual goes to 'Not
 *     classed' and the lines are counted (`linesWithoutTotal`), so the split
 *     is reported as partial, never filed under a class it may not belong to.
 *  8. A line that IS a deposit (lineKind 'deposit', from the intake snapshot
 *     keyed on line_no, with a person's kind correction laid over it) is
 *     deposits, never a goods class (r113 g5). `depositsOfPaper` is the one
 *     rule, shared with the deposits-held reader.
 */
import { allocateSigned, paperSign, toCents } from "./documents-export";
import { snapshotLineKinds } from "../canonical/from-document-rows";

export { allocateSigned };

export const CLASSES = [
  "Wine",
  "Beer",
  "Spirits",
  "Cider/Sake",
  "N/A drinks",
  "Food",
  "Other",
  "Not classed",
] as const;
export type PurchaseClass = (typeof CLASSES)[number];
export const DEPOSITS = "Deposits (not cost)";
export const RATE_NOT_PRINTED = "rate not printed";

/** restaurant_inventory.kind (or a beverages.beverage_type) folded to a class. */
export function classOf(
  kind: string | null | undefined,
  beverageType?: string | null,
): PurchaseClass {
  const k = (kind ?? "").trim().toLowerCase();
  if (k && k !== "other") return foldKind(k);
  const b = (beverageType ?? "").trim().toLowerCase();
  if (b && b !== "other") return foldKind(b);
  return k === "other" ? "Other" : "Not classed";
}

function foldKind(k: string): PurchaseClass {
  if (/wine|sparkling|champagne|port|sherry|vermouth/.test(k)) return "Wine";
  if (/beer|ale|lager|stout/.test(k)) return "Beer";
  if (/cider|sake|mead|perry/.test(k)) return "Cider/Sake";
  if (/non_alcoholic|soft_drink|water|juice|soda|coffee|tea/.test(k))
    return "N/A drinks";
  if (/food|produce|meat|dairy|bakery/.test(k)) return "Food";
  if (
    /spirit|whisk|gin|rum|vodka|tequila|mezcal|brandy|cognac|liqueur|cocktail|raki|amaro|bitters/.test(
      k,
    )
  )
    return "Spirits";
  return "Other";
}

export interface PaperIn {
  id: string;
  doc_type: string | null;
  currency: string | null;
  total: number | string | null;
  subtotal?: number | string | null;
  freight?: number | string | null;
  fuel_surcharge?: number | string | null;
  split_case_fee?: number | string | null;
  delivery_fee?: number | string | null;
  other_charges?: number | string | null;
  discount_total?: number | string | null;
  deposit_total?: number | string | null;
  tax: number | string | null;
}

export interface LineIn {
  document_id: string;
  line_no?: number | null;
  description?: string | null;
  line_total: number | string | null;
  deposit?: number | string | null;
  vat_rate_percent?: number | string | null;
  /** The class of the good the line is linked to; null = not linked. */
  cls: PurchaseClass | null;
  /** lineKind ('goods' | 'deposit' | 'fee'); absent or null = goods. */
  kind?: string | null;
}

export interface CurrencyPurchases {
  currency: string;
  papers: number;
  /** Cents per class, every class present (0 when none bought). */
  classes: Record<PurchaseClass, number>;
  deposits: number;
  /** Σ classes + deposits: the papers' totals to the cent. */
  total: number;
  /** Line nets per printed VAT rate, plus 'rate not printed'. */
  vat: Array<{ rate: string; net: number }>;
  /** The tax the papers printed, at paper level. */
  taxPrinted: number;
  /** Lines whose total was not read: the split is partial when above 0. */
  linesWithoutTotal: number;
}

export interface PurchasesByCategory {
  currencies: CurrencyPurchases[];
  /** Papers that state no currency: counted, added to nothing. */
  papersWithoutCurrency: number;
  /** Verified papers that are not purchases, by doc_type ('not read' when none). */
  papersLeftOut: Array<{ docType: string; count: number }>;
}

/** The only paper types whose total is money the house spent. */
export const PURCHASE_DOC_TYPES = ["invoice", "credit_memo"] as const;

const c0 = (v: unknown) => toCents(v as number | string | null) ?? 0;

/** California's CRV and its kin: paid at the till, back only if redeemed. */
export const CRV_WORDS = /\bcrv\b|container redemption|redemption value/i;

/**
 * One paper's deposits in cents, unsigned (the caller applies the paper's
 * sign). The rule, one place:
 *  - per-line deposit columns when any goods line carries one, PLUS every
 *    deposit-kind line's total (the extractor nulls `deposit` on such a line,
 *    so no cent is counted twice);
 *  - else, when deposit-kind lines exist: the header deposit_total when the
 *    paper prints one (the paper states the deposit as a line AND as a
 *    subtotal row, and the mapper takes the subtotal: canonical-invariants
 *    `deposits_coded_and_excluded`), else the lines' sum;
 *  - else the header deposit_total.
 * `crv` is the part of it named CRV on a deposit-kind line; it is not held by
 * the vendor.
 */
export function depositsOfPaper(
  paper: Pick<PaperIn, "deposit_total">,
  lines: Array<Pick<LineIn, "line_total" | "deposit" | "kind" | "description">>,
): { deposits: number; crv: number } {
  let cols = 0;
  let anyCol = false;
  let kindSum = 0;
  let crv = 0;
  let anyKind = false;
  for (const l of lines) {
    if (l.kind === "deposit") {
      anyKind = true;
      const v = c0(l.line_total);
      kindSum += v;
      if (CRV_WORDS.test(l.description ?? "")) crv += v;
    } else if (l.deposit != null && l.deposit !== "") {
      anyCol = true;
      cols += c0(l.deposit);
    }
  }
  const head = toCents(paper.deposit_total as number | string | null);
  const deposits = anyCol
    ? cols + kindSum
    : anyKind
      ? (head ?? kindSum)
      : (head ?? 0);
  return { deposits, crv };
}

/**
 * line_no -> lineKind per paper: the intake snapshot (`extracted.lines`,
 * keyed on lineNo), with each `lines[n].lineKind` correction laid over it,
 * newest revision last. `lines[n]` is the n-th line by line_no, as the
 * canonical read numbers them (correction-overlay.ts).
 */
export function lineKindsOf(
  extracted: unknown,
  lineNos: number[],
  corrections: Array<{ revision: number | string; kind?: string | null; field_path: string; after: unknown }>,
): Map<number, string> {
  const kinds: Map<number, string> = new Map(snapshotLineKinds(extracted));
  const ordered = [...lineNos].sort((a, b) => a - b);
  const laid = corrections
    .filter((c) => c.kind == null || c.kind === "correction")
    .sort((a, b) => Number(a.revision) - Number(b.revision));
  for (const c of laid) {
    const m = /^lines\[(\d+)\]\.lineKind$/.exec(c.field_path);
    if (!m) continue;
    const at = ordered[Number(m[1])];
    const v = String((c.after as { value?: unknown } | null)?.value ?? "").toLowerCase();
    if (at !== undefined && (v === "goods" || v === "deposit" || v === "fee")) kinds.set(at, v);
  }
  return kinds;
}
const HEADER_MONEY = [
  "subtotal",
  "freight",
  "fuel_surcharge",
  "split_case_fee",
  "delivery_fee",
  "other_charges",
  "discount_total",
  "deposit_total",
  "tax",
] as const;

/** Cents of the printed total that the lines, deposits, charges and tax do not explain. */
const unexplained = (p: PaperIn, lines: LineIn[]) =>
  c0(p.total) -
  lines.reduce((a, l) => a + (l.kind === "deposit" ? 0 : c0(l.line_total)), 0) -
  depositsOfPaper(p, lines).deposits -
  chargesOf(p);

/** The header's charges and tax, less its discount. */
const chargesOf = (p: PaperIn) =>
  c0(p.freight) +
  c0(p.fuel_surcharge) +
  c0(p.split_case_fee) +
  c0(p.delivery_fee) +
  c0(p.other_charges) +
  c0(p.tax) -
  c0(p.discount_total);

/**
 * A credit memo's figures as amounts credited (positive), so paperSign turns
 * them once; any other paper is returned as it is. The stored sign is not one
 * convention (see `creditedCents` in documents-export.ts), so the total, the
 * header's other figures and the lines each say their own way: the lines and
 * the total by their own sign, the header by its subtotal, else its tax. A
 * header that prints neither is read the way that explains more of the total,
 * so a deposit credited (+4 beside +50 under a total of -54) is told from one
 * withheld (+4 beside +50 under -46).
 */
export function asCredited(paper: PaperIn, lines: LineIn[]): { paper: PaperIn; lines: LineIn[] } {
  if (paperSign(paper.doc_type) === 1) return { paper, lines };
  type Money = number | string | null | undefined;
  const turned = (v: Money, minus: boolean): Money => {
    const c = minus ? toCents(v as number | string | null) : null;
    return c === null ? v : (0 - c) / 100;
  };
  const says = (...cents: number[]) => (cents.find((c) => c) ?? 0) < 0;
  const total = c0(paper.total);
  const nets = lines.reduce((a, l) => a + c0(l.line_total), 0);
  const deps = lines.reduce((a, l) => a + c0(l.deposit), 0);
  const onLines = says(nets, deps, total);
  const outLines = lines.map((l) => ({
    ...l,
    line_total: turned(l.line_total, onLines) ?? null,
    deposit: turned(l.deposit, onLines) ?? null,
  }));
  const header = (minus: boolean): PaperIn => {
    const out: PaperIn = { ...paper, total: turned(paper.total, says(total)) ?? null };
    for (const k of HEADER_MONEY) if (paper[k] != null) out[k] = turned(paper[k], minus) as number | string;
    return out;
  };
  const [asIs, flipped] = [header(false), header(true)];
  const own = c0(paper.subtotal) || c0(paper.tax);
  if (own) return { paper: own < 0 ? flipped : asIs, lines: outLines };
  const [keep, flip] = [asIs, flipped].map((p) => Math.abs(unexplained(p, outLines)));
  const minus = total && keep !== flip ? flip < keep : says(total, nets, ...HEADER_MONEY.map((k) => c0(paper[k])));
  return { paper: minus ? flipped : asIs, lines: outLines };
}

const emptyClasses = () =>
  Object.fromEntries(CLASSES.map((k) => [k, 0])) as Record<PurchaseClass, number>;

/** One paper's cents by class, deposits apart. Σ classes + deposits = its total. */
export function foldPaper(
  asStored: PaperIn,
  storedLines: LineIn[],
): {
  classes: Record<PurchaseClass, number>;
  deposits: number;
  total: number;
  vat: Map<string, number>;
  linesWithoutTotal: number;
} {
  const { paper, lines } = asCredited(asStored, storedLines);
  const sign = paperSign(paper.doc_type);
  const classes = emptyClasses();
  const vat = new Map<string, number>();
  let lineNet = 0;
  let linesWithoutTotal = 0;
  for (const l of lines) {
    if (toCents(l.line_total as number | string | null) === null) linesWithoutTotal++;
    const net = c0(l.line_total);
    // a deposit-kind line is deposits (invariant 8), never a goods class
    if (l.kind !== "deposit") {
      classes[l.cls ?? "Not classed"] += net;
      lineNet += net;
    }
    const r = l.vat_rate_percent;
    const rate =
      r === null || r === undefined || r === "" || !Number.isFinite(Number(r))
        ? RATE_NOT_PRINTED
        : String(Number(r));
    vat.set(rate, (vat.get(rate) ?? 0) + net);
  }
  const { deposits } = depositsOfPaper(paper, lines);
  const printedTotal = toCents(paper.total as number | string | null);
  const residual =
    printedTotal !== null
      ? printedTotal - lineNet - deposits
      : chargesOf(paper);
  const keys = CLASSES.filter((k) => classes[k] > 0);
  if (residual !== 0) {
    // an unread line total hides money of unknown class: never spread it
    if (keys.length === 0 || linesWithoutTotal > 0) classes["Not classed"] += residual;
    else {
      const shares = allocateSigned(
        keys.map((k) => classes[k]),
        residual,
      );
      keys.forEach((k, i) => (classes[k] += shares[i]));
    }
  }
  let total = deposits * sign;
  for (const k of CLASSES) {
    classes[k] = sign * classes[k] || 0;
    total += classes[k];
  }
  for (const [k, v] of vat) vat.set(k, sign * v || 0);
  return { classes, deposits: sign * deposits || 0, total, vat, linesWithoutTotal };
}

/** Every verified paper of a period, one result per currency. */
export function purchasesByCategory(
  papers: PaperIn[],
  linesByPaper: Map<string, LineIn[]>,
): PurchasesByCategory {
  const by = new Map<string, CurrencyPurchases & { vatMap: Map<string, number> }>();
  let papersWithoutCurrency = 0;
  for (const p of papers) {
    const cur = (p.currency ?? "").trim().toUpperCase();
    if (!cur) {
      papersWithoutCurrency++;
      continue;
    }
    const f = foldPaper(p, linesByPaper.get(p.id) ?? []);
    const acc =
      by.get(cur) ??
      ({
        currency: cur,
        papers: 0,
        classes: emptyClasses(),
        deposits: 0,
        total: 0,
        vat: [],
        taxPrinted: 0,
        linesWithoutTotal: 0,
        vatMap: new Map(),
      } as CurrencyPurchases & { vatMap: Map<string, number> });
    acc.papers++;
    for (const k of CLASSES) acc.classes[k] += f.classes[k];
    acc.deposits += f.deposits;
    acc.linesWithoutTotal += f.linesWithoutTotal;
    acc.total += f.total;
    acc.taxPrinted += c0(asCredited(p, linesByPaper.get(p.id) ?? []).paper.tax) * paperSign(p.doc_type);
    for (const [k, v] of f.vat) acc.vatMap.set(k, (acc.vatMap.get(k) ?? 0) + v);
    by.set(cur, acc);
  }
  const currencies = [...by.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map(({ vatMap, ...c }) => ({
      ...c,
      vat: [...vatMap.entries()]
        .sort(([a], [b]) =>
          a === RATE_NOT_PRINTED ? 1 : b === RATE_NOT_PRINTED ? -1 : Number(a) - Number(b),
        )
        .map(([rate, net]) => ({ rate, net })),
    }));
  return { currencies, papersWithoutCurrency, papersLeftOut: [] };
}

// ---------------------------------------------------------------------------
// The read. Every hop names the house; pages of 1000 past PostgREST's cap.
// ---------------------------------------------------------------------------

const PAGE = 1000;
const IN_CHUNK = 200;

/** Whether YYYY-MM-DD `d` falls in [from, to]; a paper with no date is in no period. */
export function inPeriod(d: string | null | undefined, from: string, to: string): boolean {
  if (!d) return false;
  const day = String(d).slice(0, 10);
  return day >= from && day <= to;
}

type Client = { from: (t: string) => any };

async function pagedAll(
  q: () => any,
  what: string,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let at = 0; ; at += PAGE) {
    const { data, error } = await q().range(at, at + PAGE - 1);
    if (error) throw new Error(`${what} could not be read: ${error.message}`);
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if ((data ?? []).length < PAGE) return out;
  }
}

const chunks = <T>(xs: T[]) =>
  Array.from({ length: Math.ceil(xs.length / IN_CHUNK) }, (_, i) =>
    xs.slice(i * IN_CHUNK, (i + 1) * IN_CHUNK),
  );

export async function readPurchasesByCategory(
  db: Client,
  restaurantId: string,
  from: string,
  to: string,
): Promise<PurchasesByCategory & { from: string; to: string; papersWithoutDate: number }> {
  const all = await pagedAll(
    () =>
      db
        .from("procurement_documents")
        .select("*")
        .eq("restaurant_id", restaurantId)
        .eq("status", "verified")
        .order("id", { ascending: true }),
    "The verified papers",
  );
  const papersWithoutDate = all.filter((p) => !p.doc_date).length;
  const inRange = all.filter((p) => inPeriod(p.doc_date as string | null, from, to));
  const isPurchase = (p: Record<string, unknown>) =>
    (PURCHASE_DOC_TYPES as readonly string[]).includes(String(p.doc_type ?? ""));
  const papers = inRange.filter(isPurchase) as unknown as PaperIn[];
  const leftOut = new Map<string, number>();
  for (const p of inRange.filter((x) => !isPurchase(x))) {
    const t = String(p.doc_type ?? "").trim() || "not read";
    leftOut.set(t, (leftOut.get(t) ?? 0) + 1);
  }
  const linesByPaper = await readClassedLines(
    db,
    restaurantId,
    papers.map((p) => p.id),
  );
  await laySnapshotKinds(db, papers as unknown as Array<{ id: string; extracted?: unknown }>, linesByPaper);
  return {
    ...purchasesByCategory(papers, linesByPaper),
    papersLeftOut: [...leftOut.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([docType, count]) => ({ docType, count })),
    from,
    to,
    papersWithoutDate,
  };
}

/**
 * Gives each line its lineKind (invariant 8): the papers' intake snapshots
 * with their kind corrections laid over. Corrections are read by paper id
 * (the ids are this house's papers already); `lineKindsOf` keeps only the
 * `lines[n].lineKind` paths.
 */
export async function laySnapshotKinds(
  db: Client,
  papers: Array<{ id: string; extracted?: unknown }>,
  linesByPaper: Map<string, LineIn[]>,
): Promise<void> {
  const ids = papers.filter((p) => (linesByPaper.get(p.id) ?? []).length).map((p) => p.id);
  const corr = new Map<string, Array<{ revision: number; kind: string | null; field_path: string; after: unknown }>>();
  for (const part of chunks(ids)) {
    const rows = await pagedAll(
      () =>
        db
          .from("document_corrections")
          .select("id, document_id, revision, kind, field_path, after")
          .in("document_id", part)
          .order("id", { ascending: true }),
      "The papers' line-kind corrections",
    );
    for (const c of rows) {
      const list = corr.get(c.document_id as string) ?? [];
      list.push(c as unknown as { revision: number; kind: string | null; field_path: string; after: unknown });
      corr.set(c.document_id as string, list);
    }
  }
  for (const p of papers) {
    const lines = linesByPaper.get(p.id);
    if (!lines?.length) continue;
    const kinds = lineKindsOf(
      p.extracted,
      lines.map((l) => Number(l.line_no ?? 0)),
      corr.get(p.id) ?? [],
    );
    for (const l of lines) l.kind = kinds.get(Number(l.line_no ?? 0)) ?? null;
  }
}

/**
 * The lines of these papers, each with the class of the good it is linked to.
 * Lines, goods and papers are all read with this house's restaurant_id; a
 * link to a good another house holds reads as no link.
 */
export async function readClassedLines(
  db: Client,
  restaurantId: string,
  paperIds: string[],
): Promise<Map<string, LineIn[]>> {
  const lines: Record<string, unknown>[] = [];
  for (const ids of chunks(paperIds)) {
    lines.push(
      ...(await pagedAll(
        () =>
          db
            .from("procurement_document_lines")
            .select("*")
            .eq("restaurant_id", restaurantId)
            .in("document_id", ids)
            .order("id", { ascending: true }),
        "The papers' lines",
      )),
    );
  }
  const goodIds = [
    ...new Set(lines.map((l) => l.inventory_id as string | null).filter(Boolean)),
  ] as string[];
  const goods = new Map<string, { kind: string | null; beverage_id: string | null }>();
  for (const ids of chunks(goodIds)) {
    const rows = await pagedAll(
      () =>
        db
          .from("restaurant_inventory")
          .select("id, kind, beverage_id")
          .eq("restaurant_id", restaurantId)
          .in("id", ids)
          .order("id", { ascending: true }),
      "The goods the lines are linked to",
    );
    for (const g of rows)
      goods.set(g.id as string, {
        kind: (g.kind as string | null) ?? null,
        beverage_id: (g.beverage_id as string | null) ?? null,
      });
  }
  const bevIds = [
    ...new Set(
      [...goods.values()]
        .filter((g) => (g.kind ?? "other") === "other" && g.beverage_id)
        .map((g) => g.beverage_id as string),
    ),
  ];
  const bevType = new Map<string, string | null>();
  for (const ids of chunks(bevIds)) {
    // the shared catalogue: no house column, read only for goods of this house
    const rows = await pagedAll(
      () =>
        db
          .from("beverages")
          .select("id, beverage_type")
          .in("id", ids)
          .order("id", { ascending: true }),
      "The catalogue kinds",
    );
    for (const b of rows) bevType.set(b.id as string, (b.beverage_type as string | null) ?? null);
  }
  const linesByPaper = new Map<string, LineIn[]>();
  for (const l of lines) {
    const g = l.inventory_id ? goods.get(l.inventory_id as string) : undefined;
    // a link to a good this house does not hold reads as no link
    const cls = g
      ? classOf(g.kind, g.beverage_id ? bevType.get(g.beverage_id) : null)
      : null;
    const id = l.document_id as string;
    const list = linesByPaper.get(id) ?? [];
    list.push({
      document_id: id,
      line_no: (l.line_no as number | null) ?? null,
      description: (l.description as string | null) ?? null,
      line_total: l.line_total as number | null,
      deposit: l.deposit as number | null,
      vat_rate_percent: (l.vat_rate_percent as number | null | undefined) ?? null,
      cls,
    });
    linesByPaper.set(id, list);
  }
  return linesByPaper;
}
