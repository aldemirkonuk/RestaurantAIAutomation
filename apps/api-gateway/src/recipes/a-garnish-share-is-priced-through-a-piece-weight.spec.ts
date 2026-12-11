/**
 * r112 drinks-g2: a garnish costed as a share of a piece ("1 of 12 from one Orange") is stored as qtyEntered
 * = 1/12 each, which the database turns into 83 each_milli (recipe_qty_base: each x 1000, half-up). The cost
 * prices those 83/1000 of a piece: through piece_grams for a good bought by weight, directly for one counted
 * in pieces. With no piece weight stated it waits for one (needs piece_grams), never 0.
 */
import { CostLineInput, recipeCost } from "./recipe-cost";

const lot = (wac: number) => ({ has_invoice_cost: true, wac, wac_qty: 2, live_qty: 2 });
const share = (qtyBase: number, item: CostLineInput["item"], wac: number): CostLineInput => ({
  role: "stocked",
  inventoryId: "orange",
  qtyBase,
  baseUnit: "each_milli",
  item,
  lot: lot(wac),
});

describe("a garnish share of a piece is priced", () => {
  it("1/12 of a weighed orange (200 g, 3.00 a kg) is 83/1000 x 0.2 kg x 3 = 0.0498, said 0.05", () => {
    const c = recipeCost([share(83, { uom: "kg", piece_grams: 200 }, 3)], 1);
    expect(c.lines[0].costPerServeExact).toBe(0.0498);
    expect(c.perServe).toBe(0.05);
    expect(c.complete).toBe(true);
  });

  it("1/12 of an orange counted in pieces at 0.60 is the same 0.0498", () => {
    const c = recipeCost([share(83, { uom: "each" }, 0.6)], 1);
    expect(c.lines[0].costPerServeExact).toBe(0.0498);
  });

  it("is 0.4% under the exact twelfth, as pieceShare.ts says", () => {
    const exact = (1 / 12) * 0.2 * 3;
    const priced = recipeCost([share(83, { uom: "kg", piece_grams: 200 }, 3)], 1).lines[0].costPerServeExact as number;
    expect((priced - exact) / exact).toBeCloseTo(-0.004, 3);
  });

  it("a weighed orange with no piece weight waits for one: no price, never 0", () => {
    const c = recipeCost([share(83, { uom: "kg" }, 3)], 1);
    expect(c.lines[0]).toEqual({ status: "linked", costPerServe: null, costPerServeExact: null, costBasis: "unit_mismatch", needs: "piece_grams" });
    expect(c.perServe).toBeNull();
    expect(c.complete).toBe(false);
  });
});
