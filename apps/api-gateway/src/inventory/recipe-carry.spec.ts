/**
 * r114 inventory-8: stock a recipe sale drew below one ledger unit waits in
 * recipe_draw_carry, and stock_live does not move until a whole unit crosses.
 * The drawer's On hand card says what waits, in the good's own measure.
 */
import { FakeDb } from "../notifications/producers/testing/fake-db";
import { ItemFiguresService } from "./item-figures.service";
import { CARRY_UNREAD, carryWaiting, readRecipeCarry } from "./recipe-carry";

const H = "house-1";
const OTHER = "house-2";
const I = "item-1";
const M = 1_000_000;
const kg = { uom: "kg", bottleSizeMl: null };

describe("carryWaiting: what a recipe drew and On hand does not show yet", () => {
  it("a good kept by the kg says its waiting grams, and that it comes off a whole kg at a time", () => {
    // The r113 walk: 2 kofta drew 460 g; one void gave 230 g back.
    const c = carryWaiting([{ via: "book", base_unit: "mg", carry_micro: 230_000 * M }], kg);
    expect(c).toEqual({
      readable: true,
      waiting: { amount: 230, unit: "g" },
      said: "Recipe sales drew 230 g more than On hand shows. It comes off a whole kg at a time.",
    });
  });

  it("a litre good is said in ml; a gram good in grams", () => {
    const l = carryWaiting([{ via: "book", base_unit: "ml10", carry_micro: 3_500 * M }], { uom: "l", bottleSizeMl: null });
    expect(l.said).toBe("Recipe sales drew 350 ml more than On hand shows. It comes off a whole l at a time.");
    const g = carryWaiting([{ via: "book", base_unit: "mg", carry_micro: 400 * M }], { uom: "g", bottleSizeMl: null });
    expect(g.said).toBe("Recipe sales drew 0.4 g more than On hand shows. It comes off a whole g at a time.");
  });

  it("a good counted each says the part of one", () => {
    const c = carryWaiting([{ via: "book", base_unit: "each_milli", carry_micro: 400 * M }], { uom: "each", bottleSizeMl: null });
    expect(c.said).toBe("Recipe sales drew 0.4 of one more than On hand shows. It comes off one at a time.");
  });

  it("rounds to a whole number from 10 up, to a tenth below, and never says 0", () => {
    expect(carryWaiting([{ via: "book", base_unit: "mg", carry_micro: 12_600 * M }], kg).said).toContain("drew 13 g");
    expect(carryWaiting([{ via: "book", base_unit: "mg", carry_micro: 9_960 * M }], kg).said).toContain("drew 10 g");
    expect(carryWaiting([{ via: "book", base_unit: "mg", carry_micro: 10 * M }], kg).said).toContain("drew under 0.1 g");
  });

  it("reads a bigint that arrives as a string", () => {
    expect(carryWaiting([{ via: "book", base_unit: "mg", carry_micro: "230000000000" }], kg).said).toContain("230 g");
  });

  it("nothing waits: no row, a zero carry, or a pour remainder (under one ml of an open bottle) say nothing", () => {
    const none = { readable: true, waiting: null, said: null };
    expect(carryWaiting([], kg)).toEqual(none);
    expect(carryWaiting([{ via: "book", base_unit: "mg", carry_micro: 0 }], kg)).toEqual(none);
    expect(
      carryWaiting([{ via: "pour", base_unit: "ml10", carry_micro: 9 * M }], { uom: "bottle", bottleSizeMl: 750 }),
    ).toEqual(none);
  });

  it("a pour remainder stays unsaid even once the good's unit books from that base", () => {
    // Was a bottle (ml10 poured), now kept by the litre (ml10 booked).
    expect(carryWaiting([{ via: "pour", base_unit: "ml10", carry_micro: 5 * M }], { uom: "l", bottleSizeMl: null }).said).toBeNull();
  });

  it("a row left under an old measure stays still and is not said", () => {
    // The good moved from l to kg: its ml10 row no longer comes off this good.
    expect(carryWaiting([{ via: "book", base_unit: "ml10", carry_micro: 3_500 * M }], kg).said).toBeNull();
    expect(carryWaiting([{ via: "book", base_unit: "mg", carry_micro: 230_000 * M }], { uom: null, bottleSizeMl: null }).said).toBeNull();
  });

  it("only the base the current unit books from is summed", () => {
    const c = carryWaiting(
      [
        { via: "book", base_unit: "mg", carry_micro: 200_000 * M },
        { via: "book", base_unit: "ml10", carry_micro: 9_000 * M },
        { via: "pour", base_unit: "ml10", carry_micro: 5 * M },
      ],
      kg,
    );
    expect(c.said).toContain("drew 200 g");
  });
});

describe("readRecipeCarry: house-scoped, and a failure says so in the house's words", () => {
  function seed() {
    const db = new FakeDb();
    db.tables.restaurant_inventory = [
      { id: I, restaurant_id: H, uom: "kg", bottle_size_ml: null, kind: "food", display_name: "Lamb" },
    ];
    db.tables.recipe_draw_carry = [
      { restaurant_id: H, inventory_id: I, via: "book", base_unit: "mg", carry_micro: 230_000 * M },
      { restaurant_id: OTHER, inventory_id: I, via: "book", base_unit: "mg", carry_micro: 500_000 * M },
      { restaurant_id: H, inventory_id: "item-9", via: "book", base_unit: "mg", carry_micro: 100_000 * M },
    ];
    return db;
  }

  it("reads only this house's carry of this good", async () => {
    const c = await readRecipeCarry(seed() as any, H, I);
    expect(c.said).toBe("Recipe sales drew 230 g more than On hand shows. It comes off a whole kg at a time.");
  });

  it("another house's good reads as unread, never its carry", async () => {
    const c = await readRecipeCarry(seed() as any, OTHER, I);
    expect(c).toEqual({ readable: false, said: CARRY_UNREAD });
  });

  it("a failed read is unread, without the database's message", async () => {
    const db = seed();
    db.failures.recipe_draw_carry = "permission denied for table recipe_draw_carry";
    const c = await readRecipeCarry(db as any, H, I);
    expect(c).toEqual({ readable: false, said: CARRY_UNREAD });
    expect(JSON.stringify(c)).not.toContain("permission");
  });
});

describe("ItemFiguresService carries the waiting remainder (r114 inventory-8)", () => {
  function svcWith(db: FakeDb) {
    db.tables.inventory_lot_rollup = [];
    db.tables.inventory_transactions = [];
    db.tables.stock_counts = [];
    db.tables.procurement_orders = [];
    db.tables.procurement_order_items = [];
    db.tables.procurement_receipt_events = [];
    db.tables.procurement_conversations = [];
    return new ItemFiguresService({ supabase: db } as any);
  }

  it("for staff too: a quantity, not money", async () => {
    const db = new FakeDb();
    db.tables.restaurant_inventory = [{ id: I, restaurant_id: H, uom: "kg", kind: "food", display_name: "Lamb" }];
    db.tables.recipe_draw_carry = [{ restaurant_id: H, inventory_id: I, via: "book", base_unit: "mg", carry_micro: 230_000 * M }];
    const { carry, waste } = await svcWith(db).figures(H, I, "staff");
    expect(carry.said).toContain("drew 230 g");
    expect(waste.readable).toBe(true);
  });

  it("an unreadable carry leaves the other figures standing", async () => {
    const db = new FakeDb();
    db.tables.restaurant_inventory = [{ id: I, restaurant_id: H, uom: "kg", kind: "food", display_name: "Lamb" }];
    db.failures.recipe_draw_carry = "boom";
    const { carry, waste, countGap } = await svcWith(db).figures(H, I, "shown");
    expect(carry).toEqual({ readable: false, said: CARRY_UNREAD });
    expect(waste.readable).toBe(true);
    expect(countGap.readable).toBe(true);
  });
});
