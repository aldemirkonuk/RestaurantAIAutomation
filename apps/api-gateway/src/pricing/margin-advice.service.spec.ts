import {
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { MarginAdviceService } from "./margin-advice.service";

/**
 * ADR 0193 -- per-wine advice toward the house's target margin, and the one
 * tap that applies it. The service runs for real against a fake Supabase
 * client that answers by table and records every select, insert and rpc, so
 * what is exercised is the service's own reading, arithmetic and writing.
 */

type Row = Record<string, any>;

interface FakeOpts {
  house?: Row | null;
  houseError?: { message: string } | null;
  inventory?: Row[];
  inventoryError?: { message: string } | null;
  rollup?: Row[];
  rollupError?: { message: string } | null;
  /** house_price_locks rows (ADR 0193 round 3). */
  locks?: Row[];
  locksError?: { message: string } | null;
  users?: Row[];
  usersError?: { message: string } | null;
  rpc?: (fn: string, args: Row) => { data: unknown; error: unknown };
}

function fakeClient(o: FakeOpts) {
  const selects: Array<[string, string]> = [];
  const inserts: Array<[string, Row]> = [];
  const rpcs: Array<[string, Row]> = [];
  const from = (table: string) => {
    let win: [number, number] | null = null;
    let counted = false;
    const orders: string[] = [];
    const filters: Array<[string, unknown]> = [];
    const extra: Array<(r: Row) => boolean> = [];
    let insertRow: Row | null = null;
    const rows = (): { data: any; error: any } => {
      if (table === "house_price_locks") {
        if (o.locksError) return { data: null, error: o.locksError };
        return {
          data: (o.locks ?? []).filter((r) => filters.every(([c, v]) => r[c] === v) && extra.every((f) => f(r))),
          error: null,
        };
      }
      if (table === "users") {
        if (o.usersError) return { data: null, error: o.usersError };
        return { data: (o.users ?? []).filter((r) => extra.every((f) => f(r))), error: null };
      }
      if (table === "restaurants") return { data: o.house ?? null, error: o.houseError ?? null };
      if (table === "restaurant_inventory") {
        if (o.inventoryError) return { data: null, error: o.inventoryError };
        return {
          data: (o.inventory ?? []).filter((r) => filters.every(([c, v]) => c === "is_active" || r[c] === v)),
          error: null,
        };
      }
      if (table === "inventory_lot_rollup") {
        if (o.rollupError) return { data: null, error: o.rollupError };
        return {
          data: (o.rollup ?? []).filter((r) => filters.every(([c, v]) => r[c] === v || c === "restaurant_id")),
          error: null,
        };
      }
      return { data: [], error: null };
    };
    const api: any = {
      select(cols: string, opts?: { count?: string }) {
        selects.push([table, cols]);
        counted = opts?.count === "exact";
        return api;
      },
      eq(c: string, v: unknown) {
        filters.push([c, v]);
        return api;
      },
      is(c: string, v: unknown) {
        extra.push((r) => (r[c] ?? null) === v);
        return api;
      },
      in(c: string, vs: unknown[]) {
        extra.push((r) => vs.includes(r[c]));
        return api;
      },
      gt() {
        return api;
      },
      order(c: string) {
        orders.push(c);
        return api;
      },
      range(a: number, b: number) {
        win = [a, b];
        return api;
      },
      limit() {
        return api;
      },
      insert(row: Row) {
        insertRow = row;
        inserts.push([table, row]);
        return api;
      },
      maybeSingle: async () => {
        const r = rows();
        return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
      },
      single: async () => {
        if (insertRow) return { data: { id: "analysis-1" }, error: null };
        const r = rows();
        return { data: Array.isArray(r.data) ? r.data[0] : r.data, error: r.error };
      },
      then(resolve: any) {
        const r = rows();
        // A read with no window is cut at 1000, as PostgREST cuts it.
        const [a, b] = win ?? [0, 999];
        if (!Array.isArray(r.data)) return resolve(r);
        // Postgres promises no order among rows that tie on the ORDER BY: each
        // page here breaks ties its own way (forward on even pages, backward on
        // odd ones), so a read whose order is not total can repeat or skip.
        const page = Math.floor(a / Math.max(1, b - a + 1));
        const key = (row: Row) => orders.map((c) => String(row[c] ?? ""));
        const tie = (x: Row, y: Row) => JSON.stringify(x).localeCompare(JSON.stringify(y)) * (page % 2 ? -1 : 1);
        const data = orders.length
          ? [...r.data].sort((x: Row, y: Row) => {
              const kx = key(x);
              const ky = key(y);
              for (let i = 0; i < kx.length; i++) if (kx[i] !== ky[i]) return kx[i] < ky[i] ? -1 : 1;
              return tie(x, y);
            })
          : r.data;
        resolve({ ...r, data: data.slice(a, b + 1), ...(counted ? { count: r.data.length } : {}) });
      },
    };
    return api;
  };
  const rpc = async (fn: string, args: Row) => {
    rpcs.push([fn, args]);
    return o.rpc ? o.rpc(fn, args) : { data: { outcome: "changed" }, error: null };
  };
  return { client: { from, rpc } as any, selects, inserts, rpcs };
}

function service(o: FakeOpts) {
  const f = fakeClient(o);
  const svc = new MarginAdviceService({ client: f.client } as any);
  return { svc, ...f };
}

// "Close enough" is a PERCENT of the advised price (founder, 2026-09-21). The
// house has confirmed a 150 ml pour, so glasses are advised.
const HOUSE_SET = {
  target_margin_bottle_pct: "65.00",
  target_margin_glass_pct: "75.00",
  target_margin_band_pct: "2.00",
  target_margin_set_by: "user-1",
  target_margin_set_at: "2026-09-21T09:00:00Z",
  default_pour_ml: 150,
  pour_size_confirmed_by: "user-1",
  pour_size_confirmed_at: "2026-09-21T09:05:00Z",
};
// Same targets, pour never confirmed: default_pour_ml is the column's DEFAULT 150.
const HOUSE_POUR_UNCONFIRMED = {
  ...HOUSE_SET,
  pour_size_confirmed_by: null,
  pour_size_confirmed_at: null,
};
const HOUSE_UNSET = {
  target_margin_bottle_pct: null,
  target_margin_glass_pct: null,
  target_margin_band_pct: null,
  target_margin_set_by: null,
  target_margin_set_at: null,
  default_pour_ml: 150,
  pour_size_confirmed_by: null,
  pour_size_confirmed_at: null,
};

const WINE_A = {
  id: "inv-a",
  restaurant_id: "rest-1",
  wine_name: "Barolo",
  sale_type: "both",
  menu_price_current: "50.00",
  menu_price_glass: "10.00",
  last_purchase_price: null,
  bottle_size_ml: 750,
  // A per-wine pour the advice must NOT read: it carries a database DEFAULT
  // and cannot be told from a typed value (ADR 0193 F7). Were it read, the
  // glass cost below would be 20 x 50 / 750 = 1.33, not 4.
  pour_size_ml: 50,
  master_wine_library: { name: "Barolo DOCG", bottle_size_ml: 750 },
};
const WINE_NO_COST = {
  ...WINE_A,
  id: "inv-b",
  wine_name: "Mystery",
  sale_type: "bottle",
  menu_price_glass: null,
};
// Invoiced lot WAC 20 for wine A; nothing for B.
const ROLLUP = [{ inventory_id: "inv-a", restaurant_id: "rest-1", live_qty: 6, wac: "20", has_invoice_cost: true, wac_qty: 6 }];

describe("MarginAdviceService.adviseHouse", () => {
  it("advises each wine toward the house's own target: bottle 50 -> raise to 57.14, glass 10 (cost 4, 75 %) -> raise to 16.00", async () => {
    const { svc } = service({ house: HOUSE_SET, inventory: [WINE_A, WINE_NO_COST], rollup: ROLLUP });
    const out = await svc.adviseHouse("rest-1");

    expect(out.target).toEqual({
      bottlePct: 65,
      glassPct: 75,
      bandPct: 2,
      set: true,
      pourConfirmed: true,
      pourMl: 150,
    });
    const a = out.wines.find((w) => w.inventoryId === "inv-a")!;
    expect(a.costBasis).toBe("invoice_lot_wac");
    expect(a.bottle).toMatchObject({ state: "raise", advisedPrice: 57.14, price: 50 });
    expect(a.glass).toMatchObject({ state: "raise", advisedPrice: 16, price: 10 });
    expect(a.glass!.unitCost).toBeCloseTo(4, 10);
    expect(a.bottle!.gapPct).toBeCloseTo(-12.5, 6);

    const b = out.wines.find((w) => w.inventoryId === "inv-b")!;
    expect(b.bottle!.state).toBe("no_cost");
    expect(b.glass).toBeNull(); // bottle-only wine, no glass price: no glass line at all
    expect(out.counts).toMatchObject({ raise: 2, no_cost: 1, lower: 0, on_target: 0 });
  });

  it("the house has not confirmed its pour: every glass waits, bottles are advised as before", async () => {
    const { svc } = service({ house: HOUSE_POUR_UNCONFIRMED, inventory: [WINE_A], rollup: ROLLUP });
    const out = await svc.adviseHouse("rest-1");
    expect(out.target).toMatchObject({ pourConfirmed: false, pourMl: null });
    const a = out.wines[0];
    expect(a.glass).toMatchObject({ state: "pour_unconfirmed", advisedPrice: null, currentMarginPct: null });
    expect(a.bottle).toMatchObject({ state: "raise", advisedPrice: 57.14 });
    expect(out.counts).toMatchObject({ pour_unconfirmed: 1, raise: 1 });
  });

  it("an unconfirmed pour cannot be accepted for a glass (409), nothing is written", async () => {
    const { svc, inserts, rpcs } = service({ house: HOUSE_POUR_UNCONFIRMED, inventory: [WINE_A], rollup: ROLLUP });
    await expect(svc.accept("rest-1", "inv-a", "glass", 16, "user-9")).rejects.toBeInstanceOf(ConflictException);
    expect(inserts).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it("no target set: every line says 'no target', and nothing is advised", async () => {
    const { svc } = service({ house: HOUSE_UNSET, inventory: [WINE_A], rollup: ROLLUP });
    const out = await svc.adviseHouse("rest-1");
    expect(out.target.set).toBe(false);
    expect(out.wines[0].bottle!.state).toBe("no_target");
    expect(out.wines[0].glass!.state).toBe("no_target");
    expect(out.counts.raise + out.counts.lower).toBe(0);
  });

  it("a house of 2,350 wines is advised whole: every page is read, none dropped past 1,000", async () => {
    const many = Array.from({ length: 2350 }, (_, i) => ({ ...WINE_A, id: `inv-${i}` }));
    const { svc } = service({ house: HOUSE_SET, inventory: many, rollup: [] });
    const r = await svc.adviseHouse("rest-1");
    expect(r.wines).toHaveLength(2350);
  });

  // inventory_lot_rollup has one row per (good, master wine). A good linked to
  // the library after its first lots were booked has two; its cost is both,
  // weighted by bottles (inventory.service.ts foldRollupByGood), never the last
  // row read. Here 6 bottles at 20 and 2 at 30: (120 + 60) / 8 = 22.50.
  it("a good with two master-wine cost rows is advised on both, weighted by bottles", async () => {
    const two = [
      { inventory_id: "inv-a", master_wine_id: "mw-1", live_qty: 6, wac: "20", has_invoice_cost: true, wac_qty: 6 },
      { inventory_id: "inv-a", master_wine_id: "mw-2", live_qty: 2, wac: "30", has_invoice_cost: true, wac_qty: 2 },
    ];
    const { svc } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: two });
    const out = await svc.adviseHouse("rest-1");
    expect(out.wines[0].bottleCost).toBe(22.5);
  });

  // Past 1,000 cost rows the read pages. Ordered by `inventory_id` alone the two
  // rows of one good tie, and a tie on the page edge can be read twice while
  // its twin is never read. Ordered by the view's whole key, it cannot.
  it("cost rows are paged by the view's whole key: a tie on the page edge is neither repeated nor skipped", async () => {
    const singles = Array.from({ length: 999 }, (_, i) => ({
      inventory_id: `inv-${String(i).padStart(4, "0")}`,
      master_wine_id: "mw-1",
      live_qty: 1,
      wac: "10",
      has_invoice_cost: true,
      wac_qty: 1,
    }));
    const edge = [
      { inventory_id: "inv-0999", master_wine_id: "mw-1", live_qty: 6, wac: "20", has_invoice_cost: true, wac_qty: 6 },
      { inventory_id: "inv-0999", master_wine_id: "mw-2", live_qty: 2, wac: "30", has_invoice_cost: true, wac_qty: 2 },
    ];
    const wines = [{ ...WINE_A, id: "inv-0999" }, { ...WINE_A, id: "inv-0000" }];
    const { svc, selects } = service({ house: HOUSE_SET, inventory: wines, rollup: [...singles, ...edge] });
    const out = await svc.adviseHouse("rest-1");
    const byId = new Map(out.wines.map((w) => [w.inventoryId, w]));
    expect(byId.get("inv-0999")!.bottleCost).toBe(22.5);
    expect(byId.get("inv-0000")!.bottleCost).toBe(10);
    expect(selects.filter(([t]) => t === "inventory_lot_rollup").length).toBe(2);
  });

  it("a cost read whose count moves mid-read is an error, not a partial cost list", async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({ inventory_id: `inv-${i}`, master_wine_id: "mw-1", wac: "10", wac_qty: 1, live_qty: 1 }));
    const f = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: rows });
    const real = f.client.from;
    let pages = 0;
    f.client.from = (t: string) => {
      const api = real(t);
      if (t === "inventory_lot_rollup" && ++pages === 2) rows.push({ inventory_id: "inv-new", master_wine_id: "mw-1", wac: "10", wac_qty: 1, live_qty: 1 });
      return api;
    };
    await expect(f.svc.adviseHouse("rest-1")).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it("a page that fails mid-read is an error, not the first 1,000 wines", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ ...WINE_A, id: `inv-${i}` }));
    const f = service({ house: HOUSE_SET, inventory: many, rollup: [] });
    const real = f.client.from;
    let calls = 0;
    f.client.from = (t: string) => {
      const api = real(t);
      if (t === "restaurant_inventory") {
        const r = api.range.bind(api);
        api.range = (a: number, b: number) => {
          r(a, b);
          if (++calls === 2) return { then: (res: any) => res({ data: null, error: { message: "page 2 down" } }) };
          return api;
        };
      }
      return api;
    };
    await expect(f.svc.adviseHouse("rest-1")).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it("a failed wine read is an error, never an empty list", async () => {
    const { svc } = service({ house: HOUSE_SET, inventoryError: { message: "boom" } });
    await expect(svc.adviseHouse("rest-1")).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it("a failed cost read is an error -- not every wine silently 'no recorded cost'", async () => {
    const { svc } = service({ house: HOUSE_SET, inventory: [WINE_A], rollupError: { message: "view down" } });
    await expect(svc.adviseHouse("rest-1")).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it("a failed target read is an error -- not 'no target set'", async () => {
    const { svc } = service({ houseError: { message: "denied" }, inventory: [WINE_A], rollup: ROLLUP });
    await expect(svc.adviseHouse("rest-1")).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it("never reads the market average (founder: 'We don't want market average')", async () => {
    const { svc, selects } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: ROLLUP });
    await svc.adviseHouse("rest-1");
    for (const [, cols] of selects) {
      expect(cols).not.toMatch(/retail_price_avg|price_reference|markup_ratio/);
    }
  });
});

describe("MarginAdviceService.accept — one tap, applied only when a manager accepts", () => {
  it("records the why, then writes the advised price as 'agent_accepted' by the person, pointing at that record", async () => {
    const { svc, inserts, rpcs } = service({
      house: HOUSE_SET,
      inventory: [WINE_A],
      rollup: ROLLUP,
      rpc: () => ({ data: { outcome: "changed", bottle_price: 57.14, glass_price: 10 }, error: null }),
    });

    const r = await svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9");

    expect(inserts).toHaveLength(1);
    const [table, row] = inserts[0];
    expect(table).toBe("pricing_analyses");
    expect(row).toMatchObject({
      restaurant_id: "rest-1",
      inventory_id: "inv-a",
      recommended_price: 57.14,
      margin_floor_pct: 0.65,
      price_kind: "bottle",
      band_pct: 2,
      elasticity_method: null,
      engine_version: "margin-to-target/1",
    });
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0][0]).toBe("set_house_menu_price");
    expect(rpcs[0][1]).toMatchObject({
      p_restaurant_id: "rest-1",
      p_inventory_id: "inv-a",
      p_set_bottle: true,
      p_bottle_price: 57.14,
      p_set_glass: false,
      p_change_source: "agent_accepted",
      p_changed_by: "user-9",
      p_pricing_analysis_id: "analysis-1",
      p_unit_cost: 20,
    });
    expect(r).toMatchObject({ outcome: "changed", price: 57.14, previousPrice: 50, pricingAnalysisId: "analysis-1" });
  });

  it("a stale screen (the advice moved) is a 409 and NOTHING is written", async () => {
    const { svc, inserts, rpcs } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: ROLLUP });
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.0, "user-9")).rejects.toBeInstanceOf(ConflictException);
    expect(inserts).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it("no target set: there is nothing to accept (409), nothing is written", async () => {
    const { svc, inserts, rpcs } = service({ house: HOUSE_UNSET, inventory: [WINE_A], rollup: ROLLUP });
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9")).rejects.toBeInstanceOf(ConflictException);
    expect(inserts).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it("a wine on target has no advice to accept (409)", async () => {
    const { svc, rpcs } = service({
      house: HOUSE_SET,
      inventory: [{ ...WINE_A, menu_price_current: "57.14" }],
      rollup: ROLLUP,
    });
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9")).rejects.toBeInstanceOf(ConflictException);
    expect(rpcs).toHaveLength(0);
  });

  it("another house's wine (not found under this house) is a 404", async () => {
    const { svc, rpcs } = service({
      house: HOUSE_SET,
      inventory: [{ ...WINE_A, restaurant_id: "rest-2" }],
      rollup: ROLLUP,
    });
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9")).rejects.toBeInstanceOf(NotFoundException);
    expect(rpcs).toHaveLength(0);
  });
});

/**
 * ADR 0193 round 3. The founder, 2026-09-21, verbatim: "Yes, confirmed per
 * wine" (a wine's own pour, used for glass advice only once an owner or
 * manager confirms it, else the house's confirmed pour); and "add a section
 * to that where you can lock price" (a locked kind keeps its advice, marked,
 * and cannot be accepted -- L7, L22, L25).
 */
describe("MarginAdviceService -- a wine's own confirmed pour (round 6c answer 3)", () => {
  const confirmed = (ml: number) => ({ pour_size_ml: ml, pour_size_confirmed_by: "user-1", pour_size_confirmed_at: "2026-09-21T10:00:00Z" });

  it("a confirmed 75 ml wine pour prices the glass: cost 20 x 75 / 750 = 2, 75 % target -> 8.00, so 10 is 'lower to 8'", async () => {
    const { svc } = service({ house: HOUSE_SET, inventory: [{ ...WINE_A, ...confirmed(75) }], rollup: ROLLUP });
    const a = (await svc.adviseHouse("rest-1")).wines[0];
    expect(a.pour).toEqual({ ml: 75, source: "wine" });
    expect(a.glass!.unitCost).toBeCloseTo(2, 10);
    expect(a.glass).toMatchObject({ state: "lower", advisedPrice: 8 });
  });

  it("a confirmed wine pour advises the glass even before the HOUSE confirms its own", async () => {
    const { svc } = service({ house: HOUSE_POUR_UNCONFIRMED, inventory: [{ ...WINE_A, ...confirmed(75) }], rollup: ROLLUP });
    const a = (await svc.adviseHouse("rest-1")).wines[0];
    expect(a.pour).toEqual({ ml: 75, source: "wine" });
    expect(a.glass!.state).toBe("lower");
  });

  it("an UNCONFIRMED wine pour is never read: the house's confirmed 150 ml prices the glass", async () => {
    // WINE_A carries pour_size_ml 50 with no confirmation.
    const { svc } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: ROLLUP });
    const a = (await svc.adviseHouse("rest-1")).wines[0];
    expect(a.pour).toEqual({ ml: 150, source: "house" });
    expect(a.glass!.unitCost).toBeCloseTo(4, 10);
  });

  it("a confirmation without its person is not a confirmation", async () => {
    const { svc } = service({
      house: HOUSE_POUR_UNCONFIRMED,
      inventory: [{ ...WINE_A, pour_size_ml: 75, pour_size_confirmed_at: "2026-09-21T10:00:00Z", pour_size_confirmed_by: null }],
      rollup: ROLLUP,
    });
    const a = (await svc.adviseHouse("rest-1")).wines[0];
    expect(a.pour).toEqual({ ml: null, source: null });
    expect(a.glass!.state).toBe("pour_unconfirmed");
  });

  it("the accepted glass advice records which pour priced it", async () => {
    const { svc, inserts } = service({
      house: HOUSE_SET,
      inventory: [{ ...WINE_A, ...confirmed(75) }],
      rollup: ROLLUP,
      rpc: () => ({ data: { outcome: "changed", held: [] }, error: null }),
    });
    await svc.accept("rest-1", "inv-a", "glass", 8, "user-9");
    expect(inserts[0][1].inputs).toMatchObject({ pourMl: 75, pourSource: "wine" });
  });
});

describe("MarginAdviceService -- a locked price keeps its advice and cannot be accepted (round 3)", () => {
  const LOCK_A_BOTTLE = {
    id: "lock-1",
    restaurant_id: "rest-1",
    inventory_id: "inv-a",
    kind: "bottle",
    locked_price: "50.00",
    locked_by: "user-5",
    locked_at: "2026-09-02T09:00:00Z",
    released_at: null,
  };
  const USERS = [{ user_id: "user-5", name: "Aylin" }];

  it("L22: the locked bottle is still advised (a true margin is never hidden) and marked with who and when", async () => {
    const { svc } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: ROLLUP, locks: [LOCK_A_BOTTLE] });
    const out = await svc.adviseHouse("rest-1");
    const a = out.wines[0];
    expect(a.bottle).toMatchObject({ state: "raise", advisedPrice: 57.14, locked: { lockId: "lock-1", lockedPrice: 50, lockedBy: "user-5" } });
    expect(a.glass!.locked).toBeNull();
    expect(out.locks).toEqual({ readable: true, reason: null, held: 1 });
  });

  it("a released lock marks nothing", async () => {
    const { svc } = service({
      house: HOUSE_SET,
      inventory: [WINE_A],
      rollup: ROLLUP,
      locks: [{ ...LOCK_A_BOTTLE, released_at: "2026-09-10T00:00:00Z" }],
    });
    const out = await svc.adviseHouse("rest-1");
    expect(out.wines[0].bottle!.locked).toBeNull();
    expect(out.locks.held).toBe(0);
  });

  it("L7: accepting advice on a locked kind is a 409 naming who locked it and when, and NOTHING is written", async () => {
    const { svc, inserts, rpcs } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: ROLLUP, locks: [LOCK_A_BOTTLE], users: USERS });
    const p = svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9");
    await expect(p).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9")).rejects.toThrow(
      /bottle price is locked at 50\.00 by Aylin since 2026-09-02\. Nothing was changed/,
    );
    expect(inserts).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it("L7: the free kind of a wine whose other kind is locked can still be accepted", async () => {
    const { svc, rpcs } = service({
      house: HOUSE_SET,
      inventory: [WINE_A],
      rollup: ROLLUP,
      locks: [LOCK_A_BOTTLE],
      rpc: () => ({ data: { outcome: "changed", held: [] }, error: null }),
    });
    await expect(svc.accept("rest-1", "inv-a", "glass", 16, "user-9")).resolves.toMatchObject({ outcome: "changed" });
    expect(rpcs).toHaveLength(1);
  });

  it("L25: a lock read that fails is said on the advice, and accept refuses (500) with nothing written", async () => {
    const { svc, inserts, rpcs } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: ROLLUP, locksError: { message: "denied" } });
    const out = await svc.adviseHouse("rest-1");
    expect(out.locks.readable).toBe(false);
    expect(out.locks.reason).toMatch(/could not be read \(denied\)/);
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9")).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(inserts).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it("L25: a lock whose author cannot be named still refuses, and says the name could not be read", async () => {
    const { svc } = service({ house: HOUSE_SET, inventory: [WINE_A], rollup: ROLLUP, locks: [LOCK_A_BOTTLE], usersError: { message: "timeout" } });
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9")).rejects.toThrow(
      /by a person whose name could not be read \(timeout\)/,
    );
  });

  it("L7 race: a lock landing between the check and the write is a 409; the advice record stays unapplied", async () => {
    const { svc, inserts, rpcs } = service({
      house: HOUSE_SET,
      inventory: [WINE_A],
      rollup: ROLLUP,
      rpc: () => ({
        data: { outcome: "locked", held: [{ kind: "bottle", lock_id: "lock-2", locked_price: 50, locked_by: "user-5", locked_at: "2026-09-21T12:00:00Z" }] },
        error: null,
      }),
    });
    await expect(svc.accept("rest-1", "inv-a", "bottle", 57.14, "user-9")).rejects.toThrow(
      /locked a moment ago at 50\.00, so it was not changed\. The advice is recorded \(analysis-1\) and not applied/,
    );
    expect(inserts).toHaveLength(1);
    expect(rpcs).toHaveLength(1);
  });
});
