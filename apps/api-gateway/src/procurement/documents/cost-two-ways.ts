/**
 * r114 invoices-r114-3 (DD-r113-35, DD-r114-36): a closed month's cost of goods
 * read two ways, with the difference named. Read-only: no figure is stored.
 *
 *   till  = the cost of goods kept at close (cost_of_goods_by_month: the sales
 *           cost kept when the month closed, plus corrections posted into it).
 *   books = opening count + the month's purchases - closing count.
 *           A count is period_stock_snapshots, taken by close_cost_period AT
 *           CLOSE, not at month end. The opening count is the previous month's
 *           close; the closing count is this month's.
 *   difference = books - till.
 *
 * The session's calls (recorded in BUILD-invoices-fix-r114.md):
 * - The counts are said to be taken at close, with the moment, and the sales
 *   that fell between a month edge and a count are costed and named: sales after
 *   month end and before this count raise the books figure; sales after month
 *   start and before the opening count lower it. Goods received in those gaps are
 *   named, not costed: the door books no cost (#861), so they cannot be priced
 *   at the moment of the count. Rejected: rebuilding month-end stock from the
 *   ledger (not derivable, the r111 g3 brief's own rejection).
 * - Purchases are the verified invoices and credit memos dated in the month,
 *   by the one purchases reader (readPurchasesByCategory: classes, so deposits
 *   are out and credits negative), in the house's currency only. Rejected:
 *   dating by verification. The purchases card already dates by the paper, and
 *   a second rule would make two "purchases in October" disagree.
 * - A sale with no cost reads "no cost", never 0. The till figure is given as
 *   what it holds, the count of sales it leaves out is said, and the difference
 *   is withheld. The same holds for a count with unpriced units, a month with
 *   no opening count, and a paper in another money or none.
 * - Money is summed in six-place integers (BigInt) and rounded to cents once.
 */
import { readPurchasesByCategory } from "./purchases-by-category";

const PAGE = 1000;
type Client = { from: (t: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };

export class TwoWaysError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** A numeric(14,6) (string or number) as an integer count of millionths; null stays null. */
export function toMicro(x: number | string | null | undefined): bigint | null {
  if (x == null || x === "") return null;
  const s = typeof x === "number" ? (Number.isFinite(x) ? x.toFixed(6) : "") : String(x).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const v = BigInt(m[2]) * 1_000_000n + BigInt((m[3] ?? "").padEnd(6, "0").slice(0, 6));
  return m[1] === "-" ? -v : v;
}

/** Millionths to cents, half away from zero, once: the rule sixPlacesToCents keeps. */
export function microToCents(v: bigint): string {
  const neg = v < 0n;
  const c = ((neg ? -v : v) + 5_000n) / 10_000n;
  const body = `${c / 100n}.${(c % 100n).toString().padStart(2, "0")}`;
  return neg && c !== 0n ? `-${body}` : body;
}
function microText(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  return `${neg ? "-" : ""}${a / 1_000_000n}.${(a % 1_000_000n).toString().padStart(6, "0")}`;
}

export interface Count {
  /** When the count was taken: the close of the month it ends. */
  countedAt: string;
  /** Σ value of the priced rows, in millionths; unpriced units are in unpricedQty, never valued at 0. */
  value: bigint;
  unpricedQty: bigint;
  goods: number;
  /** Goods in the count that are not wines (master_wine_id null, #3036). */
  goodsNotWine: number;
}

export interface GapSales {
  cost: bigint;
  noCost: number;
}

export interface TwoWaysIn {
  month: string;
  timeZone: string;
  houseCurrency: string | null;
  monthEndsAt: string;
  monthStartsAt: string;
  opening: Count | null;
  closing: Count;
  till: { salesCost: bigint; adjustments: bigint; costOfGoods: bigint; salesNoCost: number; corrections: number };
  /** Purchases in the house currency, cents (Σ classes: deposits out, credits negative). */
  purchasesCents: number | null;
  purchasePapers: number;
  papersOtherMoney: { currency: string; papers: number }[];
  papersWithoutCurrency: number;
  taxPrintedCents: number;
  afterEnd: GapSales;
  beforeOpening: GapSales | null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function whenSaid(iso: string, timeZone: string): string {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${v("day")} ${v("month")} ${v("year")} ${v("hour")}:${v("minute")}`;
}

export function gapSaid(fromIso: string, toIso: string): string {
  const h = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 3_600_000));
  if (h < 48) return plural(h, "hour", "hours");
  return plural(Math.round(h / 24), "day", "days");
}

/** The two figures, the difference and its named causes. Pure. */
export function costTwoWays(i: TwoWaysIn) {
  const withheld: string[] = [];
  const causes: string[] = [];
  const tillCents = microToCents(i.till.costOfGoods);

  if (i.till.salesNoCost > 0)
    withheld.push(
      `${plural(i.till.salesNoCost, "sale has", "sales have")} no cost, so the till's figure leaves ${i.till.salesNoCost === 1 ? "it" : "them"} out; no cost is not 0.`,
    );
  if (!i.opening)
    withheld.push(`There is no count from the start of ${i.month}: the month before it was never closed, so the books way has no opening stock.`);
  for (const c of [i.opening, i.closing])
    if (c && c.unpricedQty > 0n)
      withheld.push(`The count taken ${whenSaid(c.countedAt, i.timeZone)} holds ${microText(c.unpricedQty).replace(/\.?0+$/, "")} units with no cost, so its value is not whole.`);
  if (!i.houseCurrency) withheld.push("The house states no currency, so no paper's money can be added to its stock.");
  for (const o of i.papersOtherMoney)
    withheld.push(`${plural(o.papers, "paper", "papers")} dated in ${i.month} ${o.papers === 1 ? "is" : "are"} in ${o.currency}, not ${i.houseCurrency ?? "the house's money"}; two currencies are never added.`);
  if (i.papersWithoutCurrency > 0)
    withheld.push(`${plural(i.papersWithoutCurrency, "paper states", "papers state")} no currency, so ${i.papersWithoutCurrency === 1 ? "it is" : "they are"} added to nothing.`);

  const booksMicro =
    i.opening && i.purchasesCents != null && i.houseCurrency && !i.papersOtherMoney.length && !i.papersWithoutCurrency
      ? i.opening.value + BigInt(i.purchasesCents) * 10_000n - i.closing.value
      : null;
  const booksWhole = booksMicro != null && !(i.opening && i.opening.unpricedQty > 0n) && i.closing.unpricedQty === 0n;
  const differenceCents =
    booksMicro != null && booksWhole && i.till.salesNoCost === 0 ? microToCents(booksMicro - i.till.costOfGoods) : null;

  // The named causes, in money where the money is known.
  causes.push(
    `Stock is counted when a month is closed, not at its end. ${i.month}'s closing count was taken ${whenSaid(i.closing.countedAt, i.timeZone)}, ${gapSaid(i.monthEndsAt, i.closing.countedAt)} after the month ended.`,
  );
  causes.push(
    i.afterEnd.cost === 0n && i.afterEnd.noCost === 0
      ? "No sale was rung between the month's end and that count."
      : `Sales rung between the month's end and that count cost ${microToCents(i.afterEnd.cost)}${i.afterEnd.noCost ? ` (and ${plural(i.afterEnd.noCost, "sale", "sales")} with no cost)` : ""}: they left the stock before it was counted, so the books way counts them in ${i.month} and the till in the month after.`,
  );
  if (i.opening && i.beforeOpening)
    causes.push(
      i.beforeOpening.cost === 0n && i.beforeOpening.noCost === 0
        ? `The opening count was taken ${whenSaid(i.opening.countedAt, i.timeZone)}, and no sale was rung in ${i.month} before it.`
        : `The opening count was taken ${whenSaid(i.opening.countedAt, i.timeZone)}. Sales rung in ${i.month} before it cost ${microToCents(i.beforeOpening.cost)}${i.beforeOpening.noCost ? ` (and ${plural(i.beforeOpening.noCost, "sale", "sales")} with no cost)` : ""}: they had left the stock before that count, so the till counts them in ${i.month} and the books way does not.`,
    );
  causes.push("Goods received between a month edge and a count are in the count but not costed here: the door books no cost when it counts.");
  if (i.taxPrintedCents !== 0)
    causes.push(`The papers printed ${microToCents(BigInt(i.taxPrintedCents) * 10_000n)} of tax, which is in the purchases figure; stock is counted at each lot's cost.`);
  if (i.till.corrections > 0)
    causes.push(`The till's figure includes ${plural(i.till.corrections, "correction", "corrections")} to closed months posted into ${i.month}.`);
  causes.push("What is left is not explained here: waste not written, over-pours and missed counts.");

  return {
    month: i.month,
    till: {
      salesCost: microToCents(i.till.salesCost),
      adjustments: microToCents(i.till.adjustments),
      costOfGoods: tillCents,
      salesNoCost: i.till.salesNoCost,
    },
    books:
      booksMicro == null
        ? null
        : {
            opening: microToCents(i.opening!.value),
            purchases: microToCents(BigInt(i.purchasesCents!) * 10_000n),
            closing: microToCents(i.closing.value),
            costOfGoods: booksWhole ? microToCents(booksMicro) : null,
            purchasePapers: i.purchasePapers,
          },
    counts: {
      opening: i.opening ? { countedAt: i.opening.countedAt, goods: i.opening.goods, goodsNotWine: i.opening.goodsNotWine } : null,
      closing: { countedAt: i.closing.countedAt, goods: i.closing.goods, goodsNotWine: i.closing.goodsNotWine },
    },
    difference: differenceCents,
    currency: i.houseCurrency,
    withheld,
    causes,
    sentence:
      differenceCents != null
        ? `${i.month}'s cost of goods is ${microToCents(booksMicro!)} by the books and ${tillCents} by the till; the books way is ${differenceCents.startsWith("-") ? `${differenceCents.slice(1)} lower` : `${differenceCents} higher`}.`
        : `${i.month}'s cost of goods is ${tillCents} by the till${i.till.salesNoCost ? ", leaving out the sales with no cost" : ""}; the difference from the books is not said, for the reasons below.`,
  };
}

/* ── the read ─────────────────────────────────────────────────────────── */

async function paged(q: () => any, what: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let at = 0; ; at += PAGE) {
    const { data, error } = await q().range(at, at + PAGE - 1);
    if (error) throw new TwoWaysError(500, `${what} could not be read (${error.message}), so the month is not read two ways.`);
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if ((data ?? []).length < PAGE) return out;
  }
}

async function readCount(db: Client, rid: string, periodEnd: string, countedAt: string): Promise<Count> {
  const rows = await paged(
    () =>
      db
        .from("period_stock_snapshots")
        .select("id, master_wine_id, value, unpriced_qty")
        .eq("restaurant_id", rid)
        .eq("period_end", periodEnd)
        .order("id", { ascending: true }),
    "The stock count",
  );
  let value = 0n;
  let unpriced = 0n;
  for (const r of rows) {
    value += toMicro(r.value as string | null) ?? 0n;
    unpriced += toMicro(r.unpriced_qty as string | null) ?? 0n;
  }
  return { countedAt, value, unpricedQty: unpriced, goods: rows.length, goodsNotWine: rows.filter((r) => r.master_wine_id == null).length };
}

async function readSales(db: Client, rid: string, from: string, to: string): Promise<GapSales> {
  if (Date.parse(to) <= Date.parse(from)) return { cost: 0n, noCost: 0 };
  const rows = await paged(
    () =>
      db
        .from("wine_consumption_log")
        .select("id, cost_at_sale, quantity")
        .eq("restaurant_id", rid)
        .gte("recorded_at", from)
        .lt("recorded_at", to)
        .order("id", { ascending: true }),
    "The sales between a month edge and a count",
  );
  let cost = 0n;
  let noCost = 0;
  for (const r of rows) {
    const c = toMicro(r.cost_at_sale as string | null);
    if (c == null) {
      if (Number(r.quantity ?? 0) > 0) noCost += 1;
    } else cost += c;
  }
  return { cost, noCost };
}

const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

export async function readCostTwoWays(db: Client, rid: string, month: string, previous: string) {
  const { data: house, error: houseErr } = await db.from("restaurants").select("timezone, currency").eq("id", rid).maybeSingle();
  if (houseErr) throw new TwoWaysError(500, `The house could not be read (${houseErr.message}), so the month is not read two ways.`);
  const timeZone = String((house as { timezone?: string | null } | null)?.timezone ?? "").trim();
  const houseCurrency = String((house as { currency?: string | null } | null)?.currency ?? "").trim().toUpperCase() || null;

  const periods = await paged(
    () =>
      db
        .from("cost_periods")
        .select("period_start, starts_at, ends_at, closed_at")
        .eq("restaurant_id", rid)
        .is("reopened_at", null)
        .in("period_start", [`${previous}-01`, `${month}-01`])
        .order("period_start", { ascending: true }),
    "The closed months",
  );
  const cur = periods.find((p) => String(p.period_start).startsWith(month));
  const prev = periods.find((p) => String(p.period_start).startsWith(previous));
  if (!cur)
    throw new TwoWaysError(409, `${month} is not closed. A month is read two ways once it is closed, because its stock is counted at close.`);

  const { data: rows, error } = await db.rpc("cost_of_goods_by_month", {
    p_restaurant_id: rid,
    p_from: `${month}-01`,
    p_to: `${month}-01`,
  });
  if (error) throw new TwoWaysError(500, `The till's cost of goods could not be read (${error.message}).`);
  const t = ((rows ?? []) as Record<string, unknown>[])[0] ?? {};

  const closing = await readCount(db, rid, lastDay(month), String(cur.closed_at));
  const opening = prev ? await readCount(db, rid, lastDay(previous), String(prev.closed_at)) : null;
  const afterEnd = await readSales(db, rid, String(cur.ends_at), String(cur.closed_at));
  const beforeOpening = prev ? await readSales(db, rid, String(cur.starts_at), String(prev.closed_at)) : null;

  let p;
  try {
    p = await readPurchasesByCategory(db, rid, `${month}-01`, lastDay(month));
  } catch (e) {
    throw new TwoWaysError(500, `${(e as Error).message}, so the month is not read two ways.`);
  }
  const mine = houseCurrency ? p.currencies.find((c) => c.currency === houseCurrency) : undefined;
  const sumClasses = (c: { classes: Record<string, number> }) => Object.values(c.classes).reduce((a, b) => a + b, 0);

  return costTwoWays({
    month,
    timeZone,
    houseCurrency,
    monthStartsAt: String(cur.starts_at),
    monthEndsAt: String(cur.ends_at),
    opening,
    closing,
    till: {
      salesCost: toMicro(t.sales_cost as string | null) ?? 0n,
      adjustments: toMicro(t.adjustments as string | null) ?? 0n,
      costOfGoods: toMicro(t.cost_of_goods as string | null) ?? 0n,
      salesNoCost: Number(t.sales_uncosted ?? 0),
      corrections: Number(t.corrections ?? 0),
    },
    purchasesCents: mine ? sumClasses(mine) : houseCurrency ? 0 : null,
    purchasePapers: mine?.papers ?? 0,
    papersOtherMoney: p.currencies.filter((c) => c.currency !== houseCurrency).map((c) => ({ currency: c.currency, papers: c.papers })),
    papersWithoutCurrency: p.papersWithoutCurrency,
    taxPrintedCents: mine?.taxPrinted ?? 0,
    afterEnd,
    beforeOpening,
  });
}
