import { readFileSync } from "node:fs";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { nextServiceDayStart, setLineSoldOut, soldOutLive } from "./menu-sold-out";
import { copyIntoDraft } from "./menu-copy";
import { repriceIntoDraft } from "./menu-reprice";
import { replaceSections } from "./menu-replace-sections";

/**
 * r112 menu-g1, "86 a line for today": the 05:00 house-clock end (a DST day
 * included), the house scope (another house's line is a 404), the current
 * menu only (409), setting twice and clearing, and the three copies of the
 * current menu (edit, reprice, replace sections) never carrying the mark.
 * The route and the guest reply are pinned in menu-sold-out-route.spec.ts.
 */

type Row = Record<string, unknown>;
const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CURRENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OLD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DRAFT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function fakeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const updates: Array<{ table: string; set: Row }> = [];
  let nextId = 0;
  const db = {
    from(table: string) {
      const keep: Array<(r: Row) => boolean> = [];
      let op: "select" | "insert" | "update" | "delete" = "select";
      let payload: Row[] = [];
      let set: Row = {};
      let single = false;
      let limit: number | null = null;
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => (keep.push((r) => r[c] === v), q),
        neq: (c: string, v: unknown) => (keep.push((r) => r[c] !== v), q),
        gt: (c: string, v: unknown) => (keep.push((r) => String(r[c]) > String(v)), q),
        order: () => q,
        limit: (n: number) => ((limit = n), q),
        maybeSingle: () => ((single = true), q),
        single: () => ((single = true), q),
        insert: (rows: Row | Row[]) => ((op = "insert"), (payload = Array.isArray(rows) ? rows : [rows]), q),
        update: (s: Row) => ((op = "update"), (set = s), q),
        delete: () => ((op = "delete"), q),
        then(resolve: (v: unknown) => unknown) {
          const rows = (tables[table] ??= []);
          if (op === "insert") {
            const made = payload.map((r) => ({ id: `new-${String(++nextId).padStart(6, "0")}`, ...r }));
            rows.push(...made);
            return Promise.resolve({ data: single ? made[0] : made, error: null }).then(resolve);
          }
          if (op === "update") {
            for (const r of rows) if (keep.every((k) => k(r))) Object.assign(r, set);
            updates.push({ table, set });
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          if (op === "delete") {
            tables[table] = rows.filter((r) => !keep.every((k) => k(r)));
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          let out = rows.filter((r) => keep.every((k) => k(r)));
          if (limit !== null) out = out.slice(0, limit);
          return Promise.resolve({ data: single ? (out[0] ?? null) : out, error: null }).then(resolve);
        },
      };
      return q;
    },
  };
  return { db, tables, updates };
}

function house(over: { line?: Row; menus?: Row[]; lines?: Row[] } = {}) {
  return fakeDb({
    restaurant_menus: over.menus ?? [
      { id: CURRENT, restaurant_id: HOUSE, status: "active", name: "Winter", menu_type: "beverage", cadence: null },
      { id: OLD, restaurant_id: HOUSE, status: "archived", name: "Autumn" },
      { id: DRAFT, restaurant_id: HOUSE, status: "draft", read_state: "done", name: "Spring" },
    ],
    menu_items: over.lines ?? [
      { id: "line-1", restaurant_id: HOUSE, menu_id: CURRENT, status: "approved", name: "Lamb shank", category: "Mains", by_glass_price: null, bottle_price: 24, sold_out_until: null, sold_out_by: null, ...(over.line ?? {}) },
    ],
  });
}

const mark = (db: unknown, soldOut: boolean, now: Date, zone: string | null = "Europe/Istanbul", id = "line-1") =>
  setLineSoldOut(
    db as never,
    { restaurantId: HOUSE, menuItemId: id, userId: USER, soldOut, timezone: zone, timezoneReason: zone ? null : "the house has no time zone set" },
    now,
  );

describe("nextServiceDayStart: the house's next 05:00", () => {
  it("is tomorrow's 05:00 when marked during the evening (Istanbul, UTC+3)", () => {
    expect(nextServiceDayStart(new Date("2026-12-03T19:00:00Z"), "Europe/Istanbul").toISOString()).toBe("2026-12-04T02:00:00.000Z");
  });

  it("is the same night's 05:00 when marked after midnight, before 05:00 (a service running past 00:00)", () => {
    // 01:30 house time on the 4th: the service that began on the 3rd is still on.
    expect(nextServiceDayStart(new Date("2026-12-03T22:30:00Z"), "Europe/Istanbul").toISOString()).toBe("2026-12-04T02:00:00.000Z");
  });

  it("at 05:00 exactly is the next day's, and one minute before is that same 05:00", () => {
    expect(nextServiceDayStart(new Date("2026-12-04T02:00:00Z"), "Europe/Istanbul").toISOString()).toBe("2026-12-05T02:00:00.000Z");
    expect(nextServiceDayStart(new Date("2026-12-04T01:59:00Z"), "Europe/Istanbul").toISOString()).toBe("2026-12-04T02:00:00.000Z");
  });

  it("ends at 05:00 on the wall on the night clocks go forward (New York, 8 Mar 2026)", () => {
    // 23:00 EST on the 7th; the clocks jump at 02:00, so 05:00 on the 8th is EDT (UTC-4) = 09:00Z, not 10:00Z.
    expect(nextServiceDayStart(new Date("2026-03-08T04:00:00Z"), "America/New_York").toISOString()).toBe("2026-03-08T09:00:00.000Z");
    // 01:30 EST, before the jump.
    expect(nextServiceDayStart(new Date("2026-03-08T06:30:00Z"), "America/New_York").toISOString()).toBe("2026-03-08T09:00:00.000Z");
  });

  it("ends at 05:00 on the wall on the night clocks go back (New York, 1 Nov 2026)", () => {
    // 00:30 EDT; 05:00 that morning is EST (UTC-5) = 10:00Z.
    expect(nextServiceDayStart(new Date("2026-11-01T04:30:00Z"), "America/New_York").toISOString()).toBe("2026-11-01T10:00:00.000Z");
  });
});

describe("soldOutLive", () => {
  const now = new Date("2026-12-03T19:00:00Z");
  it("is live only while the end is after now", () => {
    expect(soldOutLive("2026-12-04T02:00:00Z", now)).toBe(true);
    expect(soldOutLive("2026-12-03T19:00:00Z", now)).toBe(false);
    expect(soldOutLive(null, now)).toBe(false);
    expect(soldOutLive("not a time", now)).toBe(false);
  });
});

describe("setLineSoldOut", () => {
  const now = new Date("2026-12-03T19:00:00Z");

  it("marks a current line until the house's next 05:00 and names who", async () => {
    const { db, tables } = house();
    const reply = await mark(db, true, now);
    expect(reply).toMatchObject({ soldOut: true, changed: true, until: "2026-12-04T02:00:00.000Z" });
    expect(reply.said).toBe("Sold out until 05:00. Guests see it within a minute.");
    expect(tables.menu_items[0]).toMatchObject({ sold_out_until: "2026-12-04T02:00:00.000Z", sold_out_by: USER });
  });

  it("without a time zone it is now + 12 h, and the reply says why", async () => {
    const { db, tables } = house();
    const reply = await mark(db, true, now, null);
    expect(reply.until).toBe("2026-12-04T07:00:00.000Z");
    expect(reply.said).toContain("the next 12 hours");
    expect(reply.said).toContain("the house has no time zone set");
    expect(tables.menu_items[0].sold_out_until).toBe("2026-12-04T07:00:00.000Z");
  });

  it("setting it twice writes nothing new", async () => {
    const { db, updates } = house({ line: { sold_out_until: "2026-12-04T02:00:00.000Z", sold_out_by: USER } });
    const reply = await mark(db, true, now);
    expect(reply).toMatchObject({ soldOut: true, changed: false, until: "2026-12-04T02:00:00.000Z" });
    expect(updates).toHaveLength(0);
  });

  it("a mark that has ended is marked again", async () => {
    const { db, tables } = house({ line: { sold_out_until: "2026-12-03T02:00:00.000Z", sold_out_by: USER } });
    const reply = await mark(db, true, now);
    expect(reply.changed).toBe(true);
    expect(tables.menu_items[0].sold_out_until).toBe("2026-12-04T02:00:00.000Z");
  });

  it("clearing sets both columns to null; clearing no mark writes nothing", async () => {
    const live = house({ line: { sold_out_until: "2026-12-04T02:00:00.000Z", sold_out_by: USER } });
    const reply = await mark(live.db, false, now);
    expect(reply).toMatchObject({ soldOut: false, changed: true, until: null });
    expect(live.tables.menu_items[0]).toMatchObject({ sold_out_until: null, sold_out_by: null });

    const none = house();
    expect(await mark(none.db, false, now)).toMatchObject({ changed: false });
    expect(none.updates).toHaveLength(0);
  });

  it("another house's line is a 404 and is never written", async () => {
    const { db, tables, updates } = house({ line: { restaurant_id: OTHER } });
    await expect(mark(db, true, now)).rejects.toBeInstanceOf(NotFoundException);
    expect(updates).toHaveLength(0);
    expect(tables.menu_items[0].sold_out_until).toBeNull();
  });

  it("a line on a menu that is not current is a 409 in words, and nothing is written", async () => {
    for (const menuId of [OLD, DRAFT]) {
      const { db, updates } = house({ line: { menu_id: menuId } });
      const err = await mark(db, true, now).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.message).toContain("not the current one");
      expect(updates).toHaveLength(0);
    }
  });

  it("a current menu of another house does not make the line current", async () => {
    const { db, updates } = house({ menus: [{ id: CURRENT, restaurant_id: OTHER, status: "active" }] });
    await expect(mark(db, true, now)).rejects.toBeInstanceOf(ConflictException);
    expect(updates).toHaveLength(0);
  });

  it("the write is scoped by line, house and the menu that was read; it does not check the menu's status (so a menu made current in between is not refused)", async () => {
    const { db, tables, updates } = house();
    const wrapped = {
      from(table: string) {
        const q = (db as any).from(table);
        if (table !== "menu_items") return q;
        const update = q.update.bind(q);
        // Another menu is made current after the read and before the write.
        q.update = (set: Row) => ((tables.restaurant_menus[0].status = "archived"), update(set));
        return q;
      },
    };
    const reply = await mark(wrapped, true, now);
    expect(reply.changed).toBe(true);
    expect(updates).toHaveLength(1);
    expect(tables.menu_items[0].sold_out_until).toBe("2026-12-04T02:00:00.000Z");
  });

  it("the write's comment claims only what its filter does (no 'stopped being current' guarantee)", () => {
    const src = readFileSync(`${__dirname}/menu-sold-out.ts`, "utf8");
    const at = src.indexOf('.from("menu_items")\n    .update(');
    const comment = src.slice(src.lastIndexOf("// The house and the line's menu", at), at);
    expect(comment).toContain("does not check the menu's status");
    expect(comment).not.toContain("whose menu stopped being current");
  });

  it("a discarded line is a 409", async () => {
    const { db, updates } = house({ line: { status: "discarded" } });
    await expect(mark(db, true, now)).rejects.toBeInstanceOf(ConflictException);
    expect(updates).toHaveLength(0);
  });
});

describe("the mark is never carried into a draft copy of the current menu", () => {
  const marked = { sold_out_until: "2099-01-01T02:00:00.000Z", sold_out_by: USER };
  const draftLines = (tables: Record<string, Row[]>, menuId: string) => tables.menu_items.filter((r) => r.menu_id === menuId);

  it("Edit as a new draft (copyIntoDraft)", async () => {
    const { db, tables } = house({ line: marked });
    const made = await copyIntoDraft(db as never, { restaurantId: HOUSE, menuId: CURRENT, userId: USER, name: () => "copy", notCurrent: "x" }, (l) => l);
    const copied = draftLines(tables, made.menuId);
    expect(copied).toHaveLength(1);
    expect(copied[0]).not.toHaveProperty("sold_out_until");
    expect(copied[0]).not.toHaveProperty("sold_out_by");
    expect(copied[0].name).toBe("Lamb shank");
  });

  it("Raise prices by a percent (repriceIntoDraft)", async () => {
    const { db, tables } = house({ line: marked });
    const made = await repriceIntoDraft(db as never, { restaurantId: HOUSE, menuId: CURRENT, userId: USER, percent: 10, roundTo: 1 });
    const copied = draftLines(tables, made.menuId);
    expect(copied).toHaveLength(1);
    expect(copied[0]).not.toHaveProperty("sold_out_until");
    expect(copied[0]).not.toHaveProperty("sold_out_by");
  });

  it("Replace sections (replaceSections): the kept current lines lose the mark", async () => {
    const { db, tables } = house({
      lines: [
        { id: "line-1", restaurant_id: HOUSE, menu_id: CURRENT, status: "approved", name: "Lamb shank", category: "Mains", ...marked },
        { id: "line-2", restaurant_id: HOUSE, menu_id: DRAFT, status: "approved", name: "Spritz", category: "Drinks", sold_out_until: null, sold_out_by: null },
      ],
    });
    const made = await replaceSections(db as never, { restaurantId: HOUSE, draftMenuId: DRAFT, userId: USER, sections: ["Drinks"] });
    const copied = draftLines(tables, made.menuId);
    expect(copied.map((r) => r.name).sort()).toEqual(["Lamb shank", "Spritz"]);
    for (const r of copied) {
      expect(r).not.toHaveProperty("sold_out_until");
      expect(r).not.toHaveProperty("sold_out_by");
    }
  });
});
