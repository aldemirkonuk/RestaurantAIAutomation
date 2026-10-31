import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { readWholeWindow } from "../common/read-whole-window";
import * as E from "./engine";
import { METRIC_REGISTRY, MetricDefinition, Persona } from "./metric-registry";
import {
  costBasisSentence,
  resolveUnitCost,
  summarizeCostBasis,
} from "./inventory-cost";
import {
  bottlesOf,
  servingsOf,
  summarizeUnits,
  unitsBasisSentence,
  volumeMlOf,
} from "./consumption-units";
import { ORDER_SPEND_STATUSES } from "../procurement/order-status";
import { houseDayBounds } from "../common/house-day";

/**
 * AnalyticsService — the quantitative heart of WineOps.
 *
 * Pulls raw operational data from Supabase and runs it through the pure
 * analytics engine (`./engine`) to produce financial, inventory-science,
 * risk, and forecasting metrics. All heavy math lives in the engine (and is
 * unit-tested there); this service is only responsible for (a) fetching &
 * shaping data and (b) mapping it onto the right formulas.
 *
 * Data-source conventions (documented so numbers are auditable):
 *   • Sales & COGS       ← public.pos_item_sales (ADR 0298): till lines per
 *                          stock item, and the bottles the POS moved × the
 *                          recorded unit cost
 *   • Purchases          ← procurement_orders (delivered) total_cost|final_price
 *   • On-hand & cost     ← restaurant_inventory + inventory_lot_rollup.wac
 *   • Consumption/demand ← wine_consumption_log (quantity, volume_ml)
 *   • Vendor structure   ← procurement_orders.provider_id
 *
 * Every figure says what it was computed from in its `basis`, and a figure
 * that cannot be measured is null with the reason (ADR 0051).
 */
/**
 * One wine's measured POS sales over a window. A `null` here always means "we
 * have no record", never "zero" — see `getPosConsumptionBreakdown`.
 */
export interface PosConsumptionRow {
  inventoryId: string | null;
  wineName: string;
  bottlesSold: number;
  /** Summed `total_revenue` of bottle lines; null when none carried a price. */
  bottleRevenue: number | null;
  bottleVolumeMl: number;
  /** Measured ml per bottle sold; null when nothing was sold by the bottle. */
  avgBottleMl: number | null;
  /** False when at least one bottle line had no price — the total understates. */
  bottleRevenueComplete: boolean;
  glassesSold: number;
  glassRevenue: number | null;
  glassVolumeMl: number;
  /** Measured pour size; null when nothing was sold by the glass. */
  avgPourMl: number | null;
  glassRevenueComplete: boolean;
  /** `restaurant_inventory.last_purchase_price`; null blocks margin honestly. */
  costPerBottle: number | null;
}

/** One stock item over a window, as public.pos_item_sales returns it (ADR 0298). */
interface PosItemSales {
  inventoryId: string;
  /** Σ price × qty of the till lines naming this item: net of tax and surcharge. */
  sales: number;
  units: number;
  lines: number;
  /** −Σ POS sale/return ledger rows. Negative when voids outweigh sales. */
  bottlesOut: number;
  /**
   * A POS mapping of this house points at the item, so the till can name it.
   * Mapped items that neither sold nor moved are listed too, with zeros.
   */
  mapped: boolean;
}

interface PosSales {
  since: string;
  items: PosItemSales[];
  checks: number;
  lines: number;
  unmappedLines: number;
  unmappedSales: number;
  unreadableLines: number;
  /** The earlier of the two below. */
  firstSaleAt: string | null;
  /** The first closed check in the window: where sales start. */
  firstCheckAt: string | null;
  /** The first POS stock move in the window: where cost of goods starts. */
  firstMoveAt: string | null;
}

/** A sold item's recorded cost, read from a row the active cellar left out. */
interface SoldItemCost {
  unitCost: number | null;
  costBasis: ReturnType<typeof resolveUnitCost>["costBasis"];
  /** `is_active` on the row: false for an item deleted on /inventory. */
  active: boolean;
}

/** The trailing window cost of goods and sales are read over. */
const COGS_WINDOW_DAYS = 365;
/** A year, for annualising a shorter observed span. */
const DAYS_PER_YEAR = 365;
/**
 * Below four weeks of observed sales a year's turns is an extrapolation of a
 * fortnight, not a measurement, so turnover, days of stock and GMROI are null.
 */
const MIN_ANNUALISED_SPAN_DAYS = 28;
/** Revenue concentration is read over the same 90 days as demand risk. */
const CONCENTRATION_WINDOW_DAYS = 90;
/** Ids per request in `loadSoldItemCost`: one row per id, far below the cap. */
const SOLD_COST_READ_SLICE = 150;

/**
 * Who the till's figures are read for (ADR 0298, decision 9). ADR 0145's
 * ROLE_POLICY gives the `sales` class to owners and managers and not to
 * staff, and ADR 0290 §5 applies it to a read as
 * `withSales = policyFor(role).sees.includes("sales")`: for anyone else the
 * till is not read at all. Absent is `false`, so a caller that names no role
 * gets no till figure; only a caller that has checked the role, or whose
 * audience is owner/manager by its own guard, passes `true`.
 */
export interface SalesGate {
  withSales?: boolean;
}

/** The basis tail for a figure read from the till and withheld. */
export const SALES_WITHHELD =
  "withheld: sales figures are an owner's or a manager's to see (ADR 0145 ROLE_POLICY, ADR 0290 §5), so the till was not read";

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);
  private readonly HOLDING_RATE = 0.26; // capital+storage+spoilage, %/yr

  constructor(private readonly dbService: DatabaseService) {}

  // =========================================================================
  // Metric catalog (registry) — the "formula library"
  // =========================================================================

  getMetricCatalog(filter?: { persona?: Persona; domain?: string }): {
    count: number;
    metrics: MetricDefinition[];
  } {
    let metrics = METRIC_REGISTRY;
    if (filter?.persona)
      metrics = metrics.filter((m) => m.personas.includes(filter.persona!));
    if (filter?.domain)
      metrics = metrics.filter((m) => m.domain === filter.domain);
    return { count: metrics.length, metrics };
  }

  // =========================================================================
  // Shared data loaders
  // =========================================================================

  /**
   * Say so when a read fails. Mirrors
   * advanced-analytics.service.ts:150 `logQueryFailure` — same wording on
   * purpose, so both halves of this directory are greppable as one thing.
   *
   * An empty result is NOT an error and is never logged as one; only a real
   * failure is.
   */
  private logQueryFailure(table: string, error: any) {
    this.logger.error(
      `analytics query on ${table} failed — this lens will report empty ` +
        `rather than wrong: ${error?.code ?? "?"} ${error?.message ?? error}`,
    );
  }

  /** The allSettled variant: a rejection is a failure too. */
  private reportSlice(table: string, r: PromiseSettledResult<any>) {
    if (r.status === "rejected")
      this.logger.error(`analytics query on ${table} rejected: ${r.reason}`);
    else if (r.value?.error) this.logQueryFailure(table, r.value.error);
  }

  private async loadInventory(restaurantId: string) {
    return (await this.loadInventoryRead(restaurantId)).items;
  }

  /**
   * `loadInventory`, with whether the active-rows read failed. `items` is `[]`
   * either way, so a reader that tells "no rows" from "no answer" (ADR 0067)
   * reads `failed`: the risk profile's concentration and the financial
   * summary's cellar figures do (ADR 0298, CI gate at fd0a57669). A failed
   * `inventory_lot_rollup` read is not counted here: it degrades a row's
   * cost to its recorded last purchase price or to unknown, which
   * `costBasis` already states per row.
   */
  private async loadInventoryRead(restaurantId: string) {
    const client = this.dbService.getClient();
    const [invRes, rollupRes] = await Promise.allSettled([
      client
        .from("restaurant_inventory")
        // Column names must match the live schema exactly. PostgREST rejects
        // the WHOLE query with 42703 on a single unknown column, and the
        // allSettled + `data || []` below turns that rejection into an empty
        // inventory rather than an error — so every metric downstream
        // (inventory value, COGS ratio, turnover, GMROI, reorder science)
        // silently reported 0/null for every restaurant. There is no
        // wine_type/unit_price/unit_cost/reorder_point on this table: the
        // menu price is `menu_price_current`, cost is `last_purchase_price`,
        // the reorder trigger is `threshold_min`, and the varietal/type
        // lives on master_wine_library.
        .select(
          "id, wine_name, stock_live, menu_price_current, last_purchase_price, threshold_min, master_wine_id, master_wine_library(primary_type)",
        )
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true),
      client
        .from("inventory_lot_rollup")
        .select(
          // wac_qty / live_qty added 2026-09-02 (ADR 0079) so resolveUnitCost
          // can tell a WAC that covers every on-hand bottle from one that
          // covers a single invoiced bottle in twenty-one.
          "inventory_id, live_qty, wac, has_invoice_cost, wac_qty",
        )
        .eq("restaurant_id", restaurantId),
    ]);

    // allSettled makes a REJECTION invisible and `{ data, error }` makes a
    // FAILED QUERY invisible; both land as `[]` here, which every metric below
    // reads as "this restaurant has no inventory". Its sibling
    // advanced-analytics.service.ts was hardened with logQueryFailure and this
    // file, same directory and same tables, was not. See ADR 0067.
    this.reportSlice("restaurant_inventory", invRes);
    this.reportSlice("inventory_lot_rollup", rollupRes);

    const failed =
      invRes.status !== "fulfilled" ||
      invRes.value?.error != null ||
      !Array.isArray(invRes.value?.data);
    const inventory =
      invRes.status === "fulfilled" ? invRes.value.data || [] : [];
    const rollup = new Map<string, any>();
    if (rollupRes.status === "fulfilled") {
      for (const r of rollupRes.value.data || []) rollup.set(r.inventory_id, r);
    }

    // Unit cost: invoiced lot WAC → recorded last purchase price → UNKNOWN.
    // The third branch used to be `unitPrice * 0.6`, a magic number with no
    // ADR behind it, and it was the live path for ~70 of 72 production rows.
    // See ./inventory-cost.ts for why cost is now `number | null`.
    const items = inventory.map((i: any) => {
      const lot = rollup.get(i.id);
      const unitPrice = Number(i.menu_price_current) || 0;
      const { unitCost, costBasis } = resolveUnitCost(i, lot);
      const qty = lot?.live_qty ?? i.stock_live ?? 0;
      return {
        id: i.id,
        name: i.wine_name || i.master_wine_id || i.id,
        type: i.master_wine_library?.primary_type || "unknown",
        qty,
        unitCost,
        costBasis,
        unitPrice,
        thresholdMin: i.threshold_min || 0,
        // This schema carries a single reorder trigger (threshold_min); there
        // is no separate reorder_point column.
        reorderPoint: i.threshold_min || 0,
        masterWineId: i.master_wine_id,
        // A row we cannot cost has no value we can state. `qty × null` must
        // not become 0 — that is the fabrication ADR 0051 names, wearing an
        // arithmetic costume.
        inventoryValue: unitCost == null ? null : qty * unitCost,
      };
    });
    return { items, failed };
  }

  /**
   * The recorded cost of items that moved stock at the till but are not in
   * the active cellar `loadInventory` reads (ADR 0298 Decision 1). Deleting
   * an item on /inventory only sets `is_active = false`
   * (inventory.service.ts `softDeleteItem`), so its row keeps its
   * last_purchase_price and its lots keep their cost. The answer comes from
   * the same two sources through the same `resolveUnitCost`, so no valuation
   * branch is added and OD-100 is untouched.
   *
   * The map holds only the ids this house still has a restaurant_inventory
   * row for, with whether that row is active (it can be, when the active
   * read above failed or raced); an id missing from it is not in this
   * house's books at all. `null` means a read failed, so neither answer can
   * be given (ADR 0067).
   */
  private async loadSoldItemCost(
    restaurantId: string,
    ids: string[],
  ): Promise<Map<string, SoldItemCost> | null> {
    const client = this.dbService.getClient();
    try {
      // Read in slices of SOLD_COST_READ_SLICE ids. Each slice returns at most
      // one row per id from either relation, so no slice can reach
      // PostgREST's 1,000-row cap (ADR 0292) and be cut short in silence,
      // and no request carries thousands of ids in its URL. Under a failed
      // active read every item that sold comes through here (CI gate at
      // fd0a57669, note 1).
      const rowsRead: any[] = [];
      const lotsRead: any[] = [];
      for (let at = 0; at < ids.length; at += SOLD_COST_READ_SLICE) {
        const slice = ids.slice(at, at + SOLD_COST_READ_SLICE);
        const [rowRes, lotRes] = await Promise.all([
          client
            .from("restaurant_inventory")
            .select("id, last_purchase_price, is_active")
            .eq("restaurant_id", restaurantId)
            .in("id", slice),
          client
            .from("inventory_lot_rollup")
            .select("inventory_id, live_qty, wac, has_invoice_cost, wac_qty")
            .eq("restaurant_id", restaurantId)
            .in("inventory_id", slice),
        ]);
        if (rowRes.error || lotRes.error) {
          if (rowRes.error)
            this.logQueryFailure("restaurant_inventory", rowRes.error);
          if (lotRes.error)
            this.logQueryFailure("inventory_lot_rollup", lotRes.error);
          return null;
        }
        rowsRead.push(...(rowRes.data || []));
        lotsRead.push(...(lotRes.data || []));
      }
      const wanted = new Set(ids);
      const lots = new Map<string, any>();
      for (const l of lotsRead) lots.set(l.inventory_id, l);
      const cost = new Map<string, SoldItemCost>();
      for (const r of rowsRead)
        if (wanted.has(r.id))
          cost.set(r.id, {
            ...resolveUnitCost(r, lots.get(r.id)),
            active: r.is_active !== false,
          });
      return cost;
    } catch (e) {
      this.logQueryFailure("restaurant_inventory", e);
      return null;
    }
  }

  private async loadDeliveredOrders(restaurantId: string, sinceDays = 365) {
    const client = this.dbService.getClient();
    const since = new Date(Date.now() - sinceDays * 86400000).toISOString();
    const { data, error } = await client
      .from("procurement_orders")
      .select(
        "id, provider_id, total_cost, final_price, bottles_total, quantity, delivered_at, created_at, status",
      )
      .eq("restaurant_id", restaurantId)
      .in("status", ORDER_SPEND_STATUSES)
      .gte("delivered_at", since);
    // Every spend, COGS-ratio and vendor-concentration figure is built on this
    // list. Discarding the error made a failed read report a restaurant that
    // bought nothing all year — the exact shape ADR 0053 named for cost.
    if (error) this.logQueryFailure("procurement_orders", error);
    return (data || []).map((o: any) => ({
      providerId: o.provider_id || "unknown",
      cost: o.total_cost || o.final_price || 0,
      bottles: o.bottles_total || o.quantity || 0,
      date: (o.delivered_at || o.created_at || "").substring(0, 10),
    }));
  }

  private async loadConsumption(restaurantId: string, sinceDays = 90) {
    const client = this.dbService.getClient();
    const since = new Date(Date.now() - sinceDays * 86400000).toISOString();
    // wine_consumption_log keys on inventory_id — it has no master_wine_id
    // column, so selecting one 42703s the whole query and silently yields an
    // empty demand series (zero velocity, zero forecast, no reorder points).
    // Resolve the wine through the inventory FK instead.
    //
    // Read whole or refused (ADR 0292): unranged, this stopped at PostgREST's
    // 1,000 rows and every demand series below was built from a slice.
    //
    // A refusal (`WholeReadError`, a 503) PROPAGATES, and so does a failed
    // page: this used to return `[]` with a log line, and the financial
    // summary, risk, inventory science and the forecast then computed as if
    // nothing had been poured. The founder, 2026-10-06 (ADR 0292 fork 3):
    // "Say 'could not be read' (Recommended)". Each of those lenses now
    // refuses whole, as menu engineering and seasonality already did.
    const data = await readWholeWindow<any>(
      "The consumption lines in this window",
      () =>
        client
          .from("wine_consumption_log")
          .select(
            "id, inventory_id, consumption_type, quantity, volume_ml, created_at, restaurant_inventory(master_wine_id, bottle_size_ml)",
            { count: "exact" },
          )
          .eq("restaurant_id", restaurantId)
          .gte("created_at", since),
    );
    // `quantity` counts servings in the line's own mode (ADR 0011), so the
    // demand figure `qty` is BOTTLES (ADR 0297): null when the line carries no
    // bottle figure. `servings` and `volumeMl` stay for movement tests.
    return data.map((c: any) => {
      const { bottles, how } = bottlesOf(c);
      return {
        masterWineId: c.restaurant_inventory?.master_wine_id ?? null,
        inventoryId: c.inventory_id,
        qty: bottles,
        how,
        servings: servingsOf(c),
        volumeMl: volumeMlOf(c),
        date: (c.created_at || "").substring(0, 10),
      };
    });
  }

  /** Wines with at least one line that carries no bottle figure. */
  private uncountedWines(
    consumption: Array<{ masterWineId: string | null; how: string }>,
  ) {
    const out = new Set<string>();
    for (const c of consumption)
      if (c.masterWineId && c.how === "uncounted") out.add(c.masterWineId);
    return out;
  }

  /** Aggregate rows into a dense daily series over [sinceDays, today]. */
  private toDailySeries(
    rows: Array<{ date: string; value: number }>,
    sinceDays: number,
  ): { dates: string[]; values: number[] } {
    const byDay = new Map<string, number>();
    for (const r of rows) {
      if (!r.date) continue;
      byDay.set(r.date, (byDay.get(r.date) || 0) + r.value);
    }
    const dates: string[] = [];
    const values: number[] = [];
    const today = new Date();
    for (let d = sinceDays - 1; d >= 0; d--) {
      const day = new Date(today.getTime() - d * 86400000)
        .toISOString()
        .substring(0, 10);
      dates.push(day);
      values.push(byDay.get(day) || 0);
    }
    return { dates, values };
  }

  // =========================================================================
  // POS consumption breakdown (OD-85)
  // =========================================================================

  /**
   * Per-wine bottle/glass sales over a closed day range, for the Reports page's
   * "Wine Consumption Analytics" section — which shipped with its data source
   * hard-coded to `[]`.
   *
   * Every figure is a SUM of what `wine_consumption_log` actually recorded, not
   * `quantity × some price`: a wine sold at a happy-hour price and a list price
   * in the same window has two real revenues, and multiplying by one of them
   * would invent a third. `pos-hub.service.ts` writes these rows (volume_ml,
   * total_revenue) as each check lands.
   *
   * Nulls are load-bearing. `bottleRevenue: null` means no line carried a price,
   * which is not the same as $0; `costPerBottle: null` means the margin column
   * cannot be computed at all, which is not the same as a 100% margin.
   *
   * `fromDate`/`toDate` are HOUSE dates and `zone` the house's zone — the same
   * window the till beside it reads (ADR 0296) — so the range runs from the
   * midnight that opens `fromDate` to the one that ends `toDate`, on the
   * house's clock, never UTC's. The caller holds the zone; with none it does
   * not ask.
   */
  async getPosConsumptionBreakdown(
    restaurantId: string,
    fromDate: string,
    toDate: string,
    zone: string,
  ): Promise<PosConsumptionRow[]> {
    const client = this.dbService.getClient();
    const { startIso, endIso } = houseDayBounds(fromDate, toDate, zone);
    // `created_at` (not `recorded_at`) is what pos-hub writes through and what
    // loadConsumption above already filters on — keep the two consistent.
    //
    // Read whole or refused (ADR 0292). Unranged, this stopped at PostgREST's
    // 1,000 rows and the till list summed a slice of the window (A-033). A
    // refusal throws, as a failed read already did. The window is the house
    // days' half-open range (ADR 0296), not UTC's.
    const data = await readWholeWindow<any>(
      "The consumption lines in this window",
      () =>
        client
          .from("wine_consumption_log")
          .select(
            "id, inventory_id, wine_name, consumption_type, quantity, volume_ml, total_revenue, restaurant_inventory(wine_name, last_purchase_price)",
            { count: "exact" },
          )
          .eq("restaurant_id", restaurantId)
          .gte("created_at", startIso)
          .lt("created_at", endIso),
    );

    type Acc = PosConsumptionRow & {
      bottleRevenueRows: number;
      bottleRows: number;
      glassRevenueRows: number;
      glassRows: number;
      bottleRevenueRaw: number;
      glassRevenueRaw: number;
    };
    const byWine = new Map<string, Acc>();

    for (const row of data || []) {
      const inv: any = (row as any).restaurant_inventory ?? null;
      const wineName =
        (row as any).wine_name || inv?.wine_name || "Unnamed wine";
      const key = (row as any).inventory_id || wineName;
      let acc = byWine.get(key);
      if (!acc) {
        acc = {
          inventoryId: (row as any).inventory_id ?? null,
          wineName,
          bottlesSold: 0,
          bottleRevenue: null,
          bottleVolumeMl: 0,
          avgBottleMl: null,
          bottleRevenueComplete: true,
          glassesSold: 0,
          glassRevenue: null,
          glassVolumeMl: 0,
          avgPourMl: null,
          glassRevenueComplete: true,
          costPerBottle:
            inv?.last_purchase_price == null
              ? null
              : Number(inv.last_purchase_price),
          bottleRevenueRows: 0,
          bottleRows: 0,
          glassRevenueRows: 0,
          glassRows: 0,
          bottleRevenueRaw: 0,
          glassRevenueRaw: 0,
        };
        byWine.set(key, acc);
      }

      const qty = Number((row as any).quantity) || 0;
      const ml = Number((row as any).volume_ml) || 0;
      const revenue = (row as any).total_revenue;
      const hasRevenue = revenue != null && !Number.isNaN(Number(revenue));

      if ((row as any).consumption_type === "glass") {
        acc.glassesSold += qty;
        acc.glassVolumeMl += ml;
        acc.glassRows += 1;
        if (hasRevenue) {
          acc.glassRevenueRaw += Number(revenue);
          acc.glassRevenueRows += 1;
        }
      } else {
        acc.bottlesSold += qty;
        acc.bottleVolumeMl += ml;
        acc.bottleRows += 1;
        if (hasRevenue) {
          acc.bottleRevenueRaw += Number(revenue);
          acc.bottleRevenueRows += 1;
        }
      }
    }

    return Array.from(byWine.values()).map((a) => {
      const {
        bottleRevenueRows,
        bottleRows,
        glassRevenueRows,
        glassRows,
        bottleRevenueRaw,
        glassRevenueRaw,
        ...row
      } = a;
      row.bottleRevenue = bottleRevenueRows > 0 ? bottleRevenueRaw : null;
      row.bottleRevenueComplete =
        bottleRows === 0 || bottleRevenueRows === bottleRows;
      row.glassRevenue = glassRevenueRows > 0 ? glassRevenueRaw : null;
      row.glassRevenueComplete =
        glassRows === 0 || glassRevenueRows === glassRows;
      // Measured average, not the 750ml/150ml assumption the UI used to make.
      row.avgBottleMl =
        row.bottlesSold > 0
          ? Math.round(row.bottleVolumeMl / row.bottlesSold)
          : null;
      row.avgPourMl =
        row.glassesSold > 0
          ? Math.round(row.glassVolumeMl / row.glassesSold)
          : null;
      return row;
    });
  }

  /**
   * What the till sold per stock item, and the bottles the POS moved, since
   * `sinceDays` ago: one call to public.pos_item_sales (migration
   * cost_of_goods_reads_what_sold, ADR 0298). It returns ONE jsonb value, so
   * no PostgREST row cap can cut it short.
   *
   * `null` means the read failed — never "sold nothing" (ADR 0067). A thrown
   * call (a rejected request, a client with no `.rpc`) is a failed read too,
   * and so is a payload that is not the function's shape.
   */
  private async loadPosSales(
    restaurantId: string,
    sinceDays: number,
  ): Promise<PosSales | null> {
    const since = new Date(Date.now() - sinceDays * 86400000).toISOString();
    try {
      const { data, error } = await this.dbService
        .getClient()
        .rpc("pos_item_sales", {
          p_restaurant_id: restaurantId,
          p_since: since,
        });
      if (error) {
        this.logQueryFailure("pos_item_sales", error);
        return null;
      }
      const d: any = data;
      const items: PosItemSales[] = Array.isArray(d?.items)
        ? d.items.map((i: any) => ({
            inventoryId: String(i?.inventory_id ?? ""),
            sales: Number(i?.sales),
            units: Number(i?.units),
            lines: Number(i?.lines),
            bottlesOut: Number(i?.bottles_out),
            mapped: i?.mapped,
          }))
        : [];
      const counts = [
        d?.checks,
        d?.lines,
        d?.unmapped_lines,
        d?.unmapped_sales,
        d?.unreadable_lines,
      ].map(Number);
      const malformed =
        !Array.isArray(d?.items) ||
        counts.some((x) => !Number.isFinite(x)) ||
        items.some(
          (i) =>
            !i.inventoryId ||
            ![i.sales, i.units, i.lines, i.bottlesOut].every(Number.isFinite) ||
            typeof i.mapped !== "boolean",
        );
      if (malformed) {
        this.logQueryFailure("pos_item_sales", {
          message: "the payload is not the function's shape",
        });
        return null;
      }
      const [checks, lines, unmappedLines, unmappedSales, unreadableLines] =
        counts;
      return {
        since,
        items,
        checks,
        lines,
        unmappedLines,
        unmappedSales,
        unreadableLines,
        firstSaleAt:
          typeof d.first_sale_at === "string" ? d.first_sale_at : null,
        firstCheckAt:
          typeof d.first_check_at === "string" ? d.first_check_at : null,
        firstMoveAt:
          typeof d.first_move_at === "string" ? d.first_move_at : null,
      };
    } catch (e) {
      this.logQueryFailure("pos_item_sales", e);
      return null;
    }
  }

  // =========================================================================
  // 1. Financial summary — the P&L / capital-efficiency lens
  // =========================================================================

  async getFinancialSummary(
    restaurantId: string,
    labor = 0,
    opts: SalesGate = {},
  ) {
    const DEAD_STOCK_WINDOW_DAYS = 90;
    // A caller without the sales class gets no till read at all (ADR 0290
    // §5): sales, cost of goods and everything built on them are null and
    // say why. The cellar, purchases and dead stock do not read the till.
    const withSales = opts.withSales === true;
    const [inventoryRead, orders, consumption, pos] = await Promise.all([
      this.loadInventoryRead(restaurantId),
      this.loadDeliveredOrders(restaurantId, COGS_WINDOW_DAYS),
      this.loadConsumption(restaurantId, DEAD_STOCK_WINDOW_DAYS),
      withSales
        ? this.loadPosSales(restaurantId, COGS_WINDOW_DAYS)
        : Promise.resolve(null),
    ]);
    const inventory = inventoryRead.items;
    const inventoryFailed = inventoryRead.failed;

    // A row holding no bottles contributes 0 to the valuation whatever it
    // cost, so it cannot block the total. Only ON-HAND rows need a cost.
    const onHand = inventory.filter((i) => i.qty > 0);
    // NB `complete` is false for an EMPTY on-hand set, so an empty cellar
    // reports null rather than $0. That is deliberate: `loadInventory` above
    // degrades a failed PostgREST query to `[]` (see its comment), so `[]` is
    // "no rows or no answer", and $0 for a dead query is precisely the silent
    // zero this endpoint has already been burned by once.
    const costCoverage = summarizeCostBasis(onHand);
    // A total assembled from 2 of 72 SKUs is not "inventory value" — it is a
    // different, much smaller number wearing that label. ADR 0051: say we do
    // not know. `costCoverage` below says how far off complete we are, so the
    // UI can name the gap instead of rendering a silent understatement.
    const inventoryValue = costCoverage.complete
      ? E.stats.sum(onHand.map((i) => i.inventoryValue as number))
      : null;

    // What was BOUGHT, under its own name (ADR 0298). This used to be `cogs`,
    // and /reports printed it as "Cost of goods (365d)": purchases are not
    // what sold. Kept for the MCP and consultant readers, and it feeds no
    // ratio. `E.stats.sum([])` is 0 and the loader degrades a failed read to
    // `[]`, so an empty list is null, never a measured $0.
    const deliveredPurchases =
      orders.length === 0 ? null : E.stats.sum(orders.map((o) => o.cost));
    // Menu price × bottles on hand, under its own name. This used to be
    // `revenue`, and the margin and COGS ratios divided by it: shelf value is
    // not a sale. It feeds no ratio.
    const shelfValueAtMenuPrice =
      inventory.length === 0
        ? null
        : E.stats.sum(inventory.map((i) => i.unitPrice * (i.qty || 0)));

    // ---- Cost of goods: the bottles the till moved, at what they cost. ----
    // Theoretical, sales-only cost (ADR 0298): POS sale rows net of POS void
    // returns, glass pours counted as the bottles they opened, times the
    // recorded unit cost from `resolveUnitCost` (inventory-cost.ts stays the
    // only place that decides a cost; OD-100 is untouched). Waste, breakage,
    // count corrections and sales outside the till are not in it.
    //
    // An item whose voids outweigh its sales in the window (ADR 0011 B19
    // returns whole bottles for a voided glass) adds nothing and is counted.
    //
    // An item that moved stock but is no longer active (deleted on
    // /inventory, a soft delete) is costed from its own row, as an active
    // one is: its row still records what it cost. Only an id with no row of
    // this house at all is "no longer in the books", counted apart, and it
    // withholds like any other item with no recorded cost.
    const byId = new Map(inventory.map((i) => [i.id, i]));
    const movedItems = (pos?.items ?? []).filter((s) => s.bottlesOut > 0);
    const retiredIds = movedItems
      .map((s) => s.inventoryId)
      .filter((id) => !byId.has(id));
    const retiredCost =
      retiredIds.length === 0
        ? new Map<string, SoldItemCost>()
        : await this.loadSoldItemCost(restaurantId, retiredIds);
    const soldRows = movedItems.map((s) => {
      const row = byId.get(s.inventoryId);
      const retired = row ? undefined : retiredCost?.get(s.inventoryId);
      const where: "active" | "retired" | "notInBooks" | "unread" = row
        ? "active"
        : retiredCost == null
          ? "unread"
          : retired == null
            ? "notInBooks"
            : retired.active
              ? "active"
              : "retired";
      const known = row ?? retired;
      return {
        bottlesOut: s.bottlesOut,
        unitCost: known?.unitCost ?? null,
        costBasis: known?.costBasis ?? ("unknown" as const),
        where,
      };
    });
    const soldCoverage = summarizeCostBasis(soldRows);
    // The rows the books hold, for the per-row sentence: an item with no
    // row, or whose row could not be read, has no row to describe.
    const rowCoverage = summarizeCostBasis(
      soldRows.filter((r) => r.where === "active" || r.where === "retired"),
    );
    const countWhere = (w: (typeof soldRows)[number]["where"]) =>
      soldRows.filter((r) => r.where === w).length;
    const cogsCoverageRead = {
      ...soldCoverage,
      bottlesSold: E.stats.sum(soldRows.map((r) => r.bottlesOut)),
      bottlesCosted: E.stats.sum(
        soldRows.filter((r) => r.unitCost != null).map((r) => r.bottlesOut),
      ),
      itemsNetReturned: (pos?.items ?? []).filter((s) => s.bottlesOut < 0)
        .length,
      /** Sold, no longer active, costed (or not) from their own row. */
      itemsNoLongerActive: countWhere("retired"),
      /** Sold, with no restaurant_inventory row of this house at all. */
      itemsNotInBooks: countWhere("notInBooks"),
      /** Sold, not active, and the read of their rows failed. */
      itemsCostUnread: countWhere("unread"),
    };
    // Counts of what the till sold are the till's too: withheld, not zeros.
    const cogsCoverage = withSales ? cogsCoverageRead : null;
    const posTraded = pos != null && (pos.checks > 0 || soldRows.length > 0);
    // Items the till took money for that moved no stock in the window: a
    // glass from a bottle opened before it, a mapped line flagged not-stock
    // (pos-hub skips its depletion), or a sale the ledger refused (ADR 0285).
    const soldWithoutMove = (pos?.items ?? []).filter(
      (s) => s.sales > 0 && s.bottlesOut <= 0,
    ).length;
    // Founder fork, 2026-10-04: "Withhold, say N of M (Recommended)". A total
    // over the items that happen to carry a cost is a floor wearing a
    // total's label (ADR 0053), so one uncosted item withholds it, and
    // `cogsCoverage` says how many of the items that sold are costed.
    // A till that traded but moved no stock at all has no cost to read:
    // `E.stats.sum([])` is 0, and $0 there would print an unknown cost as
    // nothing and a 100% margin (ADR 0051).
    const cogs =
      !posTraded || soldRows.length === 0 || soldCoverage.unpriced > 0
        ? null
        : E.stats.sum(
            soldRows.map((r) => r.bottlesOut * (r.unitCost as number)),
          );

    // ---- Sales: what the till took for stock items, net. ----
    // Σ line price × qty on closed, non-voided checks, for the lines that
    // name a stock item: before tax and surcharge, as /team reads it (AW17,
    // "Net sales (Recommended)"). Check-level discounts are not apportioned.
    // A line that names an item but cannot be read would make the total a
    // floor, so it withholds it. Closed checks that carried no line at all
    // may come from a feed that sends no line detail, so they are not read
    // as $0 either (PR #703's audit, correctness note 3).
    const revenue =
      pos == null ||
      pos.checks === 0 ||
      pos.lines === 0 ||
      pos.unreadableLines > 0
        ? null
        : E.stats.sum(pos.items.map((s) => s.sales));
    const salesCoverage =
      pos == null
        ? null
        : {
            checks: pos.checks,
            lines: pos.lines,
            unmappedLines: pos.unmappedLines,
            unmappedSales: pos.unmappedSales,
            unreadableLines: pos.unreadableLines,
            itemsSoldWithoutStockMove: soldWithoutMove,
          };

    // ---- The span the year is read from. ----
    // A house with two months of till history has two months of cost of
    // goods; reading that against today's stock as a year would understate
    // turns sixfold. So the cost is annualised from the span actually
    // observed, and withheld under four weeks.
    const spanDays =
      pos?.firstSaleAt == null
        ? null
        : Math.min(
            COGS_WINDOW_DAYS,
            Math.max(
              1,
              Math.round((Date.now() - Date.parse(pos.firstSaleAt)) / 86400000),
            ),
          );
    const cogsWindow =
      pos?.firstSaleAt == null || spanDays == null || !Number.isFinite(spanDays)
        ? null
        : {
            since: pos.firstSaleAt,
            days: spanDays,
            firstCheckAt: pos.firstCheckAt,
            firstMoveAt: pos.firstMoveAt,
          };
    // The span starts at the earlier of two clocks: sales at the first closed
    // check, cost of goods at the first POS stock move. When they are a day
    // or more apart, one figure holds days the other does not, and the basis
    // says which clock starts first and how many days later the other does.
    // It names no date: a date is a day of the house's clock (ADR 0296), and
    // this reader needs no zone, so it cuts no day of its own. Nothing here
    // corrects for the gap or measures its size.
    const spanGap = (() => {
      const c = Date.parse(pos?.firstCheckAt ?? "");
      const m = Date.parse(pos?.firstMoveAt ?? "");
      if (!Number.isFinite(c) || !Number.isFinite(m)) return null;
      const days = Math.round(Math.abs(m - c) / 86400000);
      if (days < 1) return null;
      return { checksFirst: c < m, days };
    })();
    const annualFactor =
      cogsWindow != null && cogsWindow.days >= MIN_ANNUALISED_SPAN_DAYS
        ? DAYS_PER_YEAR / cogsWindow.days
        : null;

    const marginDollars =
      cogs == null || revenue == null ? null : revenue - cogs;
    const annualCogs =
      cogs == null || annualFactor == null ? null : cogs * annualFactor;
    const annualMargin =
      marginDollars == null || annualFactor == null
        ? null
        : marginDollars * annualFactor;

    // The three capital ratios divide by today's inventory at cost, so they
    // also need every on-hand row costed; the margin ratios need only the
    // cost of what sold and the sales it sold for.
    const turnover =
      inventoryValue == null || annualCogs == null
        ? null
        : E.inventory.inventoryTurnover(annualCogs, inventoryValue);
    const dio =
      inventoryValue == null ||
      cogs == null ||
      annualFactor == null ||
      cogsWindow == null
        ? null
        : E.inventory.daysInventoryOutstanding(
            cogs,
            inventoryValue,
            cogsWindow.days,
          );
    const gmroi =
      inventoryValue == null || annualMargin == null
        ? null
        : E.inventory.gmroi(annualMargin, inventoryValue);
    const grossMargin =
      cogs != null && revenue != null && revenue > 0
        ? E.finance.grossMargin(cogs, revenue)
        : null;
    const cogsRatioVal =
      cogs != null && revenue != null && revenue > 0
        ? E.finance.cogsRatio(cogs, revenue)
        : null;
    const primeCost =
      cogs != null && revenue != null && revenue > 0
        ? E.finance.primeCostRatio(cogs, labor, revenue)
        : null;

    // Dead stock: on hand, but NOT MOVING. The previous definition was a
    // depth test (`qty > max(thresholdMin*3, 12)`) with no consumption join at
    // all, so a wine that sold every night but was stocked deep counted as
    // dead capital — while recommendations.service.ts rendered the total to
    // managers as "locked in slow inventory" and advised discounting the top
    // names to cost. Applied to a fast mover that advice destroys margin, so
    // the join is the fix rather than the label: the recommendation attached to
    // this number is only sound for genuinely idle stock.
    //
    // A bottle counts as moving if EITHER its inventory row or its master wine
    // saw consumption in the window — over-matching risks understating dead
    // capital, under-matching risks telling a manager to discount a best
    // seller, and only one of those two errors is expensive.
    const movedInventoryIds = new Set<string>();
    const movedMasterWineIds = new Set<string>();
    for (const c of consumption) {
      // Movement is a serving or a millilitre, not a bottle figure: a wine
      // sold only by the glass moved, whatever its size (ADR 0297).
      if ((c.servings ?? 0) <= 0 && (c.volumeMl ?? 0) <= 0) continue;
      if (c.inventoryId) movedInventoryIds.add(c.inventoryId);
      if (c.masterWineId) movedMasterWineIds.add(c.masterWineId);
    }
    // No movement recorded ANYWHERE is not evidence that nothing moved — it is
    // a restaurant with no POS/consumption feed (a failed or refused read of
    // the log no longer lands here: it throws, ADR 0292 fork 3). Zero
    // rows would otherwise mark the entire cellar dead and put the whole
    // inventory value in front of a manager as idle capital. Null says "we
    // have no idea", which is the truth (ADR 0020).
    const hasMovementSignal =
      movedInventoryIds.size > 0 || movedMasterWineIds.size > 0;
    // A failed active read is no cellar to compare movement against, not a
    // cellar where nothing is idle: [] here summed to $0 (ADR 0067).
    const deadStock =
      !hasMovementSignal || inventoryFailed
        ? []
        : inventory
            .filter(
              (i) =>
                i.qty > 0 &&
                !movedInventoryIds.has(i.id) &&
                !(i.masterWineId && movedMasterWineIds.has(i.masterWineId)),
            )
            .map((i) => ({
              name: i.name,
              value: i.inventoryValue,
              qty: i.qty,
              costBasis: i.costBasis,
            }))
            // Nulls sort last rather than poisoning the comparator with NaN;
            // among themselves the unpriced rows rank by how many bottles are
            // idle, which is the only thing about them we do know.
            .sort((a, b) =>
              a.value == null || b.value == null
                ? (a.value == null ? 1 : 0) - (b.value == null ? 1 : 0) ||
                  b.qty - a.qty
                : b.value - a.value,
            );
    // Same argument as inventoryValue: capital we cannot price is not $0 of
    // capital. recommendations.service.ts guards this rule with
    // `(deadStockCapital ?? 0) > 0`, so a null correctly withholds the
    // "discount these to cost" advice rather than attaching it to a guess.
    const deadStockPriced = deadStock.every((d) => d.value != null);
    const deadStockCapital =
      hasMovementSignal && !inventoryFailed && deadStockPriced
        ? E.stats.sum(deadStock.map((d) => d.value as number))
        : null;

    const plural = (n: number, one: string, many: string) =>
      `${n} ${n === 1 ? one : many}`;
    const cogsHead = `POS bottles out × recorded unit cost (trailing ${COGS_WINDOW_DAYS}d; POS sale rows net of POS void returns, glass pours as the bottles they opened; waste, counts and sales outside the till excluded; a till line whose stock the ledger did not move adds no cost, and is counted only when its item moved none at all)`;
    const gone = cogsCoverageRead.itemsNotInBooks;
    const unread = cogsCoverageRead.itemsCostUnread;
    const retiredRows = cogsCoverageRead.itemsNoLongerActive;
    // A per-row sentence only for the rows the books hold.
    const rowSentence =
      rowCoverage.total === 0 ? "" : costBasisSentence(rowCoverage);
    const retiredClause =
      retiredRows > 0
        ? `; ${plural(retiredRows, "of these rows is", "of these rows are")} no longer active and read all the same`
        : "";
    const goneClause =
      gone > 0
        ? `${rowSentence ? "; " : ""}${plural(gone, "item", "items")} that sold ${gone === 1 ? "is" : "are"} no longer in the books (no inventory row of this house), so nothing records what ${gone === 1 ? "it" : "they"} cost`
        : "";
    const spanClause =
      spanGap == null
        ? ""
        : spanGap.checksFirst
          ? `; sales start at the first closed check in the window and stock moves at the first POS ledger row ${plural(spanGap.days, "day", "days")} later, so cost of goods holds no stock move from those days while sales and the span annualised include them`
          : `; stock moves start at the first POS ledger row in the window and sales at the first closed check ${plural(spanGap.days, "day", "days")} later, so sales hold no check from those days while cost of goods and the span annualised include them`;
    const cogsBasis = !withSales
      ? `${cogsHead} — ${SALES_WITHHELD}`
      : pos == null
        ? `${cogsHead} — null: the POS sales read failed, and $0 would claim nothing sold`
        : !posTraded
          ? `${cogsHead} — null: the POS recorded no closed check and moved no stock in the window, which is either no till feed or no trading`
          : soldRows.length === 0
            ? soldWithoutMove > 0
              ? `${cogsHead} — null: ${plural(soldWithoutMove, "item", "items")} sold at the till but the POS moved no stock for any item, so the cost of what sold is unknown, and $0 would print it as nothing`
              : `${cogsHead} — null: ${plural(pos.checks, "closed check", "closed checks")}, but no line sold a stock item and the POS moved no stock, which is either no stocked item sold or no POS mapping resolving one`
            : unread > 0
              ? `${cogsHead} — null: ${plural(unread, "item", "items")} that sold ${unread === 1 ? "is" : "are"} no longer active, and the read of ${unread === 1 ? "its row" : "their rows"} failed, so ${unread === 1 ? "its" : "their"} cost is unknown and a total would be a floor`
              : cogs == null
                ? `${cogsHead} — null: ${soldCoverage.priced} of ${soldCoverage.total} items that sold carry a recorded cost, so a total would be a floor (ADR 0053). ${rowSentence}${retiredClause}${goneClause}`
                : `${cogsHead} — ${plural(soldCoverage.total, "item", "items")}, ${plural(cogsCoverageRead.bottlesSold, "bottle", "bottles")} out; ${rowSentence}${retiredClause}${soldWithoutMove > 0 ? `; ${plural(soldWithoutMove, "item", "items")} sold without moving stock, and ${soldWithoutMove === 1 ? "its" : "their"} cost is not in it` : ""}${spanClause}`;
    const salesHead = `POS line price × qty for lines naming a stock item, on closed, non-voided checks (trailing ${COGS_WINDOW_DAYS}d; net: before tax and surcharge, check discounts not apportioned)`;
    const revenueBasis = !withSales
      ? `${salesHead} — ${SALES_WITHHELD}`
      : pos == null
        ? `${salesHead} — null: the POS sales read failed, and $0 would claim nothing sold`
        : pos.checks === 0
          ? `${salesHead} — null: no closed POS check in the window, which is either no till feed or no trading`
          : pos.lines === 0
            ? `${salesHead} — null: ${plural(pos.checks, "closed check", "closed checks")}, but none carried a line, so the feed may carry no line detail and $0 would claim nothing sold`
            : pos.unreadableLines > 0
              ? `${salesHead} — null: ${plural(pos.unreadableLines, "line names", "lines name")} a stock item but cannot be read, so a total would be a floor`
              : `${salesHead} — ${plural(pos.checks, "check", "checks")}; ${plural(pos.unmappedLines, "line", "lines")} naming no stock item left out`;

    return {
      basis: {
        cogs: cogsBasis,
        revenue: revenueBasis,
        // What these two were called before ADR 0298, and what they are.
        shelfValueAtMenuPrice: inventoryFailed
          ? "menu price × on-hand qty — null: the active inventory read failed; feeds no ratio"
          : shelfValueAtMenuPrice == null
            ? "menu price × on-hand qty — null: no inventory row was returned, which is either an empty cellar or a read that failed; feeds no ratio"
            : `menu price × on-hand qty — ${plural(inventory.length, "inventory row", "inventory rows")} valued; a shelf value, not a sale, and it feeds no ratio`,
        deliveredPurchases:
          deliveredPurchases == null
            ? `delivered procurement_orders (trailing ${COGS_WINDOW_DAYS}d) — null: no delivered order was returned, which is either no purchasing or a read that failed; feeds no ratio`
            : `delivered procurement_orders (trailing ${COGS_WINDOW_DAYS}d) — ${plural(orders.length, "order", "orders")} summed; what was bought, not what sold, and it feeds no ratio`,
        // This string used to read "on-hand qty × WAC (lot rollup)"
        // unconditionally while ~70 of 72 rows were valued off a fabricated
        // 0.6 × menu price. A basis now describes the rows it covered.
        inventoryValue: inventoryFailed
          ? "on-hand qty × unit cost — null: the active inventory read failed"
          : `on-hand qty × unit cost — ${costBasisSentence(costCoverage)}`,
        deadStock: inventoryFailed
          ? `on-hand qty > 0 with zero wine_consumption_log movement in ${DEAD_STOCK_WINDOW_DAYS}d — null: the active inventory read failed, so no idle row can be named`
          : `on-hand qty > 0 with zero wine_consumption_log movement in ${DEAD_STOCK_WINDOW_DAYS}d; null when the restaurant records no movement at all, or when any idle row has no recorded cost`,
        costDerived: `grossMarginDollars, grossMargin, cogsRatio and primeCostRatio are null unless cogs and revenue are both known (primeCostRatio adds the labour figure the caller passed, ${labor}; with 0 it equals cogsRatio). inventoryTurnover, daysInventoryOutstanding and gmroi also need every on-hand row costed (ADR 0051) and at least ${MIN_ANNUALISED_SPAN_DAYS} days of POS sales: the cost of the observed span is annualised (${cogsWindow == null ? "no span observed" : `${cogsWindow.days} days observed`}) against today's inventory value, not an average. deadStockCapital needs every idle row costed`,
      },
      /** True when the till was not read for this caller (ADR 0290 §5). */
      salesWithheld: !withSales,
      // A failed read is no cellar, not an empty one: a coverage of zero rows
      // would print "no on-hand item carries a recorded cost" (PR #617's
      // audit at 90b7dadff, correctness note 3). basis.inventoryValue says why.
      costCoverage: inventoryFailed ? null : costCoverage,
      inventoryValue,
      cogs,
      cogsCoverage,
      revenue,
      salesCoverage,
      cogsWindow,
      shelfValueAtMenuPrice,
      deliveredPurchases,
      grossMarginDollars: marginDollars,
      grossMargin,
      cogsRatio: cogsRatioVal,
      primeCostRatio: primeCost,
      inventoryTurnover: turnover,
      daysInventoryOutstanding: dio,
      gmroi,
      deadStockCapital,
      deadStockTop: deadStock.slice(0, 10),
      generatedAt: new Date().toISOString(),
    };
  }

  // =========================================================================
  // 2. Inventory science — per-SKU replenishment & classification
  // =========================================================================

  async getInventoryScience(
    restaurantId: string,
    opts: { serviceLevel?: number; leadTimeDays?: number } = {},
  ) {
    const serviceLevel = opts.serviceLevel ?? 0.95;
    const leadTime = opts.leadTimeDays ?? 7;
    const sinceDays = 90;

    const [inventory, consumption] = await Promise.all([
      this.loadInventory(restaurantId),
      this.loadConsumption(restaurantId, sinceDays),
    ]);

    // Demand series per master wine.
    const demandByWine = new Map<
      string,
      Array<{ date: string; value: number }>
    >();
    for (const c of consumption) {
      if (!c.masterWineId || c.qty == null) continue;
      const arr = demandByWine.get(c.masterWineId) || [];
      arr.push({ date: c.date, value: c.qty });
      demandByWine.set(c.masterWineId, arr);
    }
    // A wine with any line that carries no bottle figure has no demand to
    // reorder on: its counted lines alone would understate it (ADR 0297).
    const unknownDemand = this.uncountedWines(consumption);
    const unitsCoverage = summarizeUnits(consumption);

    const skus = inventory.map((i) => {
      const rows = demandByWine.get(i.masterWineId || "") || [];
      const { values } = this.toDailySeries(rows, sinceDays);
      const profile = E.inventory.demandProfile(values) || {
        mean: 0,
        stdev: 0,
        cv: null,
      };
      const rop = E.inventory.reorderPoint({
        serviceLevel,
        avgDemandPerPeriod: profile.mean,
        demandStdev: profile.stdev,
        avgLeadTime: leadTime,
      });
      const stockoutProb = E.inventory.stockoutProbability({
        onHand: i.qty,
        avgDemandPerPeriod: profile.mean,
        demandStdev: profile.stdev,
        leadTime,
      });
      const doc = E.inventory.daysOfCover(i.qty, profile.mean);
      const annualDemand = profile.mean * 365;
      const orderingCost = 25; // fixed cost per PO (assumption; configurable)
      // EOQ's holding term is a fraction of unit cost. With no cost there is
      // no holding cost and therefore no order quantity to state.
      const holdingPerUnit =
        i.unitCost == null ? null : i.unitCost * this.HOLDING_RATE;
      const eoq =
        annualDemand > 0 && holdingPerUnit != null && holdingPerUnit > 0
          ? E.inventory.eoq(annualDemand, orderingCost, holdingPerUnit)
          : null;

      return {
        id: i.id,
        name: i.name,
        onHand: i.qty,
        avgDailyDemand: profile.mean,
        demandCv: profile.cv,
        xyzClass: E.inventory.xyzClassify(profile.cv),
        daysOfCover: doc,
        reorderPoint: rop?.reorderPoint ?? null,
        safetyStock: rop?.safetyStock ?? null,
        stockoutProbability: stockoutProb,
        eoq: eoq?.eoq ?? null,
        needsReorder: rop ? i.qty <= rop.reorderPoint : false,
        unitCost: i.unitCost,
        costBasis: i.costBasis,
        inventoryValue: i.inventoryValue,
        abcClass: null as "A" | "B" | "C" | null,
        demandUnknown: false,
        ...(unknownDemand.has(i.masterWineId || "")
          ? {
              avgDailyDemand: null,
              demandCv: null,
              xyzClass: "unknown" as const,
              daysOfCover: null,
              reorderPoint: null,
              safetyStock: null,
              stockoutProbability: null,
              eoq: null,
              needsReorder: false,
              demandUnknown: true,
            }
          : {}),
      };
    });
    const unassessed = skus.filter((s) => s.demandUnknown).length;

    // ABC by inventory value. Every class is a cut on cumulative SHARE OF THE
    // TOTAL, so one unpriced row moves every other row's class: the total is
    // unknown, and a Pareto over an unknown total is not a Pareto. Rather than
    // classify the priced subset and present it as the cellar's ABC, the whole
    // column goes null and the basis says why (ADR 0051).
    const costCoverage = summarizeCostBasis(inventory.filter((i) => i.qty > 0));
    if (costCoverage.complete) {
      // Rows holding no bottles are worth 0 whatever they cost — a knowable
      // zero, not a guess — so they take part in the ranking without needing
      // a price.
      const abc = E.inventory.abcClassify(
        inventory.map((i) => ({ item: i.id, value: i.inventoryValue ?? 0 })),
      );
      const abcByItem = new Map(abc.map((a) => [a.item, a.class]));
      for (const s of skus) s.abcClass = abcByItem.get(s.id) || "C";
    }

    // Highest risk first, and within a tie the order is the data's, never the
    // database's: sorted by probability alone, a tie kept whatever order
    // loadInventory returned, so the cut below listed two of Tuzlu's five
    // wines tied at 27% under "the 25 at the highest risk" (A-070, ADR 0272).
    const reorderList = skus
      .filter((s) => s.needsReorder)
      .sort(E.byStockoutRisk);

    return {
      params: {
        serviceLevel,
        leadTimeDays: leadTime,
        demandWindowDays: sinceDays,
      },
      // This endpoint carried no `basis` at all, which made its cost-derived
      // columns unreadable: nothing said where `inventoryValue` came from.
      basis: {
        demand: `bottles/day over ${sinceDays}d — ${unitsBasisSentence(unitsCoverage)}${unassessed > 0 ? `; ${unassessed} row(s) are unassessed (skus[].demandUnknown): their demand, cover, reorder point and stockout risk are null and they are never put on the reorder list` : ""}`,
        reorderScience: `King safety stock at serviceLevel ${serviceLevel}, lead time ${leadTime}d — demand-derived, unaffected by cost`,
        inventoryValue: `on-hand qty × unit cost — ${costBasisSentence(costCoverage)}`,
        costDerived:
          "skus[].inventoryValue, skus[].unitCost and skus[].eoq are null for any row with no recorded cost; skus[].abcClass is null for EVERY row unless the whole cellar is priced, because ABC cuts on share of a total (ADR 0051)",
      },
      costCoverage,
      unitsCoverage,
      skuCount: skus.length,
      unassessed,
      reorderCount: reorderList.length,
      // 25, extended through any tie at row 25 — "the N at the highest risk"
      // is only true when no row tied with the last one listed was left out.
      // Never through a tie at 0%: that group is every wine with no demand
      // and nothing on hand, it carries no risk to rank, and extending
      // through it listed all of them (ADR 0272, fork 3 bound).
      reorderList: E.cutKeepingTies(
        reorderList,
        25,
        (s) => s.stockoutProbability,
        { extendOnlyAbove: 0 },
      ),
      skus: skus
        // Unpriced rows sort last instead of turning the comparator into NaN.
        .sort((a, b) =>
          a.inventoryValue == null || b.inventoryValue == null
            ? (a.inventoryValue == null ? 1 : 0) -
                (b.inventoryValue == null ? 1 : 0) || b.onHand - a.onHand
            : b.inventoryValue - a.inventoryValue,
        )
        .slice(0, 200),
      generatedAt: new Date().toISOString(),
    };
  }

  // =========================================================================
  // 3. Risk profile — the trader/PE lens
  // =========================================================================

  async getRiskProfile(restaurantId: string, opts: SalesGate = {}) {
    // The concentration is read from the till, so a caller without the sales
    // class gets no till read and no concentration (ADR 0290 §5). Vendor
    // concentration and demand risk do not read the till.
    const withSales = opts.withSales === true;
    const [inventoryRead, orders, consumption, pos] = await Promise.all([
      this.loadInventoryRead(restaurantId),
      this.loadDeliveredOrders(restaurantId, 365),
      this.loadConsumption(restaurantId, 90),
      withSales
        ? this.loadPosSales(restaurantId, CONCENTRATION_WINDOW_DAYS)
        : Promise.resolve(null),
    ]);
    const inventory = inventoryRead.items;

    // Vendor concentration (HHI on spend share).
    const spendByVendor = new Map<string, number>();
    for (const o of orders)
      spendByVendor.set(
        o.providerId,
        (spendByVendor.get(o.providerId) || 0) + o.cost,
      );
    const vendorWeights = Array.from(spendByVendor.values());
    const hhi = E.finance.herfindahlIndex(vendorWeights);
    const effectiveVendors = E.finance.effectiveCount(vendorWeights);
    const cr4 = E.finance.concentrationRatio(vendorWeights, 4);

    // Revenue concentration across stock items: what the till sold of each
    // over 90 days (ADR 0298). It was menu price × bottles on hand, which
    // measures where the shelf value sits, not where the sales come from.
    // The weights are the items the till can sell: every active item a POS
    // mapping points at, with 0 when it sold nothing, plus any item that
    // sold (active or not, mapped now or not). An active row no mapping
    // points at is left out: the till cannot name it, so its 0 is not a
    // sales fact, and each such row would push the Gini up by itself
    // (G' = (nG + k)/(n + k) for k zeros: Tuzlu's 18 unmapped menu rows,
    // A-013, would lift 0.565 to about 0.62, over the rule's 0.6 line).
    // No till read, no closed check, or no line naming a stock item is no
    // answer rather than a perfectly even house (all-zero weights give 0).
    // Nor is a failed active-inventory read: `activeIds` would be empty, every
    // mapped item that sold nothing would drop out, and the Gini would be the
    // sellers' alone (CI gate at fd0a57669; ADR 0067).
    const activeIds = new Set(inventory.map((i) => i.id));
    const weighed = (pos?.items ?? []).filter(
      (s) => s.sales > 0 || (s.mapped && activeIds.has(s.inventoryId)),
    );
    const weighedIds = new Set(weighed.map((s) => s.inventoryId));
    const activeNotWeighed = inventory.filter(
      (i) => !weighedIds.has(i.id),
    ).length;
    const anyItemSale = weighed.some((s) => s.sales > 0);
    // A mapped, active item whose voids outweigh its sales in the window has
    // a negative net. It sold nothing, so it weighs 0 like any silent mapped
    // item: giniCoefficient drops a negative value (engine/risk.ts) and
    // herfindahlIndex drops anything not positive (engine/finance.ts), so
    // unclamped it would leave the Gini's count while "items weighed" kept it.
    const skuRevenue =
      pos == null || inventoryRead.failed || pos.checks === 0 || !anyItemSale
        ? null
        : weighed.map((s) => Math.max(0, s.sales));
    const gini = skuRevenue == null ? null : E.risk.giniCoefficient(skuRevenue);
    const skuHhi =
      skuRevenue == null ? null : E.finance.herfindahlIndex(skuRevenue);
    const itemsWithSales =
      skuRevenue == null ? null : skuRevenue.filter((v) => v > 0).length;
    const concentrationBasis = !withSales
      ? `POS line sales per stock item over ${CONCENTRATION_WINDOW_DAYS}d — ${SALES_WITHHELD}`
      : pos == null
        ? `POS line sales per stock item over ${CONCENTRATION_WINDOW_DAYS}d — null: the POS sales read failed`
        : inventoryRead.failed
          ? `POS line sales per stock item over ${CONCENTRATION_WINDOW_DAYS}d — null: the active inventory read failed, so which mapped items sold nothing cannot be told`
          : pos.checks === 0
            ? `POS line sales per stock item over ${CONCENTRATION_WINDOW_DAYS}d — null: no closed POS check in the window`
            : !anyItemSale
              ? `POS line sales per stock item over ${CONCENTRATION_WINDOW_DAYS}d — null: ${pos.checks} closed ${pos.checks === 1 ? "check" : "checks"}, but no line sold a stock item`
              : `POS line sales per stock item over ${CONCENTRATION_WINDOW_DAYS}d — ${skuRevenue?.length ?? 0} items weighed, ${itemsWithSales ?? 0} with a sale; an active item a POS mapping points at weighs 0 when it sold nothing, and ${activeNotWeighed} active ${activeNotWeighed === 1 ? "item" : "items"} no mapping points at and that sold nothing ${activeNotWeighed === 1 ? "is" : "are"} left out, since the till cannot sell ${activeNotWeighed === 1 ? "it" : "them"}`;

    // Daily revenue series → returns → VaR / Sharpe / drawdown. Counted
    // lines only; `basis.demand` names any that carry no bottle figure.
    const unitsCoverage = summarizeUnits(consumption);
    const revRows = consumption
      .filter((c) => c.qty != null)
      .map((c) => ({
        date: c.date,
        value: c.qty as number, // bottles/day as the "return-generating" flow
      }));
    const { values: dailyDemand } = this.toDailySeries(revRows, 90);
    const returns: number[] = [];
    for (let i = 1; i < dailyDemand.length; i++) {
      if (dailyDemand[i - 1] > 0)
        returns.push(
          (dailyDemand[i] - dailyDemand[i - 1]) / dailyDemand[i - 1],
        );
    }
    const levels: number[] = [];
    let cum = 0;
    for (const v of dailyDemand) {
      cum += v;
      levels.push(cum);
    }

    return {
      basis: {
        demand: `demandRisk is over bottles/day across 90d — ${unitsBasisSentence(unitsCoverage, "series")}`,
      },
      vendorConcentration: {
        hhi,
        hhiPoints: hhi === null ? null : Math.round(hhi * 10000),
        effectiveVendors,
        cr4,
        vendorCount: vendorWeights.length,
        interpretation:
          hhi === null
            ? "insufficient data"
            : hhi > 0.25
              ? "highly concentrated — single-vendor risk"
              : hhi > 0.15
                ? "moderately concentrated"
                : "competitive / diversified",
      },
      /** True when the till was not read for this caller (ADR 0290 §5). */
      salesWithheld: !withSales,
      revenueConcentration: {
        gini,
        hhi: skuHhi,
        itemsWeighed: skuRevenue == null ? null : skuRevenue.length,
        itemsWithSales,
        activeItemsNotWeighed: skuRevenue == null ? null : activeNotWeighed,
        basis: concentrationBasis,
        interpretation:
          gini === null
            ? "insufficient data"
            : gini > 0.6
              ? "revenue rides on very few SKUs"
              : gini > 0.4
                ? "moderate concentration"
                : "well-distributed",
      },
      demandRisk: {
        historicalVar95: E.risk.historicalVar(returns, 0.95),
        parametricVar95: E.risk.parametricVar(returns, 0.95),
        conditionalVar95: E.risk.conditionalVar(returns, 0.95),
        volatility: E.risk.volatility(returns),
        sharpe: E.risk.sharpeRatio(returns),
        sortino: E.risk.sortinoRatio(returns),
        maxDrawdown: E.risk.maxDrawdown(levels)?.maxDrawdown ?? null,
        sampleDays: dailyDemand.length,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  // =========================================================================
  // 4. Forecast — demand projection (aggregate or per SKU)
  // =========================================================================

  async getDemandForecast(
    restaurantId: string,
    opts: { masterWineId?: string; horizon?: number } = {},
  ) {
    const horizon = opts.horizon ?? 14;
    const sinceDays = 120;
    const consumption = await this.loadConsumption(restaurantId, sinceDays);
    const scoped = consumption.filter(
      (c) => !opts.masterWineId || c.masterWineId === opts.masterWineId,
    );
    // Counted lines only. One wine with a line that carries no bottle figure
    // is not projected at all; the house series names the gap (ADR 0297).
    const unitsCoverage = summarizeUnits(scoped);
    const unmeasuredWine = !!opts.masterWineId && !unitsCoverage.complete;
    const rows = scoped
      .filter((c) => c.qty != null)
      .map((c) => ({ date: c.date, value: c.qty as number }));
    const { dates, values } = this.toDailySeries(rows, sinceDays);

    // Try weekly-seasonal Holt-Winters; fall back to Holt then SES.
    // `warmup` is the seeding window each model reads before its recursion can
    // predict anything out-of-sample — accuracy is scored past it (ADR 0064).
    const period = 7;
    let model = "holt_winters";
    let result = E.forecast.holtWintersAdditive(
      values,
      period,
      { alpha: 0.3, beta: 0.05, gamma: 0.3 },
      horizon,
    );
    if (!result) {
      model = "holt_linear";
      const holt = E.forecast.holtLinear(values, 0.4, 0.1, horizon);
      result = holt ? { ...holt, seasonals: [] as number[] } : null;
    }
    if (!result) {
      model = "ses";
      const ses = E.forecast.simpleExponentialSmoothing(values, 0.4, horizon);
      result = ses
        ? {
            fitted: ses.fitted,
            forecast: ses.forecast,
            level: 0,
            trend: 0,
            seasonals: [],
            warmup: ses.warmup,
          }
        : null;
    }

    // Rolling one-step-ahead accuracy: each fitted[i] is a prediction of
    // values[i] made from values[0..i-1] only. The seeding window is excluded
    // because those fitted values are in-sample by construction, and `from: w`
    // holds the seasonal-naive denominator to that same window — scoring the
    // numerator on [w, n) against a benchmark drawn from [period, n) would
    // compare two different stretches of trade (ADR 0064).
    let accuracy: {
      mae: number | null;
      rmse: number | null;
      mape: number | null;
      maseVsSeasonalNaive: number | null;
      basis: string;
      scoredPoints: number;
    } | null = null;
    // A short history is not scored either: an error measured against it
    // would be a claim about sales that were never counted.
    if (result && !unmeasuredWine) {
      const w = Math.min(result.warmup, values.length);
      const actual = values.slice(w);
      const predicted = result.fitted.slice(w);
      // `toDailySeries` zero-fills, so a restaurant (or SKU) with no
      // consumption yields an all-zero window. MAE and RMSE would both answer
      // 0 there — a *perfect forecast* claimed over a series holding no
      // observation. An unknown is an em dash, never a zero (ADR 0051).
      const hasSignal = actual.some((v) => v !== 0);
      accuracy = hasSignal
        ? {
            mae: E.forecast.mae(actual, predicted),
            rmse: E.forecast.rmse(actual, predicted),
            mape: E.forecast.mape(actual, predicted),
            maseVsSeasonalNaive: E.forecast.mase(
              actual,
              predicted,
              values,
              period,
              w,
            ),
            basis: "rolling_one_step_ahead",
            scoredPoints: actual.length,
          }
        : {
            mae: null,
            rmse: null,
            mape: null,
            maseVsSeasonalNaive: null,
            basis: "no_observations_in_scored_window",
            scoredPoints: 0,
          };
    }

    const futureDates: string[] = [];
    const today = new Date();
    for (let h = 1; h <= horizon; h++)
      futureDates.push(
        new Date(today.getTime() + h * 86400000).toISOString().substring(0, 10),
      );

    // `toDailySeries` zero-fills, so a restaurant with no consumption feed
    // still hands Holt-Winters 120 numbers and HW dutifully "fits" them. The
    // arithmetic is sound and the answer is not: a projection of zero built on
    // a log holding no observation is not a forecast of no demand, it is the
    // absence of any demand signal — and `totalForecastDemand: 0` put that
    // absence in front of a manager as a prediction. `accuracy` already refuses
    // to score this window (`no_observations_in_scored_window` below); the
    // projection itself must refuse too, or the page reads a flat zero line as
    // a claim about next week (ADR 0020).
    const hasObservation = values.some((v) => v !== 0);
    const projection = hasObservation && !unmeasuredWine ? result : null;

    return {
      // `model` used to report the LAST model attempted even when none of the
      // three fitted, so a caller read "ses" and had no way to learn that SES
      // had refused the history too. When nothing is projected there is no
      // model, and `modelFitted` says so in one field a consumer cannot miss.
      model: projection ? model : null,
      modelFitted: !!projection,
      masterWineId: opts.masterWineId ?? "all",
      horizon,
      history: { dates, values },
      forecast:
        projection?.forecast.map((v, i) => ({
          date: futureDates[i],
          value: Math.max(0, v),
        })) ?? [],
      // This was `: 0` — a zero standing in for an absent model, which reads as
      // "we project you will sell nothing" when the truth is "there is nothing
      // here to project from". Nothing was projected, so nothing is totalled.
      totalForecastDemand: projection
        ? E.stats.sum(projection.forecast.map((v) => Math.max(0, v)))
        : null,
      basis: {
        demand: `bottles/day over ${sinceDays}d, zero-filled to a dense daily series — ${unitsBasisSentence(unitsCoverage, "series")}${unmeasuredWine ? "; nothing is projected from this short series" : ""}`,
        model: projection
          ? `${model} fitted on ${values.length} days of history`
          : unmeasuredWine
            ? "no model fitted — this wine has lines that carry no bottle figure, so its history is short by an unknown amount and nothing is projected from it"
            : hasObservation
              ? "no model fitted — Holt-Winters, Holt and SES each refused this history, so no line is projected and no total is claimed"
              : `no model fitted — every one of the ${values.length} days of history reads zero, so there is no demand signal to project from`,
        total: projection
          ? `sum of the ${horizon}-day forecast, each day floored at 0`
          : "null — there is no projection to total",
      },
      accuracy,
      generatedAt: new Date().toISOString(),
    };
  }
}
