/**
 * r113 invoices-r113-7 (DD-r112-46): the till's Z or PLU report into the day
 * import. It ties to its printed item total within 0.01 x (lines + 1) or is
 * held with words; one that ties goes through the CSV day import whole, with
 * every guard and the same draw keys. Every fixture is SYNTHETIC.
 */
import { HttpException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { OrganizationsService } from "../organizations/organizations.service";
import type { ParsedSalesReport } from "../procurement/documents/parsed-document";
import { PosDayImportService, dayWindow } from "./day-import";
import { readHistoryCsv } from "./history-import";
import { PosHubController } from "./pos-hub.controller";
import { PosHubService, PosIngestResult } from "./pos-hub.service";
import { salesReportCsv, salesReportTieOut, storedSalesReport } from "./sales-report";

type Row = Record<string, any>;
const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
const report = (over: Partial<ParsedSalesReport> = {}): ParsedSalesReport => ({
  reportDate: day,
  lines: [
    { name: "Meze", qty: 3, net: 27 },
    { name: 'Rakı "Yeni", 70cl', qty: 2, net: 40.5 },
    { name: "Bread", qty: 1, net: 4 },
  ],
  printedTotal: 71.5,
  ...over,
});

describe("salesReportTieOut: |Σ net − printed| ≤ 0.01 × (lines + 1)", () => {
  it("ties when the lines add to the printed total", () => {
    expect(salesReportTieOut(report())).toEqual({ ok: true, sum: 71.5, printedTotal: 71.5 });
  });

  it("allows exactly a cent a line and one for the total, and holds a cent more, in words", () => {
    // 3 lines: 4 cents of slack.
    expect(salesReportTieOut(report({ printedTotal: 71.54 })).ok).toBe(true);
    expect(salesReportTieOut(report({ printedTotal: 71.46 })).ok).toBe(true);
    expect(salesReportTieOut(report({ printedTotal: 71.55 }))).toEqual({
      ok: false,
      held: "The lines add up to 71.50 and the report prints 71.55, 0.05 apart, more than the 0.04 a reading may be off. A number was likely misread, so the report is held.",
    });
    expect(salesReportTieOut(report({ printedTotal: 71.45 })).ok).toBe(false);
  });

  it("a misread ten (27 read as 72) is held", () => {
    const r = report({ lines: [{ name: "Meze", qty: 3, net: 72 }, ...report().lines.slice(1)] });
    expect(salesReportTieOut(r).ok).toBe(false);
  });

  it("a quantity misread so the amounts still tie (2 read as 12) is held when the report prints its item count", () => {
    const misread = report({ lines: [{ name: "Efes", qty: 12, net: 14 }, { name: "Bread", qty: 1, net: 4 }], printedTotal: 18, printedQtyTotal: 3 });
    expect(salesReportTieOut(misread)).toEqual({
      ok: false,
      held: "The quantities add up to 13 and the report prints 3. A count was likely misread, so the report is held.",
    });
    expect(salesReportTieOut({ ...misread, lines: [{ name: "Efes", qty: 2, net: 14 }, { name: "Bread", qty: 1, net: 4 }] }).ok).toBe(true);
    expect(salesReportTieOut({ ...misread, lines: [{ name: "Efes", qty: null, net: 14 }, { name: "Bread", qty: 1, net: 4 }] })).toMatchObject({
      ok: false,
      held: expect.stringContaining("1 of 2 lines have no quantity read"),
    });
  });

  it("holds a report whose total, a line's amount, its day or every line was not read", () => {
    expect(salesReportTieOut(report({ printedTotal: null }))).toEqual({
      ok: false,
      held: "The report's printed total for its items could not be read, so its lines cannot be checked and it is held.",
    });
    expect(salesReportTieOut(report({ lines: [{ name: "Meze", qty: 3, net: null }, { name: "Bread", qty: 1, net: 4 }] }))).toEqual({
      ok: false,
      held: "1 of 2 lines have no amount read, so their sum cannot be checked against the printed 71.50 and the report is held.",
    });
    expect(salesReportTieOut(report({ reportDate: null })).ok).toBe(false);
    expect(salesReportTieOut(report({ lines: [] })).ok).toBe(false);
    expect(salesReportTieOut(null).ok).toBe(false);
  });
});

describe("salesReportCsv: the report as the till's item-sales CSV", () => {
  it("is read back by the CSV reader line for line, a quoted name with a comma and quotes intact", () => {
    const read = readHistoryCsv(salesReportCsv(report()), { todayDay: day, moneySet: true, currency: "TRY" });
    expect(read.fileRefused).toBeNull();
    expect(read.refusedCount).toBe(0);
    expect(read.sales.map((s) => [s.saleDate, s.itemName, s.qty, s.net])).toEqual([
      [day, "Meze", 3, 27],
      [day, 'Rakı "Yeni", 70cl', 2, 40.5],
      [day, "Bread", 1, 4],
    ]);
  });

  it("gives each line the item key a CSV of the same day gives it, so the two share draw keys", () => {
    const fromReport = readHistoryCsv(salesReportCsv(report()), { todayDay: day, moneySet: true, currency: "TRY" }).sales;
    const fromCsv = readHistoryCsv(`Date,Item,Qty,Net Sales\n${day},Meze,3,27\n${day},"Rakı ""Yeni"", 70cl",2,40.50\n${day},Bread,1,4`, {
      todayDay: day,
      moneySet: true,
      currency: "TRY",
    }).sales;
    expect(fromReport.map((s) => s.itemKey)).toEqual(fromCsv.map((s) => s.itemKey));
  });

  it("a fractional or large count is written without a thousands separator", () => {
    const read = readHistoryCsv(
      salesReportCsv(report({ lines: [{ name: "Wine by the glass", qty: 1.25, net: 1500 }, { name: "Water", qty: 1234, net: 2468 }] })),
      { todayDay: day, moneySet: true, currency: "TRY" },
    );
    expect(read.sales.map((s) => [s.qty, s.net])).toEqual([[1.25, 1500], [1234, 2468]]);
  });
});

describe("storedSalesReport: the stored reading or nothing", () => {
  it("reads the extractor's shape and refuses any other", () => {
    expect(storedSalesReport(report())).toEqual(report());
    expect(storedSalesReport({ ...report(), printedTotal: "71.50" })).toBeNull();
    expect(storedSalesReport({ ...report(), lines: [{ name: "Meze", qty: "3", net: 27 }] })).toBeNull();
    expect(storedSalesReport({ ...report(), lines: "Meze" })).toBeNull();
    expect(storedSalesReport({ ...report(), printedQtyTotal: 6 })).toEqual(report({ printedQtyTotal: 6 }));
    expect(storedSalesReport({ ...report(), printedQtyTotal: "6" })).toBeNull();
    expect(storedSalesReport(undefined)).toBeNull();
  });
});

/** A client that answers each table by what the test gives it. */
function makeDb(t: { paper?: Row | null; paperOf?: string; liveDays?: string[] }) {
  const calls: string[] = [];
  const client: any = {
    from(table: string) {
      calls.push(table);
      const f: Row = {};
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => ((f[c] = v), q),
        gte: (c: string, v: any) => ((f.gte = v), q),
        lte: () => q,
        not: () => q,
        in: (c: string, v: any) => ((f[c] = v), q),
        limit: () => q,
        maybeSingle: async () => {
          if (table === "restaurants") return { data: { timezone: "Europe/Istanbul", currency: "TRY" }, error: null };
          // The paper is found only inside the house it belongs to.
          const mine = t.paper && f.id === t.paper.id && f.restaurant_id === (t.paperOf ?? "r1");
          return { data: mine ? t.paper : null, error: null };
        },
        then: (resolve: any, reject: any) => {
          let data: Row[] = [];
          if (table === "pos_checks" && f.gte)
            data = (t.liveDays ?? []).filter((d) => dayWindow(d, "Europe/Istanbul").openedAt === f.gte).map(() => ({ external_check_id: "SQ-1" }));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return { db: { getClient: () => client } as unknown as DatabaseService, calls };
}

const ingestResult = (): PosIngestResult =>
  ({
    provider: "csv_import",
    received: 1,
    upserted: 1,
    channels: {} as any,
    wineItemsDetected: 0,
    refusedUnreadableDate: 0,
    errors: [],
    stock: { lines: 3, notStock: 0, booked: 3, alreadyBooked: 0, queued: { unmapped: 0, no_sale_volume: 0 }, failed: 0 } as any,
    bellNote: null,
    refusedImportedDay: 0,
    historyReplaced: null,
  }) as PosIngestResult;

const paper = (over: Row = {}): Row => ({ id: "doc1", doc_type: "sales_report", extracted: { salesReport: report() }, ...over });

describe("PosDayImportService.importDayFromReport", () => {
  const make = (t: Parameters<typeof makeDb>[0]) => {
    const { db, calls } = makeDb(t);
    const hub = { ingestChecks: jest.fn(async () => ingestResult()) };
    return { svc: new PosDayImportService(db, hub as unknown as PosHubService), hub, calls };
  };

  it("r114 N-3: a report whose lines are no shelf item here says nothing was drawn, in words", async () => {
    const m = make({ paper: paper() });
    m.hub.ingestChecks.mockResolvedValueOnce({ ...ingestResult(), stock: { ...ingestResult().stock, notStock: 3, booked: 0 } });
    const r = await m.svc.importDayFromReport("r1", "doc1");
    expect(r).toMatchObject({ ok: true, drawn: 0, said: "3 lines; none of these lines is a shelf item here, so nothing was drawn" });
  });

  it("a report that ties is brought in as the day the same CSV would make", async () => {
    const m = make({ paper: paper() });
    const r = await m.svc.importDayFromReport("r1", "doc1");
    expect(r).toMatchObject({ ok: true, days: [day], lines: 3 });
    const viaCsv = make({});
    await viaCsv.svc.importDay("r1", salesReportCsv(report()));
    const checks = (m.hub.ingestChecks.mock.calls[0] as unknown as any[])[2];
    expect(checks[0].externalCheckId).toBe(`day:${day}`);
    expect(checks).toEqual((viaCsv.hub.ingestChecks.mock.calls[0] as unknown as any[])[2]);
    expect(checks[0].total).toBe(71.5);
  });

  it("another house's paper is not found, and nothing is read past it", async () => {
    const m = make({ paper: paper(), paperOf: "r2" });
    expect(await m.svc.importDayFromReport("r1", "doc1")).toEqual({
      ok: false,
      status: 404,
      refused: "This paper is not one of this house's, so nothing was brought in.",
    });
    expect(m.calls).toEqual(["procurement_documents"]);
    expect(m.hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("a paper read as anything but a sales report brings in no day", async () => {
    const m = make({ paper: paper({ doc_type: "invoice" }) });
    expect(await m.svc.importDayFromReport("r1", "doc1")).toEqual({
      ok: false,
      status: 409,
      refused: "This paper was read as invoice, not the till's sales report, so it brings in no day.",
    });
    expect(m.hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("a paper with no stored reading brings in nothing", async () => {
    const m = make({ paper: paper({ extracted: { lines: [] } }) });
    expect(await m.svc.importDayFromReport("r1", "doc1")).toMatchObject({ ok: false, status: 422 });
    expect(m.hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("a report that does not tie is held with words, and neither the house nor the till is read", async () => {
    const m = make({ paper: paper({ extracted: { salesReport: report({ printedTotal: 80 }) } }) });
    const r = await m.svc.importDayFromReport("r1", "doc1");
    expect(r).toMatchObject({ ok: false, status: 422 });
    if (!r.ok) expect(r.refused).toMatch(/^The lines add up to 71.50 and the report prints 80.00/);
    expect(m.calls).toEqual(["procurement_documents"]);
    expect(m.hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("every guard of the CSV door applies: a day with the till's own checks is refused", async () => {
    const m = make({ paper: paper(), liveDays: [day] });
    expect(await m.svc.importDayFromReport("r1", "doc1")).toEqual({
      ok: false,
      status: 409,
      refused: `${day} already has checks from the till, and one day never carries both the till's checks and an imported day.`,
    });
    expect(m.hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("every guard of the CSV door applies: a refund line (a count below 0) refuses the report", async () => {
    const lines = [{ name: "Meze", qty: -1, net: 0 }, { name: "Bread", qty: 1, net: 4 }];
    const m = make({ paper: paper({ extracted: { salesReport: report({ lines, printedTotal: 4 }) } }) });
    const r = await m.svc.importDayFromReport("r1", "doc1");
    expect(r).toMatchObject({ ok: false, status: 422 });
    if (!r.ok) expect(r.refused).toMatch(/quantity below 0/);
    expect(m.hub.ingestChecks).not.toHaveBeenCalled();
  });

  it("an unread count refuses the report whole, never a smaller day", async () => {
    const lines = [{ name: "Meze", qty: null, net: 27 }, { name: "Bread", qty: 1, net: 4 }];
    const m = make({ paper: paper({ extracted: { salesReport: report({ lines, printedTotal: 31 }) } }) });
    const r = await m.svc.importDayFromReport("r1", "doc1");
    expect(r).toMatchObject({ ok: false, status: 422 });
    if (!r.ok) expect(r.refused).toMatch(/Meze: not read, the quantity is not a number/);
    expect(m.hub.ingestChecks).not.toHaveBeenCalled();
  });
});

describe("POST /pos-hub/import/:restaurantId/day-report/:documentId", () => {
  const controller = (assert: jest.Mock, importDayFromReport: jest.Mock) =>
    new PosHubController(
      {} as PosHubService,
      {} as any,
      {} as any,
      {} as any,
      { importDayFromReport } as unknown as PosDayImportService,
      { assertCanManageRestaurant: assert } as unknown as OrganizationsService,
      {} as any,
    );

  it("asks the owner-or-manager check first and stops when it refuses", async () => {
    const assert = jest.fn(async () => {
      throw new HttpException("Only an owner or a manager can do that", 403);
    });
    const go = jest.fn();
    await expect(controller(assert, go).importDayReport("r1", "doc1", "u1")).rejects.toThrow("Only an owner or a manager");
    expect(assert).toHaveBeenCalledWith("u1", "r1", "bring in a day's sales from the till's report");
    expect(go).not.toHaveBeenCalled();
  });

  it("calls the report import and nothing else, and a held report reaches the house as its words", async () => {
    const assert = jest.fn(async () => undefined);
    const go = jest.fn(async () => ({ ok: false, status: 422, refused: "The lines add up to 71.50 and the report prints 80.00" }));
    const err = await controller(assert, go).importDayReport("r1", "doc1", "u1").catch((e) => e);
    expect(go).toHaveBeenCalledWith("r1", "doc1");
    expect(err.getStatus()).toBe(422);
    expect(err.getResponse()).toEqual({ message: "The lines add up to 71.50 and the report prints 80.00" });
  });
});
