/**
 * r115 invoices-r115-4: GET /procurement/credits/stats reads every claim.
 * PostgREST answers at most max_rows = 1000 (supabase/config.toml) however
 * large a .limit() asks, so the old single .limit(5000) read summed an
 * arbitrary 1,000 claims and its `capped` (>= 5000) could never be true.
 *
 * The fake below is PostgREST as far as this route uses it: eq, gt, order by
 * id, the exact count when a read asks for it, and a limit that never returns
 * more than max_rows.
 */
import { CreditsController } from "./credits.controller";

type Row = Record<string, unknown>;
const MAX_ROWS = 1000;

function postgrest(rows: Row[], log: { reads: number; asked: number[] }, failAt = -1, says = true) {
  const make = () => {
    let gt: string | null = null;
    let counted = false;
    const b: any = {
      select: (_cols: string, o?: { count?: string }) => {
        counted = says && o?.count === "exact";
        return b;
      },
      eq: () => b,
      order: () => b,
      gt: (_c: string, v: string) => {
        gt = v;
        return b;
      },
      limit: (n: number) => {
        log.asked.push(n);
        const read = log.reads++;
        if (read === failAt) return Promise.resolve({ data: null, error: { message: "page refused" } });
        const sorted = [...rows].sort((x, y) => String(x.id).localeCompare(String(y.id)));
        const after = gt === null ? sorted : sorted.filter((r) => String(r.id) > (gt as string));
        return Promise.resolve({
          data: after.slice(0, Math.min(n, MAX_ROWS)),
          error: null,
          count: counted ? after.length : null,
        });
      },
    };
    return b;
  };
  return { getClient: () => ({ from: () => make() }) };
}

const user = { userId: "u1", restaurantId: "r1" };
const claim = (i: number, o: Row = {}): Row => ({
  id: `c${String(i).padStart(6, "0")}`,
  state: "open",
  claimed_amount: "10.00",
  credited_amount: null,
  credit_document_id: null,
  opened_at: "2026-09-01T00:00:00.000Z",
  self_evidenced: false,
  currency: "TRY",
  ...o,
});
const controller = (db: unknown, letters: unknown = {}) =>
  new CreditsController(db as never, letters as never, {} as never);

describe("credits stats read every claim, past max_rows", () => {
  it("a house with 2,500 claims sums all of them and is not capped", async () => {
    const log = { reads: 0, asked: [] as number[] };
    const rows = Array.from({ length: 2500 }, (_, i) =>
      claim(i, i === 2499 ? { state: "credited", credited_amount: "7.00", credit_document_id: "d1" } : {}),
    );
    const s: any = await controller(postgrest(rows, log)).stats(user);
    expect(s.rowsCounted).toBe(2500);
    expect(s.capped).toBe(false);
    expect(s.byCurrency.TRY.outstanding).toBe(24990);
    // the last claim, in id order, sits past the first 1,000: it is counted
    expect(s.byCurrency.TRY.recovered).toBe(7);
    expect(log.reads).toBe(3);
    expect(log.asked.every((n) => n <= MAX_ROWS)).toBe(true);
  });

  it("exactly 1,000 claims read a second, empty page and are not capped", async () => {
    const log = { reads: 0, asked: [] as number[] };
    const s: any = await controller(postgrest(Array.from({ length: 1000 }, (_, i) => claim(i)), log)).stats(user);
    expect(s.rowsCounted).toBe(1000);
    expect(s.capped).toBe(false);
    expect(log.reads).toBe(2);
  });

  it("stops after 50 full pages and says the figures are a floor", async () => {
    const log = { reads: 0, asked: [] as number[] };
    const rows = Array.from({ length: 50001 }, (_, i) => claim(i));
    const s: any = await controller(postgrest(rows, log)).stats(user);
    expect(log.reads).toBe(50);
    expect(s.rowsCounted).toBe(50000);
    expect(s.capped).toBe(true);
  });

  it("a refused later page fails the route, never a short sum", async () => {
    const log = { reads: 0, asked: [] as number[] };
    const rows = Array.from({ length: 1500 }, (_, i) => claim(i));
    await expect(controller(postgrest(rows, log, 1)).stats(user)).rejects.toThrow("page refused");
  });
});

describe("the chase list says when there is more", () => {
  const letters = { lettersForCredits: async () => ({ byCredit: {}, capped: false }) };

  it("returns the oldest 200 of 450 and hasMore true", async () => {
    const log = { reads: 0, asked: [] as number[] };
    const out: any = await controller(postgrest(Array.from({ length: 450 }, (_, i) => claim(i)), log), letters).list(user);
    expect(log.asked).toEqual([200]);
    expect(out.items).toHaveLength(200);
    expect(out.hasMore).toBe(true);
  });

  it("200 claims exactly are all of them: hasMore false", async () => {
    const log = { reads: 0, asked: [] as number[] };
    const out: any = await controller(postgrest(Array.from({ length: 200 }, (_, i) => claim(i)), log), letters).list(user);
    expect(out.items).toHaveLength(200);
    expect(out.hasMore).toBe(false);
  });

  it("a read that does not say its count is unknown, never 'that is all'", async () => {
    const log = { reads: 0, asked: [] as number[] };
    const out: any = await controller(postgrest(Array.from({ length: 450 }, (_, i) => claim(i)), log, -1, false), letters).list(user);
    expect(out.items).toHaveLength(200);
    expect(out.hasMore).toBeNull();
  });
});
