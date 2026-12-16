import { Test } from "@nestjs/testing";
import { ExecutionContext, HttpException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { InventoryService } from "./inventory.service";
import { DatabaseService } from "../database/database.service";
import { PhotoCountService } from "./photo-count.service";
import { WineSubmissionsService } from "../wines/wine-submissions.service";
import { GoodsImportsController } from "./goods-imports.controller";
import { RolesGuard } from "../auth/guards/roles.guard";

/**
 * r115 onboarding-r115-2 (DD-r114-21): a sheet can be taken back.
 * The SQL half (what is removed, what is kept) is pinned on PGlite by
 * supabase/tests/..._a_sheet_can_be_taken_back_test.sql. This pins the
 * gateway: the sheet's goods carry its id, and the take-back route answers
 * for the token's house only, to an owner or manager, in words.
 */
const HOUSE = "22222222-2222-2222-2222-222222222222";
const IMPORT = "44444444-4444-4444-4444-444444444444";

describe("a sheet stamps its goods (bulk createOnly)", () => {
  let service: InventoryService;
  let existing: { id: string; is_active: boolean } | null;
  let writes: Array<{ table: string; payload: Record<string, any> }>;
  let importFails: boolean;

  const client = () => ({
    from: (table: string) => {
      const q: any = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () =>
          table === "restaurant_inventory"
            ? { data: existing, error: null }
            : table === "restaurants"
              ? { data: { default_threshold_min: 6 }, error: null }
              : { data: null, error: null },
        update: () => ({ eq: async () => ({ error: null }) }),
        insert: (payload: Record<string, any>) => {
          writes.push({ table, payload });
          return {
            select: () => ({
              single: async () =>
                table === "goods_imports"
                  ? importFails
                    ? { data: null, error: { message: "down" } }
                    : { data: { id: IMPORT }, error: null }
                  : { data: { id: "inv-new" }, error: null },
            }),
          };
        },
      };
      return q;
    },
    rpc: async () => ({ data: null, error: null }),
  });

  beforeEach(async () => {
    existing = null;
    writes = [];
    importFails = false;
    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: DatabaseService, useValue: { getClient: () => client(), supabase: client() } },
        { provide: PhotoCountService, useValue: { estimate: jest.fn() } },
        {
          provide: WineSubmissionsService,
          useValue: {
            resolveOrCreateLibraryWine: async () => ({
              masterWineId: "mw-1", matched: true, provisional: false, libraryTier: 2, confidence: null,
            }),
          },
        },
      ],
    }).compile();
    service = moduleRef.get(InventoryService);
  });

  const line = { wineDraft: { name: "Chianti Classico" }, thresholdMin: 4 };

  it("writes one goods_imports row first and stamps its id on the good it creates", async () => {
    const out = await service.bulkCreateInventoryItems(
      HOUSE,
      { items: [line], createOnly: true, fileName: "goods.csv" } as any,
      "user-1",
    );
    expect(writes[0]).toEqual({
      table: "goods_imports",
      payload: { restaurant_id: HOUSE, actor_user_id: "user-1", file_name: "goods.csv" },
    });
    const good = writes.find((w) => w.table === "restaurant_inventory");
    expect(good?.payload.import_id).toBe(IMPORT);
    expect(out.importId).toBe(IMPORT);
    expect(out.created).toBe(1);
  });

  it("a good the sheet skipped is not written, so it never carries the sheet", async () => {
    existing = { id: "inv-old", is_active: true };
    await service.bulkCreateInventoryItems(HOUSE, { items: [line], createOnly: true } as any);
    expect(writes.map((w) => w.table)).toEqual(["goods_imports"]);
  });

  it("an ordinary bulk receive makes no sheet and stamps nothing", async () => {
    const out = await service.bulkCreateInventoryItems(HOUSE, { items: [line] } as any);
    expect(writes.map((w) => w.table)).toEqual(["restaurant_inventory"]);
    expect(writes[0].payload).not.toHaveProperty("import_id");
    expect(out).not.toHaveProperty("importId");
  });

  it("a sheet that cannot be started adds nothing and says so", async () => {
    importFails = true;
    const err = await service
      .bulkCreateInventoryItems(HOUSE, { items: [line], createOnly: true } as any)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(503);
    expect((err as HttpException).message).toMatch(/could not be started just now, so nothing was added/);
    expect(writes.filter((w) => w.table === "restaurant_inventory")).toEqual([]);
  });
});

describe("POST /goods-imports/:importId/take-back", () => {
  const rpc = jest.fn();
  const controller = new GoodsImportsController({ getClient: () => ({ rpc }) } as unknown as DatabaseService);
  const manager = { userId: "user-1", restaurantId: HOUSE, role: "manager" };

  beforeEach(() => rpc.mockReset());

  it("asks for the token's house, never anything the request names", async () => {
    rpc.mockResolvedValue({ data: { removed: [{ id: "g1", name: "Rioja" }], kept: [] }, error: null });
    const out = await controller.takeBack(IMPORT, manager);
    expect(rpc).toHaveBeenCalledWith("take_back_goods_import", {
      p_import: IMPORT,
      p_restaurant: HOUSE,
      p_actor: "user-1",
    });
    expect(out).toEqual({ removed: [{ id: "g1", name: "Rioja" }], kept: [] });
  });

  it("a session with no house is refused before any call", async () => {
    const err = await controller.takeBack(IMPORT, { userId: "u" }).catch((e: unknown) => e);
    expect((err as HttpException).getStatus()).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: "P0002", message: "take_back_goods_import: no such sheet in this house" }, 404, /not one of this house's/],
    [{ code: "55000", message: "take_back_goods_import: this sheet was already taken back" }, 409, /already taken back\. A sheet can be taken back once only/],
    [{ code: "55000", message: "take_back_goods_import: this sheet is more than 7 days old" }, 409, /more than 7 days old/],
    [{ code: "40P01", message: "deadlock detected" }, 503, /could not be taken back just now\. Nothing was removed/],
    [{ code: "57014", message: "canceling statement due to statement timeout" }, 503, /Nothing was removed/],
    // The call may have gone through: never told as "nothing was removed".
    [{ code: "08006", message: "connection lost" }, 504, /^We could not tell whether the sheet was taken back/],
    [{ code: "57P01", message: "terminating connection" }, 504, /^We could not tell/],
    [{ code: "PGRST001", message: "no connection" }, 504, /^We could not tell/],
    [{ code: "", message: "TypeError: fetch failed" }, 504, /^We could not tell/],
    [{ message: "<html>502</html>" }, 504, /^We could not tell/],
  ])("a refusal %p answers %i in words", async (error, status, words) => {
    rpc.mockResolvedValue({ data: null, error });
    const err = await controller.takeBack(IMPORT, manager).catch((e: unknown) => e);
    expect((err as HttpException).getStatus()).toBe(status);
    expect((err as HttpException).message).toMatch(words);
  });

  it.each([
    ["staff", false],
    ["manager", true],
    ["owner", true],
  ])("RolesGuard on both routes: %s -> %p", (role, admitted) => {
    const guard = new RolesGuard(new Reflector());
    for (const handler of ["takeBack", "recent"] as const) {
      const ctx = {
        getHandler: () => GoodsImportsController.prototype[handler],
        getClass: () => GoodsImportsController,
        switchToHttp: () => ({ getRequest: () => ({ user: { ...manager, role } }) }),
      } as unknown as ExecutionContext;
      expect([handler, guard.canActivate(ctx)]).toEqual([handler, admitted]);
    }
  });
});

describe("GET /goods-imports", () => {
  const rpc = jest.fn();
  const controller = new GoodsImportsController({ getClient: () => ({ rpc }) } as unknown as DatabaseService);
  const manager = { userId: "user-1", restaurantId: HOUSE, role: "manager" };

  beforeEach(() => rpc.mockReset());

  it("answers the token's house's recent sheets", async () => {
    const sheet = { id: IMPORT, fileName: "goods.csv", goods: 3, open: true };
    rpc.mockResolvedValue({ data: [sheet], error: null });
    expect(await controller.recent(manager)).toEqual({ sheets: [sheet] });
    expect(rpc).toHaveBeenCalledWith("recent_goods_imports", { p_restaurant: HOUSE });
  });

  it("a session with no house is refused before any call", async () => {
    const err = await controller.recent({ userId: "u" }).catch((e: unknown) => e);
    expect((err as HttpException).getStatus()).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["an error", { data: null, error: { code: "57014", message: "timeout" } }],
    ["no data", { data: null, error: null }],
  ])("%s is a failed read, never an empty list", async (_name, answer) => {
    rpc.mockResolvedValue(answer);
    const err = await controller.recent(manager).catch((e: unknown) => e);
    expect((err as HttpException).getStatus()).toBe(503);
    expect((err as HttpException).message).toMatch(/could not be read just now/);
  });
});
