import {
  MIN_SPAN_DAYS,
  TillCostRead,
  TillSalesRead,
  cogsCoverageOf,
  tillFigures,
  tillStockOf,
  withheldTillFigures,
} from "./cost-of-goods";

/**
 * Cost-math lane 3.1: the cost of goods is the cost the till's bottles carried
 * when they left their lots, divided by the till's net sales of the same items.
 * The invariant pinned here: an unknown cost is never 0, and a figure built on
 * one is withheld with "N of M", never printed smaller.
 */

const NOW = new Date("2026-11-11T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString();

const item = (id: string, over: Partial<Record<string, unknown>> = {}) => ({
  inventory_id: id,
  bottles_out: 10,
  bottles_back: 0,
  cost: 100,
  settled_after_sale: 0,
  uncosted_out: 0,
  uncosted_back: 0,
  in_house: true,
  ...over,
});

const SALES: TillSalesRead = {
  items: [
    { inventory_id: "a", sales: 300, in_house: true },
    { inventory_id: "b", sales: 200, in_house: true },
  ],
  checks: 40,
  lines: 60,
  unmapped_lines: 5,
  unreadable_lines: 0,
};

const COST: TillCostRead = {
  items: [item("a", { cost: "120.000000" }), item("b", { cost: "80.500000", settled_after_sale: "0.500000" })],
  cost: "200.500000",
  settled_after_sale: "0.500000",
  rows: 30,
  rows_unstamped: 0,
  first_move_at: daysAgo(99),
};

const run = (over: Partial<Parameters<typeof tillFigures>[0]> = {}) =>
  tillFigures({
    sales: SALES,
    cost: COST,
    tillStock: { value: 1000, goodsOnHand: 2, goodsOnTill: 2, uncostedOnTill: 0, idleOnTill: 0, idleOnTillValue: 0, goodsOffTill: 0, offTillValue: 0 },
    labor: 0,
    now: NOW,
    windowDays: 365,
    ...over,
  });

describe("cost of goods is what the till sold", () => {
  it("prints the stamped cost of what sold and divides it by net sales of the same items", () => {
    const t = run();
    expect(t.cogs).toBe(200.5);
    expect(t.revenue).toBe(500);
    expect(t.grossMarginDollars).toBe(299.5);
    expect(t.cogsRatio).toBeCloseTo(0.401, 6);
    expect(t.grossMargin).toBeCloseTo(0.599, 6);
    expect(t.settledAfterSale).toBe(0.5);
    expect(t.basis.cogs).toContain("0.50 is late prices on these sales");
    expect(t.basis.revenue).toContain("5 lines naming no stocked item");
  });

  it("withholds, saying N of M, when one sold item has a bottle of unknown cost", () => {
    const t = run({
      cost: { ...COST, items: [item("a"), item("b", { uncosted_out: 2 })], rows_unstamped: 1 },
    });
    expect(t.cogs).toBeNull();
    expect(t.cogs).not.toBe(0);
    expect(t.grossMargin).toBeNull();
    expect(t.cogsRatio).toBeNull();
    expect(t.inventoryTurnover).toBeNull();
    expect(t.basis.cogs).toContain("cost known for 1 of 2 items sold");
    expect(t.basis.cogs).toContain("2 bottles");
    expect(t.basis.cogs).toContain("1 till movement carried no cost");
    expect(t.cogsCoverage).toMatchObject({ itemsMoved: 2, itemsCosted: 1, bottlesUncosted: 2 });
  });

  it("names a late price settled in the window on an earlier sale apart, out of cost and out of every ratio", () => {
    // The SQL lists such an item with 0 bottles and cost 0 (batch review
    // 2026-11-11, finding 1): its sale is not in this window's revenue.
    const t = run({
      cost: {
        ...COST,
        items: [
          ...COST.items!,
          item("c", { bottles_out: 0, cost: "0", settled_after_sale: "0", settled_on_earlier_sales: "4.000000" }),
        ],
        settled_on_earlier_sales: "4.000000",
      },
    });
    expect(t.cogs).toBe(200.5);
    expect(t.cogsRatio).toBeCloseTo(0.401, 6);
    expect(t.grossMarginDollars).toBe(299.5);
    expect(t.settledOnEarlierSales).toBe(4);
    expect(t.cogsCoverage).toMatchObject({ itemsMoved: 2, itemsCosted: 2 });
    expect(t.basis.cogs).toContain("2 items");
    expect(t.basis.cogs).toContain("4.00, are named apart");
    // Said in the house's words (r111-7), never by its payload field's name.
    expect(t.basis.costDerived).toContain("Late prices settled in the window on bottles sold before it");
    expect(t.basis.costDerived).not.toContain("settledOnEarlierSales");
  });

  it("keeps the earlier-sale settlement null when the read does not name it, never 0", () => {
    expect(run().settledOnEarlierSales).toBeNull();
    expect(run({ cost: { ...COST, settled_on_earlier_sales: "0.000000" } }).settledOnEarlierSales).toBe(0);
  });

  it("gives the exact cost of the costed items apart while cogs is withheld, and divides it by nothing", () => {
    // A bar house with one void naming no sale (batch review 2026-11-11,
    // finding 2): the total stays withheld, the known part is shown by name.
    const t = run({
      cost: {
        ...COST,
        items: [item("a", { cost: "120.000000" }), item("b", { bottles_back: 1, uncosted_back: 1, cost: "80.500000" })],
      },
    });
    expect(t.cogs).toBeNull();
    expect(t.costOfCostedItems).toEqual({ amount: 120, items: 1, of: 2 });
    expect(t.cogsRatio).toBeNull();
    expect(t.grossMargin).toBeNull();
    expect(t.grossMarginDollars).toBeNull();
    expect(t.daysInventoryOutstanding).toBeNull();
    expect(t.basis.cogs).toContain("1 bottle a void gave back named no sale");
    expect(t.basis.cogs).toContain("came to 120.00 at cost (costOfCostedItems)");
    expect(t.basis.cogs).not.toMatch(/cost cost/);
    // None costed: nothing to give apart.
    const none = run({ cost: { ...COST, items: [item("a", { uncosted_out: 1 })] } });
    expect(none.costOfCostedItems).toBeNull();
    // Printed: the part is the whole, so it is not repeated.
    expect(run().costOfCostedItems).toBeNull();
  });

  it("withholds when a void gave a bottle back at an unknown cost", () => {
    const t = run({ cost: { ...COST, items: [item("a", { bottles_back: 1, uncosted_back: 1 })] } });
    expect(t.cogs).toBeNull();
    expect(t.cogsCoverage?.bottlesBack).toBe(1);
  });

  it("reads a field that is not a number as unknown, never as 0", () => {
    const t = run({ cost: { ...COST, items: [item("a", { uncosted_out: "x" })] } });
    expect(t.cogs).toBeNull();
    expect(cogsCoverageOf({ items: [item("a", { uncosted_out: "x" })] }).bottlesUncosted).toBe(10);
  });

  it("says the till moved nothing rather than printing $0", () => {
    const t = run({ cost: { items: [], cost: null, rows: 0, rows_unstamped: 0, first_move_at: null } });
    expect(t.cogs).toBeNull();
    expect(t.basis.cogs).toContain("moved no stocked item");
  });

  it("nulls each figure whose read failed, and says which", () => {
    const noCost = run({ cost: null });
    expect(noCost.cogs).toBeNull();
    expect(noCost.revenue).toBe(500);
    expect(noCost.basis.cogs).toContain("could not be read");
    const noSales = run({ sales: null });
    expect(noSales.revenue).toBeNull();
    expect(noSales.cogs).toBe(200.5);
    expect(noSales.grossMargin).toBeNull();
    expect(noSales.grossMarginDollars).toBeNull();
  });

  it("refuses net sales with an unreadable till line or no closed check", () => {
    expect(run({ sales: { ...SALES, unreadable_lines: 1 } }).revenue).toBeNull();
    expect(run({ sales: { ...SALES, checks: 0 } }).revenue).toBeNull();
  });

  // r114 reports-1: the walk's house rang 3,765 checks whose lines named no
  // stocked item (and whose totals were nulled): "Sold, net" read $0.
  it("says net sales are not known when checks closed and no line names a stocked item, never $0", () => {
    const t = run({
      sales: {
        items: [
          { inventory_id: "a", sales: 0, mapped: true, in_house: true },
          { inventory_id: "b", sales: 0, mapped: true, in_house: true },
        ],
        checks: 3765,
        lines: 7000,
        unmapped_lines: 7000,
        unreadable_lines: 0,
      },
    });
    expect(t.revenue).toBeNull();
    expect(t.basis.revenue).toContain("3765 checks closed and no till line names a stocked item");
    expect(t.grossMarginDollars).toBeNull();
    expect(t.grossMargin).toBeNull();
    expect(t.cogsRatio).toBeNull();
  });

  it("keeps a stocked line rung at 0 as a sale of 0, and an older read without a line count as its sum", () => {
    const comped = run({
      sales: { items: [{ inventory_id: "a", sales: 0, in_house: true }], checks: 1, lines: 2, unmapped_lines: 1, unreadable_lines: 0 },
    });
    expect(comped.revenue).toBe(0);
    const older = run({ sales: { ...SALES, lines: undefined } });
    expect(older.revenue).toBe(500);
  });

  it("leaves another house's item out of both totals", () => {
    const t = run({
      sales: { ...SALES, items: [...SALES.items!, { inventory_id: "z", sales: 999, in_house: false }] },
      cost: { ...COST, items: [...COST.items!, item("z", { in_house: false, uncosted_out: 5 })] },
    });
    expect(t.revenue).toBe(500);
    expect(t.cogs).toBe(200.5);
    expect(t.salesCoverage?.itemsNotInHouse).toBe(1);
    expect(t.cogsCoverage?.itemsNotInHouse).toBe(1);
  });

  it("annualises turnover, days of stock and GMROI over the span the till covers", () => {
    const t = run();
    expect(t.cogsWindow.spanDays).toBe(100);
    expect(t.inventoryTurnover).toBeCloseTo((200.5 * 365) / 100 / 1000, 9);
    expect(t.daysInventoryOutstanding).toBeCloseTo((1000 * 100) / 200.5, 9);
    expect(t.gmroi).toBeCloseTo((299.5 * 365) / 100 / 1000, 9);
  });

  it(`withholds the annual rates under ${MIN_SPAN_DAYS} days of till history, and when stock is not costed`, () => {
    const young = run({ cost: { ...COST, first_move_at: daysAgo(10) } });
    expect(young.cogs).toBe(200.5);
    expect(young.inventoryTurnover).toBeNull();
    expect(young.daysInventoryOutstanding).toBeNull();
    expect(young.gmroi).toBeNull();
    const unpriced = run({ tillStock: { value: null, goodsOnHand: 2, goodsOnTill: 2, uncostedOnTill: 1, idleOnTill: 0, idleOnTillValue: 0, goodsOffTill: 0, offTillValue: 0 } });
    expect(unpriced.daysInventoryOutstanding).toBeNull();
  });

  it("adds the labour the caller passes to prime cost only", () => {
    expect(run({ labor: 100 }).primeCostRatio).toBeCloseTo(300.5 / 500, 9);
  });

  it("withholds every till figure for a caller who does not see sales", () => {
    const w = withheldTillFigures(365);
    for (const k of ["cogs", "revenue", "grossMargin", "cogsRatio", "daysInventoryOutstanding", "gmroi", "settledOnEarlierSales", "costOfCostedItems"] as const)
      expect(w[k]).toBeNull();
    expect(w.basis.cogs).toContain("owners and managers only");
  });
});

describe("turns, days of stock and GMROI divide by the stock the till reaches (reports lane r2)", () => {
  const onHand = [
    { id: "w-sold", inventoryValue: 600 },
    { id: "w-mapped-idle", inventoryValue: 400 },
    { id: "w-unmapped", inventoryValue: 2000 },
    { id: "k-flour", inventoryValue: null },
  ];
  const sales = {
    items: [
      { inventory_id: "w-sold", sales: 500, mapped: true, in_house: true },
      { inventory_id: "w-mapped-idle", sales: 0, mapped: true, in_house: true },
      { inventory_id: "w-elsewhere", sales: 10, in_house: false },
    ],
    checks: 40,
    lines: 60,
    unmapped_lines: 12,
  };

  it("leaves out the goods the till does not reach, naming them and their value", () => {
    const s = tillStockOf({ onHand, sales, cost: null });
    expect(s).toEqual({
      value: 1000,
      goodsOnHand: 4,
      goodsOnTill: 2,
      uncostedOnTill: 0,
      // The mapped wine that sold nothing stays in, and is named.
      idleOnTill: 1,
      idleOnTillValue: 400,
      goodsOffTill: 2,
      // The flour has no cost, so the left-out value is unknown, never a part.
      offTillValue: null,
    });
  });

  it("an unpriced good the till does not reach no longer withholds days of stock", () => {
    const t = run({ tillStock: tillStockOf({ onHand, sales, cost: null }) });
    expect(t.daysInventoryOutstanding).not.toBeNull();
    expect(t.basis.costDerived).toContain("2 of 4 goods on hand");
    expect(t.basis.costDerived).toContain("the 2 goods the till does not reach are left out");
    expect(t.basis.costDerived).toContain("1 of them sold nothing in the window (400.00 at cost) and stays in, since the till can sell it");
  });

  it("a good the till moved a bottle of is not idle, even with no sale value on the line", () => {
    const s = tillStockOf({
      onHand: onHand.slice(0, 2),
      sales,
      cost: { items: [{ inventory_id: "w-mapped-idle", bottles_out: 0, bottles_back: 1, cost: 0, settled_after_sale: 0, uncosted_out: 0, uncosted_back: 0 }] },
    });
    expect(s).toMatchObject({ idleOnTill: 0, idleOnTillValue: 0 });
  });

  it("the unmapped wine no longer inflates days of stock", () => {
    const whole = run({ tillStock: { value: 3000, goodsOnHand: 3, goodsOnTill: 3, uncostedOnTill: 0, idleOnTill: 0, idleOnTillValue: 0, goodsOffTill: 0, offTillValue: 0 } });
    const reached = run({ tillStock: tillStockOf({ onHand: onHand.slice(0, 3), sales, cost: null }) });
    expect(reached.daysInventoryOutstanding! * 3).toBeCloseTo(whole.daysInventoryOutstanding!, 6);
  });

  it("a good the till reaches with no cost withholds it; so does an unread till", () => {
    const s = tillStockOf({ onHand: [{ id: "w-sold", inventoryValue: null }], sales, cost: null });
    expect(s).toMatchObject({ value: null, uncostedOnTill: 1 });
    expect(tillStockOf({ onHand, sales: null, cost: null })).toBeNull();
    expect(run({ tillStock: null }).daysInventoryOutstanding).toBeNull();
  });

  it("a good the cost read moved counts as reached, and none on hand is null, not 0 days", () => {
    const s = tillStockOf({
      onHand: [{ id: "w-moved", inventoryValue: 50 }],
      sales: { items: [], checks: 1 },
      cost: { items: [{ inventory_id: "w-moved", bottles_out: 1, bottles_back: 0, cost: 5, settled_after_sale: 0, uncosted_out: 0, uncosted_back: 0 }] },
    });
    expect(s?.value).toBe(50);
    expect(tillStockOf({ onHand: [], sales, cost: null })?.value).toBeNull();
  });
});
