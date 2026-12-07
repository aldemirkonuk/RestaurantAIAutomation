import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { HOUSE_A, HOUSE_B, fakeDb, line, type Row } from "./dishes.testing";

/**
 * r112 drinks-g1: a drink's goods say when a linked good is off the shelf. Deleting a good in /inventory sets
 * is_active=false (inventory.service.ts DELETE) and a save of a line linked to it is refused until it is linked
 * again, so /cocktails lists those drinks. 'deleted' wins over 'archived', as a version line's itemGone reads.
 * A good reached through a made component carries its own gone too. Another house's row with the SAME id is
 * never read in: the item read keeps its restaurant_id filter.
 */

const GIN = "f0000000-0000-4000-8000-0000000000e1";
const VERMOUTH = "f0000000-0000-4000-8000-0000000000e2";
const BITTERS = "f0000000-0000-4000-8000-0000000000e3";
const SUGAR = "f0000000-0000-4000-8000-0000000000e4";
const SHARED = "f0000000-0000-4000-8000-0000000000e5";
const MARTINI = "c0000000-0000-4000-8000-0000000000e1";
const OLD_FASH = "c0000000-0000-4000-8000-0000000000e2";
const SYRUP = "d0000000-0000-4000-8000-0000000000e1";
const V_MARTINI = "e0000000-0000-4000-8000-0000000000e1";
const V_OLD = "e0000000-0000-4000-8000-0000000000e2";
const V_SYRUP = "e0000000-0000-4000-8000-0000000000e3";

const ml = (n: number): Row => ({ qty_entered: n, unit_code: "ml", qty_base: n * 10, base_unit: "ml10" });
const item = (id: string, house: string, name: string, is_active: boolean, deleted_at: string | null): Row => ({
  id,
  restaurant_id: house,
  display_name: name,
  kind: "spirit",
  uom: "bottle",
  bottle_size_ml: 700,
  last_purchase_price: 20,
  is_active,
  deleted_at,
});

function rows(): Record<string, Row[]> {
  return {
    cocktails: [
      { id: MARTINI, restaurant_id: HOUSE_A, price: 12, deleted_at: null },
      { id: OLD_FASH, restaurant_id: HOUSE_A, price: 11, deleted_at: null },
    ],
    recipe_current: [
      { cocktail_id: MARTINI, version_id: V_MARTINI, restaurant_id: HOUSE_A },
      { cocktail_id: OLD_FASH, version_id: V_OLD, restaurant_id: HOUSE_A },
    ],
    recipe_versions: [
      { id: V_MARTINI, restaurant_id: HOUSE_A, cocktail_id: MARTINI, owner_kind: "cocktail", version: 1, yield_serves: 1 },
      { id: V_OLD, restaurant_id: HOUSE_A, cocktail_id: OLD_FASH, owner_kind: "cocktail", version: 1, yield_serves: 1 },
      { id: V_SYRUP, restaurant_id: HOUSE_A, dish_id: SYRUP, owner_kind: "dish", version: 1, yield_serves: 1 },
    ],
    recipe_lines: [
      line("m1", V_MARTINI, HOUSE_A, 1, "Gin", GIN, ml(60)),
      line("m2", V_MARTINI, HOUSE_A, 2, "Vermouth", VERMOUTH, ml(15)),
      line("m3", V_MARTINI, HOUSE_A, 3, "Shared", SHARED, ml(5)),
      line("o1", V_OLD, HOUSE_A, 1, "Bitters", BITTERS, ml(2)),
      line("o2", V_OLD, HOUSE_A, 2, "Syrup", null, { role: "made", component_dish_id: SYRUP, ...ml(10) }),
      line("s1", V_SYRUP, HOUSE_A, 1, "Sugar", SUGAR, ml(500)),
    ],
    dishes: [{ id: SYRUP, restaurant_id: HOUSE_A, name: "Demerara syrup", menu_section: null, price: null, deleted_at: null }],
    recipe_current_dish: [{ dish_id: SYRUP, version_id: V_SYRUP, restaurant_id: HOUSE_A }],
    restaurant_inventory: [
      item(GIN, HOUSE_A, "House Gin", false, null),
      item(VERMOUTH, HOUSE_A, "Dry Vermouth", false, "2026-12-01T10:00:00Z"),
      item(BITTERS, HOUSE_A, "Angostura", true, null),
      item(SUGAR, HOUSE_A, "Demerara", false, null),
      item(SHARED, HOUSE_A, "House A Shared", true, null),
      // Another house's row with the same id comes after house A's: read without the house filter it would win.
      item(SHARED, HOUSE_B, "B-SECRET Shared", false, "2026-11-01T00:00:00Z"),
    ],
    item_allergens: [],
    inventory_lot_rollup: [],
  };
}

async function figures(role = "owner") {
  const fake = fakeDb(rows());
  return new DishesService(fake.db, new RecipesService(fake.db)).drinkFigures(HOUSE_A, role);
}
const goodsOf = (a: Awaited<ReturnType<DishesService["drinkFigures"]>>, id: string) => a.drinks.find((d) => d.cocktailId === id)!.goods;

describe("a drink's goods say when a good is off the shelf (r112 drinks-g1)", () => {
  it("an archived good reads 'archived', a deleted one 'deleted', an active one null", async () => {
    const out = await figures();
    expect(goodsOf(out, MARTINI)).toEqual([
      { inventoryId: GIN, name: "House Gin", via: null, gone: "archived" },
      { inventoryId: VERMOUTH, name: "Dry Vermouth", via: null, gone: "deleted" },
      { inventoryId: SHARED, name: "House A Shared", via: null, gone: null },
    ]);
  });

  it("a good reached through a made component carries its own gone; the made line itself has none", async () => {
    const out = await figures();
    expect(goodsOf(out, OLD_FASH)).toEqual([
      { inventoryId: BITTERS, name: "Angostura", via: null, gone: null },
      { inventoryId: null, name: "Syrup", via: null, gone: null },
      { inventoryId: SUGAR, name: "Demerara", via: "Demerara syrup", gone: "archived" },
    ]);
  });

  it("another house's row with the same id is never read: neither its name nor its deleted_at", async () => {
    const out = await figures();
    const shared = goodsOf(out, MARTINI).find((g) => g.inventoryId === SHARED)!;
    expect(shared).toEqual({ inventoryId: SHARED, name: "House A Shared", via: null, gone: null });
    expect(JSON.stringify(out)).not.toContain("B-SECRET");
  });

  it("staff read the same gone (no money in it); the goods read is not reported unread", async () => {
    const out = await figures("staff");
    expect(out.goodsUnread).toBe(false);
    expect(goodsOf(out, MARTINI).map((g) => g.gone)).toEqual(["archived", "deleted", null]);
  });
});
