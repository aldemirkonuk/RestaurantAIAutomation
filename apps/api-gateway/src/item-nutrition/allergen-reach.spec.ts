/**
 * Allergen reach (r111 inventory g3): direct and through-a-component reach,
 * agreement with the /dishes column, a preview that saves nothing, unread
 * never free, house rows only, past 1000 lines.
 */
import { NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { DishesService } from "../recipes/dishes.service";
import { RecipesService } from "../recipes/recipes.service";
import { ALLERGENS } from "../recipes/recipe-nutrition";
import { fakeDb, figuredDishes, HOUSE_A, HOUSE_B, type Row } from "../recipes/dishes.testing";
import { ItemNutritionService } from "./item-nutrition.service";
import { changesOf, reachOf } from "./allergen-reach";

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

function service(rows: Record<string, Row[]>) {
  const client = fakeDb(rows).db.getClient();
  return new ItemNutritionService({ supabase: client } as unknown as DatabaseService);
}

/** Every allergen stated free. */
const allFree = () => ALLERGENS.map((a) => ({ allergen: a, status: "free" }));

describe("allergen reach: which recipes a good's allergens reach", () => {
  it("reaches the dishes that link it and the drink that draws it through a component", async () => {
    const out = await service(house()).reach(HOUSE_A, FLOUR);
    expect(out.recipes.map((r) => [r.name, r.level, r.through])).toEqual([
      ["Bread plate", 1, null],
      ["Thick syrup", 1, null],
      ["Walk Sour", 2, "Thick syrup"],
    ]);
    expect(out.reach).toEqual([
      {
        allergen: "gluten",
        status: "contains",
        unread: 0,
        recipes: [
          { kind: "dish", id: BREAD, name: "Bread plate", through: null },
          { kind: "dish", id: SYRUP, name: "Thick syrup", through: null },
          { kind: "cocktail", id: SOUR, name: "Walk Sour", through: "Thick syrup" },
        ],
      },
    ]);
  });

  it("never reaches an older version's recipe nor another house's rows", async () => {
    const names = (await service(house()).reach(HOUSE_A, FLOUR)).recipes.map((r) => r.name).join(" ");
    expect(names).not.toMatch(/Old punch/);
    expect(names).not.toMatch(/B-SECRET/);
  });

  it("says for a dish what the /dishes list column says", async () => {
    const rows = house();
    const { db } = fakeDb(rows);
    const list = await figuredDishes(new DishesService(db, new RecipesService(db)), HOUSE_A, "owner");
    const reach = await service(rows).reach(HOUSE_A, FLOUR);
    for (const id of [BREAD, SYRUP]) {
      const listed = list.find((d) => d.id === id)!.allergens as { status: unknown };
      expect(reach.recipes.find((r) => r.id === id)!.allergens).toEqual(listed.status);
    }
  });

  it("a recipe reached directly and through a component is listed once, at its shallowest level", async () => {
    const rows = house();
    rows.recipe_lines.push(line("l7", V(3), { label: "Flour", inventory_id: FLOUR, position: 2 }));
    const out = await service(rows).reach(HOUSE_A, FLOUR);
    expect(out.recipes.filter((r) => r.name === "Walk Sour").map((r) => [r.level, r.through])).toEqual([[1, null]]);
  });

  it("a pointer to another recipe's version is not read as that recipe, as the list reads it", async () => {
    const rows = house();
    rows.recipe_current_dish = rows.recipe_current_dish.map((p) => (p.dish_id === OLDIE ? { ...p, version_id: V(4) } : p));
    rows.recipe_versions = rows.recipe_versions.map((v) => (v.id === V(4) ? { ...v, dish_id: BREAD } : v));
    const names = (await service(rows).reach(HOUSE_A, FLOUR)).recipes.map((r) => r.name);
    expect(names).not.toContain("Old punch");
  });

  it("another house cannot read this house's item's reach", async () => {
    await expect(service(house()).reach(HOUSE_B, FLOUR)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a failed line read is said, never answered as reaching nothing", async () => {
    const client = fakeDb(house()).db.getClient() as any;
    const failing = { from: (t: string) => (t === "recipe_lines" ? { select: () => { throw new Error("down"); } } : client.from(t)) };
    const svc = new ItemNutritionService({ supabase: failing } as unknown as DatabaseService);
    await expect(svc.reach(HOUSE_A, FLOUR)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("reads every linking line past the 1000-row page", async () => {
    const rows = house();
    rows.recipe_lines = [
      ...Array.from({ length: 1000 }, (_, i) => line(`a${String(i).padStart(5, "0")}`, V(4), { inventory_id: FLOUR })),
      line("z9999", V(1), { label: "Flour", inventory_id: FLOUR }),
    ];
    const out = await service(rows).reach(HOUSE_A, FLOUR);
    expect(out.recipes.map((r) => r.name)).toEqual(["Bread plate"]);
  });
});

describe("allergen reach preview: what a save would change", () => {
  it("returns only the rows that change, through the component too, and saves nothing", async () => {
    const rows = house();
    const before = JSON.stringify(rows.item_allergens);
    const proposed = allFree(); // flour said free of gluten
    const out = await service(rows).previewReach(HOUSE_A, FLOUR, proposed);
    expect(out.unread).toBe(0);
    expect(out.recipes).toBe(3);
    expect(out.changes).toEqual([
      { kind: "dish", recipeId: BREAD, name: "Bread plate", allergen: "gluten", before: "contains", after: "free" },
      { kind: "dish", recipeId: SYRUP, name: "Thick syrup", allergen: "gluten", before: "contains", after: "free" },
      { kind: "cocktail", recipeId: SOUR, name: "Walk Sour", allergen: "gluten", before: "contains", after: "free" },
    ]);
    expect(JSON.stringify(rows.item_allergens)).toBe(before);
  });

  it("an allergen left unstated makes it unknown, never free", async () => {
    const proposed = ALLERGENS.filter((a) => a !== "milk").map((a) => ({ allergen: a, status: a === "gluten" ? "contains" : "free" }));
    const out = await service(house()).previewReach(HOUSE_A, FLOUR, proposed);
    expect(out.changes.map((c) => [c.name, c.allergen, c.after])).toEqual([
      ["Bread plate", "milk", "not_stated"],
      ["Thick syrup", "milk", "not_stated"],
      ["Walk Sour", "milk", "not_stated"],
    ]);
  });

  it("a recipe whose component cannot be read is counted unread, never changed", () => {
    const r = (allergens: any) => ({ kind: "cocktail" as const, id: SOUR, name: "Walk Sour", level: 2, through: "Thick syrup", allergens });
    const free = Object.fromEntries(ALLERGENS.map((a) => [a, "free"]));
    expect(changesOf([r(free)], [r(null)])).toEqual({ changes: [], unread: 1 });
  });

  it("a recipe whose allergens are unread is counted in the reach, never dropped from it", () => {
    const gluten = [{ allergen: "gluten", status: "contains" }];
    const dish = (id: string, allergens: any) => ({ kind: "dish" as const, id, name: id, level: 1, through: null, allergens });
    const none = Object.fromEntries(ALLERGENS.map((a) => [a, "free"]));
    const withGluten = { ...none, gluten: "contains" };
    // Both reached recipes unread: the list is empty and says 2 unread, not "reaches nothing".
    expect(reachOf(gluten, [dish("a", null), dish("b", null)])).toEqual([{ allergen: "gluten", status: "contains", unread: 2, recipes: [] }]);
    // A partial read: the read one is listed and the unread one is counted beside it.
    expect(reachOf(gluten, [dish("a", withGluten), dish("b", null), dish("c", none)])).toEqual([
      { allergen: "gluten", status: "contains", unread: 1, recipes: [{ kind: "dish", id: "a", name: "a", through: null }] },
    ]);
  });

  it("refuses an allergen stated twice", async () => {
    await expect(
      service(house()).previewReach(HOUSE_A, FLOUR, [
        { allergen: "gluten", status: "free" },
        { allergen: "gluten", status: "contains" },
      ]),
    ).rejects.toThrow("stated twice");
  });
});
