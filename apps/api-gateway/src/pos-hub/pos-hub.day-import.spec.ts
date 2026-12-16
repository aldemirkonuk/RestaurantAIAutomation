/**
 * r112 invoices-r112-g1: a day's sales from the till's item-sales export are
 * one closed check per house day that draws stock like a till check.
 * Every fixture is SYNTHETIC.
 */
import { DatabaseService } from "../database/database.service";
import {
  PosDayImportService,
  StoredDayLine,
  buildDayChecks,
  dayWindow,
  refuseReading,
} from "./day-import";
import { HistorySale, readHistoryCsv } from "./history-import";
import { PosHubService, PosIngestResult } from "./pos-hub.service";

type Row = Record<string, any>;

const sale = (day: string, key: string, qty: number, net: number | null, name = key): HistorySale => ({
  saleDate: day,
  itemKey: `hist:${key}`,
  itemName: name,
  qty,
  net,
});
const never = () => false;

describe("dayWindow: the house's own midnight to 23:59:59", () => {
  it("Istanbul (UTC+3): 2026-11-20 runs 2026-11-19T21:00Z to 2026-11-20T20:59:59Z", () => {
    expect(dayWindow("2026-11-20", "Europe/Istanbul")).toEqual({
      openedAt: "2026-11-19T21:00:00.000Z",
      closedAt: "2026-11-20T20:59:59.000Z",
    });
  });

  it("New York on the spring-forward day is 23 hours long", () => {
    expect(dayWindow("2026-03-08", "America/New_York")).toEqual({
      openedAt: "2026-03-08T05:00:00.000Z",
      closedAt: "2026-03-09T03:59:59.000Z",
    });
  });
});

describe("buildDayChecks", () => {
  it("one closed check per day, externalCheckId day:YYYY-MM-DD; a row with no net is unpriced, never 0", () => {
    const out = buildDayChecks(
      [sale("2026-11-20", "b", 3, 27), sale("2026-11-20", "a", 2, null), sale("2026-11-21", "a", 1, 9)],
      "Europe/Istanbul",
      new Map(),
      never,
    );
    if (!("checks" in out)) throw new Error(out.refused);
    expect(out.checks.map((c) => c.externalCheckId)).toEqual(["day:2026-11-20", "day:2026-11-21"]);
    const [d1] = out.checks;
    expect(d1.closedAt).toBe("2026-11-20T20:59:59.000Z");
    expect(d1.items.map((i) => [i.externalItemId, i.qty, i.price])).toEqual([
      ["hist:a", 2, null],
      ["hist:b", 3, 9],
    ]);
    // One line is unpriced, so the day's money is unknown, not the smaller 27.
    expect(d1.total).toBeNull();
    expect(d1.subtotal).toBeNull();
    // The day whose every line is priced carries the sum.
    expect(out.checks[1].total).toBe(9);
  });

  it("a day with every line priced totals them; one unpriced line among them makes the total unknown", () => {
    const all = buildDayChecks([sale("2026-11-20", "a", 2, 10), sale("2026-11-20", "b", 3, 30.25)], "UTC", new Map(), never);
    if (!("checks" in all)) throw new Error(all.refused);
    expect([all.checks[0].subtotal, all.checks[0].total]).toEqual([40.25, 40.25]);
    const some = buildDayChecks([sale("2026-11-20", "a", 2, 40), sale("2026-11-20", "b", 1, null)], "UTC", new Map(), never);
    if (!("checks" in some)) throw new Error(some.refused);
    expect([some.checks[0].subtotal, some.checks[0].total]).toEqual([null, null]);
  });

  it("a day with no priced line has no total, not 0", () => {
    const out = buildDayChecks([sale("2026-11-20", "a", 2, null)], "UTC", new Map(), never);
    if (!("checks" in out)) throw new Error(out.refused);
    expect(out.checks[0].total).toBeNull();
  });

  it("a re-import keeps the earlier lines where they were, so their draw keys do not move; new lines follow", () => {
    const prior = new Map<string, StoredDayLine[]>([
      ["2026-11-20", [
        { external_item_id: "hist:z", name: "z", qty: 1 },
        { external_item_id: "hist:m", name: "m", qty: 4 },
      ]],
    ]);
    const out = buildDayChecks(
      [sale("2026-11-20", "a", 5, 5), sale("2026-11-20", "m", 4, 8), sale("2026-11-20", "z", 1, 2)],
      "UTC",
      prior,
      () => true,
    );
    if (!("checks" in out)) throw new Error(out.refused);
    expect(out.checks[0].items.map((i) => i.externalItemId)).toEqual(["hist:z", "hist:m", "hist:a"]);
  });

  it("(e) refuses a line that already drew with a different count, in words", () => {
    const prior = new Map<string, StoredDayLine[]>([
      ["2026-11-20", [{ external_item_id: "hist:m", name: "Meze", qty: 3 }]],
    ]);
    const out = buildDayChecks([sale("2026-11-20", "m", 4, 8, "Meze")], "UTC", prior, (d, l, i) => d === "2026-11-20" && l.name === "Meze" && i === 0);
    expect(out).toEqual({
      refused:
        "A line already drew a different count: 2026-11-20 Meze: drew 3 before, this file says 4. A drawn line is never drawn again with another count; correct the stock count instead.",
    });
  });

  it("a line that did not draw before may change its count", () => {
    const prior = new Map<string, StoredDayLine[]>([
      ["2026-11-20", [{ external_item_id: "hist:m", name: "Meze", qty: 3 }]],
    ]);
    const out = buildDayChecks([sale("2026-11-20", "m", 4, 8, "Meze")], "UTC", prior, never);
    expect("checks" in out).toBe(true);
  });

  it("refuses a file that drops a line the earlier import of that day had", () => {
    const prior = new Map<string, StoredDayLine[]>([
      ["2026-11-20", [{ external_item_id: "hist:m", name: "Meze", qty: 3 }]],
    ]);
    const out = buildDayChecks([sale("2026-11-20", "a", 1, 1)], "UTC", prior, never);
    expect(out).toEqual({
      refused: "The earlier import of this day had lines this file does not: 2026-11-20 Meze. Bring the whole day's export again.",
    });
  });
});

describe("refuseReading", () => {
  const read = (csv: string) => readHistoryCsv(csv, { todayDay: "2026-11-28", moneySet: true, currency: "TRY" });

  it("(c) refuses a row with a negative quantity, in words", () => {
    expect(refuseReading(read("Date,Item,Qty\n2026-11-20,Meze,-2\n2026-11-20,Bread,1"))).toBe(
      "1 row has a quantity below 0 (a refund or a void). A day's sales are brought in as sold; take the refund out of the file and bring it again.",
    );
  });

  it("a row of 0 is left out, not refused", () => {
    const r = read("Date,Item,Qty\n2026-11-20,Soup,0\n2026-11-20,Bread,1");
    expect(r.zeroQty).toBe(1);
    expect(refuseReading(r)).toBeNull();
  });

  it("any other row that cannot be read refuses the whole file", () => {
    expect(refuseReading(read("Date,Item,Qty\n2026-11-20,Meze,lots\n2026-11-20,Bread,1"))).toBe(
      "1 row could not be taken, and a day is brought in whole or not at all: 2026-11-20 Meze: not read, the quantity is not a number.",
    );
  });
});

/** A client that answers each table by what the test gives it. */
function makeDb(t: {
  house?: Row | null;
  houseError?: string;
  liveDays?: string[];
  history?: Row[];
  prior?: Row[];
  moved?: string[];
  /** Keys held only by pour_events, as a by-the-glass draw leaves them. */
  poured?: string[];
  /** Keys held only by recipe_draws, as a drink's recipe draw leaves them. */
  mixed?: string[];
}) {
  const calls: string[] = [];
  /** How many keys each draw read asked for. */
  const keyReads: number[] = [];
  const client: any = {
    from(table: string) {
      const f: Row = {};
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => ((f[c] = v), q),
        gte: (c: string, v: any) => ((f.gte = v), q),
        lte: (c: string, v: any) => ((f.lte = v), q),
        not: () => q,
        in: (c: string, v: any) => ((f[c] = v), q),
        limit: () => q,
        maybeSingle: async () => ({ data: t.house === undefined ? { timezone: "Europe/Istanbul", currency: "TRY" } : t.house, error: t.houseError ? { message: t.houseError } : null }),
        then: (resolve: any, reject: any) => {
          calls.push(table);
          let data: Row[] = [];
          if (table === "pos_checks" && f.gte) {
            data = (t.liveDays ?? []).filter((d) => dayWindow(d, "Europe/Istanbul").openedAt === f.gte).map(() => ({ external_check_id: "SQ-1" }));
          } else if (table === "pos_checks") data = t.prior ?? [];
          else if (table === "pos_sales_history") data = t.history ?? [];
          else if (table === "inventory_transactions" || table === "pour_events") {
            keyReads.push((f.idempotency_key as string[]).length);
            // A read with no house filter would see another house's draws.
            const held = table === "pour_events" ? t.poured : t.moved;
            data = f.restaurant_id !== "r1" ? [] : (held ?? []).filter((k) => (f.idempotency_key as string[]).includes(k)).map((k) => ({ idempotency_key: k }));
          } else if (table === "recipe_draws") {
            data = f.restaurant_id !== "r1" ? [] : (t.mixed ?? []).filter((k) => (f.sale_key as string[]).includes(k)).map((k) => ({ sale_key: k }));
          }
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return { db: { getClient: () => client } as unknown as DatabaseService, calls, keyReads };
}

const ingestResult = (stock: Partial<PosIngestResult["stock"]> = {}): PosIngestResult =>
  ({
    provider: "csv_import",
    received: 1,
    upserted: 1,
    channels: {} as any,
    wineItemsDetected: 0,
    refusedUnreadableDate: 0,
    errors: [],
    stock: { lines: 3, notStock: 0, booked: 1, alreadyBooked: 1, queued: { unmapped: 1, no_sale_volume: 0 }, failed: 0, ...stock } as any,
    bellNote: null,
    refusedImportedDay: 0,
    historyReplaced: null,
  }) as PosIngestResult;

describe("PosDayImportService.importDay", () => {
  // houseToday is read from the real clock; keep the file's day inside the 90 days.
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const csv = `Date,Item,Qty,Net Sales\n${day},Meze,3,27\n${day},Rakı,2,\n${day},Bread,1,4`;
  const make = (t: Parameters<typeof makeDb>[0]) => {
    const { db, calls, keyReads } = makeDb(t);
    const hub = { ingestChecks: jest.fn(async () => ingestResult()) };
    return { svc: new PosDayImportService(db, hub as unknown as PosHubService), hub, calls, keyReads };
  };

  it.each([
    ["no line names a shelf item", { notStock: 3, booked: 0, alreadyBooked: 0, queued: { unmapped: 0, no_sale_volume: 0 } }],
  ])("r114 N-3: when %s, nothing drawn is said in words, never as a count of 0", async (_c, stock) => {
    const { svc, hub } = make({});
    hub.ingestChecks.mockResolvedValueOnce(ingestResult(stock as any));
    const r = await svc.importDay("r1", csv);
    if (!r.ok) throw new Error("refused");
    expect(r.drawn).toBe(0);
    expect(r.said).toBe("3 lines; none of these lines is a shelf item here, so nothing was drawn");
  });

  it.each([
    ["no line is matched", { notStock: 0, queued: { unmapped: 3, no_sale_volume: 0 } }, "3 lines; 3 of them are not linked to a shelf item yet, so nothing was drawn; link them in Map POS buttons"],
    ["some are not stock and one is unlinked", { notStock: 2, queued: { unmapped: 1, no_sale_volume: 0 } }, "3 lines; 1 of them is not linked to a shelf item yet, so nothing was drawn; link it in Map POS buttons"],
  ])("r114 review: when %s, the owner is told the lines wait to be linked, not that none is stock", async (_c, stock, said) => {
    const { svc, hub } = make({});
    hub.ingestChecks.mockResolvedValueOnce(ingestResult({ booked: 0, alreadyBooked: 0, ...stock } as any));
    const r = await svc.importDay("r1", csv);
    if (!r.ok) throw new Error("refused");
    expect(r.said).toBe(said);
  });

  it("r114 review: a day that was not stored keeps the counted sentence, never 'none is a shelf item'", async () => {
    const { svc, hub } = make({});
    hub.ingestChecks.mockResolvedValueOnce({ ...ingestResult({ notStock: 3, booked: 0, alreadyBooked: 0, queued: { unmapped: 0, no_sale_volume: 0 } }), upserted: 0 });
    const r = await svc.importDay("r1", csv);
    if (!r.ok) throw new Error("refused");
    expect(r.said).toBe("3 lines, 0 drawn, 0 not matched to a shelf item; 1 day not stored");
  });

  it.each([
    ["a line failed", { failed: 1, notStock: 2 }, "3 lines, 0 drawn, 0 not matched to a shelf item; 1 could not be drawn"],
    ["a line waits for its pour size", { notStock: 2, queued: { unmapped: 0, no_sale_volume: 1 } }, "3 lines, 0 drawn, 1 not matched to a shelf item"],
  ])("r114 N-3: when %s with nothing drawn, the counted sentence stays, because that line is a shelf item", async (_c, stock, said) => {
    const { svc, hub } = make({});
    hub.ingestChecks.mockResolvedValueOnce(ingestResult({ booked: 0, alreadyBooked: 0, queued: { unmapped: 0, no_sale_volume: 0 }, ...stock } as any));
    const r = await svc.importDay("r1", csv);
    if (r.ok) expect(r.said).toBe(said);
    else throw new Error("refused");
  });

  it("brings a day in as one closed check through ingestChecks, and says N lines, M drawn, K not matched", async () => {
    const { svc, hub } = make({});
    const r = await svc.importDay("r1", csv);
    expect(r).toMatchObject({ ok: true, days: [day], lines: 3, drawn: 2, notMatched: 1, unpricedLines: 1 });
    if (r.ok) expect(r.said).toBe("3 lines, 2 drawn, 1 not matched to a shelf item");
    const [rid, source, checks] = (hub.ingestChecks.mock.calls[0] as unknown) as [string, string, any[]];
    expect([rid, source]).toEqual(["r1", "csv_import"]);
    expect(checks).toHaveLength(1);
    expect(checks[0].externalCheckId).toBe(`day:${day}`);
    // Rakı has no net, so the day's money is unknown, not the 31 the priced lines add to.
    expect(checks[0].total).toBeNull();
  });

  it("(d) refuses a house with no time zone, before reading the file", async () => {
    const { svc, hub } = make({ house: { timezone: null, currency: "TRY" } });
    expect(await svc.importDay("r1", csv)).toEqual({
      ok: false,
      status: 422,
      refused: "The house has no time zone, so its day cannot be cut. Set the house's time zone in Settings first.",
    });
    expect(hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("(a) refuses a day that already has a closed till check", async () => {
    const { svc, hub } = make({ liveDays: [day] });
    expect(await svc.importDay("r1", csv)).toEqual({
      ok: false,
      status: 409,
      refused: `${day} already has checks from the till, and one day never carries both the till's checks and an imported day.`,
    });
    expect(hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("(b) refuses a day brought in before as past sales", async () => {
    const { svc, hub } = make({ history: [{ sale_date: day }] });
    const r = await svc.importDay("r1", csv);
    expect(r).toMatchObject({ ok: false, status: 409 });
    if (!r.ok) expect(r.refused).toBe(`${day} was already brought in as past sales, which move no stock; one day is never both.`);
    expect(hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("(c) refuses a negative quantity before anything is read or drawn", async () => {
    const { svc, hub } = make({});
    const r = await svc.importDay("r1", `Date,Item,Qty\n${day},Meze,-1`);
    expect(r).toMatchObject({ ok: false, status: 422 });
    expect(hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("(e) refuses a line whose earlier import drew a different count, read by its draw key", async () => {
    const { svc, hub } = make({
      prior: [{ external_check_id: `day:${day}`, items: readHistoryCsv(csv, { todayDay: day, moneySet: true, currency: "TRY" }).sales.map((s) => ({ external_item_id: s.itemKey, line_id: s.itemKey, name: s.itemName, qty: s.itemName === "Meze" ? 2 : s.qty })) }],
      moved: [],
    });
    // Nothing drew before: the count may change.
    expect((await svc.importDay("r1", csv)).ok).toBe(true);
    const sales = readHistoryCsv(csv, { todayDay: day, moneySet: true, currency: "TRY" }).sales;
    const mezeAt = sales.findIndex((s) => s.itemName === "Meze");
    const key = `pos:csv_import:day:r1:${day}:L:${sales[mezeAt].itemKey}`;
    const drew = make({
      prior: [{ external_check_id: `day:${day}`, items: sales.map((s) => ({ external_item_id: s.itemKey, line_id: s.itemKey, name: s.itemName, qty: s.itemName === "Meze" ? 2 : s.qty })) }],
      moved: [key],
    });
    const r = await drew.svc.importDay("r1", csv);
    expect(r).toMatchObject({ ok: false, status: 409 });
    if (!r.ok) expect(r.refused).toContain(`${day} Meze: drew 2 before, this file says 3`);
    expect(drew.hub.ingestChecks).not.toHaveBeenCalled();
    expect(hub.ingestChecks).toHaveBeenCalledTimes(1);
  });

  it("(e) a by-the-glass line, whose key only pour_events holds, that changed its count on re-import is refused", async () => {
    const sales = readHistoryCsv(csv, { todayDay: day, moneySet: true, currency: "TRY" }).sales;
    const mezeAt = sales.findIndex((s) => s.itemName === "Meze");
    const glass = make({
      prior: [{ external_check_id: `day:${day}`, items: sales.map((s) => ({ external_item_id: s.itemKey, line_id: s.itemKey, name: s.itemName, qty: s.itemName === "Meze" ? 2 : s.qty })) }],
      moved: [],
      poured: [`pos:csv_import:day:r1:${day}:L:${sales[mezeAt].itemKey}`],
    });
    const r = await glass.svc.importDay("r1", csv);
    expect(r).toMatchObject({ ok: false, status: 409 });
    if (!r.ok) expect(r.refused).toContain(`${day} Meze: drew 2 before, this file says 3`);
    expect(glass.hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("(e) a drink whose key only recipe_draws holds, that changed its count on re-import, is refused", async () => {
    const sales = readHistoryCsv(csv, { todayDay: day, moneySet: true, currency: "TRY" }).sales;
    const mezeAt = sales.findIndex((s) => s.itemName === "Meze");
    const prior = (meze: number) => [{ external_check_id: `day:${day}`, items: sales.map((s) => ({ external_item_id: s.itemKey, line_id: s.itemKey, name: s.itemName, qty: s.itemName === "Meze" ? meze : s.qty })) }];
    const mixed = [`pos:csv_import:day:r1:${day}:L:${sales[mezeAt].itemKey}`];
    const drink = make({ prior: prior(2), mixed });
    const r = await drink.svc.importDay("r1", csv);
    expect(r).toMatchObject({ ok: false, status: 409 });
    if (!r.ok) expect(r.refused).toContain(`${day} Meze: drew 2 before, this file says 3`);
    expect(drink.hub.ingestChecks).not.toHaveBeenCalled();
    // The same count again is a replay, not a change.
    expect((await make({ prior: prior(3), mixed }).svc.importDay("r1", csv)).ok).toBe(true);
  });

  it("(e) reads the earlier lines' keys in chunks of at most 100, so a long day neither overruns a URL nor hits the row cap", async () => {
    const names = Array.from({ length: 230 }, (_, i) => `Item ${String(i).padStart(3, "0")}`);
    const big = `Date,Item,Qty\n${names.map((n) => `${day},${n},1`).join("\n")}`;
    const sales = readHistoryCsv(big, { todayDay: day, moneySet: true, currency: "TRY" }).sales;
    const m = make({ prior: [{ external_check_id: `day:${day}`, items: sales.map((s) => ({ external_item_id: s.itemKey, line_id: s.itemKey, name: s.itemName, qty: s.qty })) }] });
    expect((await m.svc.importDay("r1", big)).ok).toBe(true);
    expect(m.keyReads.length).toBe(6);
    expect(Math.max(...m.keyReads)).toBeLessThanOrEqual(100);
    expect(m.keyReads.reduce((a, b) => a + b, 0)).toBe(460);
  });

  it("the same file again goes through the same draw keys (the hub books only what did not draw)", async () => {
    const sales = readHistoryCsv(csv, { todayDay: day, moneySet: true, currency: "TRY" }).sales;
    const first = make({});
    await first.svc.importDay("r1", csv);
    const firstItems = ((first.hub.ingestChecks.mock.calls[0] as unknown) as any[])[2][0].items;
    const again = make({
      prior: [{ external_check_id: `day:${day}`, items: firstItems.map((i: any) => ({ external_item_id: i.externalItemId, line_id: i.lineId, name: i.name, qty: i.qty })) }],
      moved: sales.map((s, i) => `pos:csv_import:day:r1:${day}:L:${firstItems[i].externalItemId}`),
    });
    expect((await again.svc.importDay("r1", csv)).ok).toBe(true);
    const againItems = ((again.hub.ingestChecks.mock.calls[0] as unknown) as any[])[2][0].items;
    expect(againItems.map((i: any) => i.externalItemId)).toEqual(firstItems.map((i: any) => i.externalItemId));
  });
});
