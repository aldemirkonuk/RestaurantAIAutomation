import { guestSections } from "./menu-guest-link.service";
import { MenuVersionsController } from "./menus.controller";

/**
 * r112 menu-g1: the guest reply while a line is sold out (kept, soldOut, no
 * prices), and PATCH /menu-versions/:restaurantId/items/:id/sold-out (any
 * member; never another house; the body says true or false).
 */

const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const USER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

describe("the guest link while a line is sold out", () => {
  const now = new Date("2026-12-03T19:00:00Z");
  const rows = [
    { name: "Lamb shank", category: "Mains", bottle_price: 24, sold_out_until: "2026-12-04T02:00:00.000Z" },
    { name: "Pilav", category: "Mains", bottle_price: 9, sold_out_until: "2026-12-03T02:00:00.000Z" },
  ];

  it("keeps the line, sends soldOut and no prices; an ended mark is no mark", () => {
    const [lamb, pilav] = guestSections(rows, true, now)[0].lines;
    expect(lamb).toMatchObject({ name: "Lamb shank", soldOut: true });
    expect(lamb).not.toHaveProperty("prices");
    expect(pilav).not.toHaveProperty("soldOut");
    expect(pilav.prices).toEqual([{ label: null, amount: 9 }]);
  });

  it("says sold out while the menu is updating too", () => {
    const [lamb, pilav] = guestSections(rows, false, now)[0].lines;
    expect(lamb.soldOut).toBe(true);
    expect(pilav).not.toHaveProperty("prices");
  });
});

describe("PATCH /menu-versions/:restaurantId/items/:id/sold-out: any member, never another house", () => {
  const ITEM = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  function controller(role: string | null | Error) {
    const calls: unknown[][] = [];
    const menus = { setSoldOut: async (...a: unknown[]) => (calls.push(a), { ok: true }) };
    const orgs = {
      readRestaurantRole: async () => {
        if (role instanceof Error) throw role;
        return role;
      },
    };
    return { c: new MenuVersionsController(menus as never, orgs as never), calls };
  }

  it("a staff member may mark a line", async () => {
    const { c, calls } = controller("staff");
    await c.soldOut(HOUSE, USER, HOUSE, ITEM, { soldOut: true });
    expect(calls).toEqual([[HOUSE, ITEM, USER, true]]);
  });

  it("no role in the house is a 403, an unreadable role a 503, another house's path a 403, a missing soldOut a 400", async () => {
    await expect(controller(null).c.soldOut(HOUSE, USER, HOUSE, ITEM, { soldOut: true })).rejects.toMatchObject({ status: 403 });
    await expect(controller(new Error("down")).c.soldOut(HOUSE, USER, HOUSE, ITEM, { soldOut: true })).rejects.toMatchObject({ status: 503 });
    const other = controller("owner");
    await expect(other.c.soldOut(HOUSE, USER, OTHER, ITEM, { soldOut: true })).rejects.toMatchObject({ status: 403 });
    await expect(other.c.soldOut(HOUSE, USER, HOUSE, ITEM, { soldOut: "yes" })).rejects.toMatchObject({ status: 400 });
    expect(other.calls).toHaveLength(0);
  });
});
