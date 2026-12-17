import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { PosHubService } from "./pos-hub.service";
import { DatabaseService } from "../database/database.service";

/**
 * ADR 0412: a till button that names a dish (pos_item_mappings.dish_id) draws
 * the dish's foods when its check closes, through the drinks' writer
 * (record_recipe_draw), and its void gives them back. The database is
 * in-memory with real eq/in/is filtering; the writer is a mock.
 */

type Row = Record<string, any>;

const R = "r-house";
const OTHER = "r-other";
const FLOUR = "inv-flour";
const BUTTER = "inv-butter";
const LEMONS = "inv-lemons";
const TART = "33333333-3333-4333-8333-333333333333";
const VERSION = "ver-tart-1";

function makeDb(over: {
  tables?: Record<string, Row[]>;
  rpc?: (name: string, args: Row) => { data: any; error: any };
  failRead?: string;
}) {
  const tables: Record<string, Row[]> = {
    pos_item_mappings: [
      {
        id: "map-tart",
        restaurant_id: R,
        source: "*",
        external_item_id: "btn-tart",
        item_name: "Lemon tart",
        is_wine: false,
        master_wine_id: null,
        inventory_id: null,
        cocktail_id: null,
        dish_id: TART,
        sale_unit: null,
        sale_volume_ml: null,
      },
    ],
    dishes: [{ id: TART, restaurant_id: R, deleted_at: null }],
    recipe_current_dish: [{ restaurant_id: R, dish_id: TART, version_id: VERSION }],
    // One tart cuts into 8 slices: 500 g flour, 250 g butter, 4 lemons.
    recipe_versions: [{ id: VERSION, yield_serves: 8 }],
    recipe_lines: [
      { version_id: VERSION, position: 1, role: "stocked", inventory_id: FLOUR, label: "Flour", qty_base: 500_000, base_unit: "mg" },
      { version_id: VERSION, position: 2, role: "stocked", inventory_id: BUTTER, label: "Butter", qty_base: 250_000, base_unit: "mg" },
      { version_id: VERSION, position: 3, role: "stocked", inventory_id: LEMONS, label: "Lemons", qty_base: 4_000, base_unit: "each_milli" },
      { version_id: VERSION, position: 4, role: "untracked", inventory_id: null, label: "Icing sugar", qty_base: 5_000, base_unit: "mg" },
    ],
    restaurant_inventory: [
      { id: FLOUR, restaurant_id: R, uom: "kg", bottle_size_ml: null, pour_size_ml: null, menu_price_current: null },
      { id: BUTTER, restaurant_id: R, uom: "g", bottle_size_ml: null, pour_size_ml: null, menu_price_current: null },
      { id: LEMONS, restaurant_id: R, uom: "each", bottle_size_ml: null, pour_size_ml: null, menu_price_current: null },
    ],
    pos_unresolved_lines: [],
    ...(over.tables ?? {}),
  };
  const inserted: Record<string, Row[]> = {};
  const upserted: Record<string, Row[]> = {};
  const rpcCalls: Array<{ name: string; args: Row }> = [];

  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let single = false;
    // A read returns only the columns it names, so a dropped column is seen.
    let cols: string[] | null = null;
    const project = (r: Row) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : r);
    const run = () => {
      if (over.failRead && table === over.failRead) {
        return { data: null, error: { message: "connection refused" } };
      }
      const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r))).map(project);
      return { data: single ? (rows[0] ?? null) : rows, error: null };
    };
    const q: any = {
      select: (c?: string) => ((cols = c && c !== "*" ? c.split(",").map((x) => x.trim()) : null), q),
      eq: (col: string, v: any) => (filters.push((r) => r[col] === v), q),
      in: (col: string, vs: any[]) => (filters.push((r) => vs.includes(r[col])), q),
      is: (col: string, v: any) => (filters.push((r) => (r[col] ?? null) === v), q),
      not: (col: string, _op: string, v: any) => (filters.push((r) => (r[col] ?? null) !== v), q),
      order: () => q,
      maybeSingle: async () => ((single = true), run()),
      single: async () => ({ data: (upserted[table] ?? []).slice(-1)[0] ?? null, error: null }),
      insert: async (row: Row) => {
        (inserted[table] ??= []).push(row);
        return { error: null };
      },
      upsert: (row: Row) => {
        (upserted[table] ??= []).push(row);
        return q;
      },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  const client: any = {
    from,
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args });
      return over.rpc ? over.rpc(name, args) : { data: null, error: null };
    },
  };
  return {
    db: { getClient: () => client } as unknown as DatabaseService,
    inserted,
    upserted,
    rpcCalls,
    recipeCalls: () => rpcCalls.filter((c) => /recipe_draw$/.test(c.name)),
  };
}

const sale = (over: Row = {}) => ({
  externalCheckId: "chk-1",
  openedAt: "2026-12-07T18:00:00Z",
  closedAt: "2026-12-07T19:00:00Z",
  items: [{ name: "Lemon tart", externalItemId: "btn-tart", qty: 2, price: 9, lineId: "L1" }],
  ...over,
});

const booked = {
  data: {
    status: "booked",
    version_id: VERSION,
    draws: [FLOUR, BUTTER, LEMONS].map((i) => ({ inventory_id: i, via: "book", units: 0, carry_out: "0" })),
  },
  error: null,
};

const queued = (t: ReturnType<typeof makeDb>) => t.inserted.pos_unresolved_lines ?? [];

describe("a dish sale draws its foods (ADR 0412)", () => {
  it("books two slices through record_recipe_draw: each food by n x qty / yield, no cocktail named", async () => {
    const t = makeDb({ rpc: () => booked });
    const res = await new PosHubService(t.db).ingest(R, "generic_webhook", [sale()]);

    const calls = t.recipeCalls();
    expect(calls.map((c) => c.name)).toEqual(["record_recipe_draw"]);
    const a = calls[0].args;
    expect(a.p_restaurant).toBe(R);
    expect(a.p_version_id).toBe(VERSION);
    expect(a.p_cocktail_id).toBeNull();
    const byId = new Map(a.p_draws.map((d: Row) => [d.inventory_id, d]));
    expect([...byId.keys()].sort()).toEqual([BUTTER, FLOUR, LEMONS].sort());
    // 2 slices of 8: 125 g flour, 62.5 g butter, one lemon, in micro base units.
    expect((byId.get(FLOUR) as Row).exact_micro).toBe(String(125_000n * 1_000_000n));
    expect((byId.get(BUTTER) as Row).exact_micro).toBe(String(62_500n * 1_000_000n));
    expect((byId.get(LEMONS) as Row).exact_micro).toBe(String(1_000n * 1_000_000n));
    expect((byId.get(FLOUR) as Row).base_unit).toBe("mg");
    expect(res.stock.booked).toBe(1);
    expect(res.stock.failed).toBe(0);
    expect(queued(t)).toHaveLength(0);
  });

  it("a comped slice draws exactly as a paid one: the plate left the kitchen", async () => {
    const paid = makeDb({ rpc: () => booked });
    await new PosHubService(paid.db).ingest(R, "generic_webhook", [sale()]);
    const comp = makeDb({ rpc: () => booked });
    await new PosHubService(comp.db).ingest(R, "generic_webhook", [
      sale({ items: [{ name: "Lemon tart", externalItemId: "btn-tart", qty: 2, price: 0, lineId: "L1", comped: true }] }),
    ]);
    const draws = (t: ReturnType<typeof makeDb>) => t.recipeCalls()[0]?.args.p_draws;
    expect(comp.recipeCalls()).toHaveLength(1);
    expect(draws(comp)).toEqual(draws(paid));
  });

  it("a voided check gives back what its sale booked, under the sale's own key", async () => {
    const t = makeDb({
      rpc: (name) =>
        name === "reverse_recipe_draw"
          ? { data: { status: "returned", draws: [{ inventory_id: FLOUR, via: "book", units: 0 }] }, error: null }
          : booked,
    });
    const svc = new PosHubService(t.db);
    await svc.ingest(R, "generic_webhook", [sale()]);
    const res = await svc.ingest(R, "generic_webhook", [sale({ voided: true })]);
    const [s, v] = t.recipeCalls();
    expect(s.name).toBe("record_recipe_draw");
    expect(v.name).toBe("reverse_recipe_draw");
    expect(v.args).toEqual({ p_restaurant: R, p_sale_key: s.args.p_sale_key, p_occurred_at: expect.any(String) });
    expect(res.stock.booked).toBe(1);
  });

  it("a dish with no recipe queues as unmapped, says so, and writes nothing", async () => {
    const t = makeDb({ tables: { recipe_current_dish: [] }, rpc: () => booked });
    const res = await new PosHubService(t.db).ingest(R, "generic_webhook", [sale()]);
    expect(t.recipeCalls()).toHaveLength(0);
    expect(queued(t)).toHaveLength(1);
    expect(queued(t)[0].reason).toBe("unmapped");
    expect(queued(t)[0].raw.unresolved_detail).toContain("the dish this button sells has no recipe yet");
    expect(res.stock.queued.unmapped).toBe(1);
  });

  it("a plate with a house-made component queues loudly and draws none of it, never part-way", async () => {
    const made = { version_id: VERSION, position: 5, role: "made", inventory_id: null, label: "House tomato sauce", qty_base: 80_000, base_unit: "mg" };
    for (const lines of [[made], [{ version_id: VERSION, position: 1, role: "stocked", inventory_id: FLOUR, label: "Flour", qty_base: 500_000, base_unit: "mg" }, made]]) {
      const t = makeDb({ tables: { recipe_lines: lines }, rpc: () => booked });
      const res = await new PosHubService(t.db).ingest(R, "generic_webhook", [sale()]);
      expect(t.recipeCalls()).toHaveLength(0);
      expect(queued(t)[0].raw.unresolved_detail).toContain("House tomato sauce: made_component");
      expect(res.stock.booked).toBe(0);
    }
  });

  it("a removed dish draws nothing even though its recipe is kept", async () => {
    const t = makeDb({
      tables: { dishes: [{ id: TART, restaurant_id: R, deleted_at: "2026-12-01T00:00:00Z" }] },
      rpc: () => booked,
    });
    await new PosHubService(t.db).ingest(R, "generic_webhook", [sale()]);
    expect(t.recipeCalls()).toHaveLength(0);
    expect(queued(t)[0].reason).toBe("unmapped");
    expect(queued(t)[0].raw.unresolved_detail).toContain("not a dish of this house");
  });

  it("another house's dish draws nothing: the dish read is scoped to the house", async () => {
    const t = makeDb({
      tables: {
        dishes: [{ id: TART, restaurant_id: OTHER, deleted_at: null }],
        recipe_current_dish: [{ restaurant_id: OTHER, dish_id: TART, version_id: VERSION }],
      },
      rpc: () => booked,
    });
    await new PosHubService(t.db).ingest(R, "generic_webhook", [sale()]);
    expect(t.recipeCalls()).toHaveLength(0);
    expect(queued(t)[0].raw.unresolved_detail).toContain("not a dish of this house");
  });

  it("a dish read that FAILS books nothing and says why", async () => {
    const t = makeDb({ failRead: "dishes", rpc: () => booked });
    const res = await new PosHubService(t.db).ingest(R, "generic_webhook", [sale()]);
    expect(t.recipeCalls()).toHaveLength(0);
    expect(queued(t)[0].reason).toBe("no_sale_volume");
    expect(queued(t)[0].raw.unresolved_detail).toContain("dishes: connection refused");
    expect(res.stock.booked).toBe(0);
  });

  it("a food kept in a unit the recipe cannot draw from waits: all or nothing", async () => {
    const t = makeDb({
      tables: {
        restaurant_inventory: [
          { id: FLOUR, restaurant_id: R, uom: "bottle", bottle_size_ml: 750 },
          { id: BUTTER, restaurant_id: R, uom: "g" },
          { id: LEMONS, restaurant_id: R, uom: "each" },
        ],
      },
      rpc: () => booked,
    });
    await new PosHubService(t.db).ingest(R, "generic_webhook", [sale()]);
    expect(t.recipeCalls()).toHaveLength(0);
    expect(queued(t)).toHaveLength(1);
  });
});

describe("a till button names its dish (ADR 0412 writer)", () => {
  const body = (over: Row = {}) => ({ external_item_id: "btn-tart", item_name: "Lemon tart", is_wine: false, dish_id: TART, ...over });

  it("writes dish_id for a live dish of this house, and no shelf item or drink recipe", async () => {
    const t = makeDb({});
    await new PosHubService(t.db).upsertItemMapping(R, body());
    const row = t.upserted.pos_item_mappings[0];
    expect(row.dish_id).toBe(TART);
    expect(row.inventory_id).toBeNull();
    expect(row.cocktail_id).toBeNull();
  });

  it("refuses a dish of another house (403) and writes nothing", async () => {
    const t = makeDb({ tables: { dishes: [{ id: TART, restaurant_id: OTHER, deleted_at: null }] } });
    await expect(new PosHubService(t.db).upsertItemMapping(R, body())).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.upserted.pos_item_mappings ?? []).toHaveLength(0);
  });

  it("refuses a removed dish (403)", async () => {
    const t = makeDb({ tables: { dishes: [{ id: TART, restaurant_id: R, deleted_at: "2026-12-01T00:00:00Z" }] } });
    await expect(new PosHubService(t.db).upsertItemMapping(R, body())).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ["a shelf item", { inventory_id: FLOUR }],
    ["a drink recipe", { cocktail_id: "11111111-1111-4111-8111-111111111111" }],
    ["a wine pour", { is_wine: true }],
  ])("refuses a dish together with %s (400)", async (_what, extra) => {
    const t = makeDb({});
    const dishId = "22222222-2222-4222-8222-222222222222";
    await expect(
      new PosHubService(t.db).upsertItemMapping(R, body({ dish_id: dishId, ...extra })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t.upserted.pos_item_mappings ?? []).toHaveLength(0);
  });
});
