import { MenusService } from "./menus.service";
import { MenuGuestLinkService } from "./menu-guest-link.service";
import { addedKeys, menuDiff } from "./menu-diff";

/**
 * r115 menu-g5: the guest's menu tags New a line the current menu added to the one
 * it replaced, for 14 x 24 h of elapsed time after it was made current. The tag is a
 * line flag only: no id, no price, no cost goes with it.
 */

type Row = Record<string, any>;
const DAY = 24 * 60 * 60 * 1000;
const SINCE = "2026-12-01T10:00:00.000Z";
const T0 = Date.parse(SINCE);

const OLD: Row[] = [
  { id: "o1", name: "Mercimek", category: "soup", kitchen_line: true, bottle_price: 8 },
  { id: "o2", name: "Adana", category: "main", kitchen_line: true, bottle_price: 20 },
  { id: "o3", name: "Opus One", producer: "Opus", vintage: 2019, category: "red", kitchen_line: false, bottle_price: 300 },
  { id: "o4", name: "Barolo", producer: "Vietti", vintage: 2018, category: "red", kitchen_line: false, bottle_price: 90 },
];
const CURRENT: Row[] = [
  { id: "n1", name: "Mercimek", category: "soup", kitchen_line: true, bottle_price: 8 },
  { id: "n2", name: "Adana", category: "main", kitchen_line: true, bottle_price: 24 }, // price moved: not new
  { id: "n3", name: "Baklava", category: "dessert", kitchen_line: true, bottle_price: 9 }, // new
  { id: "n4", name: "Opus One", producer: "Opus", vintage: 2019, category: "red", kitchen_line: false, bottle_price: 300 },
  { id: "n5", name: "Barolo Riserva", producer: "Vietti", vintage: 2018, category: "red", kitchen_line: false, bottle_price: 90 }, // renamed: new
];

function menusService(opts: { row?: Row; previous?: string[]; queryError?: boolean; reads?: Record<string, Row[]>; readThrows?: string } = {}) {
  const eqs: Array<[string, unknown]> = [];
  const q: any = {
    select: () => q,
    eq: (c: string, v: unknown) => (eqs.push([c, v]), q),
    then: (res: (v: unknown) => unknown) =>
      res(
        opts.queryError
          ? { data: null, error: { message: "db down" } }
          : { data: (opts.previous ?? ["menu-old"]).map((id) => ({ id })), error: null },
      ),
  };
  const service = new MenusService({ supabase: { from: () => q } } as any, undefined as any, undefined as any, undefined as any, undefined as any);
  const s = service as any;
  const reads: string[] = [];
  jest.spyOn(s, "readVersionRow").mockResolvedValue(opts.row ?? { status: "active", made_current_at: SINCE });
  jest.spyOn(s, "readLines").mockImplementation(async (id: string) => {
    reads.push(id);
    if (opts.readThrows === id) throw new Error("read failed");
    return (opts.reads ?? { "menu-old": OLD, "menu-cur": CURRENT })[id] ?? [];
  });
  return { service, eqs, reads };
}

describe("addedKeys: the lines menuDiff().added lists", () => {
  const asDiff = (rows: Row[]) => rows.map((r) => ({ ...r, kind: r.kitchen_line ? ("kitchen" as const) : ("drink" as const) }) as any);
  it("is exactly what menuDiff lists as added, a rename included", () => {
    const keys = addedKeys(asDiff(OLD), asDiff(CURRENT));
    expect(keys.size).toBe(2);
    expect(menuDiff(asDiff(OLD), asDiff(CURRENT)).added.map((a) => a.name).sort()).toEqual(["Baklava", "Barolo Riserva"]);
  });
  it("a name printed twice is not compared, so never New", () => {
    const twice = [...asDiff(CURRENT), ...asDiff([{ id: "n9", name: "Baklava", category: "dessert", kitchen_line: true, bottle_price: 9 }])];
    expect(addedKeys(asDiff(OLD), twice).size).toBe(1);
  });
});

describe("MenusService.newLinesFor", () => {
  it("lists the ids of the lines the menu added, a renamed line included, and no other", async () => {
    const { service, eqs } = menusService();
    const ids = await service.newLinesFor("rest-1", "menu-cur", new Date(T0 + DAY));
    expect([...ids].sort()).toEqual(["n3", "n5"]);
    expect(eqs).toContainEqual(["retired_at", SINCE]);
    expect(eqs).toContainEqual(["restaurant_id", "rest-1"]);
  });

  it("14 x 24 h is elapsed time: tagged one millisecond before, not at the 14th day", async () => {
    const { service } = menusService();
    expect((await service.newLinesFor("rest-1", "menu-cur", new Date(T0 + 14 * DAY - 1))).size).toBe(2);
    expect((await service.newLinesFor("rest-1", "menu-cur", new Date(T0 + 14 * DAY))).size).toBe(0);
  });

  it("past the 14 days it reads no line of the retired menus (the cost stops)", async () => {
    const { service, reads } = menusService();
    await service.newLinesFor("rest-1", "menu-cur", new Date(T0 + 15 * DAY));
    expect(reads).toEqual([]);
  });

  it("a menu made current again (A, B, A) reads New against B, the menu its choice retired", async () => {
    const A: Row[] = [
      { id: "a1", name: "Mercimek", category: "soup", kitchen_line: true, bottle_price: 8 },
      { id: "a2", name: "Adana", category: "main", kitchen_line: true, bottle_price: 20 },
    ];
    const B: Row[] = [{ id: "b1", name: "Mercimek", category: "soup", kitchen_line: true, bottle_price: 8 }];
    const { service, eqs } = menusService({ previous: ["menu-b"], reads: { "menu-a": A, "menu-b": B } });
    const ids = await service.newLinesFor("rest-1", "menu-a", new Date(T0 + DAY));
    expect([...ids]).toEqual(["a2"]);
    expect(eqs).toContainEqual(["retired_at", SINCE]);
  });

  it("nothing is New when the menu is not the current one, has no choice time, or replaced none", async () => {
    expect((await menusService({ row: { status: "archived", made_current_at: SINCE } }).service.newLinesFor("rest-1", "menu-cur", new Date(T0))).size).toBe(0);
    expect((await menusService({ row: { status: "active", made_current_at: null } }).service.newLinesFor("rest-1", "menu-cur", new Date(T0))).size).toBe(0);
    expect((await menusService({ previous: [] }).service.newLinesFor("rest-1", "menu-cur", new Date(T0))).size).toBe(0);
  });

  it("a failed read throws, never an empty list", async () => {
    await expect(menusService({ queryError: true }).service.newLinesFor("rest-1", "menu-cur", new Date(T0))).rejects.toThrow(/could not be read/);
    await expect(menusService({ readThrows: "menu-old" }).service.newLinesFor("rest-1", "menu-cur", new Date(T0))).rejects.toThrow("read failed");
  });
});

describe("the guest's menu JSON", () => {
  const HOUSE = "aaaaaaaa-0000-4000-8000-000000000001";
  const TOKEN = "A".repeat(42) + "1";
  const item = (over: Row): Row => ({
    id: "x",
    producer: "Vietti",
    review_notes: "cost 41",
    raw_extracted_text: "Barolo;41;supplier X",
    description: null,
    printed_marks: [],
    ...over,
  });

  function guest(opts: { fresh?: () => Promise<Set<string>> } = {}) {
    const tables: Record<string, Row[]> = {
      menu_guest_links: [{ restaurant_id: HOUSE, token: TOKEN, revoked_at: null }],
      restaurants: [{ id: HOUSE, name: "Meyhane A", currency: "TRY" }],
    };
    const db = {
      supabase: {
        from: (t: string) => {
          const q: any = {
            select: () => q,
            eq: () => q,
            maybeSingle: async () => ({ data: (tables[t] ?? [])[0] ?? null, error: null }),
          };
          return q;
        },
      },
    } as any;
    const newLinesFor = jest.fn(opts.fresh ?? (async () => new Set(["line-new"])));
    const menus = {
      getMenu: async () => ({
        menuId: "menu-cur",
        name: "x",
        status: "active",
        items: [
          item({ id: "line-old", name: "Mercimek", category: "Soup", bottle_price: 8 }),
          item({ id: "line-new", name: "Baklava", category: "Soup", bottle_price: 9 }),
        ],
      }),
      planFor: async () => ({ counts: { change: 0, new_wine: 0 }, lines: [] }),
      newLinesFor,
    };
    return { service: new MenuGuestLinkService(db, menus as any), newLinesFor };
  }

  it("tags only the added line, with a flag and nothing else (no id, no cost, no review note)", async () => {
    const { service } = guest();
    const menu = await service.readForGuest(TOKEN);
    const lines = menu.sections.flatMap((s) => s.lines);
    expect(lines.find((l) => l.name === "Baklava")?.isNew).toBe(true);
    expect(lines.find((l) => l.name === "Mercimek")).not.toHaveProperty("isNew");
    const json = JSON.stringify(menu);
    expect(json).not.toMatch(/line-new|line-old|supplier|cost 41|"id"/);
  });

  it("a failed new-tag read tags nothing and the menu is still read", async () => {
    const { service } = guest({ fresh: async () => { throw new Error("db down"); } });
    const menu = await service.readForGuest(TOKEN);
    expect(menu.sections.flatMap((s) => s.lines)).toHaveLength(2);
    expect(JSON.stringify(menu)).not.toContain("isNew");
  });

  it("an anonymous flood costs one new-tag read a minute per current menu", async () => {
    const { service, newLinesFor } = guest();
    for (let i = 0; i < 25; i++) await service.readForGuest(TOKEN);
    expect(newLinesFor).toHaveBeenCalledTimes(1);
  });
});
