import { Test } from "@nestjs/testing";
import { InventoryService } from "./inventory.service";
import { HouseItemService } from "./house-item.service";
import { DatabaseService } from "../database/database.service";
import { PhotoCountService } from "./photo-count.service";
import { OrchestratorService } from "../common/orchestrator/orchestrator.service";
import { FakeDb } from "../notifications/producers/testing/fake-db";

// r113 onboarding-g5: a par a person wrote is the house's. par_stated_at is what
// the first count reads (firstCount.parIsUnchosen), so a typed 3 or 6 -- equal to
// the system default -- must still count as chosen. No par stamps nothing.
describe("par_stated_at on a par a person wrote", () => {
  const single = jest.fn();
  const update = jest.fn();
  const chain: any = {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    update,
    eq: jest.fn().mockReturnThis(),
    single,
    maybeSingle: jest.fn(),
    rpc: jest.fn().mockResolvedValue({ data: null, error: null }),
  };
  let service: InventoryService;

  beforeEach(async () => {
    jest.clearAllMocks();
    single.mockReset();
    chain.rpc.mockResolvedValue({ data: null, error: null });
    for (const k of ["from", "select", "eq"]) chain[k].mockReturnThis();
    update.mockReturnThis();
    chain.maybeSingle.mockResolvedValue({ data: { id: "inv-1" }, error: null });
    single
      .mockResolvedValueOnce({ data: { stock_live: 2, shadow_stock: 0, threshold_min: 4, master_wine_id: null }, error: null })
      .mockResolvedValue({ data: { id: "inv-1", master_wine_id: null }, error: null });
    const mod = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: DatabaseService, useValue: { getClient: () => chain, supabase: chain } },
        { provide: PhotoCountService, useValue: { estimate: jest.fn() } },
        { provide: OrchestratorService, useValue: { publishEvent: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    service = mod.get(InventoryService);
  });

  const written = () => update.mock.calls.map((c) => c[0]).find((u) => u && "threshold_min" in u);

  it("an item update that sets the par (6, the system default) stamps par_stated_at", async () => {
    await service.updateInventoryItem("rest-1", "inv-1", { thresholdMin: 6 } as any, "u1");
    expect(written().threshold_min).toBe(6);
    expect(Number.isNaN(Date.parse(written().par_stated_at))).toBe(false);
  });

  it("an item update that leaves the par out stamps nothing", async () => {
    await service.updateInventoryItem("rest-1", "inv-1", { thresholdMax: 30 } as any, "u1");
    expect(update.mock.calls.some((c) => c[0] && "par_stated_at" in c[0])).toBe(false);
  });

  it("a house item carried with a par of 3 is stamped; one with no par (0) is not", async () => {
    const db = new FakeDb();
    db.tables.restaurant_inventory = [];
    const svc = new HouseItemService({ supabase: db } as any);
    await svc.carry("house-1", { kind: "food", uom: "g", displayName: "Flour", thresholdMin: 3 } as any);
    await svc.carry("house-1", { kind: "food", uom: "g", displayName: "Salt" } as any);
    const [flour, salt] = db.tables.restaurant_inventory;
    expect(typeof flour.par_stated_at).toBe("string");
    expect(salt).not.toHaveProperty("par_stated_at");
  });
});
