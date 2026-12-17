import { compareTillPrices, currencyExponent, mappingKey, tillPrices, TILL_MAX_PAGES, TILL_PAGE_ROWS, type CheckRow, type MenuLineIn } from "./till-price-check";

/**
 * r112 menu-g3, the till's price beside the menu's: the mode against one
 * discount, a glass/bottle/size match is no drift, the money's own exponent
 * (JPY), 1001 checks read in two pages, another house's rows never read or
 * counted, comps and voids left out, an ambiguous name not compared, and the
 * 20-page stop that says how many checks were read.
 */

type Row = Record<string, unknown>;
const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const AT = "2026-11-25T20:00:00.000Z";

const ring = (name: string, price: number, over: Row = {}) => ({ name, qty: 1, price, externalItemId: null, ...over });
const check = (items: Row[], over: Row = {}): CheckRow => ({ restaurant_id: HOUSE, source: "square", closed_at: AT, items, ...over });
const line = (over: Partial<MenuLineIn> = {}): MenuLineIn => ({ id: "m1", name: "Kuzu incik", inventory_item_id: null, by_glass_price: null, bottle_price: 210, printed_sizes: null, ...over });

function rings(name: string, prices: number[], over: Row = {}): CheckRow[] {
  return prices.map((p, i) => check([ring(name, p, over)], { closed_at: `2026-11-${String(19 + (i % 9)).padStart(2, "0")}T20:00:00.000Z` }));
}

const compare = (lines: MenuLineIn[], checks: CheckRow[], mappings = new Map<string, string>(), exponent = 2) =>
  compareTillPrices({ house: HOUSE, lines, checks, mappings, exponent });

describe("compareTillPrices", () => {
  it("reports the till's modal price against one discount, with its count and first ring", () => {
    const out = compare([line()], rings("Kuzu İncik", [220, 220, 220, 220, 220, 198]));
    expect(out).toEqual([
      { menuItemId: "m1", name: "Kuzu incik", tillMinor: 22000, menuMinor: 21000, sales: 5, of: 6, firstSale: "2026-11-19T20:00:00.000Z", pairedBy: "name", tillItems: 1 },
    ]);
  });

  it("says nothing under 5 sales at the mode, or under a 60% share", () => {
    expect(compare([line()], rings("Kuzu incik", [220, 220, 220, 220]))).toEqual([]);
    // 5 of 9 = 56%.
    expect(compare([line()], rings("Kuzu incik", [220, 220, 220, 220, 220, 198, 198, 198, 198]))).toEqual([]);
  });

  it("a till price that equals the glass, the bottle or a printed size is no drift", () => {
    const glass = line({ by_glass_price: 18, bottle_price: 90 });
    expect(compare([glass], rings("Kuzu incik", [18, 18, 18, 18, 18]))).toEqual([]);
    expect(compare([glass], rings("Kuzu incik", [90, 90, 90, 90, 90]))).toEqual([]);
    const sized = line({ bottle_price: null, printed_sizes: [{ label: "50 cl", price: 140 }] });
    expect(compare([sized], rings("Kuzu incik", [140, 140, 140, 140, 140]))).toEqual([]);
    // The nearest printed price is the one said.
    expect(compare([glass], rings("Kuzu incik", [20, 20, 20, 20, 20]))[0]).toMatchObject({ tillMinor: 2000, menuMinor: 1800 });
  });

  it("uses the money's own exponent: yen has no minor digits", () => {
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("try")).toBe(2);
    expect(currencyExponent("KWD")).toBe(3);
    expect(currencyExponent("not money")).toBeNull();
    const out = compare([line({ bottle_price: 1200 })], rings("Kuzu incik", [1300, 1300, 1300, 1300, 1300]), new Map(), 0);
    expect(out[0]).toMatchObject({ tillMinor: 1300, menuMinor: 1200 });
  });

  it("leaves out comps (price <= 0) and voids or refunds (qty <= 0)", () => {
    const checks = [
      ...rings("Kuzu incik", [220, 220, 220, 220, 220]),
      check([ring("Kuzu incik", 0), ring("Kuzu incik", 0), ring("Kuzu incik", 0), ring("Kuzu incik", 0)]),
      check([ring("Kuzu incik", 220, { qty: -1 }), ring("Kuzu incik", 198, { qty: 0 }), ring("Kuzu incik", -220)]),
    ];
    expect(compare([line()], checks)[0]).toMatchObject({ sales: 5, of: 5 });
  });

  it("never counts a row of another house, even when one is handed in", () => {
    const theirs = rings("Kuzu incik", [999, 999, 999, 999, 999, 999, 999]).map((c) => ({ ...c, restaurant_id: OTHER }));
    expect(compare([line()], [...rings("Kuzu incik", [220, 220, 220, 220, 220]), ...theirs])[0]).toMatchObject({ tillMinor: 22000, of: 5 });
  });

  it("does not compare a name that is not unique on both sides", () => {
    // Two current lines print the same name.
    expect(compare([line(), line({ id: "m2" })], rings("Kuzu incik", [220, 220, 220, 220, 220]))).toEqual([]);
    // Two till items share the name (glass and bottle as separate keys).
    const two = [...rings("Barolo", [20, 20, 20, 20, 20], { externalItemId: "sq-glass" }), ...rings("Barolo", [95, 95, 95, 95, 95], { externalItemId: "sq-bottle" })];
    expect(compare([line({ name: "Barolo", bottle_price: 90 })], two)).toEqual([]);
    // Even when both till items ring one price, two items under one name are not one line.
    const same = [...rings("Barolo", [95, 95, 95, 95, 95], { externalItemId: "sq-a" }), ...rings("Barolo", [95], { externalItemId: "sq-b" })];
    expect(compare([line({ name: "Barolo", bottle_price: 90 })], same)).toEqual([]);
    expect(compare([line({ name: "Barolo", bottle_price: 90 })], same.slice(0, 5))).toHaveLength(1);
  });

  it("pairs a linked till item by its good, and never by name as well", () => {
    const mappings = new Map([[mappingKey("*", "sq-1"), "good-1"]]);
    const lamb = line({ inventory_item_id: "good-1", name: "Lamb shank" });
    const out = compare([lamb], rings("Kuzu (POS name)", [220, 220, 220, 220, 220], { externalItemId: "sq-1" }), mappings);
    expect(out[0]).toMatchObject({ menuItemId: "m1", pairedBy: "good", tillMinor: 22000 });
    // Linked to a good this menu does not carry: not paired by its name either.
    const elsewhere = new Map([[mappingKey("square", "sq-1"), "good-9"]]);
    expect(compare([line()], rings("Kuzu incik", [220, 220, 220, 220, 220], { externalItemId: "sq-1" }), elsewhere)).toEqual([]);
  });
});

function fakeDb(tables: Record<string, Row[]>) {
  const calls: Array<{ table: string; eqs: Array<[string, unknown]>; range: [number, number] | null }> = [];
  const db = {
    from(table: string) {
      const call = { table, eqs: [] as Array<[string, unknown]>, range: null as [number, number] | null };
      calls.push(call);
      const keep: Array<(r: Row) => boolean> = [];
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => (call.eqs.push([c, v]), keep.push((r) => r[c] === v), q),
        gte: (c: string, v: unknown) => (keep.push((r) => String(r[c]) >= String(v)), q),
        order: () => q,
        range: (a: number, b: number) => ((call.range = [a, b]), q),
        then(resolve: (v: unknown) => unknown) {
          let out = (tables[table] ?? []).filter((r) => keep.every((k) => k(r)));
          if (call.range) out = out.slice(call.range[0], call.range[1] + 1);
          return Promise.resolve({ data: out, error: null }).then(resolve);
        },
      };
      return q;
    },
  };
  return { db, calls };
}

describe("tillPrices: the read", () => {
  const now = new Date("2026-12-03T12:00:00.000Z");
  const many = (n: number, house = HOUSE) =>
    Array.from({ length: n }, (_, i) => ({ id: `c${i}`, restaurant_id: house, source: "square", voided: false, closed_at: AT, items: [ring("Kuzu incik", 220)] }));

  it("reads 1001 checks in two pages of 1000, each naming the house, not-voided, in the 14 days", async () => {
    const { db, calls } = fakeDb({ pos_checks: [...many(1001), ...many(50, OTHER)], pos_item_mappings: [] });
    const out = await tillPrices(db as never, { house: HOUSE, lines: [line()], currency: "TRY" }, now);
    const reads = calls.filter((c) => c.table === "pos_checks");
    expect(reads.map((c) => c.range)).toEqual([[0, 999], [1000, 1999]]);
    for (const c of [...reads, ...calls.filter((x) => x.table === "pos_item_mappings")]) expect(c.eqs).toContainEqual(["restaurant_id", HOUSE]);
    for (const c of reads) expect(c.eqs).toContainEqual(["voided", false]);
    expect(out).toMatchObject({ checksRead: 1001, said: null, since: "2026-11-19T12:00:00.000Z", exponent: 2 });
    expect(out.lines[0]).toMatchObject({ sales: 1001, of: 1001, tillMinor: 22000 });
  });

  it("stops at 20 pages and says how many of the latest checks it read", async () => {
    const { db, calls } = fakeDb({ pos_checks: many(TILL_MAX_PAGES * TILL_PAGE_ROWS + 5), pos_item_mappings: [] });
    const out = await tillPrices(db as never, { house: HOUSE, lines: [line()], currency: "TRY" }, now);
    expect(calls.filter((c) => c.table === "pos_checks")).toHaveLength(TILL_MAX_PAGES);
    expect(out.said).toBe("read the latest 20000 checks");
  });

  it("with no money set it says so and reads nothing", async () => {
    const { db, calls } = fakeDb({ pos_checks: many(10) });
    const out = await tillPrices(db as never, { house: HOUSE, lines: [line()], currency: null }, now);
    expect(out.lines).toEqual([]);
    expect(out.reason).toContain("no money set");
    expect(calls).toHaveLength(0);
  });
});
