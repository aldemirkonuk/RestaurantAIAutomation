import type { SupabaseClient } from "@supabase/supabase-js";
import { route, type BaseUnit, type ShelfItem } from "../pos-hub/recipe-draw";

/**
 * What recipe sales drew from a good but did not yet take off (r114
 * inventory-8). A recipe sale books whole ledger units; the remainder waits in
 * recipe_draw_carry (20271020100000, invariant W2: under one unit after every
 * write). So 2 kofta can draw 460 g of a good kept by the kg and On hand
 * (stock_live) does not move until a whole kg has been drawn. The drawer's On
 * hand card says so, in the good's own measure.
 *
 * Only the `book` way counts: a `pour` row is under one ml of an open bottle,
 * and it is not On hand. Only the row the good's CURRENT unit books from is
 * said (route() picks exactly one base unit per uom). A row left under an old
 * measure stays still (the carry key's own rule) and is not said: it no longer
 * comes off this good.
 *
 * A quantity only, no money: shown to every role that sees On hand.
 */
export type ItemCarry =
  | { readable: true; waiting: { amount: number; unit: string } | null; said: string | null }
  | { readable: false; said: string };

export interface CarryRow {
  via: string;
  base_unit: string;
  carry_micro: number | string;
}

const BASES = new Set<BaseUnit>(["ml10", "mg", "each_milli"]);
/** A kg or a litre is said in its thousandths: "230 g", not "0.23 kg". */
const SMALLER: Record<string, string> = { kg: "g", l: "ml" };

export const CARRY_UNREAD = "What recipe sales drew below a whole unit could not be read.";

function amountWords(n: number): string {
  if (n >= 10) return String(Math.round(n));
  const one = Math.round(n * 10) / 10;
  return one === 0 ? "under 0.1" : String(one);
}

/** The waiting remainder of a good kept in `shelf.uom`, from its carry rows. */
export function carryWaiting(rows: readonly CarryRow[], shelf: ShelfItem): ItemCarry {
  let micro = 0;
  let basePerUnit = 0;
  for (const r of rows) {
    if (r.via !== "book" || !BASES.has(r.base_unit as BaseUnit)) continue;
    const way = route(r.base_unit as BaseUnit, shelf);
    if (!("via" in way) || way.via !== "book") continue;
    const c = Number(r.carry_micro);
    if (!Number.isFinite(c) || c <= 0) continue;
    micro += c;
    basePerUnit = Number(way.basePerUnit);
  }
  if (micro <= 0 || basePerUnit <= 0 || !shelf.uom) return { readable: true, waiting: null, said: null };

  const uom = shelf.uom;
  // Fraction of ONE ledger unit (W2 keeps it under 1 for a single row).
  const ofOne = micro / (basePerUnit * 1_000_000);
  const smaller = SMALLER[uom];
  const amount = smaller ? ofOne * 1000 : ofOne;
  const unit = smaller ?? uom;
  const drew = uom === "each" ? `${amountWords(amount)} of one` : `${amountWords(amount)} ${unit}`;
  const whole = uom === "each" ? "one" : `a whole ${uom}`;
  return {
    readable: true,
    waiting: { amount, unit },
    said: `Recipe sales drew ${drew} more than On hand shows. It comes off ${whole} at a time.`,
  };
}

/** House-scoped read: the good's unit and its carry rows. A failure says so, without the database's words. */
export async function readRecipeCarry(
  client: SupabaseClient,
  restaurantId: string,
  itemId: string,
): Promise<ItemCarry> {
  const item = await client
    .from("restaurant_inventory")
    .select("uom, bottle_size_ml")
    .eq("id", itemId)
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (item.error || !item.data) return { readable: false, said: CARRY_UNREAD };
  const rows = await client
    .from("recipe_draw_carry")
    .select("via, base_unit, carry_micro")
    .eq("restaurant_id", restaurantId)
    .eq("inventory_id", itemId);
  if (rows.error) return { readable: false, said: CARRY_UNREAD };
  const d = item.data as { uom?: string | null; bottle_size_ml?: number | string | null };
  return carryWaiting((rows.data ?? []) as CarryRow[], {
    uom: d.uom ?? null,
    bottleSizeMl: d.bottle_size_ml == null ? null : Number(d.bottle_size_ml),
  });
}
