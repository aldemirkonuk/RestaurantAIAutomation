import { Test } from "@nestjs/testing";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { InventoryService } from "./inventory.service";
import { DatabaseService } from "../database/database.service";
import { PhotoCountService } from "./photo-count.service";
import { WineSubmissionsService } from "../wines/wine-submissions.service";
import { BulkCreateInventoryItemsDto } from "./dto/inventory.dto";
import { classifyStock, isBelowPar } from "../common/stock-status";
import { readFileSync } from "fs";
import { resolve } from "path";

/**
 * onboarding-r111-g2: a house bringing its own list from a sheet.
 *
 * `createOnly` makes the bulk door create-only. A good the house already keeps
 * (found by the resolved library wine, which a client-side name check cannot
 * see) is skipped before any write, and no line books stock: the first count
 * states stock, never a sheet's quantity column (ADR 0016/0020).
 */
describe("bulk receive, createOnly", () => {
  const RESTAURANT = "22222222-2222-2222-2222-222222222222";
  const PROVIDER = "33333333-3333-3333-3333-333333333333";

  let service: InventoryService;
  let existingRow: { id: string; is_active: boolean } | null;
  let updates: Array<Record<string, any>>;
  let inserts: Array<Record<string, any>>;
  let rpcs: Array<{ fn: string; args: Record<string, any> }>;
  let houseParReads: number;

  function client() {
    return {
      from: (table: string) => {
        const q: any = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => {
            if (table === "restaurant_inventory") {
              return { data: existingRow, error: null };
            }
            if (table === "restaurants") {
              houseParReads += 1;
              return { data: { default_threshold_min: 6 }, error: null };
            }
            return { data: null, error: null };
          },
          update: (patch: Record<string, any>) => {
            updates.push(patch);
            return { eq: async () => ({ error: null }) };
          },
          insert: (payload: Record<string, any>) => {
            // r115: the sheet's goods_imports row is pinned in goods-imports-take-back.spec.
            if (table !== "goods_imports") inserts.push(payload);
            return {
              select: () => ({
                single: async () => ({ data: { id: "inv-new" }, error: null }),
              }),
            };
          },
        };
        return q;
      },
      rpc: async (fn: string, args: Record<string, any>) => {
        rpcs.push({ fn, args });
        return { data: null, error: null };
      },
    };
  }

  beforeEach(async () => {
    existingRow = null;
    updates = [];
    inserts = [];
    rpcs = [];
    houseParReads = 0;
    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryService,
        {
          provide: DatabaseService,
          useValue: { getClient: () => client(), supabase: client() },
        },
        { provide: PhotoCountService, useValue: { estimate: jest.fn() } },
        {
          provide: WineSubmissionsService,
          useValue: {
            resolveOrCreateLibraryWine: async () => ({
              masterWineId: "mw-1",
              matched: true,
              provisional: false,
              libraryTier: 2,
              confidence: null,
            }),
          },
        },
      ],
    }).compile();
    service = moduleRef.get(InventoryService);
  });

  const line = {
    wineDraft: { name: "Chianti Classico" },
    providerId: PROVIDER,
    thresholdMin: 4,
    thresholdMax: 12,
    stockLive: 12,
    costPerBottle: 9.5,
  };

  it("skips a good the house already keeps and writes nothing to it", async () => {
    existingRow = { id: "inv-old", is_active: true };
    const summary = await service.bulkCreateInventoryItems(RESTAURANT, {
      items: [line],
      createOnly: true,
      source: "sheet",
    } as any);

    expect(summary.results[0].status).toBe("skipped_existing");
    expect(summary.results[0].inventoryId).toBe("inv-old");
    expect(summary.skipped).toBe(1);
    expect(summary.stockAdded).toBe(0);
    expect(updates).toEqual([]);
    expect(inserts).toEqual([]);
    expect(rpcs).toEqual([]);
  });

  it("leaves a removed good removed", async () => {
    existingRow = { id: "inv-gone", is_active: false };
    const summary = await service.bulkCreateInventoryItems(RESTAURANT, {
      items: [line],
      createOnly: true,
    } as any);

    expect(summary.results[0].status).toBe("skipped_removed");
    expect(summary.skipped).toBe(1);
    expect(summary.reactivated).toBe(0);
    expect(updates).toEqual([]);
  });

  it("creates a new good and books no stock, whatever stockLive says", async () => {
    const summary = await service.bulkCreateInventoryItems(RESTAURANT, {
      items: [line],
      createOnly: true,
    } as any);

    expect(summary.created).toBe(1);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].stock_live).toBe(0);
    expect(inserts[0].threshold_min).toBe(4);
    expect(inserts[0].provider_id).toBe(PROVIDER);
    expect(rpcs.filter((r) => r.fn === "apply_stock_movement")).toEqual([]);
  });

  it("without createOnly, the old receive still tops up and patches (control)", async () => {
    existingRow = { id: "inv-old", is_active: true };
    const summary = await service.bulkCreateInventoryItems(RESTAURANT, {
      items: [line],
    } as any);

    expect(summary.results[0].status).toBe("stock_added");
    expect(updates).toEqual([
      { provider_id: PROVIDER, threshold_min: 4, threshold_max: 12 },
    ]);
    expect(rpcs.map((r) => r.fn)).toEqual(["apply_stock_movement"]);
    expect(summary.skipped).toBe(0);
  });

  it("the DTO takes createOnly as a boolean only", async () => {
    const ok = plainToInstance(BulkCreateInventoryItemsDto, {
      items: [{ wineDraft: { name: "A" } }],
      createOnly: true,
    });
    expect(await validate(ok)).toEqual([]);

    const bad = plainToInstance(BulkCreateInventoryItemsDto, {
      items: [{ wineDraft: { name: "A" } }],
      createOnly: "yes",
    });
    const errors = await validate(bad);
    expect(errors.map((e) => e.property)).toContain("createOnly");
  });
  // onboarding-r113-1 (walk r112 F1): a par the sheet states is the house's own.
  describe("a par the sheet states is stamped as the house's (par_stated_at)", () => {
    const parOf = (thresholdMin?: number) => ({
      wineDraft: { name: "Pinot Noir" },
      ...(thresholdMin !== undefined ? { thresholdMin } : {}),
    });
    const create = (items: object[], createOnly = true) =>
      service.bulkCreateInventoryItems(RESTAURANT, { items, createOnly, source: "sheet" } as any);

    it("a stated par of 6 (a system default value) is stamped on the new good", async () => {
      await create([parOf(6)]);
      expect(inserts[0].threshold_min).toBe(6);
      expect(typeof inserts[0].par_stated_at).toBe("string");
      expect(Number.isNaN(Date.parse(inserts[0].par_stated_at))).toBe(false);
    });

    it("a par the sheet did not read (sent as 0) stays unstated", async () => {
      await create([parOf(0)]);
      expect(inserts[0]).not.toHaveProperty("par_stated_at");
    });

    it("a line with no par takes the house's par, which is not the sheet's: unstated", async () => {
      await create([parOf()]);
      expect(inserts[0].threshold_min).toBe(6);
      expect(inserts[0]).not.toHaveProperty("par_stated_at");
    });

    it("the plain receive door (not createOnly) stamps nothing (control)", async () => {
      await create([parOf(6)], false);
      expect(inserts[0]).not.toHaveProperty("par_stated_at");
    });

    it("a good the house already keeps is skipped, so its par_stated_at is left as it was", async () => {
      existingRow = { id: "inv-old", is_active: true };
      await create([parOf(6)]);
      expect(updates).toEqual([]);
      expect(inserts).toEqual([]);
    });
  });

  // r112 onboarding-5: the sheet sends a par it did not read as 0, not as the
  // door's 6. Pin what 0 does, and does not do, downstream.
  describe("a par of 0 from the sheet", () => {
    const zero = { wineDraft: { name: "Chianti Classico" }, thresholdMin: 0 };

    it("is kept as 0 on the new good; the house's par is not even read", async () => {
      await service.bulkCreateInventoryItems(RESTAURANT, {
        items: [zero],
        createOnly: true,
        source: "sheet",
      } as any);
      expect(inserts[0].threshold_min).toBe(0);
      expect(houseParReads).toBe(0);
    });

    it("differs from a line that states no par at all, which takes the house's par (control)", async () => {
      await service.bulkCreateInventoryItems(RESTAURANT, {
        items: [{ wineDraft: { name: "Chianti Classico" } }],
        createOnly: true,
        source: "sheet",
      } as any);
      expect(inserts[0].threshold_min).toBe(6);
      expect(houseParReads).toBe(1);
    });

    it("importing the same sheet again is a no-op: skipped, nothing written", async () => {
      const first = await service.bulkCreateInventoryItems(RESTAURANT, {
        items: [zero],
        createOnly: true,
        source: "sheet",
      } as any);
      expect(first.results[0].status).toBe("created");
      existingRow = { id: "inv-new", is_active: true };
      inserts = [];
      const again = await service.bulkCreateInventoryItems(RESTAURANT, {
        items: [zero],
        createOnly: true,
        source: "sheet",
      } as any);
      expect(again.results[0].status).toBe("skipped_existing");
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
      expect(rpcs).toEqual([]);
    });

    it("is never below par, at any stock: the gateway's one definition says unknown", () => {
      for (const stock of [0, 1, 12]) {
        expect(classifyStock(stock, 0)).toBe("unknown");
        expect(isBelowPar(stock, 0)).toBe(false);
      }
      // control: a stated par of 4 with 0 on the shelf is below it
      expect(isBelowPar(0, 4)).toBe(true);
    });

    it("v_low_stock_items asks stock_live < threshold_min, strictly, so 0 never lists (static read of the view)", () => {
      const sql = readFileSync(
        resolve(__dirname, "../../../../supabase/migrations/20260805000000_baseline_from_production.sql"),
        "utf8",
      );
      const view = sql.slice(sql.indexOf("CREATE VIEW public.v_low_stock_items"));
      const where = view.slice(view.indexOf("WHERE"), view.indexOf(";", view.indexOf("WHERE")));
      expect(where).toContain("(ri.stock_live < ri.threshold_min)");
      expect(where).not.toContain("<=");
    });
  });
});
