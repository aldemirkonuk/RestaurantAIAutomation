import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import {
  inventoryVolumesFromRow,
  PosHubService,
  resolveSaleVolume,
} from "./pos-hub.service";
import { SaleUnit, SaleUnitAnswerDto } from "./dto/pos-mapping-review.dto";

/**
 * Sale-unit review surface — read the evidence, a human writes the answer.
 *
 * WHY THIS EXISTS
 * ---------------
 * `pos_item_mappings.sale_unit` was added on 2026-08-24 and every mapping
 * written before it carries null. ADR 0011 then removed the `?? "bottle"`
 * default that had resolved those nulls: `PosHubService.applyStockEffects`
 * now fails closed, so a sale on an unanswered mapping depletes NOTHING and
 * the line queues in `pos_unresolved_lines` as `no_sale_volume`. Unanswered
 * stock therefore reads HIGH, not low. "Unanswered" means what the import
 * means by it (ADR 0281): `resolveSaleVolume` reads `sale_volume_ml` first,
 * so a row with a volume and no unit label is answered, and a row labelled
 * 'glass' whose inventory carries no pour size is not. The column cannot be
 * backfilled by this service or any other:
 * "BORDEAUX BLEND" and "NERELLO MASCALESE MORETTO" do not say glass or
 * bottle, and B36 exists precisely because guessing from the name is worse
 * than an honest queue — a wrong unit looks answered.
 *
 * So this service is strictly read + explicit-write. It NEVER writes a unit it
 * derived itself. `listNeedingSaleUnit` assembles everything a human needs to
 * decide one row without opening another screen; `setSaleUnit` writes only the
 * literal value the human sent.
 *
 * THE EVIDENCE, AND WHAT IT IS NOT
 * --------------------------------
 * The useful signal is price: an $18 line against a $90 bottle is a glass.
 * This service returns the observed POS line price and the inventory bottle
 * price as SEPARATE, RAW fields. It computes no ratio, emits no suggestion,
 * and ranks no candidate — turning the two numbers into a verdict is the
 * human's job, and a "suggested_unit" field would be an inferred unit wearing
 * a different name. `next_sale` is not a suggestion either: it is what the
 * import will do to this row on its next sale, computed by the import's own
 * `resolveSaleVolume` over the same columns (ADR 0281).
 *
 * Evidence is reported as absent rather than omitted. A row with no observed
 * line and no reachable inventory row returns explicit zero/null fields and an
 * `inventory_link` of "dangling"/"unmapped", so the surface can say "nothing
 * to go on here" instead of rendering blanks that look like data.
 *
 * WHY THE WRITE PATH READS FIRST
 * ------------------------------
 * `PosHubService.upsertItemMapping` builds its row from scratch — absent
 * fields become `is_wine: false`, `inventory_id: null`, `category: null`. It
 * upserts on (restaurant_id, source, external_item_id, item_name), so sending
 * only an identity plus a unit would UPSERT OVER the existing row and wipe the
 * inventory link that makes the mapping worth anything. Every write here
 * therefore loads the current row and merges, so `sale_unit` is the only
 * column whose value changes.
 */

export type InventoryLink = "ok" | "unmapped" | "dangling";

/**
 * What the import does to stock on this mapping's next sale (ADR 0281). Read
 * from the same columns, by the same function, as `applyStockEffects`, so the
 * review cannot say "depletes nothing" about a button that takes stock out.
 * Discriminated on `kind`, not a boolean: strictNullChecks is off here.
 */
export type NextSaleEffect =
  | { kind: "whole_bottle" }
  | { kind: "volume"; ml: number }
  /** The button sells a drink or a dish: its sale draws that recipe's goods. */
  | { kind: "recipe" }
  | {
      kind: "depletes_nothing";
      reason: string;
      /**
       * The `pos_unresolved_lines.reason` the sale is queued under, or null
       * when the line is not a stock line at all and is not queued.
       */
      queued_as: "unmapped" | "no_sale_volume" | null;
    };

export interface ObservedPrice {
  /**
   * Which key matched the POS lines, mirroring
   * `PosHubService.resolveWine`: external id first, exact lowercase name
   * second. Null when no line matched at all.
   */
  matched_by: "external_item_id" | "item_name" | null;
  line_count: number;
  unit_count: number;
  min: number | null;
  max: number | null;
  latest: number | null;
  latest_at: string | null;
}

export interface InventoryEvidence {
  id: string;
  wine_name: string | null;
  bottle_size_ml: number | null;
  pour_size_ml: number | null;
  /** Bottle price — the number to read the observed line price against. */
  menu_price_current: number | null;
  menu_price_glass: number | null;
}

export interface SaleUnitReviewRow {
  id: string;
  source: string;
  external_item_id: string | null;
  item_name: string | null;
  category: string | null;
  is_wine: boolean;
  sale_unit: SaleUnit | null;
  /**
   * The volume one sale removes, which the import reads BEFORE `sale_unit`
   * (ADR 0011). A row with this set and no unit is answered.
   */
  sale_volume_ml: number | null;
  updated_at: string | null;
  /**
   * True when this row reaches the unit branch of `applyStockEffects` at all
   * (wine, with an inventory id). A row that is false here cannot mis-deplete
   * today no matter what its unit is.
   */
  depletes_stock: boolean;
  /**
   * What the import DOES to stock on this row's next sale, as it stands now.
   * Not advice. Replaced `effect_if_unanswered: "depletes_nothing"`, which was
   * hard-coded on every row and so told the house that 57 glass, single and
   * carafe buttons deplete nothing while their sales took stock out (A-041).
   */
  next_sale: NextSaleEffect;
  inventory_link: InventoryLink;
  inventory: InventoryEvidence | null;
  observed_price: ObservedPrice;
}

export interface SaleUnitReviewResponse {
  restaurant_id: string;
  checks_scanned: number;
  checks_window: { from: string | null; to: string | null };
  summary: {
    total_mappings: number;
    /**
     * Mappings whose sale volume the import cannot resolve from what is known
     * now (`resolveSaleVolume` returns unresolved): no usable
     * `sale_volume_ml`, and no unit the inventory row can turn into one.
     * A row already labelled `glass` is counted here while the inventory row
     * it reaches has no usable `pour_size_ml`: answering the unit again cannot
     * clear it. The pour size (on the inventory row) or a `sale_volume_ml`
     * (on the mapping) does, and the row's `next_sale.reason` names the gap.
     */
    needing_unit: number;
    returned: number;
    with_observed_price: number;
    with_inventory: number;
    dangling_inventory: number;
    /**
     * Mappings, of all of them, whose next sale moves no stock and lands in
     * `pos_unresolved_lines` (`next_sale.queued_as` set): as `no_sale_volume`,
     * or as `unmapped` when the mapping names no inventory row of this house.
     * Named `deplete_on_next_sale` until 2026-09-05, which said the opposite
     * of what happens; until ADR 0281 it counted every unlabelled row, which
     * included the buttons whose volume the import does read.
     */
    queue_on_next_sale: number;
  };
  items: SaleUnitReviewRow[];
}

export interface SetSaleUnitResult {
  mapping_id: string;
  ok: boolean;
  sale_unit: SaleUnit | null;
  previous_sale_unit: SaleUnit | null;
  item_name: string | null;
  error?: string;
}

/** One POS button that has arrived on a check and moved no stock. */
export interface UnresolvedLineGroup {
  source: string;
  external_item_id: string | null;
  item_name: string;
  /** `unmapped` = we do not know what it is. `no_sale_volume` = we do, but not how much. */
  reason: string;
  /** Set only on `no_sale_volume` — the row the mapping already points at. */
  mapped_inventory_id: string | null;
  /** How many queued lines this button accounts for. */
  occurrences: number;
  /** Units sold across those lines — the stock that has NOT moved. */
  qty_total: number;
  /** Money the POS charged for them: what the queue is worth ignoring. */
  revenue_total: number;
  first_seen: string | null;
  last_seen: string | null;
  /** Ids of the queue rows this group folds, so a resolve can close them. */
  line_ids: string[];
}

export interface UnresolvedLinesResponse {
  restaurant_id: string;
  summary: {
    open_lines: number;
    distinct_items: number;
    unmapped: number;
    no_sale_volume: number;
    qty_total: number;
    revenue_total: number;
    /** True when the read hit the cap, so the counts are a floor, not a total. */
    truncated: boolean;
  };
  items: UnresolvedLineGroup[];
}

const DEFAULT_CHECK_LIMIT = 500;
const UNRESOLVED_LINE_LIMIT = 2000;
/**
 * PostgREST answers at most 1,000 rows per request. Both reads below ask for
 * up to 2,000, so a single `.limit()` was silently cut at 1,000: the queue's
 * `truncated` (rows >= 2,000) could never be true, and its counts read as a
 * total when they were a floor; a `checkLimit` over 1,000 scanned 1,000
 * checks and reported them as the window asked for (readers lane r5).
 */
const PAGE = 1000;

/**
 * Up to `limit` rows, read in pages of at most PAGE so no page meets the API's
 * cap. Stops early on a short page. A failed page fails the whole read: a
 * part read is never passed off as the whole (ADR 0067).
 */
async function readUpTo<T>(
  limit: number,
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  while (rows.length < limit) {
    const from = rows.length;
    const to = Math.min(limit, from + PAGE) - 1;
    const { data, error } = await page(from, to);
    if (error) throw new Error(error.message);
    const got = data ?? [];
    rows.push(...got);
    if (got.length < to - from + 1) break;
  }
  return rows;
}
/**
 * Inventory ids per `.in()` read. Since ADR 0281 the review reads the
 * inventory of every mapping, not only the unanswered ones, so the id list
 * grows with the house's menu. Chunked so a large menu neither outgrows the
 * request URL nor meets the API's row cap in one read (the same bound as
 * procurement/overdue-order-reads.ts).
 */
const INVENTORY_IN_CHUNK = 150;

interface PriceAccumulator {
  line_count: number;
  unit_count: number;
  min: number | null;
  max: number | null;
  latest: number | null;
  latest_at: string | null;
}

function emptyObservedPrice(): ObservedPrice {
  return {
    matched_by: null,
    line_count: 0,
    unit_count: 0,
    min: null,
    max: null,
    latest: null,
    latest_at: null,
  };
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The evidence row read the way the import reads it: the positive() rule. */
function volumesOf(inventory: InventoryEvidence | null) {
  return inventory ? inventoryVolumesFromRow(inventory) : null;
}

/** A button linked to a drink or a dish; its unit and inventory id are not read. */
function drawsRecipe(m: any): boolean {
  return Boolean(m.cocktail_id || m.dish_id);
}

/**
 * What `PosHubService.applyStockEffects` does with this mapping's next sale,
 * branch for branch: a recipe button → its recipe; not a stock line → skipped; no inventory id → queued
 * `unmapped`; an id this house's scoped read does not return → queued
 * `unmapped`; then `resolveSaleVolume` decides (ADR 0011, ADR 0281).
 */
function nextSaleFor(
  m: any,
  inventory: InventoryEvidence | null,
): NextSaleEffect {
  if (drawsRecipe(m)) return { kind: "recipe" };
  if (m.is_wine !== true) {
    return {
      kind: "depletes_nothing",
      reason: "not a stock line: the sale is kept on the check, no stock moves",
      queued_as: null,
    };
  }
  if (!m.inventory_id) {
    return {
      kind: "depletes_nothing",
      reason: "the mapping names no inventory item",
      queued_as: "unmapped",
    };
  }
  if (!inventory) {
    return {
      kind: "depletes_nothing",
      reason: `inventory item ${m.inventory_id} is not one of this restaurant's`,
      queued_as: "unmapped",
    };
  }
  const resolved = resolveSaleVolume(
    toNumberOrNull(m.sale_volume_ml),
    m.sale_unit,
    volumesOf(inventory),
  );
  if (resolved.mode === "unresolved") {
    return {
      kind: "depletes_nothing",
      reason: resolved.reason,
      queued_as: "no_sale_volume",
    };
  }
  return resolved.mode === "volume"
    ? { kind: "volume", ml: resolved.ml }
    : { kind: "whole_bottle" };
}

@Injectable()
export class PosMappingReviewService {
  private readonly logger = new Logger(PosMappingReviewService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly posHub: PosHubService,
  ) {}

  // =========================================================================
  // Read
  // =========================================================================

  async listNeedingSaleUnit(
    restaurantId: string,
    opts: { includeAnswered?: boolean; checkLimit?: number } = {},
  ): Promise<SaleUnitReviewResponse> {
    const checkLimit = opts.checkLimit ?? DEFAULT_CHECK_LIMIT;
    const db = this.dbService.getClient();

    // One fetch, filtered in memory. The whole point of the surface is that
    // the set is small and reviewed in a single pass, and reading all of it
    // is what makes `summary.total_mappings` honest rather than a second
    // round-trip that could disagree with the rows below it.
    const allMappings = await readUpTo<any>(Infinity, (from, to) =>
      db
        .from("pos_item_mappings")
        .select(
          "id, source, external_item_id, item_name, category, is_wine, inventory_id, cocktail_id, dish_id, sale_unit, sale_volume_ml, updated_at",
        )
        .eq("restaurant_id", restaurantId)
        .order("id", { ascending: true })
        .range(from, to),
    );

    // Every mapping's inventory is read, not only the returned rows': whether
    // a row is answered, and what its next sale does, both depend on it, and
    // the summary counts are over all mappings (ADR 0281).
    const [inventoryById, priceIndex] = await Promise.all([
      this.loadInventory(restaurantId, allMappings),
      this.loadObservedPrices(restaurantId, checkLimit),
    ]);

    const inventoryOf = (m: any): InventoryEvidence | null =>
      m.inventory_id ? (inventoryById.get(m.inventory_id) ?? null) : null;
    const nextSaleOf = (m: any): NextSaleEffect =>
      nextSaleFor(m, inventoryOf(m));
    // The unit question is answered when the import can resolve a volume
    // from the row and the inventory it reaches.
    const needingUnit = allMappings.filter(
      (m: any) =>
        !drawsRecipe(m) &&
        resolveSaleVolume(
          toNumberOrNull(m.sale_volume_ml),
          m.sale_unit,
          volumesOf(inventoryOf(m)),
        ).mode === "unresolved",
    );
    const selected = opts.includeAnswered ? allMappings : needingUnit;

    const items: SaleUnitReviewRow[] = selected.map((m: any) => {
      const inventory = inventoryOf(m);
      const inventory_link: InventoryLink = !m.inventory_id
        ? "unmapped"
        : inventory
          ? "ok"
          : "dangling";

      return {
        id: m.id,
        source: m.source,
        external_item_id: m.external_item_id || null,
        item_name: m.item_name || null,
        category: m.category ?? null,
        is_wine: m.is_wine === true,
        sale_unit: (m.sale_unit as SaleUnit | null) ?? null,
        sale_volume_ml: toNumberOrNull(m.sale_volume_ml),
        updated_at: m.updated_at ?? null,
        depletes_stock: m.is_wine === true && !!m.inventory_id,
        next_sale: nextSaleOf(m),
        inventory_link,
        inventory,
        observed_price: this.observedPriceFor(m, priceIndex),
      };
    });

    // Rows a human can actually decide come first: observed price, then a
    // reachable bottle price, then alphabetical so the pass is repeatable.
    items.sort((a, b) => {
      const evidence = (r: SaleUnitReviewRow) =>
        (r.observed_price.line_count > 0 ? 2 : 0) + (r.inventory ? 1 : 0);
      const diff = evidence(b) - evidence(a);
      if (diff !== 0) return diff;
      return (a.item_name || "").localeCompare(b.item_name || "");
    });

    return {
      restaurant_id: restaurantId,
      checks_scanned: priceIndex.checksScanned,
      checks_window: priceIndex.window,
      summary: {
        total_mappings: allMappings.length,
        needing_unit: needingUnit.length,
        returned: items.length,
        with_observed_price: items.filter(
          (r) => r.observed_price.line_count > 0,
        ).length,
        with_inventory: items.filter((r) => r.inventory_link === "ok").length,
        dangling_inventory: items.filter((r) => r.inventory_link === "dangling")
          .length,
        queue_on_next_sale: allMappings.filter((m: any) => {
          const effect = nextSaleOf(m);
          return effect.kind === "depletes_nothing" && effect.queued_as != null;
        }).length,
      },
      items,
    };
  }

  /**
   * Inventory evidence, scoped to the mapping's own restaurant.
   *
   * The `.eq("restaurant_id", …)` is not redundant: `inventory_id` carries no
   * foreign key, so a mapping can hold an id belonging to another tenant's
   * inventory (or to a row that has since been deleted). Scoping the read
   * means such a row reports `inventory_link: "dangling"` instead of quietly
   * showing another restaurant's bottle price as this restaurant's evidence.
   */
  private async loadInventory(
    restaurantId: string,
    mappings: any[],
  ): Promise<Map<string, InventoryEvidence>> {
    const ids = Array.from(
      new Set(
        mappings
          .map((m) => m.inventory_id)
          .filter(
            (id): id is string => typeof id === "string" && id.length > 0,
          ),
      ),
    );
    const byId = new Map<string, InventoryEvidence>();
    if (ids.length === 0) return byId;

    for (let i = 0; i < ids.length; i += INVENTORY_IN_CHUNK) {
      const { data, error } = await this.dbService
        .getClient()
        .from("restaurant_inventory")
        .select(
          "id, wine_name, bottle_size_ml, pour_size_ml, menu_price_current, menu_price_glass",
        )
        .eq("restaurant_id", restaurantId)
        .in("id", ids.slice(i, i + INVENTORY_IN_CHUNK));
      if (error) throw new Error(error.message);

      for (const row of data || []) {
        byId.set(row.id, {
          id: row.id,
          wine_name: row.wine_name ?? null,
          bottle_size_ml: toNumberOrNull(row.bottle_size_ml),
          pour_size_ml: toNumberOrNull(row.pour_size_ml),
          menu_price_current: toNumberOrNull(row.menu_price_current),
          menu_price_glass: toNumberOrNull(row.menu_price_glass),
        });
      }
    }
    return byId;
  }

  /**
   * Observed POS line prices, indexed exactly the way the ingest resolver
   * looks a line up (`PosHubService.resolveWine`): by `external_item_id`
   * first, by exact lowercased `item_name` second. Indexing any other way
   * would show a price for lines that will not actually resolve to this
   * mapping when they arrive.
   */
  private async loadObservedPrices(
    restaurantId: string,
    checkLimit: number,
  ): Promise<{
    byExternalId: Map<string, PriceAccumulator>;
    byName: Map<string, PriceAccumulator>;
    checksScanned: number;
    window: { from: string | null; to: string | null };
  }> {
    const byExternalId = new Map<string, PriceAccumulator>();
    const byName = new Map<string, PriceAccumulator>();

    const client = this.dbService.getClient();
    const checks = await readUpTo<any>(checkLimit, (from, to) =>
      client
        .from("pos_checks")
        .select("items, closed_at")
        .eq("restaurant_id", restaurantId)
        .not("closed_at", "is", null)
        .order("closed_at", { ascending: false })
        // A tiebreak, so a page boundary never repeats or skips a check.
        .order("id", { ascending: false })
        .range(from, to),
    );
    let from: string | null = null;
    let to: string | null = null;

    const record = (
      index: Map<string, PriceAccumulator>,
      key: string,
      price: number,
      qty: number,
      closedAt: string | null,
    ) => {
      const acc = index.get(key) ?? {
        line_count: 0,
        unit_count: 0,
        min: null,
        max: null,
        latest: null,
        latest_at: null,
      };
      acc.line_count += 1;
      acc.unit_count += qty;
      acc.min = acc.min === null ? price : Math.min(acc.min, price);
      acc.max = acc.max === null ? price : Math.max(acc.max, price);
      // Checks arrive newest-first, so the first sighting of a key is the
      // latest one. Later sightings are older and must not overwrite it.
      if (acc.latest === null) {
        acc.latest = price;
        acc.latest_at = closedAt;
      }
      index.set(key, acc);
    };

    for (const check of checks) {
      const closedAt: string | null = check.closed_at ?? null;
      if (closedAt) {
        if (to === null || closedAt > to) to = closedAt;
        if (from === null || closedAt < from) from = closedAt;
      }
      const lines = Array.isArray(check.items) ? check.items : [];
      for (const line of lines) {
        // `price` is the POS unit price, not the extended line total — the
        // same field `logConsumption` books as `unit_price` — so it is
        // directly comparable to `menu_price_current`.
        const price = toNumberOrNull(line?.price);
        if (price === null) continue;
        const qty = Math.max(0, Math.round(toNumberOrNull(line?.qty) ?? 0));
        const externalId = line?.external_item_id;
        if (typeof externalId === "string" && externalId.length > 0) {
          record(byExternalId, externalId, price, qty, closedAt);
        }
        const name = line?.name;
        if (typeof name === "string" && name.length > 0) {
          record(byName, name.toLowerCase(), price, qty, closedAt);
        }
      }
    }

    return {
      byExternalId,
      byName,
      checksScanned: checks.length,
      window: { from, to },
    };
  }

  private observedPriceFor(
    mapping: any,
    index: {
      byExternalId: Map<string, PriceAccumulator>;
      byName: Map<string, PriceAccumulator>;
    },
  ): ObservedPrice {
    const externalId = mapping.external_item_id;
    if (typeof externalId === "string" && externalId.length > 0) {
      const hit = index.byExternalId.get(externalId);
      if (hit) return { matched_by: "external_item_id", ...hit };
    }
    const name = mapping.item_name;
    if (typeof name === "string" && name.length > 0) {
      const hit = index.byName.get(name.toLowerCase());
      if (hit) return { matched_by: "item_name", ...hit };
    }
    return emptyObservedPrice();
  }

  // =========================================================================
  // Write — the human's answer, and nothing else
  // =========================================================================

  async setSaleUnit(
    restaurantId: string,
    mappingId: string,
    saleUnit: SaleUnit,
    /** undefined keeps the saved volume, null clears it. */
    saleVolumeMl?: number | null,
  ): Promise<SetSaleUnitResult> {
    const existing = await this.loadMapping(restaurantId, mappingId);
    if (!existing) {
      throw new Error(`Mapping ${mappingId} not found for this restaurant`);
    }

    // Merge, never replace. See the class comment: upsertItemMapping rebuilds
    // the row from the object it is handed, so every column that must survive
    // has to be passed back in explicitly.
    const saved = await this.posHub.upsertItemMapping(restaurantId, {
      source: existing.source,
      external_item_id: existing.external_item_id,
      item_name: existing.item_name,
      category: existing.category,
      is_wine: existing.is_wine === true,
      master_wine_id: existing.master_wine_id,
      inventory_id: existing.inventory_id,
      // r115 drinks-g1: a recipe button keeps its recipe (and so its serves
      // per sale, which upsertItemMapping leaves alone when the key is not
      // sent). Leaving it out unlinked the recipe on a sale-unit answer.
      cocktail_id: existing.cocktail_id ?? null,
      dish_id: existing.dish_id ?? null,
      sale_unit: saleUnit,
      // ADR 0281: upsertItemMapping writes sale_volume_ml from what it is
      // handed, so leaving it out wiped the volume the import reads first:
      // answering "glass" on a 150ml button made its next sale queue.
      sale_volume_ml: existing.sale_volume_ml ?? null,
      // It outranks the unit (ADR 0011), so "one bottle" must be able to clear it.
      ...(saleVolumeMl === undefined ? {} : { sale_volume_ml: saleVolumeMl }),
    });

    return {
      mapping_id: mappingId,
      ok: true,
      sale_unit: (saved?.sale_unit as SaleUnit | null) ?? saleUnit,
      previous_sale_unit: (existing.sale_unit as SaleUnit | null) ?? null,
      item_name: existing.item_name || null,
    };
  }

  /**
   * Batch form. Entries are applied one at a time and independently: a human
   * working through ninety-odd rows should not lose the eighty that were right
   * because the eighty-first names a mapping that was deleted underneath them.
   */
  async setSaleUnitBatch(
    restaurantId: string,
    answers: SaleUnitAnswerDto[],
  ): Promise<{
    updated: number;
    failed: number;
    results: SetSaleUnitResult[];
  }> {
    const results: SetSaleUnitResult[] = [];
    for (const answer of answers) {
      try {
        results.push(
          await this.setSaleUnit(
            restaurantId,
            answer.mapping_id,
            answer.sale_unit,
            answer.sale_volume_ml,
          ),
        );
      } catch (error: any) {
        this.logger.warn(
          `sale_unit write failed for mapping ${answer.mapping_id}: ${error?.message}`,
        );
        results.push({
          mapping_id: answer.mapping_id,
          ok: false,
          sale_unit: null,
          previous_sale_unit: null,
          item_name: null,
          error: error?.message || "Update failed",
        });
      }
    }
    return {
      updated: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }

  /**
   * Scoped by restaurant as well as id — the id alone is a global primary key,
   * so without the `restaurant_id` filter a caller holding any mapping uuid
   * could set the unit on another restaurant's mapping.
   */
  private async loadMapping(restaurantId: string, mappingId: string) {
    const { data, error } = await this.dbService
      .getClient()
      .from("pos_item_mappings")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .eq("id", mappingId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  /**
   * The open unresolved-line queue, folded per POS button.
   *
   * `pos_unresolved_lines` has had a writer since decision B20 and, until now,
   * no reader anywhere in the product — the SPA called exactly two pos-hub
   * routes. A queue nobody can see is indistinguishable from the dropped line
   * B20 was written to prevent, which is the same absence-as-health shape as
   * every other finding on this run.
   *
   * Folded by (source, external_item_id, item_name, reason) because the owner
   * answers a BUTTON once, not a line forty times: the Sim Meyhouse run had 39
   * open rows over a much smaller set of buttons, and asking about each row
   * separately is how a workable queue becomes a pile.
   *
   * `qty_total` and `revenue_total` are the point of the screen: they are the
   * stock that did not move and the money it was sold for. A truncated read
   * says so rather than reporting its cap as the total (ADR 0067).
   */
  async listUnresolvedLines(
    restaurantId: string,
  ): Promise<UnresolvedLinesResponse> {
    const client = this.dbService.getClient();
    // A failed read is never an empty queue (ADR 0067): readUpTo throws, and
    // returning [] would render "nothing to do" over stalled lines.
    const rows = await readUpTo<any>(UNRESOLVED_LINE_LIMIT, (from, to) =>
      client
        .from("pos_unresolved_lines")
        .select("*")
        .eq("restaurant_id", restaurantId)
        .eq("resolved", false)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    );
    const groups = new Map<string, UnresolvedLineGroup>();
    for (const r of rows) {
      const reason = String(r.reason ?? "unmapped");
      const key = [
        String(r.source ?? ""),
        String(r.external_item_id ?? ""),
        String(r.item_name ?? ""),
        reason,
      ].join(" ");
      const qty = toNumberOrNull(r.qty) ?? 0;
      const price = toNumberOrNull(r.price) ?? 0;
      const seenAt = r.created_at ? String(r.created_at) : null;

      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          source: String(r.source ?? ""),
          external_item_id: r.external_item_id ?? null,
          item_name: String(r.item_name ?? ""),
          reason,
          mapped_inventory_id: r.mapped_inventory_id ?? null,
          occurrences: 1,
          qty_total: qty,
          revenue_total: Math.round(qty * price * 100) / 100,
          first_seen: seenAt,
          last_seen: seenAt,
          line_ids: [String(r.id)],
        });
        continue;
      }
      existing.occurrences += 1;
      existing.qty_total += qty;
      existing.revenue_total =
        Math.round((existing.revenue_total + qty * price) * 100) / 100;
      existing.mapped_inventory_id =
        existing.mapped_inventory_id ?? r.mapped_inventory_id ?? null;
      if (seenAt) {
        if (!existing.first_seen || seenAt < existing.first_seen)
          existing.first_seen = seenAt;
        if (!existing.last_seen || seenAt > existing.last_seen)
          existing.last_seen = seenAt;
      }
      existing.line_ids.push(String(r.id));
    }

    const items = [...groups.values()].sort(
      (a, b) => b.qty_total - a.qty_total || b.occurrences - a.occurrences,
    );

    return {
      restaurant_id: restaurantId,
      summary: {
        open_lines: rows.length,
        distinct_items: items.length,
        unmapped: rows.filter((r) => (r.reason ?? "unmapped") === "unmapped")
          .length,
        no_sale_volume: rows.filter((r) => r.reason === "no_sale_volume")
          .length,
        qty_total: items.reduce((s, i) => s + i.qty_total, 0),
        revenue_total:
          Math.round(items.reduce((s, i) => s + i.revenue_total, 0) * 100) /
          100,
        truncated: rows.length >= UNRESOLVED_LINE_LIMIT,
      },
      items,
    };
  }
}
