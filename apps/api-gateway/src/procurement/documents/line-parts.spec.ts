import {
  allocateCents,
  partLandedUnit,
  planLineParts,
  shareCharges,
  spreadLineMoney,
  toCents,
} from "./line-parts";

describe("a mixed-case line split into its goods (r111 invoices-r111-g5)", () => {
  const malbecOrder = "11111111-1111-4111-8111-111111111111";
  const chardOrder = "22222222-2222-4222-8222-222222222222";

  it("a 6+6 split of a 180.00 line costs 15.00 a bottle each, and each part names its own order line", () => {
    const plan = planLineParts({ qtyBottles: "12.000", lineTotal: "180.00", uom: "case" }, [
      { orderLineId: malbecOrder, inventoryId: "malbec", qtyBottles: 6 },
      { orderLineId: chardOrder, inventoryId: "chardonnay", qtyBottles: 6 },
    ]);
    expect(plan).toEqual({
      ok: true,
      parts: [
        { partNo: 1, inventoryId: "malbec", orderLineId: malbecOrder, qtyBottles: 6, amount: "90.00", amountSource: "shared" },
        { partNo: 2, inventoryId: "chardonnay", orderLineId: chardOrder, qtyBottles: 6, amount: "90.00", amountSource: "shared" },
      ],
    });
    if (!plan.ok) return;
    expect(plan.parts.map((p) => partLandedUnit(p.amount, null, p.qtyBottles))).toEqual([15, 15]);
  });

  it("odd cents go to the largest remainder, ties to the earlier part", () => {
    expect(allocateCents(10000n, [3, 3, 3])).toEqual([3334n, 3333n, 3333n]);
    // 1.00 over 1+2: quotas 33.33.. and 66.66..; the 2-bottle part has the larger remainder.
    expect(allocateCents(100n, [1, 2])).toEqual([33n, 67n]);
    expect(allocateCents(-100n, [1, 2])).toEqual([-33n, -67n]);
  });

  it("uses printed per-part prices as printed when they add up to the line", () => {
    const plan = planLineParts({ qtyBottles: 12, lineTotal: 180 }, [
      { inventoryId: "malbec", qtyBottles: 6, printedAmount: "102.00" },
      { inventoryId: "chardonnay", qtyBottles: 6, printedAmount: 78 },
    ]);
    expect(plan.ok && plan.parts.map((p) => [p.amount, p.amountSource])).toEqual([
      ["102.00", "printed"],
      ["78.00", "printed"],
    ]);
    if (plan.ok) expect(partLandedUnit(plan.parts[0].amount, null, 6)).toBe(17);
  });

  it("refuses printed prices that do not add up, in words", () => {
    const plan = planLineParts({ qtyBottles: 12, lineTotal: "180.00" }, [
      { inventoryId: "a", qtyBottles: 6, printedAmount: "100.00" },
      { inventoryId: "b", qtyBottles: 6, printedAmount: "79.99" },
    ]);
    expect(plan).toEqual({
      ok: false,
      reason: "The printed prices add up to 179.99 and the line's total is 180.00. They must agree to the cent, so nothing was split.",
    });
  });

  it("refuses parts whose bottles do not add up to the line's", () => {
    const plan = planLineParts({ qtyBottles: 12, lineTotal: "180.00" }, [
      { inventoryId: "a", qtyBottles: 6 },
      { inventoryId: "b", qtyBottles: 5 },
    ]);
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toMatch(/hold 11 bottles and the line holds 12/);
  });

  it("refuses a one-part split, a part with nowhere to land, a shared order line, half-printed prices, kegs and part bottles", () => {
    const line = { qtyBottles: 12, lineTotal: "180.00" };
    const reasons = [
      planLineParts(line, [{ inventoryId: "a", qtyBottles: 12 }]),
      planLineParts(line, [{ qtyBottles: 6 }, { inventoryId: "b", qtyBottles: 6 }]),
      planLineParts(line, [
        { inventoryId: "a", orderLineId: malbecOrder, qtyBottles: 6 },
        { inventoryId: "b", orderLineId: malbecOrder, qtyBottles: 6 },
      ]),
      planLineParts(line, [
        { inventoryId: "a", qtyBottles: 6, printedAmount: "90.00" },
        { inventoryId: "b", qtyBottles: 6 },
      ]),
      planLineParts({ ...line, uom: "keg" }, [
        { inventoryId: "a", qtyBottles: 6 },
        { inventoryId: "b", qtyBottles: 6 },
      ]),
      planLineParts(line, [
        { inventoryId: "a", qtyBottles: 6.5 },
        { inventoryId: "b", qtyBottles: 5.5 },
      ]),
      planLineParts(line, [
        { inventoryId: "a", qtyBottles: 6 },
        { inventoryId: "a", qtyBottles: 6 },
      ]),
    ].map((r) => (r.ok ? "accepted" : r.reason));
    expect(reasons).toEqual([
      "A split needs at least two goods. To pair the whole line with one good, link the line instead.",
      "Part 1 names no good and no order line, so its bottles would land nowhere.",
      "Two parts name the same order line. Each part meets its own order line.",
      "Some parts have a printed price and some do not. Give the paper's price for every part, or for none and the total is shared by bottles.",
      "This line is counted in kegs, not bottles, so it is not a case of goods and cannot be split into them.",
      "Part 1 reads 6.5 bottles. A part holds a whole number of bottles, at least one.",
      "Part 2 names the same good and order line as an earlier part. Put their bottles in one part.",
    ]);
  });

  it("a line with no total splits its bottles and leaves every amount unknown, never 0", () => {
    const plan = planLineParts({ qtyBottles: 12, lineTotal: null }, [
      { inventoryId: "a", qtyBottles: 7 },
      { inventoryId: "b", qtyBottles: 5 },
    ]);
    expect(plan.ok && plan.parts.map((p) => [p.amount, p.amountSource])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(partLandedUnit(null, null, 7)).toBeNull();
  });

  it("allowance, deposit and charges spread by bottles and add back to the line", () => {
    const parts = [
      { partNo: 1, inventoryId: "a", orderLineId: null, qtyBottles: 7, amount: "105.00" },
      { partNo: 2, inventoryId: "b", orderLineId: null, qtyBottles: 5, amount: "75.00" },
    ];
    expect(spreadLineMoney({ qtyBottles: 12, lineTotal: "180.00", allowance: "10.00", deposit: null }, parts)).toEqual([
      { partNo: 1, allowance: "5.83", deposit: null },
      { partNo: 2, allowance: "4.17", deposit: null },
    ]);
    const charges = shareCharges(toCents("6.01") as bigint, parts);
    expect(charges).toEqual([351n, 250n]);
    expect(partLandedUnit(parts[0].amount, "3.51", 7)).toBe(15.5014);
  });

  it("reads money in cents exactly and refuses what is not cents", () => {
    expect(toCents("180.00")).toBe(18000n);
    expect(toCents("-0.07")).toBe(-7n);
    expect(toCents(0.1 + 0.2)).toBe(30n);
    expect(toCents(1.005)).toBeNull();
    expect(toCents("1.234,56")).toBeNull();
    expect(partLandedUnit("-90.00", null, 6)).toBe(-15);
    expect(partLandedUnit("10.00", null, 3)).toBe(3.3333);
  });
});
