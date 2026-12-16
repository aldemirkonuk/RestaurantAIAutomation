import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { MenusService } from "./menus.service";
import { MenuVersionsController } from "./menus.controller";
import { OrganizationsService } from "../organizations/organizations.service";

/**
 * r114 menu (DD-r113-26): a draft reads its missed pages again. The hazard
 * this pins: the re-read never puts the draft in read_state 'reading', so the
 * stale-read sweep and a failed read's catch never drop the reviewed lines,
 * and a failed re-read removes only what it added.
 */
type Row = Record<string, any>;
const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const DRAFT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOW = Date.now();

function fakeDb(seed: Record<string, Row[]>, download?: () => Promise<unknown>) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const db = {
    from(table: string) {
      const keep: Array<(r: Row) => boolean> = [];
      let op: "select" | "update" | "delete" = "select";
      let patch: Row = {};
      let single = false;
      let window: [number, number] | null = null;
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => (keep.push((r) => r[c] === v), q),
        neq: (c: string, v: unknown) => (keep.push((r) => r[c] !== v), q),
        in: (c: string, v: unknown[]) => (keep.push((r) => v.includes(r[c])), q),
        not: (c: string, _op: string, v: unknown) => (keep.push((r) => r[c] !== v), q),
        or: (expr: string) => {
          // Only the shape the re-read lock sends: "<col>.is.null,<col>.lt.<iso>".
          const [a, b] = expr.split(",");
          const col = a.split(".")[0];
          const before = b.slice(`${col}.lt.`.length);
          keep.push((r) => r[col] == null || String(r[col]) < before);
          return q;
        },
        order: () => q,
        limit: () => q,
        range: (from: number, to: number) => ((window = [from, to]), q),
        maybeSingle: () => ((single = true), q),
        update: (p: Row) => ((op = "update"), (patch = p), q),
        delete: () => ((op = "delete"), q),
        then(resolve: (v: unknown) => unknown) {
          const rows = (tables[table] ??= []);
          const hit = rows.filter((r) => keep.every((k) => k(r)));
          if (op === "update") {
            for (const r of hit) Object.assign(r, patch);
            return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null }).then(resolve);
          }
          if (op === "delete") {
            tables[table] = rows.filter((r) => !hit.includes(r));
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          // PostgREST's row cap: a select returns at most 1000 rows.
          const out = (window ? hit.slice(window[0], window[1] + 1) : hit).slice(0, 1000);
          return Promise.resolve({ data: single ? (out[0] ?? null) : out, error: null }).then(resolve);
        },
      };
      return q;
    },
    storage: { from: () => ({ download: download ?? (async () => ({ data: { arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer }, error: null })) }) },
  };
  return { db, tables };
}

const draft = (over: Row = {}): Row => ({
  id: DRAFT,
  restaurant_id: HOUSE,
  status: "draft",
  read_state: "done",
  source_path: `${HOUSE}/menus/abc.pdf`,
  reread_started_at: null,
  reread_outcome: null,
  read_warnings: [
    { kind: "chunk_failed", pages: { first: 7, last: 9 } },
    { kind: "ambiguous_price", pages: null },
    { kind: "page_cap", pages: { first: 121, last: 130 } },
  ],
  ...over,
});
// A reviewed line: its price was corrected by hand after the read.
const kept = (n: number, over: Row = {}): Row => ({ id: `line-${n}`, menu_id: DRAFT, restaurant_id: HOUSE, name: `Wine ${n}`, producer: null, vintage: null, bottle_price: 200 + n, by_glass_price: null, status: "approved", line_no: n, ...over });

function setup(opts: { menus?: Row[]; lines?: Row[]; read?: (range: { first: number; last: number }) => Promise<any>; download?: () => Promise<unknown> } = {}) {
  const f = fakeDb({ restaurant_menus: opts.menus ?? [draft()], menu_items: opts.lines ?? [kept(1), kept(2, { bottle_price: 250, price_flag: null })] }, opts.download);
  const parsePagesWithWarnings = jest.fn(
    opts.read ??
      (async () => ({
        items: [
          { name: "Wine 1", bottle_price: 201, printed_page: 1 },
          { name: "Barolo Riserva", producer: "Conterno", vintage: 2016, bottle_price: 480, printed_page: 2 },
        ],
        warnings: [{ kind: "truncated", pages: { first: 3, last: 3 } }],
      })),
  );
  const svc = new MenusService({ supabase: f.db } as any, undefined as any, { parsePagesWithWarnings } as any, undefined as any, undefined as any);
  const s = svc as any;
  let made = 0;
  const persist = jest.spyOn(s, "resolveAndPersistItems").mockImplementation(async (...args: unknown[]) => {
    const [items, , menuId, , , , first] = args as [Row[], string, string, string, string, boolean, number];
    return items.map((it, i) => {
      const id = `new-${++made}`;
      f.tables.menu_items.push({ id, menu_id: menuId, restaurant_id: HOUSE, status: "pending", line_no: first + i, ...it });
      return { menuItemId: id };
    });
  });
  jest.spyOn(s, "nextLineNo").mockResolvedValue(3);
  const settle = () => s.rereads.get(DRAFT) as Promise<void>;
  return { svc, s, f, parsePagesWithWarnings, persist, settle };
}

describe("rereadMissedPages", () => {
  it("reads only the missed range, adds only a line the draft lacks, on the whole file's page, and moves the warnings", async () => {
    const { svc, f, parsePagesWithWarnings, settle } = setup();
    const started = await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    expect(started).toMatchObject({ state: "reading", missed: [{ first: 7, last: 9 }], unranged: 0 });
    await settle();
    expect(parsePagesWithWarnings).toHaveBeenCalledTimes(1);
    expect(parsePagesWithWarnings.mock.calls[0][1]).toEqual({ first: 7, last: 9 });
    const lines = f.tables.menu_items;
    expect(lines.map((l) => l.name)).toEqual(["Wine 1", "Wine 2", "Barolo Riserva"]);
    expect(lines[2]).toMatchObject({ printed_page: 8, line_no: 3 });
    // The reviewed line keeps the price set on it.
    expect(lines[1].bottle_price).toBe(250);
    const menu = f.tables.restaurant_menus[0];
    expect(menu.read_warnings).toEqual([
      { kind: "ambiguous_price", pages: null },
      { kind: "page_cap", pages: { first: 121, last: 130 } },
      { kind: "truncated", pages: { first: 9, last: 9 } },
    ]);
    expect(menu.read_state).toBe("done");
    expect(menu.reread_started_at).toBeNull();
    expect(menu.reread_outcome).toMatchObject({ state: "done", pages: [{ first: 7, last: 9 }], added: 1, same: 1, failure: null });
    expect((await svc.rereadStatus(HOUSE, DRAFT)).state).toBe("done");
  });

  it("a line the first read had, since corrected in review or read with more by the second pass, is not added again", async () => {
    // The first read (kept unedited in `extraction`) had Wine 2 at 202 and a Barolo with no producer, both on page 8.
    const extraction = [
      { name: "Wine 2", bottle_price: 202, printed_page: 8 },
      { name: "Barolo", vintage: 2016, bottle_price: 480, printed_page: 8 },
    ];
    // Review changed the price of one and the name of the other.
    const lines = [kept(2, { bottle_price: 250, printed_page: 8 }), kept(3, { name: "Barolo 2016", vintage: 2016, bottle_price: 480, printed_page: 8 })];
    const { svc, f, persist, settle } = setup({
      menus: [draft({ extraction })],
      lines,
      read: async () => ({
        items: [
          { name: "Wine 2", bottle_price: 202, printed_page: 2 },
          { name: "Barolo", producer: "Conterno", vintage: 2016, bottle_price: 480, printed_page: 2 },
        ],
        warnings: [],
      }),
    });
    await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    await settle();
    expect(persist).not.toHaveBeenCalled();
    expect(f.tables.menu_items).toHaveLength(2);
    expect(f.tables.restaurant_menus[0].reread_outcome).toMatchObject({ state: "done", added: 0, same: 2 });
  });

  it("a failed re-read leaves every reviewed line and warning as it was, and never sets read_state", async () => {
    const { svc, s, f, settle } = setup({ read: async () => Promise.reject(new Error("model refused")) });
    const before = JSON.parse(JSON.stringify(f.tables.menu_items));
    await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    // While it runs, the draft is not a 'reading' version, so the sweep has nothing to drop.
    expect(f.tables.restaurant_menus[0].read_state).toBe("done");
    await s.sweepStaleReads(HOUSE);
    await settle();
    expect(f.tables.menu_items).toEqual(before);
    const menu = f.tables.restaurant_menus[0];
    expect(menu.read_state).toBe("done");
    expect(menu.read_warnings).toEqual(draft().read_warnings);
    expect(menu.reread_started_at).toBeNull();
    expect(menu.reread_outcome).toMatchObject({ state: "failed", added: 0 });
    expect(menu.reread_outcome.failure).toBe("The missed pages were not read again: something went wrong just now. The draft's lines are as they were.");
    expect(menu.reread_outcome.failure).not.toMatch(/model refused/);
  });

  it("a kept file that cannot be fetched says so in house words; the resolver's text stays in the log", async () => {
    const { svc, s, f, settle } = setup({ download: async () => ({ data: null, error: { message: "name resolution failed" } }) });
    const log = jest.spyOn(s.logger, "error").mockImplementation(() => undefined);
    await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    await settle();
    const out = f.tables.restaurant_menus[0].reread_outcome;
    expect(out.state).toBe("failed");
    expect(out.failure).toBe("The missed pages were not read again: the kept file could not be fetched just now. The draft's lines are as they were.");
    expect(JSON.stringify(await svc.rereadStatus(HOUSE, DRAFT))).not.toMatch(/name resolution/);
    expect(log.mock.calls.some((c) => String(c[0]).includes("name resolution failed"))).toBe(true);
  });

  it("a page range that failed does not put the reader's error in the sentence kept with the partial read", async () => {
    let n = 0;
    const { svc, f, settle } = setup({
      menus: [draft({ read_warnings: [{ kind: "chunk_failed", pages: { first: 7, last: 9 } }, { kind: "chunk_failed", pages: { first: 20, last: 22 } }] })],
      read: async () => {
        if (++n === 2) throw new Error("socket hang up 10.0.0.7");
        return { items: [], warnings: [] };
      },
    });
    await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    await settle();
    const out = f.tables.restaurant_menus[0].reread_outcome;
    expect(out.state).toBe("done");
    expect(out.failure).toBe("Some pages could not be read again just now.");
  });

  it("a draft made current while its pages were read loses only the lines the re-read added", async () => {
    const { svc, s, f, settle } = setup();
    // The owner makes the draft current between the insert and the check after it.
    const persist = s.resolveAndPersistItems.getMockImplementation();
    s.resolveAndPersistItems.mockImplementation(async (...a: unknown[]) => {
      const out = await persist(...a);
      f.tables.restaurant_menus[0].status = "active";
      return out;
    });
    await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    await settle();
    expect(f.tables.menu_items.map((l) => l.id)).toEqual(["line-1", "line-2"]);
    expect(f.tables.restaurant_menus[0].reread_outcome.failure).toMatch(/stopped being a draft/);
  });

  it("a truncated range returns the lines salvaged before the cut: a corrected price or a newly filled producer is not added again", async () => {
    const first = [
      { name: "Wine 2", bottle_price: 202, printed_page: 8 },
      { name: "Barolo Riserva", vintage: 2016, bottle_price: 480, printed_page: 9 },
    ];
    const { svc, f, settle } = setup({
      menus: [draft({ extraction: first })],
      lines: [kept(1), kept(2, { bottle_price: 250, printed_page: 8 }), kept(3, { name: "Barolo Riserva", vintage: 2016, bottle_price: 480, printed_page: 9 })],
      read: async () => ({
        items: [
          { name: "Wine 2", bottle_price: 202, printed_page: 2 },
          { name: "Barolo Riserva", producer: "Conterno", vintage: 2016, bottle_price: 480, printed_page: 3 },
          { name: "Brunello", vintage: 2015, bottle_price: 300, printed_page: 3 },
          // Same name and page as a kept line but another vintage: a different bottle.
          { name: "Barolo Riserva", vintage: 2010, bottle_price: 520, printed_page: 3 },
        ],
        warnings: [],
      }),
    });
    await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    await settle();
    expect(f.tables.menu_items.slice(3).map((l) => `${l.name} ${l.vintage}`)).toEqual(["Brunello 2015", "Barolo Riserva 2010"]);
    expect(f.tables.menu_items.find((l) => l.id === "line-2")?.bottle_price).toBe(250);
    expect(f.tables.restaurant_menus[0].reread_outcome).toMatchObject({ added: 2, same: 2 });
  });

  it("a line past the 1000-row cap is still found, so it is not added twice", async () => {
    const lines = Array.from({ length: 1001 }, (_, i) => kept(i + 1));
    const { svc, f, settle } = setup({ lines, read: async () => ({ items: [{ name: "Wine 1001", bottle_price: 1201 }], warnings: [] }) });
    await svc.rereadMissedPages(HOUSE, "u-1", DRAFT);
    await settle();
    expect(f.tables.menu_items).toHaveLength(1001);
    expect(f.tables.restaurant_menus[0].reread_outcome).toMatchObject({ added: 0, same: 1 });
  });

  it("another house's menu is 404, both to start and to ask", async () => {
    const { svc, parsePagesWithWarnings } = setup({ menus: [draft({ restaurant_id: OTHER })] });
    await expect(svc.rereadMissedPages(HOUSE, "u-1", DRAFT)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.rereadStatus(HOUSE, DRAFT)).rejects.toBeInstanceOf(NotFoundException);
    expect(parsePagesWithWarnings).not.toHaveBeenCalled();
  });

  it.each([
    ["the current menu", { status: "active" }, /This is the current menu/],
    ["a put-away menu", { status: "archived" }, /put away/],
    ["a menu still being read", { read_state: "reading" }, /still being read/],
    ["missed pages with no range", { read_warnings: [{ kind: "truncated", pages: null }] }, /did not say which pages/],
    ["no kept file", { source_path: null }, /file was not kept/],
    ["a re-read already running", { reread_started_at: new Date(NOW - 60_000).toISOString() }, /being read again already/],
  ])("refuses %s with 409 in words, and reads nothing", async (_what, over, words) => {
    const { svc, f, parsePagesWithWarnings } = setup({ menus: [draft(over)] });
    const err = await svc.rereadMissedPages(HOUSE, "u-1", DRAFT).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toMatch(words);
    expect(parsePagesWithWarnings).not.toHaveBeenCalled();
    expect(f.tables.menu_items).toHaveLength(2);
  });

  it("takes over a re-read nobody has heard from for half an hour", async () => {
    const { svc, settle, parsePagesWithWarnings } = setup({ menus: [draft({ reread_started_at: new Date(NOW - 31 * 60_000).toISOString() })] });
    await expect(svc.rereadMissedPages(HOUSE, "u-1", DRAFT)).resolves.toMatchObject({ state: "reading" });
    await settle();
    expect(parsePagesWithWarnings).toHaveBeenCalledTimes(1);
  });
});

describe("POST/GET /menu-versions/:menuId/read-pages", () => {
  const make = (role: string | null) => {
    const organizations = new OrganizationsService({} as never);
    jest.spyOn(organizations, "resolveRestaurantRole").mockResolvedValue(role);
    const start = jest.fn(async () => ({ state: "reading" }));
    const status = jest.fn(async () => ({ state: "none" }));
    return { c: new MenuVersionsController({ rereadMissedPages: start, rereadStatus: status } as any, organizations), start, status };
  };

  it("an owner starts it for the session's own house; staff are refused and nothing is read", async () => {
    const owner = make("owner");
    await owner.c.rereadPages(HOUSE, "u-1", DRAFT);
    expect(owner.start).toHaveBeenCalledWith(HOUSE, "u-1", DRAFT);
    const staff = make("staff");
    await expect(staff.c.rereadPages(HOUSE, "u-1", DRAFT)).rejects.toBeInstanceOf(ForbiddenException);
    expect(staff.start).not.toHaveBeenCalled();
    await staff.c.rereadPagesStatus(HOUSE, DRAFT);
    expect(staff.status).toHaveBeenCalledWith(HOUSE, DRAFT);
  });
});
