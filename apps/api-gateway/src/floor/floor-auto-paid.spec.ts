import { FloorAutoPaid, PAID_FIGURE_EVENT } from "./floor-auto-paid";
import { PosHubService } from "../pos-hub/pos-hub.service";
import type { DatabaseService } from "../database/database.service";

/**
 * ADR 0353 (r113 invoices-r113-g7): a closed till check marks its seating
 * Paid when all seven conditions hold; Paid never ends a seating. One test per
 * condition, the split bill, two ingests at once, a void after Paid, the
 * staff/manager split of the word and the figure, and the ingest that the
 * hook may never fail or slow.
 */
type Row = Record<string, any>;
const H = "house-1";
const T1 = "table-1";
const T2 = "table-2";
const SEATED = "2026-12-06T19:00:00.000Z";

/** A PostgREST stand-in with real filters, the pair's unique key and a conditional update. */
function fakeDb(t: Record<string, Row[]>, fail?: string) {
  const writes: Array<{ table: string; op: string; row: Row }> = [];
  const from = (table: string) => {
    const f: Array<(r: Row) => boolean> = [];
    let op: "select" | "upsert" | "update" | "insert" = "select";
    let payload: Row = {};
    let lim = Infinity;
    const rows = () => (t[table] ??= []).filter((r) => f.every((p) => p(r)));
    const run = () => {
      if (fail === table) return { data: null, error: { message: `${table} is down` } };
      if (op === "upsert") {
        const list = (t[table] ??= []);
        const dup = list.some((r) => r.seating_id === payload.seating_id && r.check_id === payload.check_id);
        if (dup) return { data: [], error: null };
        list.push({ ...payload });
        writes.push({ table, op, row: payload });
        return { data: [{ seating_id: payload.seating_id }], error: null };
      }
      if (op === "update") {
        const hit = rows();
        for (const r of hit) Object.assign(r, payload);
        if (hit.length) writes.push({ table, op, row: payload });
        return { data: hit.map((r) => ({ id: r.id })), error: null };
      }
      if (op === "insert") {
        (t[table] ??= []).push({ ...payload });
        writes.push({ table, op, row: payload });
        return { data: null, error: null };
      }
      return { data: rows().slice(0, lim), error: null };
    };
    const q: any = {
      select: () => q,
      eq: (k: string, v: unknown) => (f.push((r) => r[k] === v), q),
      is: (k: string, v: unknown) => (f.push((r) => (r[k] ?? null) === v), q),
      in: (k: string, vs: unknown[]) => (f.push((r) => vs.includes(r[k])), q),
      limit: (n: number) => ((lim = n), q),
      upsert: (row: Row) => ((op = "upsert"), (payload = row), q),
      update: (row: Row) => ((op = "update"), (payload = row), q),
      insert: (row: Row) => ((op = "insert"), (payload = row), q),
      maybeSingle: async () => {
        const r = run();
        return r.error ? r : { data: (r.data as Row[])[0] ?? null, error: null };
      },
      then: (res: any, rej: any) => Promise.resolve().then(run).then(res, rej),
    };
    return q;
  };
  return { db: { getClient: () => ({ from }) } as unknown as DatabaseService, writes };
}

const check = (o: Row = {}): Row => ({
  id: "chk-1",
  restaurant_id: H,
  source: "simpos",
  external_check_id: "A1",
  table_id: T1,
  opened_at: "2026-12-06T19:05:00.000Z",
  closed_at: "2026-12-06T20:10:00.000Z",
  voided: false,
  channel: null,
  ...o,
});
const seating = (o: Row = {}): Row => ({
  id: "seat-1",
  restaurant_id: H,
  table_id: T1,
  seated_at: SEATED,
  paid_at: null,
  paid_source: null,
  left_at: null,
  ...o,
});

function setup(t: Partial<Record<string, Row[]>> = {}, fail?: string) {
  const tables: Record<string, Row[]> = {
    pos_checks: [check()],
    floor_seatings: [seating()],
    floor_seating_checks: [],
    floor_events: [],
    floor_table_merges: [],
    floor_table_merge_members: [],
    ...(t as Record<string, Row[]>),
  };
  const { db, writes } = fakeDb(tables, fail);
  const ws = { emitFloorWord: jest.fn(), emitToHouseRoles: jest.fn(async () => 1) };
  const svc = new FloorAutoPaid(db, ws as any);
  return { svc, ws, tables, writes, seat: () => tables.floor_seatings[0] };
}

describe("auto-Paid: the seven conditions (ADR 0353)", () => {
  it("a closed check at a seated table marks the seating Paid from the till, and the seating stays open", async () => {
    const { svc, seat, tables } = setup();
    const out = await svc.afterCheck(H, "simpos", "A1");
    expect(out).toEqual({ marked: true, seatingId: "seat-1", tableId: T1 });
    expect(seat().paid_source).toBe("till");
    expect(seat().paid_at).toEqual(expect.any(String));
    expect(seat().left_at).toBeNull();
    expect(tables.floor_seating_checks).toEqual([{ seating_id: "seat-1", check_id: "chk-1", restaurant_id: H }]);
    expect(tables.floor_events[0]).toMatchObject({ kind: "paid", seating_id: "seat-1", actor_id: null, meta: { source: "till", check_id: "chk-1" } });
  });

  it("1: an open check (closed_at null in the stored row) does not mark", async () => {
    const { svc, seat } = setup({ pos_checks: [check({ closed_at: null })] });
    expect(await svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: false, reason: "1: not closed" });
    expect(seat().paid_at).toBeNull();
  });

  it("2: a voided check does not mark", async () => {
    const { svc, seat } = setup({ pos_checks: [check({ voided: true })] });
    expect((await svc.afterCheck(H, "simpos", "A1")).marked).toBe(false);
    expect(seat().paid_at).toBeNull();
  });

  it("3: a booth_event check does not mark", async () => {
    const { svc, seat } = setup({ pos_checks: [check({ channel: "booth_event" })] });
    expect(await svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: false, reason: "3: booth event" });
    expect(seat().paid_at).toBeNull();
  });

  it("4: a csv_import check (a backfill or a day import) does not mark", async () => {
    const { svc, seat } = setup({ pos_checks: [check({ source: "csv_import" })] });
    expect(await svc.afterCheck(H, "csv_import", "A1")).toEqual({ marked: false, reason: "4: an import" });
    expect(seat().paid_at).toBeNull();
  });

  it("5: the stored table_id is read, not the input: no table or no open seating does not mark", async () => {
    const a = setup({ pos_checks: [check({ table_id: null })] });
    expect(await a.svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: false, reason: "5: no table" });
    const b = setup({ pos_checks: [check({ table_id: T2 })] });
    expect(await b.svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: false, reason: "5: no open seating at this table" });
    const c = setup({ floor_seatings: [seating({ left_at: "2026-12-06T20:00:00.000Z" })] });
    expect((await c.svc.afterCheck(H, "simpos", "A1")).marked).toBe(false);
  });

  it("5: a table in an active merge marks the merge's one open seating; a split merge does not", async () => {
    const merged = {
      pos_checks: [check({ table_id: T2 })],
      floor_table_merges: [{ id: "m1", restaurant_id: H, split_at: null }],
      floor_table_merge_members: [
        { merge_id: "m1", restaurant_id: H, table_id: T1, active: true },
        { merge_id: "m1", restaurant_id: H, table_id: T2, active: true },
      ],
    };
    const a = setup(merged);
    expect(await a.svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: true, seatingId: "seat-1", tableId: T1 });
    const b = setup({ ...merged, floor_table_merges: [{ id: "m1", restaurant_id: H, split_at: "2026-12-06T19:30:00.000Z" }] });
    expect((await b.svc.afterCheck(H, "simpos", "A1")).marked).toBe(false);
  });

  it("5: two open parties under one merge is not guessed", async () => {
    const { svc } = setup({
      pos_checks: [check({ table_id: "table-3" })],
      floor_seatings: [seating(), seating({ id: "seat-2", table_id: T2 })],
      floor_table_merges: [{ id: "m1", restaurant_id: H, split_at: null }],
      floor_table_merge_members: [
        { merge_id: "m1", restaurant_id: H, table_id: T1, active: true },
        { merge_id: "m1", restaurant_id: H, table_id: T2, active: true },
        { merge_id: "m1", restaurant_id: H, table_id: "table-3", active: true },
      ],
    });
    expect((await svc.afterCheck(H, "simpos", "A1")).marked).toBe(false);
  });

  it("6: a check opened before the party sat (a bar tab moved over, or the last party's) does not mark", async () => {
    const a = setup({ pos_checks: [check({ opened_at: "2026-12-06T18:40:00.000Z" })] });
    expect(await a.svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: false, reason: "6: opened or closed before the party sat" });
    const b = setup({ pos_checks: [check({ opened_at: SEATED, closed_at: "2026-12-06T18:59:59.000Z" })] });
    expect((await b.svc.afterCheck(H, "simpos", "A1")).marked).toBe(false);
    const c = setup({ pos_checks: [check({ opened_at: SEATED, closed_at: SEATED })] });
    expect((await c.svc.afterCheck(H, "simpos", "A1")).marked).toBe(true);
  });

  it("7: the same check sent again marks once", async () => {
    const { svc, writes, ws } = setup();
    await svc.afterCheck(H, "simpos", "A1");
    expect(await svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: false, reason: "7: this pair marked before" });
    expect(writes.filter((w) => w.table === "floor_seatings")).toHaveLength(1);
    expect(ws.emitFloorWord).toHaveBeenCalledTimes(1);
  });
});

describe("auto-Paid: split bills, races and voids", () => {
  const undo = (s: Row) => Object.assign(s, { paid_at: null, paid_source: null, paid_undone_at: "2026-12-06T20:12:00.000Z" });

  it("a split bill: after an undo, the second check marks again; the first check re-sent does not", async () => {
    const { svc, seat, tables } = setup({
      pos_checks: [check(), check({ id: "chk-2", external_check_id: "A2", closed_at: "2026-12-06T20:20:00.000Z" })],
    });
    expect((await svc.afterCheck(H, "simpos", "A1")).marked).toBe(true);
    undo(seat());
    expect((await svc.afterCheck(H, "simpos", "A1")).marked).toBe(false);
    expect(seat().paid_at).toBeNull();
    expect((await svc.afterCheck(H, "simpos", "A2")).marked).toBe(true);
    expect(seat().paid_source).toBe("till");
    expect(tables.floor_seating_checks.map((p) => p.check_id)).toEqual(["chk-1", "chk-2"]);
  });

  it("two ingests of one check at once mark once", async () => {
    const { svc, writes, ws } = setup();
    const [a, b] = await Promise.all([svc.afterCheck(H, "simpos", "A1"), svc.afterCheck(H, "simpos", "A1")]);
    expect([a.marked, b.marked].filter(Boolean)).toHaveLength(1);
    expect(writes.filter((w) => w.table === "floor_seatings")).toHaveLength(1);
    expect(ws.emitFloorWord).toHaveBeenCalledTimes(1);
  });

  it("a void after Paid leaves Paid: only a person undoes it", async () => {
    const { svc, seat, tables } = setup();
    await svc.afterCheck(H, "simpos", "A1");
    const paidAt = seat().paid_at;
    tables.pos_checks[0].voided = true;
    expect((await svc.afterCheck(H, "simpos", "A1")).marked).toBe(false);
    expect(seat().paid_at).toBe(paidAt);
    expect(seat().paid_source).toBe("till");
  });

  it("a seating a waiter already tapped Paid is not written again and no word goes out", async () => {
    const { svc, seat, ws } = setup({ floor_seatings: [seating({ paid_at: "2026-12-06T20:00:00.000Z", paid_source: "tap" })] });
    expect(await svc.afterCheck(H, "simpos", "A1")).toEqual({ marked: false, reason: "already Paid or left" });
    expect(seat().paid_source).toBe("tap");
    expect(ws.emitFloorWord).not.toHaveBeenCalled();
  });
});

describe("auto-Paid: who hears what", () => {
  it("the word goes to the house room with a table and a word only; the figure goes to owners and managers only", async () => {
    const { svc, ws } = setup();
    await svc.afterCheck(H, "simpos", "A1");
    expect(ws.emitFloorWord).toHaveBeenCalledWith(H, { tableId: T1, word: "paid" });
    expect(ws.emitToHouseRoles).toHaveBeenCalledTimes(1);
    const [house, roles, event, payload] = ws.emitToHouseRoles.mock.calls[0] as unknown as [string, string[], string, Row];
    expect([house, roles, event]).toEqual([H, ["owner", "manager"], PAID_FIGURE_EVENT]);
    expect(roles).not.toContain("staff");
    expect(payload).toMatchObject({ seatingId: "seat-1", tableId: T1, paidSource: "till", paidAt: expect.any(String) });
  });

  it("a database failure is logged and answered, never thrown", async () => {
    const { svc, seat } = setup({}, "floor_seating_checks");
    const out = await svc.afterCheck(H, "simpos", "A1");
    expect(out.marked).toBe(false);
    expect((out as { reason: string }).reason).toMatch(/^failed: the \(seating, check\) pair could not be written/);
    expect(seat().paid_at).toBeNull();
  });
});

describe("the ingest calls the hook and never waits on it", () => {
  function hub(autoPaid: { afterCheck: jest.Mock }) {
    const client: any = {
      from() {
        const q: any = {
          select: () => q,
          eq: () => q,
          in: async () => ({ data: [], error: null }),
          upsert: async () => ({ error: null }),
          then: (res: any, rej: any) => Promise.resolve({ data: [], error: null }).then(res, rej),
        };
        return q;
      },
      rpc: async () => ({ data: null, error: null }),
    };
    const db = { getClient: () => client } as unknown as DatabaseService;
    return new PosHubService(db, undefined, undefined, undefined, undefined, autoPaid as any);
  }
  const closed = (id: string, closedAt: string | null) => ({
    externalCheckId: id,
    openedAt: new Date(Date.now() - 3600_000).toISOString(),
    closedAt,
    tableRef: "5",
    items: [],
  });

  it("a closed check calls the hook with the house, the source and the check; an open one does not", async () => {
    const afterCheck = jest.fn(async () => ({ marked: false, reason: "x" }));
    const svc = hub({ afterCheck });
    await svc.ingest("r1", "generic_webhook", [closed("C1", new Date().toISOString()), closed("C2", null)]);
    expect(afterCheck).toHaveBeenCalledTimes(1);
    expect(afterCheck).toHaveBeenCalledWith("r1", "generic_webhook", "C1");
  });

  it("a hook that never answers does not hold the ingest", async () => {
    const afterCheck = jest.fn(() => new Promise<never>(() => undefined));
    const svc = hub({ afterCheck });
    const out = await svc.ingest("r1", "generic_webhook", [closed("C1", new Date().toISOString())]);
    expect(out.upserted).toBe(1);
    expect(afterCheck).toHaveBeenCalledTimes(1);
  });
});
