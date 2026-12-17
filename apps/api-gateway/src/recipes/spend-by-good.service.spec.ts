import { ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { HOUSE_A, HOUSE_B, FLOUR, fakeDb, twoHouses, line, type Row } from "./dishes.testing";
import { NO_TILL_BUTTON_ANY, SPEND_SOURCE } from "./spend-by-good";

/**
 * r114 drinks g1: Where the drinks money goes, the service over a fake
 * database that applies house filters and the 1,000-row cap.
 */

const GIN = "f0000000-0000-4000-8000-0000000000c1";
const SOUR = "c0000000-0000-4000-8000-0000000000c1";
const B_SOUR = "c0000000-0000-4000-8000-0000000000b9";
const MIX = "d0000000-0000-4000-8000-0000000000c9";
const V_SOUR = "e0000000-0000-4000-8000-0000000000c9";
const V_MIX = "e0000000-0000-4000-8000-0000000000ca";
const V_B = "e0000000-0000-4000-8000-0000000000cb";
const NOW = new Date("2026-06-30T22:30:00Z");

function house(): Record<string, Row[]> {
  const rows = twoHouses();
  rows.restaurants = [
    { id: HOUSE_A, timezone: "Europe/Istanbul" },
    { id: HOUSE_B, timezone: "UTC" },
  ];
  rows.restaurant_inventory.push({ id: GIN, restaurant_id: HOUSE_A, display_name: "Gin", kind: "spirit", uom: "bottle", bottle_size_ml: 700, last_purchase_price: 7, is_active: true, deleted_at: null });
  rows.cocktails = [
    { id: SOUR, restaurant_id: HOUSE_A, name: "Sour Test", display_name: null, price: 12, deleted_at: null },
    { id: B_SOUR, restaurant_id: HOUSE_B, name: "B-SECRET sour", display_name: null, price: 99, deleted_at: null },
  ];
  rows.recipe_current = [
    { cocktail_id: SOUR, version_id: V_SOUR, restaurant_id: HOUSE_A },
    { cocktail_id: B_SOUR, version_id: V_B, restaurant_id: HOUSE_B },
  ];
  rows.dishes.push({ id: MIX, restaurant_id: HOUSE_A, name: "House Sour Mix", yield_qty_base: 10_000, yield_base_unit: "ml10", deleted_at: null });
  rows.recipe_current_dish.push({ dish_id: MIX, version_id: V_MIX, restaurant_id: HOUSE_A });
  rows.recipe_versions.push(
    { id: V_SOUR, restaurant_id: HOUSE_A, cocktail_id: SOUR, owner_kind: "cocktail", version: 1, yield_serves: 1, created_at: "2026-11-02" },
    { id: V_MIX, restaurant_id: HOUSE_A, dish_id: MIX, owner_kind: "dish", version: 1, yield_serves: 1, created_at: "2026-11-02" },
    { id: V_B, restaurant_id: HOUSE_B, cocktail_id: B_SOUR, owner_kind: "cocktail", version: 1, yield_serves: 1, created_at: "2026-11-02" },
  );
  rows.recipe_lines.push(
    line("m1", V_MIX, HOUSE_A, 1, "Sugar", FLOUR, { qty_entered: 1750, qty_base: 1_750_000 }),
    line("g1", V_SOUR, HOUSE_A, 1, "Gin", GIN, { qty_entered: 50, unit_code: "ml", qty_base: 500, base_unit: "ml10" }),
    line("g2", V_SOUR, HOUSE_A, 2, "House Sour Mix", null, { role: "made", component_dish_id: MIX, qty_entered: 30, unit_code: "ml", qty_base: 300, base_unit: "ml10" }),
    line("gb", V_B, HOUSE_B, 1, "B-SECRET gin", GIN, { qty_entered: 50, unit_code: "ml", qty_base: 500, base_unit: "ml10" }),
  );
  rows.pos_item_mappings = [{ id: "m-a", restaurant_id: HOUSE_A, cocktail_id: SOUR, item_name: "Sour" }];
  rows.cocktail_ingredients = [];
  rows.item_nutrition = [];
  rows.item_allergens = [];
  rows.inventory_lot_agreed_cost = [];
  rows.inventory_lot_invoice_cost = [];
  return rows;
}

function service(rows: Record<string, Row[]>, sales: unknown = { [SOUR]: { "2026-06-20": [10, 2, 0] }, [B_SOUR]: { "2026-06-20": [500, 0, 0] } }) {
  const fake = fakeDb(rows, { rpc: (name) => (name === "recipe_sales_by_day" ? (sales instanceof Error ? { data: null, error: { message: sales.message } } : { data: sales }) : {}) });
  const db = fake.db;
  return { dishes: new DishesService(db, new RecipesService(db)), fake };
}

describe("where the drinks money goes: the service (r114 drinks g1)", () => {
  it("prices through the list's own figures: the drink's lines sum to its list cost", async () => {
    const rows = house();
    const { dishes } = service(rows);
    const out = await dishes.drinkSpendByGood(HOUSE_A, "owner", NOW);
    if (!out.readable) throw new Error(out.reason);
    const list = (await service(house()).dishes.drinkFigures(HOUSE_A, "owner")).drinks.find((d) => d.cocktailId === SOUR)!;
    // 12 serves (10 sold + 2 given) x 0.605 a serve.
    expect(out.totalExact).toBeCloseTo(12 * list.cost!.perServeExact!, 6);
    const mix = out.rows.find((r) => r.kind === "made")!;
    expect(mix).toMatchObject({ name: "House Sour Mix", goods: ["Bread Flour"] });
    expect(mix.spendExact).toBeCloseTo(12 * 0.105, 6);
    expect(out.rows.find((r) => r.inventoryId === GIN)!.name).toBe("Gin");
    expect(out).toMatchObject({ zone: "Europe/Istanbul", from: "2026-06-02", to: "2026-07-01", days: 30, source: SPEND_SOURCE });
  });

  it("another house's cocktail is never read, even when the sales answer names it", async () => {
    const { dishes, fake } = service(house());
    const out = await dishes.drinkSpendByGood(HOUSE_A, "owner", NOW);
    expect(JSON.stringify(out)).not.toMatch(/B-SECRET|c0000000-0000-4000-8000-0000000000b9/);
    expect(fake.rpcCalls[0].args).toMatchObject({ p_restaurant: HOUSE_A });
    // B's drink is not even counted as a drink with no recipe: it was never read.
    if (!out.readable) throw new Error("expected a read");
    expect(out.leftOut.noRecipe).toEqual({ drinks: 0, serves: 0 });
    expect(out.counted).toEqual({ drinks: 1, serves: 12 });
  });

  it("staff are refused: money is the owner's and the manager's", async () => {
    await expect(service(house()).dishes.drinkSpendByGood(HOUSE_A, "staff", NOW)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("refusals are sentences, never 0: no zone, a failed read, no till button and no sale", async () => {
    const noZone = house();
    noZone.restaurants[0].timezone = null;
    expect(await service(noZone).dishes.drinkSpendByGood(HOUSE_A, "manager", NOW)).toEqual({ readable: false, reason: expect.stringMatching(/time zone/) });
    await expect(service(house(), new Error("boom")).dishes.drinkSpendByGood(HOUSE_A, "owner", NOW)).rejects.toBeInstanceOf(ServiceUnavailableException);
    const none = house();
    none.pos_item_mappings = [];
    expect(await service(none, {}).dishes.drinkSpendByGood(HOUSE_A, "owner", NOW)).toEqual({ readable: false, reason: NO_TILL_BUTTON_ANY });
    // Sales stamped by a button removed since still count.
    const removed = await service(none).dishes.drinkSpendByGood(HOUSE_A, "owner", NOW);
    expect(removed.readable).toBe(true);
    // A button and no sale is a true empty list, because the till could count.
    const quiet = await service(house(), {}).dishes.drinkSpendByGood(HOUSE_A, "owner", NOW);
    expect(quiet).toMatchObject({ readable: true, rows: [], totalExact: 0 });
  });

  it("a button naming only a retired drink does not make the till able to count: still NO_TILL_BUTTON_ANY (r114 drinks)", async () => {
    const gone = house();
    gone.pos_item_mappings = [{ id: "m-x", restaurant_id: HOUSE_A, cocktail_id: "c0000000-0000-4000-8000-0000000000dd", item_name: "Old sour" }];
    expect(await service(gone, {}).dishes.drinkSpendByGood(HOUSE_A, "owner", NOW)).toEqual({ readable: false, reason: NO_TILL_BUTTON_ANY });
  });

  it("1,001 recipe lines across drinks: every page is read, the last line included", async () => {
    const rows = house();
    const pad = (i: number, k: string) => `${k}0000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const sales: Record<string, Record<string, [number, number, number]>> = {};
    let n = 0;
    for (let i = 1; i <= 11; i++) {
      const drink = pad(i, "a");
      const v = pad(i, "e");
      rows.cocktails.push({ id: drink, restaurant_id: HOUSE_A, name: `Wide ${i}`, display_name: null, price: 10, deleted_at: null });
      rows.recipe_current.push({ cocktail_id: drink, version_id: v, restaurant_id: HOUSE_A });
      rows.recipe_versions.push({ id: v, restaurant_id: HOUSE_A, cocktail_id: drink, owner_kind: "cocktail", version: 1, yield_serves: 1, created_at: "2026-11-02" });
      for (let k = 1; k <= 91; k++) {
        n += 1;
        // 1 ml of gin a line: 0.01 a serve.
        rows.recipe_lines.push(line(pad(n, "9"), v, HOUSE_A, k, "Gin", GIN, { qty_entered: 1, unit_code: "ml", qty_base: 10, base_unit: "ml10" }));
      }
      sales[drink] = { "2026-06-20": [1, 0, 0] };
    }
    expect(n).toBe(1001);
    const out = await service(rows, sales).dishes.drinkSpendByGood(HOUSE_A, "owner", NOW);
    if (!out.readable) throw new Error(out.reason);
    const gin = out.rows.find((r) => r.inventoryId === GIN)!;
    expect(gin.spendExact).toBeCloseTo(10.01, 6);
    expect(gin.drinks.find((d) => d.name === "Wide 11")!.spendExact).toBeCloseTo(0.91, 6);
  });
});
