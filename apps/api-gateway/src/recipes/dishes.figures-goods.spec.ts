import { ServiceUnavailableException } from "@nestjs/common";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { HOUSE_A, HOUSE_B, fakeDb, line, type Row } from "./dishes.testing";

/**
 * r111 drinks-r111-g2: each drink's figures name the goods it pours, so /cocktails can find a drink by a
 * good. Names only: no money for any role. A made line adds the goods of its component's current recipe,
 * one level, with `via` the component's name. House-scoped through the same fake that applies eq and in.
 */

const CAMPARI = "f0000000-0000-4000-8000-0000000000d1";
const GIN = "f0000000-0000-4000-8000-0000000000d2";
const SUGAR = "f0000000-0000-4000-8000-0000000000d3";
const WATER = "f0000000-0000-4000-8000-0000000000d4";
const B_CAMPARI = "f0000000-0000-4000-8000-0000000000d9";
const NEGRONI = "c0000000-0000-4000-8000-0000000000d1";
const DAIQUIRI = "c0000000-0000-4000-8000-0000000000d2";
const B_DRINK = "c0000000-0000-4000-8000-0000000000d9";
const SYRUP = "d0000000-0000-4000-8000-0000000000d1";
const V_NEGRONI = "e0000000-0000-4000-8000-0000000000d1";
const V_DAIQUIRI = "e0000000-0000-4000-8000-0000000000d2";
const V_B = "e0000000-0000-4000-8000-0000000000d9";
const V_SYRUP = "e0000000-0000-4000-8000-0000000000d3";

const ml = (n: number): Row => ({ qty_entered: n, unit_code: "ml", qty_base: n * 10, base_unit: "ml10" });

function rows(): Record<string, Row[]> {
  return {
    cocktails: [
      { id: NEGRONI, restaurant_id: HOUSE_A, price: 12, deleted_at: null },
      { id: DAIQUIRI, restaurant_id: HOUSE_A, price: 11, deleted_at: null },
      { id: B_DRINK, restaurant_id: HOUSE_B, price: 777, deleted_at: null },
    ],
    recipe_current: [
      { cocktail_id: NEGRONI, version_id: V_NEGRONI, restaurant_id: HOUSE_A },
      { cocktail_id: DAIQUIRI, version_id: V_DAIQUIRI, restaurant_id: HOUSE_A },
      { cocktail_id: B_DRINK, version_id: V_B, restaurant_id: HOUSE_B },
    ],
    recipe_versions: [
      { id: V_NEGRONI, restaurant_id: HOUSE_A, cocktail_id: NEGRONI, owner_kind: "cocktail", version: 1, yield_serves: 1 },
      { id: V_DAIQUIRI, restaurant_id: HOUSE_A, cocktail_id: DAIQUIRI, owner_kind: "cocktail", version: 1, yield_serves: 1 },
      { id: V_B, restaurant_id: HOUSE_B, cocktail_id: B_DRINK, owner_kind: "cocktail", version: 1, yield_serves: 1 },
      { id: V_SYRUP, restaurant_id: HOUSE_A, dish_id: SYRUP, owner_kind: "dish", version: 1, yield_serves: 1 },
    ],
    recipe_lines: [
      line("n1", V_NEGRONI, HOUSE_A, 1, "Gin", GIN, ml(30)),
      line("n2", V_NEGRONI, HOUSE_A, 2, "Campari", CAMPARI, ml(30)),
      line("n3", V_NEGRONI, HOUSE_A, 3, "Orange peel", null, { role: "untracked", ...ml(1) }),
      line("d1", V_DAIQUIRI, HOUSE_A, 1, "Sugar syrup", null, { role: "made", component_dish_id: SYRUP, ...ml(15) }),
      line("s1", V_SYRUP, HOUSE_A, 1, "Sugar", SUGAR, ml(500)),
      line("s2", V_SYRUP, HOUSE_A, 2, "Water", WATER, ml(500)),
      line("b1", V_B, HOUSE_B, 1, "B-SECRET Campari", B_CAMPARI, ml(30)),
    ],
    dishes: [{ id: SYRUP, restaurant_id: HOUSE_A, name: "Sugar syrup", menu_section: null, price: null, deleted_at: null }],
    recipe_current_dish: [{ dish_id: SYRUP, version_id: V_SYRUP, restaurant_id: HOUSE_A }],
    restaurant_inventory: [
      { id: CAMPARI, restaurant_id: HOUSE_A, display_name: "Campari Bitter", kind: "spirit", uom: "bottle", bottle_size_ml: 700, last_purchase_price: 21, is_active: true, deleted_at: null },
      { id: GIN, restaurant_id: HOUSE_A, display_name: "London Dry Gin", kind: "spirit", uom: "bottle", bottle_size_ml: 700, last_purchase_price: 19, is_active: true, deleted_at: null },
      { id: SUGAR, restaurant_id: HOUSE_A, display_name: "Demerara", kind: "food", uom: "kg", bottle_size_ml: null, last_purchase_price: 3, is_active: true, deleted_at: null },
      { id: WATER, restaurant_id: HOUSE_A, display_name: "Still water", kind: "food", uom: "l", bottle_size_ml: null, last_purchase_price: 0, is_active: true, deleted_at: null },
      { id: B_CAMPARI, restaurant_id: HOUSE_B, display_name: "B-SECRET Campari", kind: "spirit", uom: "bottle", bottle_size_ml: 700, last_purchase_price: 99, is_active: true, deleted_at: null },
    ],
    item_allergens: [],
    inventory_lot_rollup: [],
  };
}

function service(r = rows()) {
  const fake = fakeDb(r);
  return { dishes: new DishesService(fake.db, new RecipesService(fake.db)), ...fake };
}
const goodsOf = (a: Awaited<ReturnType<DishesService["drinkFigures"]>>, id: string) => a.drinks.find((d) => d.cocktailId === id)!.goods;

describe("a drink's figures name the goods it pours (find by a good)", () => {
  it("lists each line's good by the item's name, else the line's label, in recipe order", async () => {
    const out = await service().dishes.drinkFigures(HOUSE_A, "owner");
    expect(goodsOf(out, NEGRONI)).toEqual([
      { inventoryId: GIN, name: "London Dry Gin", via: null },
      { inventoryId: CAMPARI, name: "Campari Bitter", via: null },
      { inventoryId: null, name: "Orange peel", via: null },
    ]);
  });

  it("follows a made line one level, naming the component as via", async () => {
    const out = await service().dishes.drinkFigures(HOUSE_A, "owner");
    expect(goodsOf(out, DAIQUIRI)).toEqual([
      { inventoryId: null, name: "Sugar syrup", via: null },
      { inventoryId: SUGAR, name: "Demerara", via: "Sugar syrup" },
      { inventoryId: WATER, name: "Still water", via: "Sugar syrup" },
    ]);
  });

  it("is house-scoped: another house's drink and its goods are never read in", async () => {
    const out = await service().dishes.drinkFigures(HOUSE_A, "owner");
    expect(out.drinks.map((d) => d.cocktailId).sort()).toEqual([NEGRONI, DAIQUIRI].sort());
    expect(JSON.stringify(out)).not.toContain("B-SECRET");
  });

  it("carries no money key in a good, for staff or the owner", async () => {
    for (const role of ["owner", "staff"]) {
      const out = await service().dishes.drinkFigures(HOUSE_A, role);
      for (const d of out.drinks) {
        for (const g of d.goods) expect(Object.keys(g).sort()).toEqual(["inventoryId", "name", "via"]);
      }
    }
    const staff = await service().dishes.drinkFigures(HOUSE_A, "staff");
    expect(staff.drinks.every((d) => d.price === null && d.cost === null)).toBe(true);
    expect(goodsOf(staff, NEGRONI)).toHaveLength(3);
  });

  it("a failed read of the goods is a 503 with a sentence, never an answer with no goods", async () => {
    const r = rows();
    const fake = fakeDb(r);
    const client = fake.db.getClient() as any;
    const from = client.from;
    // Fail only the goods' name read: it is the one that selects exactly id and display_name.
    client.from = (t: string) => {
      const q = from(t);
      if (t !== "restaurant_inventory") return q;
      const select = q.select;
      q.select = (cols: string, o?: unknown) => {
        if (cols === "id, display_name") return { eq: () => ({ in: () => ({ order: () => ({ range: async () => ({ data: null, error: { message: "boom" } }) }) }) }) };
        return select(cols, o);
      };
      return q;
    };
    const dishes = new DishesService(fake.db, new RecipesService(fake.db));
    await expect(dishes.drinkFigures(HOUSE_A, "staff")).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
