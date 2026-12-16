import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import {
  AUTO_MATCH_THRESHOLD,
  SUGGEST_THRESHOLD,
  normalizeDescription,
  trigramSimilarity,
} from "../procurement/documents/line-matcher";
import { PosHubService, resolveSaleVolume } from "./pos-hub.service";
import { countedInBottles, foldUsageItems, historyItemId, normItemName, type HistoryUsage } from "./history-pars";

// Top of the trigram band: above any near-name sibling (0.88), below the SKU
// (0.97) and external-id (0.99) tiers.
const EXACT_NAME_CONFIDENCE = 0.89;

/**
 * Catalog matcher — SimPOS testbed plan, decisions D32-39.
 *
 * "POS owns what is sellable; WineOps owns cost and stock. Pull, auto-map,
 * queue the rest." Pulls the POS-side catalog (today only the `simpos`
 * source is wired — a real Toast/Square catalog pull is a future adapter,
 * not in scope here), matches every item against `restaurant_inventory`
 * through three ranked tiers, and never silently overwrites: auto-map only
 * at >=0.9 confidence and only when unambiguous (decision 34); everything
 * else lands in `pos_catalog_match_proposals` for a human to confirm
 * (decision 32/38).
 */

export interface PosCatalogPullItem {
  externalItemId: string;
  itemName: string;
  producer?: string | null;
  vintage?: number | null;
  sizeMl?: number | null;
  category?: string | null;
}

interface InventoryCandidate {
  inventoryId: string;
  masterWineId: string | null;
  wineName: string;
  producer: string | null;
  vintage: number | null;
  sizeMl: number | null;
  posSku: string | null;
  sku: string | null;
  internalSku: string | null;
  skuAliases: string[];
  /** What the good is counted in; null = unset, read as bottles. */
  uom: string | null;
}

type MatchMethod = "external_id" | "sku" | "trigram";

/**
 * A catalog *pull* source and a sales *delivery* source are different
 * namespaces, and conflating them silently defeats this whole module.
 *
 * SimPOS's catalog is pulled as `simpos`, but its closed checks arrive over
 * the canonical adapter at `/pos-hub/webhook/generic_webhook/:restaurantId`
 * — there is no `simpos` entry in the provider registry at all. Because
 * PosHubService.loadItemMappings() filters `source IN (arrivingSource, '*')`,
 * a mapping stamped `simpos` is invisible to every inbound sale: the item
 * resolves to no inventory row and falls through to `pos_unresolved_lines`,
 * no matter how many proposals a human approves. Stamp the mapping with the
 * source sales actually arrive under, not the one the catalog was read from.
 */
const SALES_SOURCE_BY_PULL_SOURCE: Record<string, string> = {
  simpos: "generic_webhook",
};

/**
 * r112 onboarding g1: the till's past sales (pos_sales_history) as a catalog.
 * Its items are names, keyed by name not by day (historyItemId), and a mapping
 * of one is read by the par proposals only: no live check carries that id.
 */
export const HISTORY_SOURCE = "history";

function salesSourceFor(pullSource: string): string {
  return SALES_SOURCE_BY_PULL_SOURCE[pullSource] ?? pullSource;
}

interface ScoredMatch {
  candidate: InventoryCandidate;
  confidence: number;
  method: MatchMethod;
  ambiguous: boolean;
}

export interface CatalogMatchSummary {
  source: string;
  pulled: number;
  alreadyMapped: number;
  autoMapped: Array<{
    externalItemId: string;
    itemName: string;
    inventoryId: string;
    confidence: number;
  }>;
  proposed: Array<{
    externalItemId: string;
    itemName: string;
    confidence: number | null;
    method: MatchMethod;
    /** Set when the match is certain and only its sale unit is missing. */
    why?: string;
  }>;
}

/** The question a link to a bottle-counted good needs answered (r115). */
const askUnit = (itemName: string | null) =>
  `${itemName || "This till item"} is not linked yet: say whether it sells by the bottle or by the glass. A bottle draws about five times the stock of a glass, so its par would be wrong.`;

/**
 * Why this answer does not say how much one sale draws from a good counted in
 * bottles; null when it does. The rule is the import's own (resolveSaleVolume,
 * ADR 0011), so a link is never written that the next sale cannot read. The one
 * gap left open: "glass" on a good with no pour, which the sale-unit review
 * lists and the pour answers for every glass of it at once.
 */
function unitGap(
  itemName: string | null,
  saleUnit: string | null | undefined,
  saleVolumeMl: number | null | undefined,
  bottleMl: number | null,
): string | null {
  const unit = saleUnit?.trim() ?? "";
  if (unit === "" && saleVolumeMl == null) return askUnit(itemName);
  // Any pour stands in here: whether the good has one is not this question.
  const read = resolveSaleVolume(saleVolumeMl, unit, { bottleMl, pourMl: 1, menuPrice: null });
  if (read.mode !== "unresolved") return null;
  const name = itemName || "This till item";
  return saleVolumeMl == null
    ? `${name} is not linked yet: "${unit}" does not say how much one sale pours. Give its size in ml.`
    : `${name} is not linked yet: a sale of ${saleVolumeMl} ml cannot come out of ${bottleMl == null ? "its bottle" : `a ${bottleMl} ml bottle`}. Check its size.`;
}

@Injectable()
export class CatalogMatcherService {
  private readonly logger = new Logger(CatalogMatcherService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly posHub: PosHubService,
  ) {}

  /**
   * Pull the POS catalog for `source`, match every unmapped item against
   * WineOps inventory, auto-map the confident+unambiguous ones, and queue
   * the rest as review proposals.
   */
  async pullAndMatch(
    restaurantId: string,
    source: string,
  ): Promise<CatalogMatchSummary> {
    const items = await this.pullPosCatalog(restaurantId, source);
    const candidates = await this.loadInventoryCandidates(restaurantId);
    const alreadyMapped = await this.loadAlreadyMappedExternalIds(
      restaurantId,
      source,
    );

    const summary: CatalogMatchSummary = {
      source,
      pulled: items.length,
      alreadyMapped: 0,
      autoMapped: [],
      proposed: [],
    };

    for (const item of items) {
      if (alreadyMapped.has(item.externalItemId)) {
        summary.alreadyMapped++;
        continue;
      }

      const best = this.matchOne(item, candidates);

      // r115: an auto-map has nobody to ask, and a bottle-counted good linked
      // with no sale unit moves no stock and has no par. It waits in the review
      // queue, where the approval asks (the catalogue's size is the wine's, not
      // the sale's, so it answers nothing: decision B36).
      const parked =
        best && best.method !== "trigram" && countedInBottles(best.candidate.uom);

      // Text alone never auto-maps, whatever it scores (an exact name is 1).
      if (
        best &&
        !best.ambiguous &&
        best.method !== "trigram" &&
        best.confidence >= AUTO_MATCH_THRESHOLD &&
        !parked
      ) {
        await this.posHub.upsertItemMapping(restaurantId, {
          source: salesSourceFor(source),
          external_item_id: item.externalItemId,
          item_name: item.itemName,
          category: item.category ?? null,
          is_wine: true,
          master_wine_id: best.candidate.masterWineId,
          inventory_id: best.candidate.inventoryId,
        });
        summary.autoMapped.push({
          externalItemId: item.externalItemId,
          itemName: item.itemName,
          inventoryId: best.candidate.inventoryId,
          confidence: best.confidence,
        });
        this.logger.log(
          `Auto-mapped ${item.itemName} (${item.externalItemId}) -> inventory ${best.candidate.inventoryId} [${best.method}, ${best.confidence.toFixed(2)}]`,
        );
        continue;
      }

      // Suggested-but-unconfirmed, or no candidate at all — either way this
      // is a review-queue row, never a silent write (decision 38).
      await this.queueProposal(
        restaurantId,
        source,
        item,
        best?.candidate.inventoryId ?? null,
        best?.candidate.masterWineId ?? null,
        best?.confidence ?? null,
        best?.method ?? "trigram",
      );
      summary.proposed.push({
        externalItemId: item.externalItemId,
        itemName: item.itemName,
        confidence: best?.confidence ?? null,
        method: best?.method ?? "trigram",
        ...(parked && !best.ambiguous ? { why: askUnit(item.itemName) } : {}),
      });
    }

    return summary;
  }

  // ===========================================================================
  // POS-side pull
  // ===========================================================================

  private async pullPosCatalog(
    restaurantId: string,
    source: string,
  ): Promise<PosCatalogPullItem[]> {
    if (source === HISTORY_SOURCE) return this.pullHistoryCatalog(restaurantId);
    if (source !== "simpos") {
      throw new Error(
        `Catalog pull for source '${source}' is not implemented — only 'simpos' and 'history' are wired.`,
      );
    }
    const db = this.dbService.getClient();
    const { data, error } = await db
      .from("simpos_catalog")
      .select("external_item_id, wine_name, producer, vintage, size_ml")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true);
    if (error) throw new Error(error.message);
    return (data || []).map((row: any) => ({
      externalItemId: row.external_item_id,
      itemName: row.wine_name,
      producer: row.producer ?? null,
      vintage: row.vintage ?? null,
      sizeMl: row.size_ml ?? null,
    }));
  }

  /**
   * The till's past item names, summed in SQL (never raw rows: 90 days x 300
   * items is past the 1,000-row cap). A name some mapping already links to a
   * good, by any source, is left out: the par proposals read it already.
   */
  private async pullHistoryCatalog(restaurantId: string): Promise<PosCatalogPullItem[]> {
    const db = this.dbService.getClient();
    const { data, error } = await db.rpc("history_item_usage", { p_restaurant_id: restaurantId });
    if (error) throw new Error(error.message);
    const usage = (data ?? { items: [] }) as HistoryUsage;
    const linked = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const { data: rows, error: mapError } = await db
        .from("pos_item_mappings")
        .select("item_name")
        .eq("restaurant_id", restaurantId)
        .not("inventory_id", "is", null)
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (mapError) throw new Error(mapError.message);
      for (const r of rows ?? []) if (r.item_name) linked.add(normItemName(r.item_name));
      if (!rows || rows.length < 1000) break;
    }
    return foldUsageItems(usage.items ?? [])
      .filter((item) => !linked.has(item.item_norm))
      .map((item) => ({ externalItemId: historyItemId(item.item_norm), itemName: item.item_name }));
  }

  // ===========================================================================
  // WineOps-side candidates
  // ===========================================================================

  private async loadInventoryCandidates(
    restaurantId: string,
  ): Promise<InventoryCandidate[]> {
    const inventory = await this.dbService.getRestaurantInventory(restaurantId);
    return (inventory || []).map((inv: any) => {
      const wine = inv.master_wine_library || {};
      const aliases = Array.isArray(inv.sku_aliases)
        ? inv.sku_aliases.filter((a: unknown) => typeof a === "string")
        : [];
      return {
        inventoryId: inv.id,
        masterWineId: inv.master_wine_id ?? null,
        wineName: inv.wine_name || wine.name || "",
        producer: wine.producer ?? null,
        vintage: inv.vintage ?? wine.vintage ?? null,
        sizeMl: inv.bottle_size_ml ?? null,
        posSku: inv.pos_sku ?? null,
        sku: inv.sku ?? null,
        internalSku: inv.internal_sku ?? null,
        skuAliases: aliases,
        uom: inv.uom ?? null,
      };
    });
  }

  private async loadAlreadyMappedExternalIds(
    restaurantId: string,
    source: string,
  ): Promise<Set<string>> {
    const db = this.dbService.getClient();
    // A button mapped to a drink recipe (cocktail_id, inventory r28 gap 1
    // slice 2) is mapped too: auto-map must never overwrite it with a shelf
    // item it happens to match by name. Two reads, one per link, so each keeps
    // its own server-side filter.
    // Read under the source the mapping is WRITTEN with too: a simpos button is
    // stored as generic_webhook, so reading `simpos` alone found none of them
    // and every pull wrote the link again, erasing the house's sale unit (r115).
    const mapped = new Set<string>();
    for (const col of ["inventory_id", "cocktail_id"] as const) {
      const { data, error } = await db
        .from("pos_item_mappings")
        .select("external_item_id")
        .eq("restaurant_id", restaurantId)
        .in("source", [...new Set([source, salesSourceFor(source)]), "*"])
        .not(col, "is", null);
      if (error) throw new Error(error.message);
      for (const r of data || []) mapped.add((r as any).external_item_id);
    }
    return mapped;
  }

  // ===========================================================================
  // Matching, tiers per decision 33: external item id exact, vendor SKU
  // exact, normalized-name trigram, then unmatched.
  // ===========================================================================

  private matchOne(
    item: PosCatalogPullItem,
    candidates: InventoryCandidate[],
  ): ScoredMatch | null {
    const scored: Array<{
      candidate: InventoryCandidate;
      confidence: number;
      method: MatchMethod;
    }> = [];

    for (const c of candidates) {
      const score = this.scorePair(item, c);
      if (score) scored.push(score);
    }
    if (scored.length === 0) return null;

    scored.sort((a, b) => b.confidence - a.confidence);
    const top = scored[0];
    // Decision 34: a wrong link is worse than no link — two candidates tied
    // at the top score means the identity is genuinely ambiguous, not just
    // uncertain, so this never auto-maps regardless of the raw score.
    const ambiguous =
      scored.length > 1 &&
      Math.abs(scored[1].confidence - top.confidence) < 1e-6;

    return { ...top, ambiguous };
  }

  private scorePair(
    item: PosCatalogPullItem,
    inv: InventoryCandidate,
  ): {
    candidate: InventoryCandidate;
    confidence: number;
    method: MatchMethod;
  } | null {
    const externalId = (item.externalItemId || "").trim();

    // 1. External item id exact — the POS's own identifier already recorded
    // against this inventory row (e.g. a previous manual mapping, or a real
    // POS's menu-item GUID captured in pos_sku).
    if (externalId && inv.posSku && inv.posSku === externalId) {
      return { candidate: inv, confidence: 0.99, method: "external_id" };
    }

    // 2. Vendor/internal SKU exact — the same identifier space, just not the
    // POS-specific field (CSV imports, internal codes, known aliases).
    const skuCandidates = [inv.sku, inv.internalSku, ...inv.skuAliases].filter(
      Boolean,
    );
    if (externalId && skuCandidates.includes(externalId)) {
      return { candidate: inv, confidence: 0.97, method: "sku" };
    }

    // 3. Normalized-name trigram, vintage/size disambiguated exactly as
    // line-matcher.ts treats a document/order pair: leaving the vintage in
    // the text would make two years of the same wine look less alike than
    // two unrelated wines, and a vintage/size mismatch is a substitution
    // that must never auto-apply.
    const itemText = `${item.itemName} ${item.producer ?? ""}`;
    const invText = `${inv.wineName} ${inv.producer ?? ""}`;
    const ni = normalizeDescription(itemText);
    const nv = normalizeDescription(invText);
    const textScore = trigramSimilarity(ni.normalized, nv.normalized);
    if (textScore < SUGGEST_THRESHOLD) return null;

    const itemVintage = item.vintage ?? ni.vintage;
    const invVintage = inv.vintage ?? nv.vintage;
    const itemSize = item.sizeMl ?? ni.formatMl;
    const invSize = inv.sizeMl ?? nv.formatMl;
    const vintageDiffers =
      itemVintage != null && invVintage != null && itemVintage !== invVintage;
    const sizeDiffers =
      itemSize != null && invSize != null && itemSize !== invSize;
    const substitution = vintageDiffers || sizeDiffers;

    // An exact normalised name is the top of the trigram band, so it outranks
    // a near-name sibling (r113 walk F3) but never the till's own id (0.99)
    // or a vendor SKU (0.97): decision 33's tier order. Still only a proposal.
    const exactName = ni.normalized === nv.normalized && ni.normalized !== "";
    const base =
      exactName && !substitution ? EXACT_NAME_CONFIDENCE : Math.min(0.88, textScore);
    const confidence = substitution ? base * 0.85 : base;
    if (confidence < SUGGEST_THRESHOLD) return null;

    return { candidate: inv, confidence, method: "trigram" };
  }

  // ===========================================================================
  // Review queue — decision 38: every change lands as a reviewable delta,
  // never a silent overwrite. Manual read-then-write rather than upsert()
  // because the table's dedupe index is partial (WHERE status='pending'),
  // which supabase-js's upsert cannot target.
  // ===========================================================================

  private async queueProposal(
    restaurantId: string,
    source: string,
    item: PosCatalogPullItem,
    candidateInventoryId: string | null,
    candidateMasterWineId: string | null,
    confidence: number | null,
    method: MatchMethod,
  ): Promise<void> {
    const db = this.dbService.getClient();
    const { data: existing, error: findError } = await db
      .from("pos_catalog_match_proposals")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("source", source)
      .eq("external_item_id", item.externalItemId)
      .eq("status", "pending")
      .maybeSingle();
    if (findError) throw new Error(findError.message);

    const row = {
      restaurant_id: restaurantId,
      source,
      external_item_id: item.externalItemId,
      item_name: item.itemName,
      candidate_inventory_id: candidateInventoryId,
      candidate_master_wine_id: candidateMasterWineId,
      confidence,
      match_method: method,
    };

    if (existing) {
      const { error } = await db
        .from("pos_catalog_match_proposals")
        .update(row)
        .eq("id", existing.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db
        .from("pos_catalog_match_proposals")
        .insert(row);
      if (error) throw new Error(error.message);
    }
  }

  // ===========================================================================
  // Review queue reads/writes exposed to the controller.
  // ===========================================================================

  async listProposals(restaurantId: string, status = "pending") {
    const db = this.dbService.getClient();
    const { data, error } = await db
      .from("pos_catalog_match_proposals")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .eq("status", status)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data || [];
  }

  /**
   * A human confirms a proposal: writes the mapping and closes the queue row.
   *
   * `opts` carries the answer to the SECOND question an approval has always
   * implied and never asked — how much stock one sale of this button removes.
   * Until 2026-09-05 this method wrote `is_wine`, `master_wine_id` and
   * `inventory_id` and nothing else, so every approved mapping carried
   * `sale_unit`/`sale_volume_ml` null and the next sale of it queued again as
   * `no_sale_volume` (ADR 0011 fails closed rather than guessing "bottle").
   * Measured on Sim Meyhouse: 107 approvals, 0 bottles moved, a second
   * invisible queue behind the first.
   *
   * r115 (DD-r114-25): a link to a good counted in bottles (uom 'bottle' or
   * unset) is REFUSED when neither a sale unit nor a sale volume comes with
   * it. Until then such a link was written with nulls: it moved no stock and
   * gave the good no par, and a bottle and a glass differ about 5x in both.
   * So is a label that says no amount ("carafe") with no volume, and a volume
   * its bottle cannot hold: the import would queue every sale of either.
   * The refusal is said in the house's words, per row in a batch. Nothing
   * here infers a unit from a name or a price (decision B36), and a good
   * counted in another unit (kg, each) is linked as before: the bottle-or-
   * glass question does not apply to it. A good not found in this house is
   * left to upsertItemMapping, which refuses it (ADR 0141).
   */
  async approveProposal(
    restaurantId: string,
    proposalId: string,
    opts: { sale_unit?: string | null; sale_volume_ml?: number | null } = {},
  ) {
    const db = this.dbService.getClient();
    const { data: proposal, error } = await db
      .from("pos_catalog_match_proposals")
      .select("*")
      .eq("id", proposalId)
      .eq("restaurant_id", restaurantId)
      .single();
    if (error || !proposal) throw new Error("Proposal not found");
    if (!proposal.candidate_inventory_id)
      throw new Error("Proposal has no candidate inventory item to approve");

    const { data: good, error: goodError } = await db
      .from("restaurant_inventory")
      .select("id, uom, bottle_size_ml")
      .eq("id", proposal.candidate_inventory_id)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (goodError) throw new Error(goodError.message);
    if (good && countedInBottles(good.uom)) {
      const gap = unitGap(proposal.item_name, opts.sale_unit, opts.sale_volume_ml, good.bottle_size_ml ?? null);
      if (gap) throw new Error(gap);
    }

    await this.posHub.upsertItemMapping(restaurantId, {
      source: salesSourceFor(proposal.source),
      external_item_id: proposal.external_item_id,
      item_name: proposal.item_name,
      is_wine: true,
      master_wine_id: proposal.candidate_master_wine_id,
      inventory_id: proposal.candidate_inventory_id,
      sale_unit: opts.sale_unit ?? null,
      sale_volume_ml: opts.sale_volume_ml ?? null,
    });

    const { error: updateError } = await db
      .from("pos_catalog_match_proposals")
      .update({ status: "approved", resolved_at: new Date().toISOString() })
      .eq("id", proposalId);
    if (updateError) throw new Error(updateError.message);
    return { approved: true, proposalId };
  }

  /**
   * Approve many proposals in one request.
   *
   * Not a convenience. The lens run approved 107 proposals one POST at a time
   * and 7 were rejected `429` mid-queue by the default 100-requests-per-60s
   * limit (`common/rate-limit/rate-limit.guard.ts:28`) — the owner's queue is
   * naturally the size of their menu, so a per-row endpoint makes the rate
   * limit a function of how many wines they sell.
   *
   * Each entry is applied independently and the response reports per-entry
   * ok/error, the same posture as `setSaleUnitBatch`: one bad proposal id must
   * not discard the other hundred. A partial failure is REPORTED, never
   * summarised away (ADR 0067 — a failed write is not a silent one).
   */
  async approveProposalsBatch(
    restaurantId: string,
    items: Array<{
      proposal_id: string;
      sale_unit?: string | null;
      sale_volume_ml?: number | null;
    }>,
  ) {
    const results: Array<{
      proposal_id: string;
      ok: boolean;
      error?: string;
    }> = [];
    for (const entry of items || []) {
      try {
        await this.approveProposal(restaurantId, entry.proposal_id, {
          sale_unit: entry.sale_unit ?? null,
          sale_volume_ml: entry.sale_volume_ml ?? null,
        });
        results.push({ proposal_id: entry.proposal_id, ok: true });
      } catch (e: any) {
        results.push({
          proposal_id: entry.proposal_id,
          ok: false,
          error: e?.message || "approve failed",
        });
      }
    }
    return {
      requested: (items || []).length,
      approved: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }

  async rejectProposal(restaurantId: string, proposalId: string) {
    const db = this.dbService.getClient();
    const { error } = await db
      .from("pos_catalog_match_proposals")
      .update({ status: "rejected", resolved_at: new Date().toISOString() })
      .eq("id", proposalId)
      .eq("restaurant_id", restaurantId);
    if (error) throw new Error(error.message);
    return { rejected: true, proposalId };
  }
}
