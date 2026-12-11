import { Test, TestingModule } from "@nestjs/testing";
import { BadRequestException } from "@nestjs/common";
import { InventoryLedgerService } from "../inventory-ledger/inventory-ledger.service";
import { DatabaseService } from "../database/database.service";
import { EventsService } from "../events/events.service";
import {
  TransactionType,
  TransactionSource,
  StockType,
} from "../inventory-ledger/dto/inventory-ledger.dto";

describe("InventoryLedgerService", () => {
  let service: InventoryLedgerService;

  const mockSupabaseClient = {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    gte: jest.fn().mockReturnThis(),
    lte: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    range: jest.fn().mockReturnThis(),
    // The key check before the RPC asks whether another house spent the key;
    // here none has.
    neq: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: [], error: null }),
    single: jest.fn(),
    // ADR 0141 added two maybeSingle() reads to this path: the ownership probe
    // that runs BEFORE the RPC, and the read-back that runs after it. Both are
    // answered here; the per-test overrides below say what each one sees.
    maybeSingle: jest.fn(),
    rpc: jest.fn(),
  };

  const mockDatabaseService = {
    supabase: mockSupabaseClient,
  };

  const mockEventsService = {
    createEvent: jest.fn().mockResolvedValue({ id: "event-123" }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InventoryLedgerService,
        { provide: DatabaseService, useValue: mockDatabaseService },
        { provide: EventsService, useValue: mockEventsService },
      ],
    }).compile();

    service = module.get<InventoryLedgerService>(InventoryLedgerService);

    jest.clearAllMocks();
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  describe("createTransaction", () => {
    const restaurantId = "restaurant-123";
    const userId = "user-456";

    const baseDto = {
      inventoryId: "inv-123",
      wineId: "wine-456",
      transactionType: TransactionType.SALE,
      source: TransactionSource.POS,
      quantityChange: -2,
      idempotencyKey: "test-key-1",
    };

    it("should create a transaction successfully", async () => {
      const transactionId = "txn-789";
      const mockTransaction = {
        id: transactionId,
        restaurant_id: restaurantId,
        inventory_id: baseDto.inventoryId,
        wine_id: baseDto.wineId,
        transaction_type: baseDto.transactionType,
        source: baseDto.source,
        quantity_change: baseDto.quantityChange,
        quantity_before: 10,
        quantity_after: 8,
        stock_type: "live",
        performed_by: userId,
        performed_by_type: "user",
        transaction_date: new Date().toISOString(),
        created_at: new Date().toISOString(),
        metadata: {},
      };

      mockSupabaseClient.rpc.mockResolvedValue({
        data: transactionId,
        error: null,
      });

      mockSupabaseClient.single.mockResolvedValue({
        data: mockTransaction,
        error: null,
      });

      // ADR 0141. Two maybeSingle() reads now bracket the RPC: the ownership
      // probe before it (the item is this restaurant's) and the read-back after
      // it. The transaction row answers both — it is truthy, which is all the
      // probe asks — so one default covers the pair.
      mockSupabaseClient.maybeSingle.mockResolvedValue({
        data: mockTransaction,
        error: null,
      });

      const result = await service.createTransaction(
        restaurantId,
        userId,
        baseDto,
      );

      expect(result.id).toBe(transactionId);
      expect(result.quantityChange).toBe(-2);
      expect(result.quantityBefore).toBe(10);
      expect(result.quantityAfter).toBe(8);
      expect(mockEventsService.createEvent).toHaveBeenCalled();
      // Regression guard: record_inventory_transaction referenced a ghost
      // `live_stock` column and 500'd against the real DB (spine repair,
      // decision A5). Every write now goes through apply_stock_movement.
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith(
        "apply_stock_movement",
        expect.objectContaining({
          p_inventory_id: baseDto.inventoryId,
          p_delta: baseDto.quantityChange,
          p_idempotency_key: baseDto.idempotencyKey,
        }),
      );
      expect(mockSupabaseClient.rpc).not.toHaveBeenCalledWith(
        "record_inventory_transaction",
        expect.anything(),
      );
    });

    it("should reject zero quantity change", async () => {
      await expect(
        service.createTransaction(restaurantId, userId, {
          ...baseDto,
          quantityChange: 0,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("should handle purchase transactions (positive quantity)", async () => {
      const purchaseDto = {
        ...baseDto,
        transactionType: TransactionType.PURCHASE,
        source: TransactionSource.ORDER,
        quantityChange: 24,
        orderId: "order-123",
        idempotencyKey: "test-key-purchase",
      };

      const transactionId = "txn-purchase";
      const mockTransaction = {
        id: transactionId,
        restaurant_id: restaurantId,
        inventory_id: purchaseDto.inventoryId,
        wine_id: purchaseDto.wineId,
        transaction_type: purchaseDto.transactionType,
        source: purchaseDto.source,
        quantity_change: purchaseDto.quantityChange,
        quantity_before: 10,
        quantity_after: 34,
        stock_type: "live",
        order_id: purchaseDto.orderId,
        performed_by: userId,
        performed_by_type: "user",
        transaction_date: new Date().toISOString(),
        created_at: new Date().toISOString(),
        metadata: {},
      };

      mockSupabaseClient.rpc.mockResolvedValue({
        data: transactionId,
        error: null,
      });

      mockSupabaseClient.single.mockResolvedValue({
        data: mockTransaction,
        error: null,
      });

      // ADR 0141. Two maybeSingle() reads now bracket the RPC: the ownership
      // probe before it (the item is this restaurant's) and the read-back after
      // it. The transaction row answers both — it is truthy, which is all the
      // probe asks — so one default covers the pair.
      mockSupabaseClient.maybeSingle.mockResolvedValue({
        data: mockTransaction,
        error: null,
      });

      const result = await service.createTransaction(
        restaurantId,
        userId,
        purchaseDto,
      );

      expect(result.quantityChange).toBe(24);
      expect(result.quantityAfter).toBe(34);
      expect(result.orderId).toBe("order-123");
    });
  });

  describe("listTransactions", () => {
    const restaurantId = "restaurant-123";

    it("should return paginated transactions", async () => {
      const mockTransactions = [
        {
          id: "txn-1",
          restaurant_id: restaurantId,
          inventory_id: "inv-1",
          wine_id: "wine-1",
          transaction_type: "sale",
          source: "pos",
          quantity_change: -2,
          quantity_before: 10,
          quantity_after: 8,
          stock_type: "live",
          performed_by_type: "system",
          transaction_date: new Date().toISOString(),
          created_at: new Date().toISOString(),
          metadata: {},
        },
        {
          id: "txn-2",
          restaurant_id: restaurantId,
          inventory_id: "inv-1",
          wine_id: "wine-1",
          transaction_type: "purchase",
          source: "order",
          quantity_change: 24,
          quantity_before: 8,
          quantity_after: 32,
          stock_type: "live",
          performed_by_type: "user",
          transaction_date: new Date().toISOString(),
          created_at: new Date().toISOString(),
          metadata: {},
        },
      ];

      mockSupabaseClient.range.mockResolvedValue({
        data: mockTransactions,
        error: null,
        count: 2,
      });

      const result = await service.listTransactions(restaurantId, {
        page: 1,
        limit: 50,
      });

      expect(result.transactions).toHaveLength(2);
      expect(result.total).toBe(2);
      expect(result.hasMore).toBe(false);
    });

    it("should filter by transaction type", async () => {
      mockSupabaseClient.range.mockResolvedValue({
        data: [],
        error: null,
        count: 0,
      });

      await service.listTransactions(restaurantId, {
        transactionType: TransactionType.SALE,
      });

      expect(mockSupabaseClient.eq).toHaveBeenCalledWith(
        "transaction_type",
        "sale",
      );
    });

    it("should filter by date range", async () => {
      mockSupabaseClient.range.mockResolvedValue({
        data: [],
        error: null,
        count: 0,
      });

      await service.listTransactions(restaurantId, {
        startDate: "2024-01-01T00:00:00Z",
        endDate: "2024-01-31T23:59:59Z",
      });

      expect(mockSupabaseClient.gte).toHaveBeenCalledWith(
        "transaction_date",
        "2024-01-01T00:00:00Z",
      );
      expect(mockSupabaseClient.lte).toHaveBeenCalledWith(
        "transaction_date",
        "2024-01-31T23:59:59Z",
      );
    });
  });

  describe("getBalanceAt", () => {
    const restaurantId = "restaurant-123";

    it("should return balance at point in time", async () => {
      mockSupabaseClient.rpc.mockResolvedValue({
        data: 15,
        error: null,
      });

      const result = await service.getBalanceAt(
        restaurantId,
        "inv-123",
        "2024-01-15T12:00:00Z",
        StockType.LIVE,
      );

      expect(result.balance).toBe(15);
      expect(result.inventoryId).toBe("inv-123");
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith(
        "get_inventory_balance_at",
        expect.objectContaining({
          p_inventory_id: "inv-123",
          p_as_of: "2024-01-15T12:00:00Z",
          p_stock_type: "live",
        }),
      );
    });
  });

  describe("getTransactionSummary", () => {
    const restaurantId = "restaurant-123";

    /**
     * A fake client for the two reads the summary makes: the window's
     * movements (paged by readWholeWindow: order id, gt cursor, limit, exact
     * count) and each moved good's unit. Filters are honoured, so a movement
     * of another house or outside the window is not counted.
     */
    function summaryWith(
      movements: Array<Record<string, unknown>>,
      units: Record<string, string>,
      opts: { unitsError?: string } = {},
    ) {
      const calls: Array<{ table: string; filters: Array<[string, string, unknown]> }> = [];
      const from = (table: string) => {
        const filters: Array<[string, string, unknown]> = [];
        calls.push({ table, filters });
        let limitTo = Infinity;
        const b: any = {
          select: () => b,
          eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), b),
          gte: (c: string, v: unknown) => (filters.push(["gte", c, v]), b),
          lte: (c: string, v: unknown) => (filters.push(["lte", c, v]), b),
          gt: (c: string, v: unknown) => (filters.push(["gt", c, v]), b),
          in: (c: string, v: unknown) => (filters.push(["in", c, v]), b),
          order: () => b,
          limit: (n: number) => ((limitTo = n), b),
          then: (res: any, rej: any) => {
            if (table === "restaurant_inventory") {
              if (opts.unitsError) return Promise.resolve({ data: null, error: { message: opts.unitsError } }).then(res, rej);
              const ids = (filters.find((f) => f[0] === "in")?.[2] as string[]) ?? [];
              return Promise.resolve({
                data: ids.filter((id) => units[id]).map((id) => ({ id, uom: units[id] })),
                error: null,
              }).then(res, rej);
            }
            const keep = (r: Record<string, unknown>) =>
              filters.every(([op, c, v]) =>
                op === "eq" ? r[c] === v
                : op === "gte" ? String(r[c]) >= String(v)
                : op === "lte" ? String(r[c]) <= String(v)
                : op === "gt" ? String(r[c]) > String(v)
                : true,
              );
            const all = movements
              .filter(keep)
              .sort((a, b) => String(a.id).localeCompare(String(b.id)));
            return Promise.resolve({ data: all.slice(0, limitTo), error: null, count: all.length }).then(res, rej);
          },
        };
        return b;
      };
      const svc = new InventoryLedgerService(
        { supabase: { from } } as any,
        mockEventsService as any,
      );
      return { svc, calls };
    }

    const mv = (id: string, inventory_id: string | null, transaction_type: string, source: string, quantity_change: number, extra: Record<string, unknown> = {}) => ({
      id,
      restaurant_id: restaurantId,
      transaction_date: "2024-01-10T12:00:00Z",
      inventory_id,
      transaction_type,
      source,
      quantity_change,
      ...extra,
    });

    it("sums one unit's movements, by type and by source", async () => {
      const { svc } = summaryWith(
        [
          mv("t1", "wine-a", "sale", "pos", -5),
          mv("t2", "wine-a", "sale", "pos", -3),
          mv("t3", "wine-b", "purchase", "order", 24),
          mv("t4", "wine-b", "waste", "manual", -1),
          // Another house's movement and one outside the window are not counted.
          mv("t5", "wine-a", "sale", "pos", -99, { restaurant_id: "other" }),
          mv("t6", "wine-a", "sale", "pos", -99, { transaction_date: "2024-02-15T00:00:00Z" }),
        ],
        { "wine-a": "bottle", "wine-b": "bottle" },
      );
      const result = await svc.getTransactionSummary(restaurantId, "2024-01-01", "2024-01-31");
      expect(result.unit).toBe("bottle");
      expect(result.totalIn).toBe(24);
      expect(result.totalOut).toBe(9); // 5 + 3 + 1
      expect(result.netChange).toBe(15);
      expect(result.transactionCount).toBe(4);
      expect(result.byType.sale).toEqual({ count: 2, quantity: -8 });
      expect(result.bySource.pos).toEqual({ count: 2, quantity: -8 });
      expect(result.byUnit).toEqual({ bottle: { count: 4, totalIn: 24, totalOut: 9, netChange: 15 } });
    });

    it("never adds grams to bottles: a mixed window gives per-unit sums and null totals", async () => {
      const { svc } = summaryWith(
        [
          mv("t1", "wine-a", "sale", "pos", -2),
          mv("t2", "flour", "sale", "pos", -500),
          mv("t3", "flour", "purchase", "order", 1000),
        ],
        { "wine-a": "bottle", flour: "g" },
      );
      const result = await svc.getTransactionSummary(restaurantId, "2024-01-01", "2024-01-31");
      expect(result.unit).toBeNull();
      expect(result.totalIn).toBeNull();
      expect(result.totalOut).toBeNull();
      expect(result.netChange).toBeNull();
      expect(result.byUnit).toEqual({
        bottle: { count: 1, totalIn: 0, totalOut: 2, netChange: -2 },
        g: { count: 2, totalIn: 1000, totalOut: 500, netChange: 500 },
      });
      // The sale group holds bottles and grams: its quantity is not a quantity.
      expect(result.byType.sale).toEqual({ count: 2, quantity: null });
      expect(result.byType.purchase).toEqual({ count: 1, quantity: 1000 });
      expect(result.transactionCount).toBe(3);
    });

    it("reads past PostgREST's 1000-row page: every movement is summed", async () => {
      const many = Array.from({ length: 2345 }, (_, i) =>
        mv(`t${String(i).padStart(5, "0")}`, "wine-a", "sale", "pos", -1),
      );
      const { svc } = summaryWith(many, { "wine-a": "bottle" });
      const result = await svc.getTransactionSummary(restaurantId, "2024-01-01", "2024-01-31");
      expect(result.transactionCount).toBe(2345);
      expect(result.totalOut).toBe(2345);
    });

    it("an empty window is zero in no unit", async () => {
      const { svc } = summaryWith([], {});
      const result = await svc.getTransactionSummary(restaurantId, "2024-01-01", "2024-01-31");
      expect(result).toMatchObject({ unit: null, totalIn: 0, totalOut: 0, netChange: 0, transactionCount: 0, byUnit: {} });
    });

    it.each([
      ["no startDate", undefined, "2024-01-31", /needs a startDate/],
      ["no endDate", "2024-01-01", undefined, /needs a endDate/],
      ["an unreadable date", "yesterday", "2024-01-31", /not a date/],
      ["a start after the end", "2024-02-01", "2024-01-31", /after the endDate/],
    ])("[REVERT-FAILS] %s is a 400 in words, before any read", async (_label, start, end, words) => {
      const { svc, calls } = summaryWith([], {});
      await expect(
        svc.getTransactionSummary(restaurantId, start as any, end as any),
      ).rejects.toThrow(words);
      await expect(
        svc.getTransactionSummary(restaurantId, start as any, end as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(calls).toEqual([]);
    });

    it("a session in no house is a 400, never a read of every house", async () => {
      const { svc, calls } = summaryWith([], {});
      await expect(svc.getTransactionSummary("", "2024-01-01", "2024-01-31")).rejects.toBeInstanceOf(BadRequestException);
      expect(calls).toEqual([]);
    });

    it("refuses when the goods' units cannot be read, rather than summing blind", async () => {
      const { svc } = summaryWith([mv("t1", "wine-a", "sale", "pos", -1)], {}, { unitsError: "boom" });
      await expect(svc.getTransactionSummary(restaurantId, "2024-01-01", "2024-01-31")).rejects.toThrow(/units could not be read/);
    });
  });

  // Ported to the Phase 2 write model (2026-07-14): reconcileInventory applied the
  // adjustment via `apply_stock_movement` instead of the removed
  // record_inventory_transaction path that direct-updated the ghost `live_stock`
  // column. See .planning/FIX_ERROR_LOG.md.
  //
  // Re-pointed again 2026-09-02 (ADR 0078 — a count is a record). It now routes
  // through `record_stock_count`, which writes the count unconditionally and
  // moves stock only as a consequence of a non-zero difference.
  describe("reconcileInventory", () => {
    const restaurantId = "restaurant-123";
    const userId = "user-456";

    it("records the count AND the movement when the count disagrees", async () => {
      const transactionId = "txn-reconcile";

      mockSupabaseClient.rpc.mockResolvedValue({
        data: {
          count_id: "count-1",
          expected_qty: 10,
          counted_qty: 12,
          variance_qty: 2,
          transaction_id: transactionId,
          counted_at: "2026-09-02T10:00:00.000Z",
          replayed: false,
        },
        error: null,
      });

      mockSupabaseClient.single.mockResolvedValueOnce({
        data: {
          id: transactionId,
          restaurant_id: restaurantId,
          inventory_id: "inv-123",
          wine_id: "wine-456",
          transaction_type: "reconciliation",
          source: "reconciliation",
          quantity_change: 2,
          quantity_before: 10,
          quantity_after: 12,
          stock_type: "live",
          performed_by: userId,
          performed_by_type: "user",
          reason: "Physical count reconciliation",
          transaction_date: new Date().toISOString(),
          created_at: new Date().toISOString(),
          metadata: {},
        },
        error: null,
      });

      const result = await service.reconcileInventory(
        restaurantId,
        userId,
        "inv-123",
        "wine-456",
        12,
      );

      // BOTH halves. The count is the record; the movement is its consequence.
      expect(result.count.countId).toBe("count-1");
      expect(result.count.varianceQty).toBe(2);
      expect(result.transaction?.quantityChange).toBe(2);
      expect(result.transaction?.transactionType).toBe("reconciliation");
    });

    // The inverse of the assertion this file carried until 2026-09-02, which was
    // `.rejects.toThrow(BadRequestException)` for exactly this input. That
    // behaviour is what ADR 0078 removes: a manager who counted a shelf and found
    // it correct got a 400, and the correct outcome left no record anywhere.
    it("does NOT 400 when the count matches — agreement is a recorded result", async () => {
      // Stocked so the PRE-FIX code reaches its own
      // `throw new BadRequestException("No adjustment needed - counts match")`
      // rather than failing earlier on an unmocked read: this test must fail for
      // the reason it is about. The post-fix path never reads this table at all.
      mockSupabaseClient.single.mockResolvedValue({
        data: { stock_live: 10 },
        error: null,
      });
      mockSupabaseClient.rpc.mockResolvedValue({
        data: {
          count_id: "count-2",
          expected_qty: 10,
          counted_qty: 10,
          variance_qty: 0,
          transaction_id: null,
          counted_at: "2026-09-02T10:05:00.000Z",
          replayed: false,
        },
        error: null,
      });

      const result = await service.reconcileInventory(
        restaurantId,
        userId,
        "inv-123",
        "wine-456",
        10, // same as current
      );

      expect(result.count.countId).toBe("count-2");
      expect(result.count.varianceQty).toBe(0);
      // Null because nothing had to move — a result, not missing data.
      expect(result.transaction).toBeNull();
      // And it did not go looking for a transaction that does not exist.
      expect(mockSupabaseClient.single).not.toHaveBeenCalled();
    });

    it("goes through record_stock_count, not apply_stock_movement", async () => {
      // ADR 0141, Correction: reconcileInventory now checks ownership first.
      mockSupabaseClient.maybeSingle.mockResolvedValueOnce({ data: { id: "owned" }, error: null });
      mockSupabaseClient.rpc.mockResolvedValue({
        data: {
          count_id: "count-3",
          expected_qty: 4,
          counted_qty: 4,
          variance_qty: 0,
          transaction_id: null,
          counted_at: "2026-09-02T10:06:00.000Z",
          replayed: false,
        },
        error: null,
      });

      await service.reconcileInventory(
        restaurantId,
        userId,
        "inv-123",
        "wine-456",
        4,
        undefined,
        "client-abc",
      );

      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith(
        "record_stock_count",
        expect.objectContaining({
          p_inventory_id: "inv-123",
          p_counted_qty: 4,
          p_source: "reconciliation",
          p_performed_by: userId,
          p_idempotency_key: "reconcile:inv-123:client-abc",
        }),
      );
      const usedRpcs = mockSupabaseClient.rpc.mock.calls.map((c) => c[0]);
      expect(usedRpcs).not.toContain("apply_stock_movement");
      // The old path SELECTed restaurant_inventory.stock_live with no lock and
      // diffed against it in JS — the A11 race. The expected quantity is now read
      // inside the RPC, under the row lock.
      //
      // Narrowed 2026-09-12 (ADR 0141, Correction), not weakened. This used to
      // forbid ANY read of restaurant_inventory, which was a proxy for the real
      // rule. The ownership check that now runs before the RPC reads that table
      // too -- but it selects only `id`, to prove the item belongs to the house.
      // What the A11 race needs forbidden is reading a QUANTITY in JS, so that
      // is what is asserted: no select on this path names a stock or quantity
      // column.
      const selectedColumns = mockSupabaseClient.select.mock.calls.map((c) =>
        String(c[0] ?? ""),
      );
      //
      // Tightened 2026-09-12 (ADR 0141, second correction): `select("*")` names
      // no column and returns every one, stock_live included, so a filter on
      // column NAMES let the A11 race back in through a star -- the
      // adversarial pass added a `select("*")` read before the RPC and this
      // test stayed green. A star, bare or inside an embedded relation, is
      // refused as well.
      expect(
        selectedColumns.filter((cols) => /stock|qty|quantity|\*/i.test(cols)),
      ).toEqual([]);
      expect(mockSupabaseClient.from).toHaveBeenCalledWith(
        "restaurant_inventory",
      );
      expect(selectedColumns).toContain("id");
    });

    it("refuses to report success when the RPC returns no payload", async () => {
      // A successful record_stock_count always returns an object. Treating an
      // empty response as "fine" is the absence-as-health fault this ADR removes.
      mockSupabaseClient.rpc.mockResolvedValue({ data: null, error: null });

      await expect(
        service.reconcileInventory(
          restaurantId,
          userId,
          "inv-123",
          "wine-456",
          7,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("createBulkTransactions", () => {
    const restaurantId = "restaurant-123";
    const userId = "user-456";

    it("should create multiple transactions", async () => {
      const transactions = [
        {
          inventoryId: "inv-1",
          wineId: "wine-1",
          transactionType: TransactionType.SALE,
          source: TransactionSource.POS,
          quantityChange: -2,
          idempotencyKey: "test-key-bulk-1",
        },
        {
          inventoryId: "inv-2",
          wineId: "wine-2",
          transactionType: TransactionType.SALE,
          source: TransactionSource.POS,
          quantityChange: -1,
          idempotencyKey: "test-key-bulk-2",
        },
      ];

      // Mock successful transactions
      mockSupabaseClient.rpc
        .mockResolvedValueOnce({ data: "txn-1", error: null })
        .mockResolvedValueOnce({ data: "txn-2", error: null });

      // ADR 0141. Each transaction now makes TWO maybeSingle() reads, in this
      // order: the ownership probe before the RPC, then the read-back after it
      // (which is no longer `getTransaction`, because a row that a committed
      // write returned is not something that can be "not found").
      mockSupabaseClient.maybeSingle
        .mockResolvedValueOnce({ data: { id: "inv-1" }, error: null })
        .mockResolvedValueOnce({
          data: {
            id: "txn-1",
            restaurant_id: restaurantId,
            inventory_id: "inv-1",
            wine_id: "wine-1",
            transaction_type: "sale",
            source: "pos",
            quantity_change: -2,
            quantity_before: 10,
            quantity_after: 8,
            stock_type: "live",
            performed_by_type: "user",
            transaction_date: new Date().toISOString(),
            created_at: new Date().toISOString(),
            metadata: {},
          },
          error: null,
        })
        .mockResolvedValueOnce({ data: { id: "inv-2" }, error: null })
        .mockResolvedValueOnce({
          data: {
            id: "txn-2",
            restaurant_id: restaurantId,
            inventory_id: "inv-2",
            wine_id: "wine-2",
            transaction_type: "sale",
            source: "pos",
            quantity_change: -1,
            quantity_before: 5,
            quantity_after: 4,
            stock_type: "live",
            performed_by_type: "user",
            transaction_date: new Date().toISOString(),
            created_at: new Date().toISOString(),
            metadata: {},
          },
          error: null,
        });

      const result = await service.createBulkTransactions(
        restaurantId,
        userId,
        {
          transactions,
        },
      );

      expect(result.successCount).toBe(2);
      expect(result.failedCount).toBe(0);
      expect(result.createdIds).toHaveLength(2);
    });
  });
});
