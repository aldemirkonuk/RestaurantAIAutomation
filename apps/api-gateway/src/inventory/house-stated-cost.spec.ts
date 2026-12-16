import { Test } from "@nestjs/testing";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { InventoryService } from "./inventory.service";
import { DatabaseService } from "../database/database.service";
import { PhotoCountService } from "./photo-count.service";
import { WineSubmissionsService } from "../wines/wine-submissions.service";
import { BulkCreateInventoryItemsDto } from "./dto/inventory.dto";

/**
 * ADR 0405 (r112 onboarding-r112-3), on top of onboarding-r111-g2: a house bringing its own list from a sheet.
 *
 * `createOnly` makes the bulk door create-only. A good the house already keeps
 * (found by the resolved library wine, which a client-side name check cannot
 * see) is skipped before any write, and no line books stock: the first count
 * states stock, never a sheet's quantity column (ADR 0016/0020).
 */
describe("bulk receive, createOnly: the sheet's stated cost (ADR 0405)", () => {
  const RESTAURANT = "22222222-2222-2222-2222-222222222222";
  const PROVIDER = "33333333-3333-3333-3333-333333333333";

  let service: InventoryService;
  let existingRow: { id: string; is_active: boolean } | null;
  let updates: Array<Record<string, any>>;
  let inserts: Array<Record<string, any>>;
  let rpcs: Array<{ fn: string; args: Record<string, any> }>;
  let house: { data: Record<string, any> | null; error: { message: string } | null };
  let houseReads: number;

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
              houseReads += 1;
              return house;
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
    house = { data: { currency: " eur ", default_threshold_min: 3 }, error: null };
    houseReads = 0;
    updates = [];
    inserts = [];
    rpcs = [];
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

  const send = (items: any[], createOnly = true) =>
    service.bulkCreateInventoryItems(RESTAURANT, { items, createOnly, source: "sheet" } as any);

  it("keeps a stated cost on the good it creates, in the house's money, and books no lot", async () => {
    const summary = await send([{ ...line, statedCost: 12.5 }]);

    expect(summary.results[0]).toMatchObject({ status: "created", costKept: true });
    expect(inserts[0].stated_cost).toBe(12.5);
    expect(inserts[0].stated_cost_currency).toBe("EUR");
    expect(rpcs.filter((r) => r.fn === "apply_stock_movement")).toEqual([]);
  });

  it("keeps no cost when the house has stated no money, and says so on the line", async () => {
    house = { data: { currency: null, default_threshold_min: 3 }, error: null };
    const summary = await send([{ ...line, statedCost: 12.5 }]);

    expect(summary.results[0]).toMatchObject({ status: "created", costKept: false });
    expect(inserts[0]).not.toHaveProperty("stated_cost");
    expect(inserts[0]).not.toHaveProperty("stated_cost_currency");
  });

  it("refuses the whole sheet when the house's money cannot be read, writing nothing", async () => {
    house = { data: null, error: { message: "pooler down" } };
    await expect(send([{ ...line, thresholdMin: 2, statedCost: 12.5 }])).rejects.toMatchObject({ status: 503 });
    expect(inserts).toEqual([]);
  });

  it("does not read the money when no line states a cost", async () => {
    const summary = await send([{ ...line, thresholdMin: 2 }]);
    expect(houseReads).toBe(0);
    expect(summary.results[0]).not.toHaveProperty("costKept");
    expect(inserts[0]).not.toHaveProperty("stated_cost");
  });

  it("a good the house already keeps is left as it is: its cost is not kept", async () => {
    existingRow = { id: "inv-old", is_active: true };
    const summary = await send([{ ...line, statedCost: 12.5 }]);
    expect(summary.results[0]).toMatchObject({ status: "skipped_existing", costKept: false });
    expect(inserts).toEqual([]);
    expect(updates).toEqual([]);
  });

  it("without createOnly a stated cost is ignored: no column, no money read (control)", async () => {
    const summary = await send([{ ...line, thresholdMin: 2, statedCost: 12.5 }], false);
    expect(houseReads).toBe(0);
    expect(summary.results[0]).not.toHaveProperty("costKept");
    expect(inserts[0]).not.toHaveProperty("stated_cost");
  });

  it("the DTO takes a stated cost above 0 with at most two decimals", async () => {
    const bad = (statedCost: unknown) =>
      validate(
        plainToInstance(BulkCreateInventoryItemsDto, {
          createOnly: true,
          items: [{ wineDraft: { name: "Barolo" }, statedCost }],
        }),
      ).then((errors) => JSON.stringify(errors));
    expect(await bad(12.5)).not.toContain("statedCost");
    expect(await bad(0)).toContain("statedCost");
    expect(await bad(-3)).toContain("statedCost");
    expect(await bad(1.234)).toContain("statedCost");
    expect(await bad("12.50")).toContain("statedCost");
  });
});
