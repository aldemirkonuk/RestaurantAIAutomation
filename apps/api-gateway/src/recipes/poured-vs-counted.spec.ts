/**
 * What the drinks poured against what was counted (r114 drinks-r114-1). The
 * figure is drinks_poured_vs_counted's (pinned by its SQL test); here: the
 * read is the house's own, a failed or malformed read is a 503 (never an empty
 * list read as "nothing missing"), only a measured gap is priced, by the one
 * unit cost, and only an owner or manager may ask.
 */
import { INestApplication, ServiceUnavailableException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { PouredVsCountedController } from "./poured-vs-counted.controller";
import { POURED_UNREAD, PouredVsCountedService } from "./poured-vs-counted.service";

const HOUSE = "8f2b6a52-7c1e-4d0b-9a8e-2b9d7c1e4a10";
const GIN = "9c0d0000-0000-4000-8000-000000000001";
const LIME = "9c0d0000-0000-4000-8000-000000000002";
const RUM = "9c0d0000-0000-4000-8000-000000000003";
const CAMPARI = "9c0d0000-0000-4000-8000-000000000004";
const NEGRONI = "9c0d0000-0000-4000-8000-000000000011";

const measured = (id: string, gap: number, extra: Record<string, unknown> = {}) => ({
  inventory_id: id, name: `good ${id.slice(-1)}`, uom: "ml", withheld: null, dishes: 0, waiting: 0,
  since: "2026-11-17T00:00:00Z", until: "2026-12-05T00:00:00Z",
  counted_use: 1500, sold: 1200, voided_back: 100, wasted: 50, comped: 60, booked: 1500 - gap, gap,
  by_drink: [{ cocktail_id: NEGRONI, name: "Negroni", qty: 1020.5 }], ...extra,
});
const withheld = (id: string, why: string) => ({
  inventory_id: id, name: "held", uom: "bottle", withheld: why, dishes: 0, waiting: 0,
  since: null, until: null, counted_use: null, sold: null, voided_back: null, wasted: null, comped: null,
  booked: null, gap: null, by_drink: [],
});

function make(rpc: { data: unknown; error: { message: string } | null }, pricing?: { items: Map<string, any>; lots: Map<string, any> }) {
  const calls: Array<{ fn: string; args: unknown }> = [];
  const priced: string[][] = [];
  const db = { getClient: () => ({ rpc: async (fn: string, args: unknown) => (calls.push({ fn, args }), rpc) }) };
  const recipes = {
    readPricing: async (_rid: string, ids: string[]) => (priced.push(ids), pricing ?? { items: new Map(), lots: new Map() }),
  };
  return { service: new PouredVsCountedService(db as any, recipes as any), calls, priced };
}

describe("poured vs counted: the read", () => {
  it("reads the house's own figure and prices only a measured gap by the one unit cost", async () => {
    const items = new Map<string, any>([
      [GIN, { id: GIN, uom: "ml", last_purchase_price: 0.03 }],
      [LIME, { id: LIME, uom: "ml", last_purchase_price: null }],
    ]);
    const { service, calls, priced } = make(
      { data: { goods: [measured(GIN, 290), measured(LIME, -40), withheld(RUM, "by_the_glass")] }, error: null },
      { items, lots: new Map() },
    );
    const out = await service.read(HOUSE);
    expect(calls).toEqual([{ fn: "drinks_poured_vs_counted", args: { p_restaurant: HOUSE } }]);
    expect(priced).toEqual([[GIN, LIME]]);
    const [gin, lime, rum] = out.goods;
    expect(gin).toMatchObject({ inventoryId: GIN, gap: 290, booked: 1210, countedUse: 1500, unitCost: 0.03, costBasis: "last_purchase_price", gapCost: 8.7 });
    expect(gin.byDrink).toEqual([{ cocktailId: NEGRONI, name: "Negroni", qty: 1020.5 }]);
    // Unknown cost is unknown, never 0.
    expect(lime).toMatchObject({ gap: -40, unitCost: null, costBasis: "unknown", gapCost: null });
    expect(rum).toMatchObject({ withheld: "by_the_glass", gap: null, gapCost: null, unitCost: null, byDrink: [] });
  });

  it("prices a by-the-glass bottle gap per bottle, the one unit cost, never per ml", async () => {
    const items = new Map<string, any>([[CAMPARI, { id: CAMPARI, uom: "bottle", last_purchase_price: 24 }]]);
    const bottles = measured(CAMPARI, 1, {
      uom: "bottle", by_the_glass: true, counted_use: 4, sold: 3, voided_back: 0, wasted: 0, comped: 0, booked: 3, by_drink: [],
    });
    const { service, priced } = make({ data: { goods: [bottles, measured(GIN, 290)] }, error: null }, { items, lots: new Map() });
    const [campari, gin] = (await service.read(HOUSE)).goods;
    expect(priced).toEqual([[CAMPARI, GIN]]);
    expect(campari).toMatchObject({ byTheGlass: true, uom: "bottle", countedUse: 4, booked: 3, gap: 1, unitCost: 24, gapCost: 24 });
    expect(gin.byTheGlass).toBe(false);
  });

  it("withholds a by-the-glass good whose book opened no bottle: no figure, no price, never a gap of the whole count", async () => {
    const stray = { ...measured(CAMPARI, 4, { uom: "bottle", by_the_glass: true, counted_use: 4, sold: 0, booked: 0 }), withheld: "no_opens" };
    const { service, priced } = make({ data: { goods: [stray] }, error: null });
    const [g] = (await service.read(HOUSE)).goods;
    expect(priced).toEqual([]);
    expect(g).toMatchObject({ withheld: "no_opens", byTheGlass: true, countedUse: null, booked: null, gap: null, gapCost: null, byDrink: [] });
  });

  it("never asks the cost read when every good is withheld", async () => {
    const { service, priced } = make({ data: { goods: [withheld(RUM, "few_counts")] }, error: null });
    const out = await service.read(HOUSE);
    expect(priced).toEqual([]);
    expect(out.goods[0]).toMatchObject({ withheld: "few_counts", countedUse: null });
  });

  it("drops a figure the database sent beside a reason", async () => {
    const { service } = make({ data: { goods: [{ ...measured(GIN, 290), withheld: "on_a_dish", dishes: 2 }] }, error: null });
    const [g] = (await service.read(HOUSE)).goods;
    expect(g).toMatchObject({ withheld: "on_a_dish", dishes: 2, gap: null, booked: null, since: null, byDrink: [] });
  });

  it.each([
    ["a failed read", { data: null, error: { message: "boom" } }],
    ["a failed read that still carries a list", { data: { goods: [] }, error: { message: "boom" } }],
    ["no goods list", { data: {}, error: null }],
    ["an unknown reason", { data: { goods: [withheld(RUM, "because")] }, error: null }],
  ])("answers %s with a 503 in the house's words", async (_what, rpc) => {
    const { service } = make(rpc as any);
    const err = await service.read(HOUSE).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.message).toBe(POURED_UNREAD);
  });
});

describe("poured vs counted: owner or manager only", () => {
  let app: INestApplication;
  let base: string;
  let reads = 0;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PouredVsCountedController],
      providers: [{ provide: PouredVsCountedService, useValue: { read: async () => (reads++, { goods: [] }) } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          const req = ctx.switchToHttp().getRequest();
          const role = req.headers["x-test-role"];
          if (!role) return false;
          req.user = { userId: `user-${role}`, restaurantId: HOUSE, role };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    base = await app.getUrl();
  });
  afterAll(() => app.close());

  const get = (role: string) =>
    fetch(`${base}/recipes/${HOUSE}/drinks/poured-vs-counted`, { headers: { "x-test-role": role } });

  it("refuses staff with 403 and never reads", async () => {
    reads = 0;
    expect((await get("staff")).status).toBe(403);
    expect(reads).toBe(0);
  });

  it.each(["owner", "manager"])("lets %s read", async (role) => {
    const res = await get(role);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ goods: [] });
  });
});
