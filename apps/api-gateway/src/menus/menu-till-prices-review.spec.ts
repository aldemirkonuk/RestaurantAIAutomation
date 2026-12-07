import { ForbiddenException } from "@nestjs/common";
import { MenuVersionsController } from "./menus.controller";
import { MenusService } from "./menus.service";
import { OrganizationsService } from "../organizations/organizations.service";
import { tillPrices } from "./till-price-check";

/**
 * r112 review of menu-g3 (the till's price beside the menu's):
 * - what the till rang is the house's SALES (pos_checks.* in ROLE_POLICY) and
 *   staff do not see sales, so the route is an owner's or a manager's;
 * - the menu is never cached: a price saved a moment ago is compared as it is;
 * - a house whose money has no two minor digits is told why, not shown a
 *   number scaled from a feed that divides every amount by 100.
 */
const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER_HOUSE = "22222222-2222-4222-8222-222222222222";
const AT = "2026-12-01T20:00:00.000Z";
const NOW = new Date("2026-12-03T12:00:00.000Z");

function orgs(role: string | null) {
  const organizations = new OrganizationsService({} as never);
  jest.spyOn(organizations, "resolveRestaurantRole").mockResolvedValue(role);
  return organizations;
}

describe("GET /menu-versions/:restaurantId/till-prices is an owner's or a manager's", () => {
  const reply = { menuId: "m1", currency: "TRY", exponent: 2, since: AT, checksRead: 14, said: null, reason: null, lines: [] };
  const make = (role: string | null) => {
    const till = jest.fn(async () => reply);
    return { c: new MenuVersionsController({ tillPrices: till } as any, orgs(role)), till };
  };

  it.each(["owner", "manager"])("a %s is answered", async (role) => {
    const { c, till } = make(role);
    expect(await c.tillPrices(HOUSE, "u-1", HOUSE)).toBe(reply);
    expect(till).toHaveBeenCalledWith(HOUSE);
  });

  it.each(["staff", null])("%s is refused in words and nothing is read", async (role) => {
    const { c, till } = make(role as string | null);
    const err = await c.tillPrices(HOUSE, "u-1", HOUSE).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe("Only managers and owners can read what the till rang");
    expect(till).not.toHaveBeenCalled();
  });
});

describe("MenusService.tillPrices: the till's reads are cached, the menu is not", () => {
  function setup(zone: string | null = "Europe/Istanbul") {
    const reads: string[] = [];
    const checks = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, restaurant_id: HOUSE, source: "square", voided: false, closed_at: AT, items: [{ name: "Kuzu incik", qty: 1, price: 220, externalItemId: null }] }));
    const from = (table: string) => {
      reads.push(table);
      const q: any = {
        select: () => q,
        eq: () => q,
        gte: () => q,
        order: () => q,
        range: () => q,
        maybeSingle: async () => ({ data: { currency: "TRY", timezone: zone }, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: table === "pos_checks" ? checks : [], error: null }).then(res),
      };
      return q;
    };
    const svc = new MenusService({ supabase: { from } } as any, undefined as any, undefined as any, undefined as any);
    let bottle: number | string = 210;
    jest.spyOn(svc, "getMenu").mockImplementation(async () => ({ menuId: "m1", items: [{ id: "i1", name: "Kuzu incik", bottle_price: bottle }] }) as never);
    return { svc, reads, setBottle: (v: number | string) => (bottle = v) };
  }

  it("a price saved between two calls is compared as it now is, with the till read once", async () => {
    const { svc, reads, setBottle } = setup();
    const before = await svc.tillPrices(HOUSE, NOW);
    expect(before.lines).toMatchObject([{ menuMinor: 21000, tillMinor: 22000 }]);
    setBottle(220); // the owner saved the till's price
    const after = await svc.tillPrices(HOUSE, new Date(NOW.getTime() + 60_000));
    expect(after.lines).toEqual([]);
    expect(reads.filter((t) => t === "pos_checks")).toHaveLength(1);
  });

  it("the till is read again after the ten minutes", async () => {
    const { svc, reads } = setup();
    await svc.tillPrices(HOUSE, NOW);
    await svc.tillPrices(HOUSE, new Date(NOW.getTime() + 11 * 60_000));
    expect(reads.filter((t) => t === "pos_checks")).toHaveLength(2);
  });

  it("r113: one minute short of ten is still the kept read; ten minutes on is a new one", async () => {
    const { svc, reads } = setup();
    await svc.tillPrices(HOUSE, NOW);
    await svc.tillPrices(HOUSE, new Date(NOW.getTime() + 9 * 60_000 + 59_000));
    expect(reads.filter((t) => t === "pos_checks")).toHaveLength(1);
    await svc.tillPrices(HOUSE, new Date(NOW.getTime() + 10 * 60_000));
    expect(reads.filter((t) => t === "pos_checks")).toHaveLength(2);
  });

  it("r113: the kept read is one house's: another house inside the ten minutes reads its own till", async () => {
    const { svc, reads } = setup();
    await svc.tillPrices(HOUSE, NOW);
    await svc.tillPrices(OTHER_HOUSE, new Date(NOW.getTime() + 60_000));
    expect(reads.filter((t) => t === "pos_checks")).toHaveLength(2);
  });

  it("r113: the reply carries the house's zone, so 'since' is said on the house's day; a missing zone is said", async () => {
    expect(await setup().svc.tillPrices(HOUSE, NOW)).toMatchObject({ timezone: "Europe/Istanbul", timezoneReason: null });
    expect(await setup(null).svc.tillPrices(HOUSE, NOW)).toMatchObject({ timezone: null, timezoneReason: "the house has no time zone set" });
  });
});

describe("tillPrices: a money without two minor digits is told why", () => {
  it.each([["JPY", "no"], ["KWD", "3"]])("%s says its reason, reads nothing and lists nothing", async (currency, digits) => {
    const from = jest.fn();
    const out = await tillPrices({ from } as never, { house: HOUSE, lines: [{ id: "i1", name: "Kuzu incik", bottle_price: 1200 }], currency }, NOW);
    expect(from).not.toHaveBeenCalled();
    expect(out.lines).toEqual([]);
    expect(out.reason).toContain(`${currency} has ${digits} minor digit`);
  });
});
