/**
 * r113 inventory g4 (DD-r112-62): Try a cost. GET .../items/:itemId/try-cost
 * prices every current recipe using a good twice, at the house's costs and
 * with the good at a tried cost a unit of its own uom, through components,
 * and stores nothing.
 *
 * Fixture (withSyrup): flour is kept by the kg at a last price of 2.00. The
 * house syrup (700 ml a batch, one batch a "serve") takes 500 g of flour; the
 * tart (one serve) takes 40 ml of syrup.
 */
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { recipeCost } from "./recipe-cost";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { B_FLOUR, FLOUR, HOUSE_A, TART, fakeDb, line, type Row } from "./dishes.testing";
import { SYRUP, withSyrup } from "./made.testing";

const PUNCH = "d0000000-0000-4000-8000-0000000000d1";
const V_PUNCH = "e0000000-0000-4000-8000-0000000000d1";
const SORBET = "d0000000-0000-4000-8000-0000000000d2";
const V_SORBET = "e0000000-0000-4000-8000-0000000000d2";

/** A punch (1 l a batch) takes 200 ml of syrup; a sorbet takes 100 ml of punch: flour two levels down. */
function withChain(punchYield: number | null = 10_000): Record<string, Row[]> {
  const rows = withSyrup();
  rows.dishes.push(
    { id: PUNCH, restaurant_id: HOUSE_A, name: "Punch bowl", price: null, yield_qty_base: punchYield, yield_base_unit: "ml10", deleted_at: null },
    { id: SORBET, restaurant_id: HOUSE_A, name: "Punch sorbet", price: 6, deleted_at: null },
  );
  rows.recipe_current_dish.push(
    { dish_id: PUNCH, version_id: V_PUNCH, restaurant_id: HOUSE_A },
    { dish_id: SORBET, version_id: V_SORBET, restaurant_id: HOUSE_A },
  );
  rows.recipe_versions.push(
    { id: V_PUNCH, restaurant_id: HOUSE_A, dish_id: PUNCH, owner_kind: "dish", version: 1, yield_serves: 1, created_at: "2026-12-01" },
    { id: V_SORBET, restaurant_id: HOUSE_A, dish_id: SORBET, owner_kind: "dish", version: 1, yield_serves: 1, created_at: "2026-12-01" },
  );
  rows.recipe_lines.push(
    line("p1", V_PUNCH, HOUSE_A, 1, "Syrup", null, { role: "made", component_dish_id: SYRUP, qty_entered: 200, unit_code: "ml", qty_base: 2000, base_unit: "ml10" }),
    line("q1", V_SORBET, HOUSE_A, 1, "Punch", null, { role: "made", component_dish_id: PUNCH, qty_entered: 100, unit_code: "ml", qty_base: 1000, base_unit: "ml10" }),
  );
  return rows;
}

const service = (rows: Record<string, Row[]>) => {
  const fake = fakeDb(rows);
  return { dishes: new DishesService(fake.db, new RecipesService(fake.db)), fake };
};
const row = (out: Awaited<ReturnType<DishesService["tryCost"]>>, id: string) => out.recipes.find((r) => r.id === id)!;

describe("recipeCost with a tried cost", () => {
  it("prices only the tried good's lines at the tried cost, in the good's own unit", () => {
    const lot = { has_invoice_cost: true, wac: 2, wac_qty: 5, live_qty: 5 };
    const lines = [
      { role: "stocked" as const, inventoryId: "flour", qtyBase: 250_000, baseUnit: "mg" as const, item: { uom: "kg" }, lot },
      { role: "stocked" as const, inventoryId: "salt", qtyBase: 10_000, baseUnit: "mg" as const, item: { uom: "kg" }, lot },
    ];
    const before = recipeCost(lines, 1);
    const after = recipeCost(lines, 1, { inventoryId: "flour", unitCost: 6 });
    expect(before.lines.map((l) => l.costPerServeExact)).toEqual([0.5, 0.02]);
    // 250 g of a good tried at 6.00 a kg is 1.50, never 6.00 a gram.
    expect(after.lines[0]).toMatchObject({ costPerServeExact: 1.5, costBasis: "tried" });
    expect(after.lines[1]).toEqual(before.lines[1]);
    expect(after.perServe).toBe(1.52);
  });
});

describe("Try a cost (r113 g4)", () => {
  it("grams on a kg good: the syrup and the tart drawing it are re-priced, before and after", async () => {
    const { dishes } = service(withSyrup());
    const out = await dishes.tryCost(HOUSE_A, FLOUR, "4", "owner");
    expect(out).toMatchObject({ unitCost: 4, uom: "kg", stored: false });
    // The syrup uses the flour itself: 500 g at 2.00 a kg, tried at 4.00.
    expect(row(out, SYRUP)).toMatchObject({ kind: "dish", via: "direct", before: { perServe: 1, complete: true }, after: { perServe: 2, complete: true } });
    // The tart takes 40 ml of the 700 ml batch: 0.057143 -> 0.114286.
    expect(row(out, TART)).toMatchObject({
      via: "component",
      price: 9,
      before: { perServe: 0.06, perServeExact: 0.057143, complete: true },
      after: { perServe: 0.11, perServeExact: 0.114286, complete: true },
    });
  });

  it("goes down a chain of components: a sorbet two levels from the flour moves with it", async () => {
    const { dishes } = service(withChain());
    const out = await dishes.tryCost(HOUSE_A, FLOUR, "4", "manager");
    // 100 ml of a 1 l punch that takes 200 ml of the 700 ml syrup: 0.028571 -> 0.057143.
    expect(row(out, SORBET)).toMatchObject({
      via: "component",
      price: 6,
      before: { perServeExact: 0.028571, complete: true },
      after: { perServeExact: 0.057143, complete: true },
    });
  });

  it("a component with no yield gives Not known on both sides, never a smaller cost", async () => {
    const { dishes } = service(withChain(null));
    const out = await dishes.tryCost(HOUSE_A, FLOUR, "4", "owner");
    expect(row(out, SORBET).before).toMatchObject({ perServe: null, perServeExact: null, complete: false });
    expect(row(out, SORBET).after).toMatchObject({ perServe: null, perServeExact: null, complete: false });
    // The syrup above it still prices.
    expect(row(out, SYRUP).after.perServe).toBe(2);
  });

  it("a recipe with another unknown line stays Not known after the try", async () => {
    const rows = withSyrup();
    rows.recipe_lines.push(line("t2", "e0000000-0000-4000-8000-0000000000a2", HOUSE_A, 2, "Lemons", null, { qty_entered: 3, unit_code: "each", qty_base: 3000, base_unit: "each_milli" }));
    const { dishes } = service(rows);
    const out = await dishes.tryCost(HOUSE_A, FLOUR, "4", "owner");
    expect(row(out, TART).after).toMatchObject({ perServe: null, complete: false, priced: 1, of: 2 });
  });

  it("stores nothing: no write, no rpc, every row as it was", async () => {
    const rows = withSyrup();
    const snapshot = JSON.stringify(rows);
    const { dishes, fake } = service(rows);
    await dishes.tryCost(HOUSE_A, FLOUR, "4", "owner");
    expect(fake.rpcCalls).toHaveLength(0);
    expect(JSON.stringify(rows)).toBe(snapshot);
  });

  it.each(["staff", "bartender", undefined])("a %s role is refused (403) before anything is read", async (role) => {
    const { dishes, fake } = service(withSyrup());
    await expect(dishes.tryCost(HOUSE_A, FLOUR, "4", role)).rejects.toBeInstanceOf(ForbiddenException);
    expect(fake.reads).toHaveLength(0);
  });

  it.each([["0"], ["-1"], ["-0.5"], ["abc"], ["1e3"], [""], [undefined], ["4,50"]])("refuses a cost of %p (400)", async (raw) => {
    const { dishes } = service(withSyrup());
    await expect(dishes.tryCost(HOUSE_A, FLOUR, raw, "owner")).rejects.toBeInstanceOf(BadRequestException);
  });

  it("another house's good is not this house's shelf (404)", async () => {
    const { dishes } = service(withSyrup());
    await expect(dishes.tryCost(HOUSE_A, B_FLOUR, "4", "owner")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("the route is owner or manager only, and reads unitCost from the query", () => {
    const { DishesController } = jest.requireActual("./dishes.controller");
    const handler = DishesController.prototype.tryCost;
    expect(Reflect.getMetadata("roles", handler)).toEqual(["owner", "manager"]);
    expect(Reflect.getMetadata("path", handler)).toBe(":restaurantId/items/:itemId/try-cost");
  });
});
