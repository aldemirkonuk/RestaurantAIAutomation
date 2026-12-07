/**
 * r112 invoices-r112-g1: a day brought in from the till's day export
 * (`day:YYYY-MM-DD`) never also carries the till's own checks. Every fixture
 * is SYNTHETIC.
 */
import { DatabaseService } from "../database/database.service";
import { PosHubService } from "./pos-hub.service";

type Row = Record<string, any>;

describe("ingestChecks refuses a till check closed inside an imported day", () => {
  function hub(read: { data?: Row[]; error?: string }) {
    const upserts: Row[] = [];
    const reads: Row[] = [];
    const client: any = {
      from(table: string) {
        const f: Row = { table };
        const q: any = {
          select: () => q,
          eq: (c: string, v: any) => ((f[c] = v), q),
          in: async (c: string, v: any) => {
            f[c] = v;
            if (table === "pos_checks") {
              reads.push(f);
              return { data: read.data ?? [], error: read.error ? { message: read.error } : null };
            }
            return { data: [], error: null };
          },
          then: (resolve: any, reject: any) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
          upsert: async (row: Row) => (upserts.push(row), { error: null }),
        };
        return q;
      },
      rpc: async () => ({ data: null, error: null }),
    };
    return { service: new PosHubService({ getClient: () => client } as unknown as DatabaseService), upserts, reads };
  }
  const till = (id: string, closedAt: string) => ({ externalCheckId: id, openedAt: closedAt, closedAt, items: [] });
  const day = { external_check_id: "day:2026-11-20", opened_at: "2026-11-19T21:00:00.000Z", closed_at: "2026-11-20T20:59:59.000Z" };

  it("in one read per batch, refuses the check inside the day and stores the one outside", async () => {
    const { service, upserts, reads } = hub({ data: [day] });
    const out = await service.ingestChecks("r1", "square", [
      till("SQ-in", "2026-11-20T20:59:59.500Z"),
      till("SQ-out", "2026-11-20T21:00:00.000Z"),
    ]);
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ restaurant_id: "r1", source: "csv_import" });
    expect(reads[0].external_check_id).toEqual(expect.arrayContaining(["day:2026-11-19", "day:2026-11-20", "day:2026-11-21"]));
    expect(upserts.map((u) => u.external_check_id)).toEqual(["SQ-out"]);
    expect(out.refusedImportedDay).toBe(1);
    expect(out.errors).toContain(
      "SQ-in: not imported, 2026-11-20 was already brought in from the till's day export, and one day never carries both",
    );
  });

  it("fails closed when the imported days cannot be read", async () => {
    const { service, upserts } = hub({ error: "boom" });
    const out = await service.ingestChecks("r1", "square", [till("SQ-1", "2026-11-20T10:00:00.000Z")]);
    expect(upserts).toHaveLength(0);
    expect(out.errors[0]).toContain("could not be read (boom), so it was not stored");
  });

  it("an open till check, and the day check itself, are never held by it", async () => {
    const { service, upserts, reads } = hub({ data: [day] });
    await service.ingestChecks("r1", "csv_import", [
      { externalCheckId: "day:2026-11-20", openedAt: day.opened_at, closedAt: day.closed_at, items: [] },
      { externalCheckId: "SQ-open", openedAt: "2026-11-20T10:00:00.000Z", closedAt: null, items: [] },
    ]);
    expect(reads).toHaveLength(0);
    expect(upserts.map((u) => u.external_check_id)).toEqual(["day:2026-11-20", "SQ-open"]);
  });
});

describe("readHistoryCsv counts what it left out for a quantity", () => {
  it("a row below 0 and a row of exactly 0 are counted apart, for the day import to tell them apart", () => {
    const { readHistoryCsv } = jest.requireActual("./history-import");
    const r = readHistoryCsv("Date,Item,Qty\n2026-11-20,Meze,-2\n2026-11-20,Soup,0\n2026-11-20,Rice,0\n2026-11-20,Bread,1", {
      todayDay: "2026-11-28",
      moneySet: false,
    });
    expect([r.negativeQty, r.zeroQty, r.refusedCount]).toEqual([1, 2, 3]);
  });
});
