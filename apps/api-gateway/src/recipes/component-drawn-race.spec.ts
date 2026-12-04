/**
 * r112 inventory-7 (g2): the check and the remove are no longer two writes a
 * save can land between. The remove runs in remove_dish_if_undrawn, which
 * locks the dish row and reads the drawing lines again; the save's lines take
 * the same row FOR KEY SHARE. The two-session race itself is measured in SQL
 * (BUILD-inventory-fix-r112.md); these pin what each loser is told.
 */
import { BadRequestException, ConflictException, InternalServerErrorException } from "@nestjs/common";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { fakeDb, fakeRemove, HOUSE_A, type Row } from "./dishes.testing";

const SYRUP = "d2000000-0000-4000-8000-000000000001";
const PLATE = "d2000000-0000-4000-8000-000000000002";
const V1 = "e2000000-0000-4000-8000-000000000001";

const rowsOf = (): Record<string, Row[]> => ({
  dishes: [
    { id: SYRUP, restaurant_id: HOUSE_A, name: "Simple syrup", deleted_at: null, yield_qty_base: 100_000, yield_base_unit: "ml10" },
    { id: PLATE, restaurant_id: HOUSE_A, name: "Bread plate", deleted_at: null, yield_qty_base: null, yield_base_unit: null },
  ],
  cocktails: [],
  recipe_current_dish: [],
  recipe_current: [],
  recipe_versions: [{ id: V1, restaurant_id: HOUSE_A, yield_serves: 2 }],
  recipe_lines: [],
});

/** A save of Bread plate drawing the syrup commits after the sheet's check, before the locked re-read. */
function savedMeanwhile(rows: Record<string, Row[]>) {
  rows.recipe_current_dish.push({ dish_id: PLATE, version_id: V1, restaurant_id: HOUSE_A });
  rows.recipe_lines.push({ id: "l1", version_id: V1, restaurant_id: HOUSE_A, component_dish_id: SYRUP, inventory_id: null, qty_base: 5_000, base_unit: "ml10" });
}

function services(rows: Record<string, Row[]>, rpc?: (name: string, args: Row) => { data?: unknown; error?: unknown }) {
  const { db, rpcCalls } = fakeDb(rows, rpc ? { rpc } : {});
  return { dishes: new DishesService(db, new RecipesService(db)), rpcCalls };
}

describe("removing a component while a recipe starts drawing it", () => {
  it("the locked re-read sees the save: a 409 that names it and says it changed meanwhile, and the dish stays", async () => {
    const rows = rowsOf();
    const { dishes } = services(rows, (name, args) => {
      if (name !== "remove_dish_if_undrawn") return {};
      savedMeanwhile(rows);
      return fakeRemove(rows, args);
    });
    const err = await dishes.removeDish(HOUSE_A, SYRUP).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe("Bread plate started drawing this while you were editing. Nothing was removed.");
    expect(rows.dishes.find((d) => d.id === SYRUP)!.deleted_at).toBeNull();
  });

  it("the remove goes through the locking function, scoped to this house", async () => {
    const rows = rowsOf();
    const { dishes, rpcCalls } = services(rows);
    await expect(dishes.removeDish(HOUSE_A, SYRUP)).resolves.toEqual({ id: SYRUP, name: "Simple syrup", removed: true });
    expect(rpcCalls).toEqual([{ name: "remove_dish_if_undrawn", args: { p_restaurant: HOUSE_A, p_dish: SYRUP } }]);
  });

  it("a failed remove is a 500 that changes nothing", async () => {
    const rows = rowsOf();
    const { dishes } = services(rows, () => ({ data: null, error: { message: "boom" } }));
    await expect(dishes.removeDish(HOUSE_A, SYRUP)).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(rows.dishes.find((d) => d.id === SYRUP)!.deleted_at).toBeNull();
  });
});

describe("saving a recipe that draws a component removed meanwhile", () => {
  it("the save is refused in the database's words, a 400, not the stale-version 409", async () => {
    const rows = rowsOf();
    const said = "Ingredient 1 (Simple syrup) is made from something that was taken off the list while you were editing.";
    const { db } = fakeDb(rows, { rpc: () => ({ data: null, error: { code: "RCP00", message: said } }) });
    const err = await new RecipesService(db)
      .saveDishRecipe(HOUSE_A, PLATE, null, {
        yieldServes: 2,
        lines: [{ role: "made", componentId: SYRUP, label: "Simple syrup", qty: 50, unit: "ml" }],
      } as never)
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toBe(said);
  });
});
