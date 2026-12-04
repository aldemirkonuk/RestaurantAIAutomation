import { ProcurementService } from "./procurement.service";
import { DatabaseService } from "../database/database.service";
import { EventsService } from "../events/events.service";
import { InventoryLedgerService } from "../inventory-ledger/inventory-ledger.service";
import { OrchestratorService } from "../common/orchestrator/orchestrator.service";
import { CreateOrderDto } from "./dto/procurement.dto";

/**
 * The first stock count drafts the first orders, and nothing is sent
 * (r111 onboarding-g1, PR 1).
 *
 * `createOrder` hands every order with a vendor to the orchestrator's
 * `triggerDraftHttp`, which stages the vendor letter that AUTO_SEND can mail on
 * its own. A `draftOnly` order must stage nothing, while the open-order merge
 * still folds a retry into the one order it already made.
 */

type Row = Record<string, any>;

const USER = "22222222-2222-4222-8222-222222222222";

const INSERTED_ORDER = {
  id: "44444444-4444-4444-8444-444444444444",
  order_number: "ORD-2026-00051",
  restaurant_id: "rest-1",
  inventory_id: "inv-1",
  provider_id: "prov-1",
  quantity: 4,
  unit_type: "bottle",
  bottles_total: 4,
  final_price: null,
  total_cost: null,
  status: "PENDING",
  inventory: { wine_name: "Barolo Riserva" },
};

/**
 * A house's order book: an insert becomes an open order, so the next
 * create for the same good and vendor meets it in the merge lookup.
 */
function makeDb(seed: Row[] = []) {
  const calls = { orderInserts: [] as Row[], orderUpdates: [] as Row[] };
  const open: Row[] = [...seed];
  const supabase: any = {
    from(table: string) {
      let op: "select" | "insert" | "update" | "delete" = "select";
      const settle = (shape: "one" | "many") => {
        if (table === "providers") return { data: null, count: 1, error: null };
        if (table === "restaurant_inventory")
          return { data: { wine_name: "Barolo Riserva" }, error: null };
        if (table === "procurement_orders") {
          if (op === "insert") {
            open.push(INSERTED_ORDER);
            return { data: INSERTED_ORDER, error: null };
          }
          if (op === "update") return { data: open[0] ?? null, error: null };
          if (shape === "one") return { data: null, error: null };
          return { data: [...open], error: null };
        }
        return { data: shape === "many" ? [] : null, error: null };
      };
      const q: any = {
        select: () => q,
        eq: () => q,
        neq: () => q,
        not: () => q,
        in: () => q,
        is: () => q,
        gt: () => q,
        order: () => q,
        range: () => q,
        limit: () => q,
        insert(payload: Row) {
          op = "insert";
          if (table === "procurement_orders") calls.orderInserts.push(payload);
          return q;
        },
        update(payload: Row) {
          op = "update";
          if (table === "procurement_orders") calls.orderUpdates.push(payload);
          return q;
        },
        delete() {
          op = "delete";
          return q;
        },
        single: async () => settle("one"),
        maybeSingle: async () => settle("one"),
        then: (res: any, rej: any) =>
          Promise.resolve(settle("many")).then(res, rej),
      };
      return q;
    },
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({}) },
  };
  const db = {
    supabase,
    getClient: () => supabase,
    client: supabase,
  } as unknown as DatabaseService;
  return { db, calls };
}

function makeService(seed: Row[] = []) {
  const { db, calls } = makeDb(seed);
  const orchestrator = {
    publishEvent: jest.fn().mockResolvedValue({}),
    triggerDraftHttp: jest.fn().mockResolvedValue({}),
  };
  const service = new ProcurementService(
    db,
    { createEvent: jest.fn().mockResolvedValue({}) } as unknown as EventsService,
    {
      recordTransaction: jest.fn().mockResolvedValue({}),
    } as unknown as InventoryLedgerService,
    orchestrator as unknown as OrchestratorService,
  );
  return { service, calls, orchestrator };
}

const FIRST_COUNT_LINE: CreateOrderDto = {
  inventoryId: "inv-1",
  providerId: "prov-1",
  quantity: 4,
} as CreateOrderDto;

describe("createOrder — draftOnly stages no vendor letter", () => {
  it("draftOnly:true never calls triggerDraftHttp nor publishes the draft event", async () => {
    const { service, orchestrator, calls } = makeService();
    await service.createOrder("rest-1", USER, {
      ...FIRST_COUNT_LINE,
      draftOnly: true,
    });
    expect(calls.orderInserts).toHaveLength(1);
    expect(orchestrator.triggerDraftHttp).toHaveBeenCalledTimes(0);
    expect(orchestrator.publishEvent).toHaveBeenCalledTimes(0);
  });

  it("the order keeps its ordinary status: draftOnly is not a status", async () => {
    const { service, calls } = makeService();
    await service.createOrder("rest-1", USER, {
      ...FIRST_COUNT_LINE,
      draftOnly: true,
    });
    expect(calls.orderInserts[0].status).toBe("PENDING");
    expect(calls.orderInserts[0]).not.toHaveProperty("draft_only");
    expect(calls.orderInserts[0]).not.toHaveProperty("draftOnly");
  });

  it("without the flag the letter is staged as before (one call)", async () => {
    const { service, orchestrator } = makeService();
    await service.createOrder("rest-1", USER, FIRST_COUNT_LINE);
    expect(orchestrator.triggerDraftHttp).toHaveBeenCalledTimes(1);
  });

  it("draftOnly:false is today's order: the letter is staged", async () => {
    const { service, orchestrator } = makeService();
    await service.createOrder("rest-1", USER, {
      ...FIRST_COUNT_LINE,
      draftOnly: false,
    });
    expect(orchestrator.triggerDraftHttp).toHaveBeenCalledTimes(1);
  });

  it("a retried draftOnly press merges into the one open order and still stages nothing", async () => {
    const { service, orchestrator, calls } = makeService();
    const line = { ...FIRST_COUNT_LINE, draftOnly: true };
    await service.createOrder("rest-1", USER, line);
    await service.createOrder("rest-1", USER, line);
    expect(calls.orderInserts).toHaveLength(1);
    expect(calls.orderUpdates).toHaveLength(0);
    expect(orchestrator.triggerDraftHttp).toHaveBeenCalledTimes(0);
  });

  it("an open APPROVED order with a price and a case unit is returned as it is", async () => {
    const approved = {
      ...INSERTED_ORDER,
      id: "55555555-5555-4555-8555-555555555555",
      status: "APPROVED",
      quantity: 5,
      unit_type: "case",
      bottles_total: 60,
      final_price: 18,
      total_cost: 1080,
    };
    const { service, calls, orchestrator } = makeService([approved]);
    const out: any = await service.createOrder("rest-1", USER, {
      ...FIRST_COUNT_LINE,
      draftOnly: true,
    });
    expect(calls.orderUpdates).toHaveLength(0);
    expect(calls.orderInserts).toHaveLength(0);
    expect(out.id).toBe(approved.id);
    expect(out.quantity).toBe(5);
    expect(out.unit_type ?? out.unitType).toBe("case");
    expect(out.final_price ?? out.finalPrice).toBe(18);
    expect(orchestrator.triggerDraftHttp).toHaveBeenCalledTimes(0);
  });
});
