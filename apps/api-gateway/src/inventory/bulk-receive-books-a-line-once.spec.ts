import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { InventoryService } from "./inventory.service";
import { BulkCreateInventoryItemsDto } from "./dto/inventory.dto";

/**
 * POST /inventory/:restaurantId/items/bulk sent twice (a lost answer, then a
 * retry) added every line's bottles twice. A line may now carry an
 * idempotencyKey, which reaches apply_stock_movement as p_idempotency_key.
 * The fake ledger below keeps that function's rule: a known key moves nothing.
 */
const HOUSE = "22222222-2222-2222-2222-222222222222";
const WINE = "11111111-1111-4111-8111-111111111111";

function build() {
  const ledger: Array<Record<string, any>> = [];
  const rpcs: Array<Record<string, any>> = [];
  let good: { id: string; is_active: boolean } | null = null;
  const state = { ledgerError: null as null | { message: string } };
  const client = {
    from: (table: string) => {
      const eqs: Record<string, any> = {};
      const q: any = {
        select: () => q,
        eq: (col: string, v: any) => ((eqs[col] = v), q),
        maybeSingle: async () => {
          if (table === "restaurant_inventory") return { data: good, error: null };
          if (table === "master_wine_library")
            return { data: { id: WINE, name: "Barolo", library_tier: 1 }, error: null };
          if (table === "inventory_transactions") {
            if (state.ledgerError) return { data: null, error: state.ledgerError };
            return {
              data:
                ledger.find(
                  (t) =>
                    t.restaurant_id === eqs.restaurant_id &&
                    t.idempotency_key === eqs.idempotency_key,
                ) ?? null,
              error: null,
            };
          }
          return { data: null, error: null };
        },
        insert: () => {
          good = { id: "inv-1", is_active: true };
          return { select: () => ({ single: async () => ({ data: { id: "inv-1" }, error: null }) }) };
        },
        update: () => ({ eq: async () => ({ error: null }) }),
      };
      return q;
    },
    rpc: async (fn: string, args: Record<string, any>) => {
      if (fn !== "apply_stock_movement") return { data: null, error: null };
      rpcs.push(args);
      const key = args.p_idempotency_key;
      if (key && ledger.some((t) => t.idempotency_key === key)) return { data: "replay", error: null };
      ledger.push({
        restaurant_id: args.p_restaurant_id,
        inventory_id: args.p_inventory_id,
        quantity_change: args.p_delta,
        unit_cost: args.p_unit_cost,
        idempotency_key: key ?? null,
      });
      return { data: "txn", error: null };
    },
  };
  const service = new InventoryService({ getClient: () => client, supabase: client } as any);
  const send = (line: Record<string, any>, house = HOUSE) =>
    service.bulkCreateInventoryItems(house, {
      items: [{ wineId: WINE, thresholdMin: 1, stockLive: 12, costPerBottle: 9.5, ...line }],
    } as any);
  const stock = () => ledger.reduce((n, t) => n + t.quantity_change, 0);
  return { service, send, stock, rpcs, ledger, state };
}

describe("bulk receive: a line sent again is booked once", () => {
  it("adds the bottles once for the same key, and names the house in it", async () => {
    const t = build();
    await t.send({ idempotencyKey: "batch-1:row-1" });
    const again: any = await t.send({ idempotencyKey: "batch-1:row-1" });
    expect(t.stock()).toBe(12);
    expect(again.failed).toBe(0);
    expect(t.rpcs[0].p_idempotency_key).toBe(`bulk:${HOUSE}:batch-1:row-1`);
  });

  it("adds them again for a new batch, and for a caller that sends no key", async () => {
    const t = build();
    await t.send({ idempotencyKey: "batch-1:row-1" });
    await t.send({ idempotencyKey: "batch-2:row-1" });
    await t.send({});
    await t.send({});
    expect(t.stock()).toBe(48);
    expect(t.rpcs[2]).not.toHaveProperty("p_idempotency_key");
  });

  it("one house's key never answers for another's", async () => {
    const t = build();
    await t.send({ idempotencyKey: "batch-1:row-1" });
    await t.send({ idempotencyKey: "batch-1:row-1" }, "33333333-3333-3333-3333-333333333333");
    expect(t.stock()).toBe(24);
  });

  it.each([[{ stockLive: 6 }], [{ costPerBottle: 11 }]])(
    "a line changed since it was booked (%p) fails and says so, never reads as recorded",
    async (change) => {
      const t = build();
      await t.send({ idempotencyKey: "batch-1:row-1" });
      const out: any = await t.send({ idempotencyKey: "batch-1:row-1", ...change });
      expect(out.results[0]).toMatchObject({ status: "failed" });
      expect(out.results[0].error).toContain("already recorded with 12 in stock");
      expect(t.stock()).toBe(12);
    },
  );

  it("adds nothing when the ledger could not be read", async () => {
    const t = build();
    t.state.ledgerError = { message: "timeout" };
    const out: any = await t.send({ idempotencyKey: "batch-1:row-1" });
    expect(out.results[0].status).toBe("failed");
    expect(t.stock()).toBe(0);
  });

  it("refuses the second of two lines under one key in one request", async () => {
    const t = build();
    const line = { wineId: WINE, thresholdMin: 1, stockLive: 2, idempotencyKey: "batch-1:row-1" };
    const out: any = await t.service.bulkCreateInventoryItems(HOUSE, { items: [line, line] } as any);
    expect(out.results.map((r: any) => r.status)).toEqual(["created", "failed"]);
    expect(t.stock()).toBe(2);
  });

  it("the request accepts a key, and refuses one that is too short or has spaces", async () => {
    const errors = (idempotencyKey: string) =>
      validate(
        plainToInstance(BulkCreateInventoryItemsDto, { items: [{ wineId: WINE, idempotencyKey }] }),
        { whitelist: true, forbidNonWhitelisted: true },
      );
    expect(await errors("6f1c2f0e-0a4b-4c39-9f0c-0d8f1c2b3a4d:receipt-12")).toHaveLength(0);
    expect(await errors("a")).toHaveLength(1);
    expect(await errors("batch 1 row 1")).toHaveLength(1);
  });
});
