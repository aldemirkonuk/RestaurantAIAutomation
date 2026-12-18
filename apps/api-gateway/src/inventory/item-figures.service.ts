import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { readPeople } from "../pricing/price-locks";
import { readHouseItem } from "./item-used-in.service";
import { readOnOrder, type OnOrder } from "./item-on-order";
import { bucketActivity, houseZoneOrRefuse, readLedgerPages, type DayBar, type LedgerRow } from "./item-activity-days";
import { orderByOf, type OrderBy, type StatedTerms } from "./order-by";
import { CARRY_UNREAD, readRecipeCarry, type ItemCarry } from "./recipe-carry";

/** Whether this caller sees money: owner/manager, anyone else, or a role read that failed. */
export type MoneyView = "shown" | "staff" | "unread";

const DAY = 86_400_000;
const TX_PAGE = 1000;
const MONEY_HIDDEN: Record<Exclude<MoneyView, "shown">, string> = {
  staff: "Money is shown to owners and managers.",
  unread: "Your role in this house could not be read, so money is not shown.",
};

/**
 * The cost trend is not shown, for anyone. No table keeps what each delivery
 * finally cost: `inventory_lots` deletes a lot once it is used up
 * (apply_stock_movement, a_pos_sale_is_dated_by_its_check) and transfer_stock
 * inserts a moved lot dated the day of the move; the ledger's `purchase` row
 * is written at the door with no cost (receiving.service) and is never
 * restated when finalise_delivery_cost / revalue_lot settle the lot's price.
 * Same shape as a shown trend so the drawer needs no change; `points: null`
 * with the reason, never a trend built from whichever lots survived.
 */
const COST_TREND_NOT_KEPT = {
  readable: true,
  points: null,
  changePct: null,
  source:
    "What each delivery cost is not shown yet: no record here keeps a delivery's final price once its stock is used up or moved.",
} as const;

const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);
const round2 = (n: number) => Math.round(n * 100) / 100;
/** How many write-offs the Waste card's evidence lists, newest first (r110 g3). */
export const WASTE_ENTRIES = 20;

/** One write-off or give-away the drawer lists. `value` is an owner's or manager's only. */
export interface WasteEntry {
  at: string | null;
  type: "waste" | "comp";
  qty: number;
  reason: string | null;
  by: string | null;
  value?: number | null;
}

/**
 * The drawer's own figures (proposal K1-K10). On hand, WAC, value, velocity
 * and days of cover are NOT here: the list row carries them from
 * inventory_lot_rollup / inventory_analytics, the one source (K9).
 */
@Injectable()
export class ItemFiguresService {
  constructor(private readonly db: DatabaseService) {}

  async figures(restaurantId: string, itemId: string, view: MoneyView, now = new Date()) {
    const client = this.db.supabase;
    await readHouseItem(client, restaurantId, itemId);
    const seesMoney = view === "shown";

    // Current WAC: read only for a caller who may see money.
    let wac: number | null = null;
    let wacError: string | null = null;
    if (seesMoney) {
      const r = await client
        .from("inventory_lot_rollup")
        .select("wac")
        .eq("inventory_id", itemId)
        .eq("restaurant_id", restaurantId)
        .maybeSingle();
      if (r.error) wacError = r.error.message;
      else wac = num(r.data?.wac);
    }
    const noWac = wacError
      ? `the average cost could not be read (${wacError})`
      : "no received lot of this item has a cost yet";

    // ── waste vs given (K10: never added together) ──
    const since30 = new Date(now.getTime() - 30 * DAY).toISOString();
    // Paged by id, 1000 a page: PostgREST stops at max_rows, and a sum over one page is silently short.
    const tx: { data: Array<Record<string, any>>; error: { message: string } | null } = { data: [], error: null };
    let after: string | null = null;
    for (;;) {
      let q = client
        .from("inventory_transactions")
        // unit_cost only for a caller who sees money; `notes` is free text and never read (r110 g3).
        .select(
          seesMoney
            ? "id, transaction_type, quantity_change, unit_cost, reason, performed_by, transaction_date"
            : "id, transaction_type, quantity_change, reason, performed_by, transaction_date",
        )
        .eq("inventory_id", itemId)
        .eq("restaurant_id", restaurantId)
        .eq("stock_type", "live")
        .in("transaction_type", ["waste", "comp"])
        .gte("transaction_date", since30);
      if (after) q = q.gt("id", after);
      const page = await q.order("id", { ascending: true }).limit(TX_PAGE);
      if (page.error) {
        tx.error = page.error;
        break;
      }
      const got = (page.data ?? []) as Array<Record<string, any>>;
      tx.data.push(...got);
      if (got.length < TX_PAGE) break;
      after = String(got[got.length - 1].id);
    }
    let waste;
    if (tx.error) {
      waste = {
        readable: false,
        qty30d: null,
        given30d: null,
        value30d: null,
        entries: null,
        byReason: null,
        total: null,
        source: `Waste and given-away stock could not be read (${tx.error.message}).`,
      };
    } else {
      const rows = (tx.data ?? []) as Array<Record<string, any>>;
      const wasted = rows.filter((r) => r.transaction_type === "waste");
      const sum = (rs: typeof rows) =>
        rs.reduce((s, r) => s + Math.abs(Number(r.quantity_change)), 0);
      let value30d: number | null = null;
      let note = "";
      if (!seesMoney) note = ` ${MONEY_HIDDEN[view as "staff" | "unread"]}`;
      else if (wasted.some((r) => num(r.unit_cost) === null) && wac === null) {
        note = ` Its value is not shown: a wasted line has no cost and ${noWac}.`;
      } else {
        value30d = round2(
          wasted.reduce(
            (s, r) => s + Math.abs(Number(r.quantity_change)) * (num(r.unit_cost) ?? (wac as number)),
            0,
          ),
        );
      }
      // Totals by reason over EVERY paged row, waste and given-away kept apart (K10),
      // so each type's reasons sum to qty30d and given30d.
      const reasons = new Map<string, { reason: string | null; type: "waste" | "comp"; qty: number }>();
      for (const r of rows) {
        const type = r.transaction_type === "comp" ? "comp" : "waste";
        const reason = typeof r.reason === "string" && r.reason.trim() !== "" ? r.reason.trim() : null;
        const key = `${type}\u0000${reason ?? ""}`;
        const cur = reasons.get(key) ?? { reason, type, qty: 0 };
        cur.qty += Math.abs(Number(r.quantity_change));
        reasons.set(key, cur);
      }
      const byReason = [...reasons.values()].sort((a, b) =>
        a.type !== b.type ? (a.type === "waste" ? -1 : 1) : b.qty - a.qty,
      );
      const newest = [...rows]
        .sort((a, b) => {
          const ta = Date.parse(String(a.transaction_date ?? "")) || 0;
          const tb = Date.parse(String(b.transaction_date ?? "")) || 0;
          return tb - ta || String(b.id).localeCompare(String(a.id));
        })
        .slice(0, WASTE_ENTRIES);
      const { people, error: byError } = await readPeople(
        client,
        newest.map((r) => r.performed_by),
      );
      const entries: WasteEntry[] = newest.map((r) => {
        const qty = Math.abs(Number(r.quantity_change));
        const e: WasteEntry = {
          at: r.transaction_date ?? null,
          type: r.transaction_type === "comp" ? "comp" : "waste",
          qty,
          reason: typeof r.reason === "string" && r.reason.trim() !== "" ? r.reason.trim() : null,
          by: r.performed_by ? (people.get(String(r.performed_by))?.name ?? null) : null,
        };
        if (seesMoney) {
          const unit = num(r.unit_cost) ?? wac;
          e.value = unit === null ? null : round2(qty * unit);
        }
        return e;
      });
      waste = {
        readable: true,
        entries,
        byReason,
        total: rows.length,
        byUnread: byError !== null,
        qty30d: sum(wasted),
        given30d: sum(rows.filter((r) => r.transaction_type === "comp")),
        value30d,
        source:
          "Wasted and given-away stock in the last 30 days, from the stock ledger, kept apart." +
          (seesMoney && value30d !== null
            ? " Value uses each line's cost, else the current average cost."
            : note),
      };
    }

    // ── count gap: the last 5 counts ──
    const counts = await client
      .from("stock_counts")
      .select("counted_at, expected_qty, counted_qty, variance_qty, counted_by")
      .eq("inventory_id", itemId)
      .eq("restaurant_id", restaurantId)
      .order("counted_at", { ascending: false })
      .limit(5);
    let countGap;
    if (counts.error) {
      countGap = {
        readable: false,
        last: null,
        source: `The counts could not be read (${counts.error.message}).`,
      };
    } else {
      const rows = (counts.data ?? []) as Array<Record<string, any>>;
      const { people, error: peopleError } = await readPeople(
        client,
        rows.map((r) => r.counted_by),
      );
      const last = rows.map((r) => ({
        countedAt: r.counted_at,
        expected: r.expected_qty,
        counted: r.counted_qty,
        variance: r.variance_qty,
        by: people.get(r.counted_by)?.name ?? null,
        money: seesMoney && wac !== null ? round2(r.variance_qty * wac) : null,
      }));
      const moneyNote = !seesMoney
        ? MONEY_HIDDEN[view as "staff" | "unread"]
        : wac === null
          ? `Money is not shown: ${noWac}.`
          : "Money is the gap at the current average cost.";
      const parts = rows.length
        ? ["The last 5 counts, newest first.", peopleError ? "Who counted could not be read." : "", moneyNote]
        : ["Record a count to see the gap."];
      countGap = { readable: true, last, source: parts.filter(Boolean).join(" ") };
    }

    // What is already on order and not yet received: quantities only, no price (r109 g1).
    const onOrder = await readOnOrder(client, restaurantId, itemId);

    // When to order, from the vendor's STATED terms (r113 g2). Its own failure
    // is its own: the other figures still answer.
    let orderBy: OrderBy | { readable: false; said: string };
    try {
      orderBy = await this.orderBy(client, restaurantId, itemId, onOrder, now);
    } catch (e) {
      orderBy = { readable: false, said: `When to order could not be worked out: ${(e as Error).message}` };
    }

    // What recipe sales drew below a whole unit, still waiting to come off
    // On hand (r114 inventory-8). A quantity, for every role; its own failure.
    let carry: ItemCarry;
    try {
      carry = await readRecipeCarry(client, restaurantId, itemId);
    } catch {
      carry = { readable: false, said: CARRY_UNREAD };
    }

    return { waste, countGap, costTrend: COST_TREND_NOT_KEPT, onOrder, orderBy, carry };
  }

  /**
   * The good's usual vendor (restaurant_inventory.provider_id), its runway (the
   * Days of cover figure, inventory_analytics.days_of_cover, the list's one
   * source) and the terms THIS house stated for that vendor. Never
   * providers.lead_time_days or custom_lead_time_days: a default is not a term.
   */
  private async orderBy(
    client: DatabaseService["supabase"],
    restaurantId: string,
    itemId: string,
    onOrder: OnOrder,
    now: Date,
  ): Promise<OrderBy> {
    const fail = (what: string, e: { message: string }) => new Error(`${what} could not be read (${e.message}).`);
    const item = await client
      .from("restaurant_inventory")
      .select("provider_id")
      .eq("id", itemId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (item.error) throw fail("the good's vendor", item.error);
    const providerId: string | null = item.data?.provider_id ?? null;

    const house = await client.from("restaurants").select("timezone").eq("id", restaurantId).maybeSingle();
    if (house.error) throw fail("the house's time zone", house.error);
    const timeZone = houseZoneOrRefuse(house.data?.timezone);

    const pace = await client
      .from("inventory_analytics")
      .select("days_of_cover, velocity_per_day")
      .eq("inventory_id", itemId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (pace.error) throw fail("the selling pace", pace.error);
    let runway = num(pace.data?.days_of_cover);
    const velocity = num(pace.data?.velocity_per_day);
    // The card's "with what is on its way" rule (OnOrder.tsx coverWithArriving).
    const arriving = onOrder.readable ? (onOrder.arrivingInBookUnit ?? 0) : 0;
    const arrivingCounted = arriving > 0 && runway !== null && velocity !== null && velocity > 0;
    if (arrivingCounted) runway = (runway as number) + arriving / (velocity as number);

    let vendorName: string | null = null;
    let terms: StatedTerms | null = null;
    if (providerId) {
      const p = await client.from("providers").select("name").eq("id", providerId).maybeSingle();
      if (p.error) throw fail("the vendor's name", p.error);
      vendorName = (p.data?.name as string | undefined)?.trim() || "the usual vendor";
      const t = await client
        .from("restaurant_vendor_terms")
        .select("delivery_weekdays, order_cutoff_time, order_cutoff_offset_days, lead_time_days")
        .eq("restaurant_id", restaurantId)
        .eq("provider_id", providerId)
        .maybeSingle();
      if (t.error) throw fail(`${vendorName}'s terms`, t.error);
      if (t.data)
        terms = {
          deliveryWeekdays: Array.isArray(t.data.delivery_weekdays) ? t.data.delivery_weekdays.map(Number) : null,
          cutoffTime: t.data.order_cutoff_time ?? null,
          cutoffOffsetDays: num(t.data.order_cutoff_offset_days),
          leadTimeDays: num(t.data.lead_time_days),
        };
    }

    // The weekday pattern, from the ledger exactly as the activity door reads it
    // (inventory.service getItemActivity), so this day is the card's day. Only
    // when a date will be said; a ledger that cannot be read is not a quiet one.
    let days30: DayBar[] | null = null;
    if (vendorName && runway !== null) {
      const since = new Date(now.getTime() - 31 * DAY).toISOString();
      const read = await readLedgerPages<LedgerRow>(async (from, to) => {
        const { data, error } = await client
          .from("inventory_transactions")
          .select("quantity_change, transaction_type, transaction_date, created_at")
          .eq("restaurant_id", restaurantId)
          .eq("inventory_id", itemId)
          .gte("transaction_date", since)
          .order("transaction_date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to);
        return { data: (data as LedgerRow[]) ?? null, error };
      });
      if (read.error) throw fail("the good's daily sales", read.error);
      days30 = bucketActivity(read.rows, timeZone, now).days30;
    }
    return orderByOf({ now, timeZone, runwayDays: runway, vendorName, terms, arrivingCounted, days30 });
  }
}
