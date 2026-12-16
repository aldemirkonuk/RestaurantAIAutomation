import { MenusService } from "./menus.service";
import { DatabaseService } from "../database/database.service";

/**
 * r114 menu-g5: the kept-menus list counts each menu's live lines with ONE
 * grouped call per 200 menus (`menu_live_line_counts`), never by paging every
 * live line's id. Code that reaches a database before the migration (PGRST202,
 * or 42883 from Postgres) falls back to the paged tally; any other failure
 * fails the list in words (ADR 0020).
 */

type Row = Record<string, any>;

function fake(opts: {
  menus: Row[];
  lines?: Row[];
  rpc: (args: Row) => { data: unknown; error: unknown };
}) {
  const rpcCalls: Row[] = [];
  const lineReads: Row[] = [];
  function from(table: string) {
    const eqs: Array<[string, any]> = [];
    const neqs: Array<[string, any]> = [];
    let inList: [string, any[]] | null = null;
    let gt: [string, any] | null = null;
    let lim = Infinity;
    const api: any = {
      select: () => api,
      eq: (c: string, v: any) => (eqs.push([c, v]), api),
      neq: (c: string, v: any) => (neqs.push([c, v]), api),
      in: (c: string, v: any[]) => ((inList = [c, v]), api),
      gt: (c: string, v: any) => ((gt = [c, v]), api),
      is: () => api,
      not: () => api,
      or: () => api,
      order: () => api,
      limit: (n: number) => ((lim = n), api),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res: any, rej: any) => Promise.resolve({ data: rows(), error: null }).then(res, rej),
    };
    const rows = () => {
      if (table === "menu_items") lineReads.push({ in: inList, gt });
      const src = table === "restaurant_menus" ? opts.menus : table === "menu_items" ? opts.lines ?? [] : [];
      return src
        .filter((r) => eqs.every(([c, v]) => r[c] === v))
        .filter((r) => neqs.every(([c, v]) => r[c] !== v))
        .filter((r) => !inList || inList[1].map(String).includes(String(r[inList[0]])))
        .filter((r) => !gt || String(r[gt[0]]) > String(gt[1]))
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .slice(0, lim);
    };
    return api;
  }
  const supabase = {
    from,
    rpc: async (fn: string, args: Row) => {
      if (fn !== "menu_live_line_counts") return { data: null, error: { message: `no rpc ${fn}` } };
      rpcCalls.push(args);
      return opts.rpc(args);
    },
  };
  const service = new MenusService({ supabase } as unknown as DatabaseService, undefined as any, undefined as any, undefined as any, undefined as any);
  return { service, rpcCalls, lineReads };
}

const menu = (id: string, house = "rest-1", n = 1): Row => ({ id, restaurant_id: house, status: "draft", lines_extracted: n });
const count = (r: { versions: Array<{ menuId: string; linesExtracted: number | null }> }, id: string) =>
  r.versions.find((v) => v.menuId === id)!.linesExtracted;

describe("the kept-menus list counts live lines in one grouped call (r114 menu-g5)", () => {
  it("three menus are one call with the session house, and the counts come from it; no line is paged", async () => {
    const { service, rpcCalls, lineReads } = fake({
      menus: [menu("m1"), menu("m2"), menu("m3")],
      rpc: () => ({ data: [{ menu_id: "m1", live: 3 }, { menu_id: "m3", live: "12" }], error: null }),
    });
    const r = await service.listVersions("rest-1");
    expect(rpcCalls).toEqual([{ p_restaurant_id: "rest-1", p_menu_ids: ["m1", "m2", "m3"] }]);
    expect([count(r, "m1"), count(r, "m2"), count(r, "m3")]).toEqual([3, 0, 12]);
    expect(lineReads).toEqual([]);
  });

  it("a row for a menu the house did not ask for is ignored", async () => {
    const { service } = fake({
      menus: [menu("m1")],
      rpc: () => ({ data: [{ menu_id: "m1", live: 2 }, { menu_id: "x9", live: 40 }], error: null }),
    });
    const r = await service.listVersions("rest-1");
    expect(r.versions.map((v) => v.menuId)).toEqual(["m1"]);
    expect(count(r, "m1")).toBe(2);
  });

  it("201 menus are two calls of at most 200 ids", async () => {
    const menus = Array.from({ length: 201 }, (_, i) => menu(`m${String(i).padStart(3, "0")}`));
    const { service, rpcCalls } = fake({ menus, rpc: () => ({ data: [], error: null }) });
    await service.listVersions("rest-1");
    expect(rpcCalls.map((c) => (c.p_menu_ids as string[]).length)).toEqual([200, 1]);
  });

  it("a menu never read (no lines_extracted) is not asked about and stays null", async () => {
    const { service, rpcCalls } = fake({
      menus: [menu("m1"), { ...menu("m2"), lines_extracted: null }],
      rpc: () => ({ data: [{ menu_id: "m1", live: 1 }], error: null }),
    });
    const r = await service.listVersions("rest-1");
    expect(rpcCalls[0].p_menu_ids).toEqual(["m1"]);
    expect(count(r, "m2")).toBeNull();
  });

  it.each(["PGRST202", "42883"])("a database without the function (%s) falls back to the paged tally", async (code) => {
    const { service, lineReads } = fake({
      menus: [menu("m1"), menu("m2")],
      lines: [
        { id: "i1", restaurant_id: "rest-1", menu_id: "m1", status: "approved" },
        { id: "i2", restaurant_id: "rest-1", menu_id: "m1", status: "discarded" },
        { id: "i3", restaurant_id: "rest-1", menu_id: "m2", status: "flagged" },
        { id: "i4", restaurant_id: "rest-1", menu_id: "m2", status: "approved" },
        { id: "i5", restaurant_id: "rest-2", menu_id: "m2", status: "approved" },
      ],
      rpc: () => ({ data: null, error: { code, message: "function public.menu_live_line_counts does not exist" } }),
    });
    const r = await service.listVersions("rest-1");
    expect([count(r, "m1"), count(r, "m2")]).toEqual([1, 2]);
    expect(lineReads.length).toBeGreaterThan(0);
  });

  // 42501 = the role may not call it: a lost grant is said, never hidden behind the slow tally.
  it.each([
    ["57014", "canceling statement due to statement timeout"],
    ["42501", "permission denied for function menu_live_line_counts"],
    ["PGRST203", "Could not choose the best candidate function"],
    ["42P01", "relation \"public.menu_items\" does not exist"],
    [undefined, "fetch failed"],
  ])("any other failure of the grouped count (%s) fails the list in words, never a stale or paged count", async (code, message) => {
    const { service, lineReads } = fake({
      menus: [menu("m1")],
      lines: [{ id: "i1", restaurant_id: "rest-1", menu_id: "m1", status: "approved" }],
      rpc: () => ({ data: null, error: { code, message } }),
    });
    await expect(service.listVersions("rest-1")).rejects.toThrow("The menus could not be read just now");
    expect(lineReads).toEqual([]);
  });
});
