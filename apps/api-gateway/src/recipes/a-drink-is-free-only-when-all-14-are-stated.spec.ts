/**
 * r111 drinks-r111-3 (DD-r110-41, #922): the one free-of-allergens rule, from the real item_allergens table to the
 * web's verdict. The table's CHECK list (#922's migration) is the gateway's 14 keys. Two seeded drinks then go
 * through rowAllergens, the gateway's sheet rule, as rows shaped like that table: one where every line states all
 * 14 free, and one where a line states only some. A failed read is the third case. The answers are the fixture
 * that allergenRule.tables.test.ts (web) reads, so "free" on any surface is pinned to this chain, not to a mock.
 * supabase/tests/drinks_allergen_free_rule_test.sql runs the same seed and the gateway's read on Postgres.
 */
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { rowAllergens } from "./dishes.service";
import { ALLERGENS } from "./recipe-nutrition";

const ROOT = join(__dirname, "../../../..");
const FIXTURE = join(ROOT, "apps/web/src/pages/cellar/next/recipe/allergenRule.tables.fixture.json");

const GIN = "a0000000-0000-4000-8000-000000000001";
const TONIC = "a0000000-0000-4000-8000-000000000002";
const LEMON = "a0000000-0000-4000-8000-000000000003";

/** Rows as `select inventory_id, allergen, status from item_allergens where restaurant_id = $1 and inventory_id in (...)` answers. */
const tableRows = [
  ...ALLERGENS.map((allergen) => ({ inventory_id: GIN, allergen, status: "free" })),
  ...ALLERGENS.map((allergen) => ({ inventory_id: TONIC, allergen, status: "free" })),
  // The lemon juice states three, and is silent on the other eleven: a partial read.
  ...["gluten", "milk", "eggs"].map((allergen) => ({ inventory_id: LEMON, allergen, status: "free" })),
];
const grouped = () => {
  const m = new Map<string, Array<{ allergen: string; status: string }>>();
  for (const r of tableRows) m.set(r.inventory_id, [...(m.get(r.inventory_id) ?? []), { allergen: r.allergen, status: r.status }]);
  return m;
};
const line = (label: string, inventory_id: string) => ({ label, role: "stocked", inventory_id, qty_base: 300, base_unit: "ml10" });

const freeDrink = [line("Gin", GIN), line("Tonic", TONIC)];
const partialDrink = [line("Gin", GIN), line("Lemon juice", LEMON)];

describe("a drink is free of allergens only when every line states all 14 free", () => {
  it("the item_allergens CHECK list in #922's migration is exactly the gateway's 14", () => {
    const dir = join(ROOT, "supabase/migrations");
    const file = readdirSync(dir).find((f) => f.endsWith("_a_good_says_what_is_in_it.sql"));
    expect(file).toBeDefined();
    const sql = readFileSync(join(dir, file!), "utf8");
    const check = /allergen TEXT NOT NULL CHECK \(allergen IN \(([^)]*)\)\)/.exec(sql);
    expect(check).not.toBeNull();
    const keys = [...check![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(keys).toEqual([...ALLERGENS]);
  });

  it("the seeded drinks give the answers the web reads, and only the all-free one has no silent line", () => {
    const free = rowAllergens(freeDrink, 1, grouped());
    const partial = rowAllergens(partialDrink, 1, grouped());
    const unread = rowAllergens(partialDrink, 1, null);
    expect(free).toMatchObject({ readable: true, unstatedBy: [] });
    expect(Object.values((free as { status: Record<string, string> }).status).every((s) => s === "free")).toBe(true);
    expect(partial).toMatchObject({ readable: true, unstatedBy: ["Lemon juice"] });
    expect((partial as { status: Record<string, string> }).status.gluten).toBe("free");
    expect((partial as { status: Record<string, string> }).status.sulphites).not.toBe("free");
    expect(unread).toEqual({ readable: false });
    expect(JSON.parse(readFileSync(FIXTURE, "utf8"))).toEqual({ free, partial, unread });
  });
});
