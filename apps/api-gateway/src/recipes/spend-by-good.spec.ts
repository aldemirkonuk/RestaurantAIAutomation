import { servesOf, shareOf, spendByGood, type DrinkSales, type SpendDrink, type SpendLine } from "./spend-by-good";

/**
 * r114 drinks g1: Where the drinks money goes, the pure rule: its invariant,
 * a Not priced row never 0, a made line one row, unread drinks left out.
 * The service over two houses' rows is spend-by-good.service.spec.ts.
 */

const good = (id: string, name: string, exact: number | null): SpendLine => ({
  inventoryId: id,
  componentId: null,
  name,
  status: exact === null ? "unpriced" : "priced",
  exact,
});
const made = (id: string, name: string, exact: number | null): SpendLine => ({ inventoryId: null, componentId: id, name, status: exact === null ? "unpriced" : "priced", exact });
const untracked = (name: string): SpendLine => ({ inventoryId: null, componentId: null, name, status: "untracked", exact: null });

function fixture(): { drinks: SpendDrink[]; sales: Map<string, DrinkSales> } {
  const drinks: SpendDrink[] = [
    { id: "d1", name: "Negroni", lines: [good("gin", "Gin", 0.3), good("cam", "Campari", 0.25), good("ver", "Vermouth", 0.125), untracked("Orange peel")] },
    { id: "d2", name: "Gin Sour", lines: [good("gin", "Gin", 0.5), made("mix", "Sour mix", 0.105), good("egg", "Egg white", null)] },
    { id: "d3", name: "G&T", lines: [good("gin", "Gin", 0.5), good("ton", "Tonic", 0.4), good("gin", "Gin", 0.1)] },
    { id: "d4", name: "Refunded", lines: [good("gin", "Gin", 0.5)] },
    { id: "d5", name: "Comped only", lines: [good("cam", "Campari", 0.25)] },
    { id: "d6", name: "Unread", lines: [good("gin", "Gin", 9)] },
    { id: "d7", name: "Nothing sold", lines: [good("gin", "Gin", 9)] },
    { id: "d8", name: "No recipe", lines: null },
  ];
  const sales = new Map<string, DrinkSales>([
    ["d1", { sold: 10, given: 2, unread: 0 }],
    ["d2", { sold: 4.5, given: 0, unread: 0 }],
    ["d3", { sold: 7, given: 1, unread: 0 }],
    ["d4", { sold: -2, given: 0, unread: 0 }],
    ["d5", { sold: -1, given: 3, unread: 0 }],
    ["d6", { sold: 5, given: 1, unread: 2 }],
    ["d7", { sold: 0, given: 0, unread: 0 }],
    ["d8", { sold: 6, given: 0, unread: 0 }],
  ]);
  return { drinks, sales };
}

describe("where the drinks money goes: the rule (r114 drinks g1)", () => {
  it("INVARIANT: the rows sum to each included drink's serves x its priced lines, to six places", () => {
    const { drinks, sales } = fixture();
    const out = spendByGood(drinks, sales, new Map([["mix", ["Lemon", "Sugar"]]]));
    let expected = 0;
    for (const d of drinks) {
      const s = sales.get(d.id)!;
      if (s.unread > 0 || !d.lines || servesOf(s) <= 0) continue;
      expected += servesOf(s) * d.lines.filter((l) => l.status === "priced").reduce((a, l) => a + (l.exact as number), 0);
    }
    const rowSum = out.rows.filter((r) => r.priced).reduce((a, r) => a + (r.spendExact as number), 0);
    expect(rowSum).toBeCloseTo(expected, 6);
    expect(out.totalExact).toBeCloseTo(expected, 6);
    // 12 x 0.675 + 4.5 x 0.605 + 8 x 1.0 + 3 x 0.25 = 8.1 + 2.7225 + 8 + 0.75
    expect(expected).toBeCloseTo(19.5725, 6);
  });

  it("given serves pour real goods: in the spend, and their own figure", () => {
    const { drinks, sales } = fixture();
    const out = spendByGood(drinks, sales);
    const gin = out.rows.find((r) => r.key === "good:gin")!;
    // Negroni 12 x 0.3 + Sour 4.5 x 0.5 + G&T 8 x 0.6 = 3.6 + 2.25 + 4.8
    expect(gin.spendExact).toBeCloseTo(10.65, 6);
    // of which given: Negroni 2 x 0.3 + G&T 1 x 0.6
    expect(gin.givenExact).toBeCloseTo(1.2, 6);
    expect(gin.givenServes).toBe(3);
    const campari = out.rows.find((r) => r.key === "good:cam")!;
    // A refund-heavy window adds no serve; its gifts still poured: 12 x 0.25 + 3 x 0.25.
    expect(campari.spendExact).toBeCloseTo(3.75, 6);
    expect(campari.drinks.map((d) => [d.name, d.serves, d.given])).toEqual([
      ["Negroni", 12, 2],
      ["Comped only", 3, 3],
    ]);
    // Negroni 2 x 0.675 + G&T 1 x 1.0 + Comped only 3 x 0.25
    expect(out.givenExact).toBeCloseTo(1.35 + 1.0 + 0.75, 6);
  });

  it("a drink pouring one good on two lines counts its serves once and both lines' money", () => {
    const gin = spendByGood(fixture().drinks, fixture().sales).rows.find((r) => r.key === "good:gin")!;
    const gt = gin.drinks.find((d) => d.name === "G&T")!;
    expect(gt.serves).toBe(8);
    expect(gt.spendExact).toBeCloseTo(4.8, 6);
    expect(gin.serves).toBe(12 + 4.5 + 8);
  });

  it("an unpriced line is a Not priced row with its serves and no money, never 0", () => {
    const out = spendByGood(fixture().drinks, fixture().sales);
    const egg = out.rows.find((r) => r.inventoryId === "egg")!;
    expect(egg).toMatchObject({ key: "good:egg|unpriced", priced: false, spendExact: null, givenExact: null, serves: 4.5 });
    expect(egg.drinks).toEqual([{ cocktailId: "d2", name: "Gin Sour", serves: 4.5, given: 0, spendExact: null }]);
    expect(shareOf(egg, out.totalExact)).toBeNull();
    // Not priced rows come after every priced row.
    expect(out.rows[out.rows.length - 1].priced).toBe(false);
  });

  it("unpriced lines are counted in leftOut, so the total is said to be of priced lines only (r114 drinks)", () => {
    const out = spendByGood(fixture().drinks, fixture().sales);
    // Gin Sour's egg: one line, its 4.5 serves named once.
    expect(out.leftOut.unpriced).toEqual({ lines: 1, serves: 4.5 });
    const priced = spendByGood(fixture().drinks.filter((d) => d.id !== "d2"), fixture().sales);
    expect(priced.leftOut.unpriced).toEqual({ lines: 0, serves: 0 });
  });

  it("a made line is one row, its goods named with no money split", () => {
    const out = spendByGood(fixture().drinks, fixture().sales, new Map([["mix", ["Lemon", "Sugar"]]]));
    const mix = out.rows.filter((r) => r.componentId === "mix");
    expect(mix).toHaveLength(1);
    expect(mix[0]).toMatchObject({ kind: "made", name: "Sour mix", goods: ["Lemon", "Sugar"] });
    expect(mix[0].spendExact).toBeCloseTo(4.5 * 0.105, 6);
    expect(out.rows.some((r) => r.name === "Lemon" || r.name === "Sugar")).toBe(false);
  });

  it("unread lines leave the drink out, with its serves counted; so does a drink with no recipe", () => {
    const out = spendByGood(fixture().drinks, fixture().sales);
    expect(out.leftOut.unread).toEqual({ drinks: 1, serves: 6, lines: 2 });
    expect(out.leftOut.noRecipe).toEqual({ drinks: 1, serves: 6 });
    expect(out.leftOut.untrackedLines).toBe(1);
    expect(out.rows.flatMap((r) => r.drinks.map((d) => d.name))).not.toContain("Unread");
    // Nothing sold and nothing given adds nothing at all, not even a row.
    expect(out.rows.flatMap((r) => r.drinks.map((d) => d.name))).not.toContain("Nothing sold");
    expect(out.rows.flatMap((r) => r.drinks.map((d) => d.name))).not.toContain("Refunded");
    expect(out.counted).toEqual({ drinks: 4, serves: 12 + 4.5 + 8 + 3 });
  });

  it("rows rank by exact spend; shares are whole percents of the priced spend", () => {
    const out = spendByGood(fixture().drinks, fixture().sales);
    const priced = out.rows.filter((r) => r.priced);
    for (let i = 1; i < priced.length; i++) expect(priced[i - 1].spendExact! >= priced[i].spendExact!).toBe(true);
    expect(priced[0].name).toBe("Gin");
    expect(shareOf(priced[0], out.totalExact)).toBe(Math.round((10.65 / 19.5725) * 100));
  });
});

describe("a negative given net takes nothing off a good (r114 drinks g1 fix)", () => {
  it("sold 10 with given -1 is 10 serves and given 0, never 9 and a negative given figure", () => {
    const drinks: SpendDrink[] = [{ id: "x", name: "Refund", lines: [good("gin", "Gin", 0.5)] }];
    const s: DrinkSales = { sold: 10, given: -1, unread: 0 };
    expect(servesOf(s)).toBe(10);
    const out = spendByGood(drinks, new Map([["x", s]]), new Map());
    expect(out.rows[0]).toMatchObject({ serves: 10, givenServes: 0, givenExact: 0 });
    expect(out.rows[0].spendExact).toBeCloseTo(5, 6);
    expect(out.totalExact).toBeCloseTo(5, 6);
    expect(out.givenExact).toBe(0);
    expect(out.rows[0].drinks[0].given).toBe(0);
  });
});
