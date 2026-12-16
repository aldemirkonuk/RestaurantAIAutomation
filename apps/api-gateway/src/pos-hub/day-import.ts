/**
 * A day's sales from the till's item-sales export (CSV), brought in as one
 * closed check per house day, so they draw stock and get cost_at_sale like any
 * till check (r112 invoices-r112-g1). For a house whose till is not wired to
 * Mudavym (ADR 0353: the first real POS is OD-64, open), this is the only way
 * table-side sales reach the shelf.
 *
 * What must always hold:
 *  - Σ drawn qty = the file's matched qty. Every row is taken or the file is
 *    refused; the check goes through `PosHubService.ingestChecks`, the one path
 *    that draws stock and writes wine_consumption_log.
 *  - A row with no net is a line with no price (null), never 0. The check's
 *    total is the file's net only when every line is priced; with one line
 *    unpriced the total is null (unknown), never the smaller sum of the rest.
 *  - No day carries both the till's own checks and an imported day. This file
 *    refuses a day with a closed till check; `ingestChecks` refuses a till
 *    check closed inside an imported day.
 *
 * Re-importing a day draws only what did not draw before. A day line's draw
 * key is the one the stock loop books it under (`stockLineKeys`,
 * pos-hub.service.ts, B15 and r57 D2): `pos:csv_import:day:<restaurant
 * id>:<date>:L:<item key>`, because each day line carries its item key as its
 * line id. The house is in it because the key is unique across every house and
 * the stock functions return a known key's row before they look at the
 * restaurant. The item key, not the line's place, count or price, names the
 * line, so a corrected price or a reordered file never draws a line twice.
 * Both apply_stock_movement and the consumption log's unique index
 * (20260824190000) take a known key as done. A re-import still keeps the
 * earlier lines where they were and adds new ones after them, refuses a file
 * that drops an earlier line, and refuses a line that drew with a different
 * count.
 */
import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { resolveZone, zonedWallClockToUtc } from "../calendar/zoned-time";
import { houseToday } from "../common/house-day";
import { HistoryReading, HistorySale, readHistoryCsv } from "./history-import";
import { PosHubService, PosIngestResult, stockLineKeys } from "./pos-hub.service";
import { CanonicalCheck, CanonicalItem } from "./pos-types";
import { salesReportCsv, salesReportTieOut, storedSalesReport } from "./sales-report";
import type { ParsedSalesReport } from "../procurement/documents/parsed-document";

export const DAY_CHECK_PREFIX = "day:";
const SOURCE = "csv_import";
/** At most this many rows or lines are named in one refusal. */
const NAMED = 5;
/** Draw keys asked of the database in one read. */
const KEY_CHUNK = 100;
/** A recipe line has one row per good it drew, at most 40, so 25 lines fit one 1000-row read. */
const RECIPE_KEY_CHUNK = 25;

export type DayImportRefusal = {
  ok: false;
  /**
   * 409: the house's own records disagree with the file (or the paper is not a
   * till report); 422: the file, the report or the house cannot be read, or the
   * report does not tie to its total; 404: the paper is not this house's.
   */
  status: 404 | 409 | 422;
  refused: string;
};

export interface DayImportDone {
  ok: true;
  days: string[];
  lines: number;
  drawn: number;
  notMatched: number;
  /** The one status line: "N lines, M drawn, K not matched to a shelf item". */
  said: string;
  /** Rows left out because their quantity is 0, said once. */
  zeroRows: number;
  /** Lines with no price, because the file had no net for them or wrote it in another money. */
  unpricedLines: number;
  ingest: PosIngestResult;
}

export type DayImportResult = DayImportDone | DayImportRefusal;

/** The line a day check carried before, as pos_checks.items stores it. */
export interface StoredDayLine {
  external_item_id: string | null;
  name: string;
  qty: number;
  /** The fields the line's draw key is built from (`saleLineKeys`). */
  line_id?: string | null;
  modifiers?: string | null;
  price?: number | null;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * What the owner reads. r114 N-3: "2 lines, 0 drawn, 0 not matched" read as
 * success when no line was a shelf item. The plain "none is a shelf item" is
 * said only when the tally proves it (every line was not stock); a line that
 * failed, waits for its pour size, or whose button is not linked yet is
 * stock, and a day that did not store has lines the tally never saw: those
 * keep the counted sentence, or say what to do.
 */
function saidOf(
  lines: number,
  drawn: number,
  notMatched: number,
  t: { notStock: number; failed: number; queued: { unmapped: number; no_sale_volume: number } },
  allStored: boolean,
): string {
  const counted = `${plural(lines, "line")}, ${drawn} drawn, ${notMatched} not matched to a shelf item`;
  if (drawn !== 0 || lines === 0 || t.failed > 0 || t.queued.no_sale_volume > 0 || !allStored) return counted;
  if (t.notStock === lines) return `${plural(lines, "line")}; none of these lines is a shelf item here, so nothing was drawn`;
  const u = t.queued.unmapped;
  if (u > 0)
    return `${plural(lines, "line")}; ${u} of them ${u === 1 ? "is" : "are"} not linked to a shelf item yet, so nothing was drawn; link ${u === 1 ? "it" : "them"} in Map POS buttons`;
  return counted;
}

/** The house's local 00:00:00 and 23:59:59 of `day`, as instants. */
export function dayWindow(day: string, zone: string): { openedAt: string; closedAt: string } {
  const start = zonedWallClockToUtc(day, "00:00", zone);
  const end = new Date(zonedWallClockToUtc(day, "23:59", zone).getTime() + 59_000);
  return { openedAt: start.toISOString(), closedAt: end.toISOString() };
}

const itemOf = (s: HistorySale): CanonicalItem => ({
  name: s.itemName,
  externalItemId: s.itemKey,
  // The item key is the line's id: one line per item per day, so its draw key
  // stays put whatever its place, count or price (r57 D2).
  lineId: s.itemKey,
  qty: s.qty,
  // Unit price; a row with no net stays unpriced (null), never 0.
  price: s.net === null ? null : s.net / s.qty,
});

/**
 * One closed check per day. Lines the day carried before keep their places,
 * so their draw keys do not move; new lines follow, in item-key order.
 * Returns a refusal when an earlier line is missing or a drawn one changed.
 */
export function buildDayChecks(
  sales: HistorySale[],
  zone: string,
  prior: Map<string, StoredDayLine[]>,
  drew: (day: string, line: StoredDayLine, lineNo: number) => boolean,
): { checks: CanonicalCheck[] } | { refused: string } {
  const byDay = new Map<string, HistorySale[]>();
  for (const s of sales) byDay.set(s.saleDate, [...(byDay.get(s.saleDate) ?? []), s]);
  const checks: CanonicalCheck[] = [];
  const dropped: string[] = [];
  const changed: string[] = [];
  for (const day of [...byDay.keys()].sort()) {
    const mine = new Map(byDay.get(day)!.map((s) => [s.itemKey, s]));
    const before = prior.get(day) ?? [];
    const items: CanonicalItem[] = [];
    before.forEach((line, lineNo) => {
      const now = line.external_item_id ? mine.get(line.external_item_id) : undefined;
      if (!now) {
        dropped.push(`${day} ${line.name}`);
        return;
      }
      if (now.qty !== Number(line.qty) && drew(day, line, lineNo)) {
        changed.push(`${day} ${line.name}: drew ${Number(line.qty)} before, this file says ${now.qty}`);
      }
      items.push(itemOf(now));
      mine.delete(now.itemKey);
    });
    for (const s of [...mine.values()].sort((a, b) => (a.itemKey < b.itemKey ? -1 : 1))) {
      items.push(itemOf(s));
    }
    // The day's money is known only when every line carries a price. A sum of
    // the priced lines alone would read as the whole day to anything that adds
    // pos_checks.total: an unknown turned into a smaller known number.
    // `unpricedLines` in the result says how many lines were left unpriced.
    const net = items.every((i) => i.price !== null)
      ? Math.round(byDay.get(day)!.reduce((t, s) => t + (s.net ?? 0), 0) * 100) / 100
      : null;
    const w = dayWindow(day, zone);
    checks.push({
      externalCheckId: `${DAY_CHECK_PREFIX}${day}`,
      openedAt: w.openedAt,
      closedAt: w.closedAt,
      subtotal: net,
      total: net,
      items,
      raw: { dayImport: true, day },
    });
  }
  if (changed.length) {
    return {
      refused: `A line already drew a different count: ${changed.slice(0, NAMED).join("; ")}${changed.length > NAMED ? `; and ${changed.length - NAMED} more` : ""}. A drawn line is never drawn again with another count; correct the stock count instead.`,
    };
  }
  if (dropped.length) {
    return {
      refused: `The earlier import of this day had lines this file does not: ${dropped.slice(0, NAMED).join("; ")}${dropped.length > NAMED ? `; and ${dropped.length - NAMED} more` : ""}. Bring the whole day's export again.`,
    };
  }
  return { checks };
}

/** The refusal for a reading the day import cannot take whole, or null. */
export function refuseReading(r: HistoryReading): string | null {
  if (r.fileRefused) return r.fileRefused;
  if (r.negativeQty > 0) {
    return `${plural(r.negativeQty, "row")} ${r.negativeQty === 1 ? "has" : "have"} a quantity below 0 (a refund or a void). A day's sales are brought in as sold; take the refund out of the file and bring it again.`;
  }
  const unread = r.refusedCount - r.zeroQty;
  if (unread > 0) {
    const named = r.refused.filter((x) => !/the quantity is 0 or less/.test(x)).slice(0, NAMED);
    return `${plural(unread, "row")} could not be taken, and a day is brought in whole or not at all: ${named.join("; ")}${unread > named.length ? `; and ${unread - named.length} more` : ""}.`;
  }
  if (r.sales.length === 0) return "The file holds no sales to bring in.";
  return null;
}

@Injectable()
export class PosDayImportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly posHub: PosHubService,
  ) {}

  async importDay(restaurantId: string, csv: unknown): Promise<DayImportResult> {
    const refuse = (status: 409 | 422, refused: string): DayImportRefusal => ({ ok: false, status, refused });
    if (typeof csv !== "string" || !csv.trim()) return refuse(422, "Send the till's item-sales export as text, in `csv`.");
    const client = this.db.getClient();

    // (d) The day's edges are the house's own midnight, so a house with no zone is refused.
    const house = await client.from("restaurants").select("timezone, currency").eq("id", restaurantId).maybeSingle();
    if (house.error) return refuse(422, `The house could not be read: ${house.error.message}`);
    const zone = resolveZone(house.data?.timezone ?? null);
    if (!zone) return refuse(422, "The house has no time zone, so its day cannot be cut. Set the house's time zone in Settings first.");
    const currency = (house.data?.currency as string | null) ?? null;

    const reading = readHistoryCsv(csv, { todayDay: houseToday(zone), moneySet: !!currency, currency });
    // (c) and every row that could not be read.
    const bad = refuseReading(reading);
    if (bad) return refuse(422, bad);
    const days = [...new Set(reading.sales.map((s) => s.saleDate))].sort();

    // (a) A day with a closed till check of its own: one bounded read per day.
    const live = await Promise.all(
      days.map(async (day) => {
        const w = dayWindow(day, zone);
        const r = await client
          .from("pos_checks")
          .select("external_check_id")
          .eq("restaurant_id", restaurantId)
          .gte("closed_at", w.openedAt)
          .lte("closed_at", w.closedAt)
          .not("external_check_id", "like", `${DAY_CHECK_PREFIX}%`)
          .limit(1);
        return { day, error: r.error, has: (r.data ?? []).length > 0 };
      }),
    );
    const liveErr = live.find((x) => x.error);
    if (liveErr) return refuse(422, `The till's checks for ${liveErr.day} could not be read: ${liveErr.error!.message}`);
    const liveDays = live.filter((x) => x.has).map((x) => x.day);
    if (liveDays.length) {
      return refuse(409, `${liveDays.join(", ")} already ${liveDays.length === 1 ? "has" : "have"} checks from the till, and one day never carries both the till's checks and an imported day.`);
    }

    // (b) A day brought in as past history (r109) is not brought in again as sales.
    const hist = await client
      .from("pos_sales_history")
      .select("sale_date")
      .eq("restaurant_id", restaurantId)
      .in("sale_date", days)
      .limit(1000);
    if (hist.error) return refuse(422, `The till's past sales could not be read: ${hist.error.message}`);
    const histDays = [...new Set(((hist.data ?? []) as Array<{ sale_date: string }>).map((r) => String(r.sale_date).slice(0, 10)))].sort();
    if (histDays.length) {
      return refuse(409, `${histDays.join(", ")} ${histDays.length === 1 ? "was" : "were"} already brought in as past sales, which move no stock; one day is never both.`);
    }

    // (e) What each day carried before, and which of those lines drew.
    const ids = days.map((d) => `${DAY_CHECK_PREFIX}${d}`);
    const before = await client
      .from("pos_checks")
      .select("external_check_id, items")
      .eq("restaurant_id", restaurantId)
      .eq("source", SOURCE)
      .in("external_check_id", ids);
    if (before.error) return refuse(422, `The days brought in before could not be read: ${before.error.message}`);
    const prior = new Map<string, StoredDayLine[]>();
    for (const row of (before.data ?? []) as Array<{ external_check_id: string; items: unknown }>) {
      const lines = Array.isArray(row.items) ? (row.items as StoredDayLine[]) : [];
      prior.set(String(row.external_check_id).slice(DAY_CHECK_PREFIX.length), lines);
    }
    // Each earlier line's key, worked out from the line as it was stored, the
    // same way the stock loop worked it out when the line drew.
    const keysByDay = new Map(
      [...prior].map(([day, lines]) => [day, stockLineKeys(restaurantId, SOURCE, `${DAY_CHECK_PREFIX}${day}`, lines)] as const),
    );
    const keyOf = (day: string, lineNo: number) => keysByDay.get(day)?.[lineNo];
    const keys = [...keysByDay.values()].flat();
    const drawnKeys = new Set<string>();
    // A by-the-glass line writes its key on pour_events only (record_glass_pour
    // gives its inventory_transactions row no key, and writes none when no
    // bottle opens), so a line drew if either table holds its key. Keys are
    // read in chunks: ~100 characters each, a long day overruns a URL, and one
    // read is capped at 1000 rows.
    // Each table named as a literal, so check_queried_tables_exist.py can
    // resolve both reads (B4 merge, 2026-12-05).
    const drawnIn = [() => client.from("inventory_transactions"), () => client.from("pour_events")];
    for (const fromTable of drawnIn) {
      for (let i = 0; i < keys.length; i += KEY_CHUNK) {
        const moved = await fromTable()
          .select("idempotency_key")
          .eq("restaurant_id", restaurantId)
          .in("idempotency_key", keys.slice(i, i + KEY_CHUNK));
        if (moved.error) return refuse(422, `What the earlier import drew could not be read: ${moved.error.message}`);
        for (const r of (moved.data ?? []) as Array<{ idempotency_key: string }>) drawnKeys.add(r.idempotency_key);
      }
    }
    // A line that sold a recipe has its key on recipe_draws only (r115 review).
    for (let i = 0; i < keys.length; i += RECIPE_KEY_CHUNK) {
      const drew = await client
        .from("recipe_draws")
        .select("sale_key")
        .eq("restaurant_id", restaurantId)
        .in("sale_key", keys.slice(i, i + RECIPE_KEY_CHUNK));
      if (drew.error) return refuse(422, `What the earlier import drew could not be read: ${drew.error.message}`);
      for (const r of (drew.data ?? []) as Array<{ sale_key: string }>) drawnKeys.add(r.sale_key);
    }
    const built = buildDayChecks(reading.sales, zone, prior, (day, _l, i) => { const k = keyOf(day, i); return k !== undefined && drawnKeys.has(k); });
    if ("refused" in built) return refuse(409, built.refused);

    const ingest = await this.posHub.ingestChecks(restaurantId, SOURCE, built.checks);
    const t = ingest.stock;
    const lines = built.checks.reduce((n, c) => n + c.items.length, 0);
    const drawn = t.booked + t.alreadyBooked;
    const notMatched = t.queued.unmapped + t.queued.no_sale_volume;
    const extra: string[] = [];
    if (t.failed > 0) extra.push(`${t.failed} could not be drawn`);
    if (ingest.upserted < built.checks.length) extra.push(`${plural(built.checks.length - ingest.upserted, "day")} not stored`);
    return {
      ok: true,
      days,
      lines,
      drawn,
      notMatched,
      said: `${saidOf(lines, drawn, notMatched, t, ingest.upserted >= built.checks.length)}${extra.length ? `; ${extra.join(", ")}` : ""}`,
      zeroRows: reading.zeroQty,
      unpricedLines: built.checks.reduce((n, c) => n + c.items.filter((i) => i.price === null).length, 0),
      ingest,
    };
  }

  /**
   * r113 invoices-r113-7: a paper read as the till's Z or PLU report. The paper
   * is read inside this house first (another house's paper is "not found"),
   * then its stored reading goes through `importDayFromLines`. Nothing is
   * written to the paper.
   */
  async importDayFromReport(restaurantId: string, documentId: string): Promise<DayImportResult> {
    const refuse = (status: 404 | 409 | 422, refused: string): DayImportRefusal => ({ ok: false, status, refused });
    const paper = await this.db
      .getClient()
      .from("procurement_documents")
      .select("id, doc_type, extracted")
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (paper.error) return refuse(422, `The paper could not be read, so nothing was brought in: ${paper.error.message}`);
    if (!paper.data) return refuse(404, "This paper is not one of this house's, so nothing was brought in.");
    const p = paper.data as { doc_type?: string | null; extracted?: unknown };
    if (p.doc_type !== "sales_report")
      return refuse(409, `This paper was read as ${p.doc_type ?? "no kind"}, not the till's sales report, so it brings in no day.`);
    const report = storedSalesReport((p.extracted as { salesReport?: unknown } | null)?.salesReport);
    if (!report) return refuse(422, "This paper holds no till report as read, so there is nothing to bring in.");
    return this.importDayFromLines(restaurantId, report);
  }

  /**
   * The report's lines into the day, only when they tie to the total the
   * report prints for them; held with words otherwise. A report that ties is
   * written as the till's item-sales CSV and brought in by `importDay`, so
   * every guard of the CSV door applies and the draw keys are the ones a CSV
   * of the same day would carry (the session's call, r113: one row reader,
   * not a second one for lines that could drift from it).
   */
  async importDayFromLines(restaurantId: string, report: ParsedSalesReport): Promise<DayImportResult> {
    const tie = salesReportTieOut(report);
    if (!tie.ok) return { ok: false, status: 422, refused: tie.held };
    return this.importDay(restaurantId, salesReportCsv(report));
  }
}
