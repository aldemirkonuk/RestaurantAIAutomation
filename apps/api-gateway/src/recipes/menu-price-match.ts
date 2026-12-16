import { isKitchenLine } from "../menus/menu-line-view";
import { foldName } from "./name-fold";

/**
 * The price the house's current menu gives a dish or a drink of the same name,
 * set beside the price on its recipe row (r28 recipes audit, gap 2, slice 1).
 *
 * WHY. A house uploads its menu, then types every dish and drink again on
 * /dishes and /cocktails with a second price, and the food and pour cost
 * shares divide by that second price. Nothing showed when the two disagreed.
 * This slice only SHOWS the menu's price and whether it agrees; nothing is
 * written or linked (menu lines are per upload, so a stored link would be
 * lost on the next upload).
 *
 * THE MATCH. By name under `foldName` (case, the dotless ı, accents, spaces).
 * A dish looks first at the menu's kitchen lines and a drink at the rest, so a
 * "Margarita" pizza and a "Margarita" cocktail each find their own line; when
 * its own side has no line of that name, every line of that name is used.
 * Several lines that state the same prices (the same menu kept current twice)
 * are one answer. Several that disagree are "several", never a guess.
 */

/** The columns read from a current-menu line. */
export interface MenuLine {
  /** Read by the sold-through list (recipe-sold-through.ts); the price match ignores them. */
  id?: unknown;
  menu_id?: unknown;
  name: unknown;
  category: unknown;
  bottle_price: unknown;
  by_glass_price: unknown;
}

export type MenuPrice =
  /**
   * One answer. `prices` are the line's distinct prices, lowest first (a line
   * can state a bottle and a glass price). `agrees` is null when either side
   * has no price; otherwise whether the row's price is one of them, to the cent.
   */
  | { found: "one"; prices: number[]; agrees: boolean | null }
  | { found: "none" }
  /** Lines of this name that state different prices. */
  | { found: "several"; lines: number };

type Indexed = { kitchen: boolean; prices: number[]; line: MenuLine };
export type MenuIndex = Map<string, Indexed[]>;

const cents = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

/** The menu's lines, by folded name. A line with no name is left out. */
export function menuIndex(lines: MenuLine[]): MenuIndex {
  const out: MenuIndex = new Map();
  for (const l of lines) {
    if (typeof l.name !== "string") continue;
    const key = foldName(l.name);
    if (!key) continue;
    const prices = [...new Set([cents(l.bottle_price), cents(l.by_glass_price)].filter((p): p is number => p !== null))].sort(
      (a, b) => a - b,
    );
    out.set(key, [...(out.get(key) ?? []), { kitchen: isKitchenLine(l.category, null), prices, line: l }]);
  }
  return out;
}

/**
 * The menu lines that answer for one row: `names` are tried in order (a
 * drink's shown name, then its own name) and the first that names a line
 * answers; its own side's lines (kitchen for a dish, the rest for a drink)
 * when it has any, otherwise every line of that name. The price match below
 * and the sold-through list (recipe-sold-through.ts) both read THIS, so the
 * two can never disagree on whether a recipe is on the menu.
 */
export function menuHits(
  names: Array<string | null | undefined>,
  side: "dish" | "drink",
  index: MenuIndex,
  /**
   * Own side only: no fallback to the other side's lines of the name. A price
   * hint may borrow them; a WRITE may not (the sold-out press marked a
   * "Margarita" pizza because the Margarita cocktail was not on the menu).
   */
  ownSideOnly = false,
): Indexed[] {
  for (const name of names) {
    if (typeof name !== "string") continue;
    const all = index.get(foldName(name)) ?? [];
    if (all.length === 0) continue;
    const own = all.filter((l) => l.kitchen === (side === "dish"));
    if (own.length > 0) return own;
    if (!ownSideOnly) return all;
  }
  return [];
}

/** What the menu says for one row, from `menuHits`. */
export function menuPriceFor(names: Array<string | null | undefined>, side: "dish" | "drink", rowPrice: unknown, index: MenuIndex): MenuPrice {
  const hits = menuHits(names, side, index);
  if (hits.length === 0) return { found: "none" };
  const first = hits[0].prices.join("|");
  if (!hits.every((h) => h.prices.join("|") === first)) return { found: "several", lines: hits.length };
  const prices = hits[0].prices;
  const row = cents(rowPrice);
  return {
    found: "one",
    prices,
    agrees: row === null || prices.length === 0 ? null : prices.some((p) => Math.abs(p - row) < 0.005),
  };
}
