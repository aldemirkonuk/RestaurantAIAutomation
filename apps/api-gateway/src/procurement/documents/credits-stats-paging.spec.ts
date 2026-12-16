/**
 * GET /procurement/credits/stats must read every claim. PostgREST answers at
 * most max_rows = 1000 (supabase/config.toml) however large .limit() asks, so
 * the old single read returned an arbitrary 1000 and `capped` was never true.
 */
import { CreditsController } from "./credits.controller";

type Row = Record<string, unknown>;
const MAX_ROWS = 1000;

function over(rows: Row[], calls: { ranges: Array<[number, number]> }) {
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    // A single-shot read the way the old code did it: honours max_rows.
    limit: (n: number) =>
      Promise.resolve({ data: rows.slice(0, Math.min(n, MAX_ROWS)), error: null }),
    range: (from: number, to: number) => {
      calls.ranges.push([from, to]);
      return Promise.resolve({
        data: rows.slice(from, Math.min(to + 1, from + MAX_ROWS)),
        error: null,
      });
    },
  };
  const db = { getClient: () => ({ from: () => builder }) };
  return new CreditsController(db as never, {} as never, {} as never);
}

const user = { userId: "u1", restaurantId: "r1" };
const claim = (i: number): Row => ({
  id: `c${String(i).padStart(6, "0")}`,
  state: "open",
  claimed_amount: "10.00",
  credited_amount: null,
  credit_document_id: null,
  opened_at: "2026-09-01T00:00:00.000Z",
  self_evidenced: false,
  currency: "TRY",
});

describe("CreditsController.stats paging", () => {
  it("2,500 claims give exact sums and capped false", async () => {
    const calls = { ranges: [] as Array<[number, number]> };
    const rows = Array.from({ length: 2500 }, (_, i) => claim(i));
    const s: any = await over(rows, calls).stats(user);
    expect(s.rowsCounted).toBe(2500);
    expect(s.capped).toBe(false);
    expect(s.byCurrency.TRY.outstanding).toBe(25000);
    expect(calls.ranges.length).toBe(3);
  });

  it("stops at 50 pages and says capped", async () => {
    const calls = { ranges: [] as Array<[number, number]> };
    const rows = Array.from({ length: 51000 }, (_, i) => claim(i));
    const s: any = await over(rows, calls).stats(user);
    expect(calls.ranges.length).toBe(50);
    expect(s.rowsCounted).toBe(50000);
    expect(s.capped).toBe(true);
  });

  it("an error on a later page is thrown, not summed short", async () => {
    const builder: any = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      range: (from: number) =>
        Promise.resolve(
          from === 0
            ? { data: Array.from({ length: 1000 }, (_, i) => claim(i)), error: null }
            : { data: null, error: { message: "boom" } },
        ),
    };
    const c = new CreditsController(
      { getClient: () => ({ from: () => builder }) } as never,
      {} as never,
      {} as never,
    );
    await expect(c.stats(user)).rejects.toThrow("boom");
  });
});

describe("CreditsController.list window", () => {
  it("asks for 201 and says hasMore, returning 200", async () => {
    let asked = 0;
    const builder: any = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: (n: number) => {
        asked = n;
        return Promise.resolve({
          data: Array.from({ length: 201 }, (_, i) => claim(i)),
          error: null,
        });
      },
    };
    const letters = { lettersForCredits: async () => ({ byCredit: {}, capped: false }) };
    const c = new CreditsController(
      { getClient: () => ({ from: () => builder }) } as never,
      letters as never,
      {} as never,
    );
    const out: any = await c.list(user);
    expect(asked).toBe(201);
    expect(out.items.length).toBe(200);
    expect(out.hasMore).toBe(true);
  });
});
