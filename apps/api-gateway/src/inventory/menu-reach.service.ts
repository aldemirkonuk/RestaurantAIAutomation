/**
 * Out, still on the menu (r113 inventory g3): the CURRENT menu lines that need
 * a good, each with whether it is already marked sold out. A line needs the
 * good when:
 *   itself     the line is linked to it (menu_items.inventory_item_id, or the
 *              wine's library id for a wine);
 *   drink      a drink whose current recipe uses it is on the menu;
 *   dish       a dish whose current recipe uses it is on the menu (a dish sale
 *              does not draw its foods yet, but the plate still needs them);
 *   component  a recipe that draws it through something the house makes.
 * Recipes are matched to lines by readCurrentMenuLines + menuHits, the same
 * index recipe-sold-through.ts uses, but on the recipe's OWN side only (a
 * dish to a kitchen line, a drink to a bar line): this list decides which
 * lines "Mark these sold out today" writes to, so a same-named line of the
 * other side (a "Margarita" pizza for a Margarita cocktail) is not borrowed. Each group is read on its own: an unread group is
 * said (readable:false), never "none". No money: any member reads it.
 *
 * Session's call: nothing here marks anything. The book can be wrong (the
 * Count gap card exists), so a person presses "Mark these sold out", which
 * goes line by line through the one writer of sold_out_until.
 */
import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { DishesService } from "../recipes/dishes.service";
import { readCurrentMenuLines } from "../menus/current-menu-lines";
import { menuHits, menuIndex, type MenuLine } from "../recipes/menu-price-match";
import { readHouseItem } from "./item-used-in.service";

export type ReachVia = "itself" | "drink" | "dish" | "component";

export interface ReachLine {
  menuItemId: string;
  name: string;
  via: ReachVia;
  /** The drink, dish or component the good reaches the line through; null for itself. */
  throughName: string | null;
  /** When the line's sold-out mark ends; null when it is not marked (or the mark has ended). */
  soldOutUntil: string | null;
}

export interface MenuReach {
  currentMenus: number;
  lines: ReachLine[];
  readable: Record<ReachVia, boolean> & { soldOut: boolean };
  /** One sentence per group that could not be read; empty when every group was read. */
  unread: string[];
}

const UNREAD: Record<ReachVia | "soldOut", string> = {
  itself: "The menu lines linked to this good could not be read.",
  drink: "Which drinks use this good could not be read.",
  dish: "Which dishes use this good could not be read.",
  component: "Which recipes draw this good through something the house makes could not be read.",
  soldOut: "Which of these lines are already sold out could not be read.",
};
const ORDER: ReachVia[] = ["itself", "drink", "dish", "component"];
const ID_CHUNK = 200;

/** Merges the hits by line: the first way a line is reached wins, in ORDER. Pure. */
export function mergeReach(hits: Array<Omit<ReachLine, "soldOutUntil">>): Array<Omit<ReachLine, "soldOutUntil">> {
  const by = new Map<string, Omit<ReachLine, "soldOutUntil">>();
  for (const h of [...hits].sort((a, b) => ORDER.indexOf(a.via) - ORDER.indexOf(b.via))) if (!by.has(h.menuItemId)) by.set(h.menuItemId, h);
  return [...by.values()];
}

@Injectable()
export class MenuReachService {
  constructor(
    private readonly db: DatabaseService,
    private readonly dishes: DishesService,
  ) {}

  async reach(restaurantId: string, itemId: string, now = new Date()): Promise<MenuReach> {
    const client = this.db.supabase;
    const item = await readHouseItem(client, restaurantId, itemId); // 404 for another house's good
    const menu = await readCurrentMenuLines(client, restaurantId); // a failed menu read fails the whole reach
    const readable = { itself: true, drink: true, dish: true, component: true, soldOut: true };
    if (menu.currentMenus === 0) return { currentMenus: 0, lines: [], readable, unread: [] };

    const onMenu = new Map(menu.rows.map((r) => [String(r.id), String(r.name ?? "")]));
    const index = menuIndex(menu.rows as unknown as MenuLine[]);
    const hits: Array<Omit<ReachLine, "soldOutUntil">> = [];

    // itself: lines linked to the good (or to its library wine), kept only when on a current menu.
    const linked = await this.linkedLineIds(restaurantId, itemId, item.masterWineId);
    if (linked === null) readable.itself = false;
    else for (const id of linked) if (onMenu.has(id)) hits.push({ menuItemId: id, name: onMenu.get(id)!, via: "itself", throughName: null });

    const owners = await this.dishes.ownersOfItem(restaurantId, itemId);
    const lineHits = (names: string[], side: "dish" | "drink", via: ReachVia, throughName: string) => {
      for (const { line } of menuHits(names, side, index, true))
        hits.push({ menuItemId: String(line.id), name: String(line.name), via, throughName });
    };
    if (owners.drinks === null) readable.drink = false;
    else for (const d of owners.drinks) lineHits(d.names, "drink", "drink", d.names[0] ?? "");
    if (owners.dishes === null) readable.dish = false;
    else for (const d of owners.dishes) lineHits(d.names, "dish", "dish", d.names[0] ?? "");
    if (owners.through === null) readable.component = false;
    else
      for (const c of owners.through)
        for (const o of c.owners) lineHits([o.name], o.kind === "dish" ? "dish" : "drink", "component", `${o.name} (through ${c.componentName})`);

    const merged = mergeReach(hits);
    const until = await this.soldOutUntil(restaurantId, merged.map((l) => l.menuItemId), now);
    if (until === null) readable.soldOut = false;
    return {
      currentMenus: menu.currentMenus,
      lines: merged.map((l) => ({ ...l, soldOutUntil: until?.get(l.menuItemId) ?? null })),
      readable,
      unread: (Object.keys(readable) as Array<keyof typeof readable>).filter((k) => !readable[k]).map((k) => UNREAD[k]),
    };
  }

  /** Line ids linked to the good, this house's only; null when the read failed. */
  private async linkedLineIds(restaurantId: string, itemId: string, masterWineId: string | null): Promise<string[] | null> {
    const client = this.db.supabase;
    const ids: string[] = [];
    for (const [col, val] of [["inventory_item_id", itemId], ["wine_library_id", masterWineId]] as const) {
      if (!val) continue;
      const { data, error } = await client
        .from("menu_items")
        .select("id")
        .eq("restaurant_id", restaurantId)
        .eq(col, val)
        .neq("status", "discarded")
        .limit(1000);
      if (error) return null;
      ids.push(...((data ?? []) as Array<{ id: string }>).map((r) => String(r.id)));
    }
    return [...new Set(ids)];
  }

  /** Each line's live sold-out mark (one that has not ended); null when the read failed. */
  private async soldOutUntil(restaurantId: string, ids: string[], now: Date): Promise<Map<string, string> | null> {
    const out = new Map<string, string>();
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const { data, error } = await this.db.supabase
        .from("menu_items")
        .select("id, sold_out_until")
        .eq("restaurant_id", restaurantId)
        .in("id", ids.slice(i, i + ID_CHUNK));
      if (error) return null;
      for (const r of (data ?? []) as Array<{ id: string; sold_out_until: string | null }>)
        if (r.sold_out_until && new Date(r.sold_out_until).getTime() > now.getTime()) out.set(String(r.id), r.sold_out_until);
    }
    return out;
  }
}
