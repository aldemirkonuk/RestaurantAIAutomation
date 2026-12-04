/**
 * r111 invoices-r111-g4, the read: verified lines in a window, fed to the pure
 * `priceMovers` (MarginEdge "Impact $"), answered in exact decimal money.
 *
 * Every read carries `restaurant_id` and is keyset-paged by id in pages of
 * 1000, so a busy quarter is never cut off at the row cap (a lost line would
 * be a lost part of the impact, read as "prices held").
 *
 * The per-bottle price is the PRINTED one (`perBottlePrinted`, r108 g15), the
 * same figure the per-paper price-moves answer compares, rounded once to a
 * cent per bottle to show; the impact is worked from the line's own money. A line's goods group is (good, bottle size): a 375 ml and a
 * 750 ml line of one good are never compared. A paper's tax basis is the one
 * its own figures state; a paper that does not state it is not compared.
 */
import { perBottlePrinted, type PrintedLine } from "./price-move";
import { priceMovers, type MoverLine, type TaxBasis, type MoversResult } from "./price-movers";

export const PAGE = 1000;
/** Ids per `.in()` filter: 200 uuids keep the request line well under 8 KB. */
export const IN_CHUNK = 200;
export const MAX_WINDOW_DAYS = 366;

type Res<T> = { data: T[] | null; error: { message: string } | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (t: string) => any };

export interface MoversDoc {
  id: string;
  doc_date: string | null;
  verified_at: string | null;
  currency: string | null;
  subtotal: number | string | null;
  tax: number | string | null;
  total: number | string | null;
  computed_lines_total: number | string | null;
}

export type MoversLineRow = PrintedLine & {
  id: string;
  document_id: string;
  inventory_id: string | null;
  description: string | null;
  format_ml: number | string | null;
};

export class MoversReadError extends Error {}

function cents(x: number | string | null | undefined): bigint | null {
  if (x == null || x === "") return null;
  const n = Number(x);
  return Number.isFinite(n) ? BigInt(Math.round(n * 100)) : null;
}

/**
 * The basis the paper itself states. Stated tax of 0: the lines are net, and
 * net compares with net. Tax above 0: the lines sum to the subtotal (net) or
 * to the total (gross). Tax not stated, or lines that tie to neither: unknown,
 * never guessed (an 18% "rise" between a net and a gross paper is no move).
 */
export function paperTaxBasis(d: MoversDoc): TaxBasis | null {
  const tax = cents(d.tax);
  if (tax == null || tax < 0n) return null;
  if (tax === 0n) return "exclusive";
  const lines = cents(d.computed_lines_total);
  if (lines == null) return null;
  if (cents(d.subtotal) === lines) return "exclusive";
  if (cents(d.total) === lines) return "inclusive";
  return null;
}

/** Cents per bottle from cents over milli-bottles, half away from zero, once. */
export function perBottleCents(totalCents: bigint, milliBottles: bigint): bigint {
  const n = totalCents * 1000n;
  const neg = n < 0n;
  const a = neg ? -n : n;
  const q = (2n * a + milliBottles) / (2n * milliBottles);
  return neg ? -q : q;
}

async function keyset<T extends { id: string }>(
  build: (after: string | null) => PromiseLike<Res<T>>,
  what: string,
): Promise<T[]> {
  const out: T[] = [];
  let after: string | null = null;
  for (;;) {
    const { data, error } = await build(after);
    if (error) throw new MoversReadError(`${what} could not be read, so no price change was measured: ${error.message}`);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
    after = rows[rows.length - 1].id;
  }
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

function nextDay(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

export interface MoversRead {
  result: MoversResult;
  papers: number;
  lines: number;
  /** Lines not mapped to a good: there is no good to compare them under. */
  unmapped: number;
  /** Credits whose money is not the paper's: not applied, so the printed price stands. */
  creditsNotApplied: number;
}

export async function readPriceMovers(client: Client, restaurantId: string, from: string, to: string): Promise<MoversRead> {
  // A paper's date is its delivery date; one with none is placed by when it
  // was verified (UTC day: the paper carries no house clock of its own).
  const inWindow = `and(doc_date.gte.${from},doc_date.lte.${to}),and(doc_date.is.null,verified_at.gte.${from}T00:00:00Z,verified_at.lt.${nextDay(to)}T00:00:00Z)`;
  const docs = await keyset<MoversDoc>((after) => {
    let q = client
      .from("procurement_documents")
      .select("id, doc_date, verified_at, currency, subtotal, tax, total, computed_lines_total")
      .eq("restaurant_id", restaurantId)
      .eq("status", "verified")
      .not("doc_type", "in", "(credit_memo,purchase_order,statement)")
      .or(inWindow);
    if (after) q = q.gt("id", after);
    return q.order("id", { ascending: true }).limit(PAGE);
  }, "The verified papers");

  const byDoc = new Map(docs.map((d) => [d.id, d]));
  const lines: MoversLineRow[] = [];
  for (const ids of chunks(docs.map((d) => d.id), IN_CHUNK)) {
    lines.push(
      ...(await keyset<MoversLineRow>((after) => {
        let q = client
          .from("procurement_document_lines")
          .select("id, document_id, inventory_id, description, line_total, qty, pack_size, qty_bottles, uom, format_ml")
          .eq("restaurant_id", restaurantId)
          .in("document_id", ids);
        if (after) q = q.gt("id", after);
        return q.order("id", { ascending: true }).limit(PAGE);
      }, "The papers' lines")),
    );
  }

  const mapped = lines.filter((l) => !!l.inventory_id);
  // Only a credit the supplier has actually given (state credited) changes
  // what a bottle cost; a claim still open is not money yet. And only a credit
  // for the PRICE (reason price_variance) does: a damaged, short or never-sent
  // bottle was not a cheaper bottle, and the house's own cost path moves cost
  // for price_variance alone (delivery-stock.service.ts).
  const credited = new Map<string, { cents: bigint; currency: string }[]>();
  for (const ids of chunks(mapped.map((l) => l.id), IN_CHUNK)) {
    const rows = await keyset<{ id: string; document_line_id: string; credited_amount: number | string | null; currency: string | null }>(
      (after) => {
        let q = client
          .from("procurement_credits")
          .select("id, document_line_id, credited_amount, currency")
          .eq("restaurant_id", restaurantId)
          .eq("state", "credited")
          .eq("reason", "price_variance")
          .in("document_line_id", ids);
        if (after) q = q.gt("id", after);
        return q.order("id", { ascending: true }).limit(PAGE);
      },
      "The credits on these lines",
    );
    for (const c of rows) {
      const amt = cents(c.credited_amount);
      if (amt == null || amt <= 0n) continue;
      const list = credited.get(c.document_line_id) ?? [];
      list.push({ cents: amt, currency: (c.currency ?? "").trim().toUpperCase() });
      credited.set(c.document_line_id, list);
    }
  }

  let creditsNotApplied = 0;
  const input: MoverLine[] = mapped.map((l) => {
    const d = byDoc.get(l.document_id) as MoversDoc;
    const currency = (d.currency ?? "").trim().toUpperCase() || null;
    const pb = perBottlePrinted(l);
    const fmt = l.format_ml == null || l.format_ml === "" ? "" : String(Number(l.format_ml));
    const line: MoverLine = {
      lineId: l.id,
      goodId: `${l.inventory_id}|${fmt}`,
      goodName: l.description ?? "",
      at: `${d.doc_date ?? (d.verified_at ?? "").slice(0, 10)}|${d.verified_at ?? ""}`,
      currency,
      taxBasis: paperTaxBasis(d),
      priceCents: typeof pb === "string" ? pb : perBottleCents(pb.cents, pb.milliBottles),
      milliBottles: typeof pb === "string" ? 0n : pb.milliBottles,
      // The line's own money rides along, so the impact is never worked from
      // the cent-rounded price above.
      ...(typeof pb === "string" ? {} : { totalCents: pb.cents }),
    };
    const credits = credited.get(l.id) ?? [];
    if (typeof pb !== "string" && credits.length) {
      const same = credits.filter((c) => c.currency === currency);
      creditsNotApplied += credits.length - same.length;
      const back = same.reduce((s, c) => s + c.cents, 0n);
      if (back > 0n) {
        const left = pb.cents - back;
        line.creditedPriceCents = left > 0n ? perBottleCents(left, pb.milliBottles) : 0n;
        line.creditedTotalCents = left > 0n ? left : 0n;
      }
    }
    return line;
  });

  return {
    result: priceMovers(input),
    papers: docs.length,
    lines: lines.length,
    unmapped: lines.length - mapped.length,
    creditsNotApplied,
  };
}

/** Exact decimal money from integer cents: 12345n -> "123.45", -5n -> "-0.05". */
export function centsToDecimal(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  const s = `${a / 100n}.${(a % 100n).toString().padStart(2, "0")}`;
  return neg ? `-${s}` : s;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The window in words when it is not one; null when it is. */
export function windowProblem(from?: string, to?: string): string | null {
  if (!from || !to || !ISO.test(from) || !ISO.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to)))
    return "Say the window as from=YYYY-MM-DD and to=YYYY-MM-DD, so the price changes can be measured over it.";
  if (from > to) return "The window starts after it ends, so there is nothing to measure.";
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days > MAX_WINDOW_DAYS) return `A window is at most ${MAX_WINDOW_DAYS} days; ask for a shorter one.`;
  return null;
}

/** The answer as JSON: money as exact decimal strings, never floats. */
export function serializeMovers(r: MoversRead) {
  const mover = (m: MoversResult["all"][number]) => {
    const [inventoryId, fmt] = m.goodId.split("|");
    return {
      inventoryId,
      formatMl: fmt ? Number(fmt) : null,
      name: m.goodName,
      currency: m.currency,
      taxBasis: m.taxBasis,
      first: centsToDecimal(m.firstCents),
      last: centsToDecimal(m.lastCents),
      impact: centsToDecimal(m.impactCents),
      lines: m.lines,
    };
  };
  return {
    increases: r.result.increases.map(mover),
    decreases: r.result.decreases.map(mover),
    all: r.result.all.map(mover),
    hiddenUnderThreshold: r.result.hiddenUnderThreshold,
    totals: r.result.totals.map((t) => ({ currency: t.currency, taxBasis: t.taxBasis, impact: centsToDecimal(t.impactCents) })),
    notCompared: r.result.notCompared,
    papers: r.papers,
    lines: r.lines,
    unmapped: r.unmapped,
    creditsNotApplied: r.creditsNotApplied,
  };
}
