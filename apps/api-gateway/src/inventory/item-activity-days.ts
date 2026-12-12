/**
 * A good's movements, bucketed by the HOUSE's day (r111 inventory g1).
 *
 * The activity door bucketed days by UTC (`toISOString`) and the heat hours by
 * the server's clock (`getHours`), so an Antalya sale at 01:30 landed on the
 * day before and a 23:00 pour was drawn at 20:00. Every day and hour here is
 * read in `restaurants.timezone` with Intl. A house whose zone is not set, or
 * not a zone this platform knows, is REFUSED in words: a UTC guess would draw
 * the right bars on the wrong days and nobody could tell.
 *
 * `days30` splits what left the shelf by cause, so a good's Usage card can say
 * sold apart from written off, given away and count corrections:
 *   sale out / void back (saleMove)     -> sold   (a void nets on ITS day, so a day
 *                                          may go negative; never clamped)
 *   a positive 'sale' row               -> other  (no writer makes one; not a void)
 *   waste                               -> wasted
 *   comp                                -> given
 *   adjustment, correction, reconciliation -> short (negative) / over (positive)
 *   purchase, return out (negative), transfer, initial -> not on the out chart
 *   anything else                       -> other, and its type is named
 * A day is keyed on `transaction_date` (when the movement happened, e.g. a POS
 * sale dated by its check), falling back to `created_at`.
 */
import { UnprocessableEntityException } from "@nestjs/common";
import { resolveZone } from "../calendar/zoned-time";

export type LedgerRow = {
  quantity_change?: unknown;
  transaction_type?: unknown;
  transaction_date?: string | null;
  created_at?: string | null;
  /** Read only by splitBySource: the recipe draw's cocktail_id / recipe_version_id and a void's sale_key. */
  metadata?: unknown;
  /** Read only by splitBySource: a whole-bottle POS sale keeps its sale key HERE, with no metadata. */
  idempotency_key?: string | null;
};

export type DayBar = {
  date: string;
  sold: number;
  wasted: number;
  given: number;
  short: number;
  over: number;
  other: number;
};

type Cause = Exclude<keyof DayBar, "date">;

const OFF_CHART = new Set(["purchase", "return", "transfer", "initial"]);
const COUNT_FIX = new Set(["adjustment", "correction", "reconciliation"]);

/**
 * THE sold-less-voids rule (r114 inventory-6, DD-r114-53). Every reader of a
 * good's sales from the ledger nets with THIS, so the Usage card's figure, its
 * bars and Where it went cannot disagree on which rows are sold or voided:
 *   'sale'   with quantity_change < 0  -> a sale  (stock out)
 *   'return' with quantity_change > 0  -> a void  (stock back), whatever its
 *                                         source; its metadata.sale_key only
 *                                         says WHICH sale it undoes
 *   anything else                      -> neither
 * It is the rule the Usage card's own figure already uses:
 * inventory_analytics.sold_30d = out_30d - back_30d
 * (20270802100000_days_of_stock_from_real_use.sql:81-84), which is also the
 * pace behind days of cover and reorder. Every void writer on main writes
 * exactly this row ('return', source 'pos', +qty, {sale_key}: 20271020120000
 * :127/:159, 20290406100700:101/:153). A positive 'sale' row (an old void form
 * no writer makes) is NOT a void here, as it is not in sold_30d.
 */
export function saleMove(type: string, qty: number): "sale" | "void" | null {
  if (type === "sale" && qty < 0) return "sale";
  if (type === "return" && qty > 0) return "void";
  return null;
}

/** Which bar a movement belongs to, or null when it is not on the out chart. */
export function causeOf(type: string, qty: number): Cause | null {
  if (saleMove(type, qty)) return "sold";
  if (type === "sale") return "other";
  if (type === "waste") return "wasted";
  if (type === "comp") return "given";
  if (COUNT_FIX.has(type)) return qty < 0 ? "short" : "over";
  if (OFF_CHART.has(type)) return null;
  return "other";
}

/** The house's zone, or a refusal in words. Never UTC by default. */
export function houseZoneOrRefuse(zone: unknown): string {
  const name = resolveZone(typeof zone === "string" ? zone : null);
  if (name) return name;
  const said =
    typeof zone === "string" && zone.trim()
      ? `"${zone.trim()}" is not a time zone this server knows`
      : "this house has no time zone set";
  // 422, not a bare Error: a house with no zone is a setting to fix, not a server fault, and the card reads the message.
  throw new UnprocessableEntityException(
    `The days of this good's movements cannot be drawn: ${said}. A day is the house's own day, so it is not guessed as UTC; set the house's time zone in Settings.`,
  );
}

/** When the movement happened: transaction_date, else created_at; null when neither reads. */
export function rowInstant(row: LedgerRow): Date | null {
  for (const v of [row.transaction_date, row.created_at]) {
    if (typeof v !== "string" || !v) continue;
    const d = new Date(v);
    if (Number.isFinite(d.getTime())) return d;
  }
  return null;
}

const DOW: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** Reads an instant as the house's calendar date ("2026-11-21"), weekday (Mon=0) and hour (0-23). */
export function houseClock(timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  });
  return (d: Date) => {
    const p: Record<string, string> = {};
    for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
    return {
      date: `${p.year}-${p.month}-${p.day}`,
      dow: DOW[p.weekday] ?? 0,
      hour: Number(p.hour) % 24,
    };
  };
}

/** The last n house dates ending today, oldest first, by calendar arithmetic (DST cannot skip or repeat a day). */
export function lastHouseDays(today: string, n: number): string[] {
  const [y, m, d] = today.split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--)
    out.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10));
  return out;
}

/**
 * Reads the ledger newest first, a page at a time, until a short page.
 * `truncated` is true when the page cap stopped it before the end.
 */
export async function readLedgerPages<T>(
  fetchPage: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
  maxPages = 50,
): Promise<{ rows: T[]; truncated: boolean; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await fetchPage(page * pageSize, page * pageSize + pageSize - 1);
    if (error) return { rows, truncated: false, error };
    const got = data ?? [];
    rows.push(...got);
    if (got.length < pageSize) return { rows, truncated: false, error: null };
    if (page + 1 >= maxPages) return { rows, truncated: true, error: null };
  }
}

export type BucketedActivity = {
  daily: Array<{ date: string; out: number; in: number }>;
  heat: number[][];
  totalOut28d: number;
  totalIn28d: number;
  days30: DayBar[];
  /** Movement types seen in the 30 days that were drawn as "other". */
  otherTypes: string[];
};

const DAY_MS = 24 * 3600 * 1000;

/**
 * Buckets ledger rows in the house's zone. `daily`, `heat` and the 28-day
 * totals keep their old meaning (sign is the classifier) so the legacy row
 * expansion reads them unchanged; only their days and hours move to the house.
 */
export function bucketActivity(rows: LedgerRow[], timeZone: string, now: Date): BucketedActivity {
  const clock = houseClock(timeZone);
  const today = clock(now).date;
  const keys30 = lastHouseDays(today, 30);
  const keys14 = new Set(keys30.slice(-14));
  const bars = new Map<string, DayBar>(
    keys30.map((date) => [date, { date, sold: 0, wasted: 0, given: 0, short: 0, over: 0, other: 0 }]),
  );
  const outMap = new Map<string, number>();
  const inMap = new Map<string, number>();
  const heat: number[][] = Array.from({ length: 7 }, () => Array(8).fill(0));
  const since28 = now.getTime() - 28 * DAY_MS;
  const otherTypes = new Set<string>();
  let totalOut = 0;
  let totalIn = 0;

  for (const row of rows) {
    const qty = Number(row.quantity_change ?? 0);
    if (!Number.isFinite(qty) || qty === 0) continue;
    const ts = rowInstant(row);
    if (!ts) continue;
    const type = String(row.transaction_type || "").toLowerCase();
    const at = clock(ts);

    const bar = bars.get(at.date);
    if (bar) {
      const cause = causeOf(type, qty);
      if (cause === "over") bar.over += qty;
      else if (cause) bar[cause] -= qty;
      if (cause === "other") otherTypes.add(type || "(no type)");
    }

    // The old door's series, unchanged in meaning (sign is the classifier;
    // the type list stays for writers that record a positive depletion).
    const isOut = qty < 0 || ["sale", "pour", "glass_pour"].includes(type);
    const magnitude = Math.abs(qty);
    const in28 = ts.getTime() >= since28;
    if (isOut) {
      if (in28) totalOut += magnitude;
      if (keys14.has(at.date)) outMap.set(at.date, (outMap.get(at.date) ?? 0) + magnitude);
      const slot = at.hour - 16;
      if (in28 && slot >= 0 && slot < 8) heat[at.dow][slot] += magnitude;
    } else {
      if (in28) totalIn += magnitude;
      if (keys14.has(at.date)) inMap.set(at.date, (inMap.get(at.date) ?? 0) + magnitude);
    }
  }

  return {
    daily: [...keys14].map((date) => ({ date, out: outMap.get(date) ?? 0, in: inMap.get(date) ?? 0 })),
    heat,
    totalOut28d: totalOut,
    totalIn28d: totalIn,
    days30: keys30.map((k) => bars.get(k)!),
    otherTypes: [...otherTypes].sort(),
  };
}

/* ── Where it went (r113 inventory g1) ─────────────────────────────────────
 * The same 30 house days, split by WHAT took the stock rather than by day.
 *   sale row with metadata.cocktail_id        -> that drink   (record_recipe_draw's
 *                                                via 'book' branch, 20271020110000:191)
 *   sale row with recipe_version_id, no drink  -> a dish's recipe (none on main
 *                                                yet; never "sold as itself")
 *   sale row written by record_glass_pour      -> poured: {pours, pour_ml, bottles_opened}
 *                                                and NO cocktail_id or key
 *                                                (20290406101000:155). A bottle opened by
 *                                                pours has no single drink, so it is never
 *                                                "sold as itself"; the drinks that drew its
 *                                                ml come from recipe_draws (pouredBy).
 *   any other sale row (out)                   -> sold as itself at the till
 *   a positive sale row                        -> other (not a void: saleMove)
 *   waste / comp / count fixes / other types   -> written off / given / short / over / other
 *   a void (saleMove: a positive 'return')     -> nets the group of the sale row
 *                                                carrying that key (metadata.sale_key, else
 *                                                the idempotency_key a whole-bottle POS sale
 *                                                keeps); a pour void (bottles_folded /
 *                                                bottles_restored) nets poured, since a pour
 *                                                sale row carries no key; a void with no key,
 *                                                or no sale in the window, goes to its own
 *                                                group, never dropped
 *   a return out (negative)                    -> nothing (to the vendor)
 * Every qty is what LEFT the shelf, so found over is negative and a void gives
 * back. INVARIANT: total = sum of groups (withheld when the read was truncated), and the sale groups
 * (drink, dish, poured, till, void_before_window) sum to sold less voids by
 * saleMove, the same figure as the days30 sold bars and inventory_analytics.sold_30d. Ledger
 * quantity, not recipe_draws.exact_micro, so the split adds up to the bars.
 */
export type SourceKind = "drink" | "dish" | "poured" | "till" | "void_before_window" | "wasted" | "given" | "short" | "over" | "other";
export type SourceGroup = { kind: SourceKind; cocktailId?: string; qty: number };
/** `total` is null when the read was cut short: the oldest movements are missing, so no sum is claimed. */
export type SourceSplit = { total: number | null; groups: SourceGroup[]; truncated: boolean };

/** A recipe_draws row of a good drawn in ml (via 'pour'), as the door reads it. */
export type PourDraw = { cocktail_id?: string | null; units?: unknown; units_returned?: unknown };
/** What drinks drew the ml of a poured good. No cocktailId = a dish's recipe. ml is net of voids. */
export type PouredBy = { cocktailId?: string; ml: number };

/** The ml each drink drew through pours, net of what its voids gave back; a dish's recipes share one line. */
export function pouredBy(draws: PourDraw[]): PouredBy[] {
  const by = new Map<string, PouredBy>();
  for (const d of draws) {
    const ml = Number(d.units ?? 0) - Number(d.units_returned ?? 0);
    if (!Number.isFinite(ml)) continue;
    const id = textOf(d.cocktail_id);
    const cur = by.get(id ?? "") ?? (id ? { cocktailId: id, ml: 0 } : { ml: 0 });
    cur.ml += ml;
    by.set(id ?? "", cur);
  }
  return [...by.values()].filter((g) => g.ml !== 0).sort((a, b) => b.ml - a.ml || (a.cocktailId ?? "").localeCompare(b.cocktailId ?? ""));
}

const metaOf = (row: LedgerRow): Record<string, unknown> =>
  row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {};
const textOf = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const KIND_ORDER: SourceKind[] = ["drink", "dish", "poured", "till", "void_before_window", "wasted", "given", "short", "over", "other"];

export function splitBySource(rows: LedgerRow[], timeZone: string, now: Date, truncated = false): SourceSplit {
  const clock = houseClock(timeZone);
  const window = new Set(lastHouseDays(clock(now).date, 30));
  const groups = new Map<string, SourceGroup>();
  const add = (key: string, g: Omit<SourceGroup, "qty">, out: number) => {
    const cur = groups.get(key) ?? { ...g, qty: 0 };
    cur.qty += out;
    groups.set(key, cur);
  };
  const saleGroup = (meta: Record<string, unknown>): [string, Omit<SourceGroup, "qty">] => {
    const drink = textOf(meta.cocktail_id);
    if (drink) return [`drink:${drink}`, { kind: "drink", cocktailId: drink }];
    if (textOf(meta.recipe_version_id)) return ["dish", { kind: "dish" }];
    if (meta.bottles_opened !== undefined) return ["poured", { kind: "poured" }];
    return ["till", { kind: "till" }];
  };

  const inWindow: Array<{ row: LedgerRow; qty: number; type: string; meta: Record<string, unknown> }> = [];
  // Which group a sale key's sale went to, over the window's sale rows only:
  // a void whose sale is older than the 30 days has nothing here to net.
  const byKey = new Map<string, [string, Omit<SourceGroup, "qty">]>();
  for (const row of rows) {
    const qty = Number(row.quantity_change ?? 0);
    if (!Number.isFinite(qty) || qty === 0) continue;
    const ts = rowInstant(row);
    if (!ts || !window.has(clock(ts).date)) continue;
    const type = String(row.transaction_type || "").toLowerCase();
    const meta = metaOf(row);
    inWindow.push({ row, qty, type, meta });
    const key = textOf(meta.sale_key) ?? textOf(row.idempotency_key);
    if (saleMove(type, qty) === "sale" && key && !byKey.has(key)) byKey.set(key, saleGroup(meta));
  }

  for (const { qty, type, meta } of inWindow) {
    const out = -qty;
    const move = saleMove(type, qty);
    if (move === "sale") {
      const [k, g] = saleGroup(meta);
      add(k, g, out);
    } else if (move === "void") {
      // A void with no key, or whose sale is not in the window, is its own
      // group: never dropped, never another drink's.
      const key = textOf(meta.sale_key);
      const sale = key ? byKey.get(key) : undefined;
      if (sale) add(sale[0], sale[1], out);
      else if (meta.bottles_folded !== undefined || meta.bottles_restored !== undefined) add("poured", { kind: "poured" }, out);
      else add("void_before_window", { kind: "void_before_window" }, out);
    } else if (type === "return") {
      continue; // a return out to the vendor: not a void, not on the chart
    } else {
      const cause = causeOf(type, qty);
      if (cause && cause !== "sold") add(cause, { kind: cause }, out);
    }
  }

  const list = [...groups.values()]
    .filter((g) => g.qty !== 0)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.qty - a.qty || (a.cocktailId ?? "").localeCompare(b.cocktailId ?? ""));
  return { total: truncated ? null : list.reduce((n, g) => n + g.qty, 0), groups: list, truncated };
}
