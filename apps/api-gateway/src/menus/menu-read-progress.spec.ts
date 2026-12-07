import { ConfigService } from "@nestjs/config";
import { ScanParserService } from "./parsers/scan-parser.service";
import { MenusService } from "./menus.service";
import { nextReadProgress, readProgressOf, readProgressWriter } from "./menu-read-progress";

/**
 * r113 menu-g6: a long background read says which pages are done. The
 * server's page chunks, never upload bytes; never backwards within one count;
 * a truncate-then-split restart says its new count; unknown count, nothing.
 */
const HOUSE = "11111111-1111-4111-8111-111111111111";
const MENU = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("nextReadProgress", () => {
  it("never goes backwards within one count", () => {
    expect(nextReadProgress(null, { pagesDone: 0, pagesTotal: 40 })).toEqual({ pagesDone: 0, pagesTotal: 40 });
    expect(nextReadProgress({ pagesDone: 12, pagesTotal: 40 }, { pagesDone: 18, pagesTotal: 40 })).toEqual({ pagesDone: 18, pagesTotal: 40 });
    expect(nextReadProgress({ pagesDone: 12, pagesTotal: 40 }, { pagesDone: 6, pagesTotal: 40 })).toBeNull();
    expect(nextReadProgress({ pagesDone: 12, pagesTotal: 40 }, { pagesDone: 12, pagesTotal: 40 })).toBeNull();
  });

  it("a restart with a new count is stored as said, done from its own start", () => {
    expect(nextReadProgress({ pagesDone: 30, pagesTotal: 40 }, { pagesDone: 0, pagesTotal: 42 })).toEqual({ pagesDone: 0, pagesTotal: 42 });
  });

  it("stores no value that is not whole pages, and never more done than the count", () => {
    expect(nextReadProgress(null, { pagesDone: 1.5, pagesTotal: 4 })).toBeNull();
    expect(nextReadProgress(null, { pagesDone: 0, pagesTotal: 0 })).toBeNull();
    expect(nextReadProgress(null, { pagesDone: -1, pagesTotal: 4 })).toBeNull();
    expect(nextReadProgress(null, { pagesDone: 9, pagesTotal: 4 })).toEqual({ pagesDone: 4, pagesTotal: 4 });
  });

  it("readProgressOf says a stored value only when it is whole and within its count", () => {
    expect(readProgressOf({ pagesDone: 12, pagesTotal: 40 })).toEqual({ pagesDone: 12, pagesTotal: 40 });
    expect(readProgressOf({ pagesDone: 41, pagesTotal: 40 })).toBeNull();
    expect(readProgressOf({ pagesDone: "3", pagesTotal: 40 })).toBeNull();
    expect(readProgressOf(null)).toBeNull();
  });
});

function recordingDb(fail = false) {
  const updates: Array<{ value: unknown; filters: Array<[string, unknown]> }> = [];
  const db = {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      let value: unknown;
      const q: any = {
        update: (v: unknown) => ((value = v), q),
        eq: (c: string, v: unknown) => (filters.push([c, v]), q),
        then: (res: (v: unknown) => unknown) => {
          updates.push({ value: { table, ...(value as object) }, filters });
          return Promise.resolve({ error: fail ? { message: "boom" } : null }).then(res);
        },
      };
      return q;
    },
  };
  return { db, updates };
}

describe("readProgressWriter", () => {
  it("writes each change, in order, onto this house's row only while it reads", async () => {
    const { db, updates } = recordingDb();
    const w = readProgressWriter(db, MENU, HOUSE, { warn: () => undefined });
    w.say({ pagesDone: 0, pagesTotal: 14 });
    w.say({ pagesDone: 6, pagesTotal: 14 });
    w.say({ pagesDone: 6, pagesTotal: 14 });
    w.say({ pagesDone: 3, pagesTotal: 14 });
    w.say({ pagesDone: 14, pagesTotal: 14 });
    await w.settled();
    expect(updates.map((u) => u.value)).toEqual([
      { table: "restaurant_menus", read_progress: { pagesDone: 0, pagesTotal: 14 } },
      { table: "restaurant_menus", read_progress: { pagesDone: 6, pagesTotal: 14 } },
      { table: "restaurant_menus", read_progress: { pagesDone: 14, pagesTotal: 14 } },
    ]);
    expect(updates[0].filters).toEqual([
      ["id", MENU],
      ["restaurant_id", HOUSE],
      ["read_state", "reading"],
    ]);
  });

  it("a failed write is logged and never thrown", async () => {
    const { db } = recordingDb(true);
    const warn = jest.fn();
    const w = readProgressWriter(db, MENU, HOUSE, { warn });
    w.say({ pagesDone: 0, pagesTotal: 4 });
    await expect(w.settled()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/read progress not stored: boom/));
  });
});

function parser(): any {
  return new ScanParserService({ get: () => "test-key" } as unknown as ConfigService, {} as never, {} as never);
}
const read = (n: number) => ({ items: Array.from({ length: n }, (_, i) => ({ name: `Wine ${i}` })), truncated: false, unreadable: false });

describe("scan-parser says pages done after each sequential chunk", () => {
  it("says the count first, then the last page of each chunk, a failed chunk included", async () => {
    const s = parser();
    const said: unknown[] = [];
    jest
      .spyOn(s, "parseOne")
      .mockResolvedValueOnce(read(2))
      .mockRejectedValueOnce(new Error("chunk 2 failed"))
      .mockResolvedValueOnce(read(1));
    await s.parseChunks(["c1", "c2", "c3"], HOUSE, 0, false, [], [{ first: 1, last: 6 }, { first: 7, last: 12 }, { first: 13, last: 14 }], (p: unknown) => said.push(p));
    expect(said).toEqual([
      { pagesDone: 0, pagesTotal: 14 },
      { pagesDone: 6, pagesTotal: 14 },
      { pagesDone: 12, pagesTotal: 14 },
      { pagesDone: 14, pagesTotal: 14 },
    ]);
  });

  it("a finer split inside one chunk says its pages against the whole file's count", async () => {
    const s = parser();
    const said: Array<{ pagesDone: number; pagesTotal: number }> = [];
    jest
      .spyOn(s, "parseOne")
      .mockResolvedValueOnce({ ...read(1), truncated: true })
      .mockResolvedValueOnce(read(3))
      .mockResolvedValueOnce(read(3))
      .mockResolvedValueOnce(read(3))
      .mockResolvedValueOnce(read(1));
    jest.spyOn(s, "splitPdfIfLarge").mockImplementation(async (_b: unknown, opts: any) => {
      opts.ranges.push({ first: 1, last: 2 }, { first: 3, last: 4 }, { first: 5, last: 6 });
      return ["f1", "f2", "f3"];
    });
    await s.parseChunks(["c1", "c2"], HOUSE, 0, false, [], [{ first: 1, last: 6 }, { first: 7, last: 8 }], (p: { pagesDone: number; pagesTotal: number }) => said.push(p));
    expect(said.every((p) => p.pagesTotal === 8)).toBe(true);
    expect(said.map((p) => p.pagesDone)).toEqual([0, 2, 4, 6, 6, 8]);
  });

  it("a truncated whole-file read restarts as a split and says the new count; an unsplit read says nothing", async () => {
    const s = parser();
    const said: unknown[] = [];
    jest.spyOn(s, "splitPdfIfLarge").mockImplementation(async (_b: unknown, opts: any) => {
      if (!opts.force) return ["whole"];
      opts.ranges.push({ first: 1, last: 6 }, { first: 7, last: 9 });
      return ["c1", "c2"];
    });
    jest.spyOn(s, "parseOne").mockResolvedValueOnce({ ...read(1), truncated: true }).mockResolvedValueOnce(read(4)).mockResolvedValueOnce(read(4));
    await s.parseWithWarnings("JVBERi0xLjQ=", HOUSE, (p: unknown) => said.push(p));
    expect(said[0]).toEqual({ pagesDone: 0, pagesTotal: 9 });
    expect(said[said.length - 1]).toEqual({ pagesDone: 9, pagesTotal: 9 });

    const one = parser();
    const quiet: unknown[] = [];
    jest.spyOn(one, "splitPdfIfLarge").mockResolvedValue(["whole"]);
    jest.spyOn(one, "parseOne").mockResolvedValueOnce(read(3));
    await one.parseWithWarnings("JVBERi0xLjQ=", HOUSE, (p: unknown) => quiet.push(p));
    expect(quiet).toEqual([]);
  });

  it("a sink that throws never stops the read", async () => {
    const s = parser();
    jest.spyOn(s, "parseOne").mockResolvedValue(read(2));
    const out = await s.parseChunks(["c1", "c2"], HOUSE, 0, false, [], [{ first: 1, last: 1 }, { first: 2, last: 2 }], () => {
      throw new Error("db down");
    });
    expect(out.length).toBeGreaterThan(0);
  });
});

describe("MenusService.readStatus says progress only while the read goes on", () => {
  function svc(row: Record<string, unknown>) {
    const q: any = { select: () => q, eq: () => q, in: () => q, lt: () => q, maybeSingle: async () => ({ data: row, error: null }), then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r) };
    const s = new MenusService({ supabase: { from: () => q } } as any, undefined as any, undefined as any, undefined as any);
    jest.spyOn(s as any, "sweepStaleReads").mockResolvedValue(undefined);
    return s;
  }

  it("reading: the stored pages; done: none", async () => {
    const reading = await svc({ id: MENU, read_state: "reading", read_progress: { pagesDone: 12, pagesTotal: 40 } }).readStatus(HOUSE, MENU);
    expect(reading.progress).toEqual({ pagesDone: 12, pagesTotal: 40 });
    const done = await svc({ id: MENU, read_state: "done", read_progress: { pagesDone: 40, pagesTotal: 40 } }).readStatus(HOUSE, MENU);
    expect(done.progress).toBeNull();
    const unknown = await svc({ id: MENU, read_state: "reading", read_progress: null }).readStatus(HOUSE, MENU);
    expect(unknown.progress).toBeNull();
  });
});
