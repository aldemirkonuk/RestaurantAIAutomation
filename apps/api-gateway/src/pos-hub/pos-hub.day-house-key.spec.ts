/**
 * r112 invoices-r112-g1 fix: the draw key of an imported day names the house.
 * `inventory_transactions.idempotency_key` is unique across every house, and
 * `apply_stock_movement` returns a known key's row before it looks at the
 * restaurant, so two houses importing the same day and item must not share
 * one. The mock implements that global early return. Every fixture is SYNTHETIC.
 */
import { DatabaseService } from "../database/database.service";
import { buildDayChecks, StoredDayLine } from "./day-import";
import { readHistoryCsv } from "./history-import";
import { PosHubService, stockCheckId, stockLineKeys } from "./pos-hub.service";

type Row = Record<string, any>;

function makeGlobalKeyDb() {
  const seen = new Map<string, string>();
  const shelf: Record<string, number> = { "inv-r1": 20, "inv-r2": 20 };
  const keys: string[] = [];
  const client: any = {
    from(table: string) {
      const f: Row = {};
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => ((f[c] = v), q),
        in: async () => {
          if (table === "pos_item_mappings") {
            return {
              data: [{ external_item_id: "hist:red", item_name: "House Red", is_wine: true, inventory_id: `inv-${f.restaurant_id}`, sale_unit: "bottle" }],
              error: null,
            };
          }
          if (table === "restaurant_inventory") {
            return { data: ["inv-r1", "inv-r2"].map((id) => ({ id, bottle_size_ml: 750, pour_size_ml: 150 })), error: null };
          }
          return { data: [], error: null };
        },
        upsert: async () => ({ error: null }),
        insert: async () => ({ error: null }),
        then: (resolve: any, reject: any) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      };
      return q;
    },
    rpc: async (name: string, args: Row) => {
      if (name !== "apply_stock_movement") return { data: null, error: null };
      const key = args.p_idempotency_key as string;
      keys.push(key);
      const prior = seen.get(key);
      if (prior) return { data: prior, error: null };
      shelf[args.p_inventory_id] += Number(args.p_delta) || 0;
      seen.set(key, `tx-${seen.size + 1}`);
      return { data: seen.get(key), error: null };
    },
  };
  return { db: { getClient: () => client } as unknown as DatabaseService, shelf, keys };
}

const dayCheck = (qty: number) => ({
  externalCheckId: "day:2026-12-01",
  openedAt: "2026-11-30T21:00:00.000Z",
  closedAt: "2026-12-01T20:59:59.000Z",
  items: [{ name: "House Red", externalItemId: "hist:red", qty, price: 9 }],
});

describe("an imported day's draw key names the house", () => {
  it("House A and House B import the same day and item: both shelves move", async () => {
    const { db, shelf, keys } = makeGlobalKeyDb();
    const service = new PosHubService(db);
    await service.ingestChecks("r1", "csv_import", [dayCheck(10)]);
    await service.ingestChecks("r2", "csv_import", [dayCheck(6)]);
    expect(shelf).toEqual({ "inv-r1": 10, "inv-r2": 14 });
    expect(new Set(keys).size).toBe(2);
  });

  it("the same house importing the day again still draws nothing twice", async () => {
    const { db, shelf } = makeGlobalKeyDb();
    const service = new PosHubService(db);
    await service.ingestChecks("r1", "csv_import", [dayCheck(10)]);
    await service.ingestChecks("r1", "csv_import", [dayCheck(10)]);
    expect(shelf["inv-r1"]).toBe(10);
  });

  it("stockCheckId: a day check carries the house, a till check keeps its own id", () => {
    expect(stockCheckId("r1", "day:2026-12-01")).toBe("day:r1:2026-12-01");
    expect(stockCheckId("r1", "SQ-1")).toBe("SQ-1");
    expect(stockLineKeys("r1", "csv_import", "day:2026-12-01", [{ name: "House Red", external_item_id: "hist:red", line_id: "hist:red" }])).toEqual([
      "pos:csv_import:day:r1:2026-12-01:L:hist:red",
    ]);
    expect(stockLineKeys("r2", "csv_import", "day:2026-12-01", [{ name: "House Red", external_item_id: "hist:red", line_id: "hist:red" }])).not.toEqual(
      stockLineKeys("r1", "csv_import", "day:2026-12-01", [{ name: "House Red", external_item_id: "hist:red", line_id: "hist:red" }]),
    );
  });

  // Train B4 seam: the day import's re-import guard reads what drew by key, and
  // the stock loop books by key. Built in different PRs on different key
  // shapes (#2912 by position, r57 D2 by line identity), they must agree.
  const csvOf = (redNet: number) => `Date,Item,Qty,Net\n2026-12-01,House Red,10,${redNet}\n2026-12-01,Meze,3,30`;
  const daysOf = (csv: string) =>
    buildDayChecks(readHistoryCsv(csv, { todayDay: "2026-12-02", moneySet: true, currency: "TRY" }).sales, "UTC", new Map(), () => false);

  it("the key the day import reads is the key the stock loop booked", async () => {
    const built = daysOf(csvOf(90));
    if ("refused" in built) throw new Error(built.refused);
    const { db, keys } = makeGlobalKeyDb();
    await new PosHubService(db).ingestChecks("r1", "csv_import", built.checks);
    const stored: StoredDayLine[] = built.checks[0].items.map((i) => ({
      external_item_id: i.externalItemId ?? null,
      line_id: i.lineId ?? null,
      name: i.name,
      qty: i.qty,
      price: i.price ?? null,
    }));
    const guard = stockLineKeys("r1", "csv_import", built.checks[0].externalCheckId, stored);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(guard).toContain(k);
  });

  it("a day brought in again with a corrected price draws nothing twice", async () => {
    const first = daysOf(csvOf(90));
    const again = daysOf(csvOf(95));
    if ("refused" in first || "refused" in again) throw new Error("refused");
    const { db, shelf } = makeGlobalKeyDb();
    const service = new PosHubService(db);
    await service.ingestChecks("r1", "csv_import", first.checks);
    await service.ingestChecks("r1", "csv_import", again.checks);
    expect(shelf["inv-r1"]).toBe(10);
  });
});
