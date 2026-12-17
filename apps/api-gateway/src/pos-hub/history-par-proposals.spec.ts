import { HttpException } from "@nestjs/common";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import {
  historyItemId,
  type HistoryUsage,
  type UsageMapping,
} from "./history-pars";
import { PosHistoryImportService } from "./pos-history-import.service";
import { PosHubController } from "./pos-hub.controller";
import { CatalogMatcherService } from "./catalog-matcher.service";

// The maths is pinned in history-pars.spec.ts; this pins the reads, the writes and the routes.
const MIGRATIONS = join(__dirname, "../../../../supabase/migrations");
const HOUSE = "11111111-1111-1111-1111-111111111111";

const link = (name: string, inventory_id: string, over: Partial<UsageMapping> = {}): UsageMapping => ({
  source: "generic_webhook",
  external_item_id: `ext-${name}`,
  item_name: name,
  inventory_id,
  sale_unit: "bottle",
  sale_volume_ml: null,
  ...over,
});
const usage = (days: number, items: Array<[string, number]>): HistoryUsage => ({
  days,
  first_day: "2026-09-01",
  last_day: "2026-11-29",
  items: items.map(([name, sold]) => ({ item_norm: name.toLowerCase(), item_name: name, sold, days_sold: 1 })),
});

/** A fake service client: records the calls, answers by table. */
function fakeClient(tables: Record<string, any[]>, usageAnswer: HistoryUsage) {
  const calls: Array<{ table: string; op: string; args: any[] }> = [];
  const from = (table: string) => {
    const state: any = { table, filters: [] as any[], range: null as null | [number, number], update: null };
    const q: any = {
      select: (...a: any[]) => (calls.push({ table, op: "select", args: a }), q),
      update: (row: any) => ((state.update = row), calls.push({ table, op: "update", args: [row] }), q),
      eq: (c: string, v: any) => (state.filters.push([c, v]), calls.push({ table, op: "eq", args: [c, v] }), q),
      in: (c: string, v: any[]) => (state.filters.push([c, v]), q),
      not: () => q,
      order: () => q,
      maybeSingle: async () => ({ data: (tables[table] ?? [])[0] ?? null, error: null }),
      range: (a: number, b: number) => ((state.range = [a, b]), q),
      then: (resolve: any) => {
        let rows = tables[table] ?? [];
        if (state.range) rows = rows.slice(state.range[0], state.range[1] + 1);
        if (state.update) {
          const id = state.filters.find((f: any) => f[0] === "id")?.[1];
          const house = state.filters.find((f: any) => f[0] === "restaurant_id")?.[1];
          rows = house === HOUSE && id !== "foreign" ? [{ id }] : [];
        }
        return resolve({ data: rows, error: null });
      },
    };
    return q;
  };
  const client = {
    from: (t: string) => (calls.push({ table: t, op: "from", args: [] }), from(t)),
    rpc: jest.fn(async () => ({ data: usageAnswer, error: null })),
  };
  return { client, calls };
}

function service(tables: Record<string, any[]>, usageAnswer: HistoryUsage) {
  const { client, calls } = fakeClient(tables, usageAnswer);
  const orgs = { assertCanManageRestaurant: jest.fn(async () => undefined) };
  const svc = new PosHistoryImportService({ getClient: () => client } as any, orgs as any);
  return { svc, client, calls, orgs };
}

describe("r112 onboarding g1: the service reads sums and pages", () => {
  it("reads the history through history_item_usage, never pos_sales_history rows", async () => {
    const { svc, client, calls, orgs } = service(
      { pos_item_mappings: [link("Rioja", "g1")], restaurant_inventory: [{ id: "g1", wine_name: "Rioja", bottle_size_ml: 750, threshold_min: 6, uom: "bottle" }] },
      usage(30, [["Rioja", 60]]),
    );
    const out = await svc.parProposals("u1", HOUSE);
    expect(orgs.assertCanManageRestaurant).toHaveBeenCalledWith("u1", HOUSE, expect.any(String));
    expect(client.rpc).toHaveBeenCalledWith("history_item_usage", { p_restaurant_id: HOUSE });
    expect(calls.some((c) => c.table === "pos_sales_history")).toBe(false);
    expect(out.proposals[0]).toEqual(expect.objectContaining({ proposedPar: 14, currentPar: 6, name: "Rioja" }));
  });

  describe("a glass's pour is read only when the house confirmed it (the column DEFAULTs to 150)", () => {
    const glass = link("Rioja glass", "g1", { sale_unit: "glass", sale_volume_ml: null });
    const row = (over: Record<string, unknown>) => ({
      id: "g1", wine_name: "Rioja", bottle_size_ml: 750, pour_size_ml: 150, threshold_min: 3, uom: "bottle",
      pour_size_confirmed_by: null, pour_size_confirmed_at: null, ...over,
    });
    const sold = usage(30, [["Rioja glass", 500]]);

    it("pour 150 with no confirmation, no stated volume: no proposal, and it says why", async () => {
      const { svc } = service({ pos_item_mappings: [glass], restaurant_inventory: [row({})] }, sold);
      const out = await svc.parProposals("u1", HOUSE);
      expect(out.proposals).toEqual([]);
      expect(out.noFigure).toEqual([{ name: "Rioja", why: expect.stringContaining("not confirmed") }]);
    });

    it("the wine's own confirmed pour is used: 175 ml gives 28, not 24", async () => {
      const { svc } = service(
        { pos_item_mappings: [glass], restaurant_inventory: [row({ pour_size_ml: 175, pour_size_confirmed_by: "u9", pour_size_confirmed_at: "2026-11-01T00:00:00Z" })] },
        sold,
      );
      const out = await svc.parProposals("u1", HOUSE);
      expect(out.proposals[0].proposedPar).toBe(28);
    });

    it("an unconfirmed wine pour falls back to the house's confirmed pour, never to 150", async () => {
      const { svc } = service(
        {
          pos_item_mappings: [glass],
          restaurant_inventory: [row({})],
          restaurants: [{ default_pour_ml: 250, pour_size_confirmed_by: "u9", pour_size_confirmed_at: "2026-11-01T00:00:00Z" }],
        },
        sold,
      );
      const out = await svc.parProposals("u1", HOUSE);
      // 500 x 250 / 750 = 166.67 bottles over 30 days, x 7 = 38.9 -> 39.
      expect(out.proposals[0].proposedPar).toBe(39);
    });

    it("an unconfirmed house pour (the database's 150) is not a pour either", async () => {
      const { svc } = service(
        { pos_item_mappings: [glass], restaurant_inventory: [row({})], restaurants: [{ default_pour_ml: 150, pour_size_confirmed_by: null, pour_size_confirmed_at: null }] },
        sold,
      );
      const out = await svc.parProposals("u1", HOUSE);
      expect(out.proposals).toEqual([]);
    });
  });

  it("[REVERT-FAILS] r114 g5: reads each link's id, so a missing sale unit can be answered on its line", async () => {
    const { svc, calls } = service(
      {
        pos_item_mappings: [link("Rioja carafe", "g1", { id: "m-1", sale_unit: null, source: "history", external_item_id: historyItemId("rioja carafe") })],
        restaurant_inventory: [{ id: "g1", wine_name: "Rioja", bottle_size_ml: 750, threshold_min: 3, uom: "bottle" }],
      },
      usage(30, [["Rioja carafe", 60]]),
    );
    const out = await svc.parProposals("u1", HOUSE);
    const cols = calls.find((c) => c.table === "pos_item_mappings" && c.op === "select")?.args[0] as string;
    expect(cols.split(",").map((c) => c.trim())).toContain("id");
    expect(out.noFigure[0]).toMatchObject({ reason: "sale_unit", mappingId: "m-1", bottleMl: 750 });
  });

  it("pages the mappings past the 1,000-row cap", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => link(`x${i}`, "nope"));
    many[1000] = link("Rioja", "g1");
    const { svc } = service(
      { pos_item_mappings: many, restaurant_inventory: [{ id: "g1", wine_name: "Rioja", bottle_size_ml: 750, threshold_min: 3, uom: "bottle" }] },
      usage(30, [["Rioja", 60]]),
    );
    const out = await svc.parProposals("u1", HOUSE);
    expect(out.proposals.map((p) => p.inventoryId)).toEqual(["g1"]);
  });

  it("Keep these writes the par and its stated stamp, in this house only", async () => {
    const { svc, calls } = service({}, usage(0, []));
    const now = new Date("2026-12-03T10:00:00Z");
    const out = await svc.keepPars("u1", HOUSE, [{ inventoryId: "g1", par: 3 }, { inventoryId: "foreign", par: 6 }], now);
    expect(out.kept).toBe(1);
    expect(out.failed).toEqual([{ inventoryId: "foreign", why: "That good is not in this house." }]);
    expect(calls.filter((c) => c.op === "update").map((c) => c.args[0])).toEqual([
      { threshold_min: 3, par_stated_at: now.toISOString() },
      { threshold_min: 6, par_stated_at: now.toISOString() },
    ]);
    expect(calls.filter((c) => c.op === "eq" && c.args[0] === "restaurant_id").every((c) => c.args[1] === HOUSE)).toBe(true);
  });

  it("Keep these refuses a par of 0 or a fraction", async () => {
    const { svc } = service({}, usage(0, []));
    await expect(svc.keepPars("u1", HOUSE, [{ inventoryId: "g1", par: 0 }])).rejects.toThrow(/at least 1/);
    await expect(svc.keepPars("u1", HOUSE, [{ inventoryId: "g1", par: 2.5 }])).rejects.toThrow(/at least 1/);
  });
});

describe("r112 onboarding g1: the routes answer for the caller's own house", () => {
  const history = { parProposals: jest.fn(async () => ({})), keepPars: jest.fn(), assertCanUseHistory: jest.fn() };
  const matcher = { pullAndMatch: jest.fn(async () => ({})) };
  const controller = new PosHubController({} as any, matcher as any, {} as any, history as any, {} as any, {} as any, {} as any);

  it("refuses a house the session does not name", async () => {
    const req: any = { user: { userId: "u1", restaurantId: "other" } };
    await expect(controller.historyParProposals(req, HOUSE)).rejects.toBeInstanceOf(HttpException);
    expect(history.parProposals).not.toHaveBeenCalled();
  });

  it("answers for the session's own house", async () => {
    const req: any = { user: { userId: "u1", restaurantId: HOUSE } };
    await controller.historyParProposals(req, HOUSE);
    expect(history.parProposals).toHaveBeenCalledWith("u1", HOUSE);
  });

  it("matching checks the role before pulling the history catalog", async () => {
    history.assertCanUseHistory.mockRejectedValueOnce(new HttpException("no", 403));
    const req: any = { user: { userId: "u1", restaurantId: HOUSE } };
    await expect(controller.matchHistoryItems(req, HOUSE)).rejects.toBeInstanceOf(HttpException);
    expect(matcher.pullAndMatch).not.toHaveBeenCalled();
  });
});

describe("r112 onboarding g1: the history catalog source", () => {
  it("a linked Turkish name is not offered again: the history row is keyed as links are", async () => {
    const inserted: any[] = [];
    const q = (rows: any[]): any => {
      const o: any = {
        select: () => o, eq: () => o, in: () => o, not: () => o, order: () => o, range: () => o,
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async (row: any) => (inserted.push(row), { error: null }),
        then: (r: any) => r({ data: rows, error: null }),
      };
      return o;
    };
    const client = {
      // The old RPC keyed rows with Postgres lower(): 'efes bira'.
      rpc: async () => ({ data: { days: 30, items: [{ item_norm: "efes bira", item_name: "EFES BİRA", sold: 5, days_sold: 3 }] }, error: null }),
      from: (t: string) => q(t === "pos_item_mappings" ? [{ item_name: "EFES BİRA", external_item_id: "x" }] : []),
    };
    const db = { getClient: () => client, getRestaurantInventory: async () => [] };
    const matcher = new CatalogMatcherService(db as any, { upsertItemMapping: jest.fn() } as any);
    const out = await matcher.pullAndMatch(HOUSE, "history");
    expect(out.pulled).toBe(0);
    expect(inserted).toEqual([]);
  });

  it("the history_item_usage RPC groups by the name as written: no lower() in its group key", () => {
    const sql = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
      .filter((t) => t.includes("FUNCTION public.history_item_usage"))
      .pop()!;
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\blower\(/i);
    expect(code).toMatch(/GROUP BY item_name/);
  });

  it("an unlinked till name becomes a pending proposal under source history", async () => {
    const inserted: any[] = [];
    const q = (rows: any[]): any => {
      const o: any = {
        select: () => o, eq: () => o, in: () => o, not: () => o, order: () => o, range: () => o,
        maybeSingle: async () => ({ data: null, error: null }),
        insert: async (row: any) => (inserted.push(row), { error: null }),
        then: (r: any) => r({ data: rows, error: null }),
      };
      return o;
    };
    const client = {
      rpc: async () => ({ data: usage(30, [["Rioja", 60], ["Linked", 5]]), error: null }),
      from: (t: string) => q(t === "pos_item_mappings" ? [{ item_name: "LINKED", external_item_id: "x" }] : []),
    };
    const db = { getClient: () => client, getRestaurantInventory: async () => [] };
    const matcher = new CatalogMatcherService(db as any, { upsertItemMapping: jest.fn() } as any);
    const out = await matcher.pullAndMatch(HOUSE, "history");
    expect(out.pulled).toBe(1);
    expect(inserted).toEqual([
      expect.objectContaining({ source: "history", item_name: "Rioja", external_item_id: historyItemId("rioja") }),
    ]);
  });
});
