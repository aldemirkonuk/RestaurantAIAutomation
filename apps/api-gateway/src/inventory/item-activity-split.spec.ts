/**
 * Where it went (r113 inventory g1): the Usage card's 30 house days split by
 * what took the stock. The rows below are shaped as the writers write them:
 * record_recipe_draw's sale row carries {cocktail_id, recipe_version_id,
 * sale_key} (20271020110000:191); its void is a 'return' carrying {sale_key}
 * (20271020120000:131); a till button's own sale row carries no cocktail_id.
 *
 * INVARIANT pinned in every case: total = sum of groups, and the sale groups
 * sum to (minus every sale row) minus (every keyed void) in the window.
 */
import { DatabaseService } from "../database/database.service";
import { InventoryService } from "./inventory.service";
import { splitBySource, type LedgerRow, type SourceSplit } from "./item-activity-days";

const NOW = new Date("2026-12-07T12:00:00Z");
const TZ = "Europe/Istanbul";
const NEGRONI = "c0c0c0c0-0000-0000-0000-000000000001";
const SPRITZ = "c0c0c0c0-0000-0000-0000-000000000002";
const at = (iso: string) => ({ transaction_date: iso, created_at: iso });

const rows: LedgerRow[] = [
  // two Negronis and a Spritz drew this gin through their recipes
  { quantity_change: -2, transaction_type: "sale", ...at("2026-12-05T20:00:00Z"), metadata: { cocktail_id: NEGRONI, recipe_version_id: "v1", sale_key: "k-a" } },
  { quantity_change: -1, transaction_type: "sale", ...at("2026-12-06T20:00:00Z"), metadata: { cocktail_id: NEGRONI, recipe_version_id: "v1", sale_key: "k-b" } },
  { quantity_change: -3, transaction_type: "sale", ...at("2026-12-06T21:00:00Z"), metadata: { cocktail_id: SPRITZ, recipe_version_id: "v2", sale_key: "k-c" } },
  // a till button sold the gin itself (no recipe)
  { quantity_change: -4, transaction_type: "sale", ...at("2026-12-04T19:00:00Z"), metadata: { pours: 1, pour_ml: 50, bottles_opened: 4 } },
  // the Negroni of k-b was voided: its draw comes back as a keyed return
  { quantity_change: 1, transaction_type: "return", ...at("2026-12-06T22:00:00Z"), metadata: { sale_key: "k-b", voids: "k-b:r:x:book" } },
  // a void whose sale is older than the 30 days
  { quantity_change: 2, transaction_type: "return", ...at("2026-12-01T10:00:00Z"), metadata: { sale_key: "k-old" } },
  // a return to the vendor: not a void, not on the chart
  { quantity_change: -6, transaction_type: "return", ...at("2026-12-02T10:00:00Z"), metadata: { reason: "vendor credit" } },
  { quantity_change: -1, transaction_type: "waste", ...at("2026-12-03T10:00:00Z") },
  { quantity_change: -1, transaction_type: "comp", ...at("2026-12-03T11:00:00Z") },
  { quantity_change: -2, transaction_type: "adjustment", ...at("2026-12-03T12:00:00Z") },
  { quantity_change: 1, transaction_type: "correction", ...at("2026-12-03T13:00:00Z") },
  // a purchase is stock IN, never a group
  { quantity_change: 12, transaction_type: "purchase", ...at("2026-12-02T09:00:00Z") },
];

const qty = (s: SourceSplit, kind: string, cocktailId?: string) =>
  s.groups.find((g) => g.kind === kind && (cocktailId === undefined || g.cocktailId === cocktailId))?.qty;

function saleInvariant(rs: LedgerRow[], s: SourceSplit) {
  const sold = rs.filter((r) => r.transaction_type === "sale").reduce((n, r) => n - Number(r.quantity_change), 0);
  const voidsBack = rs
    .filter((r) => r.transaction_type === "return" && (r.metadata as { sale_key?: string } | undefined)?.sale_key)
    .reduce((n, r) => n + Number(r.quantity_change), 0);
  const saleGroups = s.groups
    .filter((g) => ["drink", "dish", "till", "void_before_window"].includes(g.kind))
    .reduce((n, g) => n + g.qty, 0);
  expect(saleGroups).toBe(sold - voidsBack);
  if (s.total !== null) expect(s.total).toBe(s.groups.reduce((n, g) => n + g.qty, 0));
}

describe("splitBySource: what took the stock, over the same 30 house days", () => {
  it("splits by drink recipe, the till, write-offs and counts; a keyed void nets its own sale's drink", () => {
    const s = splitBySource(rows, TZ, NOW);
    expect(qty(s, "drink", NEGRONI)).toBe(2); // 2 + 1 sold, 1 given back by the void of k-b
    expect(qty(s, "drink", SPRITZ)).toBe(3);
    expect(qty(s, "till")).toBe(4);
    expect(qty(s, "wasted")).toBe(1);
    expect(qty(s, "given")).toBe(1);
    expect(qty(s, "short")).toBe(2);
    expect(qty(s, "over")).toBe(-1);
    expect(s.groups.some((g) => g.kind === "dish")).toBe(false);
    expect(s.total).toBe(2 + 3 + 4 - 2 + 1 + 1 + 2 - 1);
    saleInvariant(rows, s);
  });

  it("a void whose sale is before the window is its own group, never dropped and never another drink's", () => {
    const s = splitBySource(rows, TZ, NOW);
    expect(qty(s, "void_before_window")).toBe(-2);
    // the vendor return (no sale_key) is in no group at all
    expect(s.groups.reduce((n, g) => n + g.qty, 0)).toBe(s.total);
  });

  it("a void nets the till group when its sale was a till button's, not a drink", () => {
    const rs: LedgerRow[] = [
      { quantity_change: -3, transaction_type: "sale", ...at("2026-12-05T20:00:00Z"), metadata: { sale_key: "k-t" } },
      { quantity_change: -2, transaction_type: "sale", ...at("2026-12-05T20:05:00Z"), metadata: { cocktail_id: NEGRONI, sale_key: "k-n" } },
      { quantity_change: 1, transaction_type: "return", ...at("2026-12-05T21:00:00Z"), metadata: { sale_key: "k-t" } },
    ];
    const s = splitBySource(rs, TZ, NOW);
    expect(qty(s, "till")).toBe(2);
    expect(qty(s, "drink", NEGRONI)).toBe(2);
    saleInvariant(rs, s);
  });

  it("a sale outside the 30 house days does not count, and its void goes to before-the-window", () => {
    const rs: LedgerRow[] = [
      { quantity_change: -5, transaction_type: "sale", ...at("2026-11-06T20:00:00Z"), metadata: { cocktail_id: NEGRONI, sale_key: "k-early" } },
      { quantity_change: 5, transaction_type: "return", ...at("2026-12-06T20:00:00Z"), metadata: { sale_key: "k-early" } },
    ];
    const s = splitBySource(rs, TZ, NOW);
    expect(qty(s, "drink", NEGRONI)).toBeUndefined();
    expect(qty(s, "void_before_window")).toBe(-5);
  });

  it("a recipe sale with no drink (a dish's recipe) is never 'sold as itself'", () => {
    const rs: LedgerRow[] = [{ quantity_change: -1, transaction_type: "sale", ...at("2026-12-05T20:00:00Z"), metadata: { recipe_version_id: "vd", sale_key: "k-d" } }];
    const s = splitBySource(rs, TZ, NOW);
    expect(qty(s, "dish")).toBe(1);
    expect(qty(s, "till")).toBeUndefined();
  });

  it("a truncated read withholds the total but still lists the groups it read", () => {
    const s = splitBySource(rows, TZ, NOW, true);
    expect(s.truncated).toBe(true);
    expect(s.total).toBeNull();
    expect(qty(s, "drink", SPRITZ)).toBe(3);
  });
});

describe("the activity door names the drinks in this house only", () => {
  function door(cocktails: { data: unknown; error: unknown }, ledger: LedgerRow[], pageFull = false) {
    const filters: Array<[string, string, unknown]> = [];
    const client = {
      from: (t: string) => {
        if (t === "restaurants")
          return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { timezone: TZ }, error: null }) }) }) };
        if (t === "inventory_transactions") {
          const q: Record<string, unknown> = {};
          const chain = () => q;
          Object.assign(q, {
            select: (cols: string) => (filters.push([t, "select", cols]), q),
            eq: chain,
            gte: chain,
            order: chain,
            range: (from: number) =>
              Promise.resolve({ data: pageFull ? (from < 50_000 ? Array(1000).fill(ledger[0]) : []) : from === 0 ? ledger : [], error: null }),
          });
          return q;
        }
        if (t === "cocktails") {
          const q: Record<string, unknown> = {};
          Object.assign(q, {
            select: () => q,
            eq: (c: string, v: unknown) => (filters.push([t, c, v]), q),
            is: () => q,
            in: (c: string, v: unknown) => (filters.push([t, c, v]), Promise.resolve(cocktails)),
          });
          return q;
        }
        throw new Error(`unexpected table ${t}`);
      },
    };
    return { svc: new InventoryService({ getClient: () => client } as unknown as DatabaseService), filters };
  }

  it("reads the ledger's metadata and names only this house's drinks; a gone drink is null, never its id", async () => {
    const { svc, filters } = door({ data: [{ id: NEGRONI, name: "negroni", display_name: "Negroni" }], error: null }, rows);
    const a = (await svc.getItemActivity("house-a", "item-1")) as { split: { groups: Array<{ cocktailId?: string; name?: string | null }>; namesReadable: boolean } };
    expect(filters).toContainEqual(["inventory_transactions", "select", expect.stringContaining("metadata")]);
    expect(filters).toContainEqual(["cocktails", "restaurant_id", "house-a"]);
    expect(filters).toContainEqual(["cocktails", "id", expect.arrayContaining([NEGRONI, SPRITZ])]);
    expect(a.split.namesReadable).toBe(true);
    expect(a.split.groups.find((g) => g.cocktailId === NEGRONI)?.name).toBe("Negroni");
    // SPRITZ is another house's (or deleted): the read did not return it
    expect(a.split.groups.find((g) => g.cocktailId === SPRITZ)?.name).toBeNull();
  });

  it("a failed name read says the names are unread", async () => {
    const { svc } = door({ data: null, error: { message: "down" } }, rows);
    const a = (await svc.getItemActivity("house-a", "item-1")) as { split: { namesReadable: boolean } };
    expect(a.split.namesReadable).toBe(false);
  });

  it("past 50,000 movements the split withholds its total", async () => {
    const { svc } = door({ data: [], error: null }, rows, true);
    const a = (await svc.getItemActivity("house-a", "item-1")) as { truncated: boolean; split: { total: number | null; truncated: boolean } };
    expect(a.truncated).toBe(true);
    expect(a.split.truncated).toBe(true);
    expect(a.split.total).toBeNull();
  });
});
