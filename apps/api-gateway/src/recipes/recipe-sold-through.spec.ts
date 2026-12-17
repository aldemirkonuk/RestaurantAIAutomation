import { NotFoundException } from "@nestjs/common";
import { DishesService } from "./dishes.service";
import { RecipesService } from "./recipes.service";
import { menuIndex, menuPriceFor } from "./menu-price-match";
import { readSoldThrough } from "./recipe-sold-through";
import { HOUSE_A, HOUSE_B, TART, SOUP, B_DISH, fakeDb, twoHouses, type Row } from "./dishes.testing";

/**
 * r112 inventory g1: a recipe's sheet says where it is sold. Through the real
 * reads over a fake that applies the house filter and PostgREST's 1,000-row cap.
 */

const GT = "c0000000-0000-4000-8000-0000000000a1";
const SOUR = "c0000000-0000-4000-8000-0000000000a2";
const MARG_DRINK = "c0000000-0000-4000-8000-0000000000a3";
const NEGRONI = "c0000000-0000-4000-8000-0000000000a4";
const B_DRINK = "c0000000-0000-4000-8000-0000000000b1";
const SYRUP = "d0000000-0000-4000-8000-0000000000a9";
const MENU_NOW = "a0000000-0000-4000-8000-000000000001";
const MENU_BAR = "a0000000-0000-4000-8000-000000000002";
const MENU_OLD = "a0000000-0000-4000-8000-000000000003";
const MENU_B = "a0000000-0000-4000-8000-000000000009";

let n = 0;
const mline = (menu: string, house: string, name: string, category: string | null, bottle: number | null, glass: number | null = null, extra: Row = {}): Row => ({
  id: `b0000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  menu_id: menu, restaurant_id: house, name, category, bottle_price: bottle, by_glass_price: glass, status: "approved", ...extra,
});
const mapping = (i: number, house: string, cocktail: string | null, extra: Row = {}): Row => ({
  id: `90000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  restaurant_id: house, cocktail_id: cocktail, inventory_id: null, source: "square", item_name: `Button ${i}`, category: "Bar", sale_unit: "serve", ...extra,
});

function rows(): Record<string, Row[]> {
  n = 0;
  const r = twoHouses();
  r.dishes.push(
    { id: "d0000000-0000-4000-8000-0000000000c1", restaurant_id: HOUSE_A, name: "Margarita", price: 14, deleted_at: null },
    { id: SYRUP, restaurant_id: HOUSE_A, name: "Honey syrup", price: null, deleted_at: null, yield_qty_base: 7000, yield_base_unit: "ml10" },
  );
  r.cocktails = [
    { id: GT, restaurant_id: HOUSE_A, name: "gt", display_name: "House G&T", price: 12, deleted_at: null },
    { id: SOUR, restaurant_id: HOUSE_A, name: "Gin Sour", display_name: null, price: 10, deleted_at: null },
    { id: MARG_DRINK, restaurant_id: HOUSE_A, name: "Margarita", display_name: null, price: 12, deleted_at: null },
    { id: NEGRONI, restaurant_id: HOUSE_A, name: "Negroni", display_name: null, price: 13, deleted_at: null },
    { id: B_DRINK, restaurant_id: HOUSE_B, name: "Gin Sour", display_name: null, price: 777, deleted_at: null },
  ];
  r.restaurant_menus = [
    { id: MENU_NOW, restaurant_id: HOUSE_A, status: "active", name: "Dinner" },
    { id: MENU_BAR, restaurant_id: HOUSE_A, status: "active", name: "Bar card" },
    { id: MENU_OLD, restaurant_id: HOUSE_A, status: "archived", name: "Summer 2025" },
    { id: MENU_B, restaurant_id: HOUSE_B, status: "active", name: "B-SECRET menu" },
  ];
  r.menu_items = [
    mline(MENU_NOW, HOUSE_A, "LEMON  TART", "Desserts", 9),
    mline(MENU_NOW, HOUSE_A, "Margarita", "Food", 14),
    mline(MENU_NOW, HOUSE_A, "Margarita", "Cocktails", null, 11),
    mline(MENU_NOW, HOUSE_A, "House G&T", "Cocktails", 12, 9),
    mline(MENU_NOW, HOUSE_A, "Gin Sour", "Cocktails", null, 10),
    mline(MENU_BAR, HOUSE_A, "gin sour", "Classics", null, 11),
    mline(MENU_OLD, HOUSE_A, "Negroni", "Cocktails", 9),
    mline(MENU_NOW, HOUSE_A, "Negroni", "Cocktails", 99, null, { status: "discarded" }),
    mline(MENU_B, HOUSE_B, "Gin Sour", "Cocktails", 777),
  ];
  r.pos_item_mappings = [
    mapping(1, HOUSE_A, SOUR, { item_name: "GIN SOUR" }),
    mapping(2, HOUSE_A, null, { inventory_id: "f0000000-0000-4000-8000-0000000000a1", item_name: "Flour sack" }),
    mapping(3, HOUSE_B, SOUR, { item_name: "B-SECRET sour button" }),
    mapping(4, HOUSE_A, GT, { item_name: "G&T" }),
  ];
  return r;
}

const read = (r: Record<string, Row[]>, kind: "drink" | "dish", id: string, role = "owner") =>
  readSoldThrough(fakeDb(r).db.getClient() as any, HOUSE_A, kind, id, role);

/** A client whose reads of one table fail, every other table read as the fake reads it. */
function failing(r: Record<string, Row[]>, table: string) {
  const client = fakeDb(r).db.getClient() as any;
  return {
    from: (t: string) => {
      if (t !== table) return client.from(t);
      const q: any = new Proxy({}, { get: (_o, k) => (k === "then" ? (ok: any) => ok({ data: null, error: { message: "boom" } }) : () => q) });
      return q;
    },
  };
}

describe("where a recipe is sold (r112 inventory g1)", () => {
  it("lists the current menus' lines by the price column's own match, for every recipe", async () => {
    const r = rows();
    const index = menuIndex(
      r.menu_items.filter((l) => l.restaurant_id === HOUSE_A && l.status !== "discarded" && [MENU_NOW, MENU_BAR].includes(l.menu_id)) as any,
    );
    const subjects: Array<["drink" | "dish", Row]> = [
      ...r.cocktails.filter((c) => c.restaurant_id === HOUSE_A).map((c) => ["drink", c] as ["drink", Row]),
      ...r.dishes.filter((d) => d.restaurant_id === HOUSE_A && !d.deleted_at).map((d) => ["dish", d] as ["dish", Row]),
    ];
    for (const [kind, row] of subjects) {
      const names = kind === "drink" ? [row.display_name, row.name] : [row.name];
      const out = await read(rows(), kind, row.id);
      const priced = menuPriceFor(names, kind, row.price, index);
      if (!out.onMenu.readable) throw new Error("menu unread");
      // Parity: listed iff the price column finds a line; the price is the column's answer.
      expect([row.name, out.onMenu.lines.length > 0]).toEqual([row.name, priced.found !== "none"]);
      expect(out.onMenu.price).toEqual(priced);
    }
  });

  it("names each line's menu and section, the drink's side first", async () => {
    const sour = await read(rows(), "drink", SOUR);
    expect(sour.onMenu).toMatchObject({
      readable: true,
      currentMenus: 2,
      lines: [
        { menuId: MENU_NOW, menuName: "Dinner", section: "Cocktails", lineName: "Gin Sour" },
        { menuId: MENU_BAR, menuName: "Bar card", section: "Classics", lineName: "gin sour" },
      ],
      price: { found: "several", lines: 2 },
    });
    const marg = await read(rows(), "drink", MARG_DRINK);
    expect(marg.onMenu.readable && marg.onMenu.lines.map((l) => l.section)).toEqual(["Cocktails"]);
    // Only on an archived menu, or discarded: not on a current menu.
    const negroni = await read(rows(), "drink", NEGRONI);
    expect(negroni.onMenu).toMatchObject({ readable: true, lines: [], price: { found: "none" } });
  });

  it("reads every till button past the 1,000-row page edge, and only this house's", async () => {
    const r = rows();
    r.pos_item_mappings = [];
    for (let i = 1; i <= 1001; i++) r.pos_item_mappings.push(mapping(i * 2, HOUSE_A, SOUR));
    for (let i = 0; i < 5; i++) r.pos_item_mappings.push(mapping(i * 2 + 1, HOUSE_B, SOUR, { item_name: "B-SECRET" }));
    r.pos_item_mappings.push(mapping(5001, HOUSE_A, GT));
    const out = await read(r, "drink", SOUR);
    if (!out.atTill.readable) throw new Error("till unread");
    expect(out.atTill.lines).toHaveLength(1001);
    expect(new Set(out.atTill.lines.map((l) => l.id)).size).toBe(1001);
    expect(JSON.stringify(out)).not.toContain("B-SECRET");
  });

  it("says a pitcher button's serves per sale and the day it applies from (r115 drinks-g1)", async () => {
    const r = rows();
    r.pos_item_mappings.push(
      mapping(9, HOUSE_A, SOUR, { item_name: "SOUR PITCHER", serves_per_sale: "4", serves_per_sale_set_at: "2026-12-01T09:00:00Z" }),
    );
    const out = await read(r, "drink", SOUR);
    expect(out.atTill.readable && out.atTill.lines.find((l) => l.itemName === "SOUR PITCHER")).toMatchObject({
      servesPerSale: 4,
      servesPerSaleFrom: "2026-12-01T09:00:00Z",
    });
  });

  it("never returns another house's button, menu or recipe", async () => {
    const out = await read(rows(), "drink", SOUR);
    expect(out.atTill).toEqual({
      readable: true,
      lines: [
        {
          id: expect.any(String),
          source: "square",
          itemName: "GIN SOUR",
          category: "Bar",
          saleUnit: "serve",
          // r115 drinks-g1: no serves per sale set means 1, said as null.
          servesPerSale: null,
          servesPerSaleFrom: null,
        },
      ],
    });
    expect(JSON.stringify(out)).not.toMatch(/B-SECRET|777/);
    await expect(read(rows(), "drink", B_DRINK)).rejects.toBeInstanceOf(NotFoundException);
    await expect(read(rows(), "dish", B_DISH)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a failed group read is unread with its reason, never an empty list", async () => {
    const till = await readSoldThrough(failing(rows(), "pos_item_mappings") as any, HOUSE_A, "drink", SOUR, "owner");
    expect(till.atTill).toEqual({ readable: false, reason: expect.stringContaining("The till buttons could not be read") });
    expect(till.onMenu.readable).toBe(true);
    const menu = await readSoldThrough(failing(rows(), "menu_items") as any, HOUSE_A, "drink", SOUR, "owner");
    expect(menu.onMenu).toEqual({ readable: false, reason: expect.any(String) });
    expect(menu.atTill.readable).toBe(true);
    const names = await readSoldThrough(failing(rows(), "restaurant_menus") as any, HOUSE_A, "dish", TART, "owner");
    expect(names.onMenu.readable).toBe(false);
  });

  it("a staff payload carries no price key, and still names the places", async () => {
    for (const role of ["staff", "server", "bartender", null]) {
      const out = await read(rows(), "drink", GT, role as any);
      expect(out.onMenu.readable && out.onMenu.lines.length).toBe(1);
      expect("price" in out.onMenu).toBe(false);
      expect(JSON.stringify(out)).not.toMatch(/"price"|"prices"|"agrees"/);
    }
    const owner = await read(rows(), "drink", GT, "manager");
    expect(owner.onMenu).toMatchObject({ price: { found: "one", prices: [9, 12], agrees: true } });
  });

  it("an unmapped dish says no till button sells it; a component points at Drawn by", async () => {
    const tart = await read(rows(), "dish", TART);
    expect(tart.atTill).toEqual({ readable: true, lines: [] });
    expect(tart.drawnBy).toBeNull();
    expect(tart.onMenu).toMatchObject({ readable: true, lines: [{ menuName: "Dinner", section: "Desserts" }] });
    const syrup = await read(rows(), "dish", SYRUP);
    expect(syrup.drawnBy).toEqual({ component: true });
    const soup = await read(rows(), "dish", SOUP);
    expect(soup.onMenu).toMatchObject({ readable: true, lines: [] });
    const drink = await read(rows(), "drink", SOUR);
    expect(drink.drawnBy).toBeNull();
  });

  it("a dish mapped to till buttons lists them, this house's only, for every role and with no money (r114 inventory-2)", async () => {
    const r = rows();
    r.pos_item_mappings.push(
      mapping(5, HOUSE_A, null, { dish_id: TART, item_name: "BTN-TART", category: "Kitchen", sale_unit: null }),
      mapping(6, HOUSE_A, null, { dish_id: TART, item_name: "TART SLICE", source: "toast" }),
      mapping(7, HOUSE_A, null, { dish_id: SOUP, item_name: "SOUP" }),
      mapping(8, HOUSE_B, null, { dish_id: TART, item_name: "B-SECRET tart" }),
      mapping(9, HOUSE_A, TART, { item_name: "cocktail column, same id" }),
    );
    for (const role of ["owner", "staff"]) {
      const tart = await read(r, "dish", TART, role);
      expect(tart.atTill).toEqual({
        readable: true,
        lines: [
          { id: expect.stringMatching(/5$/), source: "square", itemName: "BTN-TART", category: "Kitchen", saleUnit: null, servesPerSale: null, servesPerSaleFrom: null },
          { id: expect.stringMatching(/6$/), source: "toast", itemName: "TART SLICE", category: "Bar", saleUnit: "serve", servesPerSale: null, servesPerSaleFrom: null },
        ],
      });
      expect(JSON.stringify(tart.atTill)).not.toMatch(/price|cost|B-SECRET|why/);
    }
    const failed = await readSoldThrough(failing(r, "pos_item_mappings") as any, HOUSE_A, "dish", TART, "owner");
    expect(failed.atTill).toEqual({ readable: false, reason: expect.stringContaining("The till buttons could not be read") });
  });

  it("a house with no current menu says so as a count, not as an empty menu", async () => {
    const r = rows();
    r.restaurant_menus = r.restaurant_menus.map((m) => ({ ...m, status: "archived" }));
    const out = await read(r, "drink", SOUR);
    expect(out.onMenu).toEqual({ readable: true, currentMenus: 0, lines: [] });
  });

  it("is served by the dishes service for both kinds", async () => {
    const fake = fakeDb(rows());
    const svc = new DishesService(fake.db, new RecipesService(fake.db));
    const out = await svc.soldThrough(HOUSE_A, "drink", SOUR, "staff");
    expect(out.kind).toBe("drink");
    expect(out.atTill.readable && out.atTill.lines).toHaveLength(1);
  });
});
