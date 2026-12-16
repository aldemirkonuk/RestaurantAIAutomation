/**
 * The menu-class card (DD-r114-52 / DD-r115-37). Part 1 is the pure rule on a
 * worked six-drink house; part 2 is DishesService.drinkMenuClass over the fake
 * two-house client (house scope, the 1,000-row cap, refusals); part 3 is the
 * route: owner and manager pass the real RolesGuard, staff does not.
 */
import "reflect-metadata";
import { Reflector } from "@nestjs/core";
import { RolesGuard } from "../auth/guards/roles.guard";
import { DishesController } from "./dishes.controller";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { HOUSE_A, HOUSE_B, fakeDb, type Row } from "./dishes.testing";
import { classifyMenu, priceForShare, type ListTax, type MenuDrink } from "./menu-class";

const WINDOW = { from: "2026-11-12", to: "2026-12-11", zone: "Europe/Istanbul" };
const drink = (id: string, price: number | null, costExact: number | null, atTill = true): MenuDrink => ({ cocktailId: id, name: id, price, costExact, atTill });
const sold = (m: Record<string, number>) => new Map(Object.entries(m).map(([k, v]) => [k, { sold: v, unread: 0 }]));
const UNSET: ListTax = { basis: "unset" };
const classOf = (out: ReturnType<typeof classifyMenu>, id: string) => {
  if (!out.readable) throw new Error(out.reason);
  return out.rows.find((r) => r.cocktailId === id)!;
};

// Six till drinks, 100 sold. Line: 0.70 / 6 of 100 = 11.67 sold. Margin line: (9*40 + 4*30 + 12*5 + 2*5 + 7*20) / 100 = 6.90.
const SIX = [drink("A", 12, 3), drink("B", 10, 6), drink("C", 14, 2), drink("D", 8, 6), drink("E", 11, 4), drink("F", 9, null)];
const SIX_SOLD = sold({ A: 40, B: 30, C: 5, D: 5, E: 20, F: 0 });

describe("menu class: the Kasavana-Smith rule on the house's own 30 days", () => {
  it("classes the worked house: Star, Plowhorse, Puzzle, Dog, and 'not classed' for an unknown cost", () => {
    const out = classifyMenu({ drinks: SIX, sold: SIX_SOLD, tax: UNSET, window: WINDOW });
    expect(out.readable).toBe(true);
    if (!out.readable) return;
    expect([out.drinks, out.sold, out.popularAt, out.marginAt]).toEqual([6, 100, 0.1167, 6.9]);
    expect(Object.fromEntries(out.rows.map((r) => [r.cocktailId, r.cls]))).toEqual({ A: "star", B: "plowhorse", C: "puzzle", D: "dog", E: "star", F: null });
    expect(classOf(out, "F").notClassed).toBe("Not classed: its cost is not complete.");
    expect(classOf(out, "E").margin).toBe(7);
    expect(out.taxSaid).toMatch(/whether that price includes tax is not recorded/);
  });

  it("popular is sold/S >= 0.70 x 1/N exactly: 14 of 100 across 5 drinks is popular, 13 is not", () => {
    const five = [drink("P", 10, 5), drink("Q", 10, 5), drink("R", 10, 5), drink("S", 10, 5), drink("T", 10, 5)];
    const at = classifyMenu({ drinks: five, sold: sold({ P: 14, Q: 13, R: 33, S: 20, T: 20 }), tax: UNSET, window: WINDOW });
    expect([classOf(at, "P").popular, classOf(at, "Q").popular]).toEqual([true, false]);
  });

  it("the margin line is sales-weighted, not a plain mean of the drinks", () => {
    // Plain mean (9+4+12+2+7)/5 = 6.80 would make E (7) a Star either way; move E to 6.85: weighted 6.87 -> Plowhorse, plain 6.77 -> Star.
    const drinks = SIX.map((d) => (d.cocktailId === "E" ? drink("E", 10.85, 4) : d));
    const out = classifyMenu({ drinks, sold: SIX_SOLD, tax: UNSET, window: WINDOW });
    expect(classOf(out, "E").cls).toBe("plowhorse");
  });

  it("a drink whose voids outran its sales is not classed and takes nothing from the others' share", () => {
    const out = classifyMenu({ drinks: SIX, sold: sold({ A: 40, B: 30, C: 5, D: 5, E: 20, F: -2 }), tax: UNSET, window: WINDOW });
    if (!out.readable) throw new Error(out.reason);
    expect(out.sold).toBe(100);
    expect(classOf(out, "F")).toMatchObject({ cls: null, share: 0, popular: false, notClassed: "More were voided than sold in the last 30 days." });
  });

  it("a drink with a till line that could not be read is not classed, whatever was read of it (r115 review)", () => {
    const five = ["a", "b", "c", "d", "e"].map((n) => drink(n, 12, 3));
    const counts = sold({ a: 50, b: 40, c: 30, d: 20 }).set("e", { sold: 0, unread: 45 });
    const none = classifyMenu({ drinks: five, sold: counts, tax: UNSET, window: WINDOW });
    expect(classOf(none, "e")).toMatchObject({ sold: 0, cls: null, notClassed: "Not classed: some of its till lines could not be read." });
    expect(classOf(none, "a").cls).toBe("star");
    // A popular count with one line missing is not whole either, and so are voids past sales.
    for (const part of [50, -2]) {
      const some = classifyMenu({ drinks: five, sold: new Map(counts).set("e", { sold: part, unread: 1 }), tax: UNSET, window: WINDOW });
      expect(classOf(some, "e")).toMatchObject({ cls: null, notClassed: "Not classed: some of its till lines could not be read." });
    }
  });

  it("a drink with no till button is not in the population N", () => {
    const out = classifyMenu({ drinks: [...SIX, drink("OFF", 10, 1, false)], sold: sold({ A: 40, B: 30, C: 5, D: 5, E: 20, F: 0, OFF: 50 }), tax: UNSET, window: WINDOW });
    if (!out.readable) throw new Error(out.reason);
    expect(out.drinks).toBe(6);
    expect(out.rows.map((r) => r.cocktailId)).not.toContain("OFF");
  });

  it("refuses in words: fewer than 5 till drinks, nothing sold, no known margin sold", () => {
    const four = SIX.slice(0, 4);
    expect(classifyMenu({ drinks: four, sold: SIX_SOLD, tax: UNSET, window: WINDOW })).toEqual({
      readable: false,
      reason: "Only 4 drinks are sold through the till; a class needs at least 5 to compare.",
    });
    expect(classifyMenu({ drinks: SIX, sold: sold({}), tax: UNSET, window: WINDOW })).toMatchObject({ readable: false, reason: expect.stringMatching(/None of your 6 till drinks sold/) });
    const noCost = SIX.map((d) => ({ ...d, costExact: null }));
    expect(classifyMenu({ drinks: noCost, sold: SIX_SOLD, tax: UNSET, window: WINDOW })).toMatchObject({ readable: false, reason: expect.stringMatching(/no margin to class against/) });
  });

  it("price before tax: a tax-inclusive list with no rate refuses; with a rate the tax comes out; an unread basis refuses", () => {
    expect(classifyMenu({ drinks: SIX, sold: SIX_SOLD, tax: { basis: "prices_include_tax", ratePct: null }, window: WINDOW })).toMatchObject({
      readable: false,
      reason: expect.stringMatching(/list prices include tax and no tax rate/),
    });
    expect(classifyMenu({ drinks: SIX, sold: SIX_SOLD, tax: { basis: "unread" }, window: WINDOW })).toMatchObject({ readable: false });
    expect(priceForShare(12.5, { basis: "prices_include_tax", ratePct: 25 })).toEqual({ price: 10 });
    const out = classifyMenu({ drinks: SIX, sold: SIX_SOLD, tax: { basis: "prices_include_tax", ratePct: 25 }, window: WINDOW });
    expect(classOf(out, "A").margin).toBe(6.6); // 12 / 1.25 - 3
  });
});

// ---- part 2: the service over the fake client --------------------------------------------------

const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function house(opts: { taxBasis?: string | null; timezone?: string | null; buttons?: number } = {}) {
  const cocktails: Row[] = [1, 2, 3, 4, 5, 6].map((n) => ({ id: id(n), restaurant_id: HOUSE_A, name: `Drink ${n}`, display_name: null, price: 10, deleted_at: null }));
  cocktails.push({ id: id(7), restaurant_id: HOUSE_A, name: "Retired", display_name: null, price: 10, deleted_at: "2026-10-01" });
  cocktails.push({ id: id(9), restaurant_id: HOUSE_B, name: "B-ONLY", display_name: null, price: 99, deleted_at: null });
  // 1,200 buttons for drink 1 first, so a read that is not paged never meets drinks 2-6.
  const pos_item_mappings: Row[] = [];
  for (let i = 0; i < (opts.buttons ?? 1200); i++) pos_item_mappings.push({ id: `a${String(i).padStart(6, "0")}`, restaurant_id: HOUSE_A, cocktail_id: id(1) });
  for (const n of [2, 3, 4, 5, 6, 7]) pos_item_mappings.push({ id: `b${n}`, restaurant_id: HOUSE_A, cocktail_id: id(n) });
  pos_item_mappings.push({ id: "c9", restaurant_id: HOUSE_B, cocktail_id: id(9) });
  // A stray house-A button stamped with house B's drink: only the drink read's own house filter keeps it out.
  pos_item_mappings.push({ id: "c8", restaurant_id: HOUSE_A, cocktail_id: id(9) });
  pos_item_mappings.push({ id: "d0", restaurant_id: HOUSE_A, cocktail_id: null });
  const restaurants = [
    { id: HOUSE_A, timezone: opts.timezone === undefined ? "Europe/Istanbul" : opts.timezone, tax_basis: opts.taxBasis ?? null },
    { id: HOUSE_B, timezone: "UTC", tax_basis: null },
  ];
  return { cocktails, pos_item_mappings, restaurants };
}

// The database's own netting: drink 1 sold 12 then a void of 2 on its own day; drink 2's comps are not sold.
const SALES = {
  [id(1)]: { "2026-12-01": [12, 0, 0], "2026-12-02": [-2, 0, 0] },
  [id(2)]: { "2026-12-01": [3, 9, 1] },
  [id(3)]: { "2026-12-03": [20, 0, 0] },
  [id(4)]: { "2026-12-03": [20, 0, 0] },
  [id(5)]: { "2026-12-03": [20, 0, 0] },
  [id(6)]: { "2026-12-03": [27, 0, 0] },
  [id(7)]: { "2026-12-03": [500, 0, 0] },
};

function service(rows: Record<string, Row[]>, opts: { salesError?: boolean; costsUnread?: boolean } = {}) {
  const fake = fakeDb(rows, {
    rpc: (name) => (name === "recipe_sales_by_day" ? (opts.salesError ? { error: { message: "boom" } } : { data: SALES }) : {}),
  });
  const dishes = new DishesService(fake.db, new RecipesService(fake.db));
  jest.spyOn(dishes, "figures").mockImplementation(async (_r, ids, _m, _s, _o, o) => {
    if (opts.costsUnread) o?.pricingUnread?.();
    return new Map(
      ids.map((i) => [i, { versionId: "v", yieldServes: 1, lineCount: 1, cost: opts.costsUnread ? null : { perServe: 4, perServeExact: Number(i.slice(-1)), priced: 1, of: 1, complete: true, partial: 0 } }]),
    ) as never;
  });
  return { dishes, ...fake };
}
const NOW = new Date("2026-12-11T12:00:00Z");

describe("menu class: DishesService.drinkMenuClass reads this house only, every page", () => {
  afterEach(() => jest.restoreAllMocks());

  it("classes the house's live till drinks from the Sold card's read, nets voids there, leaves comps out", async () => {
    const { dishes, rpcCalls } = service(house());
    const out = await dishes.drinkMenuClass(HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    expect(rpcCalls[0]).toEqual({ name: "recipe_sales_by_day", args: { p_restaurant: HOUSE_A, p_zone: "Europe/Istanbul", p_from: "2026-11-12", p_to: "2026-12-11" } });
    expect(out.drinks).toBe(6); // the retired drink and house B's are not in N, though both have buttons
    expect(out.sold).toBe(100); // 10 + 3 + 20 + 20 + 20 + 27
    const byId = Object.fromEntries(out.rows.map((r) => [r.cocktailId, r]));
    expect(byId[id(1)].sold).toBe(10);
    expect(byId[id(2)].sold).toBe(3);
    expect(out.unreadLines).toBe(1);
    expect(out.rows.map((r) => r.name)).not.toContain("B-ONLY");
  });

  it("a drink whose only buttons sit past the first 1,000 rows is still at the till", async () => {
    const { dishes } = service(house({ buttons: 1200 }));
    const out = await dishes.drinkMenuClass(HOUSE_A, NOW);
    if (!out.readable) throw new Error(out.reason);
    expect(out.rows.map((r) => r.cocktailId).sort()).toEqual([1, 2, 3, 4, 5, 6].map(id));
  });

  it("refuses, never classes, on: no zone, a failed sales read, unread costs, a tax-inclusive list", async () => {
    expect(await service(house({ timezone: null })).dishes.drinkMenuClass(HOUSE_A, NOW)).toMatchObject({ readable: false, reason: expect.stringMatching(/no time zone set/) });
    expect(await service(house(), { salesError: true }).dishes.drinkMenuClass(HOUSE_A, NOW)).toMatchObject({ readable: false, reason: expect.stringMatching(/till's sales could not be read/) });
    expect(await service(house(), { costsUnread: true }).dishes.drinkMenuClass(HOUSE_A, NOW)).toMatchObject({ readable: false, reason: expect.stringMatching(/costs could not be read/) });
    expect(await service(house({ taxBasis: "prices_include_tax" })).dishes.drinkMenuClass(HOUSE_A, NOW)).toMatchObject({ readable: false, reason: expect.stringMatching(/include tax/) });
  });
});

// ---- part 3: the route ---------------------------------------------------------------------------

describe("menu class: owner and manager only (real RolesGuard)", () => {
  const ctx = (role: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
      getHandler: () => DishesController.prototype.drinkMenuClass,
      getClass: () => DishesController,
    }) as never;
  it.each([["owner", true], ["manager", true], ["staff", false]])("%s -> %s", (role, ok) => {
    expect(new RolesGuard(new Reflector()).canActivate(ctx(role))).toBe(ok);
  });
});
