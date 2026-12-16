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
 *   sale                                -> sold   (a void is a positive sale
 *                                          row and nets on ITS day; sold may go
 *                                          negative and is never clamped)
 *   waste                               -> wasted
 *   comp                                -> given
 *   adjustment, correction, reconciliation -> short (negative) / over (positive)
 *   purchase, return, transfer, initial -> not on the out chart
 *   anything else                       -> other, and its type is named
 * `closing` is the good's live stock when the house day ended: stock now, rolled
 * back through the live movements dated after that day. Never a row's own
 * `quantity_after`: a transfer's is one location's count, and a late-booked sale
 * carries the count of the day it was typed in. Null = not known (the stock was
 * not read, or the ledger rolls back below zero, so it does not explain the shelf).
 * A day is keyed on `transaction_date` (when the movement happened, e.g. a POS
 * sale dated by its check), falling back to `created_at`.
 */
import { resolveZone } from "../calendar/zoned-time";

export type LedgerRow = {
  quantity_change?: unknown;
  transaction_type?: unknown;
  transaction_date?: string | null;
  created_at?: string | null;
  /** 'live' (the column's default) or 'shadow'; only live stock is on the shelf. */
  stock_type?: string | null;
};

/** The columns a good's days are cut from, so both doors that cut them read the same. */
export const LEDGER_DAY_COLUMNS = "quantity_change, transaction_type, transaction_date, created_at, stock_type";

export type DayBar = {
  date: string;
  sold: number;
  wasted: number;
  given: number;
  short: number;
  over: number;
  other: number;
  /** Live stock when the day ended (today: now); null when it is not known. */
  closing: number | null;
};

type Cause = Exclude<keyof DayBar, "date" | "closing">;

const OFF_CHART = new Set(["purchase", "return", "transfer", "initial"]);
const COUNT_FIX = new Set(["adjustment", "correction", "reconciliation"]);

/** Which bar a movement belongs to, or null when it is not on the out chart. */
export function causeOf(type: string, qty: number): Cause | null {
  if (type === "sale") return "sold";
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
  throw new Error(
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
 * `stockNow` is the good's live stock, read BEFORE the rows (a sale landing
 * between the two then rolls back high, never to a false empty shelf); null
 * when it was not read or the rows are cut short.
 */
export function bucketActivity(
  rows: LedgerRow[],
  timeZone: string,
  now: Date,
  stockNow: number | null = null,
): BucketedActivity {
  const clock = houseClock(timeZone);
  const today = clock(now).date;
  const keys30 = lastHouseDays(today, 30);
  const keys14 = new Set(keys30.slice(-14));
  const bars = new Map<string, DayBar>(
    keys30.map((date) => [date, { date, sold: 0, wasted: 0, given: 0, short: 0, over: 0, other: 0, closing: null }]),
  );
  const outMap = new Map<string, number>();
  const inMap = new Map<string, number>();
  const heat: number[][] = Array.from({ length: 7 }, () => Array(8).fill(0));
  const since28 = now.getTime() - 28 * DAY_MS;
  const otherTypes = new Set<string>();
  const liveMoved = new Map<string, number>();
  let totalOut = 0;
  let totalIn = 0;

  for (const row of rows) {
    const qty = Number(row.quantity_change ?? 0);
    if (!Number.isFinite(qty) || qty === 0) continue;
    const ts = rowInstant(row);
    if (!ts) continue;
    const type = String(row.transaction_type || "").toLowerCase();
    const at = clock(ts);

    if ((row.stock_type ?? "live") === "live") liveMoved.set(at.date, (liveMoved.get(at.date) ?? 0) + qty);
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

  if (stockNow !== null) {
    let stock = stockNow;
    for (const key of [...keys30].reverse()) {
      bars.get(key)!.closing = stock < 0 ? null : stock;
      stock -= liveMoved.get(key) ?? 0;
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
