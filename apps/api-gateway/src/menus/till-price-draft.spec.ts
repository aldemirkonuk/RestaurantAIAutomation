// r114: its own line, so it merges beside #3089's SKIP_ITEMS import.
import { NOTHING_TAKES_IT, SKIP_MOVED } from "./till-price-draft";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ValidationPipe } from "@nestjs/common";
import { MenuVersionsController } from "./menus.controller";
import { OrganizationsService } from "../organizations/organizations.service";
import { NOT_COPIED } from "./menu-copy";
import { SKIP_AGREES, SKIP_GONE, SKIP_ITEMS, SKIP_SIZES, SKIP_TWO_PRICES, SKIP_UNPAIRED, tillPricesIntoDraft } from "./till-price-draft";
import { TillPriceDraftDto } from "./dto/till-price-draft.dto";
import { compareTillPrices, mappingKey, type TillPriceLine, type TillPrices } from "./till-price-check";

/**
 * r113 menu-g2 (D2): the ticked lines' till prices put into a NEW draft. The
 * server's till price, never the client's; only a one-price line takes it;
 * the copy is the current menu as it is except those lines.
 */
type Row = Record<string, unknown>;
const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CURRENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OLDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function fakeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const writes: Array<{ table: string; rows: Row[] }> = [];
  let nextId = 0;
  const db = {
    from(table: string) {
      const keep: Array<(r: Row) => boolean> = [];
      let op: "select" | "insert" | "delete" = "select";
      let payload: Row[] = [];
      let orderBy: string | null = null;
      let limit: number | null = null;
      let single = false;
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => (keep.push((r) => r[c] === v), q),
        neq: (c: string, v: unknown) => (keep.push((r) => r[c] !== v), q),
        gt: (c: string, v: unknown) => (keep.push((r) => String(r[c]) > String(v)), q),
        in: (c: string, v: unknown[]) => (keep.push((r) => v.includes(r[c])), q),
        order: (c: string) => ((orderBy = c), q),
        limit: (n: number) => ((limit = n), q),
        maybeSingle: () => ((single = true), q),
        single: () => ((single = true), q),
        insert: (rows: Row | Row[]) => ((op = "insert"), (payload = Array.isArray(rows) ? rows : [rows]), q),
        delete: () => ((op = "delete"), q),
        then(resolve: (v: unknown) => unknown) {
          const rows = (tables[table] ??= []);
          if (op === "insert") {
            const made = payload.map((r) => ({ id: `new-${++nextId}`, ...r }));
            rows.push(...made);
            writes.push({ table, rows: made });
            return Promise.resolve({ data: single ? made[0] : made, error: null }).then(resolve);
          }
          if (op === "delete") {
            tables[table] = rows.filter((r) => !keep.every((k) => k(r)));
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          let out = rows.filter((r) => keep.every((k) => k(r)));
          if (orderBy) {
            const c = orderBy;
            out = [...out].sort((a, z) => (String(a[c]) < String(z[c]) ? -1 : 1));
          }
          if (limit !== null) out = out.slice(0, limit);
          return Promise.resolve({ data: single ? (out[0] ?? null) : out, error: null }).then(resolve);
        },
      };
      return q;
    },
  };
  return { db, tables, writes };
}

const menuRow = (over: Row = {}): Row => ({ id: CURRENT, restaurant_id: HOUSE, name: "Wine List", status: "active", menu_type: "beverage", cadence: null, ...over });
const line = (n: number, over: Row = {}): Row => ({
  id: id(n),
  menu_id: CURRENT,
  restaurant_id: HOUSE,
  name: `Wine ${n}`,
  category: "Red",
  by_glass_price: null,
  bottle_price: 210,
  printed_sizes: null,
  status: "approved",
  created_at: "2026-10-01T00:00:00Z",
  sold_out_until: null,
  sold_out_by: null,
  ...over,
});
const tillLine = (n: number, tillMinor: number, menuMinor = 21000): TillPriceLine => ({ menuItemId: id(n), name: `Wine ${n}`, tillMinor, menuMinor, sales: 9, of: 10, firstSale: "2026-12-01T20:00:00Z", pairedBy: "name" });
const till = (lines: TillPriceLine[], over: Partial<TillPrices & { menuId: string | null }> = {}) => ({
  menuId: CURRENT,
  currency: "TRY",
  exponent: 2,
  since: "2026-11-23T00:00:00Z",
  checksRead: 40,
  said: null,
  reason: null,
  lines,
  ...over,
});

async function run(seed: Row[], tillLines: TillPriceLine[], lineIds: string[], over: { till?: Partial<TillPrices & { menuId: string | null }>; menus?: Row[]; probe?: (l: unknown[]) => TillPriceLine[]; body?: Row } = {}) {
  const f = fakeDb({ restaurant_menus: over.menus ?? [menuRow()], menu_items: seed });
  const reply = await tillPricesIntoDraft(f.db, {
    restaurantId: HOUSE,
    userId: "u-1",
    menuId: CURRENT,
    lineIds,
    till: till(tillLines, over.till),
    probe: (over.probe as never) ?? null,
    timezone: "Europe/Istanbul",
    now: new Date("2026-12-07T09:00:00Z"),
    ...(over.body ?? {}),
  } as never);
  return { reply, ...f };
}

describe("tillPricesIntoDraft", () => {
  it("sets a one-price line to the server's till price, whatever the client might hold", async () => {
    // The body carries only ids; a price smuggled in beside them is never read.
    const { reply, writes } = await run([line(1), line(2, { bottle_price: null, by_glass_price: 60 })], [tillLine(1, 22050), tillLine(2, 6500, 6000)], [id(1), id(2)], { body: { prices: { [id(1)]: 1 } } });
    expect(reply.name).toBe("Till prices, 7 Dec 2026");
    expect(reply.changed).toEqual([
      { menuItemId: id(1), name: "Wine 1", field: "bottle_price", from: 210, to: 220.5 },
      { menuItemId: id(2), name: "Wine 2", field: "by_glass_price", from: 60, to: 65 },
    ]);
    const copied = writes.find((w) => w.table === "menu_items")!.rows;
    expect(copied.map((r) => [r.bottle_price, r.by_glass_price])).toEqual([
      [220.5, null],
      [null, 65],
    ]);
    expect(reply.skipped).toEqual([]);
  });

  it("skips a one-price line the till rings under more than one item (glass and bottle of one wine map to one good)", async () => {
    // pos_item_mappings has no serving column: 'Barolo GL' and 'Barolo BT' both depend on good g1.
    const mappings = new Map([[mappingKey("toast", "GL"), "g1"], [mappingKey("toast", "BT"), "g1"]]);
    const ringsOf = (ext: string, price: number, n: number) => Array.from({ length: n }, (_, i) => ({ restaurant_id: HOUSE, source: "toast", closed_at: `2026-12-0${1 + (i % 6)}T20:00:00Z`, items: [{ name: ext, qty: 1, price, externalItemId: ext }] }));
    const checks = [...ringsOf("GL", 4.5, 8), ...ringsOf("BT", 24, 2)];
    const bottleOnly = { id: id(1), name: "Barolo", inventory_item_id: "g1", by_glass_price: null, bottle_price: 24, printed_sizes: null };
    const found = compareTillPrices({ house: HOUSE, lines: [bottleOnly], checks, mappings, exponent: 2 });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ pairedBy: "good", tillMinor: 450, tillItems: 2 });
    const { reply, writes } = await run([line(1, { name: "Barolo", bottle_price: 24 })], found, [id(1)]).catch((e) => ({ reply: e.getResponse(), writes: [] as never[] }));
    expect((reply as { skipped: Array<{ why: string }> }).skipped).toEqual([{ menuItemId: id(1), name: "Barolo", why: SKIP_ITEMS }]);
    expect(writes).toEqual([]);
  });

  it("still plans a good-paired line the till rings under one item", async () => {
    const one = { ...tillLine(1, 22000), pairedBy: "good" as const, tillItems: 1 };
    const { reply } = await run([line(1)], [one], [id(1)]);
    expect(reply.changed).toHaveLength(1);
  });

  it("skips a line with two prices, or printed sizes, and says why", async () => {
    const { reply } = await run(
      [line(1, { by_glass_price: 60 }), line(2, { printed_sizes: [{ label: "75cl", price: 210 }] }), line(3)],
      [tillLine(1, 22000), tillLine(2, 22000), tillLine(3, 22000)],
      [id(1), id(2), id(3)],
    );
    expect(reply.skipped).toEqual([
      { menuItemId: id(1), name: "Wine 1", why: SKIP_TWO_PRICES },
      { menuItemId: id(2), name: "Wine 2", why: SKIP_SIZES },
    ]);
    expect(reply.changed.map((c) => c.menuItemId)).toEqual([id(3)]);
  });

  it("says a line that no longer differs, one no longer paired, and one gone from the menu", async () => {
    const probe = (ls: unknown[]) => ((ls[0] as Row).id === id(2) ? [tillLine(2, 21000)] : []);
    const { reply } = await run([line(1), line(2), line(3)], [tillLine(1, 22000)], [id(1), id(2), id(3), id(9)], { probe });
    expect(reply.skipped).toEqual([
      { menuItemId: id(2), name: "Wine 2", why: SKIP_AGREES },
      { menuItemId: id(3), name: "Wine 3", why: SKIP_UNPAIRED },
      { menuItemId: id(9), name: null, why: SKIP_GONE },
    ]);
  });

  it("copies the current menu byte for byte except the chosen lines, and copies a live sold-out mark with its line", async () => {
    const seed = [line(1, { sold_out_until: "2026-12-07T23:59:00Z", sold_out_by: "u-2" }), line(2, { name: "Rioja", category: "Red", by_glass_price: 55, bottle_price: 200 }), line(3)];
    const { writes } = await run(seed, [tillLine(1, 22000), tillLine(3, 23000)], [id(1)]);
    const copied = writes.find((w) => w.table === "menu_items")!.rows;
    const strip = (r: Row) => Object.fromEntries(Object.entries(r).filter(([k]) => !NOT_COPIED.has(k) && k !== "menu_id" && k !== "id"));
    expect(copied).toHaveLength(3);
    expect(strip(copied[0])).toEqual({ ...strip(seed[0]), bottle_price: 220 });
    // 19:00 mark, made current the same day: the dish stays 86ed in the draft.
    expect(copied[0].sold_out_until).toBe("2026-12-07T23:59:00Z");
    expect(copied[0].sold_out_by).toBe("u-2");
    expect(strip(copied[1])).toEqual(strip(seed[1]));
    // Line 3 differs at the till too, but was not ticked: copied as it is.
    expect(strip(copied[2])).toEqual(strip(seed[2]));
  });

  it("never copies a sold-out mark that has ended", async () => {
    const seed = [line(1, { sold_out_until: "2026-12-06T23:59:00Z", sold_out_by: "u-2" }), line(2, { sold_out_until: "not a time", sold_out_by: "u-2" })];
    const { writes } = await run(seed, [tillLine(1, 22000)], [id(1)]);
    const copied = writes.find((w) => w.table === "menu_items")!.rows;
    expect(copied.map((r) => [r.sold_out_until, r.sold_out_by])).toEqual([[undefined, undefined], [undefined, undefined]]);
  });

  it("refuses a menu that is not the current one with 409, and makes nothing", async () => {
    await expect(run([line(1)], [tillLine(1, 22000)], [id(1)], { till: { menuId: OLDER } })).rejects.toBeInstanceOf(ConflictException);
    const older = await run([line(1)], [tillLine(1, 22000)], [id(1)], { menus: [menuRow({ status: "archived" })] }).catch((e) => e);
    expect(older).toBeInstanceOf(ConflictException);
    expect(older.message).toMatch(/no longer the current menu, so nothing was made/);
  });

  it("refuses a money without two minor digits with tillPrices' reason (409)", async () => {
    const reason = "The till's prices cannot be compared in JPY yet: the till feeds send amounts in hundredths, and JPY has no minor digits.";
    const err = await run([line(1)], [], [id(1)], { till: { currency: "JPY", exponent: 0, reason } }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe(`${reason} Nothing was made.`);
  });

  it("r114: with no house zone the draft is named on the device's clock the page says it uses, never a UTC day", async () => {
    // 05:00 UTC on 8 Dec is 21:00 on 7 Dec in Los Angeles.
    const late = new Date("2026-12-08T05:00:00Z");
    const onDevice = await run([line(1)], [tillLine(1, 22050)], [id(1)], { body: { timezone: null, deviceZone: "America/Los_Angeles", now: late } });
    expect(onDevice.reply.name).toBe("Till prices, 7 Dec 2026");
    expect(onDevice.reply.timezone).toBeNull();
    // The house's own zone always wins over the device's.
    const house = await run([line(1)], [tillLine(1, 22050)], [id(1)], { body: { timezone: "Europe/Istanbul", deviceZone: "America/Los_Angeles", now: late } });
    expect(house.reply.name).toBe("Till prices, 8 Dec 2026");
    // No usable zone at all still says which clock: UTC.
    const none = await run([line(1)], [tillLine(1, 22050)], [id(1)], { body: { timezone: null, deviceZone: null, now: late } });
    expect(none.reply.name).toBe("Till prices, 8 Dec 2026 UTC");
  });

  it("r114: a line whose price moves between the plan and the copy is copied as it now is, and said (SKIP_MOVED)", async () => {
    const f = fakeDb({ restaurant_menus: [menuRow()], menu_items: [line(1), line(2)] });
    // A concurrent writer: right after the plan's read of the ticked lines, Wine 1's bottle moves 210 -> 230.
    const from = f.db.from.bind(f.db);
    let reads = 0;
    (f.db as { from: (t: string) => any }).from = (table: string) => {
      const q = from(table);
      if (table !== "menu_items") return q;
      const then = q.then.bind(q);
      q.then = (resolve: (v: unknown) => unknown) =>
        then((v: unknown) => {
          if (++reads === 1) f.tables.menu_items[0] = { ...f.tables.menu_items[0], bottle_price: 230 };
          return resolve(v);
        });
      return q;
    };
    const reply = await tillPricesIntoDraft(f.db, {
      restaurantId: HOUSE,
      userId: "u-1",
      menuId: CURRENT,
      lineIds: [id(1), id(2)],
      till: till([tillLine(1, 22050), tillLine(2, 22050)]),
      probe: null,
      timezone: "Europe/Istanbul",
      now: new Date("2026-12-07T09:00:00Z"),
    });
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(reply.changed).toEqual([{ menuItemId: id(2), name: "Wine 2", field: "bottle_price", from: 210, to: 220.5 }]);
    expect(reply.skipped).toEqual([{ menuItemId: id(1), name: "Wine 1", why: SKIP_MOVED }]);
    const copied = f.writes.find((w) => w.table === "menu_items")!.rows;
    // Wine 1 keeps the price a person just set, never the till's; Wine 2 takes the till's.
    expect(copied.map((r) => [r.name, r.bottle_price])).toEqual([
      ["Wine 1", 230],
      ["Wine 2", 220.5],
    ]);
    // The current menu is not written.
    expect(f.tables.menu_items.filter((r) => r.menu_id === CURRENT).map((r) => r.bottle_price)).toEqual([230, 210]);
  });

  it("r115: when every planned line moved or left between the plan and the copy, it refuses in words (409) and makes nothing", async () => {
    const f = fakeDb({ restaurant_menus: [menuRow()], menu_items: [line(1), line(2)] });
    // Concurrent writers: right after the plan's read, Wine 1's bottle moves 210 -> 230 and Wine 2 leaves the menu.
    const from = f.db.from.bind(f.db);
    let reads = 0;
    (f.db as { from: (t: string) => any }).from = (table: string) => {
      const q = from(table);
      if (table !== "menu_items") return q;
      const then = q.then.bind(q);
      q.then = (resolve: (v: unknown) => unknown) =>
        then((v: unknown) => {
          if (++reads === 1) f.tables.menu_items = [{ ...f.tables.menu_items[0], bottle_price: 230 }];
          return resolve(v);
        });
      return q;
    };
    const err = await tillPricesIntoDraft(f.db, {
      restaurantId: HOUSE,
      userId: "u-1",
      menuId: CURRENT,
      lineIds: [id(1), id(2)],
      till: till([tillLine(1, 22050), tillLine(2, 22050)]),
      probe: null,
      timezone: "Europe/Istanbul",
      now: new Date("2026-12-07T09:00:00Z"),
    }).catch((e) => e);
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse().message).toBe(NOTHING_TAKES_IT);
    expect(err.getResponse().skipped).toEqual([
      { menuItemId: id(1), name: "Wine 1", why: SKIP_MOVED },
      { menuItemId: id(2), name: "Wine 2", why: SKIP_GONE },
    ]);
    // No draft row and no line: nothing was written anywhere.
    expect(f.writes).toEqual([]);
    expect(f.tables.restaurant_menus.map((m) => m.id)).toEqual([CURRENT]);
  });

  it("another house's menu is 404, and nothing is made", async () => {
    const err = await run([line(1)], [tillLine(1, 22000)], [id(1)], { menus: [menuRow({ restaurant_id: OTHER })] }).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
  });

  it("makes no draft when no ticked line can take a price, and says each", async () => {
    const f = fakeDb({ restaurant_menus: [menuRow()], menu_items: [line(1, { by_glass_price: 60 })] });
    const err = await tillPricesIntoDraft(f.db, { restaurantId: HOUSE, userId: "u", menuId: CURRENT, lineIds: [id(1)], till: till([tillLine(1, 22000)]), probe: null, timezone: null }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse().skipped).toEqual([{ menuItemId: id(1), name: "Wine 1", why: SKIP_TWO_PRICES }]);
    expect(f.writes).toEqual([]);
  });
});

function orgs(role: string | null) {
  const organizations = new OrganizationsService({} as never);
  jest.spyOn(organizations, "resolveRestaurantRole").mockResolvedValue(role);
  return organizations;
}

describe("POST /menu-versions/:restaurantId/till-prices/draft", () => {
  const make = (role: string | null) => {
    const svc = jest.fn(async () => ({ menuId: "d1" }));
    return { c: new MenuVersionsController({ tillPricesIntoDraft: svc } as any, orgs(role)), svc };
  };

  it("an owner's ids reach the service; staff are refused in words and nothing is made", async () => {
    const owner = make("owner");
    await owner.c.tillPricesIntoDraft(HOUSE, "u-1", HOUSE, { menuId: CURRENT, lineIds: [id(1)] });
    expect(owner.svc).toHaveBeenCalledWith(HOUSE, "u-1", { menuId: CURRENT, lineIds: [id(1)], deviceZone: null });
    await owner.c.tillPricesIntoDraft(HOUSE, "u-1", HOUSE, { menuId: CURRENT, lineIds: [id(1)], deviceZone: "America/Los_Angeles" });
    expect(owner.svc).toHaveBeenLastCalledWith(HOUSE, "u-1", { menuId: CURRENT, lineIds: [id(1)], deviceZone: "America/Los_Angeles" });
    const staff = make("staff");
    const err = await staff.c.tillPricesIntoDraft(HOUSE, "u-1", HOUSE, { menuId: CURRENT, lineIds: [id(1)] }).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe("Only managers and owners can put the till's prices into a draft");
    expect(staff.svc).not.toHaveBeenCalled();
  });

  it("another house's path is refused before anything is read", async () => {
    const { c, svc } = make("owner");
    await expect(c.tillPricesIntoDraft(HOUSE, "u-1", OTHER, { menuId: CURRENT, lineIds: [id(1)] })).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc).not.toHaveBeenCalled();
  });

  it("the body takes ids only: no line, or a non-uuid id, is a 400", async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
    const meta = { type: "body" as const, metatype: TillPriceDraftDto };
    await expect(pipe.transform({ menuId: CURRENT, lineIds: [] }, meta)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ menuId: CURRENT, lineIds: ["x"] }, meta)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ menuId: CURRENT, lineIds: [id(1)], prices: [1] }, meta)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ menuId: CURRENT, lineIds: [id(1)] }, meta)).resolves.toEqual({ menuId: CURRENT, lineIds: [id(1)] });
    // r114: a device zone is a short IANA name, nothing else.
    await expect(pipe.transform({ menuId: CURRENT, lineIds: [id(1)], deviceZone: "America/Los_Angeles" }, meta)).resolves.toEqual({ menuId: CURRENT, lineIds: [id(1)], deviceZone: "America/Los_Angeles" });
    await expect(pipe.transform({ menuId: CURRENT, lineIds: [id(1)], deviceZone: "x'; drop" }, meta)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ menuId: CURRENT, lineIds: [id(1)], deviceZone: "A".repeat(65) }, meta)).rejects.toBeInstanceOf(BadRequestException);
  });
});
