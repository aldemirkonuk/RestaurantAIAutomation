/**
 * r113 invoices-r113-3a (DD-r111-34; DD-r108-73 as narrowed): before a paper
 * is sealed, which house drinks' cost a serve it moves.
 *
 * The session's calls, recorded in BUILD-invoices-fix-r113.md:
 * - The "after" price of a good is the figure the seal itself posts
 *   (`DeliveryStockService.sealPricesOfDocument`, verify's own `agreedPrices`:
 *   landed, with freight, credits and tax treated). Rejected: the printed price
 *   a bottle (#2236's `perBottlePrinted`), which ignores the paper's charges and
 *   credits, so the preview would disagree with /cocktails after the seal.
 * - The good's invoice cost after the seal is worked from the cost view's own
 *   terms (`inventory_lot_invoice_cost_apart`, which reads the one lot filter
 *   the view reads), plus this paper's delivered units at the sealed price,
 *   rounded once to six places as the view rounds. No lot is filtered here.
 * - Each drink is priced before and after through `RecipesService.
 *   cocktailCostUnder`, the sheet's own `versionBody`. Before is the sheet's
 *   figure exactly; a drink is never priced by a second formula.
 * - Only cocktails whose CURRENT recipe names the good on a line are read, and
 *   the house is checked on every hop (recipe_lines, recipe_current, cocktails).
 *   A drink that reaches the good only through a house-made component is not
 *   listed (said in `scope`). Rejected for now: walking components, which needs
 *   the drawn-by reader and is its own item.
 * - Margin is not given. DD-r110-35 and DD-r111-34 dropped it from the
 *   statement, and a margin needs the menu price and the house's tax basis.
 */
import type { DatabaseService } from "../../database/database.service";
import type { DeliveryStockService } from "../canonical/delivery-stock.service";
import type { LotCostSimulation, RecipesService } from "../../recipes/recipes.service";

/** PostgREST answers at most 1,000 rows a request (ADR 0020). */
const PAGE = 1000;
const CHUNK = 100;

export class RecipeImpactError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ApartRow {
  inventory_id: string;
  delivery_id: string | null;
  stock_qty: number | string | null;
  invoice_qty: number | string | null;
  invoice_value: number | string | null;
  settled_qty: number | string | null;
  /** Units final with a unit cost, and what they cost: the agreed view's own terms. */
  agreed_qty?: number | string | null;
  agreed_value?: number | string | null;
}

export interface SealPrice {
  inventoryId: string;
  deliveryId: string;
  unitCost: number;
  provenance: "invoice" | "manual";
}

/** Six places, half away from zero, as `round(numeric, 6)` and `numeric(14,6)` keep. */
export function round6(n: number): number {
  const s = Math.sign(n);
  return (s * Math.round(Math.abs(n) * 1e6 + 1e-9)) / 1e6;
}

/**
 * The `inventory_lot_invoice_cost` row a good would read after the seal.
 * `rows` are the function's rows for this good: one with delivery_id null
 * (every lot not on this paper's deliveries) and one per delivery holding
 * units. A delivery's units take its sealed price; `finalise_delivery_cost`
 * makes them final and stamps the price's provenance, so they are invoiced
 * only when that provenance is `invoice` and the price is above 0.
 */
export function simulatedInvoiceRow(
  rows: ApartRow[],
  prices: SealPrice[],
): {
  invoice_wac: number | null;
  invoice_qty: number;
  settled_qty: number;
  stock_qty: number;
  has_agreed_cost: boolean;
  agreed_wac: number | null;
} {
  const num = (v: unknown) => (v == null ? 0 : Number(v));
  const rest = rows.find((r) => r.delivery_id == null);
  let stock = num(rest?.stock_qty);
  let invoiced = num(rest?.invoice_qty);
  let value = num(rest?.invoice_value);
  let settled = num(rest?.settled_qty);
  let agreed = num(rest?.agreed_qty);
  let agreedValue = num(rest?.agreed_value);
  for (const r of rows) {
    if (r.delivery_id == null) continue;
    const units = num(r.stock_qty);
    const price = prices.find((p) => p.deliveryId === r.delivery_id);
    stock += units;
    if (!price) {
      // Not re-costed: what was already agreed stays.
      agreed += num(r.agreed_qty);
      agreedValue += num(r.agreed_value);
      continue;
    }
    const cost = round6(price.unitCost);
    // Sealing makes every unit final at the price, whatever its provenance: that is
    // an agreed cost even when it is not an invoiced one.
    agreed += units;
    agreedValue += units * cost;
    if (price.provenance === "invoice" && cost > 0) {
      invoiced += units;
      value += units * cost;
      settled += units;
    }
  }
  return {
    invoice_wac: invoiced > 0 ? round6(value / invoiced) : null,
    invoice_qty: invoiced,
    settled_qty: settled,
    stock_qty: stock,
    has_agreed_cost: agreed > 0,
    agreed_wac: agreed > 0 ? round6(agreedValue / agreed) : null,
  };
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export interface DrinkMove {
  cocktailId: string;
  name: string;
  goods: string[];
  before: number | null;
  after: number | null;
  /** after - before, six places; null when either side is not a whole price. */
  change: number | null;
  sentence: string;
}

export interface RecipeImpact {
  drinks: DrinkMove[];
  /** Goods whose cost the seal leaves where it is, with verify's sentence. */
  held: { inventoryId: string; why: string }[];
  sentence: string;
  scope: string;
}

const SCOPE =
  "Drinks whose current recipe names a good on this paper. A drink that uses the good only through a house-made mix is not listed here.";

export async function readRecipeImpact(
  deps: { db: DatabaseService; deliveryStock: DeliveryStockService; recipes: RecipesService },
  restaurantId: string,
  documentId: string,
): Promise<RecipeImpact> {
  const seal = await deps.deliveryStock.sealPricesOfDocument(restaurantId, documentId);
  if (!seal.ok) throw new RecipeImpactError(seal.status, seal.error);
  const { prices, held } = seal.value;
  const heldIds = new Set(held.map((h) => h.inventoryId));
  const goods = [...new Set(prices.map((p) => p.inventoryId))].filter((g) => !heldIds.has(g));
  if (!seal.value.deliveryIds.length || (!goods.length && !held.length))
    return {
      drinks: [],
      held,
      sentence: "Nothing on this paper has been counted in at the door yet, so sealing it moves no drink's cost.",
      scope: SCOPE,
    };

  const client = deps.db.getClient();
  const fail = (what: string, e: { message: string }) => {
    throw new RecipeImpactError(500, `${what} could not be read (${e.message}), so which drinks this paper moves is not said.`);
  };

  // The cost view's own terms, apart from this paper's deliveries.
  const deliveries = seal.value.deliveryIds;
  const perCall = Math.max(1, Math.floor((PAGE - 1) / (1 + deliveries.length)));
  const apart = new Map<string, ApartRow[]>();
  for (const part of chunks(goods, perCall)) {
    const r = await client.rpc("inventory_lot_invoice_cost_apart", {
      p_restaurant_id: restaurantId,
      p_delivery_ids: deliveries,
      p_inventory_ids: part,
    });
    if (r.error) fail("The goods' invoice cost", r.error);
    for (const row of (r.data ?? []) as ApartRow[])
      apart.set(row.inventory_id, [...(apart.get(row.inventory_id) ?? []), row]);
  }
  const simulate = new Map<string, Record<string, unknown>>();
  for (const g of goods)
    simulate.set(g, simulatedInvoiceRow(apart.get(g) ?? [], prices.filter((p) => p.inventoryId === g)));

  // Which current cocktail recipes name a good on this paper, house on every hop.
  const watched = [...goods, ...heldIds];
  const lineRows: { version_id: string; inventory_id: string }[] = [];
  for (const part of chunks(watched, CHUNK))
    for (let from = 0; ; from += PAGE) {
      const r = await client
        .from("recipe_lines")
        .select("id, version_id, inventory_id")
        .eq("restaurant_id", restaurantId)
        .in("inventory_id", part)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (r.error) fail("The recipes", r.error);
      const page = (r.data ?? []) as { version_id: string; inventory_id: string }[];
      lineRows.push(...page);
      if (page.length < PAGE) break;
    }
  const goodsOf = new Map<string, Set<string>>();
  for (const l of lineRows) goodsOf.set(l.version_id, (goodsOf.get(l.version_id) ?? new Set()).add(l.inventory_id));
  const current: { cocktail_id: string; version_id: string }[] = [];
  for (const part of chunks([...goodsOf.keys()], CHUNK)) {
    const r = await client
      .from("recipe_current")
      .select("cocktail_id, version_id")
      .eq("restaurant_id", restaurantId)
      .in("version_id", part)
      .order("cocktail_id", { ascending: true })
      .range(0, PAGE - 1);
    if (r.error) fail("The drinks' current recipes", r.error);
    current.push(...((r.data ?? []) as { cocktail_id: string; version_id: string }[]));
  }
  const names = new Map<string, string>();
  for (const part of chunks([...new Set(current.map((c) => c.cocktail_id))], CHUNK)) {
    const r = await client
      .from("cocktails")
      .select("id, name, display_name")
      .eq("restaurant_id", restaurantId)
      .is("deleted_at", null)
      .in("id", part)
      .order("id", { ascending: true })
      .range(0, PAGE - 1);
    if (r.error) fail("The drinks", r.error);
    for (const d of (r.data ?? []) as { id: string; name: string; display_name: string | null }[])
      names.set(d.id, d.display_name?.trim() || d.name);
  }

  const drinks: DrinkMove[] = [];
  for (const c of current) {
    const name = names.get(c.cocktail_id);
    if (name == null) continue;
    const touched = [...(goodsOf.get(c.version_id) ?? [])];
    const before = await deps.recipes.cocktailCostUnder(restaurantId, c.cocktail_id, c.version_id);
    const isHeld = touched.some((g) => heldIds.has(g));
    const after = isHeld
      ? null
      : await deps.recipes.cocktailCostUnder(restaurantId, c.cocktail_id, c.version_id, simulate as LotCostSimulation);
    const b = before.complete ? before.perServeExact : null;
    const a = after && after.complete ? after.perServeExact : null;
    const change = a != null && b != null ? round6(a - b) : null;
    const sentence = isHeld
      ? `${name}: this paper leaves the cost of a good in it where it is, so the move is not said.`
      : a == null || b == null || change == null
        ? `${name}: not every line of the drink has a price, so its cost a serve is not said before or after.`
        : Math.round(change * 100) === 0
          ? `${name}: a serve costs ${b.toFixed(2)} before and after; this paper does not move it.`
          : `${name}: a serve goes from ${b.toFixed(2)} to ${a.toFixed(2)} (${change > 0 ? "+" : ""}${change.toFixed(2)}).`;
    drinks.push({ cocktailId: c.cocktail_id, name, goods: touched, before: b, after: a, change, sentence });
  }
  drinks.sort((x, y) => Math.abs(y.change ?? 0) - Math.abs(x.change ?? 0) || x.name.localeCompare(y.name));
  const moved = drinks.filter((d) => d.change != null && Math.round(d.change * 100) !== 0).length;
  return {
    drinks,
    held,
    sentence:
      drinks.length === 0
        ? "No drink's current recipe uses a good on this paper."
        : `Sealing this paper moves the cost a serve of ${moved} of the ${drinks.length} drink${drinks.length === 1 ? "" : "s"} that use its goods.`,
    scope: SCOPE,
  };
}
