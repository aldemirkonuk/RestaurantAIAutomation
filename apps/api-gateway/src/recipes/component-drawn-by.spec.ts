/**
 * Drawn by (r111 inventory g2): a component's sheet says which current
 * recipes draw it, and a drawn component is not removed. Pins: a 2-level
 * chain carries the amount per serve (or per batch for a component); an
 * A>B>A loop answers `cycle`; a drawer whose current version no longer draws
 * it is not listed; another house's rows never are; the line read pages past
 * 1000; remove is a 409 that names the drawers, and an undrawn dish goes.
 */
import { ConflictException } from "@nestjs/common";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { drawnByOf, drawnRefusal, type DrawnGraph } from "./component-drawn-by";
import { fakeDb, HOUSE_A, HOUSE_B, type Row } from "./dishes.testing";

const SYRUP = "d1000000-0000-4000-8000-000000000001";
const BATCH = "d1000000-0000-4000-8000-000000000002";
const PLATE = "d1000000-0000-4000-8000-000000000003";
const OLDIE = "d1000000-0000-4000-8000-000000000004";
const LONE = "d1000000-0000-4000-8000-000000000005";
const B_DISH = "d1000000-0000-4000-8000-0000000000b1";
const MARTINI = "c1000000-0000-4000-8000-000000000001";
const V = (n: number) => `e1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const dish = (id: string, name: string, house = HOUSE_A, yieldMl10: number | null = null) => ({
  id, restaurant_id: house, name, deleted_at: null, yield_qty_base: yieldMl10, yield_base_unit: yieldMl10 === null ? null : "ml10",
});
const draws = (id: string, version: string, component: string, qtyMl10: number, house = HOUSE_A) => ({
  id, version_id: version, restaurant_id: house, component_dish_id: component, inventory_id: null, qty_base: qtyMl10, base_unit: "ml10",
});

function house(): Record<string, Row[]> {
  return {
    dishes: [
      dish(SYRUP, "Simple syrup", HOUSE_A, 100_000),
      dish(BATCH, "Walk batch", HOUSE_A, 200_000),
      dish(PLATE, "Bread plate"),
      dish(OLDIE, "Old punch"),
      dish(LONE, "Lone sauce", HOUSE_A, 50_000),
      dish(B_DISH, "B-SECRET cake", HOUSE_B),
    ],
    cocktails: [{ id: MARTINI, restaurant_id: HOUSE_A, name: "walk martini", display_name: "Walk Martini", deleted_at: null }],
    recipe_current_dish: [
      { dish_id: BATCH, version_id: V(1), restaurant_id: HOUSE_A },
      { dish_id: PLATE, version_id: V(2), restaurant_id: HOUSE_A },
      { dish_id: OLDIE, version_id: V(4), restaurant_id: HOUSE_A },
      { dish_id: B_DISH, version_id: V(9), restaurant_id: HOUSE_B },
    ],
    recipe_current: [{ cocktail_id: MARTINI, version_id: V(5), restaurant_id: HOUSE_A }],
    recipe_versions: [
      { id: V(1), restaurant_id: HOUSE_A, yield_serves: 10 },
      { id: V(2), restaurant_id: HOUSE_A, yield_serves: 2 },
      { id: V(3), restaurant_id: HOUSE_A, yield_serves: 1 },
      { id: V(4), restaurant_id: HOUSE_A, yield_serves: 1 },
      { id: V(5), restaurant_id: HOUSE_A, yield_serves: 1 },
      { id: V(9), restaurant_id: HOUSE_B, yield_serves: 1 },
    ],
    recipe_lines: [
      draws("x1", V(1), SYRUP, 30_000), // Walk batch: 300 ml of syrup a batch
      draws("x2", V(2), SYRUP, 5_000), // Bread plate: 50 ml for 2 plates
      draws("x3", V(3), SYRUP, 9_999), // Old punch's OLD version: not what it is made with now
      draws("x5", V(5), BATCH, 6_000), // Walk Martini: 60 ml of the batch a serve
      draws("x9", V(9), SYRUP, 1_000, HOUSE_B), // another house's row naming this id
    ],
  };
}

function services(rows: Record<string, Row[]>) {
  const { db } = fakeDb(rows);
  return new DishesService(db, new RecipesService(db));
}

describe("drawn by: who draws a house-made component", () => {
  it("lists a 2-level chain, per serve for a dish or drink and per batch for a component", async () => {
    const out = await services(house()).drawnBy(HOUSE_A, SYRUP);
    expect(out.cycle).toBe(false);
    expect(out.drawers).toEqual([
      { kind: "dish", id: PLATE, name: "Bread plate", level: 1, through: null, amount: 2500, unit: "ml10", per: "serve", why: null },
      { kind: "dish", id: BATCH, name: "Walk batch", level: 1, through: null, amount: 30000, unit: "ml10", per: "batch", why: null },
      // 60 ml of a 2,000 ml batch that holds 300 ml of syrup: 9 ml a serve.
      { kind: "cocktail", id: MARTINI, name: "Walk Martini", level: 2, through: "Walk batch", amount: 900, unit: "ml10", per: "serve", why: null },
    ]);
  });

  it("never lists a drawer that drew it only on an older version, nor another house's rows", async () => {
    const names = (await services(house()).drawnBy(HOUSE_A, SYRUP)).drawers.map((d) => d.name);
    expect(names).not.toContain("Old punch");
    expect(names.join(" ")).not.toMatch(/B-SECRET/);
  });

  it("an A>B>A loop answers cycle and walks each once", async () => {
    const rows = house();
    const A = SYRUP;
    const B = LONE;
    rows.recipe_current_dish.push({ dish_id: A, version_id: V(6), restaurant_id: HOUSE_A }, { dish_id: B, version_id: V(7), restaurant_id: HOUSE_A });
    rows.recipe_versions.push({ id: V(6), restaurant_id: HOUSE_A, yield_serves: 1 }, { id: V(7), restaurant_id: HOUSE_A, yield_serves: 1 });
    rows.recipe_lines = [draws("y1", V(7), A, 1_000), draws("y2", V(6), B, 2_000)];
    const out = await services(rows).drawnBy(HOUSE_A, A);
    expect(out.cycle).toBe(true);
    expect(out.drawers.map((d) => d.name)).toEqual(["Lone sauce"]);
  });

  it("reads every drawing line past the 1000-row page", async () => {
    const rows = house();
    rows.recipe_lines = Array.from({ length: 1001 }, (_, i) => draws(`p${String(i).padStart(5, "0")}`, V(2), SYRUP, 10));
    const out = await services(rows).drawnBy(HOUSE_A, SYRUP);
    // 1,001 lines of 1 ml for 2 plates: 500.5 ml a plate (10,010 / 2 in ml10).
    expect(out.drawers).toEqual([expect.objectContaining({ name: "Bread plate", amount: 5005, per: "serve" })]);
  });

  it("another house cannot read this house's component", async () => {
    await expect(services(house()).drawnBy(HOUSE_B, SYRUP)).rejects.toThrow();
  });
});

describe("removing a component a current recipe draws", () => {
  it("is refused with a 409 that names the drawers, and the dish stays", async () => {
    const rows = house();
    const err = await services(rows).removeDish(HOUSE_A, SYRUP).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe("Bread plate and Walk batch draw this; take it out of them first. Nothing was removed.");
    expect(rows.dishes.find((d) => d.id === SYRUP)!.deleted_at).toBeNull();
  });

  it("a component nothing current draws is removed", async () => {
    const rows = house();
    await expect(services(rows).removeDish(HOUSE_A, LONE)).resolves.toEqual({ id: LONE, name: "Lone sauce", removed: true });
    expect(rows.dishes.find((d) => d.id === LONE)!.deleted_at).toEqual(expect.any(String));
  });

  it("names up to three, then says how many more", () => {
    expect(drawnRefusal(["Walk Martini"])).toBe("Walk Martini draws this; take it out of it first. Nothing was removed.");
    expect(drawnRefusal(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more draw this; take it out of them first. Nothing was removed.");
  });

  describe("a drawer reached two ways draws both shares in one serve", () => {
    const line = (version_id: string, qty: number, component: string) => ({ version_id, qty_base: qty, base_unit: "ml10", component_dish_id: component });
    const base = (): DrawnGraph => ({
      target: "syrup",
      drawing: new Map(),
      ownerOf: new Map(),
      dishes: new Map(),
      drinks: new Map([["negroni", "Negroni"]]),
      serves: new Map([["vN", 1]]),
    });

    it("direct syrup (level 1) plus syrup inside a mix (level 2) adds up: 300 + 200/1000 x 500 = 400", () => {
      const g = base();
      g.dishes.set("mix", { name: "Mix", yieldQtyBase: 1000, yieldBaseUnit: "ml10" });
      g.drawing.set("syrup", [line("vN", 300, "syrup"), line("vMix", 500, "syrup")]);
      g.drawing.set("mix", [line("vN", 200, "mix")]);
      g.ownerOf.set("vN", { kind: "cocktail", id: "negroni" });
      g.ownerOf.set("vMix", { kind: "dish", id: "mix" });
      const out = drawnByOf(g);
      expect(out.drawers.find((d) => d.name === "Negroni")).toEqual(
        expect.objectContaining({ level: 1, through: null, amount: 400, unit: "ml10", per: "serve" }),
      );
      expect(out.drawers.map((d) => d.name)).toEqual(["Mix", "Negroni"]);
    });

    it("a revisited batch carries its second way on: the drink above it adds that share too", () => {
      const g = base();
      g.dishes.set("mix2", { name: "Mix2", yieldQtyBase: 1000, yieldBaseUnit: "ml10" });
      g.dishes.set("mix3", { name: "Mix3", yieldQtyBase: 1000, yieldBaseUnit: "ml10" });
      g.drawing.set("syrup", [line("vMix2", 500, "syrup"), line("vMix3", 100, "syrup")]);
      g.drawing.set("mix2", [line("vMix3", 200, "mix2")]);
      g.drawing.set("mix3", [line("vN", 300, "mix3")]);
      g.ownerOf.set("vMix2", { kind: "dish", id: "mix2" });
      g.ownerOf.set("vMix3", { kind: "dish", id: "mix3" });
      g.ownerOf.set("vN", { kind: "cocktail", id: "negroni" });
      const out = drawnByOf(g);
      // Mix3 holds 100 + 200/1000 x 500 = 200 syrup a batch; the Negroni takes 300/1000 of it = 60.
      expect(out.drawers.find((d) => d.name === "Mix3")).toEqual(expect.objectContaining({ level: 1, amount: 200, per: "batch" }));
      expect(out.drawers.find((d) => d.name === "Negroni")).toEqual(expect.objectContaining({ level: 2, through: "Mix3", amount: 60 }));
    });
  });
});
