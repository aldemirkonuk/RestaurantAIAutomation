import "reflect-metadata";
import {
  BadRequestException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { PosHubService } from "./pos-hub.service";
import { PosMappingReviewService } from "./pos-mapping-review.service";
import { planRecipeDraw, RecipeVersion } from "./recipe-draw";

/**
 * r115 drinks-g1: a till button can sell several serves of its drink. A
 * "Negroni pitcher" (4 serves) used to draw, and count, one Negroni.
 *
 * Invariants pinned here (the SQL side, sold and given in serves, is
 * supabase/tests/20291213153000_a_till_button_can_sell_several_serves_test.sql):
 *   S1 Draw. A line of n sales of a button of s serves draws n x s x the
 *      recipe; a line with no stamp draws n x 1.
 *   S2 Void. A void gives back what the sale key booked; it never re-plans.
 *   S3 Stamp. The ingest stamps the mapping's serves onto the stored line,
 *      and the draw uses the line as stored: the database keeps the number a
 *      line was first counted with (K1-K5 of the SQL test), never the mapping.
 *   S4 Writer. upsertItemMapping writes serves_per_sale only when the caller
 *      sent the key, so the catalog auto-map and the sale-unit review never
 *      wipe it; a button that names no recipe has none.
 * S5 (the PATCH route) is serves-per-sale.route.spec.ts.
 */

type Row = Record<string, any>;

const R = "r-house";
const GIN = "inv-gin";
const NEGRONI = "cocktail-negroni";
const VERSION = "ver-1";
const ML10 = 300n; // 30 ml of gin, in tenths of a ml
const MICRO = 1_000_000n;

/** `kept` is what the database's trigger leaves on the first stored line; null: the check cannot be read back. */
function ingestDb(spp: number | null, kept: Row | null = {}) {
  const tables: Record<string, Row[]> = {
    pos_item_mappings: [
      {
        restaurant_id: R,
        source: "*",
        external_item_id: "btn-pitcher",
        item_name: "Negroni pitcher",
        is_wine: false,
        master_wine_id: null,
        inventory_id: null,
        cocktail_id: NEGRONI,
        serves_per_sale: spp,
        sale_unit: null,
        sale_volume_ml: null,
      },
    ],
    recipe_current: [{ restaurant_id: R, cocktail_id: NEGRONI, version_id: VERSION }],
    recipe_versions: [{ id: VERSION, yield_serves: 1 }],
    recipe_lines: [
      { version_id: VERSION, position: 1, role: "stocked", inventory_id: GIN, label: "Gin", qty_base: Number(ML10), base_unit: "ml10" },
    ],
    restaurant_inventory: [
      { id: GIN, restaurant_id: R, uom: "bottle", bottle_size_ml: 700, pour_size_ml: null, menu_price_current: null },
    ],
    pos_unresolved_lines: [],
  };
  const stored: Row[] = [];
  const rpcCalls: Array<{ name: string; args: Row }> = [];
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let single = false;
    const run = () => {
      const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return { data: single ? (rows[0] ?? null) : rows, error: null };
    };
    const q: any = {
      select: () => q,
      eq: (col: string, v: any) => (filters.push((r) => r[col] === v), q),
      in: (col: string, vs: any[]) => (filters.push((r) => vs.includes(r[col])), q),
      order: () => q,
      maybeSingle: async () => ((single = true), run()),
      insert: async () => ({ error: null }),
      upsert: async (row: Row) => {
        if (table === "pos_checks") {
          stored.push(row);
          tables.pos_checks = kept ? [{ ...row, items: [{ ...row.items[0], ...kept }] }] : [];
        }
        return { error: null };
      },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  const client: any = {
    from,
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args });
      if (name === "reverse_recipe_draw") {
        return { data: { status: "returned", draws: [{ inventory_id: GIN, via: "pour", units: 0 }] }, error: null };
      }
      return {
        data: { status: "booked", version_id: VERSION, draws: [{ inventory_id: GIN, via: "pour", units: 0, carry_out: "0" }] },
        error: null,
      };
    },
  };
  return {
    db: { getClient: () => client } as unknown as DatabaseService,
    stored,
    recipeCalls: () => rpcCalls.filter((c) => /recipe_draw$/.test(c.name)),
  };
}

const sale = (qty: number, over: Row = {}) => ({
  externalCheckId: "chk-1",
  openedAt: "2026-11-19T18:00:00Z",
  closedAt: "2026-11-19T19:00:00Z",
  items: [{ name: "Negroni pitcher", externalItemId: "btn-pitcher", qty, price: 48, lineId: "L1" }],
  ...over,
});

describe("S1-S3: a pitcher button draws its serves, and its void gives them back", () => {
  it("2 pitchers of 4 serves draw 8 serves of the recipe, and the line carries the stamp", async () => {
    const t = ingestDb(4);
    await new PosHubService(t.db).ingest(R, "generic_webhook", [sale(2)]);
    const [call] = t.recipeCalls();
    expect(call.name).toBe("record_recipe_draw");
    expect(call.args.p_draws[0].exact_micro).toBe(String(2n * 4n * ML10 * MICRO));
    expect(t.stored[0].items[0]).toMatchObject({ qty: 2, serves_per_sale: 4, cocktail_id: NEGRONI });
  });

  it("a half-pour button (0.5) draws half a serve a sale, exactly", async () => {
    const t = ingestDb(0.5);
    await new PosHubService(t.db).ingest(R, "generic_webhook", [sale(3)]);
    expect(t.recipeCalls()[0].args.p_draws[0].exact_micro).toBe(String((3n * ML10 * MICRO) / 2n));
  });

  it("a button with no serves set draws 1 serve a sale and stamps null (control)", async () => {
    const t = ingestDb(null);
    await new PosHubService(t.db).ingest(R, "generic_webhook", [sale(2)]);
    expect(t.recipeCalls()[0].args.p_draws[0].exact_micro).toBe(String(2n * ML10 * MICRO));
    expect(t.stored[0].items[0].serves_per_sale).toBeNull();
  });

  it("a check sent again after the number changed draws what the stored line counts, under the key stored on it", async () => {
    for (const [now, was] of [[4, null], [null, 4], [2, 4]] as const) {
      const t = ingestDb(now, { serves_per_sale: was });
      await new PosHubService(t.db).ingest(R, "generic_webhook", [sale(1)]);
      const [call] = t.recipeCalls();
      expect(call.args.p_draws[0].exact_micro).toBe(String(BigInt(was ?? 1) * ML10 * MICRO));
      expect(t.stored[0].items[0].sale_key).toBe(call.args.p_sale_key);
    }
  });

  it("a line whose count is not known draws nothing more: it has drawn already", async () => {
    const t = ingestDb(4, { serves_per_sale: "not_known" });
    const res = await new PosHubService(t.db).ingest(R, "generic_webhook", [sale(1)]);
    expect(t.recipeCalls()).toHaveLength(0);
    expect(res.stock).toMatchObject({ alreadyBooked: 1, booked: 0, failed: 0 });
  });

  it("a check that cannot be read back draws nothing and says so; its void still gives back", async () => {
    const t = ingestDb(4, null);
    const svc = new PosHubService(t.db);
    const res = await svc.ingest(R, "generic_webhook", [sale(1)]);
    expect(t.recipeCalls()).toHaveLength(0);
    expect(res.stock).toMatchObject({ booked: 0, failed: 1 });
    expect(res.errors.join(" ")).toMatch(/could not be read back, so no stock was moved/);
    await svc.ingest(R, "generic_webhook", [sale(1, { voided: true })]);
    expect(t.recipeCalls().map((c) => c.name)).toEqual(["reverse_recipe_draw"]);
  });

  it("a void gives the draw back though the button sells no recipe now", async () => {
    const t = ingestDb(4, { cocktail_id: NEGRONI, serves_per_sale: 4 });
    const svc = new PosHubService(t.db);
    const check = sale(1, { voided: true });
    await svc.ingest(R, "generic_webhook", [{ ...check, items: [{ ...check.items[0], name: "Gone", externalItemId: "btn-gone" }] }]);
    expect(t.stored[0].items[0].cocktail_id).toBeNull();
    expect(t.recipeCalls().map((c) => c.name)).toEqual(["reverse_recipe_draw"]);
  });

  it("a void returns the booked draw under the same sale key and never re-plans", async () => {
    const t = ingestDb(4);
    const svc = new PosHubService(t.db);
    await svc.ingest(R, "generic_webhook", [sale(1)]);
    await svc.ingest(R, "generic_webhook", [sale(1, { voided: true })]);
    const [s, v] = t.recipeCalls();
    expect(s.args.p_draws[0].exact_micro).toBe(String(4n * ML10 * MICRO));
    expect(v.name).toBe("reverse_recipe_draw");
    expect(v.args).toEqual({ p_restaurant: R, p_sale_key: s.args.p_sale_key, p_occurred_at: expect.any(String) });
  });
});

describe("planRecipeDraw takes serves per sale in quarter steps", () => {
  const v: RecipeVersion = {
    id: "v",
    yieldServes: 1,
    lines: [{ position: 1, role: "stocked", inventoryId: GIN, label: "Gin", qtyBase: 300, baseUnit: "ml10" }],
  };
  const shelf = new Map([[GIN, { uom: "ml", bottleSizeMl: null }]]);

  it.each([0, 0.1, 0.3, 50.25, 51, Number.NaN])("%s serves a sale waits", (spp) => {
    expect(planRecipeDraw(v, 1, shelf, spp)).toMatchObject({ kind: "wait", waits: [{ reason: "bad_quantity" }] });
  });

  it("a fractional till qty still waits, whatever the button's serves", () => {
    expect(planRecipeDraw(v, 0.5, shelf, 4)).toMatchObject({ kind: "wait", waits: [{ reason: "bad_quantity" }] });
  });

  it("whole-serve buttons draw exactly as before (default 1)", () => {
    const a = planRecipeDraw(v, 3, shelf);
    const b = planRecipeDraw(v, 3, shelf, 1);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ kind: "draw", draws: [{ exactMicro: 3n * 300n * MICRO }] });
  });
});

// ---------------------------------------------------------------------------
// S4: the one writer leaves a pitcher's serves alone unless asked.
// ---------------------------------------------------------------------------

const NEGRONI_UUID = "c0c0c0c0-0000-4000-8000-00000000000a";

function writerClient() {
  const upserts: Row[] = [];
  const client: any = {
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        is: () => q,
        maybeSingle: async () => ({
          data: table === "cocktails" ? { id: NEGRONI_UUID, restaurant_id: R, deleted_at: null } : null,
          error: null,
        }),
        upsert: (row: Row) => {
          upserts.push(row);
          return { select: () => ({ single: async () => ({ data: row, error: null }) }) };
        },
      };
      return q;
    },
  };
  return { client, upserts };
}

function writer(client: any): PosHubService {
  const svc = Object.create(PosHubService.prototype) as any;
  svc.dbService = { getClient: () => client };
  svc.logger = { error: () => {}, warn: () => {}, log: () => {}, debug: () => {} };
  return svc as PosHubService;
}

describe("S4: upsertItemMapping writes serves_per_sale only when it is sent", () => {
  const button = (over: Row = {}) => ({ external_item_id: "btn-pitcher", item_name: "Negroni pitcher", is_wine: false, ...over });

  it("a recipe button re-written without the key leaves the column out of the row", async () => {
    const { client, upserts } = writerClient();
    await writer(client).upsertItemMapping(R, button({ cocktail_id: NEGRONI_UUID }));
    expect(upserts[0].cocktail_id).toBe(NEGRONI_UUID);
    expect(Object.prototype.hasOwnProperty.call(upserts[0], "serves_per_sale")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(upserts[0], "serves_per_sale_set_at")).toBe(false);
  });

  it("a recipe button sent with the key writes it and the day it was set", async () => {
    const { client, upserts } = writerClient();
    await writer(client).upsertItemMapping(R, button({ cocktail_id: NEGRONI_UUID, serves_per_sale: 4 }));
    expect(upserts[0].serves_per_sale).toBe(4);
    expect(upserts[0].serves_per_sale_set_at).toEqual(expect.any(String));
  });

  it("the catalog auto-map (a shelf good, no key) states null: a shelf button has no serves", async () => {
    const { client, upserts } = writerClient();
    await writer(client).upsertItemMapping(R, button({ is_wine: true, inventory_id: null }));
    expect(upserts[0].cocktail_id).toBeNull();
    expect(upserts[0].serves_per_sale).toBeNull();
  });

  it.each([0.2, 0.3, 51, "4", true])("refuses %p serves before any write", async (bad) => {
    const { client, upserts } = writerClient();
    await expect(
      writer(client).upsertItemMapping(R, button({ cocktail_id: NEGRONI_UUID, serves_per_sale: bad })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(upserts).toHaveLength(0);
  });

  it("the sale-unit review keeps a recipe button's recipe, so its serves survive", async () => {
    const posHub = { upsertItemMapping: jest.fn(async (_r: string, m: Row) => m) };
    const review = Object.create(PosMappingReviewService.prototype) as any;
    review.posHub = posHub;
    review.loadMapping = async () => ({
      id: "m1",
      source: "*",
      external_item_id: "btn-pitcher",
      item_name: "Negroni pitcher",
      is_wine: false,
      inventory_id: null,
      cocktail_id: NEGRONI_UUID,
      serves_per_sale: 4,
      sale_unit: null,
      sale_volume_ml: null,
    });
    await review.setSaleUnit(R, "m1", "glass");
    const sent = posHub.upsertItemMapping.mock.calls[0][1];
    expect(sent.cocktail_id).toBe(NEGRONI_UUID);
    expect(Object.prototype.hasOwnProperty.call(sent, "serves_per_sale")).toBe(false);
  });
});
