/**
 * Out, still on the menu (r113 inventory g3): which CURRENT menu lines need a
 * good, matched through the same index recipe-sold-through.ts uses. Direct,
 * drink, dish and component reaches; another house's lines never; an unread
 * group said, never "none"; a mark that has ended is not a mark.
 */
import { NotFoundException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { DishesService } from "../recipes/dishes.service";
import { MenuReachService, mergeReach } from "./menu-reach.service";

const HOUSE = "11111111-1111-1111-1111-111111111111";
const GIN = "99999999-9999-9999-9999-999999999999";
const NOW = new Date("2026-12-07T12:00:00Z");

type Ans = { data: unknown; error: unknown };
const menuRows = [
  { id: "m-gin", menu_id: "menu-1", name: "Hendrick's Gin", category: "Spirits", bottle_price: null, by_glass_price: 12, line_no: 1 },
  { id: "m-negroni", menu_id: "menu-1", name: "Negroni", category: "Cocktails", bottle_price: null, by_glass_price: 14, line_no: 2 },
  { id: "m-salmon", menu_id: "menu-1", name: "Gin-cured salmon", category: "Starters", bottle_price: null, by_glass_price: 16, line_no: 3 },
  { id: "m-spritz", menu_id: "menu-1", name: "Garden Spritz", category: "Cocktails", bottle_price: null, by_glass_price: 11, line_no: 4 },
  { id: "m-other", menu_id: "menu-1", name: "Water", category: "Soft", bottle_price: null, by_glass_price: 2, line_no: 5 },
];

type Owners = Awaited<ReturnType<DishesService["ownersOfItem"]>>;

function harness(over: { owners?: Partial<Owners>; [table: string]: Ans | Partial<Owners> | undefined } = {}) {
  const { owners: ownersOver, ...tables } = over;
  const calls: Array<{ table: string; eq: Array<[string, unknown]>; in?: unknown; select?: string }> = [];
  const answers: Record<string, Ans> = {
    restaurant_inventory: { data: { id: GIN, kind: "spirit", display_name: "Hendrick's Gin", master_wine_id: null }, error: null },
    restaurant_menus: { data: [{ id: "menu-1" }], error: null },
    "menu_items:lines": { data: menuRows, error: null },
    "menu_items:linked": { data: [{ id: "m-gin" }, { id: "m-old-menu" }], error: null },
    "menu_items:sold": { data: [{ id: "m-negroni", sold_out_until: "2026-12-08T02:00:00Z" }, { id: "m-gin", sold_out_until: "2026-12-06T02:00:00Z" }], error: null },
    ...(tables as Record<string, Ans>),
  };
  const client = {
    from: (table: string) => {
      const c = { table, eq: [] as Array<[string, unknown]>, in: undefined as unknown, select: undefined as string | undefined };
      calls.push(c);
      const key = () =>
        table !== "menu_items" ? table : c.select === "id" ? "menu_items:linked" : c.select === "id, sold_out_until" ? "menu_items:sold" : "menu_items:lines";
      const done = () => Promise.resolve(answers[key()] ?? { data: [], error: null });
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: (s: string) => ((c.select = s), q),
        eq: (k: string, v: unknown) => (c.eq.push([k, v]), q),
        neq: () => q,
        gt: () => q,
        order: () => q,
        in: (_k: string, v: unknown) => ((c.in = v), q),
        limit: () => done(),
        range: () => done(),
        maybeSingle: () => done(),
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => done().then(res, rej),
      });
      return q;
    },
  };
  const owners = {
    drinks: [{ id: "c-negroni", names: ["Negroni"] }],
    dishes: [{ id: "d-salmon", names: ["Gin-cured salmon"] }],
    through: [
      {
        componentId: "k-cordial",
        componentName: "Gin cordial",
        level: 1,
        owners: [{ kind: "cocktail", id: "c-spritz", name: "Garden Spritz" }],
      },
    ],
    ...ownersOver,
  };
  const dishes = { ownersOfItem: jest.fn(async () => owners) } as unknown as DishesService;
  const svc = new MenuReachService({ supabase: client } as unknown as DatabaseService, dishes);
  return { svc, calls, dishes };
}

describe("menu reach: the current lines that need a good", () => {
  it("finds the line linked to the good, a drink and a dish whose recipe uses it, and one through a made component", async () => {
    const { svc } = harness();
    const r = await svc.reach(HOUSE, GIN, NOW);
    expect(r.lines.map((l) => [l.menuItemId, l.via, l.throughName])).toEqual([
      ["m-gin", "itself", null],
      ["m-negroni", "drink", "Negroni"],
      ["m-salmon", "dish", "Gin-cured salmon"],
      ["m-spritz", "component", "Garden Spritz (through Gin cordial)"],
    ]);
    expect(r.unread).toEqual([]);
  });

  it("a linked line on a menu that is not current is left out", async () => {
    const { svc } = harness();
    const r = await svc.reach(HOUSE, GIN, NOW);
    expect(r.lines.map((l) => l.menuItemId)).not.toContain("m-old-menu");
  });

  it("says each line's live sold-out mark; a mark that has ended is no mark", async () => {
    const { svc } = harness();
    const r = await svc.reach(HOUSE, GIN, NOW);
    expect(r.lines.find((l) => l.menuItemId === "m-negroni")?.soldOutUntil).toBe("2026-12-08T02:00:00Z");
    expect(r.lines.find((l) => l.menuItemId === "m-gin")?.soldOutUntil).toBeNull();
  });

  it("reads only this house: every menu_items read carries the restaurant filter, and another house's good is a 404", async () => {
    const { svc, calls, dishes } = harness();
    await svc.reach(HOUSE, GIN, NOW);
    const items = calls.filter((c) => c.table === "menu_items" || c.table === "restaurant_menus");
    expect(items.length).toBeGreaterThanOrEqual(4);
    for (const c of items) expect(c.eq).toContainEqual(["restaurant_id", HOUSE]);
    expect(dishes.ownersOfItem).toHaveBeenCalledWith(HOUSE, GIN);

    const other = harness({ restaurant_inventory: { data: null, error: null } });
    await expect(other.svc.reach(HOUSE, GIN, NOW)).rejects.toBeInstanceOf(NotFoundException);
    expect(other.dishes.ownersOfItem).not.toHaveBeenCalled();
  });

  it("an unread group is said, never 'none', and the groups that were read still answer", async () => {
    const { svc } = harness({ owners: { drinks: null, through: null } });
    const r = await svc.reach(HOUSE, GIN, NOW);
    expect(r.readable.drink).toBe(false);
    expect(r.readable.component).toBe(false);
    expect(r.unread).toEqual([
      "Which drinks use this good could not be read.",
      "Which recipes draw this good through something the house makes could not be read.",
    ]);
    expect(r.lines.map((l) => l.via)).toEqual(["itself", "dish"]);

    const linkFail = harness({ "menu_items:linked": { data: null, error: { message: "down" } } });
    const r2 = await linkFail.svc.reach(HOUSE, GIN, NOW);
    expect(r2.readable.itself).toBe(false);
    expect(r2.unread).toContain("The menu lines linked to this good could not be read.");

    const soldFail = harness({ "menu_items:sold": { data: null, error: { message: "down" } } });
    const r3 = await soldFail.svc.reach(HOUSE, GIN, NOW);
    expect(r3.readable.soldOut).toBe(false);
  });

  it("no current menu: no lines, and nothing else is read", async () => {
    const { svc, dishes } = harness({ restaurant_menus: { data: [], error: null } });
    const r = await svc.reach(HOUSE, GIN, NOW);
    expect(r).toMatchObject({ currentMenus: 0, lines: [] });
    expect(dishes.ownersOfItem).not.toHaveBeenCalled();
  });

  it("a dish is matched to the kitchen's line of its name, a drink to the bar's (menuHits' side)", async () => {
    const twin = { id: "m-salmon-bar", menu_id: "menu-1", name: "Gin-cured salmon", category: "Cocktails", bottle_price: null, by_glass_price: 9, line_no: 6 };
    const { svc } = harness({ "menu_items:lines": { data: [...menuRows, twin], error: null } });
    const r = await svc.reach(HOUSE, GIN, NOW);
    expect(r.lines.filter((l) => l.via === "dish").map((l) => l.menuItemId)).toEqual(["m-salmon"]);
  });

  it("a drink off the menu does not reach a same-named kitchen line: the press must not mark the Margarita pizza", async () => {
    const pizza = { id: "m-margarita-pizza", menu_id: "menu-1", name: "Margarita", category: "Starters", bottle_price: null, by_glass_price: 15, line_no: 6 };
    const { svc } = harness({ "menu_items:lines": { data: [...menuRows, pizza], error: null }, owners: { drinks: [{ id: "c-marg", names: ["Margarita"] }], dishes: [], through: [] } });
    const r = await svc.reach(HOUSE, GIN, NOW);
    expect(r.lines.map((l) => l.menuItemId)).not.toContain("m-margarita-pizza");
    expect(r.lines.filter((l) => l.via === "drink")).toEqual([]);
  });

  it("a line reached twice is listed once, by its most direct way", () => {
    const m = mergeReach([
      { menuItemId: "x", name: "Negroni", via: "component", throughName: "Negroni (through Cordial)" },
      { menuItemId: "x", name: "Negroni", via: "drink", throughName: "Negroni" },
    ]);
    expect(m).toEqual([{ menuItemId: "x", name: "Negroni", via: "drink", throughName: "Negroni" }]);
  });
});

describe("DishesService.ownersOfItem: each group on its own; a 404 is not an unread group", () => {
  function dishesWith(names: Ans, uses: (owner: string) => Promise<{ ownerIds: string[] }>, through: () => Promise<unknown>) {
    const eqs: Array<[string, unknown]> = [];
    const client = {
      from: () => {
        const q: Record<string, unknown> = {};
        Object.assign(q, {
          select: () => q,
          eq: (k: string, v: unknown) => (eqs.push([k, v]), q),
          is: () => q,
          in: () => q,
          order: () => q,
          range: () => Promise.resolve(names),
        });
        return q;
      },
    };
    const s = new DishesService({ getClient: () => client } as unknown as DatabaseService, {} as never);
    (s as unknown as { currentUses: unknown }).currentUses = jest.fn((_r: string, _i: string, owner: string) => uses(owner));
    (s as unknown as { componentUsesOfItem: unknown }).componentUsesOfItem = jest.fn(through);
    return { s, eqs };
  }

  it("names the owners from this house, display name first", async () => {
    const { s, eqs } = dishesWith(
      { data: [{ id: "c1", name: "negroni", display_name: "Negroni" }], error: null },
      async () => ({ ownerIds: ["c1"] }),
      async () => [],
    );
    const o = await s.ownersOfItem(HOUSE, GIN);
    expect(o.drinks).toEqual([{ id: "c1", names: ["Negroni", "negroni"] }]);
    expect(o.through).toEqual([]);
    expect(eqs).toContainEqual(["restaurant_id", HOUSE]);
  });

  it("a failed group is null; another house's good is a 404, never an unread group", async () => {
    const failed = dishesWith({ data: [], error: null }, async (owner) => {
      if (owner === "cocktail") throw new Error("down");
      return { ownerIds: [] };
    }, async () => {
      throw new Error("down");
    });
    const o = await failed.s.ownersOfItem(HOUSE, GIN);
    expect(o).toEqual({ dishes: [], drinks: null, through: null });

    const other = dishesWith({ data: [], error: null }, async () => {
      throw new NotFoundException("This item is not on this house's shelf.");
    }, async () => []);
    await expect(other.s.ownersOfItem(HOUSE, GIN)).rejects.toBeInstanceOf(NotFoundException);
  });
});
