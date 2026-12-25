import { Test, TestingModule } from "@nestjs/testing";
import { BadRequestException, ConflictException, HttpException } from "@nestjs/common";
import { InventoryService } from "./inventory.service";
import { DatabaseService } from "../database/database.service";
import { PhotoCountService } from "./photo-count.service";

describe("InventoryService", () => {
  let service: InventoryService;
  const mockEstimate = jest.fn();

  // Each test configures specific return values via these jest.fn references.
  const mockSingle = jest.fn();
  const mockExecute = jest.fn();
  // createInventoryItem applies initial stock as a lot via the
  // `apply_stock_movement` RPC and then re-fetches the fresh row, so the mock
  // client must expose `.rpc()` as well as the fluent chain.
  const mockRpc = jest.fn();
  const mockMaybeSingle = jest.fn();

  const mockSupabaseChain = {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    neq: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    single: mockSingle,
    maybeSingle: mockMaybeSingle,
    execute: mockExecute,
    rpc: mockRpc,
  };

  const mockDatabaseService = {
    getClient: jest.fn(() => mockSupabaseChain),
    supabase: mockSupabaseChain,
    getRestaurantInventory: jest.fn().mockResolvedValue([]),
    getLowStockItems: jest.fn().mockResolvedValue([]),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    // clearAllMocks does NOT drop values queued with mockResolvedValueOnce, so an
    // unconsumed one leaked into the next test. It surfaced when ADR 0141's
    // ownership check began refusing before an RPC a test had queued an error
    // for: that error was then served to the FOLLOWING test. Reset the three
    // queues outright; the defaults are re-applied just below.
    mockRpc.mockReset();
    mockSingle.mockReset();
    mockMaybeSingle.mockReset();
    // Restore the chain mock after clearAllMocks wipes return values
    mockSupabaseChain.from.mockReturnThis();
    mockSupabaseChain.select.mockReturnThis();
    mockSupabaseChain.insert.mockReturnThis();
    mockSupabaseChain.update.mockReturnThis();
    mockSupabaseChain.eq.mockReturnThis();
    mockSupabaseChain.neq.mockReturnThis();
    mockSupabaseChain.is.mockReturnThis();
    mockSupabaseChain.order.mockReturnThis();
    // apply_stock_movement RPC resolves with no error by default
    mockRpc.mockResolvedValue({ data: null, error: null });
    // Safe fallback for any single() call not explicitly queued with
    // mockResolvedValueOnce — notably the post-insert fresh re-fetch. Returning
    // { data: null } makes createInventoryItem fall back to the inserted row.
    mockSingle.mockResolvedValue({ data: null, error: null });
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    mockEstimate.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: DatabaseService, useValue: mockDatabaseService },
        { provide: PhotoCountService, useValue: { estimate: mockEstimate } },
      ],
    }).compile();

    service = module.get<InventoryService>(InventoryService);
  });

  describe("createInventoryItem — opening stock is booked, or said not to be", () => {
    const queue = (existing: { id: string; is_active: boolean } | null) =>
      mockSingle
        .mockResolvedValueOnce({ data: { name: "Barolo" }, error: null })
        .mockResolvedValueOnce({ data: existing, error: null })
        .mockResolvedValueOnce({ data: { id: "inv-1", wine_name: "Barolo" }, error: null });
    const add = () =>
      service.createInventoryItem("rest-1", { wineId: "mw-1", stockLive: 12 } as any);

    it.each([
      ["a new wine", null],
      ["a wine brought back", { id: "inv-1", is_active: false }],
    ])("%s whose stock was refused is a 422 that names the saved item", async (_n, existing) => {
      queue(existing);
      mockRpc.mockResolvedValue({ data: null, error: { message: "lot refused" } });
      const err = await add().catch((e) => e);
      expect(err.getStatus()).toBe(422);
      expect(err.getResponse()).toMatchObject({
        existingId: "inv-1",
        message: expect.stringContaining("opening stock of 12 was not recorded"),
      });
      expect(JSON.stringify(err.getResponse())).not.toContain("lot refused");
    });

    it.each([
      ["saved", { data: { outcome: "changed", bottle_price: 62 }, error: null }, "Its price was saved.", "changed"],
      ["refused", { data: null, error: { message: "no" } }, "Its price was not saved either.", "failed"],
    ])("a price named with it that was %s is said in the same answer", async (_n, priced, said, outcome) => {
      queue(null);
      mockRpc.mockImplementation((fn: string) =>
        Promise.resolve(
          fn === "apply_stock_movement" ? { data: null, error: { message: "lot refused" } } : priced,
        ),
      );
      const err = await service
        .createInventoryItem("rest-1", { wineId: "mw-1", stockLive: 12, menuPriceBottle: 62 } as any, "user-7")
        .catch((e) => e);
      expect(err.getStatus()).toBe(422);
      expect(err.getResponse()).toMatchObject({
        message: expect.stringContaining(said),
        priceChange: { outcome },
      });
    });

    it("bringing a wine back does not write its stock over the lots it still has", async () => {
      queue({ id: "inv-1", is_active: false });
      await add().catch(() => undefined);
      const patch = mockSupabaseChain.update.mock.calls[0][0];
      expect(patch).toMatchObject({ is_active: true });
      expect(patch).not.toHaveProperty("stock_live");
    });
  });

  describe("createInventoryItem — a par of 0 stays 0 (QA round 2, U-3)", () => {
    const queueNewWine = () =>
      mockSingle
        .mockResolvedValueOnce({ data: { name: "Lime wedge" }, error: null })
        .mockResolvedValueOnce({
          data: null,
          error: { code: "PGRST116", message: "not found" },
        })
        .mockResolvedValueOnce({
          data: { id: "inv-par-0", wine_name: "Lime wedge" },
          error: null,
        });

    it("saves par 0 and max 0 as 0, not as 6 and 24", async () => {
      queueNewWine();
      await service.createInventoryItem("rest-1", {
        wineId: "mw-par-0",
        stockLive: 0,
        providerId: null,
        thresholdMin: 0,
        thresholdMax: 0,
      } as any);

      const insertCall = mockSupabaseChain.insert.mock.calls[0][0];
      expect(insertCall.threshold_min).toBe(0);
      expect(insertCall.threshold_max).toBe(0);
    });

    it("gives a par the caller left out the one the house stated", async () => {
      queueNewWine();
      mockMaybeSingle.mockResolvedValue({
        data: { default_threshold_min: 12 },
        error: null,
      });
      await service.createInventoryItem("rest-1", {
        wineId: "mw-par-house",
        stockLive: 0,
        providerId: null,
      } as any);

      const insertCall = mockSupabaseChain.insert.mock.calls[0][0];
      expect(insertCall.threshold_min).toBe(12);
      expect(insertCall.threshold_max).toBe(24);
    });

    it("adds nothing when the house's par could not be read", async () => {
      queueNewWine();
      mockMaybeSingle.mockResolvedValue({
        data: null,
        error: { message: "timeout" },
      });
      mockSupabaseChain.insert.mockClear();
      await expect(
        service.createInventoryItem("rest-1", {
          wineId: "mw-par-unread",
          stockLive: 0,
          providerId: null,
        } as any),
      ).rejects.toMatchObject({ status: 503 });
      expect(mockSupabaseChain.insert).not.toHaveBeenCalled();
    });

    it("gives a house that stated none the same 3 the menu path gives, not 6", async () => {
      queueNewWine();
      await service.createInventoryItem("rest-1", {
        wineId: "mw-par-none",
        stockLive: 0,
        providerId: null,
      } as any);

      const insertCall = mockSupabaseChain.insert.mock.calls[0][0];
      expect(insertCall.threshold_min).toBe(3);
      expect(insertCall.threshold_max).toBe(24);
    });

    it("does not ask the house when the caller typed a par, even 0", async () => {
      queueNewWine();
      mockMaybeSingle.mockClear();
      await service.createInventoryItem("rest-1", {
        wineId: "mw-par-typed",
        stockLive: 0,
        providerId: null,
        thresholdMin: 0,
      } as any);

      expect(mockSupabaseChain.insert.mock.calls[0][0].threshold_min).toBe(0);
      expect(mockMaybeSingle).not.toHaveBeenCalled();
    });
  });

  describe("createInventoryItem — wine_name population (regression: Bug 1)", () => {
    it("returns a non-null wineName when the master wine library resolves a name", async () => {
      // Call 1: no existing inventory item (duplicate check → PGRST116 = not found)
      // Call 2: master_wine_library name lookup → 'Château Pétrus'
      // Call 3: the INSERT .single() → full row with wine_name populated
      mockSingle
        .mockResolvedValueOnce({
          data: null,
          error: { code: "PGRST116", message: "not found" },
        })
        .mockResolvedValueOnce({
          data: { name: "Château Pétrus" },
          error: null,
        })
        .mockResolvedValueOnce({
          data: {
            id: "inv-uuid-1",
            restaurant_id: "rest-1",
            master_wine_id: "mw-1",
            wine_name: "Château Pétrus",
            stock_live: 6,
            master_wine_library: {
              name: "Château Pétrus",
              bottle_size_ml: 750,
            },
            restaurants: { default_pour_ml: 150, measurement_unit: "oz" },
          },
          error: null,
        });

      const result = await service.createInventoryItem("rest-1", {
        wineId: "mw-1",
        stockLive: 6,
        providerId: null,
        thresholdMin: 6,
        thresholdMax: 24,
      } as any);

      expect(result.wineName).toBe("Château Pétrus");
      expect(result.wine_name).toBe("Château Pétrus");
    });

    it("includes wine_name in the INSERT payload sent to Supabase", async () => {
      // Real call order:
      //  1. master_wine_library name lookup  → single()
      //  2. restaurant_inventory existing check → single() — PGRST116 = not found → proceed to INSERT
      //  3. INSERT .select().single() → inserted row
      mockSingle
        .mockResolvedValueOnce({
          data: { name: "Barolo Riserva" },
          error: null,
        })
        .mockResolvedValueOnce({
          data: null,
          error: { code: "PGRST116", message: "not found" },
        })
        .mockResolvedValueOnce({
          data: {
            id: "inv-uuid-2",
            wine_name: "Barolo Riserva",
            master_wine_library: {
              name: "Barolo Riserva",
              bottle_size_ml: 750,
            },
            restaurants: { default_pour_ml: 150, measurement_unit: "oz" },
          },
          error: null,
        });

      await service.createInventoryItem("rest-1", {
        wineId: "mw-2",
        stockLive: 3,
        providerId: null,
        thresholdMin: 6,
        thresholdMax: 24,
      } as any);

      // Verify the insert call received an object containing wine_name
      const insertCall = mockSupabaseChain.insert.mock.calls[0][0];
      expect(insertCall).toMatchObject({ wine_name: "Barolo Riserva" });
    });

    it("falls back to master_wine_library.name via mapInventoryItem when wine_name column is null", () => {
      // Access the private method via bracket notation for the unit test
      const row = {
        id: "inv-3",
        wine_name: null,
        master_wine_library: {
          name: "Pinot Noir Reserve",
          bottle_size_ml: 750,
        },
        restaurants: { default_pour_ml: 150 },
        bottle_size_ml: null,
        pour_size_ml: null,
        glasses_per_bottle_override: null,
      };
      const result = (service as any).mapInventoryItem(row);
      expect(result.wineName).toBe("Pinot Noir Reserve");
      expect(result.wine_name).toBe("Pinot Noir Reserve");
    });

    it("never returns wineName as undefined — returns null when no source available", () => {
      const row = {
        id: "inv-4",
        wine_name: null,
        master_wine_library: null,
        restaurants: null,
        bottle_size_ml: null,
        pour_size_ml: null,
        glasses_per_bottle_override: null,
      };
      const result = (service as any).mapInventoryItem(row);
      // Must be null, not undefined — undefined as an object key becomes the string "undefined"
      expect(result.wineName).toBeNull();
      expect(result.wine_name).toBeNull();
    });
  });

  // ADR 0193 (founder, 2026-09-21: "it should be changed whenever the manager
  // wants"). The house's own bottle price IS `menu_price_current` -- the
  // column every margin, valuation and POS path already reads. The cellar
  // lane's second column (`menu_price_bottle`, migration 20260921112300) was
  // removed before merge; these tests pin that there is one bottle price,
  // that it reaches the wire as `menuPriceBottle`, and that an edit goes
  // through `set_house_menu_price` (history row + actor), never a plain UPDATE.
  describe("the house bottle price is menu_price_current (ADR 0193)", () => {
    const priceRpc = (result: Record<string, unknown> | null, error: unknown = null) =>
      mockRpc.mockImplementation(async (fn: string) =>
        fn === "set_house_menu_price"
          ? { data: result, error }
          : { data: null, error: null },
      );
    const priceCalls = () =>
      mockRpc.mock.calls.filter(([fn]: [string]) => fn === "set_house_menu_price");

    it("maps row.menu_price_current to menuPriceBottle via mapInventoryItem", () => {
      const row = {
        id: "inv-5",
        wine_name: "Boğazkere 2021",
        master_wine_library: null,
        restaurants: null,
        bottle_size_ml: null,
        pour_size_ml: null,
        glasses_per_bottle_override: null,
        menu_price_glass: 15,
        menu_price_current: 62,
      };
      const result = (service as any).mapInventoryItem(row);
      expect(result.menuPriceGlass).toBe(15);
      expect(result.menuPriceBottle).toBe(62);
    });

    it("reads no second bottle column: a row carrying only menu_price_bottle has no house bottle price", () => {
      const row = {
        id: "inv-5b",
        wine_name: "Boğazkere 2021",
        master_wine_library: null,
        restaurants: null,
        menu_price_current: null,
        menu_price_bottle: 99,
      };
      const result = (service as any).mapInventoryItem(row);
      expect(result.menuPriceBottle).toBeUndefined();
    });

    it("undefined, not a coerced number, when the column is null -- and the key is mapped", () => {
      const row = {
        id: "inv-6",
        wine_name: "Boğazkere 2021",
        master_wine_library: null,
        restaurants: null,
        bottle_size_ml: null,
        pour_size_ml: null,
        glasses_per_bottle_override: null,
        menu_price_glass: null,
        menu_price_current: null,
      };
      const result = (service as any).mapInventoryItem(row);
      expect(result.menuPriceGlass).toBeUndefined();
      expect(result.menuPriceBottle).toBeUndefined();
      // A key never SET and a key mapped to undefined both read undefined; this
      // is the assertion that tells "mapped, and null" from "never mapped".
      expect(Object.prototype.hasOwnProperty.call(result, "menuPriceBottle")).toBe(true);
    });

    it("a price named on create goes through set_house_menu_price BY THE PERSON, never in the INSERT (founder answer 5)", async () => {
      priceRpc({ outcome: "changed", bottle_price: 62, glass_price: null, previous_bottle: null, previous_glass: null });
      mockSingle
        .mockResolvedValueOnce({ data: { name: "Barolo Riserva" }, error: null })
        .mockResolvedValueOnce({ data: null, error: { code: "PGRST116", message: "not found" } })
        .mockResolvedValueOnce({
          data: {
            id: "inv-7",
            wine_name: "Barolo Riserva",
            menu_price_current: 62,
            master_wine_library: { name: "Barolo Riserva", bottle_size_ml: 750 },
            restaurants: { default_pour_ml: 150, measurement_unit: "oz" },
          },
          error: null,
        });

      const result: any = await service.createInventoryItem(
        "rest-1",
        {
          wineId: "mw-3",
          stockLive: 3,
          providerId: null,
          thresholdMin: 6,
          thresholdMax: 24,
          menuPriceBottle: 62,
        } as any,
        "user-7",
      );

      const insertCall = mockSupabaseChain.insert.mock.calls[0][0];
      // The insert carries no price, so the trigger never records a version
      // "by nobody"; the writer below names the person.
      expect(insertCall).not.toHaveProperty("menu_price_current");
      expect(insertCall).not.toHaveProperty("menu_price_glass");
      expect(insertCall).not.toHaveProperty("menu_price_bottle");
      expect(priceCalls()).toHaveLength(1);
      expect(priceCalls()[0][1]).toMatchObject({
        p_restaurant_id: "rest-1",
        p_set_bottle: true,
        p_bottle_price: 62,
        p_set_glass: false,
        p_change_source: "manual",
        p_changed_by: "user-7",
        p_reason: "set when the wine was added",
      });
      expect(result.priceChange).toMatchObject({ outcome: "changed" });
    });

    it("a price write that fails after the wine is added is SAID in the response, not swallowed", async () => {
      priceRpc(null, { code: "22023", message: "a price change names the person who made it" });
      mockSingle
        .mockResolvedValueOnce({ data: { name: "Barolo Riserva" }, error: null })
        .mockResolvedValueOnce({ data: null, error: { code: "PGRST116", message: "not found" } })
        .mockResolvedValueOnce({ data: { id: "inv-10", wine_name: "Barolo Riserva" }, error: null });

      const result: any = await service.createInventoryItem(
        "rest-1",
        { wineId: "mw-6", providerId: null, thresholdMin: 6, thresholdMax: 24, menuPriceGlass: 14 } as any,
        null,
      );
      expect(result.priceChange).toMatchObject({ outcome: "failed" });
      expect(result.priceChange.error).toMatch(/names the person/);
    });

    it("bulk: a NEW line's price is written by the person; the insert carries none", async () => {
      priceRpc({ outcome: "changed", bottle_price: 40, glass_price: 9 });
      // The line arrives with a wineId. maybeSingle reads, in order: the
      // library row (resolveBulkLineWine), the house's existing row (none),
      // and the library name for the new row's label; the insert returns the id.
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { default_threshold_min: 3 }, error: null }) // the house's par, read once up front
        .mockResolvedValueOnce({ data: { id: "mw-9", name: "Rioja", library_tier: 1 }, error: null })
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: { name: "Rioja" }, error: null });
      mockSingle.mockResolvedValueOnce({ data: { id: "inv-11" }, error: null });

      const out: any = await service.bulkCreateInventoryItems(
        "rest-1",
        { items: [{ wineId: "mw-9", menuPriceBottle: 40, menuPriceGlass: 9 }] } as any,
        "user-8",
      );
      const insertCall = mockSupabaseChain.insert.mock.calls[0][0];
      expect(insertCall).not.toHaveProperty("menu_price_current");
      expect(insertCall).not.toHaveProperty("menu_price_glass");
      expect(priceCalls()[0][1]).toMatchObject({
        p_inventory_id: "inv-11",
        p_bottle_price: 40,
        p_glass_price: 9,
        p_changed_by: "user-8",
        p_change_source: "manual",
      });
      expect(out.results[0]).toMatchObject({ status: "created", priceSync: "changed" });
    });

    it("bulk: the house's par is read ONCE for the whole request, before any line resolves (r102 review)", async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { default_threshold_min: 12 }, error: null })
        .mockResolvedValueOnce({ data: { id: "mw-a", name: "A", library_tier: 1 }, error: null })
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: { name: "A" }, error: null })
        .mockResolvedValueOnce({ data: { id: "mw-b", name: "B", library_tier: 1 }, error: null })
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: { name: "B" }, error: null });
      mockSingle
        .mockResolvedValueOnce({ data: { id: "inv-a" }, error: null })
        .mockResolvedValueOnce({ data: { id: "inv-b" }, error: null });
      const out: any = await service.bulkCreateInventoryItems(
        "rest-1",
        { items: [{ wineId: "mw-a" }, { wineId: "mw-b" }] } as any,
        "user-8",
      );
      expect(out.created).toBe(2);
      expect(mockSupabaseChain.from.mock.calls.filter((c: any[]) => c[0] === "restaurants")).toHaveLength(1);
      expect(mockSupabaseChain.insert.mock.calls.map((c: any[]) => c[0].threshold_min)).toEqual([12, 12]);
    });

    it("bulk: a par that cannot be read refuses the whole request before any line resolves or is written (r102 review)", async () => {
      mockMaybeSingle.mockResolvedValueOnce({ data: null, error: { message: "connection reset" } });
      await expect(
        service.bulkCreateInventoryItems("rest-1", { items: [{ wineId: "mw-a" }, { wineId: "mw-b" }] } as any, "user-8"),
      ).rejects.toMatchObject({ status: 503 });
      expect(mockSupabaseChain.from.mock.calls.filter((c: any[]) => c[0] === "master_wine_library")).toHaveLength(0);
      expect(mockSupabaseChain.insert).not.toHaveBeenCalled();
    });

    it("bulk: lines that all state their own par never read the house's (r102 review)", async () => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: "mw-a", name: "A", library_tier: 1 }, error: null })
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: { name: "A" }, error: null });
      mockSingle.mockResolvedValueOnce({ data: { id: "inv-a" }, error: null });
      await service.bulkCreateInventoryItems("rest-1", { items: [{ wineId: "mw-a", thresholdMin: 0 }] } as any, "user-8");
      expect(mockSupabaseChain.from.mock.calls.filter((c: any[]) => c[0] === "restaurants")).toHaveLength(0);
    });

    it("omits the bottle price from the INSERT when the caller never sent it -- never a silent 0", async () => {
      mockSingle
        .mockResolvedValueOnce({ data: { name: "Barolo Riserva" }, error: null })
        .mockResolvedValueOnce({ data: null, error: { code: "PGRST116", message: "not found" } })
        .mockResolvedValueOnce({ data: { id: "inv-8", wine_name: "Barolo Riserva" }, error: null });

      await service.createInventoryItem("rest-1", {
        wineId: "mw-4",
        stockLive: 3,
        providerId: null,
        thresholdMin: 6,
        thresholdMax: 24,
      } as any);

      const insertCall = mockSupabaseChain.insert.mock.calls[0][0];
      expect(insertCall).not.toHaveProperty("menu_price_current");
      expect(insertCall).not.toHaveProperty("menu_price_bottle");
    });

    it("an edit goes through set_house_menu_price as 'manual' with the actor from the JWT, and no plain UPDATE touches a price", async () => {
      priceRpc({ outcome: "changed", bottle_price: 70, glass_price: 15, previous_bottle: 62, previous_glass: 15 });
      // ownership (maybeSingle), old values (single), reload (single).
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-9" }, error: null });
      mockSingle
        .mockResolvedValueOnce({
          data: { stock_live: 3, shadow_stock: 0, threshold_min: 6, master_wine_id: "mw-5" },
          error: null,
        })
        .mockResolvedValueOnce({ data: { id: "inv-9", menu_price_current: 70 }, error: null });

      const result: any = await service.updateInventoryItem(
        "rest-1",
        "inv-9",
        { menuPriceBottle: 70, thresholdMin: 5 } as any,
        "user-7",
      );

      expect(priceCalls()).toHaveLength(1);
      expect(priceCalls()[0][1]).toMatchObject({
        p_restaurant_id: "rest-1",
        p_inventory_id: "inv-9",
        p_set_bottle: true,
        p_bottle_price: 70,
        p_set_glass: false,
        p_change_source: "manual",
        p_changed_by: "user-7",
      });
      for (const [patch] of mockSupabaseChain.update.mock.calls) {
        expect(patch).not.toHaveProperty("menu_price_current");
        expect(patch).not.toHaveProperty("menu_price_glass");
        expect(patch).not.toHaveProperty("menu_price_bottle");
      }
      expect(result.menuPriceBottle).toBe(70);
      expect(result.priceChange.outcome).toBe("changed");
    });

    it("a refused price change (the writer's 22023: nobody named) is a 400 and NOTHING else in the PATCH is written", async () => {
      priceRpc(null, { code: "22023", message: "a price change names the person who made it" });
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-9" }, error: null });

      await expect(
        service.updateInventoryItem("rest-1", "inv-9", { menuPriceGlass: 12, thresholdMin: 5 } as any, null),
      ).rejects.toMatchObject({ status: 400 });
      expect(mockSupabaseChain.update).not.toHaveBeenCalled();
    });

    it("the writer's P0002 (not this house's wine) is a 404", async () => {
      priceRpc(null, { code: "P0002", message: "no inventory item" });
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-9" }, error: null });

      await expect(
        service.updateInventoryItem("rest-1", "inv-9", { menuPriceBottle: 70 } as any, "user-7"),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("an answer with no outcome is an error, never a quiet success", async () => {
      priceRpc({});
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-9" }, error: null });

      await expect(
        service.updateInventoryItem("rest-1", "inv-9", { menuPriceBottle: 70 } as any, "user-7"),
      ).rejects.toMatchObject({ status: 500 });
      expect(mockSupabaseChain.update).not.toHaveBeenCalled();
    });

    it("null clears a price through the same writer (the manager may take a price off)", async () => {
      priceRpc({ outcome: "changed", bottle_price: 62, glass_price: null });
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-9" }, error: null });
      mockSingle
        .mockResolvedValueOnce({ data: { stock_live: 3, shadow_stock: 0, threshold_min: 6 }, error: null })
        .mockResolvedValueOnce({ data: { id: "inv-9", menu_price_current: 62, menu_price_glass: null }, error: null });

      await service.updateInventoryItem("rest-1", "inv-9", { menuPriceGlass: null } as any, "user-7");
      expect(priceCalls()[0][1]).toMatchObject({
        p_set_glass: true,
        p_glass_price: null,
        p_set_bottle: false,
      });
    });
  });

  describe("recordSpotCount (decisions E40-E43)", () => {
    it("rejects a negative countedQty before calling the RPC", async () => {
      await expect(
        service.recordSpotCount("rest-1", "inv-1", {
          countedQty: -1,
          clientCountId: "c1",
        }),
      ).rejects.toThrow(HttpException);
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it("rejects a missing clientCountId before calling the RPC", async () => {
      await expect(
        service.recordSpotCount("rest-1", "inv-1", {
          countedQty: 5,
          clientCountId: "",
        }),
      ).rejects.toThrow(HttpException);
      expect(mockRpc).not.toHaveBeenCalled();
    });

    // ADR 0078 — a count is a record. This block used to assert the call went to
    // `set_stock_absolute`, which returns NULL on a zero delta and therefore
    // wrote NOTHING when the count agreed.
    it("commits through record_stock_count with a count:{inventoryId}:{clientCountId} idempotency key", async () => {
      // ADR 0141, Correction: this path now checks ownership before its RPC,
      // so the item must belong to the house for the happy path to run.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      await service.recordSpotCount("rest-1", "inv-1", {
        countedQty: 8,
        clientCountId: "client-count-42",
      });

      expect(mockRpc).toHaveBeenCalledWith(
        "record_stock_count",
        expect.objectContaining({
          p_inventory_id: "inv-1",
          p_stock_state: "live",
          p_counted_qty: 8,
          p_transaction_type: "reconciliation",
          p_source: "mobile_count",
          p_idempotency_key: "count:inv-1:client-count-42",
        }),
      );
      // The primitive that could not record agreement is no longer on this path.
      const usedRpcs = mockRpc.mock.calls.map((c) => c[0]);
      expect(usedRpcs).not.toContain("set_stock_absolute");
    });

    // The core claim. A count that AGREES produces a record.
    it("returns the recorded count when the count agrees — variance 0, no movement", async () => {
      // ADR 0141, Correction: this path now checks ownership before its RPC,
      // so the item must belong to the house for the happy path to run.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      mockRpc.mockResolvedValueOnce({
        data: {
          count_id: "count-9",
          expected_qty: 8,
          counted_qty: 8,
          variance_qty: 0,
          transaction_id: null,
          counted_at: "2026-09-02T11:00:00.000Z",
          replayed: false,
        },
        error: null,
      });

      const result = await service.recordSpotCount("rest-1", "inv-1", {
        countedQty: 8,
        clientCountId: "client-count-agree",
      });

      expect(result.count).toEqual({
        countId: "count-9",
        expectedQty: 8,
        countedQty: 8,
        varianceQty: 0,
        // Null because nothing had to move. Before this ADR there was no way to
        // say that at all: set_stock_absolute returned NULL and
        // inventory_transactions CHECKs quantity_change <> 0, so the only counts
        // the system could hold were the ones that disagreed.
        transactionId: null,
        countedAt: "2026-09-02T11:00:00.000Z",
        replayed: false,
      });
    });

    it("surfaces both the count and the movement when the count disagrees", async () => {
      // ADR 0141, Correction: this path now checks ownership before its RPC,
      // so the item must belong to the house for the happy path to run.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      mockRpc.mockResolvedValueOnce({
        data: {
          count_id: "count-10",
          expected_qty: 8,
          counted_qty: 5,
          variance_qty: -3,
          transaction_id: "txn-55",
          counted_at: "2026-09-02T11:05:00.000Z",
          replayed: false,
        },
        error: null,
      });

      const result = await service.recordSpotCount("rest-1", "inv-1", {
        countedQty: 5,
        clientCountId: "client-count-disagree",
      });

      expect(result.count?.varianceQty).toBe(-3);
      expect(result.count?.transactionId).toBe("txn-55");
    });

    // A retry sends the SAME clientCountId, so it must produce the SAME
    // idempotency key — which is the count row's unique index, and therefore the
    // single gate that keeps one count from becoming two. The de-duplication
    // itself happens in Postgres (see stock-count-is-a-record.spec.ts for the
    // structural assertions on the constraint and the replay gate); what this
    // test proves is that the gateway hands the retry a key the gate can match.
    it("hands a retried count the identical key, so the retry is de-duplicable", async () => {
      // ADR 0141, Correction: this path now checks ownership before its RPC,
      // so the item must belong to the house for the happy path to run.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      const dto = { countedQty: 8, clientCountId: "client-count-retry" };
      await service.recordSpotCount("rest-1", "inv-1", { ...dto });
      await service.recordSpotCount("rest-1", "inv-1", { ...dto });

      const keys = mockRpc.mock.calls
        .filter((c) => c[0] === "record_stock_count")
        .map((c) => c[1].p_idempotency_key);
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe("count:inv-1:client-count-retry");
      expect(keys[1]).toBe(keys[0]);
    });

    // last_counted_at survives ADR 0078 as a denormalised MAX(counted_at) cache,
    // but it is no longer stamped from here: it was a SECOND round trip whose
    // failure only warned, so a count could leave no trace at all and still
    // report success. It is now written inside record_stock_count's transaction.
    it("does not stamp last_counted_at in a separate write that could fail alone", async () => {
      // ADR 0141, Correction: this path now checks ownership before its RPC,
      // so the item must belong to the house for the happy path to run.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      await service.recordSpotCount("rest-1", "inv-1", {
        countedQty: 8,
        clientCountId: "client-count-43",
      });

      const updateCall = mockSupabaseChain.update.mock.calls.find(
        (args) => "last_counted_at" in (args[0] || {}),
      );
      expect(updateCall).toBeUndefined();
    });

    it("surfaces an RPC error as an HttpException instead of silently succeeding", async () => {
      // ADR 0141, Correction: without an owned item the ownership check refuses
      // first -- a ForbiddenException IS an HttpException, so this test would
      // pass without ever reaching the RPC error it exists to test.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: "inventory not found" },
      });

      await expect(
        service.recordSpotCount("rest-1", "inv-1", {
          countedQty: 8,
          clientCountId: "client-count-44",
        }),
      ).rejects.toThrow(HttpException);
      expect(mockRpc).toHaveBeenCalled();
    });
  });

  // Recipes walk G19 / call F12: the caller's key is the only one that
  // survives a retry, and a stated pour is 10..500 whole ml. Each refusal
  // comes before the ownership read and the RPC: nothing moves.
  describe("a manual pour names its key and a real pour", () => {
    it.each([
      ["no key", { pours: 1 }],
      ["a null key", { pours: 1, idempotencyKey: null }],
      ["a blank key", { pours: 1, idempotencyKey: "  " }],
      ["a 9 ml pour", { pours: 1, pourMl: 9, idempotencyKey: "k-9" }],
      ["a 501 ml pour", { pours: 1, pourMl: 501, idempotencyKey: "k-501" }],
      ["a fractional pour", { pours: 1, pourMl: 12.5, idempotencyKey: "k-12" }],
    ])("refuses %s with 400 and pours nothing", async (_label, dto) => {
      await expect(service.recordPour("rest-1", "inv-1", dto as any)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockRpc).not.toHaveBeenCalled();
      expect(mockMaybeSingle).not.toHaveBeenCalled();
    });

    it("pours a 20 ml spirit measure with the caller's own key", async () => {
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      await service
        .recordPour("rest-1", "inv-1", { pours: 1, pourMl: 20, idempotencyKey: "k-20" })
        .catch(() => undefined);
      expect(mockRpc).toHaveBeenCalledWith(
        "record_glass_pour",
        expect.objectContaining({ p_pour_ml: 20, p_idempotency_key: "k-20" }),
      );
    });
  });

  // ADR 0315, mount-line fix (b). `record_glass_pour` looks a key up alone and
  // answers a replay with the pour it FIRST recorded. A replayed key carrying a
  // different pour must not come back as "recorded".
  describe("a replayed pour key must match the pour it recorded", () => {
    const replay = (event: unknown) => {
      mockMaybeSingle
        .mockResolvedValueOnce({ data: { id: "inv-1" }, error: null })
        .mockResolvedValueOnce(event);
      mockRpc.mockResolvedValueOnce({
        data: { idempotent: true, pour_event: "pe-1" },
        error: null,
      });
    };
    const first = {
      restaurant_id: "rest-1",
      inventory_id: "inv-1",
      pours: 2,
      pour_ml: 150,
    };

    it("passes a replay that asks for the same pour", async () => {
      replay({ data: first, error: null });
      await expect(
        service.recordPour("rest-1", "inv-1", {
          pours: 2,
          pourMl: 150,
          idempotencyKey: "k-1",
        }),
      ).resolves.toBeDefined();
    });

    it("refuses a replay that asks for a different number of glasses", async () => {
      replay({ data: first, error: null });
      await expect(
        service.recordPour("rest-1", "inv-1", {
          pours: 3,
          idempotencyKey: "k-1",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses a replay that asks for a different glass size", async () => {
      replay({ data: first, error: null });
      await expect(
        service.recordPour("rest-1", "inv-1", {
          pours: 2,
          pourMl: 175,
          idempotencyKey: "k-1",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses a replay whose key was spent on another item", async () => {
      replay({ data: { ...first, inventory_id: "inv-9" }, error: null });
      await expect(
        service.recordPour("rest-1", "inv-1", {
          pours: 2,
          idempotencyKey: "k-1",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("reads the replayed pour inside this house only, and names no figures it did not read", async () => {
      // A key another house spent: the house-scoped read finds nothing.
      replay({ data: null, error: null });
      const call = service.recordPour("rest-1", "inv-1", {
        pours: 2,
        idempotencyKey: "k-1",
      });
      await expect(call).rejects.toThrow(ConflictException);
      const missing = await call.catch((e: Error) => e.message);
      // Only the filters applied after the pour_events read began count; the
      // ownership check earlier filters restaurant_id on another table.
      const fromCalls = mockSupabaseChain.from.mock.calls;
      const at = fromCalls.findIndex(([t]: [string]) => t === "pour_events");
      expect(at).toBeGreaterThanOrEqual(0);
      const since = mockSupabaseChain.from.mock.invocationCallOrder[at];
      const filters = mockSupabaseChain.eq.mock.calls.filter(
        (_: unknown, i: number) =>
          mockSupabaseChain.eq.mock.invocationCallOrder[i] > since,
      );
      expect(filters).toEqual(
        expect.arrayContaining([
          ["id", "pe-1"],
          ["restaurant_id", "rest-1"],
        ]),
      );
      // The refusal must not tell a missing pour from one spent here.
      replay({ data: { ...first, pours: 9 }, error: null });
      const spentHere = await service
        .recordPour("rest-1", "inv-1", { pours: 2, idempotencyKey: "k-1" })
        .catch((e: Error) => e.message);
      expect(missing).toBe(spentHere);
    });

    it("refuses when the recorded pour cannot be read", async () => {
      replay({ data: null, error: { message: "boom" } });
      await expect(
        service.recordPour("rest-1", "inv-1", {
          pours: 2,
          idempotencyKey: "k-1",
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  // ADR 0078 (attribution). `transfer_stock` and `record_glass_pour` have always
  // accepted p_performed_by (baseline:1838, :1132) and these call sites never
  // passed it, so `performed_by_type` resolved to 'system' on every manual move —
  // a ledger built to answer "who moved this" answering "the system".
  describe("attribution comes from the caller, not from nowhere", () => {
    it("passes performedBy to transfer_stock", async () => {
      // ADR 0141, Correction: this path now checks ownership before its RPC,
      // so the item must belong to the house for the happy path to run.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      await service.transferStock(
        "rest-1",
        "inv-1",
        { fromLocationId: null, toLocationId: "loc-2", qty: 2 },
        "user-77",
      );

      expect(mockRpc).toHaveBeenCalledWith(
        "transfer_stock",
        expect.objectContaining({ p_performed_by: "user-77" }),
      );
    });

    it("passes performedBy to record_glass_pour", async () => {
      // ADR 0141, Correction: this path now checks ownership before its RPC,
      // so the item must belong to the house for the happy path to run.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      await service.recordPour(
        "rest-1",
        "inv-1",
        { pours: 2, source: "manual", idempotencyKey: "k-77" },
        "user-77",
      );

      expect(mockRpc).toHaveBeenCalledWith(
        "record_glass_pour",
        expect.objectContaining({ p_performed_by: "user-77" }),
      );
    });

    it("passes performedBy to the manual-override set_stock_absolute", async () => {
      // ADR 0141, second correction: updateInventoryItem now checks ownership
      // before any write, so the item must belong to the house for the path to
      // reach set_stock_absolute at all.
      mockMaybeSingle.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
      // 1: the informational old-values read. 2: the post-write re-fetch, which
      // mapInventoryItem dereferences.
      mockSingle
        .mockResolvedValueOnce({ data: { stock_live: 10 }, error: null })
        .mockResolvedValueOnce({
          data: {
            id: "inv-1",
            restaurant_id: "rest-1",
            stock_live: 12,
            master_wine_library: { name: "X", bottle_size_ml: 750 },
            restaurants: { default_pour_ml: 150, measurement_unit: "oz" },
          },
          error: null,
        });

      await service.updateInventoryItem(
        "rest-1",
        "inv-1",
        { stockLive: 12 } as any,
        "user-77",
      );

      expect(mockRpc).toHaveBeenCalledWith(
        "set_stock_absolute",
        expect.objectContaining({ p_performed_by: "user-77" }),
      );
    });
  });

  describe("estimateCountFromPhoto (decision E46 — suggestion only, never a stock write)", () => {
    it("rejects a missing imageBase64 without calling the vision service", async () => {
      await expect(
        service.estimateCountFromPhoto("rest-1", "inv-1", ""),
      ).rejects.toThrow(HttpException);
      expect(mockEstimate).not.toHaveBeenCalled();
    });

    it("passes the resolved wine name to the vision estimator and returns its result verbatim", async () => {
      mockMaybeSingle.mockResolvedValueOnce({
        data: { wine_name: "Château Pétrus", master_wine_library: null },
        error: null,
      });
      mockEstimate.mockResolvedValueOnce({
        suggestedQty: 7,
        confidence: "medium",
        note: "Counted 7 bottles on the shelf.",
      });

      const result = await service.estimateCountFromPhoto(
        "rest-1",
        "inv-1",
        "ZmFrZS1iYXNlNjQ=",
      );

      expect(mockEstimate).toHaveBeenCalledWith(
        "ZmFrZS1iYXNlNjQ=",
        "Château Pétrus",
        // P1 NF-A: restaurantId now rides along so the emitted footprint row
        // is tenant-attributed.
        "rest-1",
        // OD-59 / P3.0: a handle on that footprint row, so the suggestion can
        // be graded against the count a human commits later.
        expect.anything(),
      );
      expect(result).toEqual({
        suggestedQty: 7,
        confidence: "medium",
        note: "Counted 7 bottles on the shelf.",
      });
      // Never touches the RPC that actually moves stock.
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it("never writes STOCK — the E46 posture is unchanged by the OD-59 grading", async () => {
      // This assertion used to read "never writes to the database". That is no
      // longer true and, more importantly, it would now pass VACUOUSLY: the
      // suggestion insert waits on the NF row id, which never settles in a unit
      // test with no model client, so the write simply never runs and the old
      // assertion would keep going green while the code wrote. The claim worth
      // protecting was always the narrower one — no stock moves.
      mockEstimate.mockResolvedValueOnce({
        suggestedQty: null,
        confidence: "low",
        note: "Too blurry to count.",
      });

      await service.estimateCountFromPhoto("rest-1", "inv-1", "abc123");

      expect(mockRpc).not.toHaveBeenCalled();
      expect(mockSupabaseChain.update).not.toHaveBeenCalled();
    });

    it("records the suggestion once the footprint row id arrives", async () => {
      // Settle the ref the way ModelClientService would, so the deferred insert
      // actually runs instead of hanging on an unsettled promise.
      mockMaybeSingle.mockResolvedValueOnce({
        data: { wine_name: "Château Pétrus", master_wine_library: null },
        error: null,
      });
      mockEstimate.mockImplementationOnce(
        async (
          _img: string,
          _name: string,
          _rid: string,
          ref: { settle: (id: string | null) => void },
        ) => {
          ref.settle("event-1");
          return { suggestedQty: 7, confidence: "medium", note: "7 bottles." };
        },
      );

      await service.estimateCountFromPhoto("rest-1", "inv-1", "abc123");
      // The insert is fire-and-forget behind an awaited promise; let it land.
      await new Promise((r) => setImmediate(r));

      expect(mockSupabaseChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          event_id: "event-1",
          restaurant_id: "rest-1",
          inventory_id: "inv-1",
          suggested_qty: 7,
          confidence: "medium",
        }),
      );
      // Still no stock movement — the whole point of E46.
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });
});

// G15: a failed rollup or breakdown read is not 0 ml open or "in no location".
describe("InventoryService list reads say when they fail (G15)", () => {
  type Answer = { data: any; error: any; failFrom?: number };
  const ROW = { id: "inv1", restaurant_id: "r1", master_wine_id: "w1" };

  function serviceWith(answers: Record<string, Answer>, rows: any[] = [ROW]) {
    const client = {
      from: (table: string) => {
        const answer = answers[table] ?? { data: [], error: null };
        let range: [number, number] | null = null;
        const builder: any = {
          select: () => builder,
          eq: () => builder,
          order: () => builder,
          range: (a: number, b: number) => ((range = [a, b]), builder),
          then: (resolve: (a: Answer) => unknown, reject?: any) => {
            const [a, b] = range ?? [0, 999];
            if (a >= (answer.failFrom ?? Infinity)) return Promise.resolve(failed).then(resolve, reject);
            const data = Array.isArray(answer.data) ? answer.data.slice(a, Math.min(b, a + 999) + 1) : answer.data;
            // readViewWhole asks for an exact count on every page.
            const count = Array.isArray(answer.data) ? answer.data.length : null;
            return Promise.resolve({ ...answer, data, count }).then(resolve, reject);
          },
        };
        return builder;
      },
    };
    const db = {
      getClient: () => client,
      getRestaurantInventory: jest.fn().mockResolvedValue(rows),
    };
    return new InventoryService(db as unknown as DatabaseService);
  }

  const failed: Answer = { data: null, error: { message: "boom" } };
  async function firstItem(answers: Record<string, Answer>) {
    const items = await serviceWith(answers).getRestaurantInventory("r1");
    return items[0] as Record<string, any>;
  }

  it("a failed rollup read gives no open ml and says it was not read", async () => {
    const item = await firstItem({ inventory_lot_rollup: failed });
    expect(item.openMl).toBeUndefined();
    expect(item.rollupReadable).toBe(false);
    expect(item.locations).toEqual([]);
    expect(item.locationsReadable).toBe(true);
  });

  it("a failed location read gives no location list and says it was not read", async () => {
    const item = await firstItem({ inventory_location_breakdown: failed });
    expect(item.locations).toBeUndefined();
    expect(item.locationsReadable).toBe(false);
    expect(item.openMl).toBe(0);
    expect(item.rollupReadable).toBe(true);
  });

  it("a read with no row for the item says 0 ml and no locations", async () => {
    const item = await firstItem({});
    expect(item.openMl).toBe(0);
    expect(item.locations).toEqual([]);
    expect(item.rollupReadable).toBe(true);
    expect(item.locationsReadable).toBe(true);
  });

  // QA round 10b: PostgREST's max_rows (1000) cut the rest of the house off.
  const ids = Array.from({ length: 1200 }, (_, i) => `inv${i}`);
  const big = (failFrom?: number) =>
    serviceWith(
      {
        inventory_lot_rollup: { data: ids.map((id) => ({ inventory_id: id, open_ml: 100 })), error: null, failFrom },
        inventory_location_breakdown: { data: ids.map((id) => ({ inventory_id: id, location_id: "z1", qty: 1, wac: 5 })), error: null, failFrom },
      },
      ids.map((id) => ({ ...ROW, id })),
    ).getRestaurantInventory("r1") as Promise<Record<string, any>[]>;

  it("reads every page past the 1000-row cap", async () => {
    const last = (await big())[1199];
    expect(last.openMl).toBe(100);
    expect(last.locations).toEqual([{ locationId: "z1", qty: 1, wac: 5 }]);
    expect(last.rollupReadable).toBe(true);
  });

  it("a failed later page fails the whole read", async () => {
    const first = (await big(1000))[0];
    expect(first.rollupReadable).toBe(false);
    expect(first.locationsReadable).toBe(false);
  });

  it("a mapper call that read neither side claims no read", () => {
    const item = (serviceWith({}) as any).mapInventoryItem(ROW);
    expect(item).not.toHaveProperty("rollupReadable");
    expect(item).not.toHaveProperty("locationsReadable");
  });
});
