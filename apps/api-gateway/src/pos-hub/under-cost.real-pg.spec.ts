import { createHmac } from "crypto";
import { createClient } from "@supabase/supabase-js";
import type { DatabaseService } from "../database/database.service";
import { PosHubService } from "./pos-hub.service";

/**
 * RUNG UNDER COST against a REAL Postgres through a REAL PostgREST with
 * Supabase's 1000-row cap (r115 invoices-r115-6). The unit spec feeds
 * `underCost` rows by hand; here `getUnderCost` runs unchanged on the
 * production supabase-js client over seeded sales, so the keyset paging, the
 * house-day window, the tenant filter and the check facts are what PostgREST
 * really returns. Every listed check is then read by `getCheckMargin` and
 * must say the same cents.
 *
 * Runs only when UNDER_COST_PGREST_URL and UNDER_COST_PGREST_JWT_SECRET are
 * set, and is SKIPPED in CI (no database there). To run it:
 *   1. pgtest.sh template; CREATE DATABASE r115uc TEMPLATE main_tpl
 *   2. GRANT USAGE ON SCHEMA public, ALL ON ALL TABLES/SEQUENCES TO service_role;
 *      authenticator LOGIN, GRANT service_role TO authenticator
 *   3. docker run postgrest:v14.10 against r115uc with PGRST_JWT_SECRET and
 *      PGRST_DB_MAX_ROWS=1000 (what Supabase sets)
 *   4. UNDER_COST_PGREST_URL=http://127.0.0.1:<port> UNDER_COST_PGREST_JWT_SECRET=... jest <this file>
 * Synthetic rows only; every row goes with its house (ON DELETE CASCADE).
 */

const URL = process.env.UNDER_COST_PGREST_URL;
const SECRET = process.env.UNDER_COST_PGREST_JWT_SECRET;
const run = URL && SECRET ? describe : describe.skip;

const b64 = (v: object | Buffer) =>
  (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString("base64url");
function serviceKey(secret: string): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const body = b64({ role: "service_role", iat: now - 10, exp: now + 3600 });
  return `${head}.${body}.${b64(createHmac("sha256", secret).update(`${head}.${body}`).digest())}`;
}

const id = (n: number) => `b1150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const HA = id(1);
const HB = id(2);
const INV_A = id(3);
const INV_B = id(4);
const BULK = 1001; // one check with more wine lines than one PostgREST page

run("under-cost on a real Postgres (r115-6)", () => {
  const supabase = createClient(URL ?? "http://unset", serviceKey(SECRET ?? "unset"), {
    auth: { persistSession: false, autoRefreshToken: false },
    // PostgREST alone serves at the root; the hosted gateway serves it at /rest/v1.
    global: { fetch: (u: any, init?: any) => fetch(String(u).replace("/rest/v1", ""), init) },
  });
  const db = { getClient: () => supabase } as unknown as DatabaseService;
  const hub = new PosHubService(db);
  const NOW = new Date();
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

  const must = async (p: PromiseLike<{ error: unknown }>, what: string) => {
    const { error } = await p;
    if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  };
  const check = (house: string, ext: string, at: string, items: unknown[], subtotal: number | null, extra: object = {}) => ({
    restaurant_id: house, source: "square", external_check_id: ext, opened_at: at, closed_at: at, items, subtotal, voided: false, ...extra,
  });
  const line = (house: string, inv: string, ext: string, k: string, wine: string, rev: number, cost: number | null, at: string) => ({
    restaurant_id: house, inventory_id: inv, source: "pos", consumption_type: "glass", quantity: 1, volume_ml: 150,
    wine_name: wine, total_revenue: rev, cost_at_sale: cost, notes: `pos:square:${ext}:${k}`, created_at: at,
  });
  const item = (name: string, price: number, extra: object = {}) => ({ name, price, qty: 1, ...extra });

  beforeAll(async () => {
    await supabase.from("restaurants").delete().in("id", [HA, HB]);
    await must(
      supabase.from("restaurants").insert([
        { id: HA, name: "r115 House A", slug: "r115-house-a", timezone: "Europe/Istanbul", currency: "USD" },
        { id: HB, name: "r115 House B", slug: "r115-house-b", timezone: "Europe/Istanbul", currency: "USD" },
      ]),
      "houses",
    );
    const inv = (iid: string, house: string) => ({
      id: iid, restaurant_id: house, kind: "wine", uom: "bottle", display_name: "House Red", identity_provenance: "house_declared",
    });
    await must(supabase.from("restaurant_inventory").insert([inv(INV_A, HA), inv(INV_B, HB)]), "inventory");
    const d2 = ago(2);
    await must(
      supabase.from("pos_checks").insert([
        check(HA, "A-1", d2, [item("House Red", 8)], 8),
        check(HA, "A-2", d2, [item("House Red", 10), item("Anfora", 5)], 15),
        check(HA, "A-3", d2, [item("House Red", 10)], 8), // 20% off the check
        check(HA, "A-4", d2, [item("House Red", 8)], 8, { voided: true }),
        check(HA, "A-5", d2, [item("House Red", 0, { comped: true })], 0),
        check(HA, "A-6", d2, [item("House Red", 12)], null), // discount not stated
        check(HA, "A-7", d2, [item("Well gin", 6)], 6),
        check(HA, "A-8", ago(12), [item("House Red", 8)], 8),
        check(HA, "A-9", ago(40), [item("House Red", 8)], 8),
        check(HA, "A-BULK", d2, Array.from({ length: BULK }, () => item("Well gin", 3)), 3 * BULK),
        // A second till in this house used the same id 40 days ago (the unique
        // key is per source): the check margin cannot tell whose subtotal is
        // whose, so it uses neither; the list must read it the same way.
        { ...check(HA, "A-3", ago(40), [item("House Red", 10)], 10), source: "toast" },
        // Another house, the SAME check id, far under cost: never in A's list.
        check(HB, "A-1", d2, [item("House Red", 1)], 1),
      ]),
      "checks",
    );
    await must(
      supabase.from("wine_consumption_log").insert([
        line(HA, INV_A, "A-1", "a|1:#0", "House Red", 8, 9, d2), // under 1.00
        line(HA, INV_A, "A-2", "a|1:#0", "House Red", 10, 9, d2), // over
        line(HA, INV_A, "A-2", "b|1:#0", "Anfora", 5, 7, d2), // under 2.00
        line(HA, INV_A, "A-3", "a|1:#0", "House Red", 10, 9, d2), // 8 after the discount, but a second till shares A-3: not stated
        line(HA, INV_A, "A-4", "a|1:#0", "House Red", 8, 9, d2), // voided check
        line(HA, INV_A, "A-5", "a|1:#0", "House Red", 0, 9, d2), // comp: given
        line(HA, INV_A, "A-6", "a|1:#0", "House Red", 12, 9, d2), // over at the rung, discount not stated
        line(HA, INV_A, "A-7", "a|1:#0", "Well gin", 6, null, d2), // cost not kept
        line(HA, INV_A, "NOPE", "a|1:#0", "House Red", 8, 9, d2), // no such check
        line(HA, INV_A, "A-8", "a|1:#0", "House Red", 8, 10, ago(12)), // under 2.00, 30 days only
        line(HA, INV_A, "A-9", "a|1:#0", "House Red", 8, 10, ago(40)), // outside both windows
        line(HB, INV_B, "A-1", "a|1:#0", "House Red", 1, 50, d2),
      ]),
      "lines",
    );
    const bulk = Array.from({ length: BULK }, (_, i) => line(HA, INV_A, "A-BULK", `l|${i}:#0`, "Well gin", 3, 4, d2));
    await must(supabase.from("wine_consumption_log").insert(bulk), "bulk lines");
  }, 60_000);

  afterAll(async () => {
    await supabase.from("restaurants").delete().in("id", [HA, HB]);
  });

  /** What getCheckMargin says this check lost on this button, in cents. */
  async function marginUnder(checkId: string, button: string): Promise<number> {
    const m = await hub.getCheckMargin(HA, checkId);
    return m.lines
      .filter((l: any) => l.wine === button && l.costKept && l.revenue !== null && !l.taxWithheld && l.rungRevenue !== 0)
      .map((l: any) => Math.round(l.cost * 100) - Math.round(l.revenue * 100))
      .filter((g: number) => g > 0)
      .reduce((a: number, g: number) => a + g, 0);
  }

  it("7 days: every seeded case lands where the invariant says, past the 1000-row page, one house only", async () => {
    const u = await hub.getUnderCost(HA, 7, NOW);
    expect(u.currency).toBe("USD");
    expect(u.buttons.map((b) => [b.button, b.lines, b.underCents, b.worst])).toEqual([
      ["Well gin", BULK, 100 * BULK, { checkId: "A-BULK", underCents: 100 * BULK }],
      ["Anfora", 1, 200, { checkId: "A-2", underCents: 200 }],
      ["House Red", 1, 100, { checkId: "A-1", underCents: 100 }],
    ]);
    expect(u.linesUnder).toBe(BULK + 2);
    expect(u.underCents).toBe(100 * BULK + 300);
    expect(u.given).toEqual({ lines: 1, costCents: 900 });
    expect(u.apart).toEqual({ taxWithheld: 0, costNotKept: 1, priceNotKept: 0, voided: 1, notOnACheck: 1, discountNotStated: 2 });
  }, 60_000);

  it("30 days takes in the check from 12 days ago, never the one from 40", async () => {
    const u = await hub.getUnderCost(HA, 30, NOW);
    const red = u.buttons.find((b) => b.button === "House Red");
    expect(red).toEqual({ button: "House Red", lines: 2, underCents: 300, worst: { checkId: "A-8", underCents: 200 } });
  }, 60_000);

  it("each listed check says the same cents when its margin is opened", async () => {
    const u = await hub.getUnderCost(HA, 30, NOW);
    for (const [checkId, button, cents] of [
      ["A-1", "House Red", 100],
      ["A-2", "Anfora", 200],
      ["A-3", "House Red", 0], // not in the list, and not under when opened
      ["A-8", "House Red", 200],
      ["A-BULK", "Well gin", 100 * BULK],
    ] as const) {
      expect([checkId, await marginUnder(checkId, button)]).toEqual([checkId, cents]);
    }
    expect(u.underCents).toBe(100 * BULK + 500);
    expect(u.buttons.some((b) => b.worst.checkId === "A-3")).toBe(false);
  }, 60_000);
});
