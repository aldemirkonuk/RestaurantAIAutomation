import type { InventoryItem } from "@/api/types";

/**
 * Reads one row of `GET /inventory/:house` as the gateway sends it: the stock
 * columns arrive in snake case and the library's facts under `library*`
 * (inventory.service.ts `mapInventoryItem`). Absent stays null; an unread
 * count is never a zero.
 */
const num = (v: unknown): number | null =>
  v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
const text = (v: unknown): string | null =>
  v != null && String(v).trim() ? String(v) : null;

export const stockName = (i: InventoryItem): string =>
  text(i.wineName) ?? text(i.wine_name) ?? "Unnamed item";

export const stockQty = (i: InventoryItem): number | null =>
  num(i.stock_live) ?? num(i.quantity) ?? num(i.lotLiveQty);

export const stockMinimum = (i: InventoryItem): number | null =>
  num(i.threshold_min) ?? num(i.minimum_stock);

export function stockFacts(i: InventoryItem) {
  return {
    producer: text(i.libraryProducer) ?? text(i.producer),
    vintage: text(i.libraryVintage) ?? text(i.vintage),
    region: text(i.region),
    grape: text(i.libraryGrape) ?? text(i.varietal),
  };
}

export type StockLevel = "out" | "low" | "ok" | "unread";

export function stockLevel(i: InventoryItem): StockLevel {
  const qty = stockQty(i);
  if (qty === null) return "unread";
  if (qty <= 0) return "out";
  const min = stockMinimum(i);
  return min !== null && min > 0 && qty <= min ? "low" : "ok";
}

export type StockFilter = "all" | "low" | "reorder" | "dead";

/** The rows a filter and a search leave, by name. */
export function findStock(
  items: InventoryItem[],
  filter: StockFilter,
  query: string,
): InventoryItem[] {
  const q = query.trim().toLowerCase();
  return items
    .filter((i) => {
      if (filter === "low") return ["low", "out"].includes(stockLevel(i));
      if (filter === "reorder") return !!i.reorderSuggested;
      if (filter === "dead") return !!i.deadStock;
      return true;
    })
    .filter((i) => {
      if (!q) return true;
      const f = stockFacts(i);
      return [stockName(i), text(i.libraryName), ...Object.values(f)].some(
        (v) => v?.toLowerCase().includes(q),
      );
    })
    .sort((a, b) => stockName(a).localeCompare(stockName(b)));
}

/** Rows the "low" filter cannot judge because their stock was not read. */
export const unreadStock = (items: InventoryItem[], query: string): number =>
  findStock(items, "all", query).filter((i) => stockLevel(i) === "unread")
    .length;

/** The reorder and still-stock marks come from a second read that can fail. */
export const signalsUnread = (items: InventoryItem[]): boolean =>
  items.some((i) => i.analyticsReadable === false);

/** Bottles that left the shelf on each of the last 14 house days. */
export function dailyOut(activity: unknown): number[] | null {
  const daily = (activity as { daily?: unknown } | null | undefined)?.daily;
  if (!Array.isArray(daily)) return null;
  return daily.map((d) => num((d as { out?: unknown })?.out) ?? 0);
}
