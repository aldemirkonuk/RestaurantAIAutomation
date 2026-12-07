/**
 * Where it went (r113 inventory g1): the Usage card's 30 house days split by
 * what took the stock. The rows below are shaped as the writers write them:
 * record_recipe_draw's sale row carries {cocktail_id, recipe_version_id,
 * sale_key} (20271020110000:191); its void is a 'return' carrying {sale_key}
 * (20271020120000:131); a whole-bottle POS sale carries its key in idempotency_key
 * with no metadata (pos-hub.service.ts:1764); a glass pour's sale row is
 * record_glass_pour's {pours, pour_ml, bottles_opened} with NO key and NO
 * cocktail_id (20290406101000:155), and its void is a 'return' keyed by the
 * pour's key (20290406100700:156).
 *
 * INVARIANT pinned in every case: total = sum of groups, and the sale groups
 * sum to (minus every sale row) minus (every keyed void) in the window.
 */
import { DatabaseService } from "../database/database.service";
import { InventoryService } from "./inventory.service";
import { bucketActivity, pouredBy, splitBySource, type LedgerRow, type SourceSplit } from "./item-activity-days";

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
  // a till button sold the gin itself, whole bottles, no recipe: the key rides the column
  { quantity_change: -4, transaction_type: "sale", ...at("2026-12-04T19:00:00Z"), idempotency_key: "k-bottle" },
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

/**
 * The one rule (r114 inventory-6): the sale groups equal the Usage figure's own
 * sold_30d formula (20270802100000:81-84: sales out less positive returns),
 * written out here WITHOUT saleMove, and equal the days30 sold bars of the
 * same rows (bucketActivity), so the card, its bars and the split agree.
 */
function saleInvariant(rs: LedgerRow[], s: SourceSplit) {
  const q = (r: LedgerRow) => Number(r.quantity_change);
  const out = rs.filter((r) => r.transaction_type === "sale" && q(r) < 0).reduce((n, r) => n - q(r), 0);
  const back = rs.filter((r) => r.transaction_type === "return" && q(r) > 0).reduce((n, r) => n + q(r), 0);
  const saleGroups = s.groups
    .filter((g) => ["drink", "dish", "poured", "till", "void_before_window"].includes(g.kind))
    .reduce((n, g) => n + g.qty, 0);
  expect(saleGroups).toBe(out - back);
  expect(bucketActivity(rs, TZ, NOW).days30.reduce((n, d) => n + d.sold, 0)).toBe(saleGroups);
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

  it("a whole-bottle sale keyed in idempotency_key is netted by its same-night void, not sent to 'before the window'", () => {
    const rs: LedgerRow[] = [
      { quantity_change: -3, transaction_type: "sale", ...at("2026-12-05T20:00:00Z"), idempotency_key: "k-bottle" },
      { quantity_change: 1, transaction_type: "return", ...at("2026-12-05T21:00:00Z"), metadata: { sale_key: "k-bottle" } },
    ];
    const s = splitBySource(rs, TZ, NOW);
    expect(qty(s, "till")).toBe(2);
    expect(qty(s, "void_before_window")).toBeUndefined();
    saleInvariant(rs, s);
  });

  it("record_glass_pour's sale row (no cocktail_id, no key) is 'poured', never 'sold as itself at the till'", () => {
    const rs: LedgerRow[] = [
      { quantity_change: -2, transaction_type: "sale", ...at("2026-12-05T20:00:00Z"), metadata: { pours: 40, pour_ml: 45, bottles_opened: 2 } },
    ];
    const s = splitBySource(rs, TZ, NOW);
    expect(qty(s, "poured")).toBe(2);
    expect(qty(s, "till")).toBeUndefined();
    expect(qty(s, "drink")).toBeUndefined();
    saleInvariant(rs, s);
  });

  it("a pour void (return_glass_pour / reverse_recipe_draw) nets poured; the sale row has no key to find", () => {
    const rs: LedgerRow[] = [
      { quantity_change: -3, transaction_type: "sale", ...at("2026-12-05T20:00:00Z"), metadata: { pours: 60, pour_ml: 45, bottles_opened: 3 } },
      { quantity_change: 1, transaction_type: "return", ...at("2026-12-05T21:00:00Z"), metadata: { pours: 20, pour_ml: 45, bottles_folded: 1, sale_key: "k-pour" } },
      { quantity_change: 1, transaction_type: "return", ...at("2026-12-05T22:00:00Z"), metadata: { sale_key: "k-r", voids: "k-r:r:i:pour", ml_returned: 700, bottles_restored: 1 } },
    ];
    const s = splitBySource(rs, TZ, NOW);
    expect(qty(s, "poured")).toBe(1); // 3 opened, 1 folded back by each void
    expect(qty(s, "void_before_window")).toBeUndefined();
    saleInvariant(rs, s);
  });

  it("names which drinks drew a poured good's ml, net of their voids; a dish's recipes share one line", () => {
    const by = pouredBy([
      { cocktail_id: NEGRONI, units: 1500 },
      { cocktail_id: NEGRONI, units: 500, units_returned: 100 },
      { cocktail_id: null, units: 300 },
      { cocktail_id: SPRITZ, units: 90, units_returned: 90 },
    ]);
    expect(by).toEqual([{ cocktailId: NEGRONI, ml: 1900 }, { ml: 300 }]);
  });

  it("an orphan void, an unkeyed return back and an old positive sale row: the split, the bars and the Usage figure give ONE sold (r114 inventory-6)", () => {
    const rs: LedgerRow[] = [
      ...Array.from({ length: 38 }, (_, i): LedgerRow => ({ quantity_change: -1, transaction_type: "sale", ...at(`2026-12-0${1 + (i % 6)}T18:00:00Z`), idempotency_key: `k-${i}` })),
      // the r113 walk's row: a positive SALE (an old void form). Not a void, so 38 stays 38 on both
      { quantity_change: 1, transaction_type: "sale", ...at("2026-12-06T19:00:00Z"), idempotency_key: "k-orphan" },
      // a void whose sale is older than the window, and a return back with no key
      { quantity_change: 2, transaction_type: "return", ...at("2026-12-02T10:00:00Z"), metadata: { sale_key: "k-gone" } },
      { quantity_change: 3, transaction_type: "return", ...at("2026-12-03T10:00:00Z") },
      // a void of one of the 38, the same night
      { quantity_change: 1, transaction_type: "return", ...at("2026-12-06T23:00:00Z"), metadata: { sale_key: "k-5" } },
    ];
    const s = splitBySource(rs, TZ, NOW);
    expect(qty(s, "till")).toBe(37);
    expect(qty(s, "void_before_window")).toBe(-5);
    expect(qty(s, "other")).toBe(-1);
    saleInvariant(rs, s);
  });

  it("a truncated read withholds the total but still lists the groups it read", () => {
    const s = splitBySource(rows, TZ, NOW, true);
    expect(s.truncated).toBe(true);
    expect(s.total).toBeNull();
    expect(qty(s, "drink", SPRITZ)).toBe(3);
  });
});

describe("the activity door names the drinks in this house only", () => {
  function door(cocktails: { data: unknown; error: unknown }, ledger: LedgerRow[], pageFull = false, draws?: { data: unknown; error: unknown }) {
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
        if (t === "recipe_draws") {
          const q: Record<string, unknown> = {};
          Object.assign(q, {
            select: () => q,
            eq: (c: string, v: unknown) => (filters.push([t, c, v]), q),
            gte: () => q,
            order: () => q,
            range: (from: number) => Promise.resolve(draws && from === 0 ? draws : { data: [], error: null }),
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

  it("a poured good's drinks come from this house's recipe_draws; a failed read says they are unread, never none", async () => {
    const pour: LedgerRow[] = [{ quantity_change: -2, transaction_type: "sale", ...at("2026-12-05T20:00:00Z"), metadata: { pours: 40, pour_ml: 45, bottles_opened: 2 } }];
    type Door = { split: { groups: Array<{ kind: string }>; pouredBy: Array<{ cocktailId?: string; ml: number; name?: string | null }> | null } };
    const ok = door(
      { data: [{ id: NEGRONI, name: "negroni", display_name: "Negroni" }], error: null },
      pour,
      false,
      { data: [{ cocktail_id: NEGRONI, units: 1800, units_returned: null }], error: null },
    );
    const a = (await ok.svc.getItemActivity("house-a", "item-1")) as Door;
    expect(a.split.groups.map((g) => g.kind)).toEqual(["poured"]);
    expect(a.split.pouredBy).toEqual([{ cocktailId: NEGRONI, ml: 1800, name: "Negroni" }]);
    expect(ok.filters).toContainEqual(["recipe_draws", "restaurant_id", "house-a"]);
    expect(ok.filters).toContainEqual(["recipe_draws", "inventory_id", "item-1"]);
    const down = door({ data: [], error: null }, pour, false, { data: null, error: { message: "down" } });
    const b = (await down.svc.getItemActivity("house-a", "item-1")) as Door;
    expect(b.split.pouredBy).toBeNull();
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
