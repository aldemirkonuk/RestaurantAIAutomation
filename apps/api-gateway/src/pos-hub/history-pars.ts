import { createHash } from "crypto";
import { resolveSaleVolume } from "./pos-hub.service";

/**
 * r112 onboarding g1: the till's past sales propose each good's par.
 *
 * Pure, so the arithmetic is tested without a database. The invariant: a
 * proposed par is a week of what the house sold, in the good's own bottles,
 * from figures the house stated. Where any input is unknown (a till item with
 * no unit, a good with no bottle size, a good counted in another unit) the
 * good gets NO figure, never a guess (decision B36, ADR 0011): a low guess
 * empties the shelf, a high one ties up money, and neither says it guessed.
 */

/** Fewer days than this is too little to say what a week looks like. */
export const PAR_MIN_HISTORY_DAYS = 14;
/** The container a sale is checked against when the good has no bottle size (pos-hub.service). */
const DEFAULT_BOTTLE_ML = 750;
/** A par covers this many days of sales. */
export const PAR_COVER_DAYS = 7;

/** The till item's name, the way history-import.ts keys it. */
export const normItemName = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The id a history item carries as a catalog item: its name, not its day. */
export function historyItemId(itemNorm: string): string {
  return `hist-item:${createHash("sha256").update(itemNorm).digest("hex")}`;
}

export interface HistoryUsage {
  /** D: days in the window holding any history row. */
  days: number;
  first_day?: string | null;
  last_day?: string | null;
  /** One row per name AS WRITTEN (the RPC no longer folds case); foldUsageItems keys them. */
  items: Array<{ item_norm?: string; item_name: string; sold: number | string; days_sold: number }>;
}

/**
 * The usage rows keyed the one way links are: by normItemName of the written
 * name. Case is folded here and nowhere else (Postgres lower() and JS
 * toLowerCase disagree on the Turkish dotted capital I), so a linked name and
 * its history row meet. Rows that differ only in case or spacing are summed;
 * days_sold keeps the larger count, since distinct days cannot be added.
 */
export function foldUsageItems(
  items: HistoryUsage["items"],
): Array<{ item_norm: string; item_name: string; sold: number; days_sold: number }> {
  const folded = new Map<string, { item_norm: string; item_name: string; sold: number; days_sold: number }>();
  for (const it of items ?? []) {
    const key = normItemName(it.item_name ?? "");
    const sold = Number(it.sold);
    const days = Number(it.days_sold) || 0;
    const have = folded.get(key);
    if (!have) {
      folded.set(key, { item_norm: key, item_name: it.item_name, sold: Number.isFinite(sold) ? sold : 0, days_sold: days });
      continue;
    }
    if (Number.isFinite(sold)) have.sold += sold;
    have.days_sold = Math.max(have.days_sold, days);
    if (it.item_name < have.item_name) have.item_name = it.item_name;
  }
  return [...folded.values()];
}

export interface UsageMapping {
  /** pos_item_mappings.id: what a sale-unit answer is written to. */
  id?: string | null;
  source: string | null;
  external_item_id: string | null;
  item_name: string | null;
  inventory_id: string | null;
  sale_unit: string | null;
  sale_volume_ml: number | null;
}

export interface UsageGood {
  id: string;
  name: string;
  bottle_size_ml: number | null;
  /**
   * The good's CONFIRMED pour (its own, else the house's), never the raw column:
   * `restaurant_inventory.pour_size_ml` DEFAULTs to 150, so an unconfirmed value
   * says nothing the house stated. null = no confirmed pour.
   */
  pour_size_ml: number | null;
  threshold_min: number | null;
  uom: string | null;
}

export interface ParProposal {
  inventoryId: string;
  name: string;
  /** Bottles sold per 7 days, to one decimal. */
  soldPerWeek: number;
  proposedPar: number;
  currentPar: number | null;
  /** The till's names this good was sold under. */
  tillNames: string[];
}

export interface ParProposalsAnswer {
  days: number;
  firstDay: string | null;
  lastDay: string | null;
  /** In words: how the figures were read, or why none were. */
  said: string;
  proposals: ParProposal[];
  /** Till items linked to no good of this house. */
  unmapped: Array<{ itemName: string; externalItemId: string }>;
  /** Goods that sold but whose figure is not known, each with why. */
  noFigure: NoFigure[];
}

/**
 * A good with no figure. When the one thing missing is the till item's sale
 * unit (r114 onboarding-r114-g5), it carries the mapping to answer and the
 * good's own sizes, so /house can offer "A bottle, 750 ml" / "A glass,
 * 125 ml" right on that line: the two pars differ about 5x, so the button
 * names the ml. null size = not set on the good.
 */
export interface NoFigure {
  name: string;
  why: string;
  reason?: "sale_unit";
  mappingId?: string;
  /** The till item the answer is for. */
  itemName?: string;
  bottleMl?: number | null;
  pourMl?: number | null;
}

/** Round off float dust before a ceiling, so 14.000000001 is 14. */
const settle = (n: number) => Math.round(n * 1e6) / 1e6;

/** A good counted in bottles: uom 'bottle', or not set. The bottle-or-glass question is asked of these only. */
export function countedInBottles(uom: string | null | undefined): boolean {
  const unit = uom?.trim().toLowerCase() ?? "";
  return unit === "" || unit === "bottle";
}

/** One sale of a till item, in the good's bottles; null when not known. */
export function bottlesPerSale(
  mapping: Pick<UsageMapping, "sale_unit" | "sale_volume_ml">,
  good: UsageGood,
): { bottles: number } | { why: string } {
  if (!countedInBottles(good.uom)) {
    return { why: `it is counted in ${good.uom}, not bottles` };
  }
  const volume = resolveSaleVolume(mapping.sale_volume_ml, mapping.sale_unit, {
    bottleMl: good.bottle_size_ml,
    pourMl: good.pour_size_ml,
    menuPrice: null,
  });
  if (volume.mode === "whole_bottle") return { bottles: 1 };
  if (volume.mode === "volume") {
    const size = Number(good.bottle_size_ml);
    if (!Number.isFinite(size) || size <= 0) {
      return { why: "its bottle size is not set, so a glass cannot be read as part of a bottle" };
    }
    return { bottles: volume.ml / size };
  }
  return { why: whyUnresolved(mapping, good) };
}

/** What the house must set, said per case (resolveSaleVolume's own reason is for logs). */
function whyUnresolved(
  mapping: Pick<UsageMapping, "sale_unit" | "sale_volume_ml">,
  good: UsageGood,
): string {
  const unit = mapping.sale_unit?.trim().toLowerCase() || null;
  if (mapping.sale_volume_ml != null) {
    const ml = Number(mapping.sale_volume_ml);
    if (!Number.isFinite(ml) || ml <= 0) return "its sale volume is not a usable amount";
    const size = Number(good.bottle_size_ml);
    if (Number.isFinite(size) && size > 0 && ml > size) {
      return `its sale volume (${ml} ml) is larger than the bottle (${size} ml)`;
    }
    if (ml > DEFAULT_BOTTLE_ML && !(Number.isFinite(size) && size > 0)) {
      return `its bottle size is not set, so a sale of ${ml} ml cannot be checked against it`;
    }
    return "its sale volume is not a usable amount";
  }
  if (unit === "glass") return "its pour is not confirmed, so a glass cannot be read as part of a bottle";
  if (unit) return `the till item's sale unit "${unit}" has no volume; give it one`;
  return "the till item's sale unit is not set (a bottle or a glass)";
}

/**
 * Which of this house's goods a till item was sold as, with the mapping that
 * says so. `disagree` is set when its name links name more than one good or
 * unit: such an item is linked, just not to one thing, so it is no figure
 * (said with its own reason), never "linked to no good" (the Link sheet skips
 * a name some mapping links, so it could not be fixed from there).
 */
function mappingFor(
  itemNorm: string,
  byHistoryId: Map<string, UsageMapping>,
  byName: Map<string, UsageMapping[]>,
): { mapping: UsageMapping | null; disagree?: { goodIds: string[]; why: string } } {
  const own = byHistoryId.get(historyItemId(itemNorm));
  if (own) return { mapping: own };
  const named = byName.get(itemNorm) ?? [];
  const shapes = new Set(named.map((m) => `${m.inventory_id}|${m.sale_unit ?? ""}|${m.sale_volume_ml ?? ""}`));
  if (shapes.size <= 1) return { mapping: named[0] ?? null };
  // Two links that disagree on the good or the unit: no figure is safer than a pick.
  const goodIds = [...new Set(named.map((m) => m.inventory_id!))];
  const units = [...new Set(named.map((m) => (m.sale_unit?.trim() || "no unit").toLowerCase()))].sort();
  const why =
    goodIds.length > 1
      ? "sold under one name that is linked to more than one good, so no par is proposed"
      : units.length > 1
        ? `sold under one name as both ${units.map((u) => (/^[aeiou]/.test(u) ? "an " : "a ") + u).join(" and ")}, so no par is proposed`
        : "sold under one name with more than one volume, so no par is proposed";
  return { mapping: null, disagree: { goodIds, why } };
}

export function proposePars(
  usage: HistoryUsage,
  mappings: UsageMapping[],
  goods: Map<string, UsageGood>,
): ParProposalsAnswer {
  const days = Math.max(0, Math.trunc(Number(usage.days) || 0));
  const answer: ParProposalsAnswer = {
    days,
    firstDay: usage.first_day ?? null,
    lastDay: usage.last_day ?? null,
    said: "",
    proposals: [],
    unmapped: [],
    noFigure: [],
  };
  if (days < PAR_MIN_HISTORY_DAYS) {
    answer.said =
      days === 0
        ? "No till sales are in yet, so no par is proposed."
        : `${days} ${days === 1 ? "day" : "days"} of sales is too few to propose a par; ${PAR_MIN_HISTORY_DAYS} are needed.`;
    return answer;
  }

  const byHistoryId = new Map<string, UsageMapping>();
  const byName = new Map<string, UsageMapping[]>();
  for (const m of mappings) {
    if (!m.inventory_id || !goods.has(m.inventory_id)) continue; // not this house's good (ADR 0141)
    if (m.external_item_id && m.external_item_id.startsWith("hist-item:")) {
      byHistoryId.set(m.external_item_id, m);
      continue;
    }
    if (!m.item_name) continue;
    const key = normItemName(m.item_name);
    byName.set(key, [...(byName.get(key) ?? []), m]);
  }

  const bottles = new Map<string, number>();
  const names = new Map<string, string[]>();
  const blocked = new Map<string, NoFigure>();
  for (const item of foldUsageItems(usage.items)) {
    const sold = Number(item.sold);
    if (!Number.isFinite(sold) || sold <= 0) continue;
    const { mapping, disagree } = mappingFor(item.item_norm, byHistoryId, byName);
    if (disagree) {
      for (const id of disagree.goodIds) {
        names.set(id, [...(names.get(id) ?? []), item.item_name]);
        if (!blocked.has(id)) blocked.set(id, { name: goods.get(id)!.name, why: `${item.item_name}: ${disagree.why}` });
      }
      continue;
    }
    if (!mapping || !mapping.inventory_id) {
      answer.unmapped.push({ itemName: item.item_name, externalItemId: historyItemId(item.item_norm) });
      continue;
    }
    const good = goods.get(mapping.inventory_id)!;
    names.set(good.id, [...(names.get(good.id) ?? []), item.item_name]);
    const per = bottlesPerSale(mapping, good);
    if ("why" in per) {
      // One item with no figure leaves the whole good unknown: the rest would understate it.
      if (!blocked.has(good.id)) {
        const entry: NoFigure = { name: good.name, why: `${item.item_name}: ${per.why}` };
        // Only the unit is missing (no volume either, a bottle-counted good):
        // the house can answer it on this line.
        const unitMissing =
          !mapping.sale_unit?.trim() && mapping.sale_volume_ml == null && countedInBottles(good.uom);
        // Only a history link (hist-item:) is answered here: no live check reads it. A live link
        // (a webhook or a till) is read by ingest from the good's own pour, so an answer given
        // here would deplete by a figure the par was not built on.
        const isHistoryLink = !!mapping.external_item_id && mapping.external_item_id.startsWith("hist-item:");
        if (unitMissing && mapping.id && isHistoryLink) {
          Object.assign(entry, {
            reason: "sale_unit" as const,
            mappingId: mapping.id,
            itemName: item.item_name,
            bottleMl: good.bottle_size_ml ?? null,
            pourMl: good.pour_size_ml ?? null,
          });
        }
        blocked.set(good.id, entry);
      }
      continue;
    }
    bottles.set(good.id, (bottles.get(good.id) ?? 0) + sold * per.bottles);
  }

  for (const entry of blocked.values()) answer.noFigure.push(entry);
  for (const [id, total] of bottles) {
    if (blocked.has(id) || total <= 0) continue;
    const good = goods.get(id)!;
    const perWeek = settle((total / days) * PAR_COVER_DAYS);
    const par = Math.ceil(perWeek);
    if (par <= 0) continue; // never a par of 0
    answer.proposals.push({
      inventoryId: id,
      name: good.name,
      soldPerWeek: Math.round(perWeek * 10) / 10,
      proposedPar: par,
      currentPar: good.threshold_min,
      tillNames: names.get(id) ?? [],
    });
  }
  answer.proposals.sort((a, b) => a.name.localeCompare(b.name));
  answer.unmapped.sort((a, b) => a.itemName.localeCompare(b.itemName));
  answer.said = `A week of what you sold over ${days} days.`;
  return answer;
}
