import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { IS_CURRENT, NO_CURRENT, NO_SECTIONS, chosenSections, keepsLine, replaceSections } from "./menu-replace-sections";
import { MenuVersionsController } from "./menus.controller";
import { OrganizationsService } from "../organizations/organizations.service";

/**
 * r111 menu-g4: replace chosen sections of the current menu with a kept
 * read's lines, as a NEW draft. The fake database is menu-copy.spec.ts's.
 */

type Row = Record<string, unknown>;
const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CURRENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const READ = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function fakeDb(seed: Record<string, Row[]>, opts: { failInsertOn?: number } = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const writes: Array<{ table: string; op: string }> = [];
  let inserts = 0;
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
        order: (c: string) => ((orderBy = c), q),
        limit: (n: number) => ((limit = n), q),
        maybeSingle: () => ((single = true), q),
        single: () => ((single = true), q),
        insert: (rows: Row | Row[]) => ((op = "insert"), (payload = Array.isArray(rows) ? rows : [rows]), q),
        delete: () => ((op = "delete"), q),
        then(resolve: (v: unknown) => unknown) {
          const rows = (tables[table] ??= []);
          if (op === "insert") {
            inserts += 1;
            if (opts.failInsertOn === inserts) return Promise.resolve({ data: null, error: { message: "boom" } }).then(resolve);
            const made = payload.map((r) => ({ id: `new-${String(++nextId).padStart(6, "0")}`, ...r }));
            rows.push(...made);
            writes.push({ table, op });
            return Promise.resolve({ data: single ? made[0] : made, error: null }).then(resolve);
          }
          if (op === "delete") {
            tables[table] = rows.filter((r) => !keep.every((k) => k(r)));
            writes.push({ table, op });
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

let n = 0;
const line = (menu: string, category: string | null, over: Row = {}): Row => ({
  id: `l-${String(++n).padStart(6, "0")}`,
  menu_id: menu,
  restaurant_id: HOUSE,
  name: `Line ${n}`,
  category,
  bottle_price: 100 + n,
  status: "approved",
  created_at: "2027-01-01T00:00:00Z",
  ...over,
});
const menus = (over: Row[] = []): Row[] => [
  { id: CURRENT, restaurant_id: HOUSE, name: "Akşam", status: "active", menu_type: "beverage" },
  { id: READ, restaurant_id: HOUSE, name: "Cocktail page", status: "draft", read_state: "done" },
  ...over,
];
const run = (f: ReturnType<typeof fakeDb>, sections: unknown[], over: Partial<{ draftMenuId: string; restaurantId: string }> = {}) =>
  replaceSections(f.db, { restaurantId: HOUSE, draftMenuId: READ, userId: "u-1", sections, ...over });
const linesOf = (f: ReturnType<typeof fakeDb>, menuId: string) => f.tables.menu_items.filter((l) => l.menu_id === menuId);

describe("replaceSections -- a new read replaces chosen sections of the current menu (r111 menu-g4)", () => {
  it("makes a new draft: current lines outside the chosen sections, then the read's lines, prices unchanged", async () => {
    const f = fakeDb({
      restaurant_menus: menus(),
      menu_items: [
        line(CURRENT, "Kokteyller", { name: "Old Negroni", bottle_price: 300 }),
        line(CURRENT, "Şaraplar", { name: "Barolo", bottle_price: 900 }),
        line(CURRENT, null, { name: "Su" }),
        line(READ, "KOKTEYLLER", { name: "New Negroni", bottle_price: 350 }),
        line(READ, "Kokteyller", { name: "Spritz", status: "discarded" }),
      ],
    });
    const before = JSON.stringify(f.tables.menu_items);
    const r = await run(f, ["Kokteyller"]);
    expect(r.name).toBe("Akşam, Kokteyller replaced");
    expect(r.replaced).toEqual(["Kokteyller"]);
    expect(linesOf(f, r.menuId).map((l) => [l.name, l.bottle_price])).toEqual([
      ["Barolo", 900],
      ["Su", expect.any(Number)],
      ["New Negroni", 350],
    ]);
    // Nothing existing was written: the current menu and the read are as they were.
    expect(JSON.stringify(f.tables.menu_items.filter((l) => l.menu_id !== r.menuId))).toBe(before);
    expect(f.tables.restaurant_menus.find((m) => m.id === r.menuId)).toMatchObject({ status: "draft", restaurant_id: HOUSE });
  });

  it("matches sections Turkish-aware: İ/ı, case, accents and spaces fold alike", () => {
    const chosen = chosenSections(["  İÇECEKLER ", "", 7, "Rosé  Şarap"]);
    expect([...chosen]).toEqual(["icecekler", "rose sarap"]);
    expect(keepsLine(chosen, { category: "içecekler" })).toBe(false);
    expect(keepsLine(chosen, { category: "ICECEKLER" })).toBe(false);
    expect(keepsLine(chosen, { category: "rose sarap" })).toBe(false);
    expect(keepsLine(chosen, { category: "Tatlılar" })).toBe(true);
  });

  it("a line with no section is always kept", async () => {
    const f = fakeDb({ restaurant_menus: menus(), menu_items: [line(CURRENT, null, { name: "Ekmek" }), line(CURRENT, "  ", { name: "Su" })] });
    const r = await run(f, ["Kokteyller"]);
    expect(linesOf(f, r.menuId).map((l) => l.name)).toEqual(["Ekmek", "Su"]);
  });

  it("twice makes two drafts, never a doubled one", async () => {
    const f = fakeDb({ restaurant_menus: menus(), menu_items: [line(CURRENT, "Kokteyller"), line(CURRENT, "Bira"), line(READ, "Kokteyller")] });
    const a = await run(f, ["Kokteyller"]);
    const b = await run(f, ["Kokteyller"]);
    expect(a.menuId).not.toBe(b.menuId);
    expect(linesOf(f, a.menuId)).toHaveLength(2);
    expect(linesOf(f, b.menuId)).toHaveLength(2);
    expect(linesOf(f, READ)).toHaveLength(1);
  });

  it("another house's read is the same 404 as a missing one", async () => {
    const f = fakeDb({
      restaurant_menus: menus([{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", restaurant_id: OTHER, status: "draft", read_state: "done" }]),
      menu_items: [line(CURRENT, "Bira")],
    });
    expect(await run(f, ["Bira"], { draftMenuId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }).catch((e) => e)).toBeInstanceOf(NotFoundException);
    expect(f.writes).toEqual([]);
  });

  it("refuses in words: no section, the current menu itself, no current menu", async () => {
    const f = fakeDb({ restaurant_menus: menus(), menu_items: [] });
    const empty = await run(f, ["  "]).catch((e) => e);
    expect(empty).toBeInstanceOf(BadRequestException);
    expect(empty.message).toBe(NO_SECTIONS);
    const self = await run(f, ["Bira"], { draftMenuId: CURRENT }).catch((e) => e);
    expect(self).toBeInstanceOf(ConflictException);
    expect(self.message).toBe(IS_CURRENT);
    const none = fakeDb({ restaurant_menus: [{ id: READ, restaurant_id: HOUSE, status: "draft", read_state: "done" }], menu_items: [] });
    const noCurrent = await run(none, ["Bira"]).catch((e) => e);
    expect(noCurrent).toBeInstanceOf(ConflictException);
    expect(noCurrent.message).toBe(NO_CURRENT);
    expect([...f.writes, ...none.writes]).toEqual([]);
  });

  it("a 1001-line current menu is kept whole outside the chosen sections", async () => {
    const big = Array.from({ length: 1001 }, () => line(CURRENT, "Şaraplar"));
    const f = fakeDb({ restaurant_menus: menus(), menu_items: [...big, line(CURRENT, "Kokteyller"), line(READ, "Kokteyller", { name: "New" })] });
    const r = await run(f, ["kokteyller"]);
    const made = linesOf(f, r.menuId);
    expect(made).toHaveLength(1002);
    expect(made.filter((l) => l.category === "Kokteyller").map((l) => l.name)).toEqual(["New"]);
  });

  it("the draft is stamped with the READ's moment, so a price a person set between the read and the copy is set-after-read in the plan", async () => {
    const monday = "2026-11-30T09:00:00.000Z";
    const tuesday = "2026-12-01T15:00:00.000Z";
    const rows = menus();
    (rows[1] as Row).extracted_at = monday;
    const f = fakeDb({ restaurant_menus: rows, menu_items: [line(CURRENT, "Bira"), line(READ, "Bira", { name: "Efes", bottle_price: 90 })] });
    const r = await run(f, ["Bira"]);
    const draft = f.tables.restaurant_menus.find((m) => m.id === r.menuId) as Row;
    // The plan lists a price first when its set moment is after the draft's extracted_at.
    expect(draft.extracted_at).toBe(monday);
    expect(Date.parse(tuesday)).toBeGreaterThan(Date.parse(String(draft.extracted_at)));
    // The copy moment is still answered as the copy moment.
    expect(Date.parse(r.copiedAt)).toBeGreaterThan(Date.parse(tuesday));
  });

  it("a read stamped in the future or unknown falls back to the copy moment, never later than it", async () => {
    const rows = menus();
    (rows[1] as Row).extracted_at = "2999-01-01T00:00:00.000Z";
    const f = fakeDb({ restaurant_menus: rows, menu_items: [line(CURRENT, "Bira"), line(READ, "Bira")] });
    const r = await run(f, ["Bira"]);
    expect((f.tables.restaurant_menus.find((m) => m.id === r.menuId) as Row).extracted_at).toBe(r.copiedAt);
    const g = fakeDb({ restaurant_menus: menus(), menu_items: [line(CURRENT, "Bira"), line(READ, "Bira")] });
    const r2 = await run(g, ["Bira"]);
    expect((g.tables.restaurant_menus.find((m) => m.id === r2.menuId) as Row).extracted_at).toBe(r2.copiedAt);
  });

  it("a read past 1000 lines is added whole", async () => {
    const f = fakeDb({ restaurant_menus: menus(), menu_items: [line(CURRENT, "Bira"), ...Array.from({ length: 1001 }, () => line(READ, "Bira"))] });
    const r = await run(f, ["Bira"]);
    expect(linesOf(f, r.menuId)).toHaveLength(1001);
  });
});

describe("POST /menu-versions/:menuId/replace-sections -- owner or manager only", () => {
  function controller(role: string | null) {
    const organizations = new OrganizationsService({} as never);
    jest.spyOn(organizations, "resolveRestaurantRole").mockResolvedValue(role);
    const replaceSectionsIntoDraft = jest.fn(async () => ({ menuId: "d-1" }));
    return { c: new MenuVersionsController({ replaceSectionsIntoDraft } as any, organizations), replaceSectionsIntoDraft };
  }
  it.each(["owner", "manager"])("a %s may ask", async (role) => {
    const { c, replaceSectionsIntoDraft } = controller(role);
    await c.replaceSections(HOUSE, "u-1", READ, { sections: ["Bira"] });
    expect(replaceSectionsIntoDraft).toHaveBeenCalledWith(HOUSE, READ, "u-1", ["Bira"]);
  });
  it.each(["staff", null])("%s is refused with 403 in words, and nothing is made", async (role) => {
    const { c, replaceSectionsIntoDraft } = controller(role);
    const err = await c.replaceSections(HOUSE, "u-1", READ, { sections: ["Bira"] }).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(String(err.message)).toMatch(/replace sections of the current menu/);
    expect(replaceSectionsIntoDraft).not.toHaveBeenCalled();
  });
});
