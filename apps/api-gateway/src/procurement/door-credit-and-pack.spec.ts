/**
 * Two things the door seal used to get wrong (2026-11-02):
 *
 *  1. A short or refused delivery wrote its letter into `notes` and opened no
 *     `procurement_credits` row, so nothing reached "Drafted, not sent", the
 *     Credits tab or the counter.
 *  2. An order placed in bottles gave a header ratio of 1, so a counted box was
 *     booked as one bottle. The order's own lines know the pack.
 *
 * Every fixture is a case of 12: at pack 1 a box and a bottle are the same
 * number and nothing here could fail.
 */
import { ReceivingService } from "./receiving.service";

type Row = Record<string, any>;
const REST = "rest-1";

function fakeDb(tables: Record<string, Row[]>) {
  const inserted: Record<string, Row[]> = {};
  const rpcCalls: Row[] = [];
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let pending: Row | null = null;
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      contains: (c: string, v: Row) => (
        filters.push((r) => Object.entries(v).every(([k, x]) => r[c]?.[k] === x)), q
      ),
      insert: (row: Row) => {
        pending = { id: `${table}-${(inserted[table]?.length ?? 0) + 1}`, ...row };
        (inserted[table] ??= []).push(pending);
        (tables[table] ??= []).push(pending);
        return q;
      },
      update: () => q,
      maybeSingle: async () => ({
        data: pending ? { id: pending.id, occurred_at: "now" } : (rows()[0] ?? null),
        error: null,
      }),
      then: (resolve: (v: any) => void) => resolve({ data: rows(), error: null }),
    };
    return q;
  };
  const client = {
    from,
    rpc: async (_n: string, args: Row) => (rpcCalls.push(args), { error: null }),
  };
  return { db: { getClient: () => client, supabase: client } as any, inserted, rpcCalls };
}

const world = (orderOver: Row = {}, items: Row[] = []) => ({
  procurement_orders: [
    {
      id: "o1",
      restaurant_id: REST,
      order_number: "PO-1",
      inventory_id: "inv1",
      provider_id: "prov1",
      quantity: 120,
      bottles_total: 120,
      unit_type: "bottle",
      total_cost: 1200,
      currency: "USD",
      quantity_received: 0,
      status: "ORDERED",
      ...orderOver,
    },
  ],
  procurement_order_items: items,
  procurement_receipt_events: [] as Row[],
  inventory_transactions: [] as Row[],
  procurement_credits: [] as Row[],
});

const input = (over: Row = {}) => ({
  restaurantId: REST,
  orderId: "o1",
  userId: "u1",
  countedQty: 8,
  countedUom: "case",
  expectedQtyInCountedUom: 10,
  outcome: "short" as const,
  idempotencyKey: "k1",
  ...over,
});

describe("door seal — the credit request it promises", () => {
  const items = [{ id: "l1", order_id: "o1", bottles_per_unit: 12 }];

  it("a short delivery opens one open claim for the missing bottles, priced per bottle", async () => {
    const { db, inserted } = fakeDb(world({}, items));
    await new ReceivingService(db).recordDoorReceipt(input());
    const [credit] = inserted.procurement_credits;
    expect(credit).toMatchObject({
      state: "open",
      reason: "short_shipped",
      provider_id: "prov1",
      claimed_qty: 24, // 10 boxes expected, 8 counted, pack 12
      claimed_amount: 240, // 24 bottles at 1200 / 120
    });
    expect(credit.evidence.receipt_event_id).toBe(inserted.procurement_receipt_events[0].id);
  });

  it("a retry does not open a second claim", async () => {
    const w = world({}, items);
    const { db, inserted } = fakeDb(w);
    const svc = new ReceivingService(db);
    await svc.recordDoorReceipt(input());
    // Same event id is what a 23505 retry resolves to; model it by pre-seeding
    // the claim and re-running against a fresh event.
    const eventId = inserted.procurement_receipt_events[0].id;
    expect(w.procurement_credits).toHaveLength(1);
    await (svc as any).openDoorCredit({
      input: input(),
      order: w.procurement_orders[0],
      eventId,
      expectedBottles: 120,
      countedBottles: 96,
      rejectedBottles: 0,
    });
    expect(w.procurement_credits).toHaveLength(1);
  });

  it("an accepted delivery that matches the order opens nothing", async () => {
    const { db, inserted } = fakeDb(world({}, items));
    await new ReceivingService(db).recordDoorReceipt(
      input({ countedQty: 10, outcome: "accepted" }),
    );
    expect(inserted.procurement_credits).toBeUndefined();
  });

  it("a refusal for a broken case is a damaged claim for everything counted", async () => {
    const { db, inserted } = fakeDb(world({}, items));
    await new ReceivingService(db).recordDoorReceipt(
      input({ outcome: "refused", refusalReason: "broken_case", countedQty: 10 }),
    );
    expect(inserted.procurement_credits[0]).toMatchObject({
      reason: "damaged",
      claimed_qty: 120,
      claimed_amount: 1200,
    });
  });
});

describe("door seal — a box is not a bottle", () => {
  it("an order placed in bottles takes the pack from its lines: 8 boxes book 96 bottles", async () => {
    const { db } = fakeDb(world({}, [{ id: "l1", order_id: "o1", bottles_per_unit: 12 }]));
    const r = await new ReceivingService(db).recordDoorReceipt(input({ outcome: "accepted" }));
    expect(r.countedQtyBottles).toBe(96);
  });

  it("an explicit packSize from the door still wins", async () => {
    const { db } = fakeDb(world({}, [{ id: "l1", order_id: "o1", bottles_per_unit: 12 }]));
    const r = await new ReceivingService(db).recordDoorReceipt(
      input({ outcome: "accepted", packSize: 6 }),
    );
    expect(r.countedQtyBottles).toBe(48);
  });

  it("lines that disagree on the pack are not guessed at — pack stays 1", async () => {
    const { db } = fakeDb(
      world({}, [
        { id: "l1", order_id: "o1", bottles_per_unit: 12 },
        { id: "l2", order_id: "o1", bottles_per_unit: 6 },
      ]),
    );
    const r = await new ReceivingService(db).recordDoorReceipt(input({ outcome: "accepted" }));
    expect(r.countedQtyBottles).toBe(8);
  });
});
