import {
  Injectable,
  Logger,
  HttpException,
  BadRequestException,
  ConflictException,
  HttpStatus,
  Optional,
  Inject,
  forwardRef,
} from "@nestjs/common";
import { bucketActivity, houseZoneOrRefuse, pouredBy, readLedgerPages, splitBySource, type LedgerRow, type PourDraw, type PouredBy, type SourceSplit } from "./item-activity-days";
import { readHouseThresholdMin } from "./house-par";
import { readHouseMoneyCode } from "./house-stated-cost";
import { DatabaseService } from "../database/database.service";
import { readViewWhole } from "./read-view-whole";
import { foldRollupByGood } from "./fold-rollup";

// Kept importable from here for existing callers; it lives in its own module
// so the pricing reads can use it without loading this service's graph.
export { foldRollupByGood };
import { OrchestratorService } from "../common/orchestrator/orchestrator.service";
import { LowStockAlertsService } from "../notifications/low-stock-alerts.service";
import { WineSubmissionsService } from "../wines/wine-submissions.service";
import { PhotoCountService } from "./photo-count.service";
import { NfEventRef } from "../common/model-client/model-client.service";
import { NfVerdictService } from "../common/model-client/nf-verdict.service";
import { HUMAN_COUNT_BASIS, humanCountVerdict } from "./photo-count-verdict";
import { mapStockCountResult } from "./stock-count-result";
import {
  setHouseMenuPrice,
  type HousePriceResult,
} from "../pricing/house-menu-price";
import { assertInventoryBelongsToRestaurant } from "../common/tenant/assert-inventory-belongs-to-restaurant";
import {
  enqueueHouseItemResearch,
  readHouseItemResearch,
  type HouseItemResearchView,
} from "./house-item-research";
import { classifyStock } from "../common/stock-status";
import { countsAsBottles, sumBottles } from "../common/counts-as-bottles";
import { seesHouseAmounts } from "../dashboard/amounts-for-role";
import {
  SETTLED_PRICES,
  settledMovesFrom,
  type SettledMove,
  type SettledLot,
  type SettledRow,
} from "./settled-price-moves";

import { confirmedWinePourFrom, POUR_MAX_ML, POUR_MIN_ML } from "../pricing/target-margin.service";
import {
  CreateInventoryItemDto,
  UpdateInventoryItemDto,
  MapToastItemDto,
  BulkMapToastItemsDto,
  BulkCreateInventoryItemsDto,
  BulkInventoryLineDto,
} from "./dto/inventory.dto";

/** Settled-price rows read per page, and pages (newest first) read for the list. */
const SETTLED_PAGE = 1000;
const SETTLED_READ_PAGES = 5;

const ML_PER_OZ = 29.5735;
/** A house item id's shape; anything else is refused before it reaches Postgres. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function roundOz(ml: number): number {
  return Math.round((ml / ML_PER_OZ) * 10) / 10;
}


// One refusal for every spent pour key: a key whose pour is in another house
// (it reads as missing here), one whose pour cannot be read, and one spent on
// a different pour answer alike, so the reply never says which.
const POUR_KEY_ALREADY_USED =
  "This request's key was already used, so nothing new was poured. Read the item again before pouring.";
@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    private readonly dbService: DatabaseService,
    @Optional()
    @Inject(OrchestratorService)
    private readonly orchestratorService?: OrchestratorService,
    @Optional()
    @Inject(forwardRef(() => LowStockAlertsService))
    private readonly lowStockAlerts?: LowStockAlertsService,
    // Optional so the existing unit specs can construct the service with only a
    // DatabaseService. Nest always injects it in the real app (InventoryModule
    // imports WinesModule); only the wineDraft path needs it.
    @Optional()
    @Inject(WineSubmissionsService)
    private readonly wineSubmissions?: WineSubmissionsService,
    @Optional()
    @Inject(PhotoCountService)
    private readonly photoCountService?: PhotoCountService,
    // Optional for the same reason as the rest: the unit specs construct this
    // service with a DatabaseService alone, and the grading path is not what
    // they exercise.
    @Optional()
    @Inject(NfVerdictService)
    private readonly nfVerdicts?: NfVerdictService,
  ) {}

  private mapInventoryItem(
    row: Record<string, any>,
    rollup?: Record<string, any>,
    locations?: any[],
    analytics?: Record<string, any>,
    // G15: omitted = never read; false = read failed, so not 0 or [].
    reads?: { rollup?: boolean; locations?: boolean },
    settled?: SettledMove,
  ): Record<string, any> {
    const rollupFailed = reads?.rollup === false;
    const locationsFailed = reads?.locations === false;
    const wineBottleMl = row.master_wine_library?.bottle_size_ml ?? 750;
    const defaultPourMl = row.restaurants?.default_pour_ml ?? 150;
    const effectiveBottleSizeMl = row.bottle_size_ml ?? wineBottleMl;
    const pourSizeMl = row.pour_size_ml ?? defaultPourMl;
    const glassesPerBottle =
      row.glasses_per_bottle_override ??
      (pourSizeMl > 0
        ? Math.floor(effectiveBottleSizeMl / pourSizeMl)
        : undefined);

    // Extract wine name before stripping the nested master_wine_library object.
    // Prefer the denormalized column; fall back to the joined library row.
    const wineName: string | null =
      row.wine_name || row.master_wine_library?.name || null;

    // BOTH NAMES TRAVEL (ADR 0124, the naming rule, founder 2026-09-05: "both
    // names searchable"). `wineName` above collapses the two into whichever one
    // is shown, so on its own it makes the OTHER one unfindable: a house that
    // renames "1988 Wine X" to "Wine X" could no longer search for "1988".
    // `libraryName` is the library's own name, carried beside the alias and
    // NEVER shown in its place -- the display is the house's, the search is
    // both. Null when the row has no library name to differ from.
    const libraryName: string | null = row.master_wine_library?.name ?? null;
    const houseAlias: string | null = row.wine_name || null;

    // Market price + markup live on the joined wine library / inventory row —
    // capture them BEFORE the nested library object is stripped below, or they are lost.
    const retailPriceAvg: number | null =
      row.master_wine_library?.retail_price_avg ?? null;
    const markupRatio: number | null = row.markup_ratio ?? null;

    // The library's wine style, grape, drink kind, producer and vintage, so the
    // list page need not ask /wines a second time for them. A column the join did not select is
    // left undefined (and so off the wire); null means the library has none.
    const lib: Record<string, any> | null = row.master_wine_library ?? null;
    const libraryField = (column: string): string | null | undefined =>
      lib && column in lib ? (lib[column] ?? null) : undefined;

    const result = { ...row };
    if (row.master_wine_library) delete result.master_wine_library;
    if (row.restaurants) delete result.restaurants;

    return {
      ...result,
      wineName,
      wine_name: wineName,
      // The library's own name, for search only. `wineName` stays the one
      // displayed value so no surface has to choose.
      libraryName,
      libraryType: libraryField("primary_type"),
      libraryGrape: libraryField("grape_variety"),
      libraryKind: libraryField("beverage_kind"),
      // The rest of what the page took from /wines: the producer and vintage
      // (the inventory row has neither) and the library's own display name.
      libraryProducer: libraryField("producer"),
      libraryVintage: libraryField("vintage"),
      libraryDisplayName: libraryField("display_name"),
      // Whether the house has actually set an alias, told apart from the
      // fallback: `wineName` is non-null either way, so without this a caller
      // cannot see that a name is the library's rather than the house's.
      houseAlias,
      bottleSizeMl: effectiveBottleSizeMl,
      bottleSizeOz: roundOz(effectiveBottleSizeMl),
      pourSizeMl,
      pourSizeOz: roundOz(pourSizeMl),
      glassesPerBottle,
      saleType: row.sale_type ?? undefined,
      // Decision E41: a real column, set only by recordSpotCount — never by
      // a generic field edit — so the count-due badge measures counts, not
      // "any edit at all" (which is what row.updated_at would give it).
      lastCountedAt: row.last_counted_at ?? null,
      menuPriceGlass: row.menu_price_glass ?? undefined,
      // This house's own bottle price -- never the wine library's reference
      // price. ADR 0193: it IS `menu_price_current`, the column every margin,
      // valuation and POS path already reads; the cellar lane's short-lived
      // second column (`menu_price_bottle`) was removed before merge so there
      // is one number. Same undefined-not-null idiom as menuPriceGlass above.
      menuPriceBottle: row.menu_price_current ?? undefined,
      glassesPerBottleOverride: row.glasses_per_bottle_override ?? undefined,
      retailPriceAvg: retailPriceAvg ?? undefined,
      markupRatio: markupRatio ?? undefined,
      // Phase 2 read-cutover: true WAC + provenance + lot spread derived from inventory_lots.
      wac: rollup?.wac ?? undefined,
      costProvenance: rollup
        ? rollup.has_invoice_cost
          ? "invoice"
          : "estimated"
        : undefined,
      lotLiveQty: rollup?.live_qty ?? undefined,
      lotLocationCount: rollup?.live_location_count ?? undefined,
      // Phase 2 (2c) by-the-glass: total open-bottle ml across live lots.
      openMl: rollupFailed ? undefined : (rollup?.open_ml ?? 0),
      // Phase 2 (2d/2e): velocity / days-of-cover / reorder / ABC / dead-stock.
      velocityPerDay: analytics?.velocity_per_day ?? undefined,
      daysOfCover: analytics?.days_of_cover ?? undefined,
      reorderPoint: analytics?.reorder_point ?? undefined,
      reorderSuggested: analytics?.reorder_suggested ?? false,
      abcClass: analytics?.abc_class ?? undefined,
      deadStock: analytics?.dead_stock ?? false,
      daysSinceSale: analytics?.days_since_sale ?? undefined,
      // Where velocityPerDay comes from (days_of_stock_from_real_use):
      // "sales" (the till drew it), "counts" (two counts and what moved
      // between them; a food or supply the till never draws), or undefined
      // (neither, so velocity is 0 and there is no cover). usageQty is what
      // was used between usageSince and usageUntil, in the item's own unit.
      usageSource: analytics?.usage_source ?? undefined,
      usageSince: analytics?.usage_since ?? undefined,
      usageUntil: analytics?.usage_until ?? undefined,
      usageQty:
        analytics?.usage_qty === null || analytics?.usage_qty === undefined
          ? undefined
          : Number(analytics.usage_qty),
      // r104 g3: what the last two settled deliveries cost per unit (the
      // "Price signals" chip). Absent = fewer than two settled deliveries.
      // Cost figures: they travel with `wac` and leave with it.
      lastSettledCost: settled?.last ?? undefined,
      previousSettledCost: settled?.previous ?? undefined,
      // r108 inventory-1: whether both settled costs hold tax the same way
      // (net | gross_cost). Absent = mixed or not stated: not compared.
      settledCostTaxBasis: settled?.basis ?? undefined,
      // Phase 2 multi-location: per-location live quantities ([{locationId, qty, wac}]).
      locations: locationsFailed ? undefined : (locations ?? []),
      ...(reads?.rollup !== undefined ? { rollupReadable: reads.rollup } : {}),
      ...(reads?.locations !== undefined
        ? { locationsReadable: reads.locations }
        : {}),
    };
  }

  /**
   * r104 g3: each good's last two settled delivery costs, one house. Newest
   * first, in pages, up to SETTLED_READ_PAGES of them (a house past that reads
   * its newest rows, and the oldest goods' moves may be missing: `capped`).
   * `ok: false` is a FAILED read, never an empty one (ADR 0020).
   */
  private async fetchSettledMoves(
    restaurantId: string,
  ): Promise<{ map: Map<string, SettledMove>; ok: boolean; capped: boolean }> {
    try {
      const client = this.dbService.getClient();
      const pages = async <T,>(
        page: (from: number, to: number) => PromiseLike<{ data: any; error: any; count?: number | null }>,
      ) => {
        const out: T[] = [];
        let capped = false;
        for (let n = 0; n < SETTLED_READ_PAGES; n += 1) {
          const { data, error, count } = await page(out.length, out.length + SETTLED_PAGE - 1);
          if (error) throw error;
          const got = (data ?? []).length;
          out.push(...((data ?? []) as T[]));
          // The end is the exact count, not a short page: a server that caps a
          // response below SETTLED_PAGE would otherwise stop the read at page 1.
          if (typeof count === "number" ? out.length >= count : got < SETTLED_PAGE) break;
          if (got === 0) break;
          if (n === SETTLED_READ_PAGES - 1) capped = true;
        }
        return { rows: out, capped };
      };
      // Lots that settled at the door (a delivery finalised) and revaluations of
      // lots since spent: a lot is deleted once used up, the revaluation stays.
      const [revals, lots] = await Promise.all([
        pages<SettledRow>((from, to) =>
          client
            .from("inventory_lot_revaluations")
            .select("inventory_id, lot_id, source_order_id, new_unit_cost, new_cost_provenance, created_at, cost_tax_basis", {
              count: "exact",
            })
            .eq("restaurant_id", restaurantId)
            .in("new_cost_provenance", [...SETTLED_PRICES])
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        ),
        // A cost booked final straight away (a manual receipt, a bulk receive,
        // add-to-inventory) has no revaluation row: the lot is its only record.
        pages<SettledLot>((from, to) =>
          client
            .from("inventory_lots")
            .select("id, inventory_id, source_order_id, delivery_id, unit_cost, cost_provenance, received_at, cost_tax_basis", {
              count: "exact",
            })
            .eq("restaurant_id", restaurantId)
            .eq("cost_state", "final")
            .in("cost_provenance", [...SETTLED_PRICES])
            .order("received_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        ),
      ]);
      const capped = revals.capped || lots.capped;
      return { map: settledMovesFrom(revals.rows, lots.rows), ok: true, capped };
    } catch (err: any) {
      this.logger.warn(`fetchSettledMoves failed: ${err?.message}`);
      return { map: new Map(), ok: false, capped: false };
    }
  }

  /**
   * Keys of the MAPPED list row that are dropped from the lean reply after the
   * derived figures are computed (glassesPerBottle reads
   * glasses_per_bottle_override, markupRatio reads markup_ratio, so these cannot
   * go before mapping). Two kinds, both audited against apps/web/src and
   * apps/mobile on 2026-11-27:
   *  - LIST_DEAD_KEYS: no reader at all, dropped always. beverage_id is not here:
   *    LIST_UNREAD_COLUMNS (#2241) owns it, and drops it before mapping.
   *  - LIST_NULL_OMITTED_KEYS: the raw column is only ever read through
   *    `normalizeInventoryItem` (`?? undefined`) or not at all, so absent and
   *    null read the same; dropped only when null, so a house that fills
   *    sku / provider_id still receives them.
   * `lastCountedAt` is NOT here: four web readers compare it `=== null`.
   */
  static readonly LIST_DEAD_KEYS = [
    "glasses_per_bottle_override",
    "expected_delivery_date",
    "max_price",
  ] as const;

  static readonly LIST_NULL_OMITTED_KEYS = [
    "negotiated_price",
    "last_alerted_at",
    "toast_item_guid",
    "last_counted_at",
    "physical_stock",
    "threshold_max",
    "last_sold_at",
    "menu_section",
    "target_price",
    "markup_ratio",
    "provider_id",
    "identity_id",
    "sku",
    // The first count walks one shelf at a time and reads this key (r113 #3031).
    "storage_location_id",
  ] as const;

  private withoutEmptyListKeys(item: Record<string, any>): Record<string, any> {
    for (const k of InventoryService.LIST_DEAD_KEYS) delete item[k];
    for (const k of InventoryService.LIST_NULL_OMITTED_KEYS) {
      if (item[k] === null) delete item[k];
    }
    return item;
  }

  private withoutUnreadColumns(row: Record<string, any>): Record<string, any> {
    const kept = { ...row };
    for (const col of InventoryService.LIST_UNREAD_COLUMNS) delete kept[col];
    return kept;
  }

  /** Phase 2: per-inventory WAC / on-hand / location spread. `ok: false` = failed read (G15). */
  private async fetchLotRollup(
    restaurantId: string,
  ): Promise<{ ok: boolean; data: Map<string, any> }> {
    const map = new Map<string, any>();
    try {
      const client = this.dbService.getClient();
      // Paged to the end (H-1): one unranged read stopped at 1,000 goods. The
      // order is the view's whole grouping key (inventory_id, restaurant_id,
      // master_wine_id; the restaurant is filtered), so a tie across a page
      // edge cannot skip or repeat a row. The view has no `id` to order by.
      const data = await readViewWhole(
        "The lot rollup",
        () =>
          client
            .from("inventory_lot_rollup")
            .select(
              "inventory_id, live_qty, shadow_qty, wac, wac_qty, has_invoice_cost, live_location_count, open_ml",
              { count: "exact" },
            )
            .eq("restaurant_id", restaurantId),
        ["inventory_id", "master_wine_id"],
      );
      // The view has one row per (good, master wine): a good linked to the
      // library after it already held lots has two. Fold them to one row per
      // good, or the last one read stands for all of them.
      for (const [id, r] of foldRollupByGood(data)) map.set(id, r);
      return { ok: true, data: map };
    } catch (err: any) {
      this.logger.warn(`fetchLotRollup failed: ${err?.message}`);
      return { ok: false, data: new Map() };
    }
  }

  /** Phase 2 multi-location: per-inventory live lot quantities by location. */
  private async fetchLocationBreakdown(
    restaurantId: string,
  ): Promise<{ ok: boolean; data: Map<string, any[]> }> {
    const map = new Map<string, any[]>();
    try {
      const client = this.dbService.getClient();
      // Paged to the end (H-1): one row per good per place, so one unranged
      // read stopped at about 333 goods held in three places. The order is
      // the view's whole grouping key, so every offset lands on the same row.
      const data = await readViewWhole(
        "The stock-by-place breakdown",
        () =>
          client
            .from("inventory_location_breakdown")
            .select("inventory_id, location_id, qty, wac", { count: "exact" })
            .eq("restaurant_id", restaurantId)
            .eq("stock_state", "live"),
        ["inventory_id", "location_id", "master_wine_id"],
      );
      for (const r of data) {
        const arr = map.get(r.inventory_id) ?? [];
        arr.push({ locationId: r.location_id, qty: r.qty, wac: r.wac });
        map.set(r.inventory_id, arr);
      }
      return { ok: true, data: map };
    } catch (err: any) {
      this.logger.warn(`fetchLocationBreakdown failed: ${err?.message}`);
      return { ok: false, data: new Map() };
    }
  }

  /**
   * Phase 2 (2d/2e): per-inventory velocity, days-of-cover, reorder, ABC,
   * dead-stock.
   *
   * `ok: false` is a FAILED read, told apart from a real, empty result. This
   * method still swallows the underlying error rather than throwing — the
   * rest of the inventory list (stock, lots, locations) is real and useful
   * even when this one join is down, and the other `fetch*` helpers beside it
   * follow the same resilience pattern — but the caller needs to know WHICH
   * case it is in, because "the join has nothing for this row" and "the join
   * could not be read" are different sentences downstream (`BottleLeaf`'s
   * sold line used to print the former for both, ADR 0160 sec110 item 3(c)).
   */
  private async fetchAnalytics(
    restaurantId: string,
  ): Promise<{ map: Map<string, any>; ok: boolean }> {
    const map = new Map<string, any>();
    try {
      const client = this.dbService.getClient();
      // Paged to the end (H-1); a read that cannot be made whole throws into
      // the catch below and says `ok: false`, never a part read as the whole.
      const data = await readViewWhole(
        "The sales pace read",
        () =>
          client
            .from("inventory_analytics")
            .select(
              "inventory_id, velocity_per_day, days_of_cover, reorder_point, reorder_suggested, abc_class, dead_stock, days_since_sale, usage_source, usage_since, usage_until, usage_qty",
              { count: "exact" },
            )
            .eq("restaurant_id", restaurantId),
        ["inventory_id"],
      );
      for (const r of data) map.set(r.inventory_id, r);
      return { map, ok: true };
    } catch (err: any) {
      this.logger.warn(`fetchAnalytics failed: ${err?.message}`);
      return { map, ok: false };
    }
  }

  /**
   * The house's goods at 0 that nothing ever counted, received, sold or wrote
   * off (inventory r36, gap 1). `stock_live` defaults to 0, so without this a
   * title read in from a menu scan reads "Out" on day 1. `null` is a FAILED
   * read, never "none": the caller then says nothing about any good, and the
   * page keeps reading a 0 as out, as it did before.
   */
  private async fetchNeverMoved(restaurantId: string): Promise<Set<string> | null> {
    try {
      const { data, error } = await this.dbService
        .getClient()
        .rpc("inventory_never_moved", { p_restaurant_id: restaurantId });
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error("inventory_never_moved did not return a list");
      return new Set(data.map(String));
    } catch (err: any) {
      this.logger.warn(`fetchNeverMoved failed: ${err?.message}`);
      return null;
    }
  }

  /**
   * Columns of `restaurant_inventory` that no web or mobile surface reads
   * (re-checked by grep over apps/web/src and apps/mobile on 2026-11-25: zero
   * references to either spelling). The agents read these straight from the
   * database, never through this list. The house list leaves them out because
   * most are null on every row and together they were about half of the
   * 745 KB the page waits on. The MCP reader keeps the whole row.
   */
  static readonly LIST_UNREAD_COLUMNS = [
    "expected_stock",
    "in_transit_quantity",
    "validation_max",
    "buffer_window_minutes",
    "inventory_state",
    "last_alert_level",
    "alert_count",
    "last_manual_edit_at",
    "last_manual_edit_by",
    "manual_edit_reason",
    "custom_price",
    "last_purchase_price",
    "margin_percentage",
    "sales_velocity_30d",
    "sales_velocity_7d",
    "last_delivery_date",
    "menu_position",
    "deleted_at",
    "is_optional_tracking",
    "current_volume_ml",
    "is_generic_bucket",
    "velocity_weight",
    "toast_menu_item_id",
    "square_item_id",
    "clover_item_id",
    "internal_sku",
    "pos_sku",
    "sku_aliases",
    "markup_classification",
    "pour_size_confirmed_at",
    "pour_size_confirmed_by",
    "shelf_life_basis",
    "shelf_life_days",
    "shelf_life_days_set_at",
    "shelf_life_days_set_by",
    // r108-8: carried from #2193's audit (grep over apps/web/src, apps/mobile,
    // packages/ui/src, 2026-11-27: no reader of either spelling).
    "beverage_id",
    "identity_provenance",
  ] as const;

  /**
   * `viewer` is the caller's role when a person asked (the controller always
   * passes it). A role whose policy does not see `money` gets no settled-cost
   * figures and the gateway does not read them (ADR 0360 d9). A caller with no
   * `viewer` is the gateway itself.
   * `opts.lean` (the house list) leaves out LIST_UNREAD_COLUMNS.
   */
  async getRestaurantInventory(
    restaurantId: string,
    viewer?: { role?: string | null },
    opts: { lean?: boolean } = {},
  ) {
    this.logger.log(`Fetching inventory for restaurant: ${restaurantId}`);
    const money = viewer === undefined || seesHouseAmounts(viewer.role);
    const [data, rollup, locations, analytics, settled, neverMoved] = await Promise.all([
      this.dbService.getRestaurantInventory(restaurantId),
      this.fetchLotRollup(restaurantId),
      this.fetchLocationBreakdown(restaurantId),
      this.fetchAnalytics(restaurantId),
      money
        ? this.fetchSettledMoves(restaurantId)
        : { map: new Map<string, SettledMove>(), ok: true, capped: false },
      this.fetchNeverMoved(restaurantId),
    ]);
    return (data || []).map((row): Record<string, any> => {
      const mapped = this.mapInventoryItem(
        opts.lean ? this.withoutUnreadColumns(row) : row,
        rollup.data.get(row.id),
        locations.data.get(row.id),
        analytics.map.get(row.id),
        { rollup: rollup.ok, locations: locations.ok },
        settled.map.get(row.id),
      );
      // `pourSizeMl` ends at the 150 default; this one somebody confirmed.
      const statedPourMl = confirmedWinePourFrom(row);
      return {
        ...(opts.lean ? this.withoutEmptyListKeys(mapped) : mapped),
        ...(statedPourMl === null ? {} : { statedPourMl }),
        // Additive: every existing reader that does not know this field simply
        // ignores it. `false` means the analytics join itself could not be
        // read for this batch — not that this row has no analytics row.
        analyticsReadable: analytics.ok,
        // True: at 0, never counted, nothing ever booked to it. False: it has a
        // count or a movement. Null: that could not be read, so say nothing.
        neverMoved: neverMoved === null ? null : neverMoved.has(String(row.id)),
        // r104 g3: false = the settled-price read failed, so "no price move" is
        // unknown, not "none"; `settledCostsCapped` = only the newest rows were read.
        ...(money
          ? { settledCostsReadable: settled.ok, settledCostsCapped: settled.capped }
          : {}),
      };
    });
  }

  /**
   * Phase 2 multi-location: move bottles of a wine between locations (null = unassigned).
   *
   * ADR 0078 (attribution): `performedBy` comes from the verified JWT via
   * `@CurrentUser()`, never from the request body. `transfer_stock` has always
   * accepted `p_performed_by` (baseline:1838) and this call has always omitted
   * it, so `performed_by_type` resolved to 'system' on every manual transfer —
   * a ledger built to answer "who moved this" answering "the system".
   */
  async transferStock(
    restaurantId: string,
    inventoryId: string,
    dto: {
      fromLocationId?: string | null;
      toLocationId?: string | null;
      qty: number;
      reason?: string;
    },
    performedBy?: string | null,
  ) {
    const client = this.dbService.getClient();
    // ADR 0141, Correction 2026-09-12. This path takes an inventory id from
    // the URL and hands it to a SQL wrapper that derives the house from the
    // item itself, so without this check a caller could move another
    // house's stock -- the adversarial pass drained a foreign house's lots
    // 9 to 0 through the same shape. It runs BEFORE the RPC: a check that
    // ran afterwards would refuse the response after the stock had moved.
    await assertInventoryBelongsToRestaurant(
      client,
      restaurantId,
      inventoryId,
      "transferStock",
      this.logger,
    );
    const { error } = await client.rpc("transfer_stock", {
      p_inventory_id: inventoryId,
      p_from_location_id: dto.fromLocationId ?? null,
      p_to_location_id: dto.toLocationId ?? null,
      p_qty: dto.qty,
      p_performed_by: performedBy ?? null,
      p_reason: dto.reason ?? "location transfer",
    });
    if (error) {
      this.logger.error(`transfer_stock failed: ${error.message}`);
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }
    const [row, rollup, locations] = await Promise.all([
      client
        .from("restaurant_inventory")
        .select(
          `*, master_wine_library (*), restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)`,
        )
        .eq("restaurant_id", restaurantId)
        .eq("id", inventoryId)
        .single(),
      this.fetchLotRollup(restaurantId),
      this.fetchLocationBreakdown(restaurantId),
    ]);
    return row.data
      ? this.mapInventoryItem(
          row.data,
          rollup.data.get(inventoryId),
          locations.data.get(inventoryId),
          undefined,
          { rollup: rollup.ok, locations: locations.ok },
        )
      : null;
  }

  /**
   * Phase 2 (2c) by-the-glass: record N glass pours (POS or manual). Depletes open bottle ml.
   *
   * ADR 0078 (attribution): `performedBy` comes from the verified JWT, never the
   * body. Null is correct and expected for a POS-sourced pour, which genuinely
   * has no human actor — the fix is that a MANUAL pour stops claiming to be one.
   */
  async recordPour(
    restaurantId: string,
    inventoryId: string,
    dto: {
      pours?: number;
      pourMl?: number | null;
      locationId?: string | null;
      source?: string;
      reason?: string;
      idempotencyKey?: string | null;
    },
    performedBy?: string | null,
  ) {
    const client = this.dbService.getClient();
    // pour_events.idempotency_key is mandatory (spine repair, decision A12),
    // and only the CALLER's key survives a retry: a key minted here was new on
    // every attempt, so a retried pour poured twice (recipes walk G19). A pour
    // without one is refused before anything moves. Every in-repo caller sends
    // one (apps/web services/api/inventory.ts recordPour mints it client-side).
    const idempotencyKey =
      typeof dto.idempotencyKey === "string" ? dto.idempotencyKey.trim() : "";
    if (!idempotencyKey) {
      throw new BadRequestException(
        "A pour needs an idempotencyKey so a retry cannot pour twice. Nothing was poured.",
      );
    }
    // Call F12: a pour is 10 to 500 ml, the house pour's own bounds. 10 lets a
    // 20-25 ml spirit measure through and stops a 1 ml typo.
    if (dto.pourMl !== undefined && dto.pourMl !== null) {
      const ml = dto.pourMl;
      if (!Number.isInteger(ml) || ml < POUR_MIN_ML || ml > POUR_MAX_ML) {
        throw new BadRequestException(
          `A pour is a whole number of ml between ${POUR_MIN_ML} and ${POUR_MAX_ML}; ${String(ml)} is not. Nothing was poured.`,
        );
      }
    }
    // ADR 0141, Correction 2026-09-12. This path takes an inventory id from
    // the URL and hands it to a SQL wrapper that derives the house from the
    // item itself, so without this check a caller could move another
    // house's stock -- the adversarial pass drained a foreign house's lots
    // 9 to 0 through the same shape. It runs BEFORE the RPC: a check that
    // ran afterwards would refuse the response after the stock had moved.
    await assertInventoryBelongsToRestaurant(
      client,
      restaurantId,
      inventoryId,
      "recordPour",
      this.logger,
    );
    const { data: pourResult, error } = await client.rpc("record_glass_pour", {
      p_inventory_id: inventoryId,
      p_pours: dto.pours ?? 1,
      p_pour_ml: dto.pourMl ?? null,
      p_location_id: dto.locationId ?? null,
      p_source: dto.source ?? "manual",
      p_performed_by: performedBy ?? null,
      p_reason: dto.reason ?? null,
      p_idempotency_key: idempotencyKey,
    });
    if (error) {
      this.logger.error(`record_glass_pour failed: ${error.message}`);
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }
    // A replayed key answers with the pour it FIRST recorded and pours
    // nothing (`record_glass_pour` looks the key up alone). If this body asks
    // for a different pour, the person must not be told this one was
    // recorded (ADR 0315, mount-line fix b).
    if (pourResult?.idempotent === true) {
      await this.assertReplayedPourMatches(
        client,
        restaurantId,
        inventoryId,
        pourResult.pour_event,
        dto,
      );
    }
    const [row, rollup, locations] = await Promise.all([
      client
        .from("restaurant_inventory")
        .select(
          `*, master_wine_library (*), restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)`,
        )
        .eq("restaurant_id", restaurantId)
        .eq("id", inventoryId)
        .single(),
      this.fetchLotRollup(restaurantId),
      this.fetchLocationBreakdown(restaurantId),
    ]);

    // Real-time low-stock edge check. Fire-and-forget: a pour that crosses par
    // must alert instantly, but must never slow (or fail) the pour response.
    if (this.lowStockAlerts) {
      void this.lowStockAlerts
        .evaluateInventoryItem(restaurantId, inventoryId)
        .catch(() => undefined);
    }

    return {
      pour: pourResult,
      item: row.data
        ? this.mapInventoryItem(
            row.data,
            rollup.data.get(inventoryId),
            locations.data.get(inventoryId),
            undefined,
            { rollup: rollup.ok, locations: locations.ok },
          )
        : null,
    };
  }

  /**
   * The pour a replayed key points at must be the pour this request asks for:
   * the same item, the same number of glasses, and the same glass size when
   * the caller named one. The read is scoped to this house, so a key another
   * house spent reads as unreadable and its figures never reach this caller.
   * An event that cannot be read is a refusal, never a pass: nothing new was
   * poured either way, and "recorded" would be a guess.
   */
  private async assertReplayedPourMatches(
    client: ReturnType<DatabaseService["getClient"]>,
    restaurantId: string,
    inventoryId: string,
    pourEventId: unknown,
    dto: { pours?: number; pourMl?: number | null },
  ): Promise<void> {
    const { data, error } = await client
      .from("pour_events")
      .select("restaurant_id, inventory_id, pours, pour_ml")
      .eq("id", pourEventId as string)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    const first = data as {
      restaurant_id: string;
      inventory_id: string;
      pours: number;
      pour_ml: number;
    } | null;
    if (error || !first) {
      throw new ConflictException(
        POUR_KEY_ALREADY_USED,
      );
    }
    const same =
      first.restaurant_id === restaurantId &&
      first.inventory_id === inventoryId &&
      first.pours === (dto.pours ?? 1) &&
      (dto.pourMl == null || first.pour_ml === dto.pourMl);
    if (!same) {
      throw new ConflictException(
        POUR_KEY_ALREADY_USED,
      );
    }
  }

  /**
   * Spot count (SimPOS testbed plan, decisions E40-E43): per-item count with
   * immediate adjustment.
   *
   * ADR 0078 — A COUNT IS A RECORD. This used to call set_stock_absolute and
   * treat the resulting ledger delta as the evidence a count happened. It could
   * not be: set_stock_absolute returns NULL on a zero delta and
   * inventory_transactions CHECKs quantity_change <> 0, so a count that AGREED
   * wrote nothing at all and any variance rate over the ledger was 1.0 by
   * construction. It now goes through record_stock_count, which writes the count
   * unconditionally and applies a movement only as a consequence of a non-zero
   * difference. That RPC also takes the row lock and reads the expected quantity
   * under it, so the count is still safe against a concurrent manual override —
   * the property set_stock_absolute was introduced for (decision A11).
   */
  async recordSpotCount(
    restaurantId: string,
    inventoryId: string,
    dto: {
      countedQty: number;
      stockState?: "live" | "shadow";
      clientCountId: string;
      reason?: string;
      performedBy?: string | null;
    },
  ) {
    if (
      dto.countedQty == null ||
      Number.isNaN(Number(dto.countedQty)) ||
      dto.countedQty < 0
    ) {
      throw new HttpException(
        "countedQty must be a non-negative number",
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!dto.clientCountId) {
      throw new HttpException(
        "clientCountId is required (client-generated, for retry-safe idempotency)",
        HttpStatus.BAD_REQUEST,
      );
    }

    const client = this.dbService.getClient();
    const stockState = dto.stockState ?? "live";
    // Decision E43: client-generated so a retry over flaky signal (the
    // counting UI's declared use case) cannot double-apply a count that
    // already landed but whose response never made it back.
    // The SAME key covers the stock_counts row and the movement (ADR 0078):
    // the count row's unique index is the single replay gate, so a retry that
    // already landed returns the original count and never reaches
    // apply_stock_movement. Before this table there was nothing to duplicate on
    // an agreeing count, so this constraint is created by the fix, not inherited
    // from it.
    const idempotencyKey = `count:${inventoryId}:${dto.clientCountId}`;

    // ADR 0141, Correction 2026-09-12. This path takes an inventory id from
    // the URL and hands it to a SQL wrapper that derives the house from the
    // item itself, so without this check a caller could move another
    // house's stock -- the adversarial pass drained a foreign house's lots
    // 9 to 0 through the same shape. It runs BEFORE the RPC: a check that
    // ran afterwards would refuse the response after the stock had moved.
    await assertInventoryBelongsToRestaurant(
      client,
      restaurantId,
      inventoryId,
      "recordSpotCount",
      this.logger,
    );
    const { data: countResult, error: rpcErr } = await client.rpc(
      "record_stock_count",
      {
        p_inventory_id: inventoryId,
        p_counted_qty: Math.round(Number(dto.countedQty)),
        p_idempotency_key: idempotencyKey,
        p_stock_state: stockState,
        p_source: "mobile_count",
        p_transaction_type: "reconciliation",
        p_performed_by: dto.performedBy ?? null,
        p_reason: dto.reason ?? "Spot count",
      },
    );
    if (rpcErr) {
      this.logger.error(
        `Spot count record_stock_count failed: ${rpcErr.message}`,
      );
      throw new HttpException(rpcErr.message, HttpStatus.BAD_REQUEST);
    }

    // Decision E41 stands but is no longer load-bearing: last_counted_at is
    // stamped inside record_stock_count's transaction (previously a separate
    // round trip here whose failure was only a warn, so a count could leave no
    // trace at all and still report success). It survives as a denormalised
    // MAX(counted_at) cache for the list's freshness badge — stock_counts is now
    // the evidence a count happened.

    // OD-59 / P3.0: the count just committed is ground truth for whatever the
    // photo-count model last suggested for this item. Fire-and-forget and after
    // the stock write, so a stumbling instrument cannot turn a count that
    // succeeded into an error the staff member sees.
    void this.gradePhotoCountSuggestion(
      inventoryId,
      Math.round(Number(dto.countedQty)),
    );

    const [row, rollup, locations] = await Promise.all([
      client
        .from("restaurant_inventory")
        .select(
          `*, master_wine_library (*), restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)`,
        )
        .eq("restaurant_id", restaurantId)
        .eq("id", inventoryId)
        .single(),
      this.fetchLotRollup(restaurantId),
      this.fetchLocationBreakdown(restaurantId),
    ]);

    if (this.lowStockAlerts) {
      void this.lowStockAlerts
        .evaluateInventoryItem(restaurantId, inventoryId)
        .catch(() => undefined);
    }

    return {
      item: row.data
        ? this.mapInventoryItem(
            row.data,
            rollup.data.get(inventoryId),
            locations.data.get(inventoryId),
            undefined,
            { rollup: rollup.ok, locations: locations.ok },
          )
        : null,
      // ADR 0078: the count itself, including the case that used to be invisible
      // — variance 0 with a null transactionId means "counted, and the books were
      // right", which is a result and not missing data.
      count: mapStockCountResult(countResult),
    };
  }

  /**
   * Photo counting (decision E46) — a vision suggestion only. Never writes
   * anything; the caller drops the result into the same quantity field the
   * voice path fills, and the human still has to call recordSpotCount.
   */
  async estimateCountFromPhoto(
    restaurantId: string,
    inventoryId: string,
    imageBase64: string,
  ) {
    if (!imageBase64) {
      throw new HttpException(
        "imageBase64 is required",
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!this.photoCountService) {
      throw new HttpException(
        "Photo count estimation is not available",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const client = this.dbService.getClient();
    const { data: item } = await client
      .from("restaurant_inventory")
      .select("wine_name, master_wine_library(name)")
      .eq("restaurant_id", restaurantId)
      .eq("id", inventoryId)
      .maybeSingle();

    const wineName =
      item?.wine_name ||
      (item as any)?.master_wine_library?.name ||
      "this wine";

    // OD-59 / P3.0: record what the model suggested so the count a human commits
    // minutes later can grade it. This is NOT a stock write — the E46 posture is
    // unchanged and `restaurant_inventory` stays the only place a quantity means
    // anything. It is the join that never existed: until now the suggestion went
    // to the browser and was forgotten, so the model's answer and the truth
    // lived at different times and could never be compared.
    const eventRef = new NfEventRef();
    const estimate = await this.photoCountService.estimate(
      imageBase64,
      wineName,
      restaurantId,
      eventRef,
    );

    // Fire-and-forget, and deliberately: a suggestion that cannot be recorded
    // must not fail the count the staff member is standing there doing. The
    // instrument never breaks the thing it measures.
    void this.recordPhotoCountSuggestion(
      eventRef,
      restaurantId,
      inventoryId,
      estimate,
    );

    return estimate;
  }

  private async recordPhotoCountSuggestion(
    eventRef: NfEventRef,
    restaurantId: string,
    inventoryId: string,
    estimate: { suggestedQty: number | null; confidence: string },
  ): Promise<void> {
    try {
      // The emit is fire-and-forget, so the row id arrives late — or never, if
      // the emit was dropped, in which case the ref settles null and this
      // suggestion simply cannot be graded. Recording it anyway keeps the count
      // of ungraded suggestions honest.
      const eventId = await eventRef.id;
      const { error } = await this.dbService
        .getClient()
        .from("photo_count_suggestions")
        .insert({
          event_id: eventId,
          restaurant_id: restaurantId,
          inventory_id: inventoryId,
          suggested_qty: estimate.suggestedQty,
          confidence: estimate.confidence,
        });
      if (error) {
        this.logger.warn(
          `Photo-count suggestion not recorded (${inventoryId}): ${error.message}`,
        );
      }
    } catch (err: any) {
      this.logger.warn(
        `Photo-count suggestion not recorded (${inventoryId}): ${err?.message ?? err}`,
      );
    }
  }

  /**
   * Grade the most recent unmatched photo-count suggestion for this item
   * against the number a human just committed (OD-59, `human_count_v1`).
   *
   * The only grader in the gateway that compares a model's answer to ground
   * truth from the world rather than to the model's own output.
   *
   * Never throws and never blocks the count: called after the stock write has
   * already succeeded, and every failure inside is a warn. A count that
   * succeeded must not be reported as failed because the instrument stumbled.
   */
  private async gradePhotoCountSuggestion(
    inventoryId: string,
    countedQty: number,
  ): Promise<void> {
    if (!this.nfVerdicts) return;
    try {
      const client = this.dbService.getClient();
      const { data: suggestion, error } = await client
        .from("photo_count_suggestions")
        .select("id, event_id, suggested_qty, confidence")
        .eq("inventory_id", inventoryId)
        .is("graded_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error || !suggestion) return;

      // No event id means the emit was dropped: there is no row to attach a
      // verdict to. Close the suggestion out anyway so it stops appearing in
      // the pending queue forever.
      if (suggestion.event_id) {
        this.nfVerdicts.recordForEvent(
          suggestion.event_id,
          HUMAN_COUNT_BASIS,
          humanCountVerdict({
            suggestedQty: suggestion.suggested_qty ?? null,
            countedQty,
            confidence: suggestion.confidence ?? null,
          }),
        );
      }

      await client
        .from("photo_count_suggestions")
        .update({
          graded_at: new Date().toISOString(),
          counted_qty: countedQty,
        })
        .eq("id", suggestion.id);
    } catch (err: any) {
      this.logger.warn(
        `Photo-count re-grade skipped for ${inventoryId}: ${err?.message ?? err}`,
      );
    }
  }

  async getLowStockItems(restaurantId: string) {
    this.logger.log(`Fetching low stock items for restaurant: ${restaurantId}`);
    return await this.dbService.getLowStockItems(restaurantId);
  }

  /**
   * Activity for one inventory item, powering the row-expansion insight cards
   * and the Usage card's 30-day evidence:
   *   - daily:  depletion per house day for the last 14 days (velocity chart)
   *   - heat:   7x8 matrix (Mon..Sun x 4pm..11pm, house clock) of depletion
   *             over the last 28 days (busy-hours heatmap)
   *   - days30: the last 30 house days, what left the shelf split by cause
   *             (sold, written off, given away, found short, found over, other)
   * Days and hours are the HOUSE's (restaurants.timezone, r111 g1); a house
   * with no known zone is refused in words, never drawn in UTC.
   */
  async getItemActivity(restaurantId: string, itemId: string) {
    const client = this.dbService.getClient();

    const { data: house, error: houseError } = await client
      .from("restaurants")
      .select("timezone")
      .eq("id", restaurantId)
      .maybeSingle();
    if (houseError) {
      throw new Error(
        `this house's time zone could not be read (${houseError.message}), so the days of item ${itemId}'s movements cannot be drawn.`,
      );
    }
    const timeZone = houseZoneOrRefuse((house as { timezone?: unknown } | null)?.timezone);

    const now = new Date();
    // 31 days back covers the first of the 30 house days in any zone.
    const since = new Date(now.getTime() - 31 * 24 * 3600 * 1000);

    // Newest first, in pages, until the window is spent. One read capped at
    // 2000 ascending rows silently dropped the NEWEST days of a pour-heavy
    // good. Only the columns the sums use travel; id breaks ties so a page
    // edge never repeats or skips a row that shares its moment.
    const PAGE = 1000;
    const MAX_PAGES = 50; // 50,000 movements in 31 days; past it the door says so.
    const read = await readLedgerPages<LedgerRow>(
      async (from, to) => {
        const { data, error } = await client
          .from("inventory_transactions")
          .select("quantity_change, transaction_type, transaction_date, created_at, metadata, idempotency_key")
          .eq("restaurant_id", restaurantId)
          .eq("inventory_id", itemId)
          .gte("transaction_date", since.toISOString())
          .order("transaction_date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to);
        return { data: (data as LedgerRow[]) ?? null, error };
      },
      PAGE,
      MAX_PAGES,
    );

    // A FAILED READ IS NOT AN EMPTY LEDGER (ADR 0067). Returning zeroes here
    // made an outage indistinguishable from a shelf nothing had moved on.
    if (read.error) {
      this.logger.error(`getItemActivity ledger query failed: ${read.error.message}`);
      throw new Error(
        `the movement history of item ${itemId} could not be read (${read.error.message}). Nothing is claimed about this shelf — an empty chart here would mean "nothing moved", which is not what we know.`,
      );
    }

    const b = bucketActivity(read.rows, timeZone, now);
    const bySource = splitBySource(read.rows, timeZone, now, read.truncated);
    // A bottle opened by pours has no single drink; which drinks drew its ml is
    // read from recipe_draws, only when the split has such a line.
    const drew = bySource.groups.some((g) => g.kind === "poured")
      ? await this.readPourDraws(restaurantId, itemId, since)
      : { by: [] as PouredBy[], readable: true };
    const split = await this.nameDrinks(restaurantId, bySource, drew);
    return {
      daily: b.daily,
      heat: b.heat,
      totalOut28d: b.totalOut28d,
      totalIn28d: b.totalIn28d,
      days30: b.days30,
      // Where it went (r113 g1): the same 30 days by what took the stock.
      split,
      timeZone,
      // True only past 50,000 movements in 31 days: the oldest ones are then
      // missing from the totals, and the door says so rather than staying quiet.
      truncated: read.truncated,
      // The door SAYS what it counted. A zeroed series means "these movements
      // did not happen", never "this kind of movement is not looked at".
      includes: {
        out: "movements off the shelf: any negative quantity_change, plus sale/pour/glass_pour rows recorded as a positive magnitude",
        in: "movements onto the shelf: any other positive quantity_change, including deliveries booked at the door (reference_type 'delivery'), manual adjustments and transfers in",
        window: "28 days for the totals, the last 14 house days for the daily series, the last 30 house days for days30",
        days30:
          "sold = sales out less voids back (a positive return), the Usage figure's own rule (saleMove), a void on its own day, so a day may be negative; waste = written off; comp = given away; adjustment, correction and reconciliation = found short or found over by sign; a positive sale row is other; returns out, purchase, transfer and initial are not drawn",
        other: b.otherTypes,
      },
    };
  }

  /**
   * Names the drinks of a split, read in THIS house only. A drink that is gone
   * (deleted, or not this house's) reads null and the door says so in words;
   * a failed read leaves every name unread (readable:false), never the raw id.
   */
  private async nameDrinks(restaurantId: string, split: SourceSplit, drew: { by: PouredBy[]; readable: boolean }) {
    const ids = [...new Set([...split.groups, ...drew.by].map((g) => g.cocktailId).filter((id): id is string => !!id))];
    let names = new Map<string, string>();
    let namesReadable = true;
    if (ids.length > 0) {
      const { data, error } = await this.dbService
        .getClient()
        .from("cocktails")
        .select("id, name, display_name")
        .eq("restaurant_id", restaurantId)
        .is("deleted_at", null)
        .in("id", ids);
      if (error) namesReadable = false;
      else
        names = new Map(
          ((data as Array<{ id: string; name?: string | null; display_name?: string | null }>) ?? []).map((c) => [
            c.id,
            (c.display_name || c.name || "").trim(),
          ]),
        );
    }
    return {
      ...split,
      namesReadable,
      groups: split.groups.map((g) => (g.cocktailId ? { ...g, name: names.get(g.cocktailId) || null } : g)),
      // The drinks that drew a poured good's ml (net of voids); null when unread.
      pouredBy: drew.readable ? drew.by.map((g) => (g.cocktailId ? { ...g, name: names.get(g.cocktailId) || null } : g)) : null,
    };
  }

  /** The ml each drink drew from a good through pours in the 31 days read; readable:false on a failed read or a cut-short one. */
  private async readPourDraws(restaurantId: string, itemId: string, since: Date) {
    const read = await readLedgerPages<PourDraw>(async (from, to) => {
      const { data, error } = await this.dbService
        .getClient()
        .from("recipe_draws")
        .select("cocktail_id, units, units_returned")
        .eq("restaurant_id", restaurantId)
        .eq("inventory_id", itemId)
        .eq("via", "pour")
        .gte("occurred_at", since.toISOString())
        .order("occurred_at", { ascending: false })
        .order("draw_key", { ascending: false })
        .range(from, to);
      return { data: (data as PourDraw[]) ?? null, error };
    });
    if (read.error) this.logger.error(`getItemActivity recipe_draws query failed: ${read.error.message}`);
    return { by: pouredBy(read.rows), readable: !read.error && !read.truncated };
  }

  /**
   * One house item (B4 merge-train verify, 2026-12-05). A missing item was a
   * 500 ("Cannot coerce the result to a single JSON object", `.single()` on no
   * row) and a malformed id another ("invalid input syntax for type uuid"),
   * both measured on the local stack. An id that is not a uuid is now a 400
   * and an item this house does not hold a 404, each in words; only a failed
   * read is a 500. The library's `name` is read too, so a titled wine with no
   * house alias no longer answers `wineName: null`.
   */
  async getInventoryItem(restaurantId: string, itemId: string) {
    if (!UUID_SHAPE.test(itemId ?? "")) {
      throw new HttpException(
        `"${String(itemId ?? "").slice(0, 40)}" is not an item id, so nothing was read.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const client = this.dbService.getClient();

    const { data, error } = await client
      .from("restaurant_inventory")
      .select(
        `
        *,
        master_wine_library (bottle_size_ml, name),
        restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)
      `,
      )
      .eq("restaurant_id", restaurantId)
      .eq("id", itemId)
      .maybeSingle();

    if (error) {
      throw new HttpException(
        `The item could not be read: ${error.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    if (!data) {
      throw new HttpException(
        "This house holds no item with that id.",
        HttpStatus.NOT_FOUND,
      );
    }
    return this.mapInventoryItem(data);
  }

  /**
   * Decides what cost and provenance a new lot carries.
   *
   * A free sample is a deliberate $0, not a missing price — recording it as
   * unit_cost 0 with provenance 'invoice' (the RPC's historical inference) would
   * pull weighted-average cost toward zero and understate COGS, while recording it
   * as NULL would be indistinguishable from "nobody typed the price in".
   */
  private resolveLotCost(dto: {
    costPerBottle?: number | null;
    costProvenance?: string;
  }): { unitCost: number | null; provenance: string | null } {
    if (dto.costProvenance === "sample") {
      return { unitCost: 0, provenance: "sample" };
    }
    const unitCost = dto.costPerBottle ?? null;
    return {
      provenance: dto.costProvenance ?? (unitCost !== null ? "manual" : null),
      unitCost,
    };
  }

  /**
   * Create a new inventory item
   */
  async createInventoryItem(
    restaurantId: string,
    dto: CreateInventoryItemDto,
    // ADR 0193, founder 2026-09-21 (answer 5): "pass the person through on
    // add-wine ... so every price version names who set it". From the
    // verified JWT; the controller has already refused a priced create by
    // anyone but an owner or manager.
    actorUserId: string | null = null,
  ) {
    const client = this.dbService.getClient();

    let stockNotBooked: string | null = null;

    // Look up the canonical wine name once; used in both the re-activation and INSERT paths.
    let masterWineName: string | null = null;
    try {
      const { data: mw } = await client
        .from("master_wine_library")
        .select("name")
        .eq("id", dto.wineId)
        .single();
      masterWineName = mw?.name ?? null;
    } catch {
      /* non-fatal — wine_name stays null */
    }

    // Check if this wine already exists in the restaurant's inventory (active OR soft-deleted)
    const { data: existing } = await client
      .from("restaurant_inventory")
      .select("id, is_active")
      .eq("restaurant_id", restaurantId)
      .eq("master_wine_id", dto.wineId)
      .single();

    if (existing) {
      if (!existing.is_active) {
        // Soft-deleted item: re-activate it so the order can proceed
        const { data: reactivated, error: reactivateError } = await client
          .from("restaurant_inventory")
          .update({
            // stock_live is not written: it is the sum of the lots, and any
            // lot still here is still stock.
            is_active: true,
            provider_id: dto.providerId || null,
            ...(masterWineName ? { wine_name: masterWineName } : {}),
          })
          .eq("id", existing.id)
          .select(
            `*, master_wine_library (name, bottle_size_ml), restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)`,
          )
          .single();

        if (reactivateError) {
          this.logger.error(
            `Failed to reactivate inventory item: ${reactivateError.message}`,
          );
          throw new HttpException(
            reactivateError.message,
            HttpStatus.BAD_REQUEST,
          );
        }

        if (dto.stockLive && dto.stockLive > 0) {
          const { unitCost, provenance } = this.resolveLotCost(dto);
          const { error: rpcErr } = await client.rpc("apply_stock_movement", {
            p_inventory_id: existing.id,
            p_stock_state: "live",
            p_delta: dto.stockLive,
            p_transaction_type: "initial",
            p_source: "manual",
            p_reason: "stock on re-activation",
            p_unit_cost: unitCost,
            p_location_id: dto.storageLocationId ?? null,
            p_cost_provenance: provenance,
            // ADR 0141 — the house this stock is for. `existing.id` came from a
            // read scoped to this restaurant, so this agrees by construction;
            // the primitive is told anyway, because the guarantee must not rest
            // on each caller having remembered.
            p_restaurant_id: restaurantId,
          });
          stockNotBooked = rpcErr?.message ?? null;
        }

        this.logger.log({
          message: "Inventory item reactivated",
          restaurantId,
          wineId: dto.wineId,
          inventoryId: existing.id,
        });
        const reactPrice = await this.priceOnAdd(
          client,
          restaurantId,
          existing.id,
          dto,
          actorUserId,
        );
        if (stockNotBooked) {
          throw this.addedWithoutItsStock(existing.id, dto.stockLive, stockNotBooked, reactPrice);
        }
        const { data: freshReact } = await client
          .from("restaurant_inventory")
          .select(
            `*, master_wine_library (*), restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)`,
          )
          .eq("id", existing.id)
          .single();
        const reactRollup = await this.fetchLotRollup(restaurantId);
        const reactMapped = this.mapInventoryItem(
          freshReact ?? reactivated,
          reactRollup.data.get(existing.id),
          undefined,
          undefined,
          { rollup: reactRollup.ok },
        );
        return reactPrice ? { ...reactMapped, priceChange: reactPrice } : reactMapped;
      }

      // Active item: return its ID so the caller can skip re-creation
      throw new HttpException(
        {
          message: "This wine already exists in inventory.",
          existingId: existing.id,
        },
        HttpStatus.CONFLICT,
      );
    }

    // Create the inventory item
    const insertData: Record<string, any> = {
      restaurant_id: restaurantId,
      master_wine_id: dto.wineId,
      provider_id: dto.providerId || null,
      stock_live: 0, // initial stock applied as a lot via apply_stock_movement below (lots = source of truth)
      // `??`, not `||`: a par of 0 is the house saying "do not stock this"
      // (a garnish, a wine being run down), and `|| 6` turned it into 6 (QA
      // round 2, U-3). Only a par the caller left out gets the default.
      threshold_min:
        dto.thresholdMin ??
        (await readHouseThresholdMin(this.dbService.getClient(), restaurantId)),
      threshold_max: dto.thresholdMax ?? 24,
      toast_item_guid: dto.toastItemGuid || null,
      is_active: true,
      wine_name: masterWineName,
    };
    if (dto.saleType !== undefined) insertData.sale_type = dto.saleType;
    if (dto.pourSizeMl !== undefined) insertData.pour_size_ml = dto.pourSizeMl;
    // The house's own prices (ADR 0193: bottle = menu_price_current) are NOT
    // in this insert. They go through set_house_menu_price right after it
    // (priceOnAdd), so the wine's first menu_price_versions row names the
    // person who set it (founder, 2026-09-21, answer 5) instead of the
    // trigger's "no person was named".
    if (dto.bottleSizeMl !== undefined)
      insertData.bottle_size_ml = dto.bottleSizeMl;
    if (dto.glassesPerBottleOverride !== undefined)
      insertData.glasses_per_bottle_override = dto.glassesPerBottleOverride;
    if (dto.storageLocationId !== undefined)
      insertData.storage_location_id = dto.storageLocationId;

    const { data, error } = await client
      .from("restaurant_inventory")
      .insert(insertData)
      .select(
        `
        *,
        master_wine_library (name, bottle_size_ml),
        restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)
      `,
      )
      .single();

    if (error) {
      this.logger.error(`Failed to create inventory item: ${error.message}`);
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }

    // Initial stock enters as a lot via the RPC so lots are authoritative from creation.
    if (dto.stockLive && dto.stockLive > 0) {
      const { unitCost, provenance } = this.resolveLotCost(dto);
      const { error: rpcErr } = await client.rpc("apply_stock_movement", {
        p_inventory_id: data.id,
        p_stock_state: "live",
        p_delta: dto.stockLive,
        p_transaction_type: "initial",
        p_source: "manual",
        p_reason: "initial stock on add-to-inventory",
        p_unit_cost: unitCost,
        p_location_id: dto.storageLocationId ?? null,
        p_cost_provenance: provenance,
        // ADR 0141 — the house this stock is for. `data.id` is the row this
        // method just INSERTed with `restaurant_id: restaurantId`, so the two
        // cannot disagree; the argument is passed so the primitive never has to
        // take that on trust.
        p_restaurant_id: restaurantId,
      });
      stockNotBooked = rpcErr?.message ?? null;
    }

    this.logger.log({
      message: "Inventory item created",
      restaurantId,
      wineId: dto.wineId,
      inventoryId: data.id,
    });

    const price = await this.priceOnAdd(client, restaurantId, data.id, dto, actorUserId);
    if (stockNotBooked) {
      throw this.addedWithoutItsStock(data.id, dto.stockLive, stockNotBooked, price);
    }

    const { data: fresh } = await client
      .from("restaurant_inventory")
      .select(
        `*, master_wine_library (*), restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)`,
      )
      .eq("id", data.id)
      .single();
    const rollup = await this.fetchLotRollup(restaurantId);
    const mapped = this.mapInventoryItem(
      fresh ?? data,
      rollup.data.get(data.id),
      undefined,
      undefined,
      { rollup: rollup.ok },
    );
    return price ? { ...mapped, priceChange: price } : mapped;
  }

  /** The wine is saved and its opening stock is not: said, never a quiet 0. */
  private addedWithoutItsStock(
    inventoryId: string,
    stock: number | undefined,
    why: string,
    price: HousePriceResult | { outcome: "failed"; error: string } | null,
  ): HttpException {
    this.logger.error(
      `item ${inventoryId} was added but its opening stock of ${stock} was not booked: ${why}`,
    );
    const priceSaid = !price
      ? ""
      : price.outcome === "failed"
        ? "Its price was not saved either. "
        : "Its price was saved. ";
    return new HttpException(
      {
        message:
          `The wine is on your list, but its opening stock of ${stock} was not recorded. ` +
          priceSaid +
          "Do not add it again: open it and enter a count.",
        existingId: inventoryId,
        ...(price ? { priceChange: price } : {}),
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  /**
   * The price named when a wine is added, written through the one writer so
   * its version row names the person (ADR 0193; founder 2026-09-21, answer 5).
   * Null when no price was named. The wine itself is already saved when this
   * runs, so a refused or failed price write is RETURNED, as
   * `{ outcome: "failed", error }`, for the caller to say out loud -- never
   * swallowed into a wine that looks priced.
   */
  private async priceOnAdd(
    client: ReturnType<DatabaseService["getClient"]>,
    restaurantId: string,
    inventoryId: string,
    prices: { menuPriceBottle?: number; menuPriceGlass?: number },
    actorUserId: string | null,
  ): Promise<HousePriceResult | { outcome: "failed"; error: string } | null> {
    if (prices.menuPriceBottle === undefined && prices.menuPriceGlass === undefined) {
      return null;
    }
    try {
      return await setHouseMenuPrice(client, {
        restaurantId,
        inventoryId,
        ...(prices.menuPriceBottle !== undefined ? { bottle: prices.menuPriceBottle } : {}),
        ...(prices.menuPriceGlass !== undefined ? { glass: prices.menuPriceGlass } : {}),
        source: "manual",
        changedBy: actorUserId,
        reason: "set when the wine was added",
      });
    } catch (err: any) {
      const error = err?.message ?? String(err);
      this.logger.error(
        `wine ${inventoryId} was added but its price was not saved: ${error}`,
      );
      return { outcome: "failed", error };
    }
  }

  /**
   * Receive many wines in one call — menu scan, delivery, or sample drop.
   *
   * Differs from createInventoryItem in three ways that matter for a real receipt:
   *   1. A wine already in inventory is not a conflict. Receiving a case of
   *      something you already carry appends stock to the existing item, which is
   *      what actually happened in the cellar.
   *   2. A line may arrive as a `wineDraft` instead of a `wineId`; it is resolved
   *      against the Master Library (exact signature → name+producer → create
   *      Provisional tier 3), so scanning a menu no longer dead-ends on wines the
   *      shared library has never seen.
   *   3. One bad line does not abort the batch. Every line returns its own result
   *      keyed by original index, so the caller can show exactly what failed and
   *      let the manager retry just those rows.
   */
  async bulkCreateInventoryItems(
    restaurantId: string,
    dto: BulkCreateInventoryItemsDto,
    // ADR 0193, founder 2026-09-21 (answer 5): the person on the token, so a
    // price a new line carries is recorded under their name.
    actorUserId: string | null = null,
  ) {
    const source = dto.source || "bulk_receive";
    const results: Array<Record<string, any>> = [];

    // The house's par is read ONCE, before any line resolves, and only if some
    // line states none of its own. Read per line and after resolveBulkLineWine
    // had upserted a library row, a failed read orphaned that row under a
    // message saying nothing was added, and cost one pooler round trip per
    // line. A failed read refuses the whole request here (r102 review).
    const housePar = dto.items.some((l) => l.thresholdMin == null)
      ? await readHouseThresholdMin(this.dbService.getClient(), restaurantId)
      : undefined;
    // ADR 0405: the money a sheet's cost is kept in, read once and only when a
    // createOnly line states a cost. A failed read refuses the whole request.
    const houseMoney =
      dto.createOnly === true && dto.items.some((l) => l.statedCost != null)
        ? await readHouseMoneyCode(this.dbService.getClient(), restaurantId)
        : null;

    // r115 (DD-r114-21): a sheet is one goods_imports row, so the goods it
    // creates can be taken back together. Written before any line, and a
    // failed write refuses the whole request: a good the house could not take
    // back with its sheet is never made.
    let importId: string | null = null;
    if (dto.createOnly === true) {
      const { data: imp, error: impError } = await this.dbService
        .getClient()
        .from("goods_imports")
        .insert({
          restaurant_id: restaurantId,
          actor_user_id: actorUserId,
          file_name: dto.fileName ?? null,
        })
        .select("id")
        .single();
      if (impError || !imp?.id) {
        throw new HttpException(
          "The sheet could not be started just now, so nothing was added. Try again.",
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      importId = imp.id;
    }

    const keysSeen = new Set<string>();
    for (let index = 0; index < dto.items.length; index++) {
      const line = dto.items[index];
      const wineName =
        line.wineDraft?.name ||
        (line.wineId ? `wine ${line.wineId}` : "unknown");

      try {
        // Two lines under one key would book the first and drop the second.
        if (line.idempotencyKey) {
          if (keysSeen.has(line.idempotencyKey)) {
            throw new HttpException(
              "Another line of this request has the same idempotencyKey, so this one was not added.",
              HttpStatus.BAD_REQUEST,
            );
          }
          keysSeen.add(line.idempotencyKey);
        }
        const resolved = await this.resolveBulkLineWine(line, restaurantId);
        const outcome = await this.receiveBulkLine(
          restaurantId,
          line,
          resolved.masterWineId,
          source,
          dto.reason,
          housePar,
          dto.createOnly === true,
          houseMoney,
          importId,
        );
        // A NEW row's price goes through the one writer, by the person
        // (receiveBulkLine no longer puts it in the insert). An existing
        // row's price is left as it is, as before this build.
        const price =
          outcome.status === "created"
            ? await this.priceOnAdd(
                this.dbService.getClient(),
                restaurantId,
                outcome.inventoryId,
                line,
                actorUserId,
              )
            : null;

        results.push({
          index,
          status: outcome.status,
          inventoryId: outcome.inventoryId,
          ...(price
            ? {
                priceSync: price.outcome,
                ...("error" in price ? { priceError: price.error } : {}),
              }
            : {}),
          masterWineId: resolved.masterWineId,
          wineName: resolved.wineName || wineName,
          libraryMatched: resolved.matched,
          libraryTier: resolved.libraryTier,
          // ADR 0130: this line's name was too generic to join the shared
          // library, so it became this venue's own wine. Reported so the
          // receiving screen can say that rather than implying a library hit.
          venueProvisional: resolved.provisional,
          ...(dto.createOnly === true && line.statedCost != null
            ? { costKept: outcome.costKept === true }
            : {}),
        });
      } catch (error: any) {
        const message =
          error instanceof HttpException
            ? ((error.getResponse() as any)?.message ?? error.message)
            : error?.message || "Failed to receive line";
        this.logger.warn({
          message: "Bulk receive line failed",
          restaurantId,
          index,
          wineName,
          error: message,
        });
        results.push({ index, status: "failed", wineName, error: message });
      }
    }

    const tally = (status: string) =>
      results.filter((r) => r.status === status).length;

    const summary = {
      created: tally("created"),
      stockAdded: tally("stock_added"),
      reactivated: tally("reactivated"),
      failed: tally("failed"),
      skipped: tally("skipped_existing") + tally("skipped_removed"),
      ...(importId ? { importId } : {}),
      results,
    };

    this.logger.log({
      message: "Bulk receive complete",
      restaurantId,
      source,
      lines: dto.items.length,
      ...summary,
      results: undefined,
    });

    return summary;
  }

  /** Resolves a bulk line to a master wine ID, creating a Provisional row if needed. */
  private async resolveBulkLineWine(
    line: BulkInventoryLineDto,
    restaurantId: string,
  ): Promise<{
    masterWineId: string;
    wineName: string | null;
    matched: boolean;
    libraryTier: number | null;
    provisional?: boolean;
  }> {
    const client = this.dbService.getClient();

    if (line.wineId) {
      const { data: mw } = await client
        .from("master_wine_library")
        .select("id, name, library_tier")
        .eq("id", line.wineId)
        .maybeSingle();

      if (!mw?.id) {
        throw new HttpException(
          `Wine ${line.wineId} is not in the master library`,
          HttpStatus.BAD_REQUEST,
        );
      }
      return {
        masterWineId: mw.id,
        wineName: mw.name ?? null,
        matched: true,
        libraryTier: mw.library_tier ?? null,
      };
    }

    if (!line.wineDraft?.name) {
      throw new HttpException(
        "Each line needs either wineId or wineDraft.name",
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!this.wineSubmissions) {
      throw new HttpException(
        "Library resolution is unavailable — send a wineId instead of a wineDraft",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const resolution = await this.wineSubmissions.resolveOrCreateLibraryWine(
      {
        name: line.wineDraft.name,
        producer: line.wineDraft.producer ?? null,
        vintage: line.wineDraft.vintage ?? null,
        country: line.wineDraft.country ?? null,
        region: line.wineDraft.region ?? null,
        grapeVariety: line.wineDraft.grapeVariety ?? null,
      },
      restaurantId,
    );

    return {
      masterWineId: resolution.masterWineId,
      wineName: line.wineDraft.name,
      matched: resolution.matched,
      libraryTier: resolution.libraryTier,
      provisional: resolution.provisional,
    };
  }

  /**
   * Applies one resolved line: creates the inventory row, revives a soft-deleted
   * one, or tops up an active one, then books the bottles as a lot.
   *
   * createOnly (onboarding-r111-g2, a house's own sheet): an existing row,
   * active or removed (`skipped_removed`), is returned as `skipped_existing` before any write, and
   * no lot is booked for a new one. The resolve step can map a differently
   * spelt sheet name onto a wine the house already keeps, so this is the only
   * place "never overwritten" can be kept; a client-side name check cannot.
   */
  private async receiveBulkLine(
    restaurantId: string,
    line: BulkInventoryLineDto,
    masterWineId: string,
    source: string,
    reason?: string,
    housePar?: number,
    createOnly = false,
    houseMoney: string | null = null,
    importId: string | null = null,
  ): Promise<{ status: string; inventoryId: string; costKept?: boolean }> {
    const client = this.dbService.getClient();
    const qty = createOnly ? 0 : (line.stockLive ?? 0);

    const { data: existing } = await client
      .from("restaurant_inventory")
      .select("id, is_active")
      .eq("restaurant_id", restaurantId)
      .eq("master_wine_id", masterWineId)
      .maybeSingle();

    // A line sent again under its key books once: apply_stock_movement finds
    // the key and moves nothing. The key is looked up across every house
    // there, so it names this one.
    const stockKey =
      qty > 0 && line.idempotencyKey
        ? `bulk:${restaurantId}:${line.idempotencyKey}`
        : null;
    // A sample is a real, deliberate $0 — pass the provenance explicitly so the
    // lot counts as stock without dragging weighted-average cost toward zero.
    const unitCost =
      line.costProvenance === "sample" ? 0 : (line.costPerBottle ?? null);
    if (stockKey) {
      await this.refuseAChangedReplay(client, restaurantId, stockKey, {
        inventoryId: existing?.id ?? null,
        qty,
        unitCost,
      });
    }

    let inventoryId: string;
    let status: string;
    let costKept = false;

    if (existing?.id && createOnly) {
      // A removed good is told apart from a kept one: the sheet page says
      // "removed; bring it back on Inventory" rather than "already on your list".
      return {
        status: existing.is_active ? "skipped_existing" : "skipped_removed",
        inventoryId: existing.id,
      };
    }

    if (existing?.id) {
      const patch: Record<string, any> = {};
      if (!existing.is_active) patch.is_active = true;
      if (line.providerId) patch.provider_id = line.providerId;
      if (line.storageLocationId !== undefined)
        patch.storage_location_id = line.storageLocationId;
      if (line.thresholdMin !== undefined)
        patch.threshold_min = line.thresholdMin;
      if (line.thresholdMax !== undefined)
        patch.threshold_max = line.thresholdMax;

      if (Object.keys(patch).length > 0) {
        const { error: updateError } = await client
          .from("restaurant_inventory")
          .update(patch)
          .eq("id", existing.id);
        if (updateError) {
          throw new HttpException(updateError.message, HttpStatus.BAD_REQUEST);
        }
      }

      inventoryId = existing.id;
      status = existing.is_active ? "stock_added" : "reactivated";
    } else {
      const insertData: Record<string, any> = {
        restaurant_id: restaurantId,
        master_wine_id: masterWineId,
        provider_id: line.providerId || null,
        stock_live: 0, // lots are the source of truth; booked via the RPC below
        threshold_min:
          line.thresholdMin ??
          housePar ??
          (await readHouseThresholdMin(client, restaurantId)),
        threshold_max: line.thresholdMax ?? 24,
        is_active: true,
      };
      if (line.bottleSizeMl !== undefined)
        insertData.bottle_size_ml = line.bottleSizeMl;
      if (line.saleType !== undefined) insertData.sale_type = line.saleType;
      if (line.pourSizeMl !== undefined)
        insertData.pour_size_ml = line.pourSizeMl;
      // ADR 0193: the line's prices are NOT in this insert -- the caller
      // writes them through set_house_menu_price by the person (priceOnAdd).
      if (line.storageLocationId !== undefined)
        insertData.storage_location_id = line.storageLocationId;
      // ADR 0405: a sheet's cost, kept on the good it creates, in the house's
      // money. Not a lot: the first count books it, once.
      const keepsCost =
        createOnly && line.statedCost != null && houseMoney !== null;
      if (keepsCost) {
        insertData.stated_cost = line.statedCost;
        insertData.stated_cost_currency = houseMoney;
      }
      // onboarding-r113-1: a par the house's own sheet states is the house's
      // (par_stated_at), so the first count drafts orders from it even at 3
      // or 6. A sheet sends a par it did not read as 0 (goodsSheet.ts
      // toBulkLines), and the door's fallback par is the system's: neither is
      // stamped, so an unstated par stays NULL.
      if (createOnly && line.thresholdMin != null && line.thresholdMin > 0) {
        insertData.par_stated_at = new Date().toISOString();
      }
      // r115: the sheet that made it, so it can be taken back with the sheet.
      // Only a created good carries it; a skipped one returned above.
      if (createOnly && importId) insertData.import_id = importId;

      // The venue's own label wins (ADR 0130). This used to read the library
      // row's name and store THAT, which is how "House White Wine" came back
      // from the Antalya receiving screen as "HOUSE WHITE" — a Sim Meyhouse
      // row, on every screen, forever, because restaurant_inventory.wine_name
      // is what /inventory renders. The library name is the fallback for a
      // line that arrived as a bare wineId and carries no label of its own.
      let libraryName: string | null = null;
      if (!line.wineDraft?.name) {
        const { data: mw } = await client
          .from("master_wine_library")
          .select("name")
          .eq("id", masterWineId)
          .maybeSingle();
        libraryName = mw?.name ?? null;
      }
      insertData.wine_name = line.wineDraft?.name ?? libraryName;

      const { data: created, error: insertError } = await client
        .from("restaurant_inventory")
        .insert(insertData)
        .select("id")
        .single();

      if (insertError || !created?.id) {
        throw new HttpException(
          insertError?.message || "Failed to create inventory item",
          HttpStatus.BAD_REQUEST,
        );
      }

      inventoryId = created.id;
      status = "created";
      costKept = keepsCost;
    }

    if (qty > 0) {
      const { error: rpcError } = await client.rpc("apply_stock_movement", {
        p_inventory_id: inventoryId,
        p_stock_state: "live",
        p_delta: qty,
        // Live enum inventory_transaction_type has no 'restock' — topping up an
        // existing item is a 'purchase'; a brand new row is 'initial'.
        p_transaction_type: status === "created" ? "initial" : "purchase",
        p_source: source === "menu_scan" ? "import" : "manual",
        p_reason: reason || `bulk receive (${source})`,
        p_unit_cost: unitCost,
        p_location_id: line.storageLocationId ?? null,
        p_cost_provenance:
          line.costProvenance ?? (unitCost !== null ? "manual" : null),
        // ADR 0141 — the house this line is being received into. `inventoryId`
        // here is either a row this method just INSERTed under `restaurantId`
        // or one it read back with `.eq("restaurant_id", restaurantId)`.
        p_restaurant_id: restaurantId,
        ...(stockKey ? { p_idempotency_key: stockKey } : {}),
      });

      if (rpcError) {
        throw new HttpException(
          `Stock movement failed: ${rpcError.message}`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    return { status, inventoryId, costKept };
  }

  /**
   * A line whose key is already booked may only be the same line again. One
   * edited since (another good, count or cost) would move nothing and still
   * read as recorded, so it fails and says what the book holds.
   */
  private async refuseAChangedReplay(
    client: any,
    restaurantId: string,
    stockKey: string,
    line: { inventoryId: string | null; qty: number; unitCost: number | null },
  ): Promise<void> {
    const { data: booked, error } = await client
      .from("inventory_transactions")
      .select("inventory_id, quantity_change, unit_cost")
      .eq("restaurant_id", restaurantId)
      .eq("idempotency_key", stockKey)
      .maybeSingle();
    if (error) {
      throw new HttpException(
        "Whether this line was already recorded could not be read, so nothing was added. Save again.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!booked) return;
    // The ledger keeps a unit cost to six places.
    const cost = (v: number | string | null) =>
      v === null ? null : Number(v).toFixed(6);
    if (
      booked.inventory_id !== line.inventoryId ||
      Number(booked.quantity_change) !== line.qty ||
      cost(booked.unit_cost) !== cost(line.unitCost)
    ) {
      throw new HttpException(
        `This line was already recorded with ${booked.quantity_change} in stock before it was changed. Remove it here and correct the item on Inventory.`,
        HttpStatus.CONFLICT,
      );
    }
  }

  async getInventorySummary(restaurantId: string) {
    // Neither read needs the other's answer, so they are asked together.
    const [rawInventory, rawLowStock] = await Promise.all([
      this.dbService.getRestaurantInventory(restaurantId),
      this.dbService.getLowStockItems(restaurantId),
    ]);
    const inventory = rawInventory ?? [];
    const lowStock = rawLowStock ?? [];

    const totalItems = inventory.length;
    // Only goods kept in bottles add: 2,000 g of flour is not 2,000 bottles.
    const totalBottles = sumBottles(inventory);
    const itemsInBottles = inventory.filter(countsAsBottles).length;

    // ONE definition, from common/stock-status.ts, over the SAME rows.
    //
    // `criticalCount` was `stock_live === 0` — which is "out of stock", a
    // different question — so it answered 0 for the sim tenant at the exact
    // moment the alert service was calling a wine at 2/5 critical. And
    // `lowStockCount` was `lowStock.length`, a second read of a second source
    // (`v_low_stock_items`) whose predicate the chip did not share. Counting
    // both from one classification over one array means the three numbers on
    // the page can no longer disagree about the same wine.
    const bands = inventory.map((item: any) =>
      classifyStock(item.stock_live, item.threshold_min),
    );
    const lowStockCount = bands.filter(
      (b) => b === "low" || b === "critical",
    ).length;
    const criticalCount = bands.filter((b) => b === "critical").length;
    const atParCount = bands.filter((b) => b === "at_par").length;
    // A wine whose stock or par we could not read is NOT healthy. Folding it
    // into the healthy count is how an unreadable row becomes a reassuring one.
    const unknownCount = bands.filter((b) => b === "unknown").length;

    // `v_low_stock_items` is still read, and any disagreement with the
    // classification above is REPORTED rather than reconciled silently: the
    // view is a database predicate and this is a TypeScript one, and if they
    // ever drift the page must say so instead of picking a winner.
    if (rawLowStock !== null && lowStock.length !== lowStockCount) {
      this.logger.warn(
        `Low-stock count disagreement for ${restaurantId}: v_low_stock_items says ${lowStock.length}, classifyStock over restaurant_inventory says ${lowStockCount}. One of the two predicates has drifted — see datasets/sim/fixtures/below-par-cases.json.`,
      );
    }

    // Count Toast mappings
    const toastMappedCount = inventory.filter(
      (item) => item.toast_item_guid,
    ).length;
    const toastUnmappedCount = totalItems - toastMappedCount;

    return {
      totalItems,
      totalBottles,
      itemsInBottles,
      itemsInOtherUnits: totalItems - itemsInBottles,
      lowStockCount,
      criticalCount,
      atParCount,
      unknownCount,
      // Was `totalItems - lowStockCount`, which counted every unreadable and
      // every at-par row as healthy. Healthy is now a band a row is IN, not
      // the remainder after subtracting the rows we noticed.
      healthyCount: bands.filter((b) => b === "healthy").length,
      toastMappedCount,
      toastUnmappedCount,
    };
  }

  /**
   * This house's items that the wine library does not have, and where each
   * stands on the research queue (founder, 2026-09-21, ADR 0192's amendment).
   * The /inventory flag reads it. A failed read is a 503 with the reason, never
   * an empty list: "nothing to name" and "could not be read" are different.
   */
  async listHouseItemResearch(
    restaurantId: string,
  ): Promise<{ items: HouseItemResearchView[] }> {
    try {
      return {
        items: await readHouseItemResearch(this.dbService.getClient(), restaurantId),
      };
    } catch (err: any) {
      throw new HttpException(
        err?.message ?? "Which wines wait for research could not be read.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  /**
   * Update an inventory item.
   * After DB update, publishes stock.manual_override event to RabbitMQ
   * so the Buffer Manager can evaluate threshold breaches.
   */
  async updateInventoryItem(
    restaurantId: string,
    itemId: string,
    dto: UpdateInventoryItemDto,
    // ADR 0078 (attribution): from the verified JWT. A manual override is the
    // most consequential manual write on this table and it was landing in the
    // ledger as performed_by_type='system'.
    performedBy?: string | null,
  ) {
    const client = this.dbService.getClient();

    // ADR 0141, second correction 2026-09-12. `stockLive` / `shadowStock` below
    // hand this item id to set_stock_absolute, a SQL wrapper that derives the
    // house from the item and calls apply_stock_movement WITHOUT
    // p_restaurant_id, so neither database-side refusal runs. The scoped read
    // that follows kept `data` and never refused on null, so a PATCH naming
    // another house's item moved that house's stock: a PGlite probe on this
    // tree's migrations took its lots from 9 to empty. Checked FIRST, before
    // any write in this method -- the plain UPDATE of non-stock fields
    // included -- so a foreign item is refused whole, never half-applied.
    await assertInventoryBelongsToRestaurant(
      client,
      restaurantId,
      itemId,
      "updateInventoryItem",
      this.logger,
    );

    // ADR 0193: the house's own prices go FIRST, and only through the one
    // writer (see writeHousePrices); a refusal applies nothing else here.
    const priceChange = await this.writeHousePrices(
      client,
      restaurantId,
      itemId,
      dto,
      performedBy ?? null,
    );

    // Fetch old values for the event payload only (informational — the actual
    // stock delta is computed inside set_stock_absolute against a locked
    // read, not against this value).
    const { data: oldItem } = await client
      .from("restaurant_inventory")
      .select("stock_live, shadow_stock, threshold_min, master_wine_id")
      .eq("restaurant_id", restaurantId)
      .eq("id", itemId)
      .single();

    // NON-stock fields go through a plain UPDATE. Stock (live/shadow) is NO LONGER
    // written directly — it is a projection of inventory_lots, mutated only via the
    // apply_stock_movement RPC (Phase 2 write cutover). A direct stock_live write would
    // desync from lots and get clobbered by the projection trigger on the next lot change.
    const updateData: Record<string, any> = {};
    if (dto.providerId !== undefined) updateData.provider_id = dto.providerId;
    if (dto.thresholdMin !== undefined) {
      updateData.threshold_min = dto.thresholdMin;
      // A par a person typed is the house's own (r113 g5): firstCount keeps it
      // even at the system default of 3 or 6.
      updateData.par_stated_at = new Date().toISOString();
    }
    if (dto.thresholdMax !== undefined)
      updateData.threshold_max = dto.thresholdMax;
    if (dto.toastItemGuid !== undefined)
      updateData.toast_item_guid = dto.toastItemGuid;
    if (dto.isActive !== undefined) updateData.is_active = dto.isActive;
    if (dto.saleType !== undefined) updateData.sale_type = dto.saleType;
    if (dto.pourSizeMl !== undefined) updateData.pour_size_ml = dto.pourSizeMl;
    // menuPriceGlass / menuPriceBottle are NOT here: they went through
    // set_house_menu_price above, so they carry a version row and an actor.
    if (dto.bottleSizeMl !== undefined)
      updateData.bottle_size_ml = dto.bottleSizeMl;
    if (dto.glassesPerBottleOverride !== undefined)
      updateData.glasses_per_bottle_override = dto.glassesPerBottleOverride;
    // THE NAMING RULE (ADR 0124, founder 2026-09-05): "One alias on the item,
    // library immutable" -- "Names are the house's; identity is the library's."
    //
    // `wine_name` IS that one alias. It is not a new column: it already existed
    // and this service already PREFERS it over the library's name when it reads
    // (`:83`). What did not exist was a way for the house to set it, so a house
    // could not call its house white anything but what the library row said.
    //
    // An empty string CLEARS the alias -- the row falls back to the library
    // name -- rather than storing "" as a name. Nothing here touches
    // `master_wine_library`: the library is immutable from this page, which is
    // the founder's own line, "masterwinelibrary parts /wines not at all".
    if (dto.wineName !== undefined) {
      const alias = dto.wineName.trim();
      updateData.wine_name = alias.length > 0 ? alias : null;
    }

    if (Object.keys(updateData).length > 0) {
      const { error: updErr } = await client
        .from("restaurant_inventory")
        .update(updateData)
        .eq("restaurant_id", restaurantId)
        .eq("id", itemId);
      if (updErr) {
        this.logger.error(`Failed to update inventory item: ${updErr.message}`);
        throw new HttpException(updErr.message, HttpStatus.BAD_REQUEST);
      }
    }

    // Route stock changes through set_stock_absolute rather than computing a
    // delta from `oldItem` here: that read has no lock, so two concurrent
    // manual overrides can both diff against the same stale quantity and lose
    // an update once both deltas land (spine repair, decision A11).
    // set_stock_absolute locks the restaurant_inventory row FIRST and only
    // then reads the true current lot total, so the delta it hands to
    // apply_stock_movement is always computed against a value nobody else can
    // change out from under it.
    const setStockAbsolute = async (
      stockState: "live" | "shadow",
      targetQty: number,
    ) => {
      const { error: rpcErr } = await client.rpc("set_stock_absolute", {
        p_inventory_id: itemId,
        p_stock_state: stockState,
        p_target_qty: targetQty,
        p_transaction_type: "adjustment",
        p_source: "manual",
        p_performed_by: performedBy ?? null,
        p_reason: "manual_override",
        p_idempotency_key: `manual-override:${itemId}:${stockState}:${Date.now()}`,
      });
      if (rpcErr) {
        this.logger.error(
          `set_stock_absolute(${stockState}, ${targetQty}) failed: ${rpcErr.message}`,
        );
        throw new HttpException(rpcErr.message, HttpStatus.BAD_REQUEST);
      }
    };
    if (dto.stockLive !== undefined) {
      await setStockAbsolute("live", dto.stockLive);
    }
    if (dto.shadowStock !== undefined) {
      await setStockAbsolute("shadow", dto.shadowStock);
    }

    // Re-fetch the row (projection now reflects lot changes) for the response.
    const { data, error } = await client
      .from("restaurant_inventory")
      .select(
        `
        *,
        master_wine_library (*),
        restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)
      `,
      )
      .eq("restaurant_id", restaurantId)
      .eq("id", itemId)
      .single();

    if (error) {
      this.logger.error(`Failed to reload inventory item: ${error.message}`);
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }

    // A RENAME RE-DECIDES THE RESEARCH QUEUE (founder, 2026-09-21, ADR 0192's
    // amendment). For an item the wine library does not have, the house's name
    // is the only thing research can go on, so a new name decides again: a
    // placeholder ("wine 1", "house red") is `not_findable` and flagged, a real
    // name is `queued`. Found by the item's id; a row research already
    // `matched` is left alone. This is the edit path the /inventory flag
    // ("Tell us which wine this is ...") points at — the same PATCH and the
    // same gate as every other item edit.
    if (dto.wineName !== undefined && !(data as any)?.master_wine_id) {
      const reloaded = data as Record<string, any>;
      const alias =
        typeof reloaded.wine_name === "string" && reloaded.wine_name.trim()
          ? reloaded.wine_name.trim()
          : null;
      const declared =
        typeof reloaded.display_name === "string" &&
        reloaded.display_name.trim()
          ? reloaded.display_name.trim()
          : null;
      const research = await enqueueHouseItemResearch(client, {
        restaurantId,
        inventoryId: itemId,
        name: alias ?? declared,
        queuedFrom: "rename",
        sourceOrderId: null,
        queuedBy: performedBy ?? null,
      });
      if (!research.ok) {
        this.logger.error(
          `updateInventoryItem: item ${itemId} renamed, but the research queue was not updated: ${research.error}`,
        );
        throw new HttpException(
          `The name was saved, but whether this wine can now be looked up was not recorded (${research.error}). Save the name again to retry.`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
    }

    this.logger.log({
      message: "Inventory item updated",
      restaurantId,
      itemId,
      updatedFields: [
        ...Object.keys(updateData),
        ...(dto.stockLive !== undefined ? ["stock_live"] : []),
        ...(dto.shadowStock !== undefined ? ["shadow_stock"] : []),
      ],
    });

    // Publish stock.manual_override event if stock changed (Buffer Manager threshold eval).
    if (dto.stockLive !== undefined && this.orchestratorService) {
      try {
        await this.orchestratorService.publishEvent(
          "stock.events",
          "stock.manual_override",
          {
            restaurant_id: restaurantId,
            inventory_id: itemId,
            wine_id: oldItem?.master_wine_id || null,
            // Unread old row: null, not 0 -- a made-up old count is as wrong
            // as a made-up par.
            old_stock_live: oldItem?.stock_live ?? null,
            new_stock_live: dto.stockLive,
            old_shadow_stock: oldItem?.shadow_stock ?? null,
            new_shadow_stock: dto.shadowStock ?? oldItem?.shadow_stock ?? 0,
            // r104 (ADR 0372): the old row can be unread; a made-up 6 here told
            // the Buffer Manager a par nobody set. Unknown goes out as null.
            threshold_min: oldItem?.threshold_min ?? null,
            source: "manual_override",
            timestamp: new Date().toISOString(),
          },
        );
      } catch (pubErr) {
        this.logger.warn(
          `Failed to publish stock.manual_override: ${pubErr?.message}`,
        );
      }
    }

    // A threshold crossing has TWO sides, and only one of them was wired.
    //
    // `evaluateInventoryItem` was called from the stock-moving paths only, so
    // stock falling to meet par alerted and par rising to meet stock did not.
    // Measured on the 2026-09-03 lens run: three pars raised above current
    // stock through this door produced 0 notifications; the two-minute sweep
    // caught two of them about nine minutes later, and the third was never
    // explained. The sweep is a backstop, not the mechanism — an owner raising
    // a par is TELLING the system a wine is now short.
    //
    // Fired on a lowering too, not only a raise: the alert ledger has to learn
    // that a crossing was undone, or `last_alert_level` stays advanced and the
    // wine is never alerted about again when it genuinely falls.
    //
    // Fire-and-forget for the same reason the pour path is: an owner's edit
    // must not fail because the notification service is down. The alert
    // service logs its own failures — this `catch` drops a rejection, not a
    // report.
    const parChanged =
      dto.thresholdMin !== undefined &&
      Number(dto.thresholdMin) !== Number(oldItem?.threshold_min ?? NaN);
    if (parChanged && this.lowStockAlerts) {
      void this.lowStockAlerts
        .evaluateInventoryItem(restaurantId, itemId)
        .catch(() => undefined);
    }

    const rollup = await this.fetchLotRollup(restaurantId);
    const mapped = this.mapInventoryItem(
      data,
      rollup.data.get(itemId),
      undefined,
      undefined,
      { rollup: rollup.ok },
    );
    // Said, not implied: "unchanged" and "stale" are different answers from
    // "changed", and the page tells the manager which one happened.
    return priceChange ? { ...mapped, priceChange } : mapped;
  }

  /**
   * THE HOUSE'S OWN PRICES on an inventory PATCH (ADR 0193, founder
   * 2026-09-21: "it should be changed whenever the manager wants").
   *
   * Written only through set_house_menu_price: house-scoped again in SQL,
   * changed_by from the JWT (a change naming nobody is refused, 400), and the
   * trigger closes the open menu_price_versions row and opens a 'manual' one.
   * Called before any other write in the PATCH, so a refused price change does
   * not half-apply the fields beside it. Who may call it is the controller's
   * check (owner or manager), not this method's. Null when the PATCH names
   * neither price.
   */
  private async writeHousePrices(
    client: ReturnType<DatabaseService["getClient"]>,
    restaurantId: string,
    itemId: string,
    dto: UpdateInventoryItemDto,
    performedBy: string | null,
  ): Promise<HousePriceResult | null> {
    if (dto.menuPriceBottle === undefined && dto.menuPriceGlass === undefined) {
      return null;
    }
    return setHouseMenuPrice(client, {
      restaurantId,
      inventoryId: itemId,
      ...(dto.menuPriceBottle !== undefined ? { bottle: dto.menuPriceBottle } : {}),
      ...(dto.menuPriceGlass !== undefined ? { glass: dto.menuPriceGlass } : {}),
      source: "manual",
      changedBy: performedBy,
      reason: "typed on /inventory",
    });
  }

  /**
   * Map a Toast item GUID to an inventory item
   */
  async mapToastItem(restaurantId: string, dto: MapToastItemDto) {
    const client = this.dbService.getClient();

    // Verify the inventory item belongs to this restaurant
    const { data: existing, error: checkError } = await client
      .from("restaurant_inventory")
      .select("id, toast_item_guid")
      .eq("restaurant_id", restaurantId)
      .eq("id", dto.inventoryId)
      .single();

    if (checkError || !existing) {
      throw new HttpException("Inventory item not found", HttpStatus.NOT_FOUND);
    }

    // Check if this Toast GUID is already mapped to another item
    const { data: duplicate } = await client
      .from("restaurant_inventory")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("toast_item_guid", dto.toastItemGuid)
      .neq("id", dto.inventoryId)
      .single();

    if (duplicate) {
      throw new HttpException(
        "Toast item GUID is already mapped to another inventory item",
        HttpStatus.CONFLICT,
      );
    }

    // Update the mapping
    const { data, error } = await client
      .from("restaurant_inventory")
      .update({ toast_item_guid: dto.toastItemGuid })
      .eq("id", dto.inventoryId)
      .select(
        `
        *,
        master_wine_library (bottle_size_ml),
        restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)
      `,
      )
      .single();

    if (error) {
      this.logger.error(`Failed to map Toast item: ${error.message}`);
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }

    this.logger.log({
      message: "Toast item mapped",
      restaurantId,
      inventoryId: dto.inventoryId,
      toastItemGuid: dto.toastItemGuid,
    });

    return this.mapInventoryItem(data);
  }

  /**
   * Bulk map Toast items to inventory
   */
  async bulkMapToastItems(restaurantId: string, dto: BulkMapToastItemsDto) {
    const results = {
      success: [] as string[],
      failed: [] as { inventoryId: string; error: string }[],
    };

    for (const mapping of dto.mappings) {
      try {
        await this.mapToastItem(restaurantId, mapping);
        results.success.push(mapping.inventoryId);
      } catch (error) {
        results.failed.push({
          inventoryId: mapping.inventoryId,
          error: error.message,
        });
      }
    }

    this.logger.log({
      message: "Bulk Toast mapping completed",
      restaurantId,
      successCount: results.success.length,
      failedCount: results.failed.length,
    });

    return results;
  }

  /**
   * Get unmapped inventory items (items without Toast GUID)
   */
  async getUnmappedItems(restaurantId: string) {
    const client = this.dbService.getClient();

    const { data, error } = await client
      .from("restaurant_inventory")
      .select(
        `
        id,
        restaurant_id,
        master_wine_id,
        stock_live,
        is_active,
        created_at,
        master_wine_library (
          name,
          producer,
          vintage
        )
      `,
      )
      .eq("restaurant_id", restaurantId)
      .is("toast_item_guid", null)
      .eq("is_active", true)
      .order("created_at", { ascending: false });

    if (error) {
      this.logger.error(`Failed to get unmapped items: ${error.message}`);
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    return data || [];
  }

  /**
   * Find inventory by Toast item GUID
   */
  async findByToastGuid(restaurantId: string, toastItemGuid: string) {
    const client = this.dbService.getClient();

    const { data, error } = await client
      .from("restaurant_inventory")
      .select(
        `
        *,
        master_wine_library (
          name,
          producer,
          vintage,
          bottle_size_ml
        ),
        restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)
      `,
      )
      .eq("restaurant_id", restaurantId)
      .eq("toast_item_guid", toastItemGuid)
      .eq("is_active", true)
      .single();

    if (error) {
      return null;
    }

    return data ? this.mapInventoryItem(data) : null;
  }

  /**
   * Soft-delete an inventory item (set is_active = false)
   */
  async softDeleteItem(restaurantId: string, itemId: string): Promise<void> {
    const client = this.dbService.getClient();

    // Try by restaurant_inventory.id (PK) first
    const { data: byPk, error: pkError } = await client
      .from("restaurant_inventory")
      .update({ is_active: false })
      .eq("restaurant_id", restaurantId)
      .eq("id", itemId)
      .select("id");

    if (pkError) {
      this.logger.error(`softDeleteItem (by PK) error: ${pkError.message}`);
      throw new HttpException(pkError.message, HttpStatus.BAD_REQUEST);
    }

    if (byPk && byPk.length > 0) {
      this.logger.log({
        message: "Inventory item soft-deleted by PK",
        restaurantId,
        itemId,
      });
      return;
    }

    // Fallback: caller may have passed master_wine_id instead of restaurant_inventory.id
    this.logger.warn(
      `softDeleteItem: no row matched id=${itemId}; retrying by master_wine_id`,
    );
    const { data: byWineId, error: wineError } = await client
      .from("restaurant_inventory")
      .update({ is_active: false })
      .eq("restaurant_id", restaurantId)
      .eq("master_wine_id", itemId)
      .select("id");

    if (wineError) {
      this.logger.error(
        `softDeleteItem (by master_wine_id) error: ${wineError.message}`,
      );
      throw new HttpException(wineError.message, HttpStatus.BAD_REQUEST);
    }

    if (!byWineId || byWineId.length === 0) {
      this.logger.error(
        `softDeleteItem: item not found — id=${itemId}, restaurantId=${restaurantId}`,
      );
      throw new HttpException(
        `Inventory item not found (id: ${itemId})`,
        HttpStatus.NOT_FOUND,
      );
    }

    this.logger.log({
      message: "Inventory item soft-deleted by master_wine_id",
      restaurantId,
      itemId,
    });
  }

  /**
   * Remove Toast item mapping
   */
  async unmapToastItem(restaurantId: string, inventoryId: string) {
    const client = this.dbService.getClient();

    const { data, error } = await client
      .from("restaurant_inventory")
      .update({ toast_item_guid: null })
      .eq("restaurant_id", restaurantId)
      .eq("id", inventoryId)
      .select(
        `
        *,
        master_wine_library (bottle_size_ml),
        restaurants!restaurant_inventory_restaurant_id_fkey (default_pour_ml, measurement_unit)
      `,
      )
      .single();

    if (error) {
      this.logger.error(`Failed to unmap Toast item: ${error.message}`);
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }

    this.logger.log({
      message: "Toast item unmapped",
      restaurantId,
      inventoryId,
    });

    return this.mapInventoryItem(data);
  }
}
