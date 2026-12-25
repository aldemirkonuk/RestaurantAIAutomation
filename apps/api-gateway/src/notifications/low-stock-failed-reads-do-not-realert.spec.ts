/**
 * A failed or partial low-stock read is not "everything was restocked". Taken
 * that way it cleared the alert ledger, and the next good read alerted every
 * house again on wines it already knew about.
 */
import { LowStockAlertsService } from "./low-stock-alerts.service";

function build(opts: { view?: any; ledger?: any }) {
  const writes: string[] = [];
  const client = {
    from: (table: string) => {
      const b: any = {};
      for (const m of ["select", "eq", "neq", "in", "or", "order", "limit", "gt"])
        b[m] = () => b;
      b.update = b.upsert = (row: any) => (writes.push(`${table}:${row.last_alert_level}`), b);
      b.then = (ok: any) =>
        ok(
          table === "v_low_stock_items"
            ? opts.view
            : table === "inventory_alert_state"
              ? (opts.ledger ?? {
                  data: [{ restaurant_id: "r1", inventory_id: "i1" }],
                  error: null,
                })
              : { data: [], error: null },
        );
      return b;
    },
  };
  const persistForRestaurant = jest.fn(async () => ({ inserted: 1, ids: ["n"] }));
  const service = new LowStockAlertsService(
    { supabase: client, getRestaurantMemberIdsOrThrow: async () => [] } as any,
    { persistForRestaurant } as any,
    { get: () => "" } as any,
  );
  for (const m of ["log", "warn", "error"])
    jest.spyOn((service as any).logger, m).mockImplementation(() => undefined);
  return { service, writes, persistForRestaurant };
}

const FAILED = { data: null, error: { message: "fetch failed" } };
const LOW = {
  data: [{ id: "i1", restaurant_id: "r1", wine_name: "Malbec", stock_live: 1, threshold_min: 6 }],
  error: null,
};

describe("a failed read never re-alerts", () => {
  it("the sweep leaves the ledger alone when the low-stock read fails", async () => {
    const { service, writes } = build({ view: FAILED });
    await service.runEdgeSweep();
    expect(writes).toEqual([]);
  });

  it("a pour leaves the ledger alone when the low-stock read fails", async () => {
    const { service, writes } = build({ view: FAILED });
    await service.evaluateInventoryItems("r1", ["i1"]);
    expect(writes).toEqual([]);
  });

  it("an unreadable ledger sends nothing instead of calling every wine new", async () => {
    const { service, writes, persistForRestaurant } = build({ view: LOW, ledger: FAILED });
    await service.runEdgeSweep();
    expect(persistForRestaurant).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("a capped page is not the whole list, so it is refused, not reconciled", async () => {
    const { service, writes } = build({ view: { ...LOW, count: 2 } });
    await service.runEdgeSweep();
    expect(writes).toEqual([]);
  });
});
