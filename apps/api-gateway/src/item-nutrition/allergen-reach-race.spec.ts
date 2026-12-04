/**
 * r112 inventory-7 (g3): the save-impact preview and the save are no longer
 * two reads a recipe write can land between unseen. The preview answers a
 * token; the save sends it back and the preview is worked out again inside
 * the save. A different answer is a 409 and nothing is saved; a re-check
 * that cannot be read never blocks the save and is said as a warning.
 */
import { ConflictException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { ALLERGENS } from "../recipes/recipe-nutrition";
import { fakeDb, HOUSE_A, HOUSE_B, type Row } from "../recipes/dishes.testing";
import { ItemNutritionService, REACH_UNCHECKED } from "./item-nutrition.service";
import { previewToken } from "./allergen-reach";

const FLOUR = "f1000000-0000-4000-8000-000000000001";
const SUGAR = "f1000000-0000-4000-8000-000000000002";
const BREAD = "d2000000-0000-4000-8000-000000000001";
const SYRUP = "d2000000-0000-4000-8000-000000000002";
const OLDIE = "d2000000-0000-4000-8000-000000000003";
const B_DISH = "d2000000-0000-4000-8000-0000000000b1";
const SOUR = "c2000000-0000-4000-8000-000000000001";
const V = (n: number) => `e2000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** All 14 stated for one good: free unless named. */
const states = (item: string, house: string, named: Record<string, string> = {}): Row[] =>
  ALLERGENS.map((a, i) => ({ id: `${item.slice(0, 9)}${house.slice(0, 1)}-${String(i).padStart(4, "0")}`, restaurant_id: house, inventory_id: item, allergen: a, status: named[a] ?? "free" }));

const line = (id: string, version: string, over: Row, house = HOUSE_A): Row => ({
  id, version_id: version, restaurant_id: house, position: 1, label: "line", role: "stocked", inventory_id: null, component_dish_id: null, qty_base: 1000, base_unit: "mg", ...over,
});

function house(): Record<string, Row[]> {
  return {
    restaurant_inventory: [
      { id: FLOUR, restaurant_id: HOUSE_A, name: "Flour" },
      { id: SUGAR, restaurant_id: HOUSE_A, name: "Sugar" },
    ],
    item_allergens: [...states(FLOUR, HOUSE_A, { gluten: "contains" }), ...states(SUGAR, HOUSE_A)],
    dishes: [
      { id: BREAD, restaurant_id: HOUSE_A, name: "Bread plate", deleted_at: null, yield_qty_base: null, yield_base_unit: null },
      { id: SYRUP, restaurant_id: HOUSE_A, name: "Thick syrup", deleted_at: null, yield_qty_base: 100_000, yield_base_unit: "ml10" },
      { id: OLDIE, restaurant_id: HOUSE_A, name: "Old punch", deleted_at: null, yield_qty_base: null, yield_base_unit: null },
      { id: B_DISH, restaurant_id: HOUSE_B, name: "B-SECRET cake", deleted_at: null, yield_qty_base: null, yield_base_unit: null },
    ],
    cocktails: [{ id: SOUR, restaurant_id: HOUSE_A, name: "walk sour", display_name: "Walk Sour", deleted_at: null }],
    recipe_current_dish: [
      { dish_id: BREAD, version_id: V(1), restaurant_id: HOUSE_A },
      { dish_id: SYRUP, version_id: V(2), restaurant_id: HOUSE_A },
      { dish_id: OLDIE, version_id: V(5), restaurant_id: HOUSE_A },
      { dish_id: B_DISH, version_id: V(9), restaurant_id: HOUSE_B },
    ],
    recipe_current: [{ cocktail_id: SOUR, version_id: V(3), restaurant_id: HOUSE_A }],
    recipe_versions: [
      { id: V(1), restaurant_id: HOUSE_A, dish_id: BREAD, yield_serves: 1 },
      { id: V(2), restaurant_id: HOUSE_A, dish_id: SYRUP, yield_serves: 1 },
      { id: V(3), restaurant_id: HOUSE_A, cocktail_id: SOUR, yield_serves: 1 },
      { id: V(4), restaurant_id: HOUSE_A, dish_id: OLDIE, yield_serves: 1 },
      { id: V(5), restaurant_id: HOUSE_A, dish_id: OLDIE, yield_serves: 1 },
      { id: V(9), restaurant_id: HOUSE_B, dish_id: B_DISH, yield_serves: 1 },
    ],
    recipe_lines: [
      line("l1", V(1), { label: "Flour", inventory_id: FLOUR }),
      line("l2", V(2), { label: "Sugar", inventory_id: SUGAR }),
      line("l3", V(2), { label: "Flour", inventory_id: FLOUR, position: 2 }),
      line("l4", V(3), { label: "Thick syrup", role: "made", component_dish_id: SYRUP, qty_base: 2000, base_unit: "ml10" }),
      line("l5", V(4), { label: "Flour", inventory_id: FLOUR }), // Old punch's OLD version
      line("l6", V(5), { label: "Sugar", inventory_id: SUGAR }),
      line("l9", V(9), { label: "Flour", inventory_id: FLOUR }, HOUSE_B), // another house's line naming this id
    ],
  };
}

function service(rows: Record<string, Row[]>, failLinesAfter = Infinity) {
  const { db, rpcCalls } = fakeDb(rows);
  const client = db.getClient() as unknown as { from: (t: string) => unknown };
  let lineReads = 0;
  const from = client.from.bind(client);
  // A line read that fails after the first N: the save's re-check cannot be read.
  client.from = (t: string) => {
    if (t === "recipe_lines" && ++lineReads > failLinesAfter) throw new Error("line read failed");
    return from(t);
  };
  return { svc: new ItemNutritionService({ supabase: client } as unknown as DatabaseService), rpcCalls };
}

const allFree = () => ALLERGENS.map((a) => ({ allergen: a, status: "free" }));
const saveBody = (reachSeen?: string) => ({ figures: undefined, allergens: allFree(), ...(reachSeen ? { reachSeen } : {}) }) as never;
const saves = (calls: Array<{ name: string }>) => calls.filter((c) => c.name === "save_item_nutrition").length;

describe("the save re-checks the preview the person saw", () => {
  it("a recipe that starts using the good after the preview is a 409, and nothing is saved", async () => {
    const rows = house();
    const { svc, rpcCalls } = service(rows);
    const seen = await svc.previewReach(HOUSE_A, FLOUR, allFree());
    // Another manager saves a new dish whose recipe uses the flour.
    rows.dishes.push({ id: "d2000000-0000-4000-8000-0000000000f1", restaurant_id: HOUSE_A, name: "Flatbread", deleted_at: null, yield_qty_base: null, yield_base_unit: null });
    rows.recipe_current_dish.push({ dish_id: "d2000000-0000-4000-8000-0000000000f1", version_id: V(7), restaurant_id: HOUSE_A });
    rows.recipe_versions.push({ id: V(7), restaurant_id: HOUSE_A, dish_id: "d2000000-0000-4000-8000-0000000000f1", yield_serves: 1 });
    rows.recipe_lines.push(line("l7", V(7), { label: "Flour", inventory_id: FLOUR }));
    const err = await svc.save(HOUSE_A, FLOUR, "u1", "Ayla", saveBody(seen.token)).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe(
      "The recipes this save changes are different now: a recipe or these allergens changed while you were editing. Check the list again. Nothing was saved.",
    );
    expect(saves(rpcCalls)).toBe(0);
  });

  it("someone else stating the good's allergens after the preview is a 409 too", async () => {
    const rows = house();
    const { svc, rpcCalls } = service(rows);
    const seen = await svc.previewReach(HOUSE_A, FLOUR, allFree());
    for (const r of rows.item_allergens) if (r.inventory_id === FLOUR && r.allergen === "gluten") r.status = "free";
    await expect(svc.save(HOUSE_A, FLOUR, "u1", "Ayla", saveBody(seen.token))).rejects.toBeInstanceOf(ConflictException);
    expect(saves(rpcCalls)).toBe(0);
  });

  it("a good in no recipe: another manager stating an allergen after the preview is still a 409", async () => {
    const rows = house();
    const SALT = "f1000000-0000-4000-8000-000000000003";
    rows.restaurant_inventory.push({ id: SALT, restaurant_id: HOUSE_A, name: "Salt" });
    rows.item_allergens.push(...states(SALT, HOUSE_A));
    const { svc, rpcCalls } = service(rows);
    const body = (reachSeen?: string) => ({ figures: undefined, allergens: [{ allergen: "sesame", status: "contains" }], reachSeen }) as never;
    const seen = await svc.previewReach(HOUSE_A, SALT, [{ allergen: "sesame", status: "contains" }]);
    expect(seen.recipes).toBe(0);
    expect(seen.changes).toEqual([]);
    // Manager B states sesame may-contain after A's sheet was read.
    for (const r of rows.item_allergens) if (r.inventory_id === SALT && r.allergen === "sesame") r.status = "may_contain";
    const err = await svc.save(HOUSE_A, SALT, "u1", "Ayla", body(seen.token)).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(saves(rpcCalls)).toBe(0);
  });

  it("nothing changed: the save goes", async () => {
    const { svc, rpcCalls } = service(house());
    const seen = await svc.previewReach(HOUSE_A, FLOUR, allFree());
    await svc.save(HOUSE_A, FLOUR, "u1", "Ayla", saveBody(seen.token)).catch(() => undefined);
    expect(saves(rpcCalls)).toBe(1);
  });

  it("a re-check that cannot be read never blocks the save, and is said", async () => {
    const rows = house();
    const first = service(rows);
    const seen = await first.svc.previewReach(HOUSE_A, FLOUR, allFree());
    const { svc, rpcCalls } = service(rows, 0);
    const out = await svc.save(HOUSE_A, FLOUR, "u1", "Ayla", saveBody(seen.token)).catch((e) => ({ thrown: e }));
    expect(saves(rpcCalls)).toBe(1);
    if (!("thrown" in out)) expect(out.warnings).toContain(REACH_UNCHECKED);
  });

  it("a save that sends no token is not re-checked (an older screen)", async () => {
    const { svc, rpcCalls } = service(house(), 0);
    await svc.save(HOUSE_A, FLOUR, "u1", "Ayla", saveBody()).catch(() => undefined);
    expect(saves(rpcCalls)).toBe(1);
  });

  it("the token does not depend on the order the changes come in", () => {
    const a = { kind: "dish" as const, recipeId: "r1", name: "A", allergen: "gluten" as never, before: "contains" as never, after: "free" as never };
    const b = { ...a, recipeId: "r2", name: "B" };
    expect(previewToken({ changes: [a, b], unread: 0, recipes: 2 })).toBe(previewToken({ changes: [b, a], unread: 0, recipes: 2 }));
    expect(previewToken({ changes: [a, b], unread: 0, recipes: 2 })).not.toBe(previewToken({ changes: [a, b], unread: 1, recipes: 2 }));
    const stored = (status: string) => [{ allergen: "sesame", status }];
    expect(previewToken({ changes: [], unread: 0, recipes: 0, stored: stored("free") })).not.toBe(previewToken({ changes: [], unread: 0, recipes: 0, stored: stored("contains") }));
    expect(previewToken({ changes: [], unread: 0, recipes: 0, stored: [...stored("free"), { allergen: "milk", status: "free" }] })).toBe(
      previewToken({ changes: [], unread: 0, recipes: 0, stored: [{ allergen: "milk", status: "free" }, ...stored("free")] }),
    );
  });
});
