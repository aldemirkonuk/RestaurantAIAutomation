import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { HEADERS_METADATA, MODULE_METADATA } from "@nestjs/common/constants";
import { MenuGuestLinkService, NOT_AVAILABLE, guestSections, newGuestToken } from "./menu-guest-link.service";
import { newKeys } from "./menu-diff";
import { MenuGuestLinkController, PublicMenuController } from "./menu-guest-link.controller";
import { MenusController } from "./menus.controller";
import { MenusModule } from "./menus.module";

type Row = Record<string, any>;

/** A small PostgREST stand-in: eq / is filters, maybeSingle, single, upsert on restaurant_id, update. */
function fakeDb(tables: Record<string, Row[]>) {
  function from(table: string) {
    const rows = () => (tables[table] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let op: { kind: "select" } | { kind: "update"; patch: Row } | { kind: "upsert"; row: Row } = { kind: "select" };
    const run = () => {
      if (op.kind === "upsert") {
        const at = rows().findIndex((r) => r.restaurant_id === (op as any).row.restaurant_id);
        if (at >= 0) rows()[at] = { ...rows()[at], ...(op as any).row };
        else rows().push({ ...(op as any).row });
        return rows().filter((r) => r.restaurant_id === (op as any).row.restaurant_id);
      }
      const hit = rows().filter((r) => filters.every((f) => f(r)));
      if (op.kind === "update") for (const r of hit) Object.assign(r, op.patch);
      return hit;
    };
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
      update: (patch: Row) => ((op = { kind: "update", patch }), q),
      upsert: (row: Row) => ((op = { kind: "upsert", row }), q),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (res: any, rej: any) => Promise.resolve({ data: run(), error: null }).then(res, rej),
    };
    return q;
  }
  return { supabase: { from } } as any;
}

const HOUSE_A = "aaaaaaaa-0000-4000-8000-000000000001";
const HOUSE_B = "bbbbbbbb-0000-4000-8000-000000000002";
const TOKEN_A = "A".repeat(42) + "1";
const TOKEN_B = "B".repeat(42) + "2";

/** A current-menu line as readLines returns it: everything a guest must NOT see is on it. */
const line = (over: Row): Row => ({
  id: "line-id",
  menu_id: "menu-a",
  restaurant_id: HOUSE_A,
  wine_library_id: "mw-1",
  inventory_item_id: "inv-1",
  producer: "Vietti",
  review_notes: "cost 41",
  price_flag: "blank_kept_last_known",
  price_flag_note: "house had 70",
  raw_extracted_text: "Barolo;41;supplier X",
  raw_line_withheld: true,
  kitchen_line: false,
  created_at: "2026-11-01T00:00:00Z",
  description: null,
  printed_marks: [],
  printed_sizes: null,
  ...over,
});

const heldKind = (menuPrice: number, lockedPrice: number) => ({
  result: "held_by_lock",
  menuPrice,
  lock: { lockId: "l-1", lockedPrice, lockedBy: { userId: "u-1", name: null }, lockedAt: "2026-12-01T00:00:00Z" },
});

function setup(opts: { toCarry?: number; planThrows?: boolean; noMenu?: boolean; planLines?: Row[]; getMenuThrows?: boolean; changes?: Row | Error } = {}) {
  const tables: Record<string, Row[]> = {
    menu_guest_links: [
      { restaurant_id: HOUSE_A, token: TOKEN_A, revoked_at: null, created_at: "2026-12-01T00:00:00Z", created_by: "u-1" },
      { restaurant_id: HOUSE_B, token: TOKEN_B, revoked_at: null, created_at: "2026-12-01T00:00:00Z", created_by: "u-9" },
    ],
    restaurants: [
      { id: HOUSE_A, name: "Meyhane A", currency: "TRY", slug: "a" },
      { id: HOUSE_B, name: "House B", currency: "EUR", slug: "b" },
    ],
  };
  const menusRead: string[] = [];
  const planCalls: string[] = [];
  const changesCalls: Array<[string, string]> = [];
  const menus = {
    changesFor: async (house: string, menuId: string) => {
      changesCalls.push([house, menuId]);
      if (opts.changes instanceof Error) throw opts.changes;
      return opts.changes ?? { since: null, diff: null };
    },
    getMenu: async (house: string) => {
      menusRead.push(house);
      if (opts.getMenuThrows) throw new Error("JSON object requested, multiple (or no) rows returned");
      if (opts.noMenu) return { menuId: null, name: null, status: null, items: [] };
      const items =
        house === HOUSE_A
          ? [
              line({ name: "Mercimek çorbası", printed_name_alt: "Lentil soup", category: "Çorbalar", bottle_price: 180, kitchen_line: true, description: "Lentil soup", printed_marks: ["V"] }),
              line({ id: "line-barolo", name: "Barolo", category: "Kırmızı", bottle_price: "90.00", by_glass_price: 18 }),
            ]
          : [line({ name: "Secret of B", category: "Red", bottle_price: 1 })];
      return { menuId: `menu-${house}`, name: "x", status: "active", items, rawLineWithheld: true };
    },
    planFor: async (_house: string, menuId: string) => {
      planCalls.push(menuId);
      if (opts.planThrows) throw new Error("locks unreadable");
      return { counts: { change: opts.toCarry ?? 0, new_wine: 0 }, lines: opts.planLines ?? [] };
    },
  };
  const service = new MenuGuestLinkService(fakeDb(tables), menus as any);
  return { tables, service, menusRead, planCalls, changesCalls };
}

/** Every key path in a value, arrays folded to []. */
function keyPaths(v: unknown, at = ""): string[] {
  if (Array.isArray(v)) return [...new Set(v.flatMap((x) => keyPaths(x, `${at}[]`)))];
  if (v && typeof v === "object") {
    return Object.entries(v as Row).flatMap(([k, x]) => [`${at}.${k}`, ...keyPaths(x, `${at}.${k}`)]);
  }
  return [];
}

describe("the guest menu link (r111 menu-g1)", () => {
  it("another house's token never reads this house: the house comes only from the link row", async () => {
    const { service, menusRead } = setup();
    const b = await service.readForGuest(TOKEN_B);
    expect(menusRead).toEqual([HOUSE_B]);
    expect(b.house.name).toBe("House B");
    expect(JSON.stringify(b)).not.toContain("Mercimek");
    const a = await service.readForGuest(TOKEN_A);
    expect(menusRead).toEqual([HOUSE_B, HOUSE_A]);
    expect(JSON.stringify(a)).not.toContain("Secret of B");
  });

  it("a revoked token, an unknown token and a malformed token all answer the same 404", async () => {
    const { service, tables, menusRead } = setup();
    tables.menu_guest_links[0].revoked_at = "2026-12-02T00:00:00Z";
    for (const t of [TOKEN_A, "C".repeat(43), "short", `${HOUSE_A}`]) {
      const err: any = await service.readForGuest(t).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toBe(NOT_AVAILABLE);
    }
    expect(menusRead).toEqual([]);
  });

  it("no current menu answers the same 404", async () => {
    const err: any = await setup({ noMenu: true }).service.readForGuest(TOKEN_A).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toBe(NOT_AVAILABLE);
  });

  it("the response keys are exactly the guest allow-list", async () => {
    const r = await setup().service.readForGuest(TOKEN_A);
    expect(keyPaths(r).sort()).toEqual(
      [
        ".state",
        ".house",
        ".house.name",
        ".currency",
        ".sections",
        ".sections[].heading",
        ".sections[].lines",
        ".sections[].lines[].name",
        ".sections[].lines[].nameAlt",
        ".sections[].lines[].description",
        ".sections[].lines[].marks",
        ".sections[].lines[].prices",
        ".sections[].lines[].prices[].label",
        ".sections[].lines[].prices[].amount",
      ].sort(),
    );
    const said = JSON.stringify(r);
    for (const secret of ["cost 41", "supplier X", "inv-1", "mw-1", "line-id", "Vietti", HOUSE_A, "u-1", "house had 70"]) {
      expect(said).not.toContain(secret);
    }
    expect(r).toEqual({
      state: "ready",
      house: { name: "Meyhane A" },
      currency: "TRY",
      sections: [
        { heading: "Çorbalar", lines: [{ name: "Mercimek çorbası", nameAlt: "Lentil soup", description: "Lentil soup", marks: ["V"], prices: [{ label: null, amount: 180 }] }] },
        {
          heading: "Kırmızı",
          lines: [{ name: "Barolo", nameAlt: null, description: null, marks: [], prices: [{ label: "Glass", amount: 18 }, { label: "Bottle", amount: 90 }] }],
        },
      ],
    });
  });

  it("r111 menu-g3: a line's second printed name reaches the guest, never one that is the name again or over 200", () => {
    const rows = [
      { name: "Mercimek çorbası", printed_name_alt: " Lentil  soup ", category: "Çorbalar" },
      { name: "Rakı", printed_name_alt: "RAKI", category: "Çorbalar" },
      { name: "Ayran", printed_name_alt: "x".repeat(201), category: "Çorbalar" },
      { name: "Su", category: "Çorbalar" },
    ];
    expect(guestSections(rows, false)[0].lines.map((l) => l.nameAlt)).toEqual(["Lentil soup", null, null, null]);
  });

  it("while prices are still to carry, the state is 'updating' and no line carries a price", async () => {
    for (const opts of [{ toCarry: 2 }, { planThrows: true }]) {
      const r = await setup(opts).service.readForGuest(TOKEN_A);
      expect(r.state).toBe("updating");
      expect(keyPaths(r).some((k) => k.includes("prices"))).toBe(false);
      expect(JSON.stringify(r)).not.toMatch(/180|90|18/);
    }
  });

  it("a price a lock holds is the till's: a guest sees the locked price, never the menu's (ADR 0403 item 5)", async () => {
    const planLines = [
      { menuItemId: "line-barolo", bottle: heldKind(90, 100), glass: { result: "unchanged", menuPrice: 18, lock: null } },
      { menuItemId: "line-id", bottle: { result: "unchanged", menuPrice: 180, lock: null }, glass: { result: "unchanged", menuPrice: null, lock: null } },
    ];
    const r = await setup({ planLines }).service.readForGuest(TOKEN_A);
    expect(r.state).toBe("ready");
    const barolo = r.sections.flatMap((s) => s.lines).find((l) => l.name === "Barolo");
    expect(barolo?.prices).toEqual([{ label: "Glass", amount: 18 }, { label: "Bottle", amount: 100 }]);
    expect(JSON.stringify(r)).not.toContain("90");
    // A lock that holds the very price the menu carries changes nothing.
    const same = await setup({ planLines: [{ menuItemId: "line-barolo", bottle: heldKind(90, 90), glass: { result: "unchanged", menuPrice: 18, lock: null } }] }).service.readForGuest(TOKEN_A);
    expect(same.sections.flatMap((s) => s.lines).find((l) => l.name === "Barolo")?.prices).toEqual([{ label: "Glass", amount: 18 }, { label: "Bottle", amount: 90 }]);
  });

  it("a house with two active menus answers the one 404 sentence, never the database's message", async () => {
    const err: any = await setup({ getMenuThrows: true }).service.readForGuest(TOKEN_A).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toBe(NOT_AVAILABLE);
  });

  it("the carry check is kept 60 s per current menu: a flood of scans reads the plan once", async () => {
    const { service, planCalls } = setup();
    const now = jest.spyOn(Date, "now");
    now.mockReturnValue(1_000_000);
    for (let i = 0; i < 25; i++) await service.readForGuest(TOKEN_A);
    expect(planCalls).toEqual(["menu-" + HOUSE_A]);
    now.mockReturnValue(1_000_000 + 61_000);
    await service.readForGuest(TOKEN_A);
    expect(planCalls).toHaveLength(2);
    now.mockRestore();
  });

  it("a new link replaces the old token at once; turning it off stops it", async () => {
    const { service } = setup();
    const made = await service.renew(HOUSE_A, "u-2");
    expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(made.token).not.toBe(TOKEN_A);
    expect((await service.readForGuest(TOKEN_A).catch((e) => e)).message).toBe(NOT_AVAILABLE);
    expect((await service.readForGuest(made.token)).state).toBe("ready");
    const off = await service.revoke(HOUSE_A);
    expect(off?.revokedAt).toBeTruthy();
    expect((await service.readForGuest(made.token).catch((e) => e)).message).toBe(NOT_AVAILABLE);
  });

  it("tokens are 32 random bytes in base64url", () => {
    const seen = new Set(Array.from({ length: 50 }, () => newGuestToken()));
    expect(seen.size).toBe(50);
    for (const t of seen) expect(Buffer.from(t, "base64url")).toHaveLength(32);
  });

  it("staff are refused every owner route; the public route needs no house", async () => {
    const links = { get: jest.fn(), renew: jest.fn(), revoke: jest.fn() };
    const organizations = {
      assertCanManageRestaurant: jest.fn(async () => {
        throw new ForbiddenException("Only an owner or a manager can do that.");
      }),
    };
    const c = new MenuGuestLinkController(links as any, organizations as any);
    for (const call of [() => c.get(HOUSE_A, "staff"), () => c.renew(HOUSE_A, "staff"), () => c.revoke(HOUSE_A, "staff")]) {
      expect(await call().catch((e) => e)).toBeInstanceOf(ForbiddenException);
    }
    expect([links.get, links.renew, links.revoke].every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(PublicMenuController.prototype.read.length).toBe(1);
  });

  it("the guest-link routes are registered before GET /menus/:restaurantId", () => {
    const list = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, MenusModule) as unknown[];
    expect(list.indexOf(MenuGuestLinkController)).toBeLessThan(list.indexOf(MenusController));
    expect(list).toContain(PublicMenuController);
  });

  it("the guest reply is never cached, so a turned-off or replaced link stops at once (ADR 0403 item 2)", () => {
    // `public, max-age=60` let a browser or any shared cache keep serving a
    // revoked link's menu for up to a minute.
    const headers = Reflect.getMetadata(HEADERS_METADATA, PublicMenuController.prototype.read) as Array<{ name: string; value: string }>;
    const cache = headers.filter((h) => h.name.toLowerCase() === "cache-control");
    expect(cache).toEqual([{ name: "Cache-Control", value: "no-store" }]);
  });
});

describe("the guest menu tags what the menu added as New (r115 menu-r115-g5)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  const added = (...names: Array<[string, string]>) => ({
    since: "",
    diff: { changed: [], gone: [], notCompared: [], added: names.map(([name, section]) => ({ name, section })) },
  });
  const newOnes = (r: any) => r.sections.flatMap((s: any) => s.lines).filter((l: any) => l.isNew).map((l: any) => l.name);

  it("tags an added line at day 13 and not at day 15", async () => {
    const day13 = await setup({ changes: { ...added(["Barolo", "Kırmızı"]), since: ago(13) } }).service.readForGuest(TOKEN_A);
    expect(newOnes(day13)).toEqual(["Barolo"]);
    const day15 = await setup({ changes: { ...added(["Barolo", "Kırmızı"]), since: ago(15) } }).service.readForGuest(TOKEN_A);
    expect(newOnes(day15)).toEqual([]);
    expect(JSON.stringify(day15)).not.toContain("isNew");
  });

  it("matches on the folded name and section, and tags nothing else", async () => {
    const r = await setup({ changes: { ...added(["BAROLO", "kırmızı"]), since: ago(1) } }).service.readForGuest(TOKEN_A);
    expect(newOnes(r)).toEqual(["Barolo"]);
  });

  it("tags nothing on a first menu (no diff)", async () => {
    const r = await setup({ changes: { since: ago(1), diff: null } }).service.readForGuest(TOKEN_A);
    expect(newOnes(r)).toEqual([]);
  });

  it("never tags a line the menu holds twice", async () => {
    const twice = { since: ago(1), diff: { changed: [], gone: [], added: [], notCompared: [{ name: "Barolo", section: "Kırmızı", why: "twice" }] } };
    expect(newOnes(await setup({ changes: twice }).service.readForGuest(TOKEN_A))).toEqual([]);
  });

  it("tags nothing when an old line shares the new one's name and section", () => {
    const rows = [{ name: "Barolo", category: "Kırmızı" }, { name: "Barolo", category: "Kırmızı" }];
    expect([...newKeys([{ name: "Barolo", section: "Kırmızı" }], rows)]).toEqual([]);
    expect(newKeys([{ name: "Barolo", section: "Kırmızı" }, { name: "Barolo", section: "Kırmızı" }], rows).size).toBe(1);
  });

  it("still serves the menu, untagged, when the history cannot be read", async () => {
    const { service } = setup({ changes: new Error("db down") });
    const r = await service.readForGuest(TOKEN_A);
    expect(r.state).toBe("ready");
    expect(r.sections.flatMap((s) => s.lines)).toHaveLength(2);
    expect(newOnes(r)).toEqual([]);
  });

  it("reads only the link's own house's history", async () => {
    const a = setup({ changes: { ...added(["Barolo", "Kırmızı"]), since: ago(1) } });
    await a.service.readForGuest(TOKEN_A);
    expect(a.changesCalls).toEqual([[HOUSE_A, `menu-${HOUSE_A}`]]);
    const b = setup({ changes: { ...added(["Barolo", "Kırmızı"]), since: ago(1) } });
    const r = await b.service.readForGuest(TOKEN_B);
    expect(b.changesCalls).toEqual([[HOUSE_B, `menu-${HOUSE_B}`]]);
    expect(newOnes(r)).toEqual([]);
  });
});
