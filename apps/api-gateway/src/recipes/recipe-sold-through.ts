import { NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { seesHouseAmounts } from "../dashboard/amounts-for-role";
import { readCurrentMenuLines } from "../menus/current-menu-lines";
import { menuHits, menuIndex, menuPriceFor, type MenuLine, type MenuPrice } from "./menu-price-match";

/**
 * Where a drink or a dish is sold (r112 inventory g1): the recipe side of the
 * good drawer's "Used in". Three groups, each read on its own:
 *
 *   onMenu  - the current menu's lines that name it, by the SAME match the
 *             menu price column uses (`menuHits`, menu-price-match.ts), so this
 *             list and the price comparison can never disagree. A role that
 *             sees money also gets that comparison (`price`); any other role's
 *             payload carries no price key at all.
 *   atTill  - the till buttons mapped to the recipe: pos_item_mappings.cocktail_id
 *             for a drink (migration 20271015100000), .dish_id for a dish
 *             (20290615113000, ADR 0412), both filters (house and recipe),
 *             keyset paged by id past the 1,000-row cap. No money. An empty
 *             list is "no till button sells it", which is now true or false
 *             for a dish exactly as for a drink (r114 inventory-2).
 *   drawnBy - for a house-made component (a dish with a yield, ADR 0371) only:
 *             a pointer to the sheet's own Drawn by block, not a second copy.
 *
 * A failed group read is `{ readable: false, reason }`, never an empty list:
 * "not on a current menu" is said only when the menu was read.
 */

export type Unread = { readable: false; reason: string };

export interface MenuPlace {
  menuId: string;
  /** The menu's own name, or null when its name could not be matched to the line. */
  menuName: string | null;
  section: string | null;
  lineName: string;
}

export type OnMenu =
  | { readable: true; currentMenus: number; lines: MenuPlace[]; price?: MenuPrice }
  | Unread;

export interface TillPlace {
  id: string;
  source: string;
  itemName: string;
  category: string | null;
  saleUnit: string | null;
  /** r115 drinks-g1: serves of the recipe one sale is; null means 1. */
  servesPerSale: number | null;
  /** When servesPerSale was set; sales before it counted 1 serve each. */
  servesPerSaleFrom: string | null;
}

export type AtTill = { readable: true; lines: TillPlace[] } | Unread;

export interface SoldThrough {
  kind: "drink" | "dish";
  onMenu: OnMenu;
  atTill: AtTill;
  /** Set only for a house-made component; null for everything else. */
  drawnBy: { component: true } | null;
}

export const SOLD_THROUGH_UNREAD = "Where this is sold could not be read just now. Try again in a moment.";
export const NOT_THIS_HOUSE = "That recipe is not one of this house's.";

const PAGE = 1000;
type Client = { from: (t: string) => any };
const reason = (what: string, e: unknown) => `${what} could not be read (${(e as { message?: string })?.message ?? String(e)}).`;

/** The till buttons that sell this drink or dish, every page. */
export async function readTillButtons(
  client: Client,
  restaurantId: string,
  recipeId: string,
  link: "cocktail_id" | "dish_id" = "cocktail_id",
): Promise<AtTill> {
  const lines: TillPlace[] = [];
  let after: string | null = null;
  for (;;) {
    let q = client
      .from("pos_item_mappings")
      .select("id, source, item_name, category, sale_unit, serves_per_sale, serves_per_sale_set_at")
      .eq("restaurant_id", restaurantId)
      .eq(link, recipeId);
    if (after) q = q.gt("id", after);
    const { data, error } = await q.order("id", { ascending: true }).limit(PAGE);
    if (error) return { readable: false, reason: reason("The till buttons", error) };
    const rows = (data ?? []) as Array<Record<string, any>>;
    for (const r of rows) {
      lines.push({
        id: String(r.id),
        source: String(r.source ?? "*"),
        itemName: String(r.item_name ?? ""),
        category: r.category ?? null,
        saleUnit: r.sale_unit ?? null,
        servesPerSale: r.serves_per_sale == null ? null : Number(r.serves_per_sale),
        servesPerSaleFrom: r.serves_per_sale_set_at ?? null,
      });
    }
    if (rows.length < PAGE) break;
    after = String(rows[rows.length - 1].id);
  }
  return { readable: true, lines };
}

/** The current menu's lines that name this recipe, by the price column's own match. */
export async function readMenuPlaces(
  client: Client,
  restaurantId: string,
  names: Array<string | null | undefined>,
  side: "dish" | "drink",
  rowPrice: unknown,
  money: boolean,
): Promise<OnMenu> {
  try {
    const [menu, named] = await Promise.all([
      readCurrentMenuLines(client, restaurantId),
      client.from("restaurant_menus").select("id, name").eq("restaurant_id", restaurantId).eq("status", "active"),
    ]);
    if (named.error) return { readable: false, reason: reason("The menus' names", named.error) };
    if (menu.currentMenus === 0) return { readable: true, currentMenus: 0, lines: [] };
    const nameOf = new Map(((named.data ?? []) as Array<Record<string, any>>).map((m) => [String(m.id), m.name ?? null]));
    const index = menuIndex(menu.rows as unknown as MenuLine[]);
    const lines = menuHits(names, side, index).map(({ line }) => ({
      menuId: String(line.menu_id),
      menuName: nameOf.get(String(line.menu_id)) ?? null,
      section: typeof line.category === "string" && line.category.trim() ? line.category : null,
      lineName: String(line.name),
    }));
    return {
      readable: true,
      currentMenus: menu.currentMenus,
      lines,
      ...(money ? { price: menuPriceFor(names, side, rowPrice, index) } : {}),
    };
  } catch (e) {
    return { readable: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Where one drink or dish of this house is sold. 404 when the id is not a
 * live recipe of this house; 503 when the recipe itself cannot be read. Each
 * group then fails on its own.
 */
export async function readSoldThrough(
  client: Client,
  restaurantId: string,
  kind: "drink" | "dish",
  id: string,
  role: string | null | undefined,
): Promise<SoldThrough> {
  const money = seesHouseAmounts(role);
  const own =
    kind === "drink"
      ? await client
          .from("cocktails")
          .select("id, name, display_name, price")
          .eq("id", id)
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .maybeSingle()
      : await client
          .from("dishes")
          .select("id, name, price, yield_qty_base")
          .eq("id", id)
          .eq("restaurant_id", restaurantId)
          .is("deleted_at", null)
          .maybeSingle();
  if (own.error) throw new ServiceUnavailableException(SOLD_THROUGH_UNREAD);
  if (!own.data) throw new NotFoundException(NOT_THIS_HOUSE);
  const row = own.data as Record<string, any>;

  if (kind === "drink") {
    const [onMenu, atTill] = await Promise.all([
      readMenuPlaces(client, restaurantId, [row.display_name, row.name], "drink", row.price, money),
      readTillButtons(client, restaurantId, id),
    ]);
    return { kind, onMenu, atTill, drawnBy: null };
  }
  const [onMenu, atTill] = await Promise.all([
    readMenuPlaces(client, restaurantId, [row.name], "dish", row.price, money),
    readTillButtons(client, restaurantId, id, "dish_id"),
  ]);
  return {
    kind,
    onMenu,
    atTill,
    drawnBy: row.yield_qty_base != null ? { component: true } : null,
  };
}
