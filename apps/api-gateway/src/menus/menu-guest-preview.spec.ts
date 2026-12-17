import { NotFoundException } from "@nestjs/common";
import { GUARDS_METADATA, MODULE_METADATA } from "@nestjs/common/constants";
import { MenuGuestLinkService, heldFromPlan } from "./menu-guest-link.service";
import { MenuGuestPreviewController } from "./menu-guest-link.controller";
import { MenuVersionsController } from "./menus.controller";
import { MenusModule } from "./menus.module";
import { RATE_LIMIT_KEY } from "../common/rate-limit/rate-limit.guard";

/**
 * r115 menu-g2: "See it as guests will" for a kept menu that is not current
 * yet. The preview reads the menu with the JWT house, applies the live read's
 * held-lock rule, says state "ready", and changes nothing.
 */
type Row = Record<string, any>;

const HOUSE_A = "aaaaaaaa-0000-4000-8000-000000000001";
const HOUSE_B = "bbbbbbbb-0000-4000-8000-000000000002";
const TOKEN_A = "A".repeat(42) + "1";
const MENU_NEW = "11111111-0000-4000-8000-000000000001";

function fakeDb(tables: Record<string, Row[]>, writes: string[]) {
  function from(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    const run = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
      update: () => (writes.push(`update ${table}`), q),
      upsert: () => (writes.push(`upsert ${table}`), q),
      insert: () => (writes.push(`insert ${table}`), q),
      delete: () => (writes.push(`delete ${table}`), q),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (res: any, rej: any) => Promise.resolve({ data: run(), error: null }).then(res, rej),
    };
    return q;
  }
  return { supabase: { from, rpc: async () => (writes.push("rpc"), { data: null, error: null }) } } as any;
}

/** A kept line as readLines returns it: everything a guest must NOT see is on it. */
const line = (over: Row): Row => ({
  id: "line-id",
  menu_id: MENU_NEW,
  restaurant_id: HOUSE_A,
  status: "active",
  inventory_item_id: "inv-1",
  producer: "Vietti",
  review_notes: "cost 41",
  raw_extracted_text: "Barolo;41;supplier X",
  kitchen_line: false,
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

function setup(opts: { planLines?: Row[]; toCarry?: number; items?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    menu_guest_links: [{ restaurant_id: HOUSE_A, token: TOKEN_A, revoked_at: null, created_at: "2026-12-01T00:00:00Z", created_by: "u-1" }],
    restaurants: [
      { id: HOUSE_A, name: "Meyhane A", currency: "TRY" },
      { id: HOUSE_B, name: "House B", currency: "EUR" },
    ],
  };
  const writes: string[] = [];
  const versionCalls: Array<[string, string, unknown]> = [];
  const planCalls: Array<[string, string]> = [];
  const menus = {
    // The kept menu belongs to HOUSE_A only: getVersion reads it with the caller's house (readVersionRow's 404).
    getVersion: async (house: string, menuId: string, view: unknown) => {
      versionCalls.push([house, menuId, view]);
      if (house !== HOUSE_A || menuId !== MENU_NEW) throw new NotFoundException("No menu of this restaurant by that id.");
      return {
        version: { menuId, status: "kept" },
        items: opts.items ?? [
          line({ id: "line-barolo", name: "Barolo", category: "Kırmızı", bottle_price: "90.00", by_glass_price: 18 }),
          line({ id: "line-soup", name: "Mercimek çorbası", category: "Çorbalar", bottle_price: 180, kitchen_line: true }),
        ],
        namesReadable: true,
        namesReason: null,
        rawLineWithheld: true,
      };
    },
    getMenu: async () => ({
      menuId: "menu-current",
      name: "x",
      status: "active",
      items: [line({ id: "line-old", menu_id: "menu-current", name: "Old Barolo", category: "Kırmızı", bottle_price: 70 })],
    }),
    planFor: async (house: string, menuId: string) => {
      planCalls.push([house, menuId]);
      return { counts: { change: opts.toCarry ?? 0, new_wine: 0 }, lines: opts.planLines ?? [] };
    },
  };
  const service = new MenuGuestLinkService(fakeDb(tables, writes), menus as any);
  return { tables, writes, service, versionCalls, planCalls };
}

const names = (r: { sections: Array<{ lines: Array<{ name: string }> }> }) => r.sections.flatMap((s) => s.lines.map((l) => l.name));

describe("the guest preview of a kept menu (r115 menu-g2)", () => {
  it("reads the menu with the caller's house and no raw line; another house's menu is the 404", async () => {
    const { service, versionCalls, planCalls } = setup();
    await service.previewFor(HOUSE_A, MENU_NEW);
    expect(versionCalls).toEqual([[HOUSE_A, MENU_NEW, { rawLine: false }]]);
    expect(planCalls).toEqual([[HOUSE_A, MENU_NEW]]);
    const err = await service.previewFor(HOUSE_B, MENU_NEW).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
  });

  it("says state 'ready' with prices, even while this menu has prices still to carry", async () => {
    const r = await setup({ toCarry: 3 }).service.previewFor(HOUSE_A, MENU_NEW);
    expect(r.state).toBe("ready");
    expect(r.house).toEqual({ name: "Meyhane A" });
    expect(r.currency).toBe("TRY");
    const barolo = r.sections.flatMap((s) => s.lines).find((l) => l.name === "Barolo");
    expect(barolo?.prices).toEqual([{ label: "Glass", amount: 18 }, { label: "Bottle", amount: 90 }]);
  });

  it("a discarded line is never in it", async () => {
    const r = await setup({
      items: [line({ id: "a", name: "Kept", bottle_price: 50 }), line({ id: "b", name: "Thrown away", status: "discarded", bottle_price: 60 })],
    }).service.previewFor(HOUSE_A, MENU_NEW);
    expect(names(r)).toEqual(["Kept"]);
  });

  it("a price a lock holds is shown at the lock's price, by the live read's own rule", async () => {
    const planLines = [{ menuItemId: "line-barolo", bottle: heldKind(90, 100), glass: { result: "change", menuPrice: 18, lock: null } }];
    const r = await setup({ planLines }).service.previewFor(HOUSE_A, MENU_NEW);
    const barolo = r.sections.flatMap((s) => s.lines).find((l) => l.name === "Barolo");
    expect(barolo?.prices).toEqual([{ label: "Glass", amount: 18 }, { label: "Bottle", amount: 100 }]);
    expect(heldFromPlan({ lines: planLines as any })).toEqual(new Map([["line-barolo", { bottle: 100 }]]));
  });

  it("never carries cost, inventory ids, producer notes or the raw line", async () => {
    const r = await setup().service.previewFor(HOUSE_A, MENU_NEW);
    const json = JSON.stringify(r);
    for (const secret of ["inv-1", "cost 41", "supplier X", HOUSE_A, MENU_NEW]) expect(json).not.toContain(secret);
  });

  it("changes nothing: no write, and the live guest link still serves the current menu", async () => {
    const x = setup({ planLines: [{ menuItemId: "line-barolo", bottle: heldKind(90, 100), glass: null }] });
    const before = JSON.stringify(x.tables);
    await x.service.previewFor(HOUSE_A, MENU_NEW);
    expect(x.writes).toEqual([]);
    expect(JSON.stringify(x.tables)).toBe(before);
    const live = await x.service.readForGuest(TOKEN_A);
    expect(names(live)).toEqual(["Old Barolo"]);
    // The live read asked the plan about the CURRENT menu, not the previewed one.
    expect(x.planCalls[x.planCalls.length - 1]).toEqual([HOUSE_A, "menu-current"]);
  });
});

describe("GET /menu-versions/:menuId/guest-preview", () => {
  it("has the same guards as GET /menu-versions/:menuId (any member of the house), and no role check", async () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, MenuGuestPreviewController)).toEqual(Reflect.getMetadata(GUARDS_METADATA, MenuVersionsController));
    const previewFor = jest.fn(async () => ({ state: "ready" }));
    const c = new MenuGuestPreviewController({ previewFor } as any);
    await c.preview(HOUSE_A, MENU_NEW);
    expect(previewFor).toHaveBeenCalledWith(HOUSE_A, MENU_NEW);
  });

  it("a session with no house is refused before anything is read", async () => {
    const previewFor = jest.fn();
    const err = await new MenuGuestPreviewController({ previewFor } as any).preview(undefined as any, MENU_NEW).catch((e) => e);
    expect(err.getStatus()).toBe(400);
    expect(previewFor).not.toHaveBeenCalled();
  });

  it("is held to 30 a minute per person, and the module registers it", () => {
    expect(Reflect.getMetadata(RATE_LIMIT_KEY, MenuGuestPreviewController.prototype.preview)).toEqual({
      limit: 30,
      windowSeconds: 60,
      keyPrefix: "menu-guest-preview",
    });
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, MenusModule)).toContain(MenuGuestPreviewController);
  });
});
