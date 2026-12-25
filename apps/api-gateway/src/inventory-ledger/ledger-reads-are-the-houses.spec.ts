import "reflect-metadata";
import { ConflictException, ForbiddenException, HttpException, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { InventoryLedgerController } from "./inventory-ledger.controller";
import { InventoryLedgerService } from "./inventory-ledger.service";
import {
  CreateInventoryTransactionDto,
  GetTransactionsQueryDto,
  StockType,
  TransactionSource,
  TransactionType,
} from "./dto/inventory-ledger.dto";
import { FakeDb } from "../notifications/producers/testing/fake-db";

const HOUSE = "house-1";
const ITEM = "11111111-1111-4111-8111-111111111111";
const FOREIGN = "33333333-3333-4333-8333-333333333333";
const USER = "22222222-2222-4222-8222-222222222222";

function build() {
  const db = new FakeDb();
  db.tables.restaurant_inventory = [
    { id: ITEM, restaurant_id: HOUSE, master_wine_id: null, kind: "food" },
    { id: FOREIGN, restaurant_id: "house-2", master_wine_id: null, kind: "food" },
  ];
  db.tables.inventory_transactions = [];
  db.tables.house_item_research = [];
  const calls: Array<{ fn: string; args: Record<string, any> }> = [];
  db.rpcHandlers.get_inventory_balance_at = (args) => {
    calls.push({ fn: "get_inventory_balance_at", args });
    return { data: 9, error: null };
  };
  // The database's own rule: a cost on stock coming in must say its source.
  db.rpcHandlers.apply_stock_movement = (args) => {
    calls.push({ fn: "apply_stock_movement", args });
    if (args.p_delta > 0 && args.p_unit_cost != null && args.p_cost_provenance == null) {
      return { data: null, error: { code: "22023", message: "p_unit_cost was given without p_cost_provenance" } };
    }
    db.tables.inventory_transactions.push({
      id: "txn-1",
      restaurant_id: args.p_restaurant_id,
      inventory_id: args.p_inventory_id,
      transaction_type: args.p_transaction_type,
      stock_type: args.p_stock_state,
      quantity_change: args.p_delta,
      unit_cost: args.p_unit_cost,
      total_cost: args.p_unit_cost == null ? null : args.p_unit_cost * args.p_delta,
      idempotency_key: args.p_idempotency_key,
    });
    return { data: "txn-1", error: null };
  };
  const service = new InventoryLedgerService(
    { supabase: db, getClient: () => db } as any,
    { createEvent: async () => ({}) } as any,
  );
  const quiet = { error: jest.fn(), warn: jest.fn(), log: jest.fn(), debug: jest.fn() };
  (service as any).logger = quiet;
  const controller = new InventoryLedgerController(service);
  (controller as any).logger = quiet;
  return { db, calls, service, controller };
}

const purchase = (unitCost?: number) =>
  ({
    inventoryId: ITEM,
    transactionType: TransactionType.PURCHASE,
    source: TransactionSource.MANUAL,
    quantityChange: 6,
    stockType: StockType.LIVE,
    idempotencyKey: "k1",
    ...(unitCost === undefined ? {} : { unitCost }),
  }) as CreateInventoryTransactionDto;

const user = { userId: USER, restaurantId: HOUSE, role: "owner" };
const statusOf = (p: Promise<unknown>) =>
  p.then(
    () => 200,
    (e) => (e instanceof HttpException ? e.getStatus() : `not http: ${e.message}`),
  );

describe("a point-in-time balance is this house's item's", () => {
  it("answers 404 for another house's item and never asks for its balance", async () => {
    const t = build();
    await expect(t.service.getBalanceAt(HOUSE, FOREIGN, "2026-01-01")).rejects.toBeInstanceOf(NotFoundException);
    expect(t.calls).toEqual([]);
  });

  it("answers for the house's own item", async () => {
    const t = build();
    await expect(t.service.getBalanceAt(HOUSE, ITEM, "2026-01-01")).resolves.toMatchObject({ balance: 9 });
  });
});

describe("a purchase with a cost is booked with the cost it states", () => {
  it("names a person as the cost's source, so the database accepts it", async () => {
    const t = build();
    const out = await t.service.createTransaction(HOUSE, USER, purchase(12.5));
    expect(t.calls[0].args).toMatchObject({ p_unit_cost: 12.5, p_cost_provenance: "manual" });
    expect(out.unitCost).toBe(12.5);
  });

  it("keeps a stated cost of 0 as 0, both ways", async () => {
    const t = build();
    const out = await t.service.createTransaction(HOUSE, USER, purchase(0));
    expect(t.calls[0].args.p_unit_cost).toBe(0);
    expect(out).toMatchObject({ unitCost: 0, totalCost: 0 });
  });

  it("claims no source when no cost was given", async () => {
    const t = build();
    const out = await t.service.createTransaction(HOUSE, USER, purchase());
    expect(t.calls[0].args).toMatchObject({ p_unit_cost: null, p_cost_provenance: null });
    expect(out.unitCost).toBeUndefined();
  });

  it("refuses a negative cost", async () => {
    const dto = plainToInstance(CreateInventoryTransactionDto, purchase(-1));
    expect((await validate(dto)).map((e) => e.property)).toEqual(["unitCost"]);
  });
});

describe("a refusal keeps its own status", () => {
  it("another house's item is a 403, not a 500", async () => {
    const t = build();
    expect(await statusOf(t.controller.createTransaction({ ...purchase(), inventoryId: FOREIGN }, user))).toBe(403);
    expect(
      await statusOf(t.controller.reconcileInventory(FOREIGN, { actualCount: 3 }, user)),
    ).toBe(403);
  });

  it("a movement that does not exist is a 404, and one that could not be read is not", async () => {
    const t = build();
    expect(await statusOf(t.controller.getTransaction("nope", user))).toBe(404);
    t.db.failures.inventory_transactions = "connection reset";
    expect(await statusOf(t.controller.getTransaction("nope", user))).toBe(500);
  });

  it("a recorded count whose movement cannot be read back says the count stands", async () => {
    const t = build();
    t.db.rpcHandlers.record_stock_count = () => ({
      data: { count_id: "c1", expected_qty: 2, counted_qty: 3, variance_qty: 1, transaction_id: "gone" },
      error: null,
    });
    const err = await t.controller.reconcileInventory(ITEM, { actualCount: 3 }, user).catch((e) => e);
    expect(err.getStatus()).toBe(500);
    expect(err.message).toContain("The count was recorded");
  });

  it("the service's own refusals pass through", async () => {
    const c = new InventoryLedgerController({
      createTransaction: () => Promise.reject(new ConflictException("used")),
      getBalanceAt: () => Promise.reject(new ForbiddenException("no")),
    } as any);
    (c as any).logger = { error: jest.fn() };
    expect(await statusOf(c.createTransaction(purchase(), user))).toBe(409);
    expect(await statusOf(c.getBalanceAt(ITEM, { asOf: "2026-01-01" }, user))).toBe(403);
  });
});

describe("the movement lists are whole and in a fixed order", () => {
  it("page=2 from a query string is the number 2", async () => {
    const dto = plainToInstance(GetTransactionsQueryDto, { page: "2" });
    expect(await validate(dto)).toEqual([]);
    expect(dto.page).toBe(2);
    expect((await validate(plainToInstance(GetTransactionsQueryDto, { page: "0" }))).length).toBe(1);
  });

  it("breaks a tie on the date by id", async () => {
    const orders: string[] = [];
    const q: any = {};
    for (const m of ["select", "eq"]) q[m] = () => q;
    q.order = (c: string) => (orders.push(c), q);
    q.range = async () => ({ data: [], error: null, count: 0 });
    const service = new InventoryLedgerService({ supabase: { from: () => q } } as any, {} as any);
    await service.listTransactions(HOUSE, {});
    expect(orders).toEqual(["transaction_date", "id"]);
  });

  it("an item's history is read past the 1,000-row cap, newest first", async () => {
    const t = build();
    const db = t.db;
    db.maxRows = 1000;
    // The fake counts one page; PostgREST counts the whole match. No count makes
    // the reader page until a short page, which is what these rows exercise.
    const from = db.from.bind(db);
    (db as any).from = (table: string) => {
      const q = from(table) as any;
      const run = q.run.bind(q);
      q.run = async (single: boolean) => ({ ...(await run(single)), count: undefined });
      return q;
    };
    const now = Date.now();
    t.db.tables.inventory_transactions = Array.from({ length: 1500 }, (_, i) => ({
      id: `t-${String(i).padStart(5, "0")}`,
      restaurant_id: HOUSE,
      inventory_id: ITEM,
      quantity_change: 1,
      transaction_date: new Date(now - i * 1000).toISOString(),
    }));
    const rows = await t.service.getTransactionHistory(HOUSE, ITEM, 30);
    expect(rows).toHaveLength(1500);
    expect(rows[0].id).toBe("t-00000");
  });

  it("days that are not a number are a 400", async () => {
    const t = build();
    expect(await statusOf(t.controller.getTransactionHistory(ITEM, Number.NaN, user))).toBe(400);
  });
});
