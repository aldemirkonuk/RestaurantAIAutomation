/**
 * r114 invoices-6 (WALK N-5): componentRates takes a tried cost (r113 g4) and
 * a paper's simulated lot costs (r113 recipe impact) as one options value, and
 * carries both down every level of components. Before this the two arrived as
 * two optional trailing parameters from two branches, a caller passed one in
 * the other's place, and nothing priced with both at once.
 *
 * Fixture: a punch (1 l a batch) takes 200 ml of the house syrup; the syrup
 * (700 ml a batch) takes 500 g of flour (2.00 a kg) and 200 g of sugar (kept
 * by the kg, no cost on file). Both goods sit two levels below the punch.
 */
import { RecipesService, type LotCostSimulation } from "./recipes.service";
import { FLOUR, HOUSE_A, fakeDb, line, type Row } from "./dishes.testing";
import { SYRUP, V_SYRUP, withSyrup } from "./made.testing";

const SUGAR = "f0000000-0000-4000-8000-0000000000a4";
const PUNCH = "d0000000-0000-4000-8000-0000000000d1";
const V_PUNCH = "e0000000-0000-4000-8000-0000000000d1";

function withPunch(): Record<string, Row[]> {
  const rows = withSyrup();
  rows.recipe_lines.push(line("s2", V_SYRUP, HOUSE_A, 2, "Sugar", SUGAR, { qty_entered: 200, qty_base: 200_000 }));
  rows.dishes.push({ id: PUNCH, restaurant_id: HOUSE_A, name: "Punch bowl", price: null, yield_qty_base: 10_000, yield_base_unit: "ml10", deleted_at: null });
  rows.recipe_current_dish.push({ dish_id: PUNCH, version_id: V_PUNCH, restaurant_id: HOUSE_A });
  rows.recipe_versions.push({ id: V_PUNCH, restaurant_id: HOUSE_A, dish_id: PUNCH, owner_kind: "dish", version: 1, yield_serves: 1, created_at: "2026-12-01" });
  rows.recipe_lines.push(
    line("p1", V_PUNCH, HOUSE_A, 1, "Syrup", null, { role: "made", component_dish_id: SYRUP, qty_entered: 200, unit_code: "ml", qty_base: 2000, base_unit: "ml10" }),
  );
  return rows;
}

/** The sugar as a sealed paper would leave it: 5.00 a kg over all 10 kg on the shelf. */
const SUGAR_AT_5: LotCostSimulation = new Map([[SUGAR, { invoice_wac: 5, invoice_qty: 10, settled_qty: 10, stock_qty: 10 }]]);
const FLOUR_AT_4 = { inventoryId: FLOUR, unitCost: 4 };

/** One 1 l punch batch, in money: perBase is per tenth of a ml. */
const batch = (perBase: number | null | undefined) => (perBase == null ? perBase : Math.round(perBase * 10_000 * 1e6) / 1e6);

const rates = (opts?: Parameters<RecipesService["componentRates"]>[4]) =>
  new RecipesService(fakeDb(withPunch()).db).componentRates(HOUSE_A, [PUNCH, SYRUP], true, 1, opts);

describe("componentRates options (r114 invoices-6)", () => {
  it("with neither, the unpriced sugar leaves the syrup and the punch Not known", async () => {
    const out = await rates();
    expect(out.get(SYRUP)?.perBase).toBeNull();
    expect(out.get(PUNCH)?.perBase).toBeNull();
  });

  it("a tried cost and a simulated paper are applied together, two levels down", async () => {
    const out = await rates({ tried: FLOUR_AT_4, simulate: SUGAR_AT_5 });
    // Syrup batch: 0.5 kg at 4.00 (tried) + 0.2 kg at 5.00 (the paper) = 3.00 for 700 ml.
    expect(batch(out.get(SYRUP)?.perBase)).toBeCloseTo((3 / 7000) * 10_000, 6);
    // Punch batch: 200 ml of that syrup = 3.00 x 200 / 700 = 0.857143.
    expect(out.get(PUNCH)).toMatchObject({ partial: false });
    expect(batch(out.get(PUNCH)?.perBase)).toBeCloseTo(0.857143, 6);
  });

  it("the simulated paper alone reaches the goods two levels down; the flour keeps its own 2.00", async () => {
    const out = await rates({ simulate: SUGAR_AT_5 });
    // 0.5 kg at 2.00 + 0.2 kg at 5.00 = 2.00 for the syrup batch; the punch takes 200/700 of it.
    expect(out.get(PUNCH)).toMatchObject({ partial: false });
    expect(batch(out.get(PUNCH)?.perBase)).toBeCloseTo(0.571429, 6);
  });

  it("the tried cost alone does not price the sugar: still Not known, never cheaper", async () => {
    const out = await rates({ tried: FLOUR_AT_4 });
    expect(out.get(SYRUP)?.perBase).toBeNull();
    expect(out.get(PUNCH)?.perBase).toBeNull();
  });

  it("a tried cost on the good the paper simulates wins for that good", async () => {
    const out = await rates({ tried: { inventoryId: SUGAR, unitCost: 1 }, simulate: SUGAR_AT_5 });
    // 0.5 kg at 2.00 + 0.2 kg at 1.00 (tried) = 1.20; the punch takes 200/700.
    expect(batch(out.get(PUNCH)?.perBase)).toBeCloseTo(0.342857, 6);
  });
});

describe("a drink's sheet under a paper prices its made components with the paper (r114 invoices-6)", () => {
  const SOUR = "c0000000-0000-4000-8000-0000000000e1";
  const V_SOUR = "e0000000-0000-4000-8000-0000000000e1";
  const withSour = () => {
    const rows = withPunch();
    rows.recipe_versions.push({ id: V_SOUR, restaurant_id: HOUSE_A, cocktail_id: SOUR, owner_kind: "cocktail", version: 1, yield_serves: 1, created_at: "2026-12-01" });
    rows.recipe_lines.push(
      line("c1", V_SOUR, HOUSE_A, 1, "Syrup", null, { role: "made", component_dish_id: SYRUP, qty_entered: 70, unit_code: "ml", qty_base: 700, base_unit: "ml10" }),
    );
    return rows;
  };

  it("70 ml of the syrup costs 0.20 with the sugar at the paper's 5.00, and is Not known without it", async () => {
    const recipes = new RecipesService(fakeDb(withSour()).db);
    // Syrup batch: 0.5 kg at 2.00 + 0.2 kg at 5.00 = 2.00 for 700 ml; 70 ml of it is 0.20.
    expect(await recipes.cocktailCostUnder(HOUSE_A, SOUR, V_SOUR, SUGAR_AT_5)).toMatchObject({ perServe: 0.2, complete: true });
    expect((await recipes.cocktailCostUnder(HOUSE_A, SOUR, V_SOUR)).perServe).toBeNull();
  });
});
