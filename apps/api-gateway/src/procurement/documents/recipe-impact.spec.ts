import { RecipesService } from "../../recipes/recipes.service";
import { FLOUR, HOUSE_A, HOUSE_B, fakeDb, line, type Row } from "../../recipes/dishes.testing";
import { RecipeImpactError, readRecipeImpact, round6, simulatedInvoiceRow, type ApartRow } from "./recipe-impact.reader";

/**
 * r113 invoices-r113-3a (DD-r111-34): before a paper is sealed, which drinks'
 * cost a serve it moves.
 *
 * The worked case: a drink of 25 g of a good (250 g, 10 serves). The good's
 * invoice cost now is 10 units at 100 (1000.00) with 20 more units counted in
 * at the door on this paper's delivery, still estimated: 100 a kg, 2.50 a
 * serve. The seal posts 130 on those 20 units: (1000 + 20 x 130) / 30 = 120
 * a kg, 3.00 a serve.
 */
const DOC = "d0c00000-0000-4000-8000-000000000001";
const D1 = "de100000-0000-4000-8000-000000000001";
const C1 = "c0000000-0000-4000-8000-0000000000a1";
const C2 = "c0000000-0000-4000-8000-0000000000a2";
const C_GONE = "c0000000-0000-4000-8000-0000000000a3";
const C_B = "c0000000-0000-4000-8000-0000000000b1";
const V1 = "e1000000-0000-4000-8000-0000000000a1";
const V1_OLD = "e1000000-0000-4000-8000-0000000000a0";
const V2 = "e1000000-0000-4000-8000-0000000000a2";
const V_GONE = "e1000000-0000-4000-8000-0000000000a3";
const V_B = "e1000000-0000-4000-8000-0000000000b1";

const cocktail = (id: string, house: string, name: string, extra: Row = {}) => ({
  id, restaurant_id: house, name, display_name: null, price: 12, glass: null, garnish: null, method: null,
  description: null, deleted_at: null, ...extra,
});
const version = (id: string, house: string, c: string, v: number) => ({
  id, restaurant_id: house, cocktail_id: c, owner_kind: "cocktail", version: v, yield_serves: 10, method: null,
  glass: null, garnish: null, created_at: "2026-12-01",
});

function rows(invoice: Row[] = [{ inventory_id: FLOUR, restaurant_id: HOUSE_A, invoice_wac: 100, invoice_qty: 10, settled_qty: 10, stock_qty: 30 }]) {
  return {
    cocktails: [
      cocktail(C1, HOUSE_A, "Drink one"),
      cocktail(C2, HOUSE_A, "Drink two"),
      cocktail(C_GONE, HOUSE_A, "Retired drink", { deleted_at: "2026-11-01" }),
      cocktail(C_B, HOUSE_B, "B-ONLY drink"),
    ],
    recipe_versions: [version(V1_OLD, HOUSE_A, C1, 1), version(V1, HOUSE_A, C1, 2), version(V2, HOUSE_A, C2, 1), version(V_GONE, HOUSE_A, C_GONE, 1), version(V_B, HOUSE_B, C_B, 1)],
    recipe_current: [
      { cocktail_id: C1, version_id: V1, restaurant_id: HOUSE_A },
      { cocktail_id: C2, version_id: V2, restaurant_id: HOUSE_A },
      { cocktail_id: C_GONE, version_id: V_GONE, restaurant_id: HOUSE_A },
      { cocktail_id: C_B, version_id: V_B, restaurant_id: HOUSE_B },
    ],
    recipe_lines: [
      line("o1", V1_OLD, HOUSE_A, 1, "Old line", FLOUR, { qty_entered: 999, qty_base: 999_000 }),
      line("l1", V1, HOUSE_A, 1, "The good", FLOUR),
      line("l2", V2, HOUSE_A, 1, "Something else", null),
      line("g1", V_GONE, HOUSE_A, 1, "The good", FLOUR),
      line("b1", V_B, HOUSE_B, 1, "B-SECRET line", FLOUR),
    ],
    restaurant_inventory: [
      { id: FLOUR, restaurant_id: HOUSE_A, display_name: "The good", kind: "food", uom: "kg", bottle_size_ml: null, last_purchase_price: 2, is_active: true, deleted_at: null },
    ],
    inventory_lot_rollup: [],
    inventory_lot_agreed_cost: [],
    inventory_lot_invoice_cost: invoice,
    cocktail_ingredients: [],
  } as Record<string, Row[]>;
}

const REST: ApartRow = { inventory_id: FLOUR, delivery_id: null, stock_qty: 10, invoice_qty: 10, invoice_value: "1000.000000", settled_qty: 10 };
const MINE: ApartRow = { inventory_id: FLOUR, delivery_id: D1, stock_qty: 20, invoice_qty: null, invoice_value: null, settled_qty: null };

function setup(o: {
  data?: Record<string, Row[]>;
  seal?: any;
  apart?: ApartRow[] | { error: { message: string } };
} = {}) {
  const fake = fakeDb(o.data ?? rows(), {
    rpc: (name, args) => {
      if (name !== "inventory_lot_invoice_cost_apart") return {};
      if (o.apart && !Array.isArray(o.apart)) return { error: o.apart.error };
      // The function is house-scoped and keyed by the paper's deliveries.
      if (args.p_restaurant_id !== HOUSE_A || !args.p_delivery_ids.includes(D1)) return { data: [] };
      return { data: (o.apart ?? [REST, MINE]).filter((r) => args.p_inventory_ids.includes(r.inventory_id)) };
    },
  });
  const recipes = new RecipesService(fake.db);
  const deliveryStock = {
    sealPricesOfDocument: async () =>
      o.seal ?? { ok: true, value: { prices: [{ inventoryId: FLOUR, deliveryId: D1, unitCost: 130, provenance: "invoice" }], held: [], deliveryIds: [D1] } },
  } as any;
  return { read: () => readRecipeImpact({ db: fake.db, deliveryStock, recipes }, HOUSE_A, DOC), recipes, fake };
}

describe("a paper says which drinks' cost a serve it moves (r113, DD-r111-34)", () => {
  it("the worked case: 2.50 a serve goes to 3.00 when the seal posts 130 on 20 units", async () => {
    const r = await setup().read();
    expect(r.drinks).toHaveLength(1);
    expect(r.drinks[0]).toMatchObject({ cocktailId: C1, name: "Drink one", before: 2.5, after: 3, change: 0.5 });
    expect(r.drinks[0].sentence).toBe("Drink one: a serve goes from 2.50 to 3.00 (+0.50).");
    expect(r.sentence).toBe("Sealing this paper moves the cost a serve of 1 of the 1 drink that use its goods.");
  });

  it("a move under a cent is not a move: no +0.00, and it is not counted", async () => {
    // 20 units sealed at 100.02 on 100: (1000 + 20 x 100.02) / 30 moves a serve by a third of a hundredth of a cent.
    const r = await setup({ seal: { ok: true, value: { prices: [{ inventoryId: FLOUR, deliveryId: D1, unitCost: 100.02, provenance: "invoice" }], held: [], deliveryIds: [D1] } } }).read();
    expect(r.drinks[0].change).toBeGreaterThan(0);
    expect(r.drinks[0].change).toBeLessThan(0.005);
    expect(r.drinks[0].sentence).toBe("Drink one: a serve costs 2.50 before and after; this paper does not move it.");
    expect(r.sentence).toBe("Sealing this paper moves the cost a serve of 0 of the 1 drink that use its goods.");
  });

  it("before is exactly what the drink's own sheet shows", async () => {
    const s = setup();
    const r = await s.read();
    const sheet = await s.recipes.getRecipe(HOUSE_A, C1, "owner");
    expect((sheet as any).cost.perServeExact).toBe(r.drinks[0].before);
  });

  it("a paper sealed at the cost its units already carry moves nothing: after equals the sheet", async () => {
    // Every unit already in the view at 100, none left on the delivery to re-cost.
    const settled = [{ inventory_id: FLOUR, restaurant_id: HOUSE_A, invoice_wac: 100, invoice_qty: 30, settled_qty: 30, stock_qty: 30 }];
    const s = setup({
      data: rows(settled),
      apart: [{ ...REST, stock_qty: 10, invoice_qty: 10, invoice_value: 1000, settled_qty: 10 }, { ...MINE, stock_qty: 20 }],
      seal: { ok: true, value: { prices: [{ inventoryId: FLOUR, deliveryId: D1, unitCost: 100, provenance: "invoice" }], held: [], deliveryIds: [D1] } },
    });
    const r = await s.read();
    const sheet = await s.recipes.getRecipe(HOUSE_A, C1, "owner");
    expect(r.drinks[0]).toMatchObject({ before: 2.5, after: 2.5, change: 0 });
    expect(r.drinks[0].after).toBe((sheet as any).cost.perServeExact);
    expect(r.drinks[0].sentence).toBe("Drink one: a serve costs 2.50 before and after; this paper does not move it.");
  });

  it("only this house's live drinks whose CURRENT recipe names the good", async () => {
    const r = await setup().read();
    const ids = r.drinks.map((d) => d.cocktailId);
    expect(ids).not.toContain(C_B);
    expect(ids).not.toContain(C_GONE);
    expect(ids).not.toContain(C2);
    expect(JSON.stringify(r)).not.toContain("B-ONLY");
  });

  it("nothing counted at the door: no drink moves, and no lot is invented", async () => {
    const s = setup({ seal: { ok: true, value: { prices: [], held: [], deliveryIds: [] } } });
    const r = await s.read();
    expect(r.drinks).toEqual([]);
    expect(r.sentence).toContain("counted in at the door");
    expect(s.fake.rpcCalls.filter((c) => c.name === "inventory_lot_invoice_cost_apart")).toHaveLength(0);
  });

  it("a good the seal would hold (a paper in another money): its drink's move is not said", async () => {
    const why = "a paper in USD costs nothing in a TRY house";
    const r = await setup({ seal: { ok: true, value: { prices: [], held: [{ inventoryId: FLOUR, why }], deliveryIds: [D1] } } }).read();
    expect(r.held).toEqual([{ inventoryId: FLOUR, why }]);
    expect(r.drinks[0]).toMatchObject({ before: 2.5, after: null, change: null });
    expect(r.drinks[0].sentence).toContain("so the move is not said");
  });

  it("a hand-entered price makes the units stock, not invoice: the invoice cost stays 100", async () => {
    const r = await setup({
      seal: { ok: true, value: { prices: [{ inventoryId: FLOUR, deliveryId: D1, unitCost: 130, provenance: "manual" }], held: [], deliveryIds: [D1] } },
    }).read();
    expect(r.drinks[0]).toMatchObject({ before: 2.5, after: 2.5, change: 0 });
  });

  it("a price from an accepted proposal moves the agreed cost of a good with no invoiced lot", async () => {
    // 10 units final at 10.00 and no invoiced lot; the seal posts 20 units at 13.00 (manual): (100 + 260) / 30 = 12.00.
    const data = { ...rows([]), inventory_lot_agreed_cost: [{ inventory_id: FLOUR, restaurant_id: HOUSE_A, has_agreed_cost: true, agreed_wac: 10 }] };
    const apart = [
      { ...REST, invoice_qty: 0, invoice_value: null, settled_qty: 0, agreed_qty: 10, agreed_value: "100.000000" },
      MINE,
    ];
    const r = await setup({
      data,
      apart,
      seal: { ok: true, value: { prices: [{ inventoryId: FLOUR, deliveryId: D1, unitCost: 13, provenance: "manual" }], held: [], deliveryIds: [D1] } },
    }).read();
    expect(r.drinks[0]).toMatchObject({ before: 0.25, after: 0.3 });
    expect(r.drinks[0].sentence).toBe("Drink one: a serve goes from 0.25 to 0.30 (+0.05).");
  });

  it("a delivery with no sealed price keeps the units it already has agreed", () => {
    const row = simulatedInvoiceRow([{ ...REST, agreed_qty: 10, agreed_value: 100 }, { ...MINE, agreed_qty: 20, agreed_value: 200 }], []);
    expect(row).toMatchObject({ has_agreed_cost: true, agreed_wac: 10 });
  });

  it("an unreadable invoice cost is a 500 in words, never an empty list", async () => {
    await expect(setup({ apart: { error: { message: "permission denied" } } }).read()).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining("which drinks this paper moves is not said"),
    });
    await expect(setup({ apart: { error: { message: "x" } } }).read()).rejects.toBeInstanceOf(RecipeImpactError);
  });

  it("another house's paper is the seal reader's 404", async () => {
    await expect(setup({ seal: { ok: false, status: 404, error: "Document not found" } }).read()).rejects.toMatchObject({ status: 404 });
  });
});

describe("simulatedInvoiceRow: the cost view's terms after the seal, rounded once", () => {
  it("adds the delivery's units at the sealed price and settles them", () => {
    const p = [{ inventoryId: FLOUR, deliveryId: D1, unitCost: 130, provenance: "invoice" as const }];
    expect(simulatedInvoiceRow([REST, MINE], p)).toMatchObject({ invoice_wac: 120, invoice_qty: 30, settled_qty: 30, stock_qty: 30 });
  });

  it("a sealed price of 0 is no invoice price, as the view says", () => {
    const p = [{ inventoryId: FLOUR, deliveryId: D1, unitCost: 0, provenance: "invoice" as const }];
    expect(simulatedInvoiceRow([REST, MINE], p)).toMatchObject({ invoice_wac: 100, invoice_qty: 10, settled_qty: 10, stock_qty: 30 });
  });

  it("two deliveries on one paper each take their own price", () => {
    const D2 = "de100000-0000-4000-8000-000000000002";
    const p = [
      { inventoryId: FLOUR, deliveryId: D1, unitCost: 130, provenance: "invoice" as const },
      { inventoryId: FLOUR, deliveryId: D2, unitCost: 70, provenance: "invoice" as const },
    ];
    const r = simulatedInvoiceRow([REST, MINE, { ...MINE, delivery_id: D2, stock_qty: 10 }], p);
    // (1000 + 2600 + 700) / 40 = 107.5
    expect(r).toMatchObject({ invoice_wac: 107.5, invoice_qty: 40, settled_qty: 40, stock_qty: 40 });
  });

  it("no lots at all: no invoice cost, never 0", () => {
    expect(simulatedInvoiceRow([], [])).toMatchObject({ invoice_wac: null, invoice_qty: 0, settled_qty: 0, stock_qty: 0 });
  });

  it("six places, half away from zero, as numeric rounds", () => {
    expect(round6(1 / 3)).toBe(0.333333);
    expect(round6(2 / 3)).toBe(0.666667);
    expect(round6(-2 / 3)).toBe(-0.666667);
    expect(round6(10.0000005)).toBe(10.000001);
  });
});
