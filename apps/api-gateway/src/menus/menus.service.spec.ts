import { readDishesOf } from "./parsers/scan-parser.service";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { LINE_SELECT, MenusService, NAME_ALT_MAX, SOURCE_NOT_TAKEN, houseZoneOf } from "./menus.service";
import { ReviewMenuItemDto } from "./dto/review-menu-item.dto";
import { MEMBER_LINE_KEYS, seesRawLine } from "./menu-line-view";
import { menuSheet } from "./menu-sheet";
import { DatabaseService } from "../database/database.service";
import { CsvParserService } from "./parsers/csv-parser.service";
import { MenuReadWaitingException } from "./parsers/scan-parser.service";

/**
 * getMenu — SimPOS testbed plan decision 39. The menus module had no read
 * path at all, which is why no menu page could exist; this locks in that a
 * restaurant with no active menu returns an empty shape rather than
 * throwing, and that items come back ordered and scoped to the active menu.
 *
 * addMenuItem / discardMenuItem — ADR 0160 sec110 item 7's `/menu` build.
 * `applyUpdate` below lets the fake also answer `.update(...).eq(...)`, which
 * `discardMenuItem` needs; it mutates the table in place, same as the real
 * write would, so a discarded row is genuinely gone from a later `getMenu`
 * read in the same test — the mutation is exercised, not just the call.
 */

type Row = Record<string, any>;

type RpcCall = [string, Row];

function makeFakeSupabase(
  tables: Record<string, Row[]>,
  rpcImpl?: (fn: string, args: Row) => { data: unknown; error: unknown },
  rpcCalls: RpcCall[] = [],
) {
  let seq = 0;
  function from(table: string) {
    const filters: Array<[string, any, boolean]> = [];
    let updatePatch: Row | null = null;
    let deleting = false;
    // ADR 0193's tests drive the whole add-a-line pipeline, which INSERTs and
    // reads the inserted rows back; the fake appends them to the table so a
    // later read sees them, same as the real write.
    let inserted: Row[] | null = null;
    let insertError: { code: string; message: string } | null = null;
    const extra: Array<(r: Row) => boolean> = [];
    // `tables.__noColumn = [{ <table>: "<column>" }]` makes a read that names the
    // column fail as Postgres does when the column was never added (42703).
    let selected = "";
    const missingColumn = (): { code: string; message: string } | null => {
      const col = ((tables as any).__noColumn?.[0] ?? {})[table];
      return col && selected.includes(col)
        ? { code: (tables as any).__noColumnCode?.[0] ?? "42703", message: `column ${table}.${col} does not exist` }
        : null;
    };
    // `tables.__readFails = [{ <table>: "<message>" }]` makes every READ of
    // that table fail with the message (writes still land), so a test can
    // prove a failed read is said, never taken for "no row".
    const readFails = (): string | undefined =>
      ((tables as any).__readFails?.[0] ?? {})[table];
    const matching = () =>
      (tables[table] || []).filter(
        (r) =>
          filters.every(([c, v, eq]) => (eq ? r[c] === v : r[c] !== v)) &&
          extra.every((f) => f(r)),
      );
    const api: any = {
      select(cols?: string) {
        if (typeof cols === "string") selected = cols;
        return api;
      },
      eq(col: string, val: any) {
        filters.push([col, val, true]);
        return api;
      },
      neq(col: string, val: any) {
        filters.push([col, val, false]);
        return api;
      },
      // Keyset paging (readLines / listVersions): `gt` narrows, `limit` is a
      // page size the fake never reaches, `in` is a set filter.
      gt(col: string, val: any) {
        extra.push((r) => String(r[col]) > String(val));
        return api;
      },
      in(col: string, vals: any[]) {
        extra.push((r) => vals.includes(r[col]));
        return api;
      },
      // `.is(col, null)`: an absent column reads as null, as in Postgres.
      is(col: string, val: any) {
        extra.push((r) => (r[col] ?? null) === val);
        return api;
      },
      // `.not(col, "is", null)`: the rows whose column holds a value.
      not(col: string, op: string, val: any) {
        if (op === "is") extra.push((r) => (r[col] ?? null) !== val);
        return api;
      },
      // `.or("effective_to.is.null,effective_to.gt.<iso>")`: the one shape the
      // price-history read uses.
      or(expr: string) {
        const [, , gt] = /^(\w+)\.is\.null,\w+\.gt\.(.+)$/.exec(expr) ?? [];
        const iso = gt ?? "";
        extra.push((r) => r.effective_to == null || Date.parse(String(r.effective_to)) > Date.parse(iso));
        return api;
      },
      limit() {
        return api;
      },
      // Applied lazily in `then`, so `.update(...).eq(...)` can carry more
      // than one filter before the write actually lands — same shape as the
      // real query builder, which is also a thenable rather than a promise.
      update(patch: Row) {
        updatePatch = patch;
        return api;
      },
      // A failed background read drops the lines it had kept (`.delete().eq()`).
      delete() {
        deleting = true;
        return api;
      },
      insert(rows: Row | Row[]) {
        const list = Array.isArray(rows) ? rows : [rows];
        // uq_restaurant_menus_one_read_of_a_file_at_a_time: one read under way
        // per house, file and labels (migration 20270729101100).
        const key = (r: Row) =>
          [r.restaurant_id, r.source_sha256, r.cadence ?? "", r.menu_date ?? "", r.menu_date_precision ?? ""].join("|");
        if (
          table === "restaurant_menus" &&
          list.some(
            (r) =>
              r.read_state === "reading" &&
              r.source_sha256 &&
              (tables[table] || []).some((o) => o.read_state === "reading" && o.source_sha256 && key(o) === key(r)),
          )
        ) {
          insertError = { code: "23505", message: 'duplicate key value violates unique constraint "uq_restaurant_menus_one_read_of_a_file_at_a_time"' };
          inserted = [];
          return api;
        }
        // `tables.__insertFails = { <table>: (rows) => "<message>" | undefined }`
        // refuses an INSERT whose rows the function names (nothing lands).
        const refuse = (tables as any).__insertFails?.[table]?.(list);
        if (refuse) {
          insertError = { code: "XX000", message: refuse };
          return api;
        }
        inserted = list.map((r) => ({
          id: `${table}-${++seq}`,
          created_at: "2026-09-21T10:00:00.000Z",
          ...r,
        }));
        (tables[table] = tables[table] || []).push(...inserted);
        return api;
      },
      single: async () => {
        if (insertError) return { data: null, error: insertError };
        const rows = inserted ?? matching();
        return { data: rows[0] ?? null, error: null };
      },
      order() {
        return api;
      },
      maybeSingle: async () => {
        if (missingColumn()) return { data: null, error: missingColumn() };
        if (readFails()) return { data: null, error: { message: readFails() } };
        const rows = matching();
        return { data: rows[0] ?? null, error: null };
      },
      then(resolve: any) {
        if (insertError) return resolve({ data: null, error: insertError });
        if (inserted) return resolve({ data: inserted, error: null });
        if (!updatePatch && missingColumn()) return resolve({ data: null, error: missingColumn() });
        if (!updatePatch && readFails()) return resolve({ data: null, error: { message: readFails() } });
        const rows = matching();
        if (deleting) tables[table] = (tables[table] || []).filter((r) => !rows.includes(r));
        if (updatePatch) for (const row of rows) Object.assign(row, updatePatch);
        if (deleting) tables[table] = (tables[table] || []).filter((r) => !rows.includes(r));
        resolve({ data: rows, error: null });
      },
    };
    return api;
  }
  const rpc = async (fn: string, args: Row): Promise<{ data: unknown; error: unknown }> => {
    rpcCalls.push([fn, args]);
    if (fn === "set_house_menu_prices" && rpcImpl) {
      // The batch writer (migration 20270913140000) as the SQL runs it: the
      // test's own set_house_menu_price for each row, in order, one refusal
      // failing its own row. `tables.__batchWriter` overrides it:
      // "missing" answers as a database without the function does.
      const mode = (tables as any).__batchWriter;
      if (mode === "missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.set_house_menu_prices" } };
      if (typeof mode === "function") return mode(args);
      const out: Row[] = [];
      for (const e of args.p_rows as Row[]) {
        const one = await rpc("set_house_menu_price", {
          p_restaurant_id: args.p_restaurant_id,
          p_inventory_id: e.inventory_id,
          p_set_bottle: "bottle" in e,
          p_bottle_price: "bottle" in e ? e.bottle : null,
          p_set_glass: "glass" in e,
          p_glass_price: "glass" in e ? e.glass : null,
          p_change_source: args.p_change_source,
          p_changed_by: args.p_changed_by,
          p_effective_from: args.p_effective_from,
          p_reason: args.p_reason,
          p_unit_cost: null,
          p_pricing_analysis_id: null,
          p_menu_id: args.p_menu_id,
        });
        const err = one.error as { code?: string; message?: string } | null;
        out.push({ id: e.id, result: err ? { outcome: "failed", error: err.message, code: err.code ?? null } : one.data });
      }
      return { data: out, error: null };
    }
    if (fn === "menu_live_line_counts" && !rpcImpl) {
      // The grouped count (migration 20291101100000) as the SQL runs it: this
      // house's lines of the menus asked for, discarded left out, one row per
      // menu with any live line. `tables.__liveCounts = "missing"` answers as a
      // database without the function; a menu_items read failure fails it too.
      if ((tables as any).__liveCounts === "missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.menu_live_line_counts" } };
      const fails = ((tables as any).__readFails?.[0] ?? {}).menu_items;
      if (fails) return { data: null, error: { message: String(fails) } };
      const asked = new Set((args.p_menu_ids as string[]).map(String));
      const tally = new Map<string, number>();
      for (const l of tables.menu_items ?? []) {
        if (l.restaurant_id !== args.p_restaurant_id || l.status === "discarded" || !asked.has(String(l.menu_id))) continue;
        tally.set(String(l.menu_id), (tally.get(String(l.menu_id)) ?? 0) + 1);
      }
      return { data: [...tally].map(([menu_id, live]) => ({ menu_id, live })), error: null };
    }
    return rpcImpl ? rpcImpl(fn, args) : { data: null, error: { message: `no rpc ${fn} in this fake` } };
  };
  // The private bucket the menu read keeps its source in. Uploads land in
  // `tables.__storage` so a test can see what was kept; `storageFails` makes
  // every upload fail with that message.
  const storage = {
    from: (bucket: string) => ({
      upload: async (path: string, bytes: Buffer, o: Row) => {
        if (tables.__storageFails) return { data: null, error: { message: String(tables.__storageFails[0]) } };
        (tables.__storage = tables.__storage || []).push({ bucket, path, bytes: bytes.length, ...o });
        return { data: { path }, error: null };
      },
      createSignedUrl: async (path: string, seconds: number) => ({
        data: { signedUrl: `https://signed.test/${bucket}/${path}?e=${seconds}` },
        error: null,
      }),
    }),
  };
  return { from, rpc, storage } as any;
}

function makeService(
  tables: Record<string, Row[]>,
  opts: {
    rpc?: (fn: string, args: Row) => { data: unknown; error: unknown };
    rpcCalls?: RpcCall[];
    wineSubmissions?: unknown;
    csvParser?: unknown;
    scanParser?: unknown;
    notifications?: unknown;
  } = {},
) {
  const supabase = makeFakeSupabase(tables, opts.rpc, opts.rpcCalls);
  const dbService = { supabase } as unknown as DatabaseService;
  return new MenusService(
    dbService,
    (opts.csvParser ?? undefined) as any,
    (opts.scanParser ?? undefined) as any,
    (opts.wineSubmissions ?? undefined) as any,
    (opts.notifications ?? undefined) as any,
  );
}

describe("MenusService.getMenu", () => {
  describe("changedSince (r113 menu-r113-g7)", () => {
    const NOW = "2026-11-28T10:00:00Z";
    const active = { id: "menu-1", restaurant_id: "rest-1", name: "Now", status: "active", made_current_at: NOW };
    const archived = (restaurant: string, retiredAt: string | null) => ({ id: `old-${restaurant}`, restaurant_id: restaurant, status: "archived", retired_at: retiredAt });

    it("names the moment when one archived menu was retired by this choice, in this house only", async () => {
      const r = await makeService({ restaurant_menus: [active, archived("rest-1", NOW)], menu_items: [] }).getMenu("rest-1");
      expect(r.changedSince).toBe(NOW);
      expect(r.changedSinceUnread).toBeUndefined();
    });

    it("is null for a first menu, for another house's retirement, and for a different moment", async () => {
      expect((await makeService({ restaurant_menus: [active], menu_items: [] }).getMenu("rest-1")).changedSince).toBeNull();
      expect((await makeService({ restaurant_menus: [active, archived("rest-2", NOW)], menu_items: [] }).getMenu("rest-1")).changedSince).toBeNull();
      expect((await makeService({ restaurant_menus: [active, archived("rest-1", "2026-10-01T00:00:00Z")], menu_items: [] }).getMenu("rest-1")).changedSince).toBeNull();
    });

    it("a lookup that fails says changedSinceUnread, not null alone (ADR 0020)", async () => {
      const svc = makeService({ restaurant_menus: [active, archived("rest-1", NOW)], menu_items: [] }) as any;
      const real = svc.dbService.supabase.from;
      let reads = 0;
      svc.dbService.supabase.from = (t: string) => {
        const b = real(t);
        if (t !== "restaurant_menus" || ++reads < 2) return b;
        const failing: any = { select: () => failing, eq: () => failing, limit: () => failing, then: (res: any) => res({ data: null, error: { message: "timeout" } }) };
        return failing;
      };
      const r = await svc.getMenu("rest-1");
      expect(r.changedSince).toBeNull();
      expect(r.changedSinceUnread).toBe(true);
    });
  });

  it("returns an empty shape when the restaurant has no active menu", async () => {
    const service = makeService({ restaurant_menus: [], menu_items: [] });
    const result = await service.getMenu("rest-1");
    expect(result).toEqual({
      menuId: null,
      name: null,
      status: null,
      items: [],
      rawLineWithheld: true,
    });
  });

  it("returns the active menu's items scoped to that menu only", async () => {
    const service = makeService({
      restaurant_menus: [
        {
          id: "menu-1",
          restaurant_id: "rest-1",
          name: "Wine List",
          status: "active",
        },
        {
          id: "menu-2",
          restaurant_id: "rest-2",
          name: "Other",
          status: "active",
        },
      ],
      menu_items: [
        { id: "mi-1", menu_id: "menu-1", restaurant_id: "rest-1", name: "Opus One", category: "Red" },
        { id: "mi-2", menu_id: "menu-1", restaurant_id: "rest-1", name: "Sancerre", category: "White" },
        {
          id: "mi-3",
          menu_id: "menu-2",
          restaurant_id: "rest-2",
          name: "Should not appear",
          category: "Red",
        },
      ],
    });

    const result = await service.getMenu("rest-1");

    expect(result.menuId).toBe("menu-1");
    expect(result.items).toHaveLength(2);
    expect(result.items.map((i: any) => i.id).sort()).toEqual(["mi-1", "mi-2"]);
  });

  it("excludes a discarded line from the read (migration 20260922230100)", async () => {
    const service = makeService({
      restaurant_menus: [
        { id: "menu-1", restaurant_id: "rest-1", name: "Wine List", status: "active" },
      ],
      menu_items: [
        { id: "mi-1", menu_id: "menu-1", restaurant_id: "rest-1", name: "Opus One", category: "Red", status: "approved" },
        { id: "mi-2", menu_id: "menu-1", restaurant_id: "rest-1", name: "Gone", category: "Red", status: "discarded" },
      ],
    });

    const result = await service.getMenu("rest-1");
    expect(result.items.map((i: any) => i.id)).toEqual(["mi-1"]);
  });
});

/**
 * ADR 0309 option 1c, amended after the audit of #655 at 220e3747d (BLOCK):
 * a CSV line's raw line is the whole row, every unmapped column included
 * (csv-parser.service.ts:55), so it goes only to a role whose ROLE_POLICY row
 * sees money and suppliers (ADR 0145). Every member gets kitchen_line.
 *
 * The rows are built with the REAL CSV reader, so the stored string is the one
 * production stores. The fake ignores the column list and hands back every
 * fixture column, so these cases test the stripping itself, not the select.
 */
describe("MenusService line reads — a line's raw line is a holder's (ADR 0145 staff row)", () => {
  const CSV =
    "Name,Producer,Vintage,Type,Bottle,Cost,Supplier,Margin,Section\n" +
    "Barolo,Vietti,2019,red,120,38.50,Vini Ltd,68%,Wines\n" +
    "Tiramisu,,,,12,3.10,Metro,74%,Dessert\n";
  const SECRETS = ["38.50", "3.10", "Vini Ltd", "Metro", "68%", "74%"];
  /** Every column LINE_SELECT names except the raw line: what any member may be sent. */
  const MEMBER_KEYS = [
    "id", "name", "producer", "category", "vintage", "region", "country", "grape_variety",
    "by_glass_price", "bottle_price", "wine_library_id", "inventory_item_id", "source", "status",
    "price_flag", "price_flag_note", "created_at", "line_no", "description", "printed_marks", "printed_sizes", "printed_page", "printed_name_alt", "sold_out_until", "printed_options",
  ];
  const ROOT_KEYS = ["menuId", "name", "status", "items", "changedSince"];

  function house() {
    const [barolo, tiramisu] = new CsvParserService().parse(CSV);
    // Every LINE_SELECT column is present, so the exact key set of a line is
    // what the allowlist lets through, not what the fixture happened to hold.
    const line = (over: Row): Row => ({
      menu_id: "menu-1",
      restaurant_id: "rest-1",
      printed_page: null,
      producer: null,
      category: null,
      vintage: null,
      region: null,
      country: null,
      grape_variety: null,
      by_glass_price: null,
      bottle_price: null,
      wine_library_id: null,
      inventory_item_id: null,
      source: "csv",
      status: "approved",
      price_flag: null,
      price_flag_note: null,
      raw_extracted_text: null,
      created_at: "2026-10-07T10:00:00Z",
      line_no: null,
      description: null,
      printed_marks: null,
      printed_sizes: null,
      printed_name_alt: null,
      sold_out_until: null,
      printed_options: null,
      ...over,
    });
    return {
      barolo,
      tiramisu,
      service: makeService({
        restaurant_menus: [
          { id: "menu-1", restaurant_id: "rest-1", name: "Wine List", status: "active" },
        ],
        menu_items: [
          line({ id: "mi-1", name: "Barolo", producer: "Vietti", category: "red", bottle_price: 120, raw_extracted_text: barolo.raw_text }),
          line({ id: "mi-2", name: "Tiramisu", bottle_price: 12, raw_extracted_text: tiramisu.raw_text }),
          // A line added by hand keeps no raw line: nothing to withhold.
          line({ id: "mi-3", name: "Soave", category: "white", bottle_price: 40, source: "manual" }),
        ],
      }),
    };
  }
  const byName = (items: Array<Record<string, unknown>>, name: string) => items.find((l) => l.name === name)!;

  it("the CSV reader keeps the unmapped cost, supplier and margin cells in the raw line", () => {
    const { barolo, tiramisu } = house();
    expect(barolo.raw_text).toBe("Barolo,Vietti,2019,red,120,38.50,Vini Ltd,68%,Wines");
    expect(tiramisu.raw_text).toBe("Tiramisu,,,,12,3.10,Metro,74%,Dessert");
  });

  it("LINE_SELECT asks for exactly the member keys plus the raw line, which only lineForViewer may let out", () => {
    expect(LINE_SELECT.split(",").map((c) => c.trim()).sort()).toEqual([...MEMBER_KEYS, "raw_extracted_text", "review_notes"].sort());
    // review_notes is read only to say why a line is flagged (flag_reason,
    // flag_field); its text is never a member key.
    expect(MEMBER_LINE_KEYS as readonly string[]).not.toContain("review_notes");
    expect([...MEMBER_LINE_KEYS].sort()).toEqual([...MEMBER_KEYS].sort());
  });

  it("staff: the exact member keys, kitchen_line, and raw_line_withheld where a raw line is kept; no cell of the row", async () => {
    const { service } = house();
    const r: any = await service.getVersion("rest-1", "menu-1", { rawLine: seesRawLine("staff") });
    expect(Object.keys(r).sort()).toEqual(["items", "namesReadable", "namesReason", "rawLineWithheld", "version"]);
    expect(r.rawLineWithheld).toBe(true);
    const barolo = byName(r.items, "Barolo");
    const tiramisu = byName(r.items, "Tiramisu");
    const soave = byName(r.items, "Soave");
    expect(Object.keys(barolo).sort()).toEqual([...MEMBER_KEYS, "kitchen_line", "flag_reason", "flag_field", "raw_line_withheld"].sort());
    expect(Object.keys(tiramisu).sort()).toEqual([...MEMBER_KEYS, "kitchen_line", "flag_reason", "flag_field", "raw_line_withheld"].sort());
    expect(Object.keys(soave).sort()).toEqual([...MEMBER_KEYS, "kitchen_line", "flag_reason", "flag_field"].sort());
    expect(barolo.raw_line_withheld).toBe(true);
    // The kitchen split survives withholding: Tiramisu's only kitchen clue is
    // its unmapped "Dessert" cell.
    expect(barolo.kitchen_line).toBe(false);
    expect(tiramisu.kitchen_line).toBe(true);
    expect(soave.kitchen_line).toBe(false);
    // Sale prices still reach staff, as on main: withholding them is MENU-02.
    expect(barolo.bottle_price).toBe(120);
    // A second check on top of the key sets: no cell of the CSV row is anywhere.
    const text = JSON.stringify(r);
    for (const secret of SECRETS) expect(text).not.toContain(secret);
  });

  it("owner: the raw line itself, the same kitchen split, and no withheld markers", async () => {
    const { service, barolo: row } = house();
    const staff: any = await service.getVersion("rest-1", "menu-1", { rawLine: seesRawLine("staff") });
    const r: any = await service.getVersion("rest-1", "menu-1", { rawLine: seesRawLine("owner") });
    expect(Object.keys(r).sort()).toEqual(["items", "namesReadable", "namesReason", "version"]);
    const barolo = byName(r.items, "Barolo");
    expect(Object.keys(barolo).sort()).toEqual([...MEMBER_KEYS, "kitchen_line", "flag_reason", "flag_field", "raw_extracted_text"].sort());
    expect(barolo.raw_extracted_text).toBe(row.raw_text);
    expect(byName(r.items, "Soave").raw_extracted_text).toBeNull();
    for (const name of ["Barolo", "Tiramisu", "Soave"]) {
      expect(byName(r.items, name).kitchen_line).toBe(byName(staff.items, name).kitchen_line);
    }
  });

  it.each([null, undefined, "staff", "bartender", "STAFF", ""])("role %p: the raw line is withheld", async (role) => {
    const { service } = house();
    const r: any = await service.getVersion("rest-1", "menu-1", { rawLine: seesRawLine(role as any) });
    expect(r.rawLineWithheld).toBe(true);
    for (const line of r.items) expect(Object.keys(line)).not.toContain("raw_extracted_text");
  });

  it.each(["owner", "manager", "Manager", "admin"])("role %p: the raw line is sent", async (role) => {
    const { service, barolo: row } = house();
    const r: any = await service.getVersion("rest-1", "menu-1", { rawLine: seesRawLine(role) });
    expect(Object.keys(r)).not.toContain("rawLineWithheld");
    expect(byName(r.items, "Barolo").raw_extracted_text).toBe(row.raw_text);
  });

  it("getMenu: the exact root keys and the same withholding, and a call that names no view withholds", async () => {
    const { service } = house();
    for (const r of [await service.getMenu("rest-1"), await service.getMenu("rest-1", { rawLine: false })] as any[]) {
      expect(Object.keys(r).sort()).toEqual([...ROOT_KEYS, "rawLineWithheld"].sort());
      expect(r.rawLineWithheld).toBe(true);
      expect(Object.keys(byName(r.items, "Barolo")).sort()).toEqual([...MEMBER_KEYS, "kitchen_line", "flag_reason", "flag_field", "raw_line_withheld"].sort());
      expect(byName(r.items, "Tiramisu").kitchen_line).toBe(true);
      const text = JSON.stringify(r);
      for (const secret of SECRETS) expect(text).not.toContain(secret);
    }
    const holder: any = await service.getMenu("rest-1", { rawLine: true });
    expect(Object.keys(holder).sort()).toEqual([...ROOT_KEYS].sort());
  });

  it("a getVersion call that names no view withholds", async () => {
    const { service } = house();
    const r: any = await service.getVersion("rest-1", "menu-1");
    expect(r.rawLineWithheld).toBe(true);
    expect(JSON.stringify(r)).not.toContain("38.50");
  });

  it("getVersion starts the lines read before the row read settles (p14-s3)", async () => {
    const { service } = house();
    const s: any = service;
    let releaseRow: (v: unknown) => void = () => undefined;
    const realRow = s.readVersionRow.bind(s);
    s.readVersionRow = (...a: unknown[]) => new Promise((res) => { releaseRow = () => res(realRow(...a)); });
    const readLines = jest.spyOn(s, "readLines");
    const pending = service.getVersion("rest-1", "menu-1");
    await Promise.resolve();
    expect(readLines).toHaveBeenCalledTimes(1);
    expect(readLines).toHaveBeenCalledWith("menu-1", "rest-1", { rawLine: false });
    releaseRow(undefined);
    expect((await pending).items.length).toBe(3);
  });

  it("getVersion: a foreign id is still the 404 first, with the lines read scoped to the house and no unhandled rejection (p14-s3)", async () => {
    const { service } = house();
    const s: any = service;
    const readLines = jest.spyOn(s, "readLines").mockRejectedValue(new Error("lines down"));
    await expect(service.getVersion("rest-2", "menu-1")).rejects.toBeInstanceOf(NotFoundException);
    expect(readLines).toHaveBeenCalledWith("menu-1", "rest-2", { rawLine: false });
  });

  it("getVersion: a lines failure still surfaces when the row is fine (p14-s3)", async () => {
    const { service } = house();
    jest.spyOn(service as any, "readLines").mockRejectedValue(new Error("lines down"));
    await expect(service.getVersion("rest-1", "menu-1")).rejects.toThrow("lines down");
  });

  it("the plan and the current-menu union never carry the raw line", async () => {
    const { service } = house();
    expect(JSON.stringify(await service.planFor("rest-1", "menu-1"))).not.toContain("38.50");
    const current = await service.readCurrentMenus("rest-1");
    for (const line of current.lines) expect(Object.keys(line)).not.toContain("raw_extracted_text");
    expect(JSON.stringify(current)).not.toContain("38.50");
  });
});

/**
 * TENANT ISOLATION REGRESSION (found and fixed 2026-09-17, ADR 0160 sec110
 * item 7 build). Before this fix, `addMenuItem` trusted `dto.menuId` alone: a
 * caller authenticated for ANY restaurant could add a line to a DIFFERENT
 * restaurant's menu, because nothing compared `menu.restaurant_id` against
 * the caller's own. These tests fail on the pre-fix code (no
 * `callerRestaurantId` parameter, no comparison) and must keep failing if
 * that comparison is ever weakened or removed — see project memory
 * "checks-cannot-see-their-own-removal": a fix with no test for the exact
 * defect it closes is not verified, it is merely present.
 */
describe("MenusService.addMenuItem — tenant isolation", () => {
  // PR #446 (2026-09-25, over #434's 403): another house's menu id is the SAME
  // 404 as a missing one (ADR 0147), so the route cannot confirm that a
  // foreign id is a real menu; and nothing is written to it.
  it("404s a menu of another house, exactly as a missing one, and writes no line", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1" }],
      menu_items: [],
    };
    const service = makeService(tables);

    const foreign = service.addMenuItem(
      { menuId: "menu-1", name: "Should not land" } as any,
      "user-1",
      "rest-2",
    );
    await expect(foreign).rejects.toBeInstanceOf(NotFoundException);
    await expect(foreign).rejects.toThrow("Menu not found");
    await expect(
      service.addMenuItem(
        { menuId: "missing", name: "Should not land" } as any,
        "user-1",
        "rest-2",
      ),
    ).rejects.toThrow("Menu not found");
    expect(tables.menu_items).toHaveLength(0);
  });

  it("surfaces a failed menu read as an error, never as 'not found'", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1" }],
    };
    (tables as any).__readFails = [{ restaurant_menus: "statement timeout" }];
    const service = makeService(tables);

    const read = service.addMenuItem(
      { menuId: "menu-1", name: "x" } as any,
      "user-1",
      "rest-1",
    );
    await expect(read).rejects.toThrow(/statement timeout/);
    await expect(read).rejects.not.toBeInstanceOf(NotFoundException);
  });

  it("refuses a caller who carries no restaurant at all", async () => {
    const service = makeService({
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1" }],
    });

    await expect(
      service.addMenuItem(
        { menuId: "menu-1", name: "Should not land" } as any,
        "user-1",
        null,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("still 404s for a menu id that does not exist, before the tenant check runs", async () => {
    const service = makeService({ restaurant_menus: [] });

    await expect(
      service.addMenuItem(
        { menuId: "missing", name: "Should not land" } as any,
        "user-1",
        "rest-1",
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("MenusService.discardMenuItem (ADR 0160 sec110 item 7)", () => {
  it("soft-removes the line — status becomes 'discarded', the row stays, and getMenu stops serving it", async () => {
    const tables = {
      menu_items: [
        {
          id: "mi-1",
          menu_id: "menu-1",
          restaurant_id: "rest-1",
          name: "Opus One",
          category: "Red",
          status: "approved",
        },
      ],
      restaurant_menus: [
        { id: "menu-1", restaurant_id: "rest-1", name: "Wine List", status: "active" },
      ],
    };
    const service = makeService(tables);

    const result = await service.discardMenuItem("rest-1", "mi-1");
    expect(result).toEqual({ menuItemId: "mi-1", status: "discarded" });

    // The row stays — a soft remove, never a DELETE.
    expect(tables.menu_items).toHaveLength(1);
    expect(tables.menu_items[0].status).toBe("discarded");

    const menu = await service.getMenu("rest-1");
    expect(menu.items).toHaveLength(0);
  });

  it("404s rather than discarding a menu item that belongs to a different restaurant", async () => {
    const service = makeService({
      menu_items: [
        { id: "mi-1", menu_id: "menu-1", restaurant_id: "rest-1", status: "approved" },
      ],
    });

    await expect(service.discardMenuItem("rest-2", "mi-1")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("404s for a menu item id that does not exist", async () => {
    const service = makeService({ menu_items: [] });

    await expect(service.discardMenuItem("rest-1", "missing")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

/**
 * ADR 0193 -- PATCH /menus/items/:id had NO tenant check: the route names no
 * restaurant, and the service loaded the menu line by id alone. From this
 * build a price correction also re-prices the house's wine, so the hole is
 * closed first: the line is read scoped to the caller's own house (from the
 * JWT) and a foreign id is the same 404 as a missing one.
 */
describe("MenusService.reviewMenuItem — tenant isolation and the house price (ADR 0193)", () => {
  // The line's menu is the house's CURRENT one: only a current menu's price
  // correction reaches the house's own price (menu versions, ADR 0193).
  const CURRENT = () => ({ id: "menu-1", restaurant_id: "rest-1", status: "active" });
  const line = () => ({
    id: "mi-1",
    menu_id: "menu-1",
    restaurant_id: "rest-1",
    name: "Opus One",
    bottle_price: 60,
    by_glass_price: null,
    inventory_item_id: "inv-1",
    submission_id: null,
    status: "approved",
  });
  const changed = () => ({
    data: { outcome: "changed", bottle_price: 70, glass_price: null, previous_bottle: 60 },
    error: null,
  });

  it("404s for a menu line of ANOTHER house, and neither the line nor any price is touched", async () => {
    const calls: RpcCall[] = [];
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });

    await expect(
      service.reviewMenuItem("mi-1", "user-2", "rest-2", {
        fieldName: "bottle_price",
        newValue: "1",
      } as any),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tables.menu_items[0].bottle_price).toBe(60);
    expect(tables.menu_items[0].status).toBe("approved");
    expect(calls).toHaveLength(0);
  });

  it("surfaces a failed read of the line as an error, never as 'not found' (PR #446)", async () => {
    const tables: Record<string, Row[]> = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    (tables as any).__readFails = [{ menu_items: "statement timeout" }];
    const service = makeService(tables, { rpc: changed });
    const read = service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "name",
      newValue: "x",
    } as any);
    await expect(read).rejects.toThrow(/statement timeout/);
    await expect(read).rejects.not.toBeInstanceOf(NotFoundException);
  });

  it("refuses a session with no house on its token", async () => {
    const service = makeService({ menu_items: [line()], restaurant_menus: [CURRENT()] }, { rpc: changed });
    await expect(
      service.reviewMenuItem("mi-1", "user-1", null, {
        fieldName: "name",
        newValue: "x",
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  describe("the second printed name (printed_name_alt)", () => {
    const withAlt = () => ({ ...line(), name: "Lentil soup", printed_name_alt: "Mercimek çorbası" });
    const edit = async (newValue: string, fieldName = "printed_name_alt") => {
      const tables = { menu_items: [withAlt()], restaurant_menus: [CURRENT()] };
      const service = makeService(tables, { rpc: changed });
      const result = await service.reviewMenuItem("mi-1", "user-1", "rest-1", { fieldName, newValue } as any).catch((e) => e);
      return { tables, result };
    };

    it("a blank value clears a wrong alt: stored as none, and the page is told what was stored", async () => {
      const { tables, result } = await edit("   ");
      expect(tables.menu_items[0].printed_name_alt).toBeNull();
      expect(result).toMatchObject({ fieldName: "printed_name_alt", newValue: "" });
    });

    it("an alt that is the line's own name (case, Turkish I, spaces) is stored as none, never printed twice", async () => {
      const { tables } = await edit("  LENTIL   soup ");
      expect(tables.menu_items[0].printed_name_alt).toBeNull();
    });

    it("a real second name is stored trimmed", async () => {
      const { tables, result } = await edit("  Kırmızı   mercimek ");
      expect(tables.menu_items[0].printed_name_alt).toBe("Kırmızı mercimek");
      expect(result.newValue).toBe("Kırmızı mercimek");
    });

    it("over 200 characters is a worded 400 and nothing is written, never the column's 500", async () => {
      const { tables, result } = await edit("a".repeat(NAME_ALT_MAX + 1));
      expect(result).toBeInstanceOf(BadRequestException);
      expect(result.message).toMatch(/at most 200 characters/);
      expect(tables.menu_items[0].printed_name_alt).toBe("Mercimek çorbası");
    });

    it("the DTO lets an empty value through for this field only; any other blank field is a worded 400", async () => {
      const { validateSync } = await import("class-validator");
      const mk = (fieldName: string, newValue: string) => Object.assign(new ReviewMenuItemDto(), { fieldName, newValue });
      expect(validateSync(mk("printed_name_alt", ""))).toEqual([]);
      const { tables, result } = await edit("  ", "name");
      expect(result).toBeInstanceOf(BadRequestException);
      expect(tables.menu_items[0].name).toBe("Lentil soup");
    });
  });

  it("a price correction on the caller's own line writes the house's bottle price as 'import', by the person on the token", async () => {
    const calls: RpcCall[] = [];
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });

    const result = await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "$70",
    } as any);

    expect(tables.menu_items[0].bottle_price).toBe(70);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("set_house_menu_price");
    expect(calls[0][1]).toMatchObject({
      p_restaurant_id: "rest-1",
      p_inventory_id: "inv-1",
      p_set_bottle: true,
      p_bottle_price: 70,
      p_set_glass: false,
      p_change_source: "import",
      p_changed_by: "user-1",
    });
    expect(result.priceSync).toBe("changed");
  });

  it("a glass correction writes the glass price and leaves the bottle alone", async () => {
    const calls: RpcCall[] = [];
    const service = makeService({ menu_items: [line()], restaurant_menus: [CURRENT()] }, { rpc: changed, rpcCalls: calls });
    await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "by_glass_price",
      newValue: "14",
    } as any);
    expect(calls[0][1]).toMatchObject({ p_set_glass: true, p_glass_price: 14, p_set_bottle: false });
  });

  it("a line with no inventory row says so ('not_linked') and writes no price", async () => {
    const calls: RpcCall[] = [];
    const service = makeService(
      { menu_items: [{ ...line(), inventory_item_id: null }], restaurant_menus: [CURRENT()] },
      { rpc: changed, rpcCalls: calls },
    );
    const result = await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "70",
    } as any);
    expect(result.priceSync).toBe("not_linked");
    expect(calls).toHaveLength(0);
  });

  it("a refused price write is reported as 'failed' with the reason, never as success", async () => {
    const service = makeService(
      { menu_items: [line()], restaurant_menus: [CURRENT()] },
      { rpc: () => ({ data: null, error: { code: "P0002", message: "no inventory item" } }) },
    );
    const result = await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "70",
    } as any);
    expect(result.priceSync).toBe("failed");
    expect(result.priceSyncError).toMatch(/No wine of this house/);
  });

  // Menu r21: "45,50" was stored as 4550 and became the house's price.
  it("a decimal comma is a decimal: '45,50' sets 45.5 on the line and on the house", async () => {
    const calls: RpcCall[] = [];
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });
    const result = await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "45,50",
    } as any);
    expect(tables.menu_items[0].bottle_price).toBe(45.5);
    expect(calls[0][1]).toMatchObject({ p_bottle_price: 45.5 });
    expect(result.newValue).toBe("45.5");
  });

  it("a price it cannot read for sure is refused, and nothing is written", async () => {
    const calls: RpcCall[] = [];
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });
    for (const typed of ["-5", "1,250", "abc"]) {
      await expect(
        service.reviewMenuItem("mi-1", "user-1", "rest-1", { fieldName: "bottle_price", newValue: typed } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(tables.menu_items[0].bottle_price).toBe(60);
    expect(tables.menu_items[0].status).toBe("approved");
    expect(calls).toHaveLength(0);
  });

  it("a dish's price changes on its line only, and the reply says it is a kitchen line", async () => {
    const calls: RpcCall[] = [];
    const tables = {
      menu_items: [{ ...line(), name: "Tiramisu", category: "Desserts", inventory_item_id: null, bottle_price: 9 }],
      restaurant_menus: [CURRENT()],
    };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });
    const result = await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "11",
    } as any);
    expect(tables.menu_items[0].bottle_price).toBe(11);
    expect(result.priceSync).toBe("kitchen_line");
    expect(calls).toHaveLength(0);
  });

  it("a name correction writes no price", async () => {
    const calls: RpcCall[] = [];
    const service = makeService({ menu_items: [line()], restaurant_menus: [CURRENT()] }, { rpc: changed, rpcCalls: calls });
    const result = await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "name",
      newValue: "Opus One 2019",
    } as any);
    expect(calls).toHaveLength(0);
    expect(result.priceSync).toBeUndefined();
  });

  it("reads a decimal-comma price as written: '45,50' is 45.50, not 4550", async () => {
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed });
    await service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "45,50",
    } as any);
    expect(tables.menu_items[0].bottle_price).toBe(45.5);
  });

  it("refuses a price with two readings ('1.250') in words, and touches neither the line nor the house price", async () => {
    const calls: RpcCall[] = [];
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });
    const write = service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "1.250",
    } as any);
    await expect(write).rejects.toBeInstanceOf(BadRequestException);
    await expect(write).rejects.toThrow(/reads two ways/);
    await expect(write).rejects.toThrow(/could be 1250 or 1\.25/);
    expect(tables.menu_items[0].bottle_price).toBe(60);
    expect(tables.menu_items[0].status).toBe("approved");
    expect(calls).toHaveLength(0);
  });

  describe("the edit route reads a typed price with the one reader (menu r21 moved onto readMenuPrice, r107)", () => {
    const typeIt = async (raw: string) => {
      const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
      const service = makeService(tables, { rpc: changed });
      try {
        await service.reviewMenuItem("mi-1", "user-1", "rest-1", { fieldName: "bottle_price", newValue: raw } as any);
        return { value: tables.menu_items[0].bottle_price as number | null, error: "" };
      } catch (e: any) {
        expect(tables.menu_items[0].bottle_price).toBe(60);
        return { value: null, error: String(e.getResponse().message) };
      }
    };
    it("reads a dot or a comma decimal, thousands groups and a currency mark", async () => {
      const want: Array<[string, number]> = [
        ["70", 70], ["45.50", 45.5], ["45,5", 45.5], ["$70", 70], ["45 TL", 45], ["62,50", 62.5],
        ["1.250,00", 1250], ["1,250.00", 1250], ["45,50", 45.5], ["1,250.75", 1250.75], ["1.250.000", 1250000], ["0", 0],
      ];
      for (const [raw, value] of want) expect((await typeIt(raw)).value).toBe(value);
    });
    it("refuses a minus, letters, two decimals and a tail it cannot place, and says so", async () => {
      for (const raw of ["-5", "45.505", "abc", "", "12.5.1", "1,2.50", "1.250,505", ".5", "12 / 45", "₺ 1 250"]) {
        const r = await typeIt(raw);
        expect(r.value).toBeNull();
        expect(r.error).toMatch(/Nothing was changed/);
      }
    });
    it("refuses a space inside a price with a sentence that says so, never as 'two readings'", async () => {
      for (const raw of ["₺ 1 250", "1 250", "1 250,50", "12 450"]) {
        const r = await typeIt(raw);
        expect(r.value).toBeNull();
        expect(r.error).toContain("a space inside a price is not read; write 1250 or 1,250.00");
        expect(r.error).not.toMatch(/two ways/);
        expect(r.error).toMatch(/Nothing was changed/);
      }
      // a space beside the currency mark is still fine; '1.250' stays refused, '62,50' reads 62.5
      expect((await typeIt("45 TL")).value).toBe(45);
      expect((await typeIt("62,50")).value).toBe(62.5);
      expect((await typeIt("1.250")).error).toMatch(/could be 1250 or 1\.25/);
    });
    it("names both readings of a three-digit tail, and never guesses one", async () => {
      expect((await typeIt("1,250")).error).toMatch(/reads two ways: it could be 1250 or 1\.25/);
      expect((await typeIt("1.250")).error).toMatch(/could be 1250 or 1\.25/);
      expect((await typeIt("1.000")).error).toMatch(/could be 1000 or 1;/);
    });
  });

  it("refuses a price with a minus in front in words, and touches neither the line nor the house price", async () => {
    const calls: RpcCall[] = [];
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });
    const write = service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue: "-45",
    } as any);
    await expect(write).rejects.toBeInstanceOf(BadRequestException);
    await expect(write).rejects.toThrow(/below zero/);
    expect(tables.menu_items[0].bottle_price).toBe(60);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["100000000", /too large/],
    ["45.5555", /two decimal places/],
  ])("refuses the price %s in words (a 400, never a database 500), and touches nothing", async (newValue, words) => {
    const calls: RpcCall[] = [];
    const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
    const service = makeService(tables, { rpc: changed, rpcCalls: calls });
    const write = service.reviewMenuItem("mi-1", "user-1", "rest-1", {
      fieldName: "bottle_price",
      newValue,
    } as any);
    await expect(write).rejects.toBeInstanceOf(BadRequestException);
    await expect(write).rejects.toThrow(words);
    expect(tables.menu_items[0].bottle_price).toBe(60);
    expect(calls).toHaveLength(0);
  });

  it.each(["-5", "\u22125"])(
    "refuses a negative price (%s) in words, and touches neither the line nor the house price",
    async (newValue) => {
      const calls: RpcCall[] = [];
      const tables = { menu_items: [line()], restaurant_menus: [CURRENT()] };
      const service = makeService(tables, { rpc: changed, rpcCalls: calls });
      const write = service.reviewMenuItem("mi-1", "user-1", "rest-1", {
        fieldName: "bottle_price",
        newValue,
      } as any);
      await expect(write).rejects.toBeInstanceOf(BadRequestException);
      await expect(write).rejects.toThrow(/below zero/);
      expect(tables.menu_items[0].bottle_price).toBe(60);
      expect(calls).toHaveLength(0);
    },
  );
});

/**
 * ADR 0193 -- "it could be changed every time a menu is updated". Adding a
 * line (the same pipeline a scan or CSV import runs) used to insert the
 * inventory row with NO price, dropping the line's by_glass_price /
 * bottle_price. Now the line's prices reach the house, dated by the line.
 */
describe("MenusService -- a menu reads in its printed order (r108 menu-g14)", () => {
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: unknown[]) =>
      items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  const lineRow = (id: string, line_no: number | null, extra: Row = {}): Row => ({
    id,
    menu_id: "menu-1",
    restaurant_id: "rest-1",
    name: `Line ${id}`,
    status: "approved",
    line_no,
    ...extra,
  });
  const house = (lines: Row[]): Record<string, Row[]> => ({
    restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "active", name: "Wine List" }],
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_inventory: [],
    menu_items: lines,
  });

  it("a menu read as [C, A, B] comes back [C, A, B], an unnumbered line last", async () => {
    const service = makeService(house([lineRow("a", 1), lineRow("0-old", null), lineRow("b", 2), lineRow("c", 0)]));
    const menu = await service.getMenu("rest-1");
    expect(menu.items.map((l: any) => l.id)).toEqual(["c", "a", "b", "0-old"]);
  });

  it("a typed line goes after the menu's last place, a discarded line's place included, and reads last", async () => {
    const tables = house([lineRow("a", 0), lineRow("b", 1), lineRow("gone", 5, { status: "discarded" })]);
    const service = makeService(tables, { wineSubmissions });
    await service.addMenuItem({ menuId: "menu-1", name: "Typed" } as any, "user-1", "rest-1", true);
    const typed = tables.menu_items.find((l) => l.name === "Typed")!;
    expect(typed.line_no).toBe(6);
    const menu = await service.getMenu("rest-1");
    expect(menu.items.map((l: any) => l.name)).toEqual(["Line a", "Line b", "Typed"]);
  });

  it("a CSV read writes each line's place as it was read, 0..n-1", async () => {
    const tables: Record<string, Row[]> = { restaurants: [{ id: "rest-1", default_threshold_min: 3 }], restaurant_menus: [], menu_items: [], restaurant_inventory: [] };
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    await service.importMenu(
      { method: "csv", data: { csvContent: "name,category,bottle_price\nZinfandel,Red,40\nAlbarino,White,30\nMerlot,Red,35\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(tables.menu_items.map((l) => [l.name, l.line_no])).toEqual([
      ["Zinfandel", 0],
      ["Albarino", 1],
      ["Merlot", 2],
    ]);
  });

  it("a typed line on an empty menu is its first place", async () => {
    const tables = house([]);
    await makeService(tables, { wineSubmissions }).addMenuItem({ menuId: "menu-1", name: "First" } as any, "user-1", "rest-1", true);
    expect(tables.menu_items[0].line_no).toBe(0);
  });

  it("a typed line on a menu read before places were kept stays unnumbered, like its menu", async () => {
    const tables = house([lineRow("a", null), lineRow("b", null)]);
    await makeService(tables, { wineSubmissions }).addMenuItem({ menuId: "menu-1", name: "Typed" } as any, "user-1", "rest-1", true);
    expect(tables.menu_items.find((l) => l.name === "Typed")!.line_no).toBeNull();
  });
});

describe("MenusService -- a line keeps what the menu prints (r108 menu-g10)", () => {
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: unknown[]) =>
      items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  const tables = (): Record<string, Row[]> => ({
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_menus: [],
    menu_items: [],
    restaurant_inventory: [],
  });

  it("a read's description and its printed marks are stored; a mark not on the line's text is dropped", async () => {
    const t = tables();
    await makeService(t, { wineSubmissions }).importParsedItems(
      [
        { name: "Mercimek", category: "soup", description: "Red lentil, lemon", printed_marks: ["V", "GF"], raw_text: "Mercimek (V) red lentil, lemon 120" },
        { name: "Garden salad", printed_marks: ["V"], raw_text: "Garden salad 90" },
        { name: "Köfte", printed_marks: ["contains nuts"] },
      ] as any,
      "rest-1",
      "user-1",
      "scan",
    );
    const by = (n: string) => t.menu_items.find((l) => l.name === n)!;
    expect(by("Mercimek")).toMatchObject({ description: "Red lentil, lemon", printed_marks: ["V"] });
    expect(by("Garden salad").printed_marks).toBeNull();
    expect(by("Köfte").printed_marks).toBeNull();
  });

  it("r109 g3: a 20/35/70 cl rakı keeps its three printed sizes beside its bottle price; a size not on the line is dropped", async () => {
    const t = tables();
    const raw = "Yeni Rakı 20 cl 450 / 35 cl 700 / 70 cl 1250";
    const reply = await makeService(t, { wineSubmissions }).importParsedItems(
      [
        {
          name: "Yeni Rakı",
          category: "spirit",
          bottle_price: 1250,
          raw_text: raw,
          sizes: [
            { label: "20 cl", ml: 200, price: 450 },
            { label: "35 cl", ml: 350, price: "700" },
            { label: "70 cl", ml: 700, price: 1250 },
            { label: "100 cl", ml: 1000, price: 1700 },
          ],
        },
        { name: "Efes", category: "beer", by_glass_price: 90, sizes: [{ label: "33 cl", price: 90 }] },
      ] as any,
      "rest-1",
      "user-1",
      "scan",
    );
    const raki = t.menu_items.find((l) => l.name === "Yeni Rakı")!;
    expect(raki.printed_sizes).toEqual([
      { label: "20 cl", ml: 200, price: 450 },
      { label: "35 cl", ml: 350, price: 700 },
      { label: "70 cl", ml: 700, price: 1250 },
    ]);
    expect(raki).toMatchObject({ bottle_price: 1250, by_glass_price: null });
    // One size is not "sizes": the line's one price is its glass price, as before.
    expect(t.menu_items.find((l) => l.name === "Efes")!.printed_sizes).toBeNull();
    expect((reply as any).items.find((i: any) => i.name === "Yeni Rakı").printedSizes).toHaveLength(3);
  });

  it("a CSV Notes cell with cost and supplier text is not stored as printed marks", async () => {
    const t = tables();
    await makeService(t, { wineSubmissions, csvParser: new CsvParserService() }).importMenu(
      { method: "csv", data: { csvContent: "Ad,Notes,bottle_price\nSoave,\"Supplier Kavaklidere; cost 210 TL / reorder at 6\",40\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(t.menu_items[0].printed_marks ?? null).toBeNull();
  });

  it("a CSV's Description and Dietary columns are read, the marks as the row prints them", async () => {
    const t = tables();
    await makeService(t, { wineSubmissions, csvParser: new CsvParserService() }).importMenu(
      { method: "csv", data: { csvContent: "Ad,Açıklama,Dietary,bottle_price\nSoave,Crisp and dry,VG; GF,40\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(t.menu_items[0]).toMatchObject({ name: "Soave", description: "Crisp and dry", printed_marks: ["VG", "GF"] });
  });
});

describe("MenusService.addMenuItem — the line's prices reach the house (ADR 0193)", () => {
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: unknown[]) =>
      items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };

  it("an existing house wine gets the line's prices as 'import', dated NOW and naming the menu (never the line's created_at, L11)", async () => {
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "active" }],
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [{ id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1" }],
      menu_items: [],
    };
    const service = makeService(tables, {
      wineSubmissions,
      rpcCalls: calls,
      rpc: () => ({ data: { outcome: "changed", bottle_price: 62, glass_price: 14 }, error: null }),
    });

    const item = await service.addMenuItem(
      { menuId: "menu-1", name: "Opus One", bottle_price: 62, by_glass_price: 14 } as any,
      "user-1",
      "rest-1",
      true,
    );

    const priceCalls = calls.filter(([fn]) => fn === "set_house_menu_price");
    expect(priceCalls).toHaveLength(1);
    expect(priceCalls[0][1]).toMatchObject({
      p_restaurant_id: "rest-1",
      p_inventory_id: "inv-1",
      p_set_bottle: true,
      p_bottle_price: 62,
      p_set_glass: true,
      p_glass_price: 14,
      p_change_source: "import",
      p_changed_by: "user-1",
      p_effective_from: null,
      p_menu_id: "menu-1",
    });
    expect(item.priceSync).toBe("changed");
  });

  it("a kitchen line added to the CURRENT menu gets no house row and no price, and says so", async () => {
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "active" }],
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [],
      menu_items: [],
    };
    const service = makeService(tables, {
      wineSubmissions,
      rpcCalls: calls,
      rpc: () => ({ data: { outcome: "changed", bottle_price: 9, glass_price: null }, error: null }),
    });

    const item = await service.addMenuItem(
      { menuId: "menu-1", name: "Tiramisu", category: "dessert", bottle_price: 9 } as any,
      "user-1",
      "rest-1",
      true,
    );

    expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
    expect(tables.restaurant_inventory).toHaveLength(0);
    expect(item.priceSync).toBe("kitchen_line");
  });

  it("a new house wine is inserted WITHOUT a price, then priced through the writer (so its history names the person)", async () => {
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "active" }],
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [],
      menu_items: [],
    };
    const service = makeService(tables, {
      wineSubmissions,
      rpcCalls: calls,
      rpc: () => ({ data: { outcome: "changed", bottle_price: 62, glass_price: null }, error: null }),
    });

    await service.addMenuItem(
      { menuId: "menu-1", name: "Opus One", bottle_price: 62 } as any,
      "user-1",
      "rest-1",
      true,
    );

    expect(tables.restaurant_inventory).toHaveLength(1);
    const insertedRow = tables.restaurant_inventory[0];
    expect(insertedRow).not.toHaveProperty("menu_price_current");
    expect(insertedRow).not.toHaveProperty("menu_price_glass");
    const priceCalls = calls.filter(([fn]) => fn === "set_house_menu_price");
    expect(priceCalls).toHaveLength(1);
    expect(priceCalls[0][1]).toMatchObject({
      p_inventory_id: insertedRow.id,
      p_set_bottle: true,
      p_bottle_price: 62,
      p_set_glass: false,
      p_change_source: "import",
    });
  });

  it("a line older than the price in effect is reported 'stale' and changes nothing", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "active" }],
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [{ id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1" }],
      menu_items: [],
    };
    const service = makeService(tables, {
      wineSubmissions,
      rpc: () => ({
        data: { outcome: "stale", bottle_price: 70, current_since: "2026-09-21T11:00:00Z", current_source: "manual" },
        error: null,
      }),
    });
    const item = await service.addMenuItem(
      { menuId: "menu-1", name: "Opus One", bottle_price: 62 } as any,
      "user-1",
      "rest-1",
      true,
    );
    expect(item.priceSync).toBe("stale");
  });

  it("a line with no price writes none -- a scan that missed a column is not a decision to clear it", async () => {
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "active" }],
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [{ id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1", kind: "wine" }],
      menu_items: [],
    };
    const service = makeService(tables, { wineSubmissions, rpcCalls: calls, rpc: () => ({ data: null, error: null }) });
    const item = await service.addMenuItem(
      { menuId: "menu-1", name: "Opus One" } as any,
      "user-1",
      "rest-1",
      true,
    );
    expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
    expect(item.priceSync).toBe("no_price");
    // Round 6c answer 4, "Flag it": no price on the line, none at the house.
    expect(item.priceFlag).toBe("blank_no_house_price");
    expect(tables.menu_items[0].price_flag).toBe("blank_no_house_price");
    expect(tables.menu_items[0].price_flag_note).toMatch(/shows no price, and the house had no price for this wine either/);
  });
});

/**
 * MENU VERSIONS (ADR 0193; the founder, 2026-09-21, answer 7): newest scan
 * wins; an optional cadence tag and date; keep ALL menu extractions (the
 * source and the extracted lines); a current menu and the last one used; after
 * a read the person chooses whether it becomes current; either way it is kept.
 */
describe("MenusService — every menu read is kept as its own version", () => {
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: unknown[]) =>
      items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  const csv = "name,producer,bottle_price,by_glass_price\nOpus One,Opus,62,14\n";
  const base = () => ({
    restaurant_menus: [{ id: "menu-old", restaurant_id: "rest-1", status: "active" }] as Row[],
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }] as Row[],
    restaurant_inventory: [{ id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1", menu_price_current: 60 }] as Row[],
    menu_items: [] as Row[],
    user_onboarding_progress: [] as Row[],
    master_wine_library_submissions: [] as Row[],
  });

  it("r111 g3: a read keeps each line's second printed name; a spreadsheet keeps none", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, {
      wineSubmissions,
      csvParser: new CsvParserService(),
      scanParser: {
        parseWithWarnings: async () => ({
          items: [
            { name: "Mercimek çorbası", name_alt: "Lentil soup", category: "dessert", bottle_price: 180 },
            { name: "Pinot Gris / Grigio", bottle_price: 40 },
            { name: "Ayran", name_alt: "AYRAN", category: "dessert", bottle_price: 25 },
          ],
          warnings: [],
        }),
      },
    });
    const read = await service.importMenu(
      { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    await service.whenRead(read.menuId);
    const alt = (name: string) => tables.menu_items.find((l) => l.name === name)?.printed_name_alt;
    expect([alt("Mercimek çorbası"), alt("Pinot Gris / Grigio"), alt("Ayran")]).toEqual(["Lentil soup", null, null]);
    expect(tables.menu_items.some((l) => l.name === "Grigio")).toBe(false);
    // The review reply carries the name as kept, so the review row can show it.
    const status = await service.readStatus("rest-1", read.menuId);
    const said = (status.reply?.items ?? []) as Array<{ name: string; nameAlt?: string | null }>;
    expect(said.map((i) => [i.name, i.nameAlt ?? null]).sort()).toEqual(
      [["Ayran", null], ["Mercimek çorbası", "Lentil soup"], ["Pinot Gris / Grigio", null]],
    );

    await service.importMenu(
      { method: "csv", data: { csvContent: "name,name_alt,bottle_price\nKünefe,Kunafa,150\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(alt("Künefe")).toBeNull();

    // A typed line that carries a name_alt (a client past the DTO) keeps none either.
    await service.importMenu(
      { method: "manual", data: { items: [{ name: "Baklava", name_alt: "Baklawa", bottle_price: 120 }] }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(tables.menu_items.find((l) => l.name === "Baklava")).toBeTruthy();
    expect(alt("Baklava")).toBeNull();
  });

  it("r113 g2b: a read's printed options are kept on the row through resolveAndPersistItems, in the house's money only", async () => {
    const read = async (currency: string | null, lines: Row[]) => {
      const tables: Record<string, Row[]> = base();
      tables.restaurants[0].currency = currency;
      const service = makeService(tables, {
        wineSubmissions,
        csvParser: new CsvParserService(),
        scanParser: { parseWithWarnings: async () => ({ items: lines, warnings: [] }) },
      });
      const r = await service.importMenu(
        { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
        "user-1",
      );
      await service.whenRead(r.menuId);
      return { tables, service, menuId: r.menuId };
    };
    const burger = (over: Row = {}) => ({
      name: "Burger",
      category: "dessert",
      bottle_price: 300,
      raw_text: "Burger 300 - add cheddar +40, choice of fries or salad",
      options: [{ label: "add cheddar", price: "+40" }, { label: "choice of fries or salad" }],
      ...over,
    });

    const { tables, service, menuId } = await read("TRY", [burger()]);
    expect(tables.menu_items[0].printed_options).toEqual([
      { label: "add cheddar", delta_minor: 4000, price_kind: "add" },
      { label: "choice of fries or salad", delta_minor: null, price_kind: null },
    ]);
    // The review reply carries the options as kept, so the review row can show them.
    const status = await service.readStatus("rest-1", menuId);
    expect((status.reply?.items as Array<{ printedOptions?: unknown }>)[0].printedOptions).toEqual(tables.menu_items[0].printed_options);

    // A line printed in another money, or a house whose money is unknown, keeps labels only:
    // a stored delta is always the house money's minor units.
    for (const [house, line] of [["TRY", burger({ currency: "USD" })], [null, burger({ currency: "USD" })], [null, burger()]] as const) {
      const kept = (await read(house, [line])).tables.menu_items[0].printed_options as Array<{ delta_minor: unknown }>;
      expect(kept.map((o) => o.delta_minor)).toEqual([null, null]);
    }
    // The line's own money named and equal to the house's keeps its delta.
    const same = (await read("TRY", [burger({ currency: "₺" })])).tables.menu_items[0].printed_options as Array<{ delta_minor: unknown }>;
    expect(same[0].delta_minor).toBe(4000);
  });

  it("a kitchen line is never sent to the library: no library row, no submission, kept on the menu unlinked (menu walk 2026-11-11)", async () => {
    const tables: Record<string, Row[]> = base();
    const sent: string[] = [];
    const spy = {
      ...wineSubmissions,
      resolveLibraryWinesBatch: async (items: Array<{ name: string }>) => {
        sent.push(...items.map((i) => i.name));
        return items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 }));
      },
    };
    const service = makeService(tables, { wineSubmissions: spy, csvParser: new CsvParserService() });
    const r = await service.importMenu(
      {
        method: "csv",
        data: { csvContent: "name,category,bottle_price\nTiramisu,dessert,9\nOpus One,red,62\nSauternes 2015,dessert,80\n" },
        restaurantId: "rest-1",
      } as any,
      "user-1",
    );

    // The dish is not sent; the wine and the dessert WINE are, in menu order.
    expect(sent).toEqual(["Opus One", "Sauternes 2015"]);
    expect(r.items.map((i: any) => [i.name, i.matched])).toEqual([
      ["Tiramisu", false],
      ["Opus One", true],
      ["Sauternes 2015", true],
    ]);
    const tiramisu = tables.menu_items.find((l) => l.name === "Tiramisu")!;
    expect(tiramisu.wine_library_id).toBeNull();
    expect(tiramisu.submission_id ?? null).toBeNull();
    expect(tables.master_wine_library_submissions).toHaveLength(2);
    expect(tables.menu_items.find((l) => l.name === "Opus One")!.wine_library_id).toBe("mw-1");
  });

  it("a menu of kitchen lines only asks the library nothing", async () => {
    const tables: Record<string, Row[]> = base();
    let asked = 0;
    const spy = {
      ...wineSubmissions,
      resolveLibraryWinesBatch: async (items: unknown[]) => {
        asked += 1;
        return items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 }));
      },
    };
    const service = makeService(tables, { wineSubmissions: spy, csvParser: new CsvParserService() });
    const r = await service.importMenu(
      { method: "csv", data: { csvContent: "name,category,bottle_price\nTiramisu,dessert,9\nCaesar salad,food,12\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(asked).toBe(0);
    expect(r.items).toHaveLength(2);
    expect(tables.menu_items.every((l) => l.wine_library_id === null)).toBe(true);
    expect(tables.master_wine_library_submissions).toHaveLength(0);
  });

  it("a CSV line whose price is ambiguous (\"1,250\") is kept UNPRICED and said, never guessed (one reader, #2146)", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const r = await service.importMenu(
      { method: "csv", data: { csvContent: 'name,bottle_price\nRaki,"1,250"\nEfes,"4,50"\n' }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    const v = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(v.lines_extracted).toBe(2);
    const raki = tables.menu_items.find((l) => l.name === "Raki")!;
    expect(raki.bottle_price ?? null).toBeNull();
    expect(tables.menu_items.find((l) => l.name === "Efes")!.bottle_price).toBe(4.5);
    expect((r.notes ?? []).some((n) => n.reason === "two_readings")).toBe(true);
  });

  it("a read dish (kitchen_line true) is never sent to the library, whatever its section is called (r110 menu-g1)", async () => {
    const tables: Record<string, Row[]> = base();
    const sent: string[] = [];
    const spy = {
      ...wineSubmissions,
      resolveLibraryWinesBatch: async (items: Array<{ name: string }>) => {
        sent.push(...items.map((i) => i.name));
        return items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 }));
      },
    };
    const read = [
      { name: "Opus One", producer: "Opus", category: "red", bottle_price: 62 },
      ...readDishesOf([{ kind: "dish", name: "Mercimek çorbası", section: "Çorbalar", bottle_price: 180 }]),
      // The import's own contract: an item that says it is a kitchen line is one.
      { name: "Hünkar beğendi", category: "Ev yemekleri", bottle_price: 390, kitchen_line: true },
    ];
    const service = makeService(tables, {
      wineSubmissions: spy,
      scanParser: { parseWithWarnings: async () => ({ items: read, warnings: [] }) },
    });
    const r = await service.importMenu({ method: "scan", data: { imageBase64: "JVBERi0=" }, restaurantId: "rest-1" } as any, "user-1");
    await service.whenRead(r.menuId);
    expect(sent).toEqual(["Opus One"]);
    const soup = tables.menu_items.find((l) => l.name === "Mercimek çorbası")!;
    const plate = tables.menu_items.find((l) => l.name === "Hünkar beğendi")!;
    expect([soup.wine_library_id, plate.wine_library_id]).toEqual([null, null]);
    expect([soup.category, soup.bottle_price]).toEqual(["food", 180]);
    expect(tables.menu_items).toHaveLength(3);
    expect(tables.master_wine_library_submissions).toHaveLength(1);
  });

  it("a CSV read becomes a NEW draft version with its source, its lines as read, and who read it -- and touches no price", async () => {
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions, rpcCalls: calls, csvParser: new CsvParserService() });

    const r = await service.importMenu(
      { method: "csv", data: { csvContent: csv }, restaurantId: "rest-1", cadence: "monthly", menuDate: "2026-10" } as any,
      "user-1",
    );

    expect(r.current).toBe(false);
    expect(r.source).toEqual({ kept: true, failure: null });
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(version).toMatchObject({
      restaurant_id: "rest-1",
      status: "draft",
      cadence: "monthly",
      menu_date: "2026-10-01",
      menu_date_precision: "month",
      source_method: "csv",
      source_mime: "text/csv",
      lines_extracted: 1,
      extracted_by: "user-1",
    });
    expect(version.extraction).toEqual([expect.objectContaining({ name: "Opus One" })]);
    expect([r.warnings, version.read_warnings]).toEqual([[], []]);
    expect(version.source_path).toMatch(/^rest-1\/menus\/[0-9a-f]{64}\.csv$/);
    expect(tables.__storage[0]).toMatchObject({ bucket: "vendor-attachments", path: version.source_path });
    // The house's current menu is untouched, and no price moved.
    expect(tables.restaurant_menus.find((m) => m.id === "menu-old")!.status).toBe("active");
    expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
    expect(r.items[0].priceSync).toBe("not_current");
    // Lines are stored against the new version, not appended to the old menu.
    expect(tables.menu_items.every((l) => l.menu_id === r.menuId)).toBe(true);
  });

  it("a failed resolve keeps the version and its extraction, says why its lines are missing, and it cannot be made current (r102 menu-func-3)", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, {
      wineSubmissions: { ...wineSubmissions, resolveLibraryWinesBatch: async () => { throw new Error("library unreachable"); } },
      csvParser: new CsvParserService(),
    });
    await expect(service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1")).rejects.toThrow(/library unreachable/);
    const kept = tables.restaurant_menus.filter((m) => m.id !== "menu-old");
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ status: "draft" });
    expect(kept[0].extraction).toEqual([expect.objectContaining({ name: "Opus One" })]);
    expect(kept[0].source_failure).toMatch(/the lines could not be matched to wines: .*library unreachable/);
    expect(tables.menu_items).toHaveLength(0);
    await expect(service.makeCurrent("rest-1", kept[0].id as string, "user-2", "any")).rejects.toThrow(/A menu with no lines cannot be the current menu\. Nothing was changed/);
  });

  it("each kept menu is named for how it was read and its date, never 'Wine List' (r102 menu-func-5)", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const a = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1", menuDate: "2026-10" } as any, "user-1");
    const b = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    expect(tables.restaurant_menus.find((m) => m.id === a.menuId)!.name).toBe("Menu from a spreadsheet, 2026-10");
    expect(tables.restaurant_menus.find((m) => m.id === b.menuId)!.name).toBe("Menu from a spreadsheet");
  });

  it("a file already kept is read again and said to be the same file, naming the current menu when it is that one", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const first = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    expect((first.notes ?? []).some((n) => n.reason === "same_file")).toBe(false);

    const second = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    expect(second.notes).toEqual([{ row: 0, reason: "same_file", raw: "draft" }]);
    // Said, not refused: a second kept version exists.
    expect(tables.restaurant_menus.filter((m) => m.source_method === "csv")).toHaveLength(2);

    tables.restaurant_menus.find((m) => m.id === first.menuId)!.status = "active";
    const third = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    expect(third.notes).toEqual([{ row: 0, reason: "same_file", raw: "active" }]);
  });

  it("another house's menu of the same bytes is not this house's: nothing is said", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const r1 = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    tables.restaurant_menus.find((m) => m.id === r1.menuId)!.restaurant_id = "rest-2";
    const r2 = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    expect(r2.notes).toEqual([]);
  });

  it("a failed look-up of earlier reads is said, and the read still goes on", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const real = (service as any).dbService.supabase.from;
    (service as any).dbService.supabase.from = (t: string) => {
      const api = real(t);
      if (t !== "restaurant_menus") return api;
      const eq = api.eq.bind(api);
      api.eq = (c: string, v: any) => {
        if (c === "source_sha256") {
          const failing: any = { select: () => failing, eq: () => failing, limit: () => failing, then: (res: any) => res({ data: null, error: { message: "timeout" } }) };
          return failing;
        }
        return eq(c, v);
      };
      return api;
    };
    const r = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    expect(r.notes).toEqual([{ row: 0, reason: "same_file_unchecked", raw: "timeout" }]);
    expect(r.itemsExtracted).toBe(1);
  });

  it("a price the file read left blank is SAID on the reply, row by row, not only dropped", async () => {
    const service = makeService(base(), { wineSubmissions, csvParser: new CsvParserService() });
    const r = await service.importMenu(
      { method: "csv", data: { csvContent: "name;bottle_price\nOpus One;1.250\n;90\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(r.itemsExtracted).toBe(1);
    expect(r.notes).toEqual([
      { row: 2, reason: "two_readings", field: "bottle_price", raw: "1.250" },
      { row: 3, reason: "no_name" },
    ]);
  });

  // r111 menu-r111-1 (r110 WALK F2): a one-price sheet was kept with every line unpriced.
  it("a 'Name,Section,Price' sheet is kept with each line's section and price, and the read says it once", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const r = await service.importMenu(
      { method: "csv", data: { csvContent: "Name,Section,Price\nMercimek,Soups,\"180,50\"\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(r.notes).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Price" }]);
    const line = tables.menu_items.find((l) => l.menu_id === r.menuId && l.name === "Mercimek")!;
    expect(line).toMatchObject({ category: "Soups", bottle_price: 180.5 });
  });

  it("a source that could not be stored is SAID on the version, and the read is still kept", async () => {
    const tables: Record<string, Row[]> = { ...base(), __storageFails: ["bucket unavailable"] as any };
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const r = await service.importMenu({ method: "csv", data: { csvContent: csv }, restaurantId: "rest-1" } as any, "user-1");
    expect(r.source).toEqual({ kept: false, failure: SOURCE_NOT_TAKEN });
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(version.source_path).toBeNull();
    expect(version.source_failure).toBe(SOURCE_NOT_TAKEN); // the storage error goes to the log, not the page
    expect(version.cadence).toBeNull(); // not tagged is NULL, never a default
    expect(version.menu_date).toBeNull();
  });

  it("a date that is not on the calendar is refused BEFORE the billed read", async () => {
    const parse = jest.fn();
    const service = makeService(base(), { wineSubmissions, scanParser: { parse, parseWithWarnings: parse } });
    await expect(
      service.importMenu(
        { method: "scan", data: { imageBase64: "JVBERi0=" }, restaurantId: "rest-1", menuDate: "2026-02-30" } as any,
        "user-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(parse).not.toHaveBeenCalled();
  });

  it("a scan that WAITS (spend record unreadable) ends as a FAILED read that says why, with no line and no onboarding mark", async () => {
    const tables = base();
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => {
          throw new MenuReadWaitingException("This restaurant's AI spend record could not be read, so the menu read is waiting");
        },
      },
    });
    const r = await service.importMenu({ method: "scan", data: { imageBase64: "JVBERi0=" }, restaurantId: "rest-1" } as any, "user-1");
    expect(r.reading).toBe(true);
    await service.whenRead(r.menuId);
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(version).toMatchObject({ status: "draft", read_state: "failed", lines_extracted: 0 });
    expect(version.read_failure).toMatch(/menu read is waiting/);
    expect(tables.menu_items).toHaveLength(0);
  });

  it("a scan writes each line's printed page and the review carries it; a CSV line has none (r110 menu-g4)", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => ({
          items: [
            { name: "Opus One", bottle_price: 62, printed_page: 9 },
            { name: "Soave", bottle_price: 40, printed_page: null },
          ],
          warnings: [],
        }),
      },
    });
    const r = await service.importMenu({ method: "scan", data: { imageBase64: "JVBERi0=" }, restaurantId: "rest-1" } as any, "user-1");
    await service.whenRead(r.menuId);
    expect(tables.menu_items.map((l) => [l.name, l.printed_page])).toEqual([
      ["Opus One", 9],
      ["Soave", null],
    ]);
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect((version.read_reply as any).items.map((i: any) => [i.name, i.printedPage])).toEqual([
      ["Opus One", 9],
      ["Soave", null],
    ]);

    const csvTables: Record<string, Row[]> = base();
    const csvService = makeService(csvTables, { wineSubmissions, csvParser: new CsvParserService() });
    await csvService.importMenu({ method: "csv", data: { csvContent: "name,bottle_price\nOpus One,62\n" }, restaurantId: "rest-1" } as any, "user-1");
    expect(csvTables.menu_items[0].printed_page).toBeNull();
  });

  it("a scan keeps its photo/PDF under the house, content-addressed, with the sniffed type", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => ({ items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] }),
      },
    });
    const pdf = Buffer.from("%PDF-1.7 fake").toString("base64");
    const r = await service.importMenu({ method: "scan", data: { imageBase64: pdf }, restaurantId: "rest-1" } as any, "user-1");
    // Kept at once, before the read: a read cut off later still names its file.
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(version).toMatchObject({ source_method: "scan", source_mime: "application/pdf", read_state: "reading" });
    expect(version.source_path).toMatch(/^rest-1\/menus\/[0-9a-f]{64}\.pdf$/);
    await service.whenRead(r.menuId);
    expect(version.read_state).toBe("done");
  });

  it("r113 menu-g6: a split scan stores its pages done on the version as each chunk ends", async () => {
    const tables: Record<string, Row[]> = base();
    let seen: unknown = "not read";
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async (_f: string, _h: string, say?: (p: { pagesDone: number; pagesTotal: number }) => void) => {
          say?.({ pagesDone: 0, pagesTotal: 14 });
          say?.({ pagesDone: 6, pagesTotal: 14 });
          await new Promise((r) => setTimeout(r, 0));
          seen = tables.restaurant_menus.find((m) => m.read_state === "reading")?.read_progress;
          return { items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] };
        },
      },
    });
    const pdf = Buffer.from("%PDF-1.7 fake").toString("base64");
    const r = await service.importMenu({ method: "scan", data: { imageBase64: pdf }, restaurantId: "rest-1" } as any, "user-1");
    await service.whenRead(r.menuId);
    expect(seen).toEqual({ pagesDone: 6, pagesTotal: 14 });
  });

  // Proposal-menu step 1c: ADR 0213 #17 and ADR 0193 item 7.
  it("a partial scan keeps WHICH pages it could not read, on the version and in the finished read", async () => {
    const tables: Record<string, Row[]> = {
      ...base(),
      user_onboarding_progress: [{ id: "p-1", restaurant_id: "rest-1", menu_uploaded: false }],
    };
    const warnings = [{ kind: "chunk_failed", pages: { first: 11, last: 20 } }];
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => ({ items: [{ name: "Opus One", bottle_price: 62 }], warnings }),
      },
    });
    const pdf = Buffer.from("%PDF-1.7 fake").toString("base64");
    const r = await service.importMenu({ method: "scan", data: { imageBase64: pdf }, restaurantId: "rest-1" } as any, "user-1");
    await service.whenRead(r.menuId);
    const read = await service.readStatus("rest-1", r.menuId);
    expect(read.state).toBe("done");
    expect(read.reply!.warnings).toEqual(warnings);
    expect(read.reply!.items).toEqual([expect.objectContaining({ name: "Opus One" })]);
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(version.read_warnings).toEqual(warnings);
    expect(version.extraction).toEqual([{ name: "Opus One", bottle_price: 62 }]);
    const listed = await service.listVersions("rest-1");
    const v = listed.versions.find((x) => x.menuId === r.menuId)!;
    expect([v.readWarnings, v.readState]).toEqual([warnings, "done"]);
    // A read is a draft, not the house's menu: the setup's menu step waits for make-current (r103 menu-2).
    expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
  });

  // QA B-5: a read with no line used to make a "Wine List" draft and answer 200
  // with itemsExtracted 0. A spreadsheet or typed lines are refused, and nothing
  // is written. A scan is read in the background, so its file and version are
  // already kept: it ends as a FAILED read saying it read nothing.
  it("a read that found no line: a sheet or typed lines are REFUSED and nothing is kept; a scan ends FAILED, saying so", async () => {
    const tables: Record<string, Row[]> = {
      ...base(),
      user_onboarding_progress: [{ id: "p-1", restaurant_id: "rest-1", menu_uploaded: false }],
    };
    const before = tables.restaurant_menus.length;
    const warnings = [{ kind: "chunk_failed", pages: { first: 1, last: 10 } }];
    const service = makeService(tables, {
      wineSubmissions,
      csvParser: new CsvParserService(),
      scanParser: { parseWithWarnings: async () => ({ items: [], warnings }) },
    });
    for (const data of [{ method: "csv", data: { csvContent: "name,price\n" } }, { method: "manual", data: { items: [] } }]) {
      const e: any = await service.importMenu({ ...data, restaurantId: "rest-1" } as any, "user-1").catch((x: unknown) => x);
      expect(e?.getStatus?.()).toBe(422);
      expect(String(e.getResponse().message)).toMatch(/so no menu was kept/);
    }
    expect(tables.restaurant_menus).toHaveLength(before);
    expect(tables.__storage ?? []).toHaveLength(0);

    const pdf = Buffer.from("%PDF-1.7 fake").toString("base64");
    const r = await service.importMenu({ method: "scan", data: { imageBase64: pdf }, restaurantId: "rest-1" } as any, "user-1");
    await service.whenRead(r.menuId);
    const read = await service.readStatus("rest-1", r.menuId);
    expect(read).toMatchObject({ state: "failed", warnings, reply: null });
    expect(read.failure).toMatch(/^No line could be read from this file\./);
    expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
  });

  it("a spreadsheet import keeps its draft without ticking the setup's menu step (r103 menu-2)", async () => {
    const tables: Record<string, Row[]> = {
      ...base(),
      user_onboarding_progress: [{ id: "p-1", restaurant_id: "rest-1", menu_uploaded: false }],
    };
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const spy = jest.spyOn(service as any, "markMenuUploaded");
    const r: any = await service.importMenu(
      { method: "csv", data: { csvContent: "name,bottle_price\nOpus One,62\n" }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    expect(r.itemsExtracted).toBeGreaterThan(0);
    expect(spy).not.toHaveBeenCalled();
    expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
  });

  describe("makeCurrent — the person's choice, then the menu's prices reach the house", () => {
    const makeCurrentRpc = (tables: Record<string, Row[]>) => (fn: string, args: Row) => {
      if (fn === "make_menu_current") {
        const menu = tables.restaurant_menus.find((m) => m.id === args.p_menu_id && m.restaurant_id === args.p_restaurant_id);
        if (!menu) return { data: null, error: { code: "P0002", message: "no menu" } };
        if (menu.status === "active") {
          return { data: { outcome: "already_current", previous_menu_ids: [], made_current_at: menu.made_current_at ?? null }, error: null };
        }
        const prev = tables.restaurant_menus.filter((m) => m.restaurant_id === args.p_restaurant_id && m.status === "active");
        for (const m of prev) Object.assign(m, { status: "archived", retired_by: args.p_actor, retired_at: "2026-09-21T12:00:00Z" });
        Object.assign(menu, { status: "active", made_current_by: args.p_actor, made_current_at: "2026-09-21T12:00:00Z" });
        return {
          data: { outcome: "made_current", previous_menu_ids: prev.map((m) => m.id), made_current_at: "2026-09-21T12:00:00Z" },
          error: null,
        };
      }
      if (fn === "set_house_menu_price") return { data: { outcome: "changed", held: [] }, error: null };
      return { data: null, error: { message: `no rpc ${fn}` } };
    };

    async function readThenChoose(lines: Row[]) {
      const calls: RpcCall[] = [];
      const tables: Record<string, Row[]> = base();
      const service = makeService(tables, {
        wineSubmissions,
        rpcCalls: calls,
        rpc: makeCurrentRpc(tables),
        scanParser: { parseWithWarnings: async () => ({ items: lines, warnings: [] }) },
      });
      const read = await service.importMenu(
        { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
        "user-1",
      );
      // A scan reads in the background; the choice is made once it is done.
      await service.whenRead(read.menuId);
      return { calls, tables, service, read };
    }

    /** The plan the page showed, then the choice naming it (L13). */
    const choose = async (service: MenusService, menuId: string, house = "rest-1", user = "user-2") =>
      service.makeCurrent(house, menuId, user, (await service.planFor(house, menuId)).fingerprint);

    it("switches the current menu, archives the old one, and carries the lines' prices by the chooser", async () => {
      const { calls, tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64, by_glass_price: 15 }]);
      const r = await choose(service, read.menuId);

      expect(r).toMatchObject({ outcome: "made_current", previousMenuIds: ["menu-old"], lines: 1, priceSync: { changed: 1 }, flagged: 0, failed: [] });
      expect(tables.restaurant_menus.find((m) => m.id === "menu-old")).toMatchObject({ status: "archived", retired_by: "user-2" });
      const price = calls.filter(([fn]) => fn === "set_house_menu_price");
      expect(price).toHaveLength(1);
      expect(price[0][1]).toMatchObject({
        p_inventory_id: "inv-1",
        p_bottle_price: 64,
        p_glass_price: 15,
        p_change_source: "import",
        p_changed_by: "user-2",
        // ADR 0193 round 3, L11 (this assertion was flipped): dated by the
        // CHOICE, never by the line's created_at, and naming the menu.
        p_effective_from: "2026-09-21T12:00:00Z",
        p_menu_id: read.menuId,
      });
      expect(r.madeCurrentAt).toBe("2026-09-21T12:00:00Z");
      expect(tables.menu_items[0].inventory_item_id).toBe("inv-1");
    });

    it("r109 g3: a line with printed sizes carries its bottle and glass price only; no size moves a house price", async () => {
      const sizes = [
        { label: "20 cl", ml: 200, price: 450 },
        { label: "35 cl", ml: 350, price: 700 },
      ];
      const withSizes = await readThenChoose([{ name: "Opus One", bottle_price: 64, by_glass_price: 15, raw_text: "Opus One 20 cl 450 35 cl 700", sizes }]);
      const without = await readThenChoose([{ name: "Opus One", bottle_price: 64, by_glass_price: 15, raw_text: "Opus One 20 cl 450 35 cl 700" }]);
      expect(withSizes.tables.menu_items[0].printed_sizes).toEqual(sizes);
      const planOf = async (x: typeof withSizes) =>
        (await x.service.planFor("rest-1", x.read.menuId)).lines.map(({ menuItemId: _id, ...l }: any) => l);
      expect(await planOf(withSizes)).toEqual(await planOf(without));
      await choose(withSizes.service, withSizes.read.menuId);
      const price = withSizes.calls.filter(([fn]) => fn === "set_house_menu_price");
      expect(price).toHaveLength(1);
      expect(price[0][1]).toMatchObject({ p_bottle_price: 64, p_glass_price: 15 });
      for (const size of sizes) expect(JSON.stringify(price[0][1])).not.toContain(String(size.price));
    });

    it("r110 menu-r110-5: no size enters the plan's fingerprint; a size read differently is the same plan, and the choice still goes through", async () => {
      const sizes = [
        { label: "20 cl", ml: 200, price: 450 },
        { label: "35 cl", ml: 350, price: 700 },
      ];
      const x = await readThenChoose([{ name: "Opus One", bottle_price: 64, by_glass_price: 15, raw_text: "Opus One 20 cl 450 35 cl 700 70 cl 1200", sizes }]);
      const before = await x.service.planFor("rest-1", x.read.menuId);
      x.tables.menu_items[0].printed_sizes = [...sizes, { label: "70 cl", ml: 700, price: 1200 }];
      const after = await x.service.planFor("rest-1", x.read.menuId);
      expect(after.fingerprint).toBe(before.fingerprint);
      x.tables.menu_items[0].printed_sizes = null;
      expect((await x.service.planFor("rest-1", x.read.menuId)).fingerprint).toBe(before.fingerprint);
      await expect(x.service.makeCurrent("rest-1", x.read.menuId, "user-2", before.fingerprint)).resolves.toMatchObject({ outcome: "made_current" });
    });

    it("r113 menu-r113-7: a line's printed options never reach the plan, its fingerprint or the carry", async () => {
      const x = await readThenChoose([{ name: "Opus One", bottle_price: 64, by_glass_price: 15 }]);
      const planOf = async () => {
        const p = await x.service.planFor("rest-1", x.read.menuId);
        return { fingerprint: p.fingerprint, lines: p.lines, counts: p.counts };
      };
      x.tables.menu_items[0].printed_options = null;
      const without = await planOf();
      x.tables.menu_items[0].printed_options = [
        { label: "add cheddar", delta_minor: 98700, price_kind: "add" },
        { label: "large", delta_minor: 55500, price_kind: "replace" },
      ];
      const withOptions = await planOf();
      expect(withOptions).toEqual(without);
      await choose(x.service, x.read.menuId);
      const price = x.calls.filter(([fn]) => fn === "set_house_menu_price");
      expect(price).toHaveLength(1);
      expect(price[0][1]).toMatchObject({ p_bottle_price: 64, p_glass_price: 15 });
      expect(JSON.stringify(x.calls)).not.toMatch(/987|555|cheddar|large/);
    });

    it("r115 menu-g1: a misread price is said on the plan, never fingerprinted, and never refuses the choice", async () => {
      // The house has 60; the menu reads 0.60: a decimal point two places off.
      const x = await readThenChoose([{ name: "Opus One", bottle_price: 0.6 }]);
      const plan = await x.service.planFor("rest-1", x.read.menuId);
      expect(plan.misread).toEqual([
        expect.objectContaining({ name: "Opus One", line: "wine", kind: "bottle", menuMinor: 60, baseMinor: 6000, how: "decimal", factor: 100, lower: true }),
      ]);
      // makeCurrent recomputes the plan WITHOUT the misread list and compares fingerprints:
      // the choice going through proves the list is not in the fingerprint.
      await expect(x.service.makeCurrent("rest-1", x.read.menuId, "user-2", plan.fingerprint)).resolves.toMatchObject({ outcome: "made_current" });
    });

    it("a kitchen line stays on the menu and is carried nowhere: not in the plan's prices, no house row, no price", async () => {
      const { calls, tables, service, read } = await readThenChoose([
        { name: "Opus One", bottle_price: 64, by_glass_price: 15 },
        { name: "Tiramisu", category: "dessert", bottle_price: 9, raw_text: "Tiramisu 9" },
      ]);
      const plan = await service.planFor("rest-1", read.menuId);
      expect(plan.lines.map((l) => l.name)).toEqual(["Opus One"]);
      expect(plan.kitchenLines).toEqual([{ menuItemId: expect.any(String), name: "Tiramisu" }]);
      expect(plan.counts.new_wine + plan.counts.change + plan.counts.unchanged).toBe(2);

      const inventoryBefore = tables.restaurant_inventory.length;
      const r = await service.makeCurrent("rest-1", read.menuId, "user-2", plan.fingerprint);
      expect(r.priceSync).toEqual({ changed: 1, kitchen_line: 1 });
      const price = calls.filter(([fn]) => fn === "set_house_menu_price");
      expect(price).toHaveLength(1);
      expect(price[0][1]).toMatchObject({ p_bottle_price: 64 });
      expect(tables.restaurant_inventory).toHaveLength(inventoryBefore);
      const tiramisu = tables.menu_items.find((m) => m.name === "Tiramisu")!;
      expect(tiramisu.inventory_item_id ?? null).toBeNull();
      expect(tiramisu.status).not.toBe("discarded");
    });

    it("2d: the plan lists what the current menu has and this file does not, and choosing it leaves them as they are (L12)", async () => {
      const calls: RpcCall[] = [];
      const tables: Record<string, Row[]> = base();
      tables.restaurant_inventory.push(
        { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Barolo", menu_price_current: 80, menu_price_glass: null, is_active: true },
      );
      tables.house_price_locks = [
        { id: "lock-1", restaurant_id: "rest-1", inventory_id: "inv-2", kind: "bottle", locked_price: 80, locked_by: "user-1", locked_at: "2026-09-01T00:00:00Z", released_at: null },
      ];
      const old = (id: string, over: Row) => ({ id, menu_id: "menu-old", restaurant_id: "rest-1", status: "approved", created_at: "2026-09-01T00:00:00Z", ...over });
      tables.menu_items.push(
        old("old-1", { name: "Opus One", wine_library_id: "mw-1", bottle_price: 60 }),
        old("old-2", { name: "Barolo", wine_library_id: "mw-2", bottle_price: 80 }),
        old("old-3", { name: "House red", wine_library_id: null, bottle_price: 30 }),
        old("old-4", { name: "RAKI", wine_library_id: null, bottle_price: 40 }),
        old("old-5", { name: "Tiramisu", category: "dessert", wine_library_id: null, bottle_price: 9 }),
      );
      const service = makeService(tables, {
        wineSubmissions,
        rpcCalls: calls,
        rpc: makeCurrentRpc(tables),
        scanParser: {
          parseWithWarnings: async () => ({
            items: [{ name: "Opus One", bottle_price: 64 }, { name: "Rakı", bottle_price: 45 }],
            warnings: [],
          }),
        },
      });
      const read = await service.importMenu(
        { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
        "user-1",
      );
      // A scan is read in the background on the #1086 chain (whenRead); here it is not.
      await (service as any).whenRead?.(read.menuId);

      const plan = await service.planFor("rest-1", read.menuId);
      // Barolo (linked, locked) and the unlinked House red are not on this file.
      // Opus One is (same wine); RAKI is (same name, Turkish i folded); a
      // kitchen line is never a wine that left the list.
      expect(plan.notOnThisFile).toEqual([
        {
          menuItemId: "old-2",
          name: "Barolo",
          producer: null,
          vintage: null,
          wineLibraryId: "mw-2",
          inventoryId: "inv-2",
          bottle: 80,
          glass: null,
          locked: ["bottle"],
          active: true,
        },
        expect.objectContaining({ menuItemId: "old-3", name: "House red", wineLibraryId: null, inventoryId: null, locked: [], active: null }),
      ]);

      const r = await service.makeCurrent("rest-1", read.menuId, "user-2", plan.fingerprint);
      expect(r.outcome).toBe("made_current");
      // Nothing was written for Barolo: its row, price and lock stand.
      expect(calls.filter(([fn, a]) => fn === "set_house_menu_price" && a.p_inventory_id === "inv-2")).toHaveLength(0);
      expect(tables.restaurant_inventory.find((i) => i.id === "inv-2")).toMatchObject({ menu_price_current: 80, is_active: true });
      expect(tables.house_price_locks[0].released_at).toBeNull();
    });

    it("2d: two linked lines of one name are compared by the wine, so a vintage change is listed; an unlinked side still matches by name", async () => {
      // Every line this file reads resolves to mw-1 (wineSubmissions).
      const { tables, service, read } = await readThenChoose([{ name: "Barolo", vintage: "2018", bottle_price: 95 }]);
      tables.restaurant_inventory.push(
        { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Barolo", menu_price_current: 80, menu_price_glass: null, is_active: true },
      );
      const old = (id: string, over: Row) => ({ id, menu_id: "menu-old", restaurant_id: "rest-1", status: "approved", ...over });
      tables.menu_items.push(
        // The 2015 Barolo is another library wine: choosing this menu does not carry mw-2.
        old("old-1", { name: "Barolo", vintage: "2015", wine_library_id: "mw-2", bottle_price: 80 }),
        // An unlinked line of the same name may be this wine: it is on this file.
        old("old-2", { name: "BAROLO", wine_library_id: null, bottle_price: 70 }),
      );
      const plan = await service.planFor("rest-1", read.menuId);
      expect(plan.notOnThisFile).toEqual([
        expect.objectContaining({ menuItemId: "old-1", name: "Barolo", vintage: "2015", wineLibraryId: "mw-2", inventoryId: "inv-2", bottle: 80, active: true }),
      ]);
    });

    it("2d: a wine whose house row is deleted or inactive is listed as no longer sold, its prices as they stand", async () => {
      const { tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
      tables.restaurant_inventory.push(
        { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Barolo", menu_price_current: 80, menu_price_glass: null, is_active: true, deleted_at: "2026-10-01T00:00:00Z" },
        { id: "inv-3", restaurant_id: "rest-1", master_wine_id: "mw-3", wine_name: "Chianti", menu_price_current: 40, menu_price_glass: 9, is_active: false },
      );
      const old = (id: string, over: Row) => ({ id, menu_id: "menu-old", restaurant_id: "rest-1", status: "approved", ...over });
      tables.menu_items.push(
        old("old-1", { name: "Barolo", wine_library_id: "mw-2", bottle_price: 80 }),
        old("old-2", { name: "Chianti", wine_library_id: "mw-3", bottle_price: 40 }),
      );
      const plan = await service.planFor("rest-1", read.menuId);
      expect(plan.notOnThisFile.map((n) => [n.menuItemId, n.inventoryId, n.bottle, n.active])).toEqual([
        ["old-1", "inv-2", 80, false],
        ["old-2", "inv-3", 40, false],
      ]);
    });

    it("2d: a menu chosen again lists nothing as 'not on this file', and the list is part of the fingerprint", async () => {
      const { tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
      tables.menu_items.push({ id: "old-9", menu_id: "menu-old", restaurant_id: "rest-1", name: "Barolo", wine_library_id: "mw-2", status: "approved" });
      const before = await service.planFor("rest-1", read.menuId);
      expect(before.notOnThisFile.map((n) => n.name)).toEqual(["Barolo"]);
      // The current menu changes under the page: the plan it showed is no longer true.
      tables.menu_items.push({ id: "old-10", menu_id: "menu-old", restaurant_id: "rest-1", name: "Chianti", wine_library_id: "mw-3", status: "approved" });
      const err: any = await service
        .makeCurrent("rest-1", read.menuId, "user-2", before.fingerprint)
        .catch((e: unknown) => e);
      expect(err?.getStatus?.()).toBe(409);
      // Once current, there is nothing it replaces.
      await choose(service, read.menuId);
      expect((await service.planFor("rest-1", read.menuId)).notOnThisFile).toEqual([]);
    });

    it("r111 g2: the plan says what changes for the dishes, and that list never moves the fingerprint", async () => {
      const { tables, service, read } = await readThenChoose([
        { name: "Tiramisu", category: "dessert", bottle_price: 11 },
        { name: "Opus One", bottle_price: 64 },
      ]);
      tables.menu_items.push({ id: "old-t", menu_id: "menu-old", restaurant_id: "rest-1", name: "Tiramisu", category: "dessert", bottle_price: 9, status: "approved" });
      const before = await service.planFor("rest-1", read.menuId);
      expect(before.kitchenChanges?.changed).toEqual([
        { name: "Tiramisu", section: "dessert", priceKind: "bottle", wasMinor: 900, nowMinor: 1100, how: "moved" },
      ]);
      // The old dish's price moves under the page: the list differs, the plan does not.
      tables.menu_items.find((l) => l.id === "old-t")!.bottle_price = 10;
      const after = await service.planFor("rest-1", read.menuId);
      expect(after.kitchenChanges?.changed[0].wasMinor).toBe(1000);
      expect(after.fingerprint).toBe(before.fingerprint);
      const r = await service.makeCurrent("rest-1", read.menuId, "user-2", before.fingerprint);
      expect(r).toBeTruthy();
      // Once current, there is nothing it replaces.
      expect((await service.planFor("rest-1", read.menuId)).kitchenChanges).toBeNull();
    });

    describe("2e: make-current writes in batches, the price still per line (L4, L27)", () => {
      /** The write-back the migration adds, against the fake's tables: only the named keys, only this house. */
      const writeBack = (tables: Record<string, Row[]>, args: Row) => {
        let n = 0;
        for (const r of args.p_rows as Row[]) {
          const row = tables.menu_items.find((m) => m.id === r.id && m.restaurant_id === args.p_restaurant_id);
          if (!row) continue;
          for (const k of ["inventory_item_id", "submission_id", "price_flag", "price_flag_note"]) if (k in r) row[k] = r[k];
          n += 1;
        }
        return { data: n, error: null };
      };
      /** set_house_menu_price that moves the house's price, as the real writer does. */
      const pricing = (tables: Record<string, Row[]>) => (fn: string, args: Row) => {
        if (fn === "menu_items_write_back") return writeBack(tables, args);
        if (fn === "set_house_menu_price") {
          const inv = tables.restaurant_inventory.find((i) => i.id === args.p_inventory_id)!;
          if (args.p_set_bottle) inv.menu_price_current = args.p_bottle_price;
          if (args.p_set_glass) inv.menu_price_glass = args.p_glass_price;
          return { data: { outcome: "changed", held: [] }, error: null };
        }
        return makeCurrentRpc(tables)(fn, args);
      };
      /** Counts the fake's round trips by table and kind. */
      const counting = (service: MenusService) => {
        const fake = (service as any).dbService.supabase;
        const real = fake.from;
        const n: Record<string, number> = {};
        const bump = (k: string) => (n[k] = (n[k] ?? 0) + 1);
        fake.from = (table: string) => {
          const api = real(table);
          bump(`${table}:from`);
          const { update, insert } = api;
          api.update = (p: Row) => (bump(`${table}:update`), update(p));
          api.insert = (r: Row | Row[]) => (bump(`${table}:insert`), insert(r));
          return api;
        };
        return n;
      };
      const each = {
        ...wineSubmissions,
        resolveLibraryWinesBatch: async (items: Array<{ name: string }>) =>
          items.map((i) => ({ masterWineId: `mw-${i.name}`, matched: true, libraryTier: 1, confidence: 99 })),
      };

      it("a 300-line menu: the house's rows in 2 reads and 1 insert, every link and flag in 1 write-back, 1 price call per line", async () => {
        const calls: RpcCall[] = [];
        const tables: Record<string, Row[]> = base();
        const lines = Array.from({ length: 300 }, (_, i) => ({ name: `Wine ${i}`, bottle_price: 40 + i }));
        const service = makeService(tables, {
          wineSubmissions: each,
          rpcCalls: calls,
          rpc: pricing(tables),
          scanParser: { parseWithWarnings: async () => ({ items: lines, warnings: [] }) },
        });
        const read = await service.importMenu(
          { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
          "user-1",
        );
        // A scan is read in the background on the #1086 chain (whenRead); here it is not.
        await (service as any).whenRead?.(read.menuId);
        const plan = await service.planFor("rest-1", read.menuId);
        const n = counting(service);
        calls.length = 0;
        const r = await service.makeCurrent("rest-1", read.menuId, "user-2", plan.fingerprint);

        expect(r.priceSync).toEqual({ changed: 300 });
        expect(r.failed).toEqual([]);
        // The plan's own paged read (1) + 300 wines in chunks of 150 (2) + one insert.
        expect(n["restaurant_inventory:from"]).toBe(4);
        expect(n["restaurant_inventory:insert"]).toBe(1);
        expect(n["menu_items:update"] ?? 0).toBe(0);
        expect(calls.filter(([fn]) => fn === "menu_items_write_back")).toHaveLength(1);
        // r28 G1: 300 prices in 2 round trips (250 a call), each still run
        // through set_house_menu_price inside the database.
        expect(calls.filter(([fn]) => fn === "set_house_menu_prices").map(([, a]) => (a.p_rows as Row[]).length)).toEqual([250, 50]);
        expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(300);
        const mine = tables.menu_items.filter((m) => m.menu_id === read.menuId);
        expect(mine.every((m) => typeof m.inventory_item_id === "string")).toBe(true);
        expect(new Set(mine.map((m) => m.inventory_item_id)).size).toBe(300);
        expect(tables.restaurant_inventory).toHaveLength(301);
      });

      /** A read menu of these lines, ready to choose (r28 G1). */
      const readMenu = async (tables: Record<string, Row[]>, lines: Row[], calls: RpcCall[] = [], rpc = pricing(tables)) => {
        const service = makeService(tables, {
          wineSubmissions: each,
          rpcCalls: calls,
          rpc,
          scanParser: { parseWithWarnings: async () => ({ items: lines, warnings: [] }) },
        });
        const read = await service.importMenu(
          { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
          "user-1",
        );
        await (service as any).whenRead?.(read.menuId);
        return { service, menuId: read.menuId as string };
      };
      const fingerprintOf = async (service: MenusService, menuId: string) => (await service.planFor("rest-1", menuId)).fingerprint;

      it("r28 G1: each price round trip is one call for the whole menu, dated by the choice and naming the menu", async () => {
        const calls: RpcCall[] = [];
        const tables: Record<string, Row[]> = base();
        const { service, menuId } = await readMenu(tables, [
          { name: "Barolo", bottle_price: 80 },
          { name: "Etna", by_glass_price: 12 },
          { name: "Chablis" },
        ], calls);
        calls.length = 0;
        const r = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        const batches = calls.filter(([fn]) => fn === "set_house_menu_prices").map(([, a]) => a);
        expect(batches).toHaveLength(1);
        expect(batches[0]).toMatchObject({
          p_restaurant_id: "rest-1",
          p_change_source: "import",
          p_changed_by: "user-2",
          p_effective_from: "2026-09-21T12:00:00Z",
          p_menu_id: menuId,
          p_reason: "menu line",
        });
        // A line with no price is never sent; a kind the line leaves blank is not named.
        const rows = batches[0].p_rows as Row[];
        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual({ id: expect.any(String), inventory_id: expect.any(String), bottle: 80 });
        expect(rows[1]).toEqual({ id: expect.any(String), inventory_id: expect.any(String), glass: 12 });
        expect(r.priceSync).toEqual({ changed: 2, no_price: 1 });
      });

      it("r28 G1: one row the writer refuses fails only that line, in the writer's words; the rest are carried", async () => {
        const tables: Record<string, Row[]> = base();
        const rpc = (fn: string, args: Row) =>
          fn === "set_house_menu_price" && args.p_bottle_price === 81
            ? { data: null, error: { code: "P0002", message: "no inventory item" } }
            : pricing(tables)(fn, args);
        const { service, menuId } = await readMenu(tables, [
          { name: "Barolo", bottle_price: 80 },
          { name: "Barbaresco", bottle_price: 81 },
          { name: "Etna", bottle_price: 82 },
        ], [], rpc);
        const r = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        expect(r.priceSync).toEqual({ changed: 2, failed: 1 });
        expect(r.failed).toEqual([
          { menuItemId: expect.any(String), name: "Barbaresco", error: "No wine of this house by that id. Nothing was changed." },
        ]);
      });

      it("r28 G1: a refused batch call fails every priced line, said on each, and the menu is still reported current", async () => {
        const calls: RpcCall[] = [];
        const tables: Record<string, Row[]> = base();
        (tables as any).__batchWriter = () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
        const { service, menuId } = await readMenu(tables, [
          { name: "Barolo", bottle_price: 80 },
          { name: "Etna", bottle_price: 82 },
        ], calls);
        calls.length = 0;
        const r = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        expect(r.outcome).toBe("made_current");
        expect(r.priceSync).toEqual({ failed: 2 });
        expect(r.failed.map((f) => f.error)).toEqual([
          "The price was not saved: canceling statement due to statement timeout",
          "The price was not saved: canceling statement due to statement timeout",
        ]);
        // Never retried line by line: that is the slow path the batch replaces.
        expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
      });

      it("r28 G1: an answer that does not name a line leaves it unknown, never changed", async () => {
        const tables: Record<string, Row[]> = base();
        (tables as any).__batchWriter = () => ({ data: [], error: null });
        const { service, menuId } = await readMenu(tables, [{ name: "Barolo", bottle_price: 80 }]);
        const r = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        expect(r.priceSync).toEqual({ failed: 1 });
        expect(r.failed[0].error).toMatch(/whether its price changed is unknown/);
      });

      it("r28 G1: a database without the batch writer is carried one call per line, as before", async () => {
        const calls: RpcCall[] = [];
        const tables: Record<string, Row[]> = base();
        (tables as any).__batchWriter = "missing";
        const { service, menuId } = await readMenu(tables, [
          { name: "Barolo", bottle_price: 80 },
          { name: "Etna", bottle_price: 82 },
        ], calls);
        calls.length = 0;
        const r = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        expect(r.priceSync).toEqual({ changed: 2 });
        expect(calls.filter(([fn]) => fn === "set_house_menu_prices")).toHaveLength(1);
        expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(2);
      });

      it("r28 G1: choosing the current menu again finishes its carry, dated by the first choice", async () => {
        const calls: RpcCall[] = [];
        const tables: Record<string, Row[]> = base();
        (tables as any).__batchWriter = () => ({ data: null, error: { message: "connection reset" } });
        const { service, menuId } = await readMenu(tables, [{ name: "Barolo", bottle_price: 80 }], calls);
        const first = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        expect(first.priceSync).toEqual({ failed: 1 });
        // The menu is current; the make_menu_current fake now answers
        // already_current WITH the moment of the choice, as the SQL does.
        const menu = tables.restaurant_menus.find((m) => m.id === menuId)!;
        expect(menu.status).toBe("active");
        delete (tables as any).__batchWriter;
        calls.length = 0;
        const again = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        expect(again.outcome).toBe("already_current");
        expect(again.lines).toBe(1);
        expect(again.priceSync).toEqual({ changed: 1 });
        const batch = calls.find(([fn]) => fn === "set_house_menu_prices")![1];
        expect(batch.p_effective_from).toBe("2026-09-21T12:00:00Z");
      });

      it("r28 G1: a later round reads the house's rows again, never reusing the first read", async () => {
        const tables: Record<string, Row[]> = base();
        // A writer that REPLACES the row (as a database read would return a
        // new one), so a stale first read cannot pass for the price just set.
        const rpc = (fn: string, args: Row) => {
          if (fn === "set_house_menu_price") {
            const at = tables.restaurant_inventory.findIndex((i) => i.id === args.p_inventory_id);
            const inv = { ...tables.restaurant_inventory[at] };
            if (args.p_set_bottle) inv.menu_price_current = args.p_bottle_price;
            if (args.p_set_glass) inv.menu_price_glass = args.p_glass_price;
            tables.restaurant_inventory[at] = inv;
            return { data: { outcome: "changed", held: [] }, error: null };
          }
          return pricing(tables)(fn, args);
        };
        const service = makeService(tables, {
          wineSubmissions: {
            ...wineSubmissions,
            resolveLibraryWinesBatch: async (items: unknown[]) =>
              items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
          },
          rpc,
          scanParser: {
            parseWithWarnings: async () => ({
              items: [{ name: "Opus One", bottle_price: 64 }, { name: "Opus One by the glass", by_glass_price: 15 }],
              warnings: [],
            }),
          },
        });
        const read = await service.importMenu(
          { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
          "user-1",
        );
        await (service as any).whenRead?.(read.menuId);
        await service.makeCurrent("rest-1", read.menuId, "user-2", await fingerprintOf(service, read.menuId));
        const second = tables.menu_items.find((m) => m.name === "Opus One by the glass")!;
        expect(second.price_flag_note).toMatch(/kept the bottle price 64\.00/);
      });

      it("r28 G1: a refusal after the switch says the menu IS current, never that nothing changed", async () => {
        const tables: Record<string, Row[]> = base();
        const { service, menuId } = await readMenu(tables, [{ name: "Barolo", bottle_price: 80 }]);
        jest.spyOn(service as any, "addToInventory").mockRejectedValueOnce(new Error("pool closed"));
        const err: any = await service
          .makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId))
          .catch((e: unknown) => e);
        expect(err?.getStatus?.()).toBe(500);
        expect(err.message).toMatch(/^This menu is now the current one, but its prices did not reach the house \(pool closed\)/);
        expect(err.message).not.toMatch(/[Nn]othing (was|has) changed/);
        expect(tables.restaurant_menus.find((m) => m.id === menuId)!.status).toBe("active");
      });

      // menu-r107-2: #2117 finished a cut-off carry on "already_current" itself; the walk's merge
      // took the gap's linesStillToCarry path instead and no spec said the batch writer still
      // finishes it in ONE call. This one does, on the merged tree.
      it("r107: a carry cut off after its first row is finished by choosing the menu again, in ONE batch call for the rest only", async () => {
        const calls: RpcCall[] = [];
        const tables: Record<string, Row[]> = base();
        const apply = pricing(tables);
        // The connection drops after the first row of the batch is written.
        (tables as any).__batchWriter = (args: Row) => {
          const e = (args.p_rows as Row[])[0];
          apply("set_house_menu_price", { p_inventory_id: e.inventory_id, p_set_bottle: "bottle" in e, p_bottle_price: e.bottle, p_set_glass: false });
          return { data: null, error: { message: "connection reset" } };
        };
        const { service, menuId } = await readMenu(tables, [
          { name: "Barolo", bottle_price: 80 },
          { name: "Etna", bottle_price: 82 },
          { name: "Chablis", bottle_price: 90 },
        ], calls);
        const first = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        expect(first.priceSync).toEqual({ failed: 3 });
        const held = (name: string) => tables.restaurant_inventory.find((i) => i.wine_name === name)?.menu_price_current ?? null;
        expect([held("Barolo"), held("Etna"), held("Chablis")]).toEqual([80, null, null]);

        delete (tables as any).__batchWriter;
        calls.length = 0;
        const again = await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId));
        const batches = calls.filter(([fn]) => fn === "set_house_menu_prices").map(([, a]) => a);
        expect(again).toMatchObject({ outcome: "already_current", lines: 2, priceSync: { changed: 2 } });
        expect(batches).toHaveLength(1);
        expect((batches[0].p_rows as Row[]).map((r) => r.bottle).sort()).toEqual([82, 90]);
        expect(batches[0].p_effective_from).toBe("2026-09-21T12:00:00Z");
        expect([held("Barolo"), held("Etna"), held("Chablis")]).toEqual([80, 82, 90]);

        // Finished: choosing again sends no batch at all.
        calls.length = 0;
        expect(await service.makeCurrent("rest-1", menuId, "user-2", await fingerprintOf(service, menuId))).toMatchObject({ lines: 0, priceSync: {} });
        expect(calls.filter(([fn]) => fn === "set_house_menu_prices")).toHaveLength(0);
      });

      it("two lines of one wine: the second sees the price the first just set, as the per-line read did", async () => {
        const tables: Record<string, Row[]> = base();
        const twice = {
          ...wineSubmissions,
          resolveLibraryWinesBatch: async (items: unknown[]) =>
            items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
        };
        const service = makeService(tables, {
          wineSubmissions: twice,
          rpc: pricing(tables),
          scanParser: {
            parseWithWarnings: async () => ({
              items: [{ name: "Opus One", bottle_price: 64 }, { name: "Opus One by the glass", by_glass_price: 15 }],
              warnings: [],
            }),
          },
        });
        const read = await service.importMenu(
          { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
          "user-1",
        );
        // A scan is read in the background on the #1086 chain (whenRead); here it is not.
        await (service as any).whenRead?.(read.menuId);
        await service.makeCurrent("rest-1", read.menuId, "user-2", (await service.planFor("rest-1", read.menuId)).fingerprint);
        const second = tables.menu_items.find((m) => m.name === "Opus One by the glass")!;
        // 64.00, not the 60.00 read before the first line moved it.
        expect(second.price_flag).toBe("blank_kept_last_known");
        expect(second.price_flag_note).toMatch(/kept the bottle price 64\.00/);
        expect(second.inventory_item_id).toBe("inv-1");
      });

      it("a write-back that does not answer falls back to one write per line, and the lines are still linked", async () => {
        const tables: Record<string, Row[]> = base();
        const rpc = (fn: string, args: Row) =>
          fn === "menu_items_write_back"
            ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
            : pricing(tables)(fn, args);
        const service = makeService(tables, {
          wineSubmissions: each,
          rpc,
          scanParser: { parseWithWarnings: async () => ({ items: [{ name: "Barolo", bottle_price: 80 }], warnings: [] }) },
        });
        const read = await service.importMenu(
          { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
          "user-1",
        );
        // A scan is read in the background on the #1086 chain (whenRead); here it is not.
        await (service as any).whenRead?.(read.menuId);
        const r = await service.makeCurrent("rest-1", read.menuId, "user-2", (await service.planFor("rest-1", read.menuId)).fingerprint);
        expect(r.failed).toEqual([]);
        expect(tables.menu_items.find((m) => m.name === "Barolo")!.inventory_item_id).toEqual(expect.any(String));
      });

      it("a refused batch insert is tried wine by wine: one refusal fails its own line, said, and the rest are carried", async () => {
        const tables: Record<string, Row[]> = base();
        (tables as any).__insertFails = {
          restaurant_inventory: (rows: Row[]) =>
            rows.length > 1 || rows[0].master_wine_id === "mw-Barolo" ? "duplicate key value" : undefined,
        };
        const service = makeService(tables, {
          wineSubmissions: each,
          rpc: pricing(tables),
          scanParser: {
            parseWithWarnings: async () => ({
              items: [{ name: "Barolo", bottle_price: 80 }, { name: "Chianti", bottle_price: 48 }],
              warnings: [],
            }),
          },
        });
        const read = await service.importMenu(
          { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
          "user-1",
        );
        // A scan is read in the background on the #1086 chain (whenRead); here it is not.
        await (service as any).whenRead?.(read.menuId);
        const r = await service.makeCurrent("rest-1", read.menuId, "user-2", (await service.planFor("rest-1", read.menuId)).fingerprint);
        expect(r.priceSync).toEqual({ failed: 1, changed: 1 });
        expect(r.failed).toEqual([
          { menuItemId: expect.any(String), name: "Barolo", error: expect.stringMatching(/could not be added to the house's inventory.*duplicate key value/) },
        ]);
        expect(tables.menu_items.find((m) => m.name === "Chianti")!.inventory_item_id).toEqual(expect.any(String));
        expect(tables.menu_items.find((m) => m.name === "Barolo")!.inventory_item_id ?? null).toBeNull();
      });
    });

    it("a dessert WINE under Desserts is still carried: a vintage says it is a drink", async () => {
      const { calls, service, read } = await readThenChoose([
        { name: "Sauternes", category: "dessert", vintage: "2015", bottle_price: 90 },
      ]);
      const plan = await service.planFor("rest-1", read.menuId);
      expect(plan.kitchenLines).toEqual([]);
      const r = await service.makeCurrent("rest-1", read.menuId, "user-2", plan.fingerprint);
      expect(r.priceSync).toEqual({ changed: 1 });
      expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(1);
    });

    it("a blank bottle price keeps the house's last known 60.00 and FLAGS the line (founder answer 3)", async () => {
      const { calls, tables, service, read } = await readThenChoose([{ name: "Opus One", by_glass_price: 15 }]);
      const r = await choose(service, read.menuId);
      const price = calls.filter(([fn]) => fn === "set_house_menu_price");
      expect(price[0][1]).toMatchObject({ p_set_bottle: false, p_set_glass: true, p_glass_price: 15 });
      expect(r.flagged).toBe(1);
      expect(tables.menu_items[0].price_flag).toBe("blank_kept_last_known");
      // Past tense: the note must stay true after a manager changes the price.
      expect(tables.menu_items[0].price_flag_note).toMatch(/no bottle price, so the house kept the bottle price 60\.00 it already had/);
    });

    it("a blank kind the house never priced is not flagged: nothing is kept, nothing is unclear", async () => {
      const { tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
      const r = await choose(service, read.menuId);
      expect(r.flagged).toBe(0);
      expect(tables.menu_items[0].price_flag).toBeNull();
    });

    describe("re-carrying the current menu: a stale answer is true only for the price that was set", () => {
      const rerun = async (open: { bottle: number | null; glass: number | null }, versionsRead?: string) => {
        const { tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
        await choose(service, read.menuId); // the choice; its carry is then "cut off" below
        tables.menu_price_versions = [
          // in effect at the choice (2026-09-21T12:00:00Z), closed by a later edit
          { id: "v1", restaurant_id: "rest-1", inventory_id: "inv-1", bottle_price: 60, glass_price: null, effective_from: "2026-09-01T00:00:00Z", effective_to: "2026-09-22T00:00:00Z" },
          { id: "v2", restaurant_id: "rest-1", inventory_id: "inv-1", bottle_price: open.bottle, glass_price: open.glass, effective_from: "2026-09-22T00:00:00Z", effective_to: null },
        ];
        // The writer's whole-wine answer: a newer price is in effect, whichever kind it was.
        const stale = makeService(tables, {
          wineSubmissions,
          rpc: (fn, args) =>
            fn === "set_house_menu_price" ? { data: { outcome: "stale", held: [] }, error: null } : makeCurrentRpc(tables)(fn, args),
        });
        if (versionsRead) {
          // Only the re-carry's own history read (the one with `.or`) fails; the plan's read is whole.
          const fake = (stale as any).dbService.supabase;
          const real = fake.from;
          fake.from = (table: string) => {
            const api = real(table);
            if (table === "menu_price_versions") {
              const or = api.or;
              api.or = (e: string) => {
                or(e);
                api.then = (resolve: any) => resolve({ data: null, error: { message: versionsRead } });
                return api;
              };
            }
            return api;
          };
        }
        return stale.makeCurrent("rest-1", read.menuId, "user-2", (await stale.planFor("rest-1", read.menuId)).fingerprint);
      };

      it("a glass edit after the choice does not make the untouched bottle a price 'kept': it is failed, in words", async () => {
        const r = await rerun({ bottle: 60, glass: 14 });
        expect(r.outcome).toBe("already_current");
        expect(r.priceSync).toEqual({ failed: 1 });
        expect(r.failed).toEqual([
          { menuItemId: expect.any(String), name: "Opus One", error: expect.stringMatching(/bottle price from this menu was not written: another price of this wine was changed after this menu was chosen/) },
        ]);
      });

      it("a bottle set after the choice stays stale: that price really was set later", async () => {
        const r = await rerun({ bottle: 62, glass: null });
        expect(r.priceSync).toEqual({ stale: 1 });
        expect(r.failed).toEqual([]);
      });

      it("a failed read of the price history is said on the line, never taken for either answer", async () => {
        const r = await rerun({ bottle: 60, glass: 14 }, "statement timeout");
        expect(r.priceSync).toEqual({ failed: 1 });
        expect(r.failed[0].error).toMatch(/could not be read \(statement timeout\)/);
      });
    });

    it("a carry that fails after the choice names the one button the page offers for it, not an older label", async () => {
      const { service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
      jest.spyOn(service as any, "addToInventory").mockRejectedValue(new Error("timeout"));
      const fp = (await service.planFor("rest-1", read.menuId)).fingerprint;
      const e: any = await service.makeCurrent("rest-1", read.menuId, "user-2", fp).catch((x: unknown) => x);
      expect(String(e.message)).toMatch(/use Finish carrying on the current menu's row/);
      expect(String(e.message)).not.toMatch(/Carry its prices again/);
    });

    it("choosing a current menu whose choice has no moment on record writes no price", async () => {
      const calls: RpcCall[] = [];
      const tables: Record<string, Row[]> = base();
      const service = makeService(tables, { rpcCalls: calls, rpc: makeCurrentRpc(tables) });
      const r = await choose(service, "menu-old");
      expect(r.outcome).toBe("already_current");
      expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
    });

    it("an empty scan is a FAILED read, so it is refused as one, and the house's menu stays current (r103 menu-2)", async () => {
      const { tables, service, read } = await readThenChoose([]);
      expect(tables.restaurant_menus.find((m) => m.id === read.menuId)!.read_state).toBe("failed");
      await expect(choose(service, read.menuId)).rejects.toThrow(/This read failed, so it has no lines to make current/);
      expect(tables.restaurant_menus.find((m) => m.id === "menu-old")!.status).toBe("active");
      expect(tables.restaurant_menus.find((m) => m.id === read.menuId)!.status).toBe("draft");
    });

    it("a menu whose every line was discarded is refused in words, and the house's menu stays current (r102 menu-func-3)", async () => {
      const { tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
      const fp = (await service.planFor("rest-1", read.menuId)).fingerprint;
      for (const l of tables.menu_items) l.status = "discarded";
      const e: any = await service.makeCurrent("rest-1", read.menuId, "user-2", fp).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(BadRequestException);
      // The refusal's two sentences are worded by two PRs (this one: 'no lines left'; #1981: 'with no lines cannot be the current menu'); the test pins that it says so and that nothing changed.
      expect(String(e.message)).toMatch(/(?:no lines left|with no lines).*Nothing was changed/);
      expect(tables.restaurant_menus.find((m) => m.id === "menu-old")!.status).toBe("active");
    });

    it("choosing a current menu again finishes a carry that was cut off, and only for lines still to carry (r102 menu-func-2)", async () => {
      const { calls, tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64, by_glass_price: 15 }]);
      await choose(service, read.menuId);
      const first = calls.filter(([fn]) => fn === "set_house_menu_price").length;
      // The house still shows 60: the first call timed out before it was carried.
      const again = await choose(service, read.menuId);
      expect(again.outcome).toBe("already_current");
      expect(again.lines).toBe(1);
      expect(again.priceSync).toEqual({ changed: 1 });
      const prices = calls.filter(([fn]) => fn === "set_house_menu_price");
      expect(prices).toHaveLength(first + 1);
      expect(prices[first][1]).toMatchObject({ p_bottle_price: 64, p_effective_from: "2026-09-21T12:00:00Z" });
      // Once the house holds the menu's prices, choosing again moves nothing.
      Object.assign(tables.restaurant_inventory[0], { menu_price_current: 64, menu_price_glass: 15 });
      const settled = await choose(service, read.menuId);
      expect(settled).toMatchObject({ outcome: "already_current", lines: 0, priceSync: {} });
      expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(first + 1);
    });

    it("a cut-off carry finishes once: each line's price moves exactly once, a finished one is not written again (r105)", async () => {
      const calls: RpcCall[] = [];
      const tables: Record<string, Row[]> = {
        ...base(),
        restaurant_inventory: [
          { id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1", menu_price_current: 60 },
          { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", menu_price_current: 70 },
        ] as Row[],
      };
      const two = {
        resolveLibraryWinesBatch: async (items: Array<{ name?: string }>) =>
          items.map((i) => ({ masterWineId: i.name === "Caymus" ? "mw-2" : "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
        normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
      };
      const service = makeService(tables, {
        wineSubmissions: two,
        rpcCalls: calls,
        rpc: makeCurrentRpc(tables),
        scanParser: {
          parseWithWarnings: async () => ({
            items: [
              { name: "Opus One", bottle_price: 64 },
              { name: "Caymus", bottle_price: 80 },
            ],
            warnings: [],
          }),
        },
      });
      const read = await service.importMenu(
        { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
        "user-1",
      );
      await service.whenRead(read.menuId);
      await choose(service, read.menuId);
      const moves = () =>
        calls.filter(([fn]) => fn === "set_house_menu_price").map(([, a]) => `${a.p_inventory_id}:${a.p_bottle_price}`);
      expect(moves()).toHaveLength(2);
      // The second call was cut off: the house holds the menu's price for one line only.
      const [done, cutOff] = tables.restaurant_inventory;
      Object.assign(done, { menu_price_current: 64 });
      Object.assign(cutOff, { menu_price_current: 70 });
      const before = moves();
      const finish = await choose(service, read.menuId);
      expect(finish).toMatchObject({ outcome: "already_current", lines: 1, priceSync: { changed: 1 } });
      expect(moves().slice(before.length)).toEqual([`${cutOff.id}:80`]);
      // Finished: choosing again writes nothing.
      Object.assign(cutOff, { menu_price_current: 80 });
      const after = moves();
      expect(await choose(service, read.menuId)).toMatchObject({ lines: 0, priceSync: {} });
      expect(moves()).toEqual(after);
      // The line that was carried at the first choice moved once in all.
      expect(moves().filter((m) => m.startsWith(`${done.id}:`))).toHaveLength(1);
    });

    it("a finished carry counts the line it flagged for a blank price (r102 menu-func-2)", async () => {
      const { tables, service, read } = await readThenChoose([{ name: "Opus One", by_glass_price: 15 }]);
      await choose(service, read.menuId);
      expect(tables.menu_items[0].price_flag).toBe("blank_kept_last_known");
      const again = await choose(service, read.menuId);
      expect(again).toMatchObject({ outcome: "already_current", lines: 1, flagged: 1 });
    });

    it("a line the cut-off carry priced but never linked is finished too (r102 menu-func-2)", async () => {
      const { tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64, by_glass_price: 15 }]);
      await choose(service, read.menuId);
      // The house already holds the menu's prices; the backfill never ran.
      Object.assign(tables.restaurant_inventory[0], { menu_price_current: 64, menu_price_glass: 15 });
      tables.menu_items[0].inventory_item_id = null;
      const again = await choose(service, read.menuId);
      expect(again).toMatchObject({ outcome: "already_current", lines: 1 });
      expect(tables.menu_items[0].inventory_item_id).toBe("inv-1");
    });

    it("the setup's menu step ticks when a menu is made current, not when one is read (r102 menu-func-5)", async () => {
      const calls: RpcCall[] = [];
      const tables: Record<string, Row[]> = {
        ...base(),
        user_onboarding_progress: [{ id: "p1", restaurant_id: "rest-1", menu_uploaded: false }] as Row[],
      };
      const service = makeService(tables, {
        wineSubmissions,
        rpcCalls: calls,
        rpc: makeCurrentRpc(tables),
        scanParser: { parseWithWarnings: async () => ({ items: [{ name: "Opus One", bottle_price: 64 }], warnings: [] }) },
      });
      const read = await service.importMenu(
        { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
        "user-1",
      );
      // A scan reads in the background; the choice is made once it is done.
      await service.whenRead(read.menuId);
      expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
      await choose(service, read.menuId);
      expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(true);
    });

    it("another house's menu id is a 404", async () => {
      const tables: Record<string, Row[]> = base();
      const service = makeService(tables, { rpc: makeCurrentRpc(tables) });
      await expect(service.makeCurrent("rest-2", "menu-old", "user-2", "any-fingerprint")).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.planFor("rest-2", "menu-old")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("a failed read of the menu's lines changes NOTHING: the switch is not made, so it can be tried again", async () => {
      const { calls, tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
      const fp = (await service.planFor("rest-1", read.menuId)).fingerprint;
      (tables as any).__readFails = [{ menu_items: "statement timeout" }];
      await expect(service.makeCurrent("rest-1", read.menuId, "user-2", fp)).rejects.toThrow(/statement timeout/);
      expect(calls.filter(([fn]) => fn === "make_menu_current")).toHaveLength(0);
      expect(tables.restaurant_menus.find((m) => m.id === "menu-old")!.status).toBe("active");
      expect(tables.restaurant_menus.find((m) => m.id === read.menuId)!.status).toBe("draft");
    });

    it("a failed read of the house's par changes NOTHING when choosing a menu: no switch, no price, and the retry can finish it (r102 review)", async () => {
      const { calls, tables, service, read } = await readThenChoose([{ name: "Opus One", bottle_price: 64 }]);
      const fp = (await service.planFor("rest-1", read.menuId)).fingerprint;
      (tables as any).__readFails = [{ restaurants: "connection reset" }];
      const err = await service.makeCurrent("rest-1", read.menuId, "user-2", fp).catch((e) => e);
      expect(err?.status).toBe(503);
      expect(calls.filter(([fn]) => fn === "make_menu_current")).toHaveLength(0);
      expect(tables.restaurant_menus.find((m) => m.id === "menu-old")!.status).toBe("active");
      expect(tables.restaurant_menus.find((m) => m.id === read.menuId)!.status).toBe("draft");
      expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
      (tables as any).__readFails = undefined;
      const retry = await service.makeCurrent("rest-1", read.menuId, "user-2", fp);
      expect(retry.outcome).toBe("made_current");
      expect(retry.lines).toBe(1);
    });

    it("a failed read of the house's par refuses adding a line to the CURRENT menu before the line is written (r102 review)", async () => {
      const tables: Record<string, Row[]> = base();
      const service = makeService(tables, { rpc: makeCurrentRpc(tables) });
      const before = tables.menu_items.length;
      (tables as any).__readFails = [{ restaurants: "connection reset" }];
      const err = await service
        .addMenuItem({ menuId: "menu-old", name: "Opus One", bottle_price: 70 } as any, "user-2", "rest-1", true)
        .catch((e) => e);
      expect(err?.status).toBe(503);
      expect(tables.menu_items).toHaveLength(before);
    });

    it("a failed read of the house's own wine row is a FAILED line with the reason -- never 'not_linked', no price, no flag", async () => {
      const { calls, tables, service, read } = await readThenChoose([{ name: "Opus One", by_glass_price: 15 }]);
      const fp = (await service.planFor("rest-1", read.menuId)).fingerprint;
      // The read fails AFTER the plan and the switch, while the lines are carried.
      const rpc = makeCurrentRpc(tables);
      const failing = makeService(tables, {
        wineSubmissions,
        rpcCalls: calls,
        rpc: (fn, args) => {
          const out = rpc(fn, args);
          if (fn === "make_menu_current") (tables as any).__readFails = [{ restaurant_inventory: "connection reset" }];
          return out;
        },
      });
      const r = await failing.makeCurrent("rest-1", read.menuId, "user-2", fp);
      expect(r.outcome).toBe("made_current");
      expect(r.priceSync).toEqual({ failed: 1 });
      expect(r.failed).toEqual([
        expect.objectContaining({ name: "Opus One", error: expect.stringMatching(/could not be read.*connection reset/) }),
      ]);
      expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
      // No duplicate row was attempted, and no flag was decided from a price never seen.
      expect(tables.restaurant_inventory).toHaveLength(1);
      expect(tables.menu_items[0].price_flag ?? null).toBeNull();
    });

    it("a switch that returns no outcome is an error, never a success", async () => {
      const service = makeService(base(), { rpc: () => ({ data: {}, error: null }) });
      await expect(choose(service, "menu-old")).rejects.toThrow(/no outcome/);
    });
  });

  it("lists every menu: the current one, the last one used, and who did what", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [
        { id: "m1", restaurant_id: "rest-1", status: "archived", extracted_at: "2026-08-01T00:00:00Z", extracted_by: "u1", retired_at: "2026-09-01T00:00:00Z", retired_by: "u2" },
        { id: "m2", restaurant_id: "rest-1", status: "archived", extracted_at: "2026-06-01T00:00:00Z", extracted_by: "u1", retired_at: "2026-08-01T00:00:00Z", retired_by: "u2" },
        { id: "m3", restaurant_id: "rest-1", status: "active", extracted_at: "2026-09-01T00:00:00Z", extracted_by: "u2", made_current_at: "2026-09-01T00:00:00Z", made_current_by: "u2", menu_date: "2026-09-01", menu_date_precision: "month", cadence: "monthly" },
        { id: "m4", restaurant_id: "rest-1", status: "draft", extracted_at: "2026-09-20T00:00:00Z", extracted_by: "u1", source_path: "rest-1/menus/x.pdf" },
        { id: "x9", restaurant_id: "rest-2", status: "active" },
      ],
      users: [
        { user_id: "u1", name: "Sommelier" },
        { user_id: "u2", name: "Manager" },
      ],
    };
    const r = await makeService(tables).listVersions("rest-1");
    expect(r.versions.map((v) => v.menuId)).toEqual(["m4", "m3", "m1", "m2"]);
    expect(r.current?.menuId).toBe("m3");
    expect(r.current).toMatchObject({ cadence: "monthly", menuDate: "2026-09", menuDatePrecision: "month", madeCurrentBy: { userId: "u2", name: "Manager" } });
    expect(r.lastUsed?.menuId).toBe("m1");
    expect(r.versions.find((v) => v.menuId === "m4")!.source.kept).toBe(true);
  });

  // r104 menu-6 (walk F6): "1 line" for a menu whose only line was discarded.
  it("a kept menu's line count is what it holds now: discarded lines are not counted", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [
        { id: "m1", restaurant_id: "rest-1", status: "draft", lines_extracted: 1 },
        { id: "m2", restaurant_id: "rest-1", status: "draft", lines_extracted: 2 },
        { id: "m3", restaurant_id: "rest-1", status: "draft", lines_extracted: 1 },
        { id: "m4", restaurant_id: "rest-1", status: "draft", lines_extracted: null },
      ],
      menu_items: [
        { id: "i1", restaurant_id: "rest-1", menu_id: "m1", status: "discarded" },
        { id: "i2", restaurant_id: "rest-1", menu_id: "m2", status: "discarded" },
        { id: "i3", restaurant_id: "rest-1", menu_id: "m2", status: "draft" },
        { id: "i4", restaurant_id: "rest-1", menu_id: "m3", status: "draft" },
        { id: "i5", restaurant_id: "rest-2", menu_id: "m3", status: "discarded" },
      ],
    };
    const r = await makeService(tables).listVersions("rest-1");
    const n = (id: string) => r.versions.find((v) => v.menuId === id)!.linesExtracted;
    expect([n("m1"), n("m2"), n("m3"), n("m4")]).toEqual([0, 1, 1, null]);
  });

  // r104 fix: only a read writes lines_extracted, so an ADDED line on a menu with no discard was never counted.
  it("a menu with an added line and no discard counts it: lines_extracted + 1", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "m1", restaurant_id: "rest-1", status: "active", lines_extracted: 2 }],
      menu_items: [
        { id: "i1", restaurant_id: "rest-1", menu_id: "m1", status: "active" },
        { id: "i2", restaurant_id: "rest-1", menu_id: "m1", status: "active" },
        { id: "i3", restaurant_id: "rest-1", menu_id: "m1", status: "active" },
      ],
    };
    const r = await makeService(tables).listVersions("rest-1");
    expect(r.versions.find((v) => v.menuId === "m1")!.linesExtracted).toBe(3);
  });

  it("a kept menu's line count that cannot be read fails the list in words, never a stale count", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "m1", restaurant_id: "rest-1", status: "draft", lines_extracted: 1 }],
      menu_items: [],
    };
    (tables as any).__readFails = [{ menu_items: "connection reset" }];
    await expect(makeService(tables).listVersions("rest-1")).rejects.toThrow("The menus could not be read just now");
  });

  // Menu r104 g1: the current menu's cadence says when a newer read is due.
  it("says the current menu is due when it has been current a cadence or more, and nothing without a cadence", async () => {
    const ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
    const rows = (cadence: string | null, d: number): Row[] => [
      { id: "m1", restaurant_id: "rest-1", status: "active", extracted_at: ago(d), made_current_at: ago(d), cadence },
    ];
    expect((await makeService({ restaurant_menus: rows("monthly", 35) }).listVersions("rest-1")).due).toMatchObject({ state: "due", cadence: "monthly" });
    expect((await makeService({ restaurant_menus: rows("monthly", 60) }).listVersions("rest-1")).due).toMatchObject({ state: "overdue" });
    expect((await makeService({ restaurant_menus: rows("monthly", 5) }).listVersions("rest-1")).due).toMatchObject({ state: "ok" });
    expect((await makeService({ restaurant_menus: rows(null, 400) }).listVersions("rest-1")).due).toBeNull();
    expect((await makeService({ restaurant_menus: [] }).listVersions("rest-1")).due).toBeNull();
  });

  // r104: a newer read already kept as a draft (or still reading) answers the reminder; a second read is billed.
  it("says nothing of a due menu when a newer read is already kept as a draft or still reading", async () => {
    const ago = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
    const cur: Row = { id: "m1", restaurant_id: "rest-1", status: "active", extracted_at: ago(40), made_current_at: ago(40), cadence: "monthly" };
    const due = async (...more: Row[]) => (await makeService({ restaurant_menus: [cur, ...more] }).listVersions("rest-1")).due;
    const draft = (extra: Row): Row => ({ id: "m2", restaurant_id: "rest-1", status: "draft", extracted_at: ago(1), ...extra });
    expect(await due(draft({}))).toBeNull();
    expect(await due(draft({ read_state: "reading", extracted_at: new Date(Date.now() - 5 * 60_000).toISOString() }))).toBeNull();
    // Not answers: an older draft, a failed read, an archived menu.
    expect(await due(draft({ extracted_at: ago(90) }))).toMatchObject({ state: "due" });
    expect(await due(draft({ read_state: "failed" }))).toMatchObject({ state: "due" });
    expect(await due(draft({ status: "archived" }))).toMatchObject({ state: "due" });
  });

  // Menu r21: dates in the house's time zone, never the viewing device's.
  it("names the house's own time zone with the list, and only this house's", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "m1", restaurant_id: "rest-1", status: "active", extracted_at: "2026-11-12T03:05:00Z" }],
      restaurants: [
        { id: "rest-2", timezone: "America/Detroit" },
        { id: "rest-1", timezone: "Europe/Istanbul" },
      ],
    };
    const r = await makeService(tables).listVersions("rest-1");
    expect(r).toMatchObject({ timezone: "Europe/Istanbul", timezoneReason: null });
  });

  it("a house with no zone is said to have none, never given a default", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "m1", restaurant_id: "rest-1", status: "active" }],
      restaurants: [{ id: "rest-1", timezone: null }],
    };
    const r = await makeService(tables).listVersions("rest-1");
    expect(r).toMatchObject({ timezone: null, timezoneReason: "the house has no time zone set" });
  });

  it("a kept source gets a short link; one never kept says why", async () => {
    const tables: Record<string, Row[]> = {
      restaurant_menus: [
        { id: "m4", restaurant_id: "rest-1", status: "draft", source_method: "scan", source_path: "rest-1/menus/x.pdf", source_mime: "application/pdf" },
        { id: "m5", restaurant_id: "rest-1", status: "draft", source_method: "scan", source_path: null, source_failure: "the source file was not kept: bucket unavailable" },
      ],
    };
    const service = makeService(tables);
    await expect(service.sourceUrl("rest-1", "m4")).resolves.toMatchObject({ expiresInSeconds: 300, mime: "application/pdf" });
    await expect(service.sourceUrl("rest-1", "m5")).rejects.toThrow(/not kept: bucket unavailable/);
    await expect(service.sourceUrl("rest-2", "m4")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a line on a menu that is NOT current: a staff member may add it with a price, and it touches no house price", async () => {
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = { ...base(), restaurant_menus: [{ id: "draft-1", restaurant_id: "rest-1", status: "draft" }] };
    const service = makeService(tables, { wineSubmissions, rpcCalls: calls, rpc: () => ({ data: { outcome: "changed" }, error: null }) });
    const item = await service.addMenuItem({ menuId: "draft-1", name: "Opus One", bottle_price: 70 } as any, "staff-1", "rest-1", false);
    expect(item.priceSync).toBe("not_current");
    expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);
    expect(tables.restaurant_inventory).toHaveLength(1); // no seeding either
  });

  it("a PRICED line on the CURRENT menu from someone who may not price is refused, and nothing is added", async () => {
    const tables: Record<string, Row[]> = base();
    const service = makeService(tables, { wineSubmissions });
    await expect(
      service.addMenuItem({ menuId: "menu-old", name: "Opus One", bottle_price: 70 } as any, "staff-1", "rest-1", false),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tables.menu_items).toHaveLength(0);
  });

  it("a price correction on a kept (not current) menu's line says 'not_current' and writes no house price", async () => {
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "draft-1", restaurant_id: "rest-1", status: "draft" }],
      menu_items: [
        { id: "mi-9", menu_id: "draft-1", restaurant_id: "rest-1", bottle_price: 60, inventory_item_id: "inv-1", status: "approved", price_flag: "blank_kept_last_known", price_flag_note: "x" },
      ],
    };
    const service = makeService(tables, { rpcCalls: calls, rpc: () => ({ data: { outcome: "changed" }, error: null }) });
    const r = await service.reviewMenuItem("mi-9", "user-1", "rest-1", { fieldName: "bottle_price", newValue: "72" } as any);
    expect(r.priceSync).toBe("not_current");
    expect(calls).toHaveLength(0);
    // The correction answers the blank-price flag.
    expect(tables.menu_items[0]).toMatchObject({ bottle_price: 72, price_flag: null, price_flag_note: null });
  });
});

/**
 * ADR 0193 ROUND 3 (the founder, 2026-09-21, verbatim: "add a section to that
 * where you can lock price, but wha f that menu item disappears? so think
 * verify validate your decision and build"). The plan shown before a menu is
 * chosen (L13), the choice that names it, the carry dated by the choice
 * (L11), what a lock holds (L4, L5, L15), a locked wine coming back (L18),
 * and the never-priced blank flag (round 6c answer 4, "Flag it").
 *
 * The fake answers `set_house_menu_price` the way the SQL does (PGlite probe
 * cellar-r3-locks.mjs proves the SQL itself): a kind with an open lock in
 * `house_price_locks` is held and named.
 */
describe("MenusService — the plan before a menu is chosen, and the locks it respects (ADR 0193 round 3)", () => {
  const T0 = "2026-09-21T12:00:00Z";
  /** A house with a current menu (menu-old) and a kept one (menu-new) to choose. */
  function house(): Record<string, Row[]> {
    return {
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_menus: [
        { id: "menu-old", restaurant_id: "rest-1", status: "active" },
        { id: "menu-new", restaurant_id: "rest-1", status: "draft" },
      ],
      restaurant_inventory: [
        // mw-1: bottle LOCKED at 60, glass free at 14
        { id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1", wine_name: "Barolo", menu_price_current: 60, menu_price_glass: 14, is_active: true, master_wine_library: { vintage: 2019 } },
        // mw-2: priced 50 by the bottle only
        { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Chianti", menu_price_current: 50, menu_price_glass: null, is_active: true },
        // mw-4: priced 30; its line will be blank
        { id: "inv-4", restaurant_id: "rest-1", master_wine_id: "mw-4", wine_name: "Soave", menu_price_current: 30, menu_price_glass: null, is_active: true },
        // mw-9: LOCKED, removed from inventory, on no menu
        { id: "inv-9", restaurant_id: "rest-1", master_wine_id: "mw-9", wine_name: "Old Rioja", menu_price_current: 80, menu_price_glass: null, is_active: false },
      ],
      house_price_locks: [
        { id: "lock-1", restaurant_id: "rest-1", inventory_id: "inv-1", kind: "bottle", locked_price: 60, locked_by: "user-1", locked_at: "2026-09-01T09:00:00Z", released_at: null },
        { id: "lock-9", restaurant_id: "rest-1", inventory_id: "inv-9", kind: "bottle", locked_price: 80, locked_by: "user-1", locked_at: "2026-08-01T09:00:00Z", released_at: null },
        { id: "lock-old", restaurant_id: "rest-1", inventory_id: "inv-2", kind: "bottle", locked_price: 45, locked_by: "user-1", locked_at: "2026-07-01T09:00:00Z", released_at: "2026-08-01T09:00:00Z" },
      ],
      menu_price_versions: [
        { id: "v-2", restaurant_id: "rest-1", inventory_id: "inv-2", changed_by: "user-3", bottle_price: 50, glass_price: null, effective_from: "2026-09-10T08:00:00Z", change_source: "manual", effective_to: null },
      ],
      users: [
        { user_id: "user-1", name: "Aylin" },
        { user_id: "user-3", name: "Deniz" },
      ],
      menu_items: [
        // The current menu lists only mw-2, so mw-1 is NOT on it (its lock is dormant now).
        { id: "old-1", menu_id: "menu-old", restaurant_id: "rest-1", name: "Chianti", wine_library_id: "mw-2", bottle_price: 50, status: "approved" },
        // The menu to choose:
        { id: "n-1", menu_id: "menu-new", restaurant_id: "rest-1", name: "Barolo", vintage: "2020", wine_library_id: "mw-1", bottle_price: 64, by_glass_price: 15, status: "approved" },
        { id: "n-2", menu_id: "menu-new", restaurant_id: "rest-1", name: "Chianti", wine_library_id: "mw-2", bottle_price: 55, status: "approved" },
        { id: "n-3", menu_id: "menu-new", restaurant_id: "rest-1", name: "Nebbiolo", category: "cocktail", wine_library_id: "mw-3", bottle_price: 40, status: "approved" },
        { id: "n-4", menu_id: "menu-new", restaurant_id: "rest-1", name: "Soave", wine_library_id: "mw-4", status: "approved" },
        { id: "n-5", menu_id: "menu-new", restaurant_id: "rest-1", name: "House red", wine_library_id: null, bottle_price: 20, status: "approved" },
        { id: "n-6", menu_id: "menu-new", restaurant_id: "rest-1", name: "Mystery", wine_library_id: "mw-6", status: "approved" },
      ],
      user_onboarding_progress: [],
    };
  }

  /** The SQL's answer: a locked kind is held and named, the rest is changed. */
  function rpcFor(tables: Record<string, Row[]>) {
    return (fn: string, args: Row) => {
      if (fn === "make_menu_current") {
        const menu = tables.restaurant_menus.find((m) => m.id === args.p_menu_id && m.restaurant_id === args.p_restaurant_id);
        if (!menu) return { data: null, error: { code: "P0002", message: "no menu" } };
        for (const m of tables.restaurant_menus.filter((x) => x.restaurant_id === args.p_restaurant_id && x.status === "active")) m.status = "archived";
        Object.assign(menu, { status: "active", made_current_at: T0 });
        return { data: { outcome: "made_current", previous_menu_ids: ["menu-old"], made_current_at: T0 }, error: null };
      }
      if (fn === "set_house_menu_price") {
        const open = (k: string) =>
          (tables.house_price_locks ?? []).find((l) => l.inventory_id === args.p_inventory_id && l.kind === k && l.released_at === null);
        const held = [
          args.p_set_bottle && open("bottle"),
          args.p_set_glass && open("glass"),
        ].filter(Boolean).map((l: any) => ({ kind: l.kind, lock_id: l.id, locked_price: l.locked_price, locked_by: l.locked_by, locked_at: l.locked_at }));
        const all = (!args.p_set_bottle || open("bottle")) && (!args.p_set_glass || open("glass"));
        return { data: { outcome: all ? "locked" : "changed", held }, error: null };
      }
      return { data: null, error: { message: `no rpc ${fn}` } };
    };
  }

  const setup = () => {
    const calls: RpcCall[] = [];
    const tables = house();
    const service = makeService(tables, { rpcCalls: calls, rpc: rpcFor(tables) });
    return { calls, tables, service };
  };

  it("L13: the plan says, per line and per kind, what choosing the menu would do -- and writes nothing", async () => {
    const { calls, tables, service } = setup();
    const plan = await service.planFor("rest-1", "menu-new");
    const by = Object.fromEntries(plan.lines.map((l) => [l.menuItemId, l]));
    expect(by["n-1"].bottle).toMatchObject({ result: "held_by_lock", menuPrice: 64, housePrice: 60, lock: { lockId: "lock-1", lockedPrice: 60, lockedBy: { userId: "user-1", name: "Aylin" } } });
    expect(by["n-1"].glass).toMatchObject({ result: "change", menuPrice: 15, housePrice: 14 });
    // A price that would be replaced says who set it and when.
    expect(by["n-2"].bottle).toMatchObject({ result: "change", lastSet: { by: { userId: "user-3", name: "Deniz" }, at: "2026-09-10T08:00:00Z", source: "manual" } });
    expect(by["n-2"].glass.result).toBe("blank_never_priced");
    expect(by["n-3"].bottle.result).toBe("new_wine");
    expect(by["n-4"].bottle.result).toBe("blank_kept");
    expect(by["n-4"].flag).toBe("blank_kept_last_known");
    expect(by["n-5"].bottle.result).toBe("not_linked");
    expect(by["n-6"].bottle.result).toBe("blank_never_priced");
    expect(by["n-6"].flag).toBe("blank_no_house_price");
    expect(plan.counts).toMatchObject({ held_by_lock: 1, change: 2, new_wine: 1, blank_kept: 1, not_linked: 2 });
    // Every open lock whose wine is not on this menu -- a removed wine included, a released lock not.
    expect(plan.dormantLocks).toEqual([
      expect.objectContaining({ lockId: "lock-9", wineName: "Old Rioja", active: false, lockedBy: { userId: "user-1", name: "Aylin" } }),
    ]);
    expect(plan.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(plan.namesReadable).toBe(true);
    expect(calls).toHaveLength(0);
    expect(tables.restaurant_menus.find((m) => m.id === "menu-new")!.status).toBe("draft");
  });

  it("r107 DD-r106-19: a price is named for the person who last changed THAT kind; a cleared price says it was cleared; a never-priced one says no price was set", async () => {
    const { tables, service } = setup();
    tables.restaurant_inventory.push(
      // A person priced the bottle, and a later person cleared it (PATCH menuPriceBottle: null).
      { id: "inv-5", restaurant_id: "rest-1", master_wine_id: "mw-5", wine_name: "Vermentino", menu_price_current: null, menu_price_glass: null, is_active: true },
      // Priced by the bottle only, by a person; the glass was never priced.
      { id: "inv-6", restaurant_id: "rest-1", master_wine_id: "mw-6", wine_name: "Verdicchio", menu_price_current: 70, menu_price_glass: null, is_active: true },
      // Created with no price at all: the trigger writes no history row for it.
      { id: "inv-7", restaurant_id: "rest-1", master_wine_id: "mw-7", wine_name: "Falanghina", menu_price_current: null, menu_price_glass: null, is_active: true },
    );
    tables.menu_price_versions.push(
      { id: "v-5a", restaurant_id: "rest-1", inventory_id: "inv-5", changed_by: "user-3", bottle_price: 70, glass_price: null, effective_from: "2026-09-01T08:00:00Z", change_source: "manual", effective_to: "2026-09-05T08:00:00Z" },
      { id: "v-5b", restaurant_id: "rest-1", inventory_id: "inv-5", changed_by: "user-1", bottle_price: null, glass_price: null, effective_from: "2026-09-05T08:00:00Z", change_source: "manual", effective_to: null },
      { id: "v-6", restaurant_id: "rest-1", inventory_id: "inv-6", changed_by: "user-3", bottle_price: 70, glass_price: null, effective_from: "2026-09-03T08:00:00Z", change_source: "manual", effective_to: null },
    );
    tables.menu_items.push(
      { id: "n-6", menu_id: "menu-new", restaurant_id: "rest-1", name: "Vermentino", wine_library_id: "mw-5", bottle_price: 35, status: "approved" },
      { id: "n-7", menu_id: "menu-new", restaurant_id: "rest-1", name: "Verdicchio", wine_library_id: "mw-6", bottle_price: 75, by_glass_price: 12, status: "approved" },
      { id: "n-8", menu_id: "menu-new", restaurant_id: "rest-1", name: "Falanghina", wine_library_id: "mw-7", bottle_price: 30, status: "approved" },
    );
    const plan = await service.planFor("rest-1", "menu-new");
    const by = Object.fromEntries(plan.lines.map((l) => [l.menuItemId, l]));
    // A price somebody cleared names the person who cleared it, and says so.
    expect(by["n-6"].bottle).toMatchObject({ result: "change", housePrice: null, lastSet: { by: { userId: "user-1", name: "Aylin" }, at: "2026-09-05T08:00:00Z", source: "manual", cleared: true } });
    // No row ever held a price: nobody is named.
    expect(by["n-8"].bottle).toMatchObject({ result: "change", housePrice: null, lastSet: null });
    // A priced kind names who set it; the kind the row never priced does not borrow its name.
    expect(by["n-7"].bottle).toMatchObject({ result: "change", housePrice: 70, lastSet: { by: { userId: "user-3", name: "Deniz" }, source: "manual", cleared: false } });
    expect(by["n-7"].glass).toMatchObject({ result: "change", housePrice: null, lastSet: null });
  });

  it("r107: a kind is credited to the person who last changed THAT kind, not to whoever changed the other one", async () => {
    const { tables, service } = setup();
    tables.restaurant_menus.find((m) => m.id === "menu-new")!.extracted_at = "2026-09-07T10:00:00Z";
    tables.restaurant_inventory.push({ id: "inv-8", restaurant_id: "rest-1", master_wine_id: "mw-8", wine_name: "Greco", menu_price_current: 70, menu_price_glass: 12, is_active: true });
    tables.menu_price_versions.push(
      // Deniz set the bottle at 70 on 09-04; Aylin later set only the glass, which snapshots the bottle again.
      { id: "v-8a", restaurant_id: "rest-1", inventory_id: "inv-8", changed_by: "user-3", bottle_price: 70, glass_price: null, effective_from: "2026-09-04T08:00:00Z", change_source: "manual", effective_to: "2026-09-10T08:00:00Z" },
      { id: "v-8b", restaurant_id: "rest-1", inventory_id: "inv-8", changed_by: "user-1", bottle_price: 70, glass_price: 12, effective_from: "2026-09-10T08:00:00Z", change_source: "manual", effective_to: null },
    );
    tables.menu_items.push({ id: "n-9", menu_id: "menu-new", restaurant_id: "rest-1", name: "Greco", wine_library_id: "mw-8", bottle_price: 75, by_glass_price: 14, status: "approved" });
    const line = (await service.planFor("rest-1", "menu-new")).lines.find((l) => l.menuItemId === "n-9")!;
    expect(line.bottle).toMatchObject({ lastSet: { by: { userId: "user-3", name: "Deniz" }, at: "2026-09-04T08:00:00Z" }, setAfterRead: false });
    expect(line.glass).toMatchObject({ lastSet: { by: { userId: "user-1", name: "Aylin" }, at: "2026-09-10T08:00:00Z" }, setAfterRead: true });
  });

  it("L11, as the founder confirmed it (\"The menu sets it, locks keep\"): a price a PERSON set after this menu was read is marked setAfterRead; a menu's own, or one set before the read, is not", async () => {
    const { tables, service } = setup();
    const menu = tables.restaurant_menus.find((m) => m.id === "menu-new")!;
    menu.extracted_at = "2026-09-05T10:00:00Z";
    // inv-1's price was last set by ANOTHER menu's choice after the read: not a person's.
    tables.menu_price_versions.push({ id: "v-1", restaurant_id: "rest-1", inventory_id: "inv-1", changed_by: "user-1", bottle_price: 60, glass_price: 14, effective_from: "2026-09-12T08:00:00Z", change_source: "import", effective_to: null });
    const lineOf = async (id: string) => (await service.planFor("rest-1", "menu-new")).lines.find((l) => l.menuItemId === id)!;

    const plan = await service.planFor("rest-1", "menu-new");
    expect(plan.readAt).toBe("2026-09-05T10:00:00Z");
    // Deniz typed the Chianti's 50.00 by hand on 2026-09-10, after the read: the menu replaces it, listed first.
    expect((await lineOf("n-2")).bottle).toMatchObject({ result: "change", setAfterRead: true });
    expect((await lineOf("n-1")).glass).toMatchObject({ result: "change", setAfterRead: false });
    // A price that is not being replaced is never marked.
    expect((await lineOf("n-1")).bottle.setAfterRead).toBe(false);

    // Accepted advice is a person's act too.
    const v2 = tables.menu_price_versions.find((v) => v.id === "v-2")!;
    v2.change_source = "agent_accepted";
    expect((await lineOf("n-2")).bottle.setAfterRead).toBe(true);
    // Set BEFORE the read: the menu already saw it.
    v2.change_source = "manual";
    menu.extracted_at = "2026-09-11T00:00:00Z";
    expect((await lineOf("n-2")).bottle.setAfterRead).toBe(false);
    // A legacy menu with no read moment falls back to when its row was made...
    delete menu.extracted_at;
    menu.created_at = "2026-09-01T00:00:00Z";
    expect((await service.planFor("rest-1", "menu-new")).readAt).toBe("2026-09-01T00:00:00Z");
    expect((await lineOf("n-2")).bottle.setAfterRead).toBe(true);
    // ...and with neither recorded, nothing is called "after".
    delete menu.created_at;
    expect((await service.planFor("rest-1", "menu-new")).readAt).toBeNull();
    expect((await lineOf("n-2")).bottle.setAfterRead).toBe(false);
  });

  // r13 walk 2026-11-12: the plan called a typed Negroni a "wine"; it now
  // carries each line's section so the page names the line by its kind.
  it("each plan line carries its section as read or set; a line with none carries null", async () => {
    const { tables, service } = setup();
    tables.menu_items.find((m: any) => m.id === "n-5")!.category = "   ";
    const plan = await service.planFor("rest-1", "menu-new");
    const by = Object.fromEntries(plan.lines.map((l) => [l.menuItemId, l]));
    expect(by["n-3"].category).toBe("cocktail");
    expect(by["n-1"].category).toBeNull();
    expect(by["n-5"].category).toBeNull();
  });

  it("L18: a locked wine that was NOT on the menu being replaced is 'returned', and a differing vintage is marked", async () => {
    const { service } = setup();
    const plan = await service.planFor("rest-1", "menu-new");
    const barolo = plan.lines.find((l) => l.menuItemId === "n-1")!;
    expect(barolo.returned).toBe(true);
    // Read "2020" beside the locked row's library vintage 2019: the lock still holds, the mark is there to be seen.
    expect(barolo.vintageMismatch).toBe(true);
    expect(barolo.house).toEqual({ wineName: "Barolo", vintage: 2019, active: true });
    // Chianti is on the current menu too: not "returned"; and it has no lock.
    expect(plan.lines.find((l) => l.menuItemId === "n-2")!.returned).toBe(false);
  });

  it("L18: the menus being replaced are read whole (the gap needs their lines), and the plan is the same", async () => {
    const { tables, service } = setup();
    // A second active menu carries the Barolo, so it is no longer "returned";
    // a discarded line stays out of the read, as it does in readLines.
    tables.restaurant_menus.push({ id: "menu-old2", restaurant_id: "rest-1", status: "active" });
    tables.menu_items.push(
      { id: "old2-1", menu_id: "menu-old2", restaurant_id: "rest-1", name: "Barolo", wine_library_id: "mw-1", bottle_price: 60, raw_extracted_text: "a,b,c,9.99", status: "approved" },
      { id: "old-9", menu_id: "menu-old", restaurant_id: "rest-1", name: "Soave", wine_library_id: "mw-4", status: "discarded" },
    );
    const selects: Array<{ menuId: string | null; columns: string }> = [];
    const supabase = (service as any).dbService.supabase;
    const from = supabase.from;
    supabase.from = (table: string) => {
      const api = from(table);
      if (table !== "menu_items") return api;
      const select = api.select;
      const eq = api.eq;
      let menuId: string | null = null;
      let columns = "";
      api.select = (c: string) => { columns = c; return select.call(api, c); };
      api.eq = (col: string, v: unknown) => {
        if (col === "menu_id") { menuId = String(v); selects.push({ menuId, columns }); }
        return eq.call(api, col, v);
      };
      return api;
    };
    const plan = await service.planFor("rest-1", "menu-new");
    const by = Object.fromEntries(plan.lines.map((l) => [l.menuItemId, l]));
    expect(by["n-1"].returned).toBe(false); // on menu-old2
    expect(by["n-4"].returned).toBe(false); // not locked, so never "returned"
    // Both reads are full lines now.
    const replaced = selects.filter((s) => s.menuId !== "menu-new");
    expect(replaced.map((s) => s.menuId).sort()).toEqual(["menu-old", "menu-old2"]);
    // The gap ("not on this file") needs each replaced line whole, so the read is the full line, not two columns.
    for (const s of replaced) expect(s.columns).toContain("wine_library_id");
    for (const s of replaced) expect(s.columns).toContain("inventory_item_id");
    expect(selects.find((s) => s.menuId === "menu-new")!.columns).toContain("raw_extracted_text");
  });

  it("L13: make-current without the plan's fingerprint is a 400, and nothing changes", async () => {
    const { calls, tables, service } = setup();
    await expect(service.makeCurrent("rest-1", "menu-new", "user-2")).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.makeCurrent("rest-1", "menu-new", "user-2", "  ")).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toHaveLength(0);
    expect(tables.restaurant_menus.find((m) => m.id === "menu-new")!.status).toBe("draft");
  });

  it("L13: a plan that changed since it was shown is a 409, and nothing changes", async () => {
    const { calls, tables, service } = setup();
    const shown = await service.planFor("rest-1", "menu-new");
    // Someone typed a new price while the page was open.
    tables.restaurant_inventory.find((r) => r.id === "inv-2")!.menu_price_current = 52;
    await expect(service.makeCurrent("rest-1", "menu-new", "user-2", shown.fingerprint)).rejects.toBeInstanceOf(ConflictException);
    // ...and a lock that was set while it was open changes the plan too.
    const again = await service.planFor("rest-1", "menu-new");
    tables.house_price_locks.push({ id: "lock-new", restaurant_id: "rest-1", inventory_id: "inv-2", kind: "bottle", locked_price: 52, locked_by: "user-1", locked_at: T0, released_at: null });
    await expect(service.makeCurrent("rest-1", "menu-new", "user-2", again.fingerprint)).rejects.toBeInstanceOf(ConflictException);
    expect(calls).toHaveLength(0);
    expect(tables.restaurant_menus.find((m) => m.id === "menu-new")!.status).toBe("draft");
  });

  it("L11/L15: the choice carries every line dated by the choice, naming the menu; a held kind is counted AND named", async () => {
    const { calls, tables, service } = setup();
    const plan = await service.planFor("rest-1", "menu-new");
    const r = await service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint);
    const writes = calls.filter(([fn]) => fn === "set_house_menu_price").map(([, a]) => a);
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) expect(w).toMatchObject({ p_effective_from: T0, p_menu_id: "menu-new", p_change_source: "import", p_changed_by: "user-2" });
    // The Barolo line named both kinds: the bottle was held, the glass changed -- "changed" AND the held bottle named.
    expect(r.held).toEqual([
      expect.objectContaining({ menuItemId: "n-1", name: "Barolo", kind: "bottle", lockId: "lock-1", lockedPrice: 60 }),
    ]);
    expect(r.priceSync.changed).toBeGreaterThanOrEqual(1);
    expect(r.returned).toEqual([{ menuItemId: "n-1", name: "Barolo" }]);
    expect(r.madeCurrentAt).toBe(T0);
    // The two flags were written on their lines.
    expect(tables.menu_items.find((m) => m.id === "n-4")!.price_flag).toBe("blank_kept_last_known");
    expect(tables.menu_items.find((m) => m.id === "n-6")!.price_flag).toBe("blank_no_house_price");
  });

  it("L4/L15: a line whose every named kind is held is 'locked', counted as such, and named", async () => {
    const { tables, service } = setup();
    // Only the Barolo bottle on this menu, and it is locked.
    tables.menu_items = tables.menu_items.filter((m) => m.menu_id !== "menu-new");
    tables.menu_items.push({ id: "n-7", menu_id: "menu-new", restaurant_id: "rest-1", name: "Barolo", wine_library_id: "mw-1", bottle_price: 70, status: "approved" });
    const plan = await service.planFor("rest-1", "menu-new");
    const r = await service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint);
    expect(r.priceSync).toEqual({ locked: 1 });
    expect(r.held).toEqual([expect.objectContaining({ menuItemId: "n-7", kind: "bottle", lockId: "lock-1" })]);
  });

  it("L12: silence changes nothing -- a wine the chosen menu does not list is not written, and a kind a line leaves blank is never named in the write", async () => {
    const { calls, tables, service } = setup();
    const plan = await service.planFor("rest-1", "menu-new");
    const r = await service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint);
    const writes = calls.filter(([fn]) => fn === "set_house_menu_price").map(([, a]) => a);
    // Old Rioja (inv-9) is on no line of this menu: no write names it, and its price stands.
    expect(writes.some((w) => w.p_inventory_id === "inv-9")).toBe(false);
    expect(tables.restaurant_inventory.find((r) => r.id === "inv-9")!.menu_price_current).toBe(80);
    // The Soave line (inv-4) states no price at all: nothing is written for it (answer 3 keeps 30.00),
    // and it is said as "no price" -- not as a failure (Soave and the new Mystery wine: two lines).
    expect(writes.some((w) => w.p_inventory_id === "inv-4")).toBe(false);
    expect(r.priceSync).toEqual({ changed: 3, not_linked: 1, no_price: 2 });
    expect(r.failed).toEqual([]);
    // The Chianti line states a bottle price only: the glass is not named, so the house's glass stands.
    expect(writes.find((w) => w.p_inventory_id === "inv-2")).toMatchObject({ p_set_bottle: true, p_bottle_price: 55, p_set_glass: false, p_glass_price: null });
  });

  it("L25: a lock list that cannot be read makes the plan a 500, and make-current cannot go ahead", async () => {
    const { calls, tables, service } = setup();
    const plan = await service.planFor("rest-1", "menu-new");
    (tables as any).__readFails = [{ house_price_locks: "permission denied" }];
    await expect(service.planFor("rest-1", "menu-new")).rejects.toBeInstanceOf(InternalServerErrorException);
    await expect(service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint)).rejects.toThrow(/price locks could not be read.*permission denied/);
    expect(calls.filter(([fn]) => fn === "make_menu_current")).toHaveLength(0);
  });

  it("L25: a plan whose people cannot be named says so, and still decides nothing from names", async () => {
    const { tables, service } = setup();
    const before = await service.planFor("rest-1", "menu-new");
    (tables as any).__readFails = [{ users: "timeout" }];
    const plan = await service.planFor("rest-1", "menu-new");
    expect(plan.namesReadable).toBe(false);
    expect(plan.namesReason).toMatch(/could not be named: timeout/);
    expect(plan.fingerprint).toBe(before.fingerprint);
  });

  it("L4: a menu price correction on a locked kind is 'locked', names the lock, and names the menu on the write", async () => {
    const calls: RpcCall[] = [];
    const tables = house();
    tables.restaurant_menus[0].status = "active";
    tables.menu_items.push({ id: "c-1", menu_id: "menu-old", restaurant_id: "rest-1", name: "Barolo", wine_library_id: "mw-1", bottle_price: 60, inventory_item_id: "inv-1", status: "approved" });
    const service = makeService(tables, { rpcCalls: calls, rpc: rpcFor(tables) });
    const r = await service.reviewMenuItem("c-1", "user-2", "rest-1", { fieldName: "bottle_price", newValue: "75" } as any);
    expect(r.priceSync).toBe("locked");
    expect(r.priceHeld).toEqual([expect.objectContaining({ kind: "bottle", lockId: "lock-1" })]);
    expect(calls[0][1]).toMatchObject({ p_menu_id: "menu-old" });
  });

  it("the people behind kept menus: a failed name read is said (namesReadable false), never dropped", async () => {
    const { tables, service } = setup();
    tables.restaurant_menus[0].extracted_by = "user-1";
    (tables as any).__readFails = [{ users: "timeout" }];
    const list = await service.listVersions("rest-1");
    expect(list.namesReadable).toBe(false);
    expect(list.namesReason).toMatch(/timeout/);
  });
});

describe("MenusService.getOnboardingProgress — the self-heal counts the lines a house has", () => {
  // A fake for this block alone, closer to PostgREST than the shared one where
  // it matters here: `.maybeSingle()` answers MORE than one row with an error
  // (postgrest-js PGRST116), `limit` limits, and a `menu_items` read embeds
  // `restaurant_menus!inner(...)` by `menu_id`, so a filter on
  // `restaurant_menus.<col>` drops the line when its version fails it (or is
  // missing), as an inner embed does. `readFails[table]` makes every read of
  // that table fail, or only its Nth read when given `{ message, nth }`
  // (1-based); writes still land.
  type ReadFail = string | { message: string; nth: number };
  function onboardingDb(
    tables: Record<string, Row[]>,
    readFails: Record<string, ReadFail> = {},
  ) {
    const reads: string[] = [];
    function from(table: string) {
      const preds: Array<(r: Row) => boolean> = [];
      let patch: Row | null = null;
      let cap = Infinity;
      const col = (r: Row, c: string) => {
        if (!c.includes(".")) return r[c];
        const [embedded, field] = c.split(".");
        if (table !== "menu_items" || embedded !== "restaurant_menus") {
          throw new Error(`fake: no embed ${embedded} on ${table}`);
        }
        const version = (tables.restaurant_menus || []).find(
          (m) => m.id === r.menu_id,
        );
        return version ? version[field] : undefined;
      };
      const hasEmbed = (c: string, r: Row) =>
        !c.includes(".") ||
        (tables.restaurant_menus || []).some((m) => m.id === r.menu_id);
      const rows = () =>
        (tables[table] || [])
          .filter((r) => preds.every((p) => p(r)))
          .slice(0, cap);
      const read = () => {
        reads.push(table);
        const fail = readFails[table];
        if (!fail) return null;
        if (typeof fail === "string") return { message: fail };
        const nth = reads.filter((t) => t === table).length;
        return nth === fail.nth ? { message: fail.message } : null;
      };
      const api: any = {
        select: () => api,
        eq: (c: string, v: any) => (
          preds.push((r) => hasEmbed(c, r) && col(r, c) === v),
          api
        ),
        neq: (c: string, v: any) => (
          preds.push((r) => hasEmbed(c, r) && col(r, c) !== v),
          api
        ),
        // gt/is are kept so the specs can run against the earlier rule (by
        // lines_extracted) and show it fails for the reason they name.
        gt: (c: string, v: number) => (
          preds.push((r) => col(r, c) != null && col(r, c) > v),
          api
        ),
        is: (c: string, v: null) => (
          preds.push((r) => (col(r, c) ?? null) === v),
          api
        ),
        // PostgREST `or` ("col.not.is.null" / "col.gt.<value>"), as the
        // invite read uses it.
        or: (expr: string) => {
          const terms = expr.split(",").map((t) => {
            const [c, ...rest] = t.split(".");
            const op = rest.join(".");
            return op === "not.is.null"
              ? (r: Row) => (r[c] ?? null) !== null
              : (r: Row) => r[c] != null && String(r[c]) > op.slice(3);
          });
          preds.push((r) => terms.some((f) => f(r)));
          return api;
        },
        limit: (n: number) => ((cap = n), api),
        order: () => api,
        update: (p: Row) => ((patch = p), api),
        maybeSingle: async () => {
          const err = read();
          if (err) return { data: null, error: err };
          const found = rows();
          if (found.length > 1) {
            return {
              data: null,
              error: {
                code: "PGRST116",
                message:
                  "JSON object requested, multiple (or no) rows returned",
              },
            };
          }
          return { data: found[0] ?? null, error: null };
        },
        then(resolve: any) {
          if (patch) {
            for (const r of rows()) Object.assign(r, patch);
            return resolve({ data: null, error: null });
          }
          const err = read();
          resolve(
            err ? { data: null, error: err } : { data: rows(), error: null },
          );
        },
      };
      return api;
    }
    return { db: { from } as any, reads };
  }

  function serviceOn(
    menus: Row[],
    items: Row[],
    readFails: Record<string, ReadFail> = {},
  ) {
    const tables: Record<string, Row[]> = {
      user_onboarding_progress: [
        {
          id: "uop-1",
          user_id: "invitee-1",
          restaurant_id: "rest-1",
          menu_uploaded: false,
          completed_at: null,
        },
      ],
      restaurant_menus: menus,
      menu_items: items,
      restaurants: [{ id: "rest-1", threshold_configured: true }],
    };
    const { db, reads } = onboardingDb(tables, readFails);
    const service = new MenusService(
      { supabase: db } as unknown as DatabaseService,
      undefined as any,
      undefined as any,
      undefined as any,
    );
    return { service, tables, reads };
  }

  // `lines_extracted` is what the read counted when the version was made; the
  // self-heal must not trust it, so most versions here carry a count that
  // disagrees with the lines they hold.
  const menu = (
    id: string,
    status: string,
    linesExtracted: number | null,
    source_method = "scan",
    restaurant_id = "rest-1",
  ) => ({
    id,
    restaurant_id,
    status,
    source_method,
    lines_extracted: linesExtracted,
  });
  const line = (
    id: string,
    menu_id: string,
    status = "approved",
    restaurant_id = "rest-1",
  ) => ({ id, menu_id, restaurant_id, status });

  it("a read that found no line, then lines typed in during review, reads as uploaded for a later invitee", async () => {
    // QA round 4 (#770): addMenuItem adds rows and never moves lines_extracted.
    const { service, tables } = serviceOn(
      [menu("m-1", "active", 0)],
      [line("i-1", "m-1", "flagged"), line("i-2", "m-1", "flagged")],
    );
    const progress = await service.getOnboardingProgress("invitee-1", "rest-1");
    expect(progress.menu_uploaded).toBe(true);
    expect(progress.activated).toBe(true);
    // OB-1: the read writes nothing; the fact is read from the house.
    expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
  });

  it("a CSV version and a manual version each count by their lines", async () => {
    const csv = serviceOn(
      [menu("m-1", "draft", 0, "csv")],
      [line("i-1", "m-1")],
    );
    const fromCsv = await csv.service.getOnboardingProgress("invitee-1", "rest-1");
    expect(fromCsv.menu_uploaded).toBe(true);
    const manual = serviceOn(
      [menu("m-1", "draft", null, "manual")],
      [line("i-1", "m-1", "flagged")],
    );
    const typed = await manual.service.getOnboardingProgress("invitee-1", "rest-1");
    expect(typed.menu_uploaded).toBe(true);
  });

  it("a version whose every line was discarded does not count, whatever its read count says", async () => {
    const { service, tables } = serviceOn(
      [menu("m-1", "active", 9)],
      [line("i-1", "m-1", "discarded"), line("i-2", "m-1", "discarded")],
    );
    const progress = await service.getOnboardingProgress("invitee-1", "rest-1");
    expect(progress.menu_uploaded).toBe(false);
    expect(progress.activated).toBe(false);
    expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
  });

  it("a version with no line at all does not count, even active and with no read count", async () => {
    const { service } = serviceOn([menu("m-1", "active", null)], []);
    const progress = await service.getOnboardingProgress("invitee-1", "rest-1");
    expect(progress.menu_uploaded).toBe(false);
  });

  it("a house holding two active versions with lines reads as uploaded, and nothing is written", async () => {
    const { service, tables } = serviceOn(
      [menu("m-1", "active", 12), menu("m-2", "active", 9)],
      [line("i-1", "m-1"), line("i-2", "m-2")],
    );
    const progress = await service.getOnboardingProgress("invitee-1", "rest-1");
    expect(progress.menu_uploaded).toBe(true);
    expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
  });

  it("a draft-only house with lines reads as uploaded for an invitee", async () => {
    const { service } = serviceOn(
      [menu("m-1", "draft", 7)],
      [line("i-1", "m-1")],
    );
    const progress = await service.getOnboardingProgress("invitee-1", "rest-1");
    expect(progress.menu_uploaded).toBe(true);
  });

  it("lines on an archived version do not count, nor another house's lines", async () => {
    const { service } = serviceOn(
      [menu("m-1", "archived", 30), menu("m-2", "draft", 4, "scan", "rest-2")],
      [line("i-1", "m-1"), line("i-2", "m-2", "approved", "rest-2")],
    );
    const progress = await service.getOnboardingProgress("invitee-1", "rest-1");
    expect(progress.menu_uploaded).toBe(false);
  });

  it("a failed read of the house's lines is said, not read as 'not uploaded'", async () => {
    const { service, tables } = serviceOn(
      [menu("m-1", "active", 12)],
      [line("i-1", "m-1")],
      { menu_items: "connection reset" },
    );
    await expect(service.getOnboardingProgress("invitee-1", "rest-1")).rejects.toThrow(
      /connection reset/,
    );
    expect(tables.user_onboarding_progress[0].menu_uploaded).toBe(false);
  });

  it("a stored flag set true says nothing: a house with no line reads as not uploaded (OB-1)", async () => {
    const { service, tables, reads } = serviceOn([], []);
    tables.user_onboarding_progress[0].menu_uploaded = true;
    const progress = await service.getOnboardingProgress("invitee-1", "rest-1");
    expect(progress.menu_uploaded).toBe(false);
    expect(progress.activated).toBe(false);
    expect(reads).toContain("menu_items");
  });
});

// Founder 2026-11-07: "Background job".
describe("MenusService — a scan reads in the background (founder 2026-11-07)", () => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: unknown[]) =>
      items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  const base = (): Record<string, Row[]> => ({
    restaurant_menus: [{ id: "menu-old", restaurant_id: "rest-1", status: "active" }],
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_inventory: [],
    menu_items: [],
    user_onboarding_progress: [],
    master_wine_library_submissions: [],
  });
  const reads = () => {
    const seen: string[] = [];
    return {
      seen,
      parser: {
        parseWithWarnings: async (file: string) => {
          seen.push(file);
          return { items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] };
        },
      },
    };
  };

  it("answers at once with the version it is reading; the read finishes on the server", async () => {
    const tables = base();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => {
          await gate;
          return { items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] };
        },
      },
    });
    const r = await service.importMenu({ method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any, "user-1");
    expect(r).toMatchObject({ reading: true, itemsExtracted: 0, items: [], pages: 1 });
    expect((await service.readStatus("rest-1", r.menuId)).state).toBe("reading");
    // Neither a plan nor a choice exists for a menu still being read.
    await expect(service.planFor("rest-1", r.menuId)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.makeCurrent("rest-1", r.menuId, "user-1", "fp")).rejects.toThrow(/still being read/);
    release();
    await service.whenRead(r.menuId);
    const done = await service.readStatus("rest-1", r.menuId);
    expect(done.state).toBe("done");
    expect(done.reply).toMatchObject({ menuId: r.menuId, itemsExtracted: 1, current: false });
    expect(tables.menu_items.filter((l) => l.menu_id === r.menuId)).toHaveLength(1);
  });

  it("several photos sent together are ONE version, read and kept as one PDF of that many pages", async () => {
    const tables = base();
    const { seen, parser } = reads();
    const service = makeService(tables, { wineSubmissions, scanParser: parser });
    const r = await service.importMenu(
      { method: "scan", data: { images: [PNG, `data:image/png;base64,${PNG}`, PNG] }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    await service.whenRead(r.menuId);
    expect(r.pages).toBe(3);
    expect(seen).toHaveLength(1);
    expect(seen[0].startsWith("JVBERi0")).toBe(true); // %PDF
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(Buffer.from(seen[0], "base64"))).getPageCount()).toBe(3);
    const mine = tables.restaurant_menus.filter((m) => m.id !== "menu-old");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ source_mime: "application/pdf", read_state: "done" });
  });

  it("refuses in words, before any read, a page that is not a photo it can join, and more than 20 pages", async () => {
    const tables = base();
    const { seen, parser } = reads();
    const service = makeService(tables, { wineSubmissions, scanParser: parser });
    const gif = Buffer.from("GIF89a....").toString("base64");
    await expect(
      service.importMenu({ method: "scan", data: { images: [PNG, gif] }, restaurantId: "rest-1" } as any, "user-1"),
    ).rejects.toThrow(/Page 2 is not a JPEG or PNG photo/);
    await expect(
      service.importMenu({ method: "scan", data: { images: Array(21).fill(PNG) }, restaurantId: "rest-1" } as any, "user-1"),
    ).rejects.toThrow(/at most 20 pages; this one has 21/);
    expect(seen).toHaveLength(0);
    expect(tables.restaurant_menus).toHaveLength(1);
  });

  it("the same bytes again reopen the read they made, not billed twice; readAgain reads them again", async () => {
    const tables = base();
    const { seen, parser } = reads();
    const service = makeService(tables, { wineSubmissions, scanParser: parser });
    const dto = { method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any;
    const first = await service.importMenu(dto, "user-1");
    await service.whenRead(first.menuId);
    const again = await service.importMenu(dto, "user-1");
    expect(again.menuId).toBe(first.menuId);
    expect(again.reopened).toBeDefined();
    expect(again.items).toEqual([expect.objectContaining({ name: "Opus One" })]);
    expect(seen).toHaveLength(1);
    const fresh = await service.importMenu({ ...dto, readAgain: true }, "user-1");
    await service.whenRead(fresh.menuId);
    expect(fresh.menuId).not.toBe(first.menuId);
    expect(seen).toHaveLength(2);
  });

  it("a double send while the first is still reading starts one read, not two", async () => {
    const tables = base();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => {
          calls++;
          await gate;
          return { items: [{ name: "Opus One" }], warnings: [] };
        },
      },
    });
    const dto = { method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any;
    const a = await service.importMenu(dto, "user-1");
    const b = await service.importMenu(dto, "user-1");
    expect([b.menuId, b.reading]).toEqual([a.menuId, true]);
    release();
    await service.whenRead(a.menuId);
    expect(calls).toBe(1);
  });

  it("two sends of the same file AT ONCE (both pass the look-up before either keeps a version) make one version and one read", async () => {
    const tables = base();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => {
          calls++;
          await gate;
          return { items: [{ name: "Opus One" }], warnings: [] };
        },
      },
    });
    const dto = { method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any;
    // Both look before either inserts: the look-up alone cannot tell them apart.
    const look = jest.spyOn(service as any, "sameFileRead");
    const [a, b] = await Promise.all([service.importMenu(dto, "user-1"), service.importMenu(dto, "user-1")]);
    expect(look.mock.calls.filter((c) => !(c[3] as any)?.readingOnly)).toHaveLength(2);
    expect(b.menuId).toBe(a.menuId);
    expect(b.reading).toBe(true);
    expect(tables.restaurant_menus.filter((m) => m.id !== "menu-old")).toHaveLength(1);
    release();
    await service.whenRead(a.menuId);
    expect(calls).toBe(1);
  });

  it("a reopened read is said as it is NOW: a line discarded since is gone, a corrected price is the corrected one", async () => {
    const tables = base();
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => ({
          items: [
            { name: "Opus One", bottle_price: 62 },
            { name: "Misread Line", bottle_price: 1 },
          ],
          warnings: [],
        }),
      },
    });
    const dto = { method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any;
    const first = await service.importMenu(dto, "user-1");
    await service.whenRead(first.menuId);
    const lines = tables.menu_items.filter((l) => l.menu_id === first.menuId);
    lines.find((l) => l.name === "Misread Line")!.status = "discarded";
    lines.find((l) => l.name === "Opus One")!.bottle_price = 70;
    const again = await service.importMenu(dto, "user-1");
    expect(again.menuId).toBe(first.menuId);
    expect(again.reopened).toBeDefined();
    expect(again.items).toHaveLength(1);
    expect(again.items[0]).toMatchObject({ name: "Opus One", bottlePrice: 70, matched: true });
    // What the read found stays what it found.
    expect(again.itemsExtracted).toBe(2);
  });

  it("the same file for another day is its own version; an upload naming no label reopens the labelled one", async () => {
    const tables = base();
    const { seen, parser } = reads();
    const service = makeService(tables, { wineSubmissions, scanParser: parser });
    const dto = { method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1", menuDate: "2026-11-11" } as any;
    const monday = await service.importMenu(dto, "user-1");
    await service.whenRead(monday.menuId);
    const tuesday = await service.importMenu({ ...dto, menuDate: "2026-11-12" }, "user-1");
    await service.whenRead(tuesday.menuId);
    expect(tuesday.menuId).not.toBe(monday.menuId);
    expect(tuesday.reopened).toBeUndefined();
    expect(tables.restaurant_menus.find((m) => m.id === tuesday.menuId)!.menu_date).toBe("2026-11-12");
    expect(seen).toHaveLength(2);
    const unlabelled = await service.importMenu({ ...dto, menuDate: undefined }, "user-1");
    expect(unlabelled.reopened).toBeDefined();
    expect(seen).toHaveLength(2);
  });

  it("a retired menu sent again is read as a new version; the current one reopens saying it is current", async () => {
    const tables = base();
    const { seen, parser } = reads();
    const service = makeService(tables, { wineSubmissions, scanParser: parser });
    const dto = { method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any;
    const first = await service.importMenu(dto, "user-1");
    await service.whenRead(first.menuId);
    const row = tables.restaurant_menus.find((m) => m.id === first.menuId)!;
    row.status = "active";
    const current = await service.importMenu(dto, "user-1");
    expect(current).toMatchObject({ menuId: first.menuId, current: true });
    row.status = "archived";
    const fresh = await service.importMenu(dto, "user-1");
    await service.whenRead(fresh.menuId);
    expect(fresh.menuId).not.toBe(first.menuId);
    expect(fresh.reopened).toBeUndefined();
    expect(seen).toHaveLength(2);
  });

  it("a read that breaks after its lines were kept drops them and ends FAILED in words; it can never be made current", async () => {
    const tables = base();
    const service = makeService(tables, { wineSubmissions, scanParser: reads().parser });
    // Breaks after menu_items were inserted for this version.
    jest.spyOn(service as any, "endRead").mockRejectedValueOnce(new Error("progress table down"));
    const r = await service.importMenu({ method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any, "user-1");
    await service.whenRead(r.menuId);
    const read = await service.readStatus("rest-1", r.menuId);
    expect(read.state).toBe("failed");
    expect(read.failure).toBe(
      "The read stopped with an error, and nothing from it was kept but the file: progress table down.",
    );
    expect(tables.menu_items.filter((l) => l.menu_id === r.menuId)).toHaveLength(0);
    // The library submission made for its line goes with it: nothing points back to it.
    expect(tables.master_wine_library_submissions).toHaveLength(0);
    await expect(service.planFor("rest-1", r.menuId)).rejects.toThrow(/This read failed/);
  });

  it("a read the sweep already ended stays FAILED when it finishes late, and keeps no line or submission", async () => {
    const tables = base();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async () => {
          await gate;
          return { items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] };
        },
      },
    });
    const r = await service.importMenu({ method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any, "user-1");
    // Another server (or the half-hour sweep) took this read for stopped.
    Object.assign(tables.restaurant_menus.find((m) => m.id === r.menuId)!, {
      read_state: "failed",
      read_failure: "The read stopped before it finished.",
    });
    release();
    await service.whenRead(r.menuId);
    const read = await service.readStatus("rest-1", r.menuId);
    expect(read.state).toBe("failed");
    expect(read.reply).toBeNull();
    expect(tables.menu_items.filter((l) => l.menu_id === r.menuId)).toHaveLength(0);
    expect(tables.master_wine_library_submissions).toHaveLength(0);
  });

  it("a read nobody is reading any more (a restart) is said to have FAILED when the house's menus are next read", async () => {
    const tables = base();
    tables.restaurant_menus.push({
      id: "menu-stuck",
      restaurant_id: "rest-1",
      status: "draft",
      read_state: "reading",
      extracted_at: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
    });
    // It had kept a line and its submission before the server stopped.
    tables.master_wine_library_submissions.push({ id: "sub-stuck", restaurant_id: "rest-1" });
    tables.menu_items.push({ id: "line-stuck", menu_id: "menu-stuck", restaurant_id: "rest-1", submission_id: "sub-stuck" });
    const service = makeService(tables, { wineSubmissions });
    const listed = await service.listVersions("rest-1");
    const v = listed.versions.find((x) => x.menuId === "menu-stuck")!;
    expect(v.readState).toBe("failed");
    expect(v.readFailure).toMatch(/stopped before it finished/);
    // A stopped read keeps no half of what it wrote, as a failed one does.
    expect(tables.menu_items.filter((l) => l.menu_id === "menu-stuck")).toHaveLength(0);
    expect(tables.master_wine_library_submissions).toHaveLength(0);
  });
});

// DD-r108-18 (menu-r108-7): the page promises the read shows when it is done,
// so a person who left hears it on the bell. Only the call that wins the
// `read_state = 'reading'` update writes, so a read ended twice rings once.
describe("MenusService — a long read that ends rings the bell of the house's owners and managers, once", () => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: unknown[]) =>
      items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  const base = (): Record<string, Row[]> => ({
    restaurant_menus: [{ id: "menu-old", restaurant_id: "rest-1", status: "active" }],
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_inventory: [],
    menu_items: [],
    user_onboarding_progress: [],
    master_wine_library_submissions: [],
    user_restaurant_access: [
      { user_id: "u-owner", restaurant_id: "rest-1", role: "owner", is_active: true },
      { user_id: "u-manager", restaurant_id: "rest-1", role: "manager", is_active: true },
      { user_id: "u-staff", restaurant_id: "rest-1", role: "staff", is_active: true },
      { user_id: "u-gone", restaurant_id: "rest-1", role: "manager", is_active: false },
      { user_id: "u-elsewhere", restaurant_id: "rest-2", role: "owner", is_active: true },
    ],
  });
  const bell = (fail = false) => {
    const rows: Row[] = [];
    return {
      rows,
      createNotification: async (n: Row) => {
        if (fail) throw new Error("notifications table is down");
        rows.push(n);
        return n;
      },
    };
  };
  const dto = { method: "scan", data: { imageBase64: PNG }, restaurantId: "rest-1" } as any;
  const held = () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    return {
      release: () => release(),
      parser: {
        parseWithWarnings: async () => {
          await gate;
          return { items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] };
        },
      },
    };
  };

  it("a finished read tells each owner and manager of that house once; staff, a former manager and another house hear nothing", async () => {
    const tables = base();
    const notifications = bell();
    const service = makeService(tables, {
      wineSubmissions,
      notifications,
      scanParser: { parseWithWarnings: async () => ({ items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] }) },
    });
    const r = await service.importMenu(dto, "u-staff");
    await service.whenRead(r.menuId);
    expect(notifications.rows.map((n) => n.userId).sort()).toEqual(["u-manager", "u-owner"]);
    for (const n of notifications.rows) {
      expect(n).toMatchObject({
        restaurantId: "rest-1",
        type: "menu_read",
        actionUrl: "/menu",
        metadata: { menuId: r.menuId, readState: "done" },
      });
      expect(n.message).toMatch(/^1 line was read\. No price has changed yet/);
    }
  });

  it("a manager whose membership has lapsed (valid_until past) or not begun (valid_from ahead) is not told (SEC-2026-09-28)", async () => {
    const tables = base();
    tables.user_restaurant_access.push(
      { user_id: "u-lapsed", restaurant_id: "rest-1", role: "manager", is_active: true, valid_until: new Date(Date.now() - 60_000).toISOString() },
      { user_id: "u-early", restaurant_id: "rest-1", role: "owner", is_active: true, valid_from: new Date(Date.now() + 86_400_000).toISOString() },
    );
    const notifications = bell();
    const service = makeService(tables, {
      wineSubmissions,
      notifications,
      scanParser: { parseWithWarnings: async () => ({ items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] }) },
    });
    const r = await service.importMenu(dto, "u-owner");
    await service.whenRead(r.menuId);
    expect(notifications.rows.map((n) => n.userId).sort()).toEqual(["u-manager", "u-owner"]);
  });

  it("a read ended twice (another server swept it, then this one finished) writes one row per person, the one that won", async () => {
    const tables = base();
    const notifications = bell();
    const { release, parser } = held();
    const thisServer = makeService(tables, { wineSubmissions, notifications, scanParser: parser });
    const r = await thisServer.importMenu(dto, "u-owner");
    // Another server, which is not reading it, takes the read for stopped.
    tables.restaurant_menus.find((m) => m.id === r.menuId)!.extracted_at = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    const otherServer = makeService(tables, { wineSubmissions, notifications });
    await otherServer.listVersions("rest-1");
    release();
    await thisServer.whenRead(r.menuId);
    expect((await thisServer.readStatus("rest-1", r.menuId)).state).toBe("failed");
    expect(notifications.rows.map((n) => [n.userId, n.metadata.readState]).sort()).toEqual([
      ["u-manager", "failed"],
      ["u-owner", "failed"],
    ]);
  });

  it("a read that finished first is not rung again by a later sweep", async () => {
    const tables = base();
    const notifications = bell();
    const service = makeService(tables, {
      wineSubmissions,
      notifications,
      scanParser: { parseWithWarnings: async () => ({ items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] }) },
    });
    const r = await service.importMenu(dto, "u-owner");
    await service.whenRead(r.menuId);
    tables.restaurant_menus.find((m) => m.id === r.menuId)!.extracted_at = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    await makeService(tables, { wineSubmissions, notifications }).listVersions("rest-1");
    expect(notifications.rows).toHaveLength(2);
    expect(notifications.rows.every((n) => n.metadata.readState === "done")).toBe(true);
  });

  it("a failed read says it failed, with no figure, whether nothing was read or the reader broke", async () => {
    for (const parseWithWarnings of [
      async () => ({ items: [], warnings: [] }),
      async () => {
        throw new Error("reader timed out after 120000 ms");
      },
    ]) {
      const tables = base();
      const notifications = bell();
      const service = makeService(tables, { wineSubmissions, notifications, scanParser: { parseWithWarnings } });
      const r = await service.importMenu(dto, "u-owner");
      await service.whenRead(r.menuId);
      expect(notifications.rows).toHaveLength(2);
      for (const n of notifications.rows) {
        expect(n.metadata.readState).toBe("failed");
        expect(n.title).toBe("The menu you sent could not be read");
        expect(`${n.title} ${n.message}`).not.toMatch(/\d/);
      }
    }
  });

  it("a bell that cannot be written leaves the finished read done, with its line", async () => {
    const tables = base();
    const service = makeService(tables, {
      wineSubmissions,
      notifications: bell(true),
      scanParser: { parseWithWarnings: async () => ({ items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] }) },
    });
    const r = await service.importMenu(dto, "u-owner");
    await service.whenRead(r.menuId);
    expect((await service.readStatus("rest-1", r.menuId)).state).toBe("done");
    expect(tables.menu_items.filter((l) => l.menu_id === r.menuId)).toHaveLength(1);
  });
});

// Founder 2026-11-07 ("Background job"): a version says where its read stands,
// and only a finished read has a plan or can be made current.
describe("MenusService — a version says where its read stands", () => {
  const tables = (): Record<string, Row[]> => ({
    restaurant_menus: [
      { id: "menu-old", restaurant_id: "rest-1", status: "active" },
      { id: "m-reading", restaurant_id: "rest-1", status: "draft", read_state: "reading", extracted_at: new Date().toISOString() },
      {
        id: "m-failed",
        restaurant_id: "rest-1",
        status: "draft",
        read_state: "failed",
        read_failure: "No line could be read from this file.",
        read_warnings: [null, { kind: "chunk_failed", pages: { first: 2, last: 2 } }],
      },
    ],
    menu_items: [],
  });

  it("lists each version's read state and failure; a version read before the column is done; a null warning is dropped", async () => {
    const service = makeService(tables());
    const { versions } = await service.listVersions("rest-1");
    const by = (id: string) => versions.find((v) => v.menuId === id)!;
    expect([by("menu-old").readState, by("menu-old").readFailure]).toEqual(["done", null]);
    expect(by("m-reading").readState).toBe("reading");
    expect(by("m-failed")).toMatchObject({
      readState: "failed",
      readFailure: "No line could be read from this file.",
      readWarnings: [{ kind: "chunk_failed", pages: { first: 2, last: 2 } }],
    });
  });

  it.each([
    ["m-reading", /still being read/],
    ["m-failed", /This read failed, so it has no lines to make current\. No line could be read/],
  ])("%s has no plan and cannot be made current (409), and nothing is written", async (id, said) => {
    const t = tables();
    const calls: RpcCall[] = [];
    const service = makeService(t, { rpcCalls: calls });
    await expect(service.planFor("rest-1", id)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.makeCurrent("rest-1", id, "user-1", "fp")).rejects.toThrow(said);
    expect(calls).toHaveLength(0);
    expect(t.restaurant_menus.find((m) => m.id === "menu-old")!.status).toBe("active");
  });
});

describe("houseZoneOf -- the zone a house's menu dates are said in (menu r21)", () => {
  it("keeps a real IANA zone and says why there is none otherwise", () => {
    expect(houseZoneOf("Europe/Istanbul", null)).toEqual({ timezone: "Europe/Istanbul", timezoneReason: null });
    expect(houseZoneOf(" America/Detroit ", null)).toEqual({ timezone: "America/Detroit", timezoneReason: null });
    expect(houseZoneOf(null, null)).toEqual({ timezone: null, timezoneReason: "the house has no time zone set" });
    expect(houseZoneOf("", null).timezone).toBeNull();
    expect(houseZoneOf("Mars/Olympus", null)).toEqual({
      timezone: null,
      timezoneReason: 'the house\'s time zone "Mars/Olympus" is not one this page knows',
    });
    expect(houseZoneOf("Europe/Istanbul", "timeout")).toEqual({
      timezone: null,
      timezoneReason: "the house's time zone could not be read (timeout)",
    });
  });

  it("the plan says the house's zone, and the zone never moves its fingerprint", async () => {
    const tables = (timezone: string | null): Record<string, Row[]> => ({
      restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "draft", extracted_at: "2026-11-12T03:05:00Z" }],
      menu_items: [
        { id: "mi-1", menu_id: "menu-1", restaurant_id: "rest-1", name: "Barolo", category: "red", bottle_price: 120, wine_library_id: null, status: "approved" },
      ],
      restaurants: [{ id: "rest-1", timezone }],
    });
    const zoned = await makeService(tables("Europe/Istanbul")).planFor("rest-1", "menu-1");
    const bare = await makeService(tables(null)).planFor("rest-1", "menu-1");
    expect(zoned).toMatchObject({ timezone: "Europe/Istanbul", timezoneReason: null });
    expect(bare).toMatchObject({ timezone: null, timezoneReason: "the house has no time zone set" });
    expect(zoned.fingerprint).toBe(bare.fingerprint);
  });
});

describe("MenusService — a failed read of the kept menus is said in plain words (r72 menu-error)", () => {
  const rows = (): Record<string, Row[]> => ({
    restaurant_menus: [
      { id: "m1", restaurant_id: "rest-1", status: "active", extracted_at: "2026-09-01T00:00:00Z" },
    ],
  });

  it("without the read_warnings column the list still reads, and the notes are unknown, not none", async () => {
    const tables = rows();
    (tables as any).__noColumn = [{ restaurant_menus: "read_warnings" }];
    const r = await makeService(tables).listVersions("rest-1");
    expect(r.versions.map((v) => v.menuId)).toEqual(["m1"]);
    expect(r.versions[0].readWarnings).toBeNull();
  });

  it("any other failed read is a plain sentence; the database's words ride in detail only", async () => {
    const tables = rows();
    (tables as any).__readFails = [{ restaurant_menus: "column restaurant_menus.foo does not exist" }];
    const err: any = await makeService(tables).listVersions("rest-1").catch((e) => e);
    const body = err.getResponse();
    expect(err.getStatus()).toBe(500);
    expect(body.message).toBe("The menus could not be read just now. Try again.");
    expect(body.message).not.toMatch(/column|restaurant_menus/);
    expect(body.detail).toMatch(/restaurant_menus\.foo does not exist/);
  });

  it("a read_warnings failure that is not a missing column is not papered over", async () => {
    const tables = rows();
    (tables as any).__readFails = [{ restaurant_menus: "permission denied for column read_warnings" }];
    const err: any = await makeService(tables).listVersions("rest-1").catch((e) => e);
    expect(err.getResponse().message).toBe("The menus could not be read just now. Try again.");
  });

  it("the same words under another error code are not taken for a missing column", async () => {
    const tables = rows();
    (tables as any).__noColumn = [{ restaurant_menus: "read_warnings" }];
    (tables as any).__noColumnCode = ["42501"];
    const err: any = await makeService(tables).listVersions("rest-1").catch((e) => e);
    expect(err.getResponse().message).toBe("The menus could not be read just now. Try again.");
  });

  it("a missing column other than read_warnings is not papered over", async () => {
    const tables = rows();
    (tables as any).__noColumn = [{ restaurant_menus: "id" }];
    const err: any = await makeService(tables).listVersions("rest-1").catch((e) => e);
    expect(err.getResponse().message).toBe("The menus could not be read just now. Try again.");
  });
});

/**
 * A LINE LINKED TO THE HOUSE'S OWN GOOD IS CARRIED BY THAT LINK (r21 D1, part
 * 2): a good whose row names no library wine (a house gin) used to be left out
 * of the plan and the carry, which keyed on the library wine alone.
 */
describe("a line linked to a good with no library wine is planned and carried by its link", () => {
  const priceRpc = (tables: Record<string, Row[]>) => (fn: string, args: Row) => {
    if (fn === "make_menu_current") {
      for (const m of tables.restaurant_menus) m.status = m.id === args.p_menu_id ? "active" : "archived";
      return { data: { outcome: "made_current", previous_menu_ids: ["menu-old"], made_current_at: "2026-11-13T12:00:00Z" }, error: null };
    }
    if (fn === "set_house_menu_price") return { data: { outcome: "changed", held: [] }, error: null };
    return { data: null, error: null };
  };
  const house = (lines: Row[], inventory: Row[]): Record<string, Row[]> => ({
    restaurant_menus: [
      { id: "menu-old", restaurant_id: "rest-1", status: "active" },
      { id: "menu-new", restaurant_id: "rest-1", status: "draft", read_status: "done" },
    ],
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_inventory: inventory,
    menu_items: lines.map((l, i) => ({
      id: `line-${i + 1}`,
      menu_id: "menu-new",
      restaurant_id: "rest-1",
      status: "approved",
      source: "csv",
      wine_library_id: null,
      created_at: "2026-11-13T10:00:00Z",
      ...l,
    })),
  });
  const gin = { id: "inv-gin", restaurant_id: "rest-1", master_wine_id: null, display_name: "House London Dry Gin", kind: "spirit", is_active: true, menu_price_current: null, menu_price_glass: null };

  it("the plan prices it on the good and the choice writes the good's price", async () => {
    const calls: RpcCall[] = [];
    const tables = house([{ name: "House London Dry Gin", category: "spirit", bottle_price: 40, inventory_item_id: "inv-gin" }], [{ ...gin }]);
    const service = makeService(tables, { rpcCalls: calls, rpc: priceRpc(tables) });
    const plan = await service.planFor("rest-1", "menu-new");
    expect(plan.lines[0]).toMatchObject({ inventoryId: "inv-gin", bottle: { result: "change", menuPrice: 40 } });
    const r = await service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint);
    expect(r).toMatchObject({ outcome: "made_current", priceSync: { changed: 1 } });
    const price = calls.filter(([fn]) => fn === "set_house_menu_price");
    expect(price).toHaveLength(1);
    expect(price[0][1]).toMatchObject({ p_inventory_id: "inv-gin", p_bottle_price: 40 });
    expect(tables.restaurant_inventory).toHaveLength(1);
  });

  it("an unpriced line on an unpriced gin is called a spirit, never a wine (D4)", async () => {
    const tables = house([{ name: "House London Dry Gin", category: "spirit", inventory_item_id: "inv-gin" }], [{ ...gin }]);
    const service = makeService(tables, { rpc: priceRpc(tables) });
    const plan = await service.planFor("rest-1", "menu-new");
    expect(plan.lines[0].flag).toBe("blank_no_house_price");
    await service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint);
    expect(tables.menu_items[0].price_flag).toBe("blank_no_house_price");
    expect(tables.menu_items[0].price_flag_note).toMatch(/the house had no price for this spirit either/);
  });

  it("a link to a good that is gone is said on the line, and no row is made for it", async () => {
    const tables = house([{ name: "House London Dry Gin", bottle_price: 40, inventory_item_id: "inv-gone" }], [{ ...gin }]);
    const service = makeService(tables, { rpc: priceRpc(tables) });
    const plan = await service.planFor("rest-1", "menu-new");
    expect(plan.lines[0].bottle.result).toBe("not_linked");
    const r = await service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint);
    expect(r.priceSync).toEqual({ failed: 1 });
    expect(r.failed[0].error).toMatch(/no longer in the house's inventory/);
    expect(tables.restaurant_inventory).toHaveLength(1);
  });

  it("a link to another house's good is never followed: its price is not touched", async () => {
    const calls: RpcCall[] = [];
    const theirs = { ...gin, id: "inv-theirs", restaurant_id: "rest-2" };
    const tables = house([{ name: "House London Dry Gin", bottle_price: 40, inventory_item_id: "inv-theirs" }], [{ ...gin }, theirs]);
    const service = makeService(tables, { rpcCalls: calls, rpc: priceRpc(tables) });
    const plan = await service.planFor("rest-1", "menu-new");
    const r = await service.makeCurrent("rest-1", "menu-new", "user-2", plan.fingerprint);
    expect(calls.filter(([fn, a]) => fn === "set_house_menu_price" && a.p_inventory_id === "inv-theirs")).toHaveLength(0);
    expect(r.priceSync).toEqual({ failed: 1 });
  });
});

/**
 * A MENU LINE FINDS THE HOUSE'S OWN GOOD FIRST (r21 walk, D1 and D4). A line
 * that names exactly one good the house carries is linked to it: no library
 * row, no second inventory row. Its price is carried onto that good.
 */
describe("a menu line finds the house's own good before the library (r21 D1)", () => {
  const spyLibrary = () => {
    const sent: unknown[] = [];
    return {
      sent,
      resolveLibraryWinesBatch: async (items: unknown[]) => {
        sent.push(...items);
        return items.map(() => ({ masterWineId: "mw-new", matched: false, libraryTier: 3, confidence: 40 }));
      },
      normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
    };
  };
  const priceRpc = (fn: string) =>
    fn === "set_house_menu_price" ? { data: { outcome: "changed", held: [] }, error: null } : { data: null, error: null };
  const good = (over: Row): Row => ({ restaurant_id: "rest-1", is_active: true, deleted_at: null, menu_price_current: null, menu_price_glass: null, ...over });
  const house = (inventory: Row[], extra: Record<string, Row[]> = {}): Record<string, Row[]> => ({
    restaurant_menus: [{ id: "menu-1", restaurant_id: "rest-1", status: "active" }],
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_inventory: inventory,
    menu_items: [],
    master_wine_library_submissions: [],
    ...extra,
  });

  it("a hand-added line naming the house's wine, year typed in the name, links that wine: no library row, no second row", async () => {
    const lib = spyLibrary();
    const calls: RpcCall[] = [];
    const tables = house(
      [good({ id: "inv-c1", master_wine_id: "mw-c1", display_name: "Local Check Cabernet", wine_name: "Local Check Cabernet", kind: "wine", menu_price_current: 70 })],
      { master_wine_library: [{ id: "mw-c1", vintage: 2020 }] },
    );
    const service = makeService(tables, { wineSubmissions: lib, rpcCalls: calls, rpc: priceRpc });
    const item = await service.addMenuItem({ menuId: "menu-1", name: "Local Check Cabernet 2020", bottle_price: 75 } as any, "user-1", "rest-1", true);

    expect(lib.sent).toHaveLength(0);
    expect(tables.restaurant_inventory).toHaveLength(1);
    expect(tables.master_wine_library_submissions).toHaveLength(0);
    expect(tables.menu_items[0]).toMatchObject({ wine_library_id: "mw-c1", inventory_item_id: "inv-c1" });
    expect(item).toMatchObject({ inventoryItemId: "inv-c1", inventoryCreated: false, submissionId: null, matched: true, priceSync: "changed" });
    const price = calls.filter(([fn]) => fn === "set_house_menu_price");
    expect(price).toHaveLength(1);
    expect(price[0][1]).toMatchObject({ p_inventory_id: "inv-c1", p_bottle_price: 75 });
  });

  it("another vintage of the same name is not the house's wine: it goes to the library", async () => {
    const lib = spyLibrary();
    const tables = house(
      [good({ id: "inv-c1", master_wine_id: "mw-c1", display_name: "Local Check Cabernet", kind: "wine" })],
      { master_wine_library: [{ id: "mw-c1", vintage: 2019 }] },
    );
    const service = makeService(tables, { wineSubmissions: lib, rpc: priceRpc });
    await service.addMenuItem({ menuId: "menu-1", name: "Local Check Cabernet 2020" } as any, "user-1", "rest-1", true);
    expect(lib.sent).toHaveLength(1);
    expect(tables.menu_items[0].wine_library_id).toBe("mw-new");
  });

  it("a spirit line links the house's gin whose row names no library wine, and an unpriced one is called a spirit (D4)", async () => {
    const lib = spyLibrary();
    const tables = house([good({ id: "inv-gin", master_wine_id: null, display_name: "House London Dry Gin", kind: "spirit" })]);
    const service = makeService(tables, { wineSubmissions: lib, rpc: priceRpc });
    const item = await service.addMenuItem({ menuId: "menu-1", name: "House London Dry Gin", category: "Spirits" } as any, "user-1", "rest-1", true);

    expect(lib.sent).toHaveLength(0);
    expect(tables.restaurant_inventory).toHaveLength(1);
    expect(tables.menu_items[0]).toMatchObject({ wine_library_id: null, inventory_item_id: "inv-gin" });
    expect(item).toMatchObject({ inventoryItemId: "inv-gin", priceSync: "no_price", priceFlag: "blank_no_house_price" });
    expect(item.priceFlagNote).toMatch(/the house had no price for this spirit either/);
    expect(tables.menu_items[0].price_flag_note).not.toMatch(/wine/);
  });

  it("a priced spirit line sets the price on the house's gin, by its row", async () => {
    const calls: RpcCall[] = [];
    const tables = house([good({ id: "inv-gin", master_wine_id: null, display_name: "House London Dry Gin", kind: "spirit" })]);
    const service = makeService(tables, { wineSubmissions: spyLibrary(), rpcCalls: calls, rpc: priceRpc });
    const item = await service.addMenuItem({ menuId: "menu-1", name: "house london dry gin", category: "Spirits", by_glass_price: 12 } as any, "user-1", "rest-1", true);
    expect(item.priceSync).toBe("changed");
    const price = calls.filter(([fn]) => fn === "set_house_menu_price");
    expect(price).toHaveLength(1);
    expect(price[0][1]).toMatchObject({ p_inventory_id: "inv-gin", p_glass_price: 12 });
  });

  it("a good of another kind, or another house's good, is never taken", async () => {
    const lib = spyLibrary();
    const tables = house([
      good({ id: "inv-food", master_wine_id: null, display_name: "House London Dry Gin", kind: "food" }),
      good({ id: "inv-wine", master_wine_id: null, display_name: "House London Dry Gin", kind: "wine" }),
      good({ id: "inv-other-house", restaurant_id: "rest-2", master_wine_id: null, display_name: "House London Dry Gin", kind: "spirit" }),
    ]);
    const service = makeService(tables, { wineSubmissions: lib, rpc: priceRpc });
    const item = await service.addMenuItem({ menuId: "menu-1", name: "House London Dry Gin", category: "Spirits" } as any, "user-1", "rest-1", true);
    expect(lib.sent).toHaveLength(1);
    expect(item.houseCandidates).toBeUndefined();
    expect(["inv-food", "inv-wine", "inv-other-house"]).not.toContain(tables.menu_items[0].inventory_item_id);
  });

  it("two of the house's goods that fit are not guessed between: the line goes to the library and names both", async () => {
    const lib = spyLibrary();
    const tables = house([
      good({ id: "inv-a", master_wine_id: null, display_name: "House Red", kind: "wine" }),
      good({ id: "inv-b", master_wine_id: null, wine_name: "HOUSE RED", display_name: "House red.", kind: "other" }),
    ]);
    const service = makeService(tables, { wineSubmissions: lib, rpc: priceRpc });
    const item = await service.addMenuItem({ menuId: "menu-1", name: "House Red" } as any, "user-1", "rest-1", true);
    expect(lib.sent).toHaveLength(1);
    expect(item.houseCandidates?.map((c) => c.inventoryItemId)).toEqual(["inv-a", "inv-b"]);
    expect(tables.menu_items[0].wine_library_id).toBe("mw-new");
  });

  it("a failed read of the house's goods adds nothing: it is never taken for a house that carries nothing", async () => {
    const lib = spyLibrary();
    const tables = house([good({ id: "inv-gin", master_wine_id: null, display_name: "House London Dry Gin", kind: "spirit" })]);
    (tables as any).__readFails = [{ restaurant_inventory: "connection reset" }];
    const service = makeService(tables, { wineSubmissions: lib, rpc: priceRpc });
    await expect(
      service.addMenuItem({ menuId: "menu-1", name: "House London Dry Gin" } as any, "user-1", "rest-1", true),
    ).rejects.toThrow(/the house's goods could not be read: connection reset/);
    expect(lib.sent).toHaveLength(0);
    expect(tables.menu_items).toHaveLength(0);
  });

  it("a kitchen line is never matched: adding a dish does not even read the house's goods", async () => {
    const lib = spyLibrary();
    const tables = house([good({ id: "inv-x", master_wine_id: null, display_name: "Tiramisu", kind: "other" })]);
    (tables as any).__readFails = [{ restaurant_inventory: "connection reset" }];
    const service = makeService(tables, { wineSubmissions: lib, rpc: priceRpc });
    const item = await service.addMenuItem({ menuId: "menu-1", name: "Tiramisu", category: "dessert", bottle_price: 9 } as any, "user-1", "rest-1", true);
    expect(item.priceSync).toBe("kitchen_line");
    expect(tables.menu_items[0].inventory_item_id ?? null).toBeNull();
    expect(lib.sent).toHaveLength(0);
  });

  it("a kept menu's line keeps its link; the plan and the choice carry its price onto the house's gin", async () => {
    const lib = spyLibrary();
    const calls: RpcCall[] = [];
    const tables: Record<string, Row[]> = {
      restaurant_menus: [{ id: "menu-old", restaurant_id: "rest-1", status: "active" }],
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [good({ id: "inv-gin", master_wine_id: null, display_name: "House London Dry Gin", kind: "spirit" })],
      menu_items: [],
      user_onboarding_progress: [],
      master_wine_library_submissions: [],
    };
    const service = makeService(tables, {
      wineSubmissions: lib,
      rpcCalls: calls,
      rpc: (fn: string, args: Row) => {
        if (fn === "make_menu_current") {
          for (const m of tables.restaurant_menus) m.status = m.id === args.p_menu_id ? "active" : "archived";
          return { data: { outcome: "made_current", previous_menu_ids: ["menu-old"], made_current_at: "2026-11-13T12:00:00Z" }, error: null };
        }
        return priceRpc(fn);
      },
      scanParser: { parseWithWarnings: async () => ({ items: [{ name: "House London Dry Gin", category: "spirit", bottle_price: 40 }], warnings: [] }) },
    });
    const read = await service.importMenu(
      { method: "scan", data: { imageBase64: Buffer.from("%PDF").toString("base64") }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    await (service as any).whenRead?.(read.menuId);
    expect(lib.sent).toHaveLength(0);
    const line = tables.menu_items.find((m) => m.menu_id === read.menuId)!;
    expect(line).toMatchObject({ wine_library_id: null, inventory_item_id: "inv-gin" });
    // Kept, not current: the house's price is not touched yet.
    expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(0);

    const plan = await service.planFor("rest-1", read.menuId);
    expect(plan.lines).toHaveLength(1);
    expect(plan.lines[0]).toMatchObject({ inventoryId: "inv-gin", bottle: { result: "change", menuPrice: 40 } });

    const r = await service.makeCurrent("rest-1", read.menuId, "user-2", plan.fingerprint);
    expect(r).toMatchObject({ outcome: "made_current", priceSync: { changed: 1 } });
    const price = calls.filter(([fn]) => fn === "set_house_menu_price");
    expect(price).toHaveLength(1);
    expect(price[0][1]).toMatchObject({ p_inventory_id: "inv-gin", p_bottle_price: 40 });
    expect(tables.restaurant_inventory).toHaveLength(1);
  });
});

describe("the current menu, exported and read back, moves no price (r105 menu-4)", () => {
  const byName: Record<string, string> = { Barolo: "mw-1", Chianti: "mw-2", Rose: "mw-3" };
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: Array<{ name?: string }>) =>
      items.map((i) => ({ masterWineId: byName[String(i.name)] ?? null, matched: !!byName[String(i.name)], libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  const house = (): Record<string, Row[]> => ({
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_menus: [{ id: "menu-cur", restaurant_id: "rest-1", status: "active", made_current_at: "2026-09-21T12:00:00Z" }],
    restaurant_inventory: [
      // Barolo: its bottle price is LOCKED at 60; the glass is free at 14.
      { id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1", wine_name: "Barolo", menu_price_current: 60, menu_price_glass: 14, is_active: true },
      { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Chianti", menu_price_current: 50, menu_price_glass: null, is_active: true },
      // Rose: no price on the menu and none at the house.
      { id: "inv-3", restaurant_id: "rest-1", master_wine_id: "mw-3", wine_name: "Rose", menu_price_current: null, menu_price_glass: null, is_active: true },
    ],
    house_price_locks: [
      { id: "lock-1", restaurant_id: "rest-1", inventory_id: "inv-1", kind: "bottle", locked_price: 60, locked_by: "user-1", locked_at: "2026-09-01T09:00:00Z", released_at: null },
    ],
    menu_price_versions: [],
    users: [{ user_id: "user-1", name: "Aylin" }],
    menu_items: [
      { id: "c-1", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Barolo", category: "Red", wine_library_id: "mw-1", inventory_item_id: "inv-1", bottle_price: 60, by_glass_price: 14, status: "approved" },
      { id: "c-2", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Chianti", category: "Red", wine_library_id: "mw-2", inventory_item_id: "inv-2", bottle_price: 50, status: "approved" },
      { id: "c-3", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Rose", category: "Rose", wine_library_id: "mw-3", inventory_item_id: "inv-3", status: "approved" },
    ],
    user_onboarding_progress: [],
    master_wine_library_submissions: [],
  });

  it("reading the export of the current menu back makes a plan in which no price moves", async () => {
    const tables = house();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const current = await service.getMenu("rest-1", { rawLine: false });
    const sheet = menuSheet(current.items as unknown as Array<Record<string, unknown>>);
    expect(sheet.split("\r\n").filter(Boolean)).toHaveLength(4);

    const read: any = await service.importMenu(
      { method: "csv", data: { csvContent: sheet }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    const plan = await service.planFor("rest-1", read.menuId);
    expect(plan.lines).toHaveLength(3);
    expect(plan.counts.change).toBe(0);
    const kinds = plan.lines.flatMap((l) => [l.bottle.result, l.glass.result]);
    expect(kinds).not.toContain("change");
    expect(kinds).not.toContain("new_wine");
    // The unpriced Rose stays unpriced; it is not turned into a move.
    const rose = plan.lines.find((l) => l.name === "Rose")!;
    expect(rose.bottle.menuPrice).toBeNull();
    expect(rose.bottle.housePrice).toBeNull();
  });
});

describe("a decimal-comma sheet, exported and read back, moves no price (r106 menu-2, tr-TR)", () => {
  const byName: Record<string, string> = { Barolo: "mw-1", Chianti: "mw-2", Rose: "mw-3" };
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: Array<{ name?: string }>) =>
      items.map((i) => ({ masterWineId: byName[String(i.name)] ?? null, matched: !!byName[String(i.name)], libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  // Every price has a fractional part, and one is over a thousand: the shapes a
  // decimal-comma file reads a hundredfold (62,50 -> 6250) or two ways (1.250).
  const house = (): Record<string, Row[]> => ({
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_menus: [{ id: "menu-cur", restaurant_id: "rest-1", status: "active", made_current_at: "2026-09-21T12:00:00Z" }],
    restaurant_inventory: [
      { id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1", wine_name: "Barolo", menu_price_current: 1250.75, menu_price_glass: 62.5, is_active: true },
      { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Chianti", menu_price_current: 1250, menu_price_glass: null, is_active: true },
      { id: "inv-3", restaurant_id: "rest-1", master_wine_id: "mw-3", wine_name: "Rose", menu_price_current: 0.5, menu_price_glass: 7.05, is_active: true },
    ],
    house_price_locks: [],
    menu_price_versions: [],
    users: [{ user_id: "user-1", name: "Aylin" }],
    menu_items: [
      { id: "c-1", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Barolo", category: "Red", wine_library_id: "mw-1", inventory_item_id: "inv-1", bottle_price: 1250.75, by_glass_price: 62.5, status: "approved" },
      { id: "c-2", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Chianti", category: "Red", wine_library_id: "mw-2", inventory_item_id: "inv-2", bottle_price: 1250, status: "approved" },
      { id: "c-3", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Rose", category: "Rose", wine_library_id: "mw-3", inventory_item_id: "inv-3", bottle_price: 0.5, by_glass_price: 7.05, status: "approved" },
    ],
    user_onboarding_progress: [],
    master_wine_library_submissions: [],
  });

  it("writes a semicolon sheet with comma decimals, and reading it back moves no price to the cent", async () => {
    const tables = house();
    const service = makeService(tables, { wineSubmissions, csvParser: new CsvParserService() });
    const current = await service.getMenu("rest-1", { rawLine: false });
    const sheet = menuSheet(current.items as unknown as Array<Record<string, unknown>>, { decimal: "," });
    const lines = sheet.split("\r\n").filter(Boolean);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe("name;producer;vintage;region;grape_variety;category;by_glass_price;bottle_price");
    expect(lines[1]).toBe("Barolo;;;;;Red;62,5;1250,75");

    const read: any = await service.importMenu(
      { method: "csv", data: { csvContent: sheet }, restaurantId: "rest-1" } as any,
      "user-1",
    );
    const plan = await service.planFor("rest-1", read.menuId);
    expect(plan.lines).toHaveLength(3);
    expect(plan.counts.change).toBe(0);
    const kinds = plan.lines.flatMap((l) => [l.bottle.result, l.glass.result]);
    expect(kinds).not.toContain("change");
    const prices = Object.fromEntries(plan.lines.map((l) => [l.name, [l.bottle.menuPrice, l.glass.menuPrice]]));
    expect(prices).toEqual({ Barolo: [1250.75, 62.5], Chianti: [1250, null], Rose: [0.5, 7.05] });
  });
});

describe("a failed read is taken off the kept list, retired and never deleted (r105 menu-6)", () => {
  const house = (): Record<string, Row[]> => ({
    restaurant_menus: [
      { id: "m-active", restaurant_id: "rest-1", status: "active", read_state: "done", made_current_at: "2026-09-21T12:00:00Z" },
      { id: "m-failed", restaurant_id: "rest-1", status: "draft", read_state: "failed", read_failure: "No line could be read.", source_path: "rest-1/x.pdf" },
      { id: "m-reading", restaurant_id: "rest-1", status: "draft", read_state: "reading" },
      { id: "m-draft", restaurant_id: "rest-1", status: "draft", read_state: "done" },
      { id: "m-other", restaurant_id: "rest-2", status: "draft", read_state: "failed" },
    ],
    users: [{ user_id: "user-1", name: "Aylin" }],
    restaurants: [{ id: "rest-1", timezone: "UTC" }],
    menu_items: [],
  });

  it("retires a failed read: archived with who and when, the file kept, and the list leaves it out", async () => {
    const tables = house();
    const service = makeService(tables);
    expect((await service.listVersions("rest-1")).versions.map((v) => v.menuId)).toContain("m-failed");
    await expect(service.removeFailedRead("rest-1", "m-failed", "user-1")).resolves.toEqual({ menuId: "m-failed", removed: true });
    const row = tables.restaurant_menus.find((m) => m.id === "m-failed")!;
    expect(row).toMatchObject({ status: "archived", retired_by: "user-1", read_state: "failed", source_path: "rest-1/x.pdf" });
    expect(row.retired_at).toBeTruthy();
    const after = await service.listVersions("rest-1");
    expect(after.versions.map((v) => v.menuId)).not.toContain("m-failed");
    // A removed failed read is not "the last menu used".
    expect(after.lastUsed).toBeNull();
    expect(tables.restaurant_menus).toHaveLength(5);
  });

  it("lists what was taken off, with who and when, so the way back outlives the 4 s sentence (r108 menu-2)", async () => {
    const tables = house();
    tables.restaurant_menus.push(
      { id: "m-off-old", restaurant_id: "rest-1", status: "archived", read_state: "failed", retired_at: "2026-11-01T09:00:00Z", retired_by: "user-1" },
      { id: "m-off-other", restaurant_id: "rest-2", status: "archived", read_state: "failed", retired_at: "2026-11-02T09:00:00Z" },
      // An archived failed read that WAS current once is a retired menu, not one taken off.
      { id: "m-was-current", restaurant_id: "rest-1", status: "archived", read_state: "failed", made_current_at: "2026-10-01T00:00:00Z", retired_at: "2026-10-05T00:00:00Z" },
    );
    const service = makeService(tables);
    expect((await service.listVersions("rest-1")).takenOff.map((v) => v.menuId)).toEqual(["m-off-old"]);
    await service.removeFailedRead("rest-1", "m-failed", "user-1");
    const after = await service.listVersions("rest-1");
    expect(after.takenOff.map((v) => v.menuId)).toEqual(["m-failed", "m-off-old"]);
    expect(after.takenOff[0]).toMatchObject({ retiredBy: { userId: "user-1", name: "Aylin" } });
    expect(after.versions.map((v) => v.menuId)).not.toContain("m-failed");
    expect(after.versions.map((v) => v.menuId)).toContain("m-was-current");
    // Put back, it leaves the taken-off list and is on the kept list again.
    await service.restoreFailedRead("rest-1", "m-failed");
    const back = await service.listVersions("rest-1");
    expect(back.takenOff.map((v) => v.menuId)).toEqual(["m-off-old"]);
    expect(back.versions.map((v) => v.menuId)).toContain("m-failed");
  });

  it("takes only a failed read: current, finished and still-reading menus answer 409 and are not touched", async () => {
    const tables = house();
    const service = makeService(tables);
    for (const id of ["m-active", "m-draft", "m-reading"]) {
      await expect(service.removeFailedRead("rest-1", id, "user-1")).rejects.toBeInstanceOf(ConflictException);
    }
    expect(tables.restaurant_menus.filter((m) => m.status === "archived")).toHaveLength(0);
  });

  it("another house's failed read is a 404 and stays as it was", async () => {
    const tables = house();
    const service = makeService(tables);
    await expect(service.removeFailedRead("rest-1", "m-other", "user-1")).rejects.toBeInstanceOf(NotFoundException);
    expect(tables.restaurant_menus.find((m) => m.id === "m-other")!.status).toBe("draft");
  });

  it("a read already taken off answers as done and is not retired a second time", async () => {
    const tables = house();
    const service = makeService(tables);
    await service.removeFailedRead("rest-1", "m-failed", "user-1");
    const first = { ...tables.restaurant_menus.find((m) => m.id === "m-failed")! };
    await expect(service.removeFailedRead("rest-1", "m-failed", "user-2")).resolves.toEqual({ menuId: "m-failed", removed: true });
    expect(tables.restaurant_menus.find((m) => m.id === "m-failed")).toMatchObject({ retired_by: "user-1", retired_at: first.retired_at });
  });

  it("two devices at once: the update that matches nothing reads the row again and answers done if it was taken off", async () => {
    const tables = house();
    const service = makeService(tables);
    // This call read the row as a failed draft; the other device retires it before this one's update runs.
    const stale = { ...tables.restaurant_menus.find((m) => m.id === "m-failed")! };
    const real = (service as any).readVersionRow.bind(service);
    jest.spyOn(service as any, "readVersionRow").mockImplementationOnce(async () => {
      Object.assign(tables.restaurant_menus.find((m) => m.id === "m-failed")!, { status: "archived", retired_by: "user-2", retired_at: "2026-11-27T10:00:00Z" });
      return stale;
    }).mockImplementation(real);
    await expect(service.removeFailedRead("rest-1", "m-failed", "user-1")).resolves.toEqual({ menuId: "m-failed", removed: true });
    expect(tables.restaurant_menus.find((m) => m.id === "m-failed")).toMatchObject({ retired_by: "user-2" });
  });

  it("the update that matches nothing because the read changed state is still a 409, nothing changed", async () => {
    const tables = house();
    const service = makeService(tables);
    const stale = { ...tables.restaurant_menus.find((m) => m.id === "m-failed")! };
    const real = (service as any).readVersionRow.bind(service);
    jest.spyOn(service as any, "readVersionRow").mockImplementationOnce(async () => {
      Object.assign(tables.restaurant_menus.find((m) => m.id === "m-failed")!, { read_state: "done" });
      return stale;
    }).mockImplementation(real);
    await expect(service.removeFailedRead("rest-1", "m-failed", "user-1")).rejects.toBeInstanceOf(ConflictException);
    expect(tables.restaurant_menus.find((m) => m.id === "m-failed")).toMatchObject({ status: "draft" });
  });
});

describe("a discarded line, and a failed read taken off the list, can be put back (r107 menu-4, DD-r106-18, DD-r106-16)", () => {
  const house = (): Record<string, Row[]> => ({
    restaurant_menus: [
      { id: "m-cur", restaurant_id: "rest-1", status: "active", read_state: "done", made_current_at: "2026-09-21T12:00:00Z" },
      { id: "m-old", restaurant_id: "rest-1", status: "archived", read_state: "done", made_current_at: "2026-08-01T12:00:00Z" },
      { id: "m-gone", restaurant_id: "rest-1", status: "archived", read_state: "failed", retired_at: "2026-09-22T12:00:00Z", retired_by: "user-1", source_path: "rest-1/x.pdf" },
      { id: "m-failed", restaurant_id: "rest-1", status: "draft", read_state: "failed" },
      { id: "m-done", restaurant_id: "rest-1", status: "archived", read_state: "done", made_current_at: "2026-08-02T12:00:00Z", retired_at: "2026-08-03T12:00:00Z" },
      { id: "m-other", restaurant_id: "rest-2", status: "archived", read_state: "failed", retired_at: "2026-09-22T12:00:00Z" },
    ],
    restaurant_inventory: [{ id: "inv-1", restaurant_id: "rest-1", master_wine_id: "mw-1", wine_name: "Barolo", menu_price_current: 60, is_active: false }],
    users: [{ user_id: "user-1", name: "Aylin" }],
    restaurants: [{ id: "rest-1", timezone: "UTC" }],
    menu_items: [
      { id: "l-off", menu_id: "m-cur", restaurant_id: "rest-1", name: "Barolo", status: "discarded", inventory_item_id: "inv-1" },
      { id: "l-on", menu_id: "m-cur", restaurant_id: "rest-1", name: "Chianti", status: "approved" },
      { id: "l-old", menu_id: "m-old", restaurant_id: "rest-1", name: "Soave", status: "discarded" },
      { id: "l-other", menu_id: "m-cur", restaurant_id: "rest-2", name: "Rioja", status: "discarded" },
      { id: "l-fix", menu_id: "m-cur", restaurant_id: "rest-1", name: "Nebbiolo", status: "discarded", review_notes: "Manager corrected bottle_price" },
      { id: "l-hand", menu_id: "m-cur", restaurant_id: "rest-1", name: "Gavi", status: "discarded", review_notes: "Manually added during review" },
      { id: "l-free", menu_id: "m-cur", restaurant_id: "rest-1", name: "Orvieto", status: "discarded", review_notes: "Free tier: past the limit" },
      { id: "l-odd", menu_id: "m-cur", restaurant_id: "rest-1", name: "Verdicchio", status: "discarded", review_notes: "something unrecognised" },
    ],
  });

  it("puts a discarded line of the current menu back, writing only its status: the house's sale state is untouched", async () => {
    const tables = house();
    const service = makeService(tables);
    await expect(service.restoreMenuItem("rest-1", "l-off")).resolves.toEqual({ menuItemId: "l-off", status: "approved" });
    expect(tables.menu_items.find((l) => l.id === "l-off")!.status).toBe("approved");
    expect(tables.restaurant_inventory[0]).toMatchObject({ is_active: false, menu_price_current: 60 });
    expect((await service.getMenu("rest-1")).items.map((l: { id: string }) => l.id).sort()).toEqual(["l-off", "l-on"]);
  });

  it("a discarded line that was flagged comes back flagged with its reason, not laundered into 'as read' (r107 menu-4 follow-up)", async () => {
    const tables = house();
    const service = makeService(tables);
    for (const [id, status] of [["l-fix", "flagged"], ["l-hand", "flagged"], ["l-free", "flagged"], ["l-odd", "approved"]] as const) {
      await expect(service.restoreMenuItem("rest-1", id)).resolves.toEqual({ menuItemId: id, status });
      expect(tables.menu_items.find((l) => l.id === id)!.status).toBe(status);
    }
    const items = (await service.getMenu("rest-1")).items as Array<Record<string, unknown>>;
    expect(items.find((l) => l.id === "l-fix")).toMatchObject({ status: "flagged", flag_reason: "corrected", flag_field: "bottle_price" });
    expect(items.find((l) => l.id === "l-free")).toMatchObject({ status: "flagged", flag_reason: "past_free_limit" });
    expect(items.find((l) => l.id === "l-hand")).toMatchObject({ status: "flagged", flag_reason: "added_by_hand" });
  });

  it("another house's line is a 404; a line that is not discarded is a 409; both stay as they were", async () => {
    const tables = house();
    const service = makeService(tables);
    await expect(service.restoreMenuItem("rest-1", "l-other")).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.restoreMenuItem("rest-1", "missing")).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.restoreMenuItem("rest-1", "l-on")).rejects.toBeInstanceOf(ConflictException);
    expect(tables.menu_items.find((l) => l.id === "l-other")!.status).toBe("discarded");
  });

  it("a line on a menu that is no longer current is a 409 in words (superseded), and stays discarded", async () => {
    const tables = house();
    const service = makeService(tables);
    const err: any = await service.restoreMenuItem("rest-1", "l-old").catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toMatch(/no longer the current one/);
    expect(err.message).toMatch(/Nothing was changed/);
    expect(tables.menu_items.find((l) => l.id === "l-old")!.status).toBe("discarded");
  });

  it("a failed read taken off the list returns as the failed draft it was, with who and when cleared", async () => {
    const tables = house();
    const service = makeService(tables);
    expect((await service.listVersions("rest-1")).versions.map((v) => v.menuId)).not.toContain("m-gone");
    await expect(service.restoreFailedRead("rest-1", "m-gone")).resolves.toEqual({ menuId: "m-gone", restored: true });
    expect(tables.restaurant_menus.find((m) => m.id === "m-gone")).toMatchObject({ status: "draft", retired_at: null, retired_by: null, read_state: "failed", source_path: "rest-1/x.pdf" });
    expect((await service.listVersions("rest-1")).versions.map((v) => v.menuId)).toContain("m-gone");
  });

  it("only a read that was taken off comes back: a menu that was never removed, or one once current, is a 409; another house's is a 404", async () => {
    const tables = house();
    const service = makeService(tables);
    for (const id of ["m-cur", "m-failed", "m-done"]) {
      await expect(service.restoreFailedRead("rest-1", id)).rejects.toBeInstanceOf(ConflictException);
    }
    await expect(service.restoreFailedRead("rest-1", "m-other")).rejects.toBeInstanceOf(NotFoundException);
    expect(tables.restaurant_menus.find((m) => m.id === "m-done")!.status).toBe("archived");
  });

  it("lists the discarded lines of the current menu by name only: not another house's, not an old menu's, not a live line (r110 menu-4)", async () => {
    const service = makeService(house());
    const out = await service.listDiscardedLines("rest-1");
    // What this guards is what is NOT listed. Not an exact list: a shared house() fixture gains discarded lines
    // on the current menu from other PRs (#2160 adds four), and each of those is rightly listed.
    const ids = out.lines.map((l) => l.id);
    expect(out.lines).toContainEqual({ id: "l-off", name: "Barolo" });
    expect(ids.filter((id) => ["l-on", "l-other", "l-old"].includes(id))).toEqual([]);
    expect(out.truncated).toBe(false);
    for (const line of out.lines) expect(Object.keys(line).sort()).toEqual(["id", "name"]);
  });

  it("a house with no current menu has nothing taken off, said as an empty list", async () => {
    const tables = house();
    tables.restaurant_menus = tables.restaurant_menus.filter((m) => m.status !== "active");
    await expect(makeService(tables).listDiscardedLines("rest-1")).resolves.toEqual({ lines: [], truncated: false });
  });

  it("a failed read is a 500 in words, never an empty list that reads as nothing taken off", async () => {
    const tables = house();
    (tables as any).__readFails = [{ menu_items: "statement timeout" }];
    const service = makeService(tables);
    const err: any = await service.listDiscardedLines("rest-1").catch((e) => e);
    expect(err).toBeInstanceOf(InternalServerErrorException);
    expect(err.message).toMatch(/could not be read just now/);
  });
});

/**
 * Seeding the house from a menu was a select, maybe an insert, a price write
 * and a flag write for EACH line. It is now one read, one insert for the
 * missing wines, and the price writes in groups -- with the same answers.
 */
describe("MenusService.addToInventory — N lines are O(1) reads, not O(N) (p3 s1)", () => {
  const line = (i: number, wine: string, bottle: number | null, id = `mi-${i}`) => ({
    id,
    wine_library_id: wine,
    name: `Wine ${wine}`,
    bottle_price: bottle,
    by_glass_price: null,
    created_at: "2026-11-01T00:00:00Z",
  });
  const run = async (tables: Record<string, Row[]>, lines: any[], rpc?: (fn: string, a: Row) => any) => {
    const calls: RpcCall[] = [];
    const service = makeService(tables, {
      rpcCalls: calls,
      rpc: rpc ?? (() => ({ data: { outcome: "changed", bottle_price: 1, glass_price: null }, error: null })),
    });
    const sb: any = (service as any).dbService.supabase;
    const real = sb.from;
    const hits: Record<string, number> = {};
    sb.from = (t: string) => {
      hits[t] = (hits[t] ?? 0) + 1;
      return real(t);
    };
    const out = await (service as any).addToInventory(lines, "rest-1", "user-1", { effectiveFrom: null, menuId: "m-1" });
    return { out, calls, hits, tables };
  };

  it("60 lines (20 wines already in the house, 40 new) read and seed the house in 2 calls to restaurant_inventory", async () => {
    const tables: Record<string, Row[]> = {
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: Array.from({ length: 20 }, (_, i) => ({
        id: `inv-old-${i}`,
        restaurant_id: "rest-1",
        master_wine_id: `w${i}`,
        menu_price_current: 40,
      })),
      menu_items: Array.from({ length: 60 }, (_, i) => ({ id: `mi-${i}`, price_flag: null })),
    };
    const lines = Array.from({ length: 60 }, (_, i) => line(i, `w${i}`, 50 + i));
    const { out, calls, hits } = await run(tables, lines);
    expect(hits.restaurant_inventory).toBe(2); // one read, one batch insert
    expect(tables.restaurant_inventory).toHaveLength(60);
    expect(calls.filter(([fn]) => fn === "set_house_menu_price")).toHaveLength(60);
    expect(out.inventoryMap.size).toBe(60);
    expect(out.inventoryMap.created.size).toBe(40);
    expect([...out.priceSync.values()].every((e: any) => e.outcome === "changed")).toBe(true);
  });

  it("a wine on two lines is seeded once, keeps the lines in menu order, and the last price stands", async () => {
    const tables: Record<string, Row[]> = {
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [],
      menu_items: [{ id: "mi-0" }, { id: "mi-1" }, { id: "mi-2" }],
    };
    const lines = [line(0, "wA", 50), line(1, "wB", 70), line(2, "wA", 60)];
    const { out, calls } = await run(tables, lines);
    expect(tables.restaurant_inventory).toHaveLength(2);
    const a = out.inventoryMap.get("mi-0");
    expect(out.inventoryMap.get("mi-2")).toBe(a);
    expect(out.inventoryMap.created.has("mi-0")).toBe(true);
    expect(out.inventoryMap.created.has("mi-2")).toBe(false);
    const aPrices = calls.filter(([, args]) => args.p_inventory_id === a).map(([, args]) => args.p_bottle_price);
    expect(aPrices).toEqual([50, 60]);
  });

  it("a failed read of the house's rows is said on every line and nothing is inserted or priced", async () => {
    const tables: Record<string, Row[]> = {
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [],
      menu_items: [],
      __readFails: [{ restaurant_inventory: "connection reset" }] as any,
    };
    const { out, calls } = await run(tables, [line(0, "wA", 50), line(1, "wB", 70)]);
    expect(tables.restaurant_inventory).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(out.priceSync.get("mi-0")).toMatchObject({ outcome: "failed", error: expect.stringMatching(/could not be read.*connection reset/) });
    expect(out.priceSync.get("mi-1")).toMatchObject({ outcome: "failed" });
  });

  it("a blank line over a priced house wine is flagged as before", async () => {
    const tables: Record<string, Row[]> = {
      restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
      restaurant_inventory: [{ id: "inv-1", restaurant_id: "rest-1", master_wine_id: "wA", menu_price_current: 40 }],
      // The flag write-back is scoped to the house (.eq("restaurant_id")), so the row carries its house.
      menu_items: [{ id: "mi-0", restaurant_id: "rest-1", price_flag: null }],
    };
    const { out } = await run(tables, [line(0, "wA", null)]);
    expect(out.priceSync.get("mi-0")).toMatchObject({ outcome: "no_price", flag: "blank_kept_last_known" });
    expect(tables.menu_items[0].price_flag).toBe("blank_kept_last_known");
  });
});

describe("Edit as a new draft: a price corrected on the current menu after the copy is not reverted silently (r109 menu-g5)", () => {
  const house = (): Record<string, Row[]> => ({
    restaurants: [{ id: "rest-1", timezone: "Europe/Istanbul" }],
    restaurant_menus: [{ id: "menu-cur", restaurant_id: "rest-1", name: "Wine List", status: "active", read_state: "done", made_current_at: "2026-09-21T12:00:00Z" }],
    restaurant_inventory: [
      { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Chianti", menu_price_current: 50, menu_price_glass: null, is_active: true },
    ],
    house_price_locks: [],
    menu_price_versions: [],
    users: [{ user_id: "user-1", name: "Aylin" }],
    menu_items: [
      { id: "c-2", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Chianti", category: "Red", wine_library_id: "mw-2", inventory_item_id: "inv-2", bottle_price: 50, status: "approved" },
    ],
    user_onboarding_progress: [],
  });
  /** The writer as the SQL is: closes the open version, opens one dated now, moves the house price. */
  const writer = (tables: Record<string, Row[]>) => (fn: string, args: Row) => {
    if (fn !== "set_house_menu_price") return { data: null, error: { message: `no rpc ${fn}` } };
    const now = new Date().toISOString();
    for (const v of tables.menu_price_versions) if (v.inventory_id === args.p_inventory_id && v.effective_to === null) v.effective_to = now;
    tables.menu_price_versions.push({
      id: `v-${tables.menu_price_versions.length + 1}`,
      restaurant_id: args.p_restaurant_id,
      inventory_id: args.p_inventory_id,
      changed_by: args.p_changed_by,
      effective_from: args.p_effective_from ?? now,
      change_source: args.p_change_source,
      reason: args.p_reason,
      menu_id: args.p_menu_id,
      effective_to: null,
      // The version row carries both kinds as the trigger writes them (20260922230800:297-301): the plan credits
      // each kind to whoever last changed it (#2155), so a row without them is no one's change.
      bottle_price: args.p_set_bottle ? args.p_bottle_price : (tables.restaurant_inventory.find((i) => i.id === args.p_inventory_id)?.menu_price_current ?? null),
      glass_price: args.p_set_glass ? args.p_glass_price : (tables.restaurant_inventory.find((i) => i.id === args.p_inventory_id)?.menu_price_glass ?? null),
    });
    const row = tables.restaurant_inventory.find((i) => i.id === args.p_inventory_id)!;
    if (args.p_set_bottle) row.menu_price_current = args.p_bottle_price;
    return { data: { outcome: "changed", held: [] }, error: null };
  };
  afterEach(() => jest.useRealTimers());

  it("a price set by hand after the copy is setAfterRead in the draft's plan", async () => {
    jest.useFakeTimers({ now: new Date("2026-11-27T09:00:00Z"), doNotFake: ["nextTick", "setImmediate"] });
    const tables = house();
    const service = makeService(tables, { rpc: writer(tables) });
    const draft = await service.copyMenuIntoDraft("rest-1", "menu-cur", "user-1");
    expect(draft).toMatchObject({ name: "Wine List, draft of 27 Nov 2026", lines: 1, timezone: "Europe/Istanbul" });

    // An hour later the manager corrects the Chianti on the CURRENT menu by hand: 50 -> 58.
    jest.setSystemTime(new Date("2026-11-27T10:00:00Z"));
    await service.reviewMenuItem("c-2", "user-1", "rest-1", { fieldName: "bottle_price", newValue: "58" } as any);
    expect(tables.restaurant_inventory[0].menu_price_current).toBe(58);

    const plan = await service.planFor("rest-1", draft.menuId);
    expect(plan.readAt).toBe("2026-11-27T09:00:00.000Z");
    const chianti = plan.lines.find((l) => l.name === "Chianti")!;
    // Making the draft current would put back 50: the plan lists it first, by whom and when, beside its Keep switch.
    expect(chianti.bottle).toMatchObject({ result: "change", menuPrice: 50, housePrice: 58, setAfterRead: true, lastSet: { source: "import" } });
  });

  it("another menu made current after the read is still not a person's (L11)", async () => {
    jest.useFakeTimers({ now: new Date("2026-11-27T09:00:00Z"), doNotFake: ["nextTick", "setImmediate"] });
    const tables = house();
    const service = makeService(tables, { rpc: writer(tables) });
    const draft = await service.copyMenuIntoDraft("rest-1", "menu-cur", "user-1");
    tables.restaurant_inventory[0].menu_price_current = 58;
    tables.menu_price_versions.push({ id: "v-9", restaurant_id: "rest-1", inventory_id: "inv-2", changed_by: "user-1", effective_from: "2026-11-27T10:00:00Z", change_source: "import", reason: "menu line", menu_id: "menu-cur", effective_to: null });
    const plan = await service.planFor("rest-1", draft.menuId);
    expect(plan.lines[0].bottle).toMatchObject({ result: "change", setAfterRead: false });
  });
});

describe("the plan's margin, for an owner or manager only (r109 menu-g4)", () => {
  const house = (): Record<string, Row[]> => ({
    restaurants: [{ id: "rest-1", target_margin_bottle_pct: 65, target_margin_glass_pct: null, target_margin_band_pct: 2 }],
    restaurant_menus: [
      { id: "menu-cur", restaurant_id: "rest-1", status: "active", read_state: "done" },
      { id: "menu-new", restaurant_id: "rest-1", status: "draft", read_state: "done", extracted_at: "2026-11-01T00:00:00Z" },
    ],
    restaurant_inventory: [
      { id: "inv-2", restaurant_id: "rest-1", master_wine_id: "mw-2", wine_name: "Chianti", sale_type: "bottle", menu_price_current: 50, menu_price_glass: null, last_purchase_price: 19.37, bottle_size_ml: 750, is_active: true },
    ],
    inventory_lot_rollup: [],
    house_price_locks: [],
    menu_price_versions: [],
    users: [],
    menu_items: [
      { id: "c-2", menu_id: "menu-cur", restaurant_id: "rest-1", name: "Chianti", wine_library_id: "mw-2", inventory_item_id: "inv-2", bottle_price: 50, status: "approved" },
      { id: "n-2", menu_id: "menu-new", restaurant_id: "rest-1", name: "Chianti", wine_library_id: "mw-2", inventory_item_id: "inv-2", bottle_price: 55, status: "approved" },
      { id: "n-3", menu_id: "menu-new", restaurant_id: "rest-1", name: "Meze", category: "food", kitchen_line: true, bottle_price: 9, status: "approved" },
    ],
    user_onboarding_progress: [],
  });

  it("a manager's plan says the margin at the house price now and at this menu's, against the target", async () => {
    const plan = await makeService(house()).planFor("rest-1", "menu-new", { margin: true });
    const chianti = plan.lines.find((l) => l.menuItemId === "n-2")!;
    // 19.37 / 0.35 = 55.34: 50 is 9.6% under it (raise), 55 is 0.6% under it, inside the 2% band.
    expect(chianti.bottle.margin).toMatchObject({ targetPct: 65, atHouseNow: { state: "raise" }, atThisMenu: { state: "on_target" } });
    expect(chianti.bottle.margin!.atHouseNow.marginPct).toBeCloseTo(((50 - 19.37) / 50) * 100, 5);
    expect(chianti.bottle.margin!.atThisMenu.marginPct).toBeCloseTo(((55 - 19.37) / 55) * 100, 5);
    expect(chianti.glass.margin).toBeNull();
    expect(plan.marginReason).toBeNull();
  });

  it("a staff plan carries no cost and no margin", async () => {
    const plan = await makeService(house()).planFor("rest-1", "menu-new", { margin: false });
    for (const l of plan.lines) {
      expect(l.bottle.margin).toBeNull();
      expect(l.glass.margin).toBeNull();
    }
    const said = JSON.stringify(plan);
    expect(said).not.toContain("19.37");
    expect(said).not.toContain("marginPct");
  });

  // r112 menu-r112-4 (DD-r110-27, DD-r111-26): with a cost seeded, no key of a
  // staff reply that names cost, margin, target or ratio holds a value, the
  // costs are never read for staff, and the kept version reads the same.
  it("a staff reply holds no value under any cost, margin, target or ratio key, and never reads the costs", async () => {
    const COSTLY = /cost|margin|target|ratio|purchase/i;
    const valued = (v: unknown, path = "$"): string[] =>
      v && typeof v === "object"
        ? Object.entries(v as Record<string, unknown>).flatMap(([k, x]) =>
            COSTLY.test(k) && x !== null && x !== undefined ? [`${path}.${k}`] : valued(x, `${path}.${k}`),
          )
        : [];
    const tables = house();
    // A cost read that fails would be said in marginReason; staff must never get that far.
    (tables as any).__readFails = [{ inventory_lot_rollup: "rollup down" }];
    const service = makeService(tables);
    const plan = await service.planFor("rest-1", "menu-new", { margin: false });
    const version = await service.getVersion("rest-1", "menu-new", { rawLine: false });
    expect(valued(plan)).toEqual([]);
    expect(valued(version)).toEqual([]);
    expect(plan.marginReason).toBeNull();
    for (const said of [JSON.stringify(plan), JSON.stringify(version)]) {
      expect(said).not.toContain("19.37");
      expect(said).not.toMatch(/"(targetPct|marginPct|atHouseNow|atThisMenu)"/);
    }
  });

  it("the fingerprint is the same with and without margin, and a cost that moves does not change it", async () => {
    const tables = house();
    const service = makeService(tables);
    const without = await service.planFor("rest-1", "menu-new", { margin: false });
    const withMargin = await service.planFor("rest-1", "menu-new", { margin: true });
    tables.restaurant_inventory[0].last_purchase_price = 31;
    const costMoved = await service.planFor("rest-1", "menu-new", { margin: true });
    expect(withMargin.fingerprint).toBe(without.fingerprint);
    expect(costMoved.fingerprint).toBe(without.fingerprint);
    expect(costMoved.lines[0].bottle.margin!.atHouseNow.marginPct).toBeCloseTo(38, 5);
  });

  it("costs that cannot be read are said, and the plan still serves with no margin", async () => {
    const tables = house();
    (tables as any).__readFails = [{ inventory_lot_rollup: "rollup down" }];
    const plan = await makeService(tables).planFor("rest-1", "menu-new", { margin: true });
    expect(plan.marginReason).toMatch(/recorded costs could not be read \(rollup down\)/);
    expect(plan.lines.every((l) => l.bottle.margin === null)).toBe(true);
  });
});

describe("MenusService.importMenuFromUrl -- a menu read from a link (r110 menu-r110-2, DD-r108-66)", () => {
  const wineSubmissions = {
    resolveLibraryWinesBatch: async (items: unknown[]) =>
      items.map(() => ({ masterWineId: "mw-1", matched: true, libraryTier: 1, confidence: 99 })),
    normalizeText: (t: string | null | undefined) => (t ? t.toLowerCase() : null),
  };
  const base = (): Record<string, Row[]> => ({
    restaurant_menus: [],
    restaurants: [{ id: "rest-1", default_threshold_min: 3 }],
    restaurant_inventory: [],
    menu_items: [],
    user_onboarding_progress: [],
    master_wine_library_submissions: [],
  });
  const PAGE = "<html><head><title>x</title></head><body><nav>Home</nav><h2>Reds</h2><p>Opus One 2019 &mdash; 62</p><p>Chianti Classico 2020 48</p></body></html>";
  function wire(fetched: { bytes: Buffer; kind: "html" | "pdf" | "image"; finalUrl?: string } | Error) {
    const tables = base();
    const reads = { text: [] as string[], file: [] as string[] };
    const service = makeService(tables, {
      wineSubmissions,
      scanParser: {
        parseWithWarnings: async (file: string) => {
          reads.file.push(file);
          return { items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] };
        },
        parseTextWithWarnings: async (text: string) => {
          reads.text.push(text);
          return { items: [{ name: "Opus One", bottle_price: 62 }], warnings: [] };
        },
      },
    });
    service.linkFetcher = async (url: string) => {
      if (fetched instanceof Error) throw fetched;
      return { contentType: "x", host: "menu.example", finalUrl: fetched.finalUrl ?? url, bytes: fetched.bytes, kind: fetched.kind };
    };
    return { tables, reads, service };
  }

  it("a web page is read as its visible text, kept as text, and the version remembers the link as pasted", async () => {
    const { tables, reads, service } = wire({ bytes: Buffer.from(PAGE), kind: "html", finalUrl: "https://menu.example/wines" });
    const r = await service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/");
    expect(r.reading).toBe(true);
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(version).toMatchObject({
      restaurant_id: "rest-1",
      source_method: "scan",
      source_url: "https://menu.example/",
      source_mime: "text/plain",
      name: "Menu from menu.example",
    });
    expect(version.source_path).toMatch(/^rest-1\/menus\/[0-9a-f]{64}\.txt$/);
    await service.whenRead(r.menuId);
    expect(reads.file).toEqual([]);
    expect(reads.text).toHaveLength(1);
    expect(reads.text[0]).toContain("Opus One 2019");
    expect(reads.text[0]).not.toMatch(/<p>|Home/);
    expect(version.read_state).toBe("done");
  });

  it("a PDF link is read through the PDF path, exactly as an upload of the same bytes", async () => {
    const pdf = Buffer.from("%PDF-1.7 fake");
    const { tables, reads, service } = wire({ bytes: pdf, kind: "pdf" });
    const r = await service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/menu.pdf");
    const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
    expect(version).toMatchObject({ source_mime: "application/pdf", source_url: "https://menu.example/menu.pdf" });
    await service.whenRead(r.menuId);
    expect(reads.text).toEqual([]);
    expect(reads.file).toEqual([pdf.toString("base64")]);
  });

  it("a link that redirects to a short-lived signed address keeps the link as pasted, so 'Check again' never fetches the dead token", async () => {
    const pasted = "https://www.dropbox.com/s/abc/menu.pdf?dl=1";
    const signed = "https://uc123.dl.dropboxusercontent.com/cd/0/get/token-1/file";
    const { tables, service } = wire({ bytes: Buffer.from("%PDF-1.7 fake"), kind: "pdf", finalUrl: signed });
    const r = await service.importMenuFromUrl("rest-1", "user-1", pasted);
    expect(tables.restaurant_menus.find((m) => m.id === r.menuId)).toMatchObject({ source_url: pasted });
  });

  it("a page that shows no menu text is refused with its sentence, and nothing is kept or read", async () => {
    const { tables, reads, service } = wire({ bytes: Buffer.from("<html><body><script>app()</script></body></html>"), kind: "html" });
    await expect(service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/")).rejects.toMatchObject({
      status: 422,
      message: "That page shows no menu text a reader can see; try the PDF or a photo of the menu.",
    });
    expect(tables.restaurant_menus).toEqual([]);
    expect(tables.__storage ?? []).toEqual([]);
    expect(reads.text).toEqual([]);
  });

  it("a link the fence refuses is a 422 in the fence's words, and nothing is kept", async () => {
    const { MenuLinkRefused } = jest.requireActual("./menu-url-fetch");
    const { tables, service } = wire(new MenuLinkRefused("That link points into a private network, so it was not read."));
    await expect(service.importMenuFromUrl("rest-1", "user-1", "https://10.0.0.5/")).rejects.toMatchObject({
      status: 422,
      message: "That link points into a private network, so it was not read.",
    });
    expect(tables.restaurant_menus).toEqual([]);
  });

  it("a link that redirects to a short-lived signed address keeps the link as pasted, and Check again fetches that", async () => {
    const PASTED = "https://www.dropbox.com/s/abc/menu.pdf?dl=1";
    const SIGNED = "https://uc123.dl.dropboxusercontent.com/cd/0/get/token-expires-in-hours/file";
    const { tables, service } = wire({ bytes: Buffer.from("%PDF-1.7 fake"), kind: "pdf", finalUrl: SIGNED });
    const asked: string[] = [];
    const inner = service.linkFetcher;
    service.linkFetcher = async (u: string) => (asked.push(u), inner(u));
    const r = await service.importMenuFromUrl("rest-1", "user-1", PASTED);
    await service.whenRead(r.menuId);
    expect(tables.restaurant_menus.find((m) => m.id === r.menuId)).toMatchObject({ source_url: PASTED });
    await service.readLinkAgain("rest-1", "user-1", r.menuId);
    expect(asked).toEqual([PASTED, PASTED]);
  });

  it("an upload keeps no source_url: the column is named only by a link read", async () => {
    const { tables, service } = wire({ bytes: Buffer.from(PAGE), kind: "html" });
    const pdf = Buffer.from("%PDF-1.7 fake").toString("base64");
    const r = await service.importMenu({ method: "scan", data: { imageBase64: pdf }, restaurantId: "rest-1" } as any, "user-1");
    await service.whenRead(r.menuId);
    expect(tables.restaurant_menus.find((m) => m.id === r.menuId)).not.toHaveProperty("source_url");
  });

  // r114 menu-g1: "Check the page again" from the link a kept menu remembers.
  describe("readLinkAgain -- check a kept menu's page again (r114 menu-g1)", () => {
    function rewire(pages: string[]) {
      const w = wire({ bytes: Buffer.from(pages[0]), kind: "html", finalUrl: "https://menu.example/wines" });
      const asked: string[] = [];
      let n = 0;
      w.service.linkFetcher = async (url: string) => {
        asked.push(url);
        const page = pages[Math.min(n++, pages.length - 1)];
        return { contentType: "text/html", host: "menu.example", finalUrl: url, bytes: Buffer.from(page), kind: "html" };
      };
      return { ...w, asked };
    }

    it("the same page reopens the earlier read: no draft is made, no read is billed, the day it was read is said", async () => {
      const { tables, reads, service, asked } = rewire([PAGE, PAGE]);
      const first = await service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/wines");
      await service.whenRead(first.menuId);
      const rows = tables.restaurant_menus.length;
      const again = await service.readLinkAgain("rest-1", "user-1", first.menuId);
      expect(asked).toEqual(["https://menu.example/wines", "https://menu.example/wines"]);
      expect(again.menuId).toBe(first.menuId);
      expect(again.reopened).toEqual({ readAt: expect.any(String) });
      expect(again.reading).toBeUndefined();
      expect(tables.restaurant_menus).toHaveLength(rows);
      expect(reads.text).toHaveLength(1);
    });

    it("a changed page is a new draft, read in the background, that remembers the same link", async () => {
      const changed = PAGE.replace("Chianti Classico 2020 48", "Barolo 2018 95");
      const { tables, reads, service } = rewire([PAGE, changed]);
      const first = await service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/wines");
      await service.whenRead(first.menuId);
      const again = await service.readLinkAgain("rest-1", "user-1", first.menuId);
      expect(again.reading).toBe(true);
      expect(again.reopened).toBeUndefined();
      expect(again.menuId).not.toBe(first.menuId);
      const draft = tables.restaurant_menus.find((m) => m.id === again.menuId)!;
      expect(draft).toMatchObject({ status: "draft", source_url: "https://menu.example/wines", name: "Menu from menu.example" });
      await service.whenRead(again.menuId);
      expect(reads.text).toHaveLength(2);
      expect(reads.text[1]).toContain("Barolo 2018");
    });

    it("a menu not read from a link is a 409 in words, and nothing is fetched", async () => {
      const { tables, service, asked } = rewire([PAGE]);
      tables.restaurant_menus.push({ id: "m-csv", restaurant_id: "rest-1", status: "active", source_method: "csv", source_url: null });
      await expect(service.readLinkAgain("rest-1", "user-1", "m-csv")).rejects.toMatchObject({
        status: 409,
        message: "This menu was not read from a link.",
      });
      expect(asked).toEqual([]);
    });

    it("a link that now points into a private network is refused 422 in the fence's words, nothing kept", async () => {
      const { MenuLinkRefused } = jest.requireActual("./menu-url-fetch");
      const { tables, service } = rewire([PAGE]);
      const first = await service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/wines");
      await service.whenRead(first.menuId);
      const rows = tables.restaurant_menus.length;
      service.linkFetcher = async () => {
        throw new MenuLinkRefused("That link points into a private network, so it was not read.");
      };
      await expect(service.readLinkAgain("rest-1", "user-1", first.menuId)).rejects.toMatchObject({
        status: 422,
        message: "That link points into a private network, so it was not read.",
      });
      expect(tables.restaurant_menus).toHaveLength(rows);
    });

    it("another house's menu is a 404, its link never fetched", async () => {
      const { tables, service, asked } = rewire([PAGE]);
      tables.restaurant_menus.push({ id: "m-other", restaurant_id: "rest-2", status: "active", source_url: "https://other.example/" });
      await expect(service.readLinkAgain("rest-1", "user-1", "m-other")).rejects.toMatchObject({ status: 404 });
      expect(asked).toEqual([]);
    });

    it("the kept list sends the link's host only, never the link", async () => {
      const { service } = rewire([PAGE]);
      const first = await service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/wines?k=secret");
      await service.whenRead(first.menuId);
      const list = await service.listVersions("rest-1");
      const v = list.versions.find((x) => x.menuId === first.menuId)!;
      expect(v.sourceHost).toBe("menu.example");
      expect(JSON.stringify(list)).not.toContain("secret");
      expect((await service.getVersion("rest-1", first.menuId)).version.sourceHost).toBe("menu.example");
    });

    describe("a sheet published to the web is read by the sheet reader (r114 menu-g2)", () => {
      const PUB = "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?output=csv";
      const SIGNED = "https://doc-0s-sheets.googleusercontent.com/pub/xyz?temp=1";
      // "Rakı;1.250,00" as a Turkish Excel saves it: windows-1254, ı = 0xFD.
      const RAKI_1254 = Buffer.concat([Buffer.from("Name;Bottle\r\nRak"), Buffer.from([0xfd]), Buffer.from(";1.250,00\r\n")]);
      function sheet(answers: Array<{ bytes: Buffer; contentType: string; charset?: string | null; kind?: "sheet" | "html"; finalUrl?: string }>) {
        const tables = base();
        const scan = { parseWithWarnings: jest.fn(), parseTextWithWarnings: jest.fn() };
        const csvParser = new CsvParserService();
        const service = makeService(tables, { wineSubmissions, scanParser: scan, csvParser });
        let n = 0;
        service.linkFetcher = async (url: string) => {
          const a = answers[Math.min(n++, answers.length - 1)];
          return { bytes: a.bytes, kind: a.kind ?? "sheet", contentType: a.contentType, charset: a.charset ?? null, finalUrl: a.finalUrl ?? url, host: "docs.google.com" };
        };
        return { tables, scan, csvParser, service };
      }

      it("windows-1254 'Rak\u0131;1.250,00' is one line at 1250.00, read with no model call, and keeps the link as pasted", async () => {
        const { tables, scan, service } = sheet([{ bytes: RAKI_1254, contentType: "text/csv", charset: "windows-1254", finalUrl: SIGNED }]);
        const r = await service.importMenuFromUrl("rest-1", "user-1", PUB);
        expect(r.reading).toBeUndefined();
        expect(r.itemsExtracted).toBe(1);
        const version = tables.restaurant_menus.find((m) => m.id === r.menuId)!;
        expect(version).toMatchObject({ source_method: "csv", source_url: PUB, status: "draft", name: "Menu from docs.google.com" });
        const line = tables.menu_items.find((l) => l.menu_id === r.menuId)!;
        expect(line.name).toBe("Rak\u0131");
        expect(Number(line.bottle_price)).toBe(1250);
        expect(scan.parseWithWarnings).not.toHaveBeenCalled();
        expect(scan.parseTextWithWarnings).not.toHaveBeenCalled();
      });

      it("a UTF-8 sheet with a BOM reads its first header, and no charset means UTF-8", async () => {
        const { tables, service } = sheet([{ bytes: Buffer.from("\uFEFFName;Bottle\nRak\u0131;450\n", "utf8"), contentType: "text/csv" }]);
        const r = await service.importMenuFromUrl("rest-1", "user-1", PUB);
        expect(tables.menu_items.filter((l) => l.menu_id === r.menuId).map((l) => [l.name, Number(l.bottle_price)])).toEqual([["Rak\u0131", 450]]);
      });

      it("letters that do not decode are a 422 in words, and nothing is kept", async () => {
        const { tables, service } = sheet([{ bytes: RAKI_1254, contentType: "text/csv" }]);
        const rows = tables.restaurant_menus.length;
        await expect(service.importMenuFromUrl("rest-1", "user-1", PUB)).rejects.toMatchObject({
          status: 422,
          message: "The sheet's letters could not be read; save it as UTF-8 CSV.",
        });
        expect(tables.restaurant_menus).toHaveLength(rows);
      });

      it("a charset the platform does not know is the same 422", async () => {
        const { service } = sheet([{ bytes: Buffer.from("Name;Bottle\nA;1\n"), contentType: "text/csv", charset: "x-nonsense" }]);
        await expect(service.importMenuFromUrl("rest-1", "user-1", PUB)).rejects.toMatchObject({ status: 422 });
      });

      it("checked again unchanged, the sheet reopens its read: no second draft", async () => {
        const { tables, service } = sheet([{ bytes: RAKI_1254, contentType: "text/csv", charset: "windows-1254" }]);
        const first = await service.importMenuFromUrl("rest-1", "user-1", PUB);
        const rows = tables.restaurant_menus.length;
        const lines = tables.menu_items.length;
        const again = await service.readLinkAgain("rest-1", "user-1", first.menuId);
        expect(again.menuId).toBe(first.menuId);
        expect(again.reopened).toEqual({ readAt: expect.any(String) });
        expect(again.items.map((i) => i.name)).toEqual(["Rak\u0131"]);
        expect(tables.restaurant_menus).toHaveLength(rows);
        expect(tables.menu_items).toHaveLength(lines);
      });

      it("checked again after the sheet changed, it is a new draft that remembers the same link", async () => {
        const changed = Buffer.from("Name;Bottle\nRak\u0131;1.300,00\n", "utf8");
        const { tables, service } = sheet([
          { bytes: RAKI_1254, contentType: "text/csv", charset: "windows-1254" },
          { bytes: changed, contentType: "text/csv; charset=utf-8" },
        ]);
        const first = await service.importMenuFromUrl("rest-1", "user-1", PUB);
        const again = await service.readLinkAgain("rest-1", "user-1", first.menuId);
        expect(again.reopened).toBeUndefined();
        expect(again.menuId).not.toBe(first.menuId);
        expect(tables.restaurant_menus.find((m) => m.id === again.menuId)).toMatchObject({ source_url: PUB, source_method: "csv" });
        expect(Number(tables.menu_items.find((l) => l.menu_id === again.menuId)!.bottle_price)).toBe(1300);
      });

      it("a sheet whose earlier read was retired is read again as a new draft, never reopened", async () => {
        const { tables, service } = sheet([{ bytes: RAKI_1254, contentType: "text/csv", charset: "windows-1254" }]);
        const first = await service.importMenuFromUrl("rest-1", "user-1", PUB);
        tables.restaurant_menus.find((m) => m.id === first.menuId)!.status = "archived";
        const again = await service.readLinkAgain("rest-1", "user-1", first.menuId);
        expect(again.reopened).toBeUndefined();
        expect(again.menuId).not.toBe(first.menuId);
      });

      it("an upload of the same file is still read again (a choice the house may mean), only a link reopens", async () => {
        const { tables, service } = sheet([{ bytes: Buffer.from("Name;Bottle\nA;10\n"), contentType: "text/csv" }]);
        await service.importMenuFromUrl("rest-1", "user-1", PUB);
        const rows = tables.restaurant_menus.length;
        const up = await service.importMenu({ method: "csv", restaurantId: "rest-1", data: { csvContent: "Name;Bottle\nA;10\n" } } as any, "user-1");
        expect(up.reopened).toBeUndefined();
        expect(tables.restaurant_menus).toHaveLength(rows + 1);
      });

      it("an XLSX answer is read as the workbook by the sheet reader", async () => {
        const { csvParser, service } = sheet([{ bytes: Buffer.from("PK\u0003\u0004xlsx"), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }]);
        const readExcel = jest.spyOn(csvParser, "readExcel").mockResolvedValue({ items: [{ name: "Opus One", bottle_price: 62 }] as any, issues: [] });
        const r = await service.importMenuFromUrl("rest-1", "user-1", PUB);
        expect(readExcel).toHaveBeenCalledWith(Buffer.from("PK\u0003\u0004xlsx").toString("base64"));
        expect(r.itemsExtracted).toBe(1);
      });

      it("a Google sheet link that answers a web page is not published: refused in words, nothing read", async () => {
        const { tables, scan, service } = sheet([
          { bytes: Buffer.from("<html><body>Sign in to continue to Sheets ".repeat(20) + "</body></html>"), contentType: "text/html", kind: "html", finalUrl: "https://accounts.google.com/v3/signin" },
        ]);
        const rows = tables.restaurant_menus.length;
        await expect(service.importMenuFromUrl("rest-1", "user-1", "https://docs.google.com/spreadsheets/d/abc/edit#gid=0")).rejects.toMatchObject({
          status: 422,
          message: "This sheet is not published to the web. In Sheets: File, Share, Publish to web, CSV, then paste that link.",
        });
        expect(tables.restaurant_menus).toHaveLength(rows);
        expect(scan.parseTextWithWarnings).not.toHaveBeenCalled();
      });

      it("a sheet published as a Web page (/pubhtml) answers a table of lines: it is read as page text, not refused", async () => {
        const PUBHTML = "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pubhtml";
        const table = "<html><body><table>" + "<tr><td>Opus One 2019</td><td>420</td></tr>".repeat(40) + "</table></body></html>";
        const { tables, service } = sheet([{ bytes: Buffer.from(table), contentType: "text/html", kind: "html", finalUrl: PUBHTML }]);
        const rows = tables.restaurant_menus.length;
        const r = await service.importMenuFromUrl("rest-1", "user-1", PUBHTML);
        expect(r.reading).toBe(true);
        expect(tables.restaurant_menus).toHaveLength(rows + 1);
        await service.whenRead(r.menuId);
      });
    });

    it("a database with no source_url column still lists the menus, and no row offers a check", async () => {
      const { tables, service } = rewire([PAGE]);
      const first = await service.importMenuFromUrl("rest-1", "user-1", "https://menu.example/wines");
      await service.whenRead(first.menuId);
      (tables as any).__noColumn = [{ restaurant_menus: "source_url" }];
      for (const m of tables.restaurant_menus) delete m.source_url; // the fake returns whole rows; a database without the column has none
      const warn = jest.spyOn((service as any).logger, "warn");
      const list = await service.listVersions("rest-1");
      // The full list names source_url (so the missing column is met), and the second read leaves it out.
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/column restaurant_menus\.source_url does not exist/));
      expect(list.versions.map((v) => v.menuId)).toContain(first.menuId);
      expect(list.versions.every((v) => v.sourceHost === null)).toBe(true);
    });
  });
});
