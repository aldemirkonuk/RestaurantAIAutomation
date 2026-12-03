import { HttpException } from "@nestjs/common";
import {
  PAR_MIN_HISTORY_DAYS,
  historyItemId,
  proposePars,
  type HistoryUsage,
  type UsageGood,
  type UsageMapping,
} from "./history-pars";
import { PosHistoryImportService } from "./pos-history-import.service";
import { PosHubController } from "./pos-hub.controller";
import { CatalogMatcherService } from "./catalog-matcher.service";

const HOUSE = "11111111-1111-1111-1111-111111111111";

const good = (id: string, over: Partial<UsageGood> = {}): UsageGood => ({
  id,
  name: id,
  bottle_size_ml: 750,
  pour_size_ml: null,
  threshold_min: 3,
  uom: "bottle",
  ...over,
});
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
const goodsOf = (...gs: UsageGood[]) => new Map(gs.map((g) => [g.id, g]));

describe("r112 onboarding g1: the till's past sales propose pars", () => {
  it("a bottle item: a week of what sold over D days, rounded up", () => {
    // 60 bottles over 30 trading days = 2 a day = 14 a week.
    const out = proposePars(usage(30, [["Rioja", 60]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    expect(out.proposals).toEqual([
      expect.objectContaining({ inventoryId: "g1", proposedPar: 14, soldPerWeek: 14, currentPar: 3 }),
    ]);
    expect(out.said).toBe("A week of what you sold over 30 days.");
  });

  it("divides by D, the days holding history, not by 90", () => {
    const out = proposePars(usage(20, [["Rioja", 20]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    // 20 / 20 x 7 = 7; over 90 it would be 2.
    expect(out.proposals[0].proposedPar).toBe(7);
  });

  it("a glass item counts qty x sale_volume_ml / bottle_size_ml", () => {
    // 150 glasses of 150 ml from 750 ml bottles = 30 bottles over 15 days = 14 a week.
    const out = proposePars(
      usage(15, [["Rioja glass", 150]]),
      [link("Rioja glass", "g1", { sale_unit: "glass", sale_volume_ml: 150 })],
      goodsOf(good("g1")),
    );
    expect(out.proposals[0].proposedPar).toBe(14);
  });

  it("a glass with no stated volume and no pour size gives no figure (never 150 ml assumed)", () => {
    const out = proposePars(
      usage(30, [["Rioja glass", 90]]),
      [link("Rioja glass", "g1", { sale_unit: "glass", sale_volume_ml: null })],
      goodsOf(good("g1", { pour_size_ml: null })),
    );
    expect(out.proposals).toEqual([]);
    expect(out.noFigure).toEqual([{ name: "g1", why: expect.stringContaining("Rioja glass") }]);
  });

  it("a glass of a good whose bottle size is unknown gives no figure", () => {
    const out = proposePars(
      usage(30, [["Rioja glass", 90]]),
      [link("Rioja glass", "g1", { sale_unit: "glass", sale_volume_ml: 150 })],
      goodsOf(good("g1", { bottle_size_ml: null })),
    );
    expect(out.proposals).toEqual([]);
    expect(out.noFigure[0].why).toMatch(/bottle size is not set/);
  });

  it("a null sale unit gives no figure, and blocks the good's bottle sales too (no understated par)", () => {
    const out = proposePars(
      usage(30, [["Rioja", 60], ["Rioja carafe", 10]]),
      [link("Rioja", "g1"), link("Rioja carafe", "g1", { sale_unit: null })],
      goodsOf(good("g1")),
    );
    expect(out.proposals).toEqual([]);
    expect(out.noFigure[0].why).toMatch(/sale unit is not set/);
  });

  it(`fewer than ${PAR_MIN_HISTORY_DAYS} days proposes nothing`, () => {
    const out = proposePars(usage(13, [["Rioja", 60]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    expect(out.proposals).toEqual([]);
    expect(out.said).toMatch(/13 days of sales is too few/);
  });

  it("an item with no sales proposes nothing, never a par of 0", () => {
    const out = proposePars(usage(30, [["Rioja", 0]]), [link("Rioja", "g1")], goodsOf(good("g1")));
    expect(out.proposals).toEqual([]);
  });

  it("an item no good of this house is linked to is listed unmapped, by its name id", () => {
    const out = proposePars(
      usage(30, [["Mystery", 10]]),
      [link("Mystery", "other-house-good")],
      goodsOf(good("g1")),
    );
    expect(out.proposals).toEqual([]);
    expect(out.unmapped).toEqual([{ itemName: "Mystery", externalItemId: historyItemId("mystery") }]);
  });

  it("a history-source link outranks name links that disagree", () => {
    const out = proposePars(
      usage(30, [["Rioja", 30]]),
      [
        link("Rioja", "g1"),
        link("Rioja", "g2"),
        link("Rioja", "g2", { source: "history", external_item_id: historyItemId("rioja") }),
      ],
      goodsOf(good("g1"), good("g2")),
    );
    expect(out.proposals.map((p) => p.inventoryId)).toEqual(["g2"]);
  });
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
  const controller = new PosHubController({} as any, matcher as any, {} as any, history as any);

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
