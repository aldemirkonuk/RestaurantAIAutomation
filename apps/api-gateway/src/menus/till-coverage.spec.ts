import { ForbiddenException } from "@nestjs/common";
import { MenuVersionsController } from "./menus.controller";
import { MenusService } from "./menus.service";
import { OrganizationsService } from "../organizations/organizations.service";
import { mappingKey } from "./till-price-check";
import { COVER_LIST_MAX, tillCoverage, type CoverLineIn } from "./till-coverage";

/**
 * r113 menu-g1 (D1): what the till sells that no current line has, and the
 * current lines the till has not rung. Read-only, an owner's or a manager's.
 */
const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-07T12:00:00.000Z");
const AT = "2026-12-01T20:00:00.000Z";
const OLD = "2026-10-01T10:00:00.000Z";
const SINCE = "2026-11-09T12:00:00.000Z";

const wine = (id: string, name: string, extra: Partial<CoverLineIn> = {}): CoverLineIn => ({ id, name, created_at: OLD, kitchen_line: false, bottle_price: 900, ...extra });
const dish = (id: string, name: string, extra: Partial<CoverLineIn> = {}): CoverLineIn => ({ id, name, created_at: OLD, kitchen_line: true, bottle_price: 20, ...extra });
const ring = (name: string, n: number, extra: Record<string, unknown> = {}, house = HOUSE) =>
  Array.from({ length: n }, (_, i) => ({ id: `${name}-${i}`, restaurant_id: house, source: "square", closed_at: AT, items: [{ name, qty: 1, price: 12, externalItemId: null, ...extra }] }));

function run(lines: CoverLineIn[], checks: unknown[], over: Partial<Parameters<typeof tillCoverage>[0]> = {}) {
  return tillCoverage({ house: HOUSE, lines, checks: checks as never, mappings: new Map(), capped: false, since: SINCE, now: NOW, madeCurrentAt: OLD, ...over });
}

describe("tillCoverage: names the till uses that no current line has", () => {
  it("lists a till name with >= 5 rings that pairs with no line, and not one with 4", () => {
    const out = run([wine("w1", "Barolo")], [...ring("Barolo", 6), ...ring("Lamb shank special", 14), ...ring("Soda", 4)]);
    expect(out.tillOnly).toEqual([{ name: "Lamb shank special", rings: 14 }]);
    expect(out.tillOnlyMore).toBe(0);
  });

  it("leaves out comps, voids and refunds", () => {
    const out = run([], [...ring("Lamb", 4), ...ring("Lamb", 3, { price: 0 }), ...ring("Lamb", 3, { qty: -1 }), ...ring("Lamb", 2, { qty: 0 })]);
    expect(out.tillOnly).toEqual([]);
  });

  it("a till item linked to a line's good is not till-only, whatever its name", () => {
    const mappings = new Map([[mappingKey("square", "x1"), "g1"]]);
    const out = run([wine("w1", "Barolo Riserva", { inventory_item_id: "g1" })], ring("BAROLO GL", 8, { externalItemId: "x1" }), { mappings });
    expect(out.tillOnly).toEqual([]);
    expect(out.notRung).toEqual([]);
  });

  it("an ambiguous name goes to notCompared and is never called missing", () => {
    // Two till items under one name that a current line has: it cannot say which item is the line.
    const twoTillItems = run([wine("w9", "Ayran")], [...ring("Ayran", 3, { externalItemId: "a" }), ...ring("Ayran", 3, { externalItemId: "b" })]);
    expect(twoTillItems.tillOnly).toEqual([]);
    expect(twoTillItems.notCompared).toEqual([{ name: "Ayran", rings: 6 }]);
    const twoLines = run([wine("w1", "House red"), wine("w2", "House red"), wine("w3", "Barolo"), wine("w4", "Chianti")], [...ring("House red", 7), ...ring("Barolo", 1)]);
    expect(twoLines.tillOnly).toEqual([]);
    expect(twoLines.notCompared).toEqual([{ name: "House red", rings: 7 }]);
    // Drinks are judged (Barolo rang), yet neither House red is called not rung: the rings could be either one's.
    expect(twoLines.notRung?.map((l) => l.name)).toEqual(["Chianti"]);
  });

  it("a till name with no current line is tillOnly even when rung under more than one till id", () => {
    const out = run([wine("w1", "Barolo")], [...ring("Efes", 7, { externalItemId: "a" }), ...ring("Efes", 5, { externalItemId: "b" })]);
    expect(out.tillOnly).toEqual([{ name: "Efes", rings: 12 }]);
    expect(out.notCompared).toEqual([]);
  });

  it("keeps the top 10 by rings and counts the rest", () => {
    const checks = Array.from({ length: COVER_LIST_MAX + 3 }, (_, i) => ring(`Special ${String(i).padStart(2, "0")}`, 5 + i)).flat();
    const out = run([], checks);
    expect(out.tillOnly).toHaveLength(COVER_LIST_MAX);
    expect(out.tillOnly[0]).toEqual({ name: "Special 12", rings: 17 });
    expect(out.tillOnlyMore).toBe(3);
  });

  it("refilters every check by the house: another house's rows are never counted", () => {
    const out = run([wine("w1", "Barolo"), wine("w2", "Chianti")], [...ring("Chianti", 2), ...ring("Lamb", 9, {}, OTHER), ...ring("Barolo", 9, {}, OTHER)]);
    expect(out.tillOnly).toEqual([]);
    expect(out.checksRead).toBe(2);
    expect(out.notRung).toEqual([{ menuItemId: "w1", name: "Barolo", kind: "drink" }]);
  });
});

describe("tillCoverage: current lines the till has not rung", () => {
  it("lists a line with no paired ring when the till rang its kind", () => {
    const out = run([wine("w1", "Barolo"), wine("w2", "Chianti")], ring("Barolo", 1));
    expect(out.notRung).toEqual([{ menuItemId: "w2", name: "Chianti", kind: "drink" }]);
    expect(out.judgedKinds).toEqual(["drink"]);
  });

  it("a drinks-only till never calls a dish not rung", () => {
    const out = run([wine("w1", "Barolo"), wine("w2", "Chianti"), dish("d1", "Adana"), dish("d2", "Baklava")], ring("Barolo", 3));
    expect(out.notRung).toEqual([{ menuItemId: "w2", name: "Chianti", kind: "drink" }]);
    expect(out.judgedKinds).toEqual(["drink"]);
    expect(out.unjudgedKinds).toEqual(["kitchen"]);
  });

  it("a capped read lists no line as not rung, and says why", () => {
    const out = run([wine("w1", "Barolo"), wine("w2", "Chianti")], ring("Barolo", 2), { capped: true });
    expect(out.notRung).toBeNull();
    expect(out.notRungWhy).toBe("The read stopped at the latest 2 checks, so a line that rang before them could be missed: no line is called not rung.");
    expect(out.said).toBe("read the latest 2 checks");
  });

  it("a line on the menu 13 days is not judged; 15 days is", () => {
    const d13 = new Date(NOW.getTime() - 13 * 86_400_000).toISOString();
    const d15 = new Date(NOW.getTime() - 15 * 86_400_000).toISOString();
    const lines = [wine("w1", "Barolo"), wine("w2", "Chianti", { created_at: d13 }), wine("w3", "Rioja", { created_at: d15 })];
    expect(run(lines, ring("Barolo", 1)).notRung?.map((l) => l.name)).toEqual(["Rioja"]);
  });

  it("a menu made current 13 days ago judges no line, however old the lines; an unknown age is not judged", () => {
    const d13 = new Date(NOW.getTime() - 13 * 86_400_000).toISOString();
    const lines = [wine("w1", "Barolo"), wine("w2", "Chianti")];
    expect(run(lines, ring("Barolo", 1), { madeCurrentAt: d13 }).notRung).toEqual([]);
    expect(run(lines, ring("Barolo", 1), { madeCurrentAt: null }).notRung).toEqual([]);
    expect(run([wine("w1", "Barolo"), wine("w2", "Chianti", { created_at: null })], ring("Barolo", 1)).notRung).toEqual([]);
  });
});

function orgs(role: string | null) {
  const organizations = new OrganizationsService({} as never);
  jest.spyOn(organizations, "resolveRestaurantRole").mockResolvedValue(role);
  return organizations;
}

describe("GET /menu-versions/:restaurantId/till-coverage is an owner's or a manager's", () => {
  const reply = { menuId: "m1" };
  const make = (role: string | null) => {
    const cover = jest.fn(async () => reply);
    return { c: new MenuVersionsController({ tillCoverage: cover } as any, orgs(role)), cover };
  };

  it.each(["owner", "manager"])("a %s is answered", async (role) => {
    const { c, cover } = make(role);
    expect(await c.tillCoverage(HOUSE, "u-1", HOUSE)).toBe(reply);
    expect(cover).toHaveBeenCalledWith(HOUSE);
  });

  it.each(["staff", null])("%s is refused in words and nothing is read", async (role) => {
    const { c, cover } = make(role as string | null);
    const err = await c.tillCoverage(HOUSE, "u-1", HOUSE).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe("Only managers and owners can read what the till rang");
    expect(cover).not.toHaveBeenCalled();
  });

  it("another house's path is refused before any read", async () => {
    const { c, cover } = make("owner");
    await expect(c.tillCoverage(HOUSE, "u-1", OTHER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(cover).not.toHaveBeenCalled();
  });
});

describe("MenusService.tillCoverage", () => {
  function setup(madeCurrentAt: string | null = OLD, over: { createdAt?: string; items?: CoverLineIn[]; checks?: unknown[] } = {}) {
    const reads: string[] = [];
    const ranges: Array<[number, number]> = [];
    const gtes: string[] = [];
    const checks = over.checks ?? ring("Lamb shank special", 6);
    const from = (table: string) => {
      reads.push(table);
      const q: any = {
        select: () => q,
        eq: () => q,
        gte: (_c: string, v: string) => (gtes.push(v), q),
        order: () => q,
        range: (a: number, b: number) => (ranges.push([a, b]), q),
        maybeSingle: async () => ({ data: table === "restaurants" ? { timezone: "Europe/Istanbul" } : { made_current_at: madeCurrentAt, created_at: over.createdAt ?? OLD }, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: table === "pos_checks" ? checks : [], error: null }).then(res),
      };
      return q;
    };
    const svc = new MenusService({ supabase: { from } } as any, undefined as any, undefined as any, undefined as any);
    jest.spyOn(svc, "getMenu").mockImplementation(async () => ({ menuId: "m1", items: over.items ?? [wine("w1", "Barolo")] }) as never);
    return { svc, reads, ranges, gtes };
  }

  it("reads 28 days in 1000-row pages, says the house clock, and caches the till for 10 minutes", async () => {
    const { svc, reads, ranges, gtes } = setup();
    const out = await svc.tillCoverage(HOUSE, NOW);
    expect(out.tillOnly).toEqual([{ name: "Lamb shank special", rings: 6 }]);
    expect(out.timezone).toBe("Europe/Istanbul");
    expect(gtes[0]).toBe(SINCE);
    expect(ranges[0]).toEqual([0, 999]);
    await svc.tillCoverage(HOUSE, new Date(NOW.getTime() + 9 * 60_000));
    expect(reads.filter((t) => t === "pos_checks")).toHaveLength(1);
    await svc.tillCoverage(HOUSE, new Date(NOW.getTime() + 10 * 60_000));
    expect(reads.filter((t) => t === "pos_checks")).toHaveLength(2);
  });

  it("a menu with no made_current_at (current before ADR 0193) is judged from its created_at, not skipped", async () => {
    const items = [wine("w1", "Barolo"), wine("w2", "Chianti")];
    const { svc } = setup(null, { items, checks: ring("Barolo", 6) });
    const out = await svc.tillCoverage(HOUSE, NOW);
    expect(out.notRung?.map((l) => l.name)).toEqual(["Chianti"]);
    expect(out.judgedLines).toBe(2);
    expect(out.unknownAge).toBe(0);
  });

  it("a menu whose start is wholly unknown says no line could be judged", async () => {
    const lines = [wine("w1", "Barolo"), wine("w2", "Chianti")];
    const out = run(lines, ring("Barolo", 6), { madeCurrentAt: null });
    expect(out.notRung).toEqual([]);
    expect(out.judgedLines).toBe(0);
    expect(out.unknownAge).toBe(2);
  });

  it("writes nothing", async () => {
    const { svc, reads } = setup();
    await svc.tillCoverage(HOUSE, NOW);
    expect([...new Set(reads)].sort()).toEqual(["pos_checks", "pos_item_mappings", "restaurant_menus", "restaurants"]);
  });
});
