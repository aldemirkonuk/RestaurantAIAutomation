/**
 * A good's 30 days are the HOUSE's days, split by cause (r111 inventory g1).
 * Pins: DST cannot skip or repeat a day; a 1,001-row ledger across a page edge
 * sums to its totals; a void nets on its own day; Antalya and UTC put a 23:30
 * movement on different days and hours; an unknown zone is refused, never UTC.
 */
import { HttpException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { InventoryService } from "./inventory.service";
import {
  bucketActivity,
  causeOf,
  saleMove,
  houseZoneOrRefuse,
  lastHouseDays,
  readLedgerPages,
  type LedgerRow,
} from "./item-activity-days";

const bar = <T extends { date: string }>(days: T[], date: string) => days.find((d) => d.date === date);

describe("days30 in the house's own day", () => {
  it.each([
    ["spring forward", "2026-03-09T03:30:00Z", "2026-03-08", "2026-02-07"],
    ["fall back", "2026-11-02T04:30:00Z", "2026-11-01", "2026-10-03"],
  ])("a DST-crossing window (%s) keeps 30 distinct consecutive New York days", (_w, now, last, first) => {
    const b = bucketActivity([], "America/New_York", new Date(now));
    const dates = b.days30.map((d) => d.date);
    expect(dates).toHaveLength(30);
    expect(new Set(dates).size).toBe(30);
    expect(dates[0]).toBe(first);
    expect(dates[29]).toBe(last);
    for (let i = 1; i < 30; i++)
      expect(Date.parse(dates[i]) - Date.parse(dates[i - 1])).toBe(24 * 3600 * 1000);
  });

  it("a sale at 23:30 the night before the clocks jump stays on its own New York day", () => {
    const rows: LedgerRow[] = [
      { quantity_change: -1, transaction_type: "sale", transaction_date: "2026-03-08T04:30:00Z" }, // 23:30 EST, 7 Mar
      { quantity_change: -2, transaction_type: "sale", transaction_date: "2026-03-08T07:30:00Z" }, // 03:30 EDT, 8 Mar
    ];
    const b = bucketActivity(rows, "America/New_York", new Date("2026-03-09T03:30:00Z"));
    expect(bar(b.days30, "2026-03-07")?.sold).toBe(1);
    expect(bar(b.days30, "2026-03-08")?.sold).toBe(2);
  });

  it("a 1,001-row ledger read across a page edge: every row arrives once and the bars sum to the totals", async () => {
    const now = new Date("2026-11-21T12:00:00Z");
    const types = ["sale", "waste", "comp", "adjustment"];
    const ledger: LedgerRow[] = [];
    let expectedOut = 0;
    for (let i = 0; i < 1001; i++) {
      const q = -((i % 3) + 1);
      expectedOut += -q;
      ledger.push({
        quantity_change: q,
        transaction_type: types[i % 4],
        // Newest first, spread across 27 days so all sit inside the 28-day totals.
        transaction_date: new Date(now.getTime() - (i % 27) * 86_400_000 - i * 60_000).toISOString(),
      });
    }
    const ranges: [number, number][] = [];
    const read = await readLedgerPages<LedgerRow>(
      async (from, to) => {
        ranges.push([from, to]);
        return { data: ledger.slice(from, to + 1), error: null };
      },
      1000,
      50,
    );
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(read.rows).toHaveLength(1001);
    expect(read.truncated).toBe(false);

    const b = bucketActivity(read.rows, "Europe/Istanbul", now);
    const drawn = b.days30.reduce((n, d) => n + d.sold + d.wasted + d.given + d.short + d.other, 0);
    expect(drawn).toBe(expectedOut);
    expect(b.totalOut28d).toBe(expectedOut);
    expect(b.days30.reduce((n, d) => n + d.over, 0)).toBe(0);
  });

  it("a page cap that stops before the end says truncated", async () => {
    const read = await readLedgerPages<LedgerRow>(
      async (from, to) => ({ data: Array.from({ length: to - from + 1 }, () => ({})), error: null }),
      10,
      2,
    );
    expect(read.rows).toHaveLength(20);
    expect(read.truncated).toBe(true);
  });

  it("a void is a positive 'return' row: it nets on its own day, sold goes negative, never clamped", () => {
    const rows: LedgerRow[] = [
      { quantity_change: -3, transaction_type: "sale", transaction_date: "2026-11-19T17:00:00Z" },
      { quantity_change: 1, transaction_type: "return", transaction_date: "2026-11-20T09:00:00Z" },
    ];
    const b = bucketActivity(rows, "Europe/Istanbul", new Date("2026-11-21T12:00:00Z"));
    expect(bar(b.days30, "2026-11-19")?.sold).toBe(3);
    expect(bar(b.days30, "2026-11-20")?.sold).toBe(-1);
  });

  it("sold is the Usage figure's own rule (saleMove): sales out less every positive return; a return out and a positive sale row are not voids (r114 inventory-6)", () => {
    const rows: LedgerRow[] = [
      { quantity_change: -2, transaction_type: "sale", transaction_date: "2026-12-02T10:00:00Z" },
      { quantity_change: 2, transaction_type: "return", transaction_date: "2026-12-02T10:05:00Z" },
      { quantity_change: 5, transaction_type: "return", transaction_date: "2026-12-02T11:00:00Z" },
      { quantity_change: -6, transaction_type: "return", transaction_date: "2026-12-02T12:00:00Z" },
      { quantity_change: 1, transaction_type: "sale", transaction_date: "2026-12-02T13:00:00Z" },
    ];
    const b = bucketActivity(rows, "Europe/Istanbul", new Date("2026-12-03T09:00:00Z"));
    expect(bar(b.days30, "2026-12-02")?.sold).toBe(-5);
    expect(bar(b.days30, "2026-12-02")?.other).toBe(-1);
    expect(b.otherTypes).toEqual(["sale"]);
    expect(saleMove("sale", -2)).toBe("sale");
    expect(saleMove("return", 2)).toBe("void");
    expect(saleMove("return", -6)).toBeNull();
    expect(saleMove("sale", 1)).toBeNull();
    expect(causeOf("return", -6)).toBeNull();
    expect(causeOf("sale", 1)).toBe("other");
  });

  it("an Antalya house and a UTC house put a 23:30 UTC sale on different days, and the heat hours follow the house clock", () => {
    const now = new Date("2026-11-21T12:00:00Z");
    const late: LedgerRow[] = [{ quantity_change: -1, transaction_type: "sale", transaction_date: "2026-11-20T23:30:00Z" }];
    expect(bar(bucketActivity(late, "Europe/Istanbul", now).days30, "2026-11-21")?.sold).toBe(1);
    expect(bar(bucketActivity(late, "Europe/Istanbul", now).days30, "2026-11-20")?.sold).toBe(0);
    expect(bar(bucketActivity(late, "UTC", now).days30, "2026-11-20")?.sold).toBe(1);

    // 20:30 UTC on Friday 20 Nov is 23:30 in Antalya: the 23:00 slot there, the 20:00 slot in UTC.
    const evening: LedgerRow[] = [{ quantity_change: -2, transaction_type: "sale", transaction_date: "2026-11-20T20:30:00Z" }];
    expect(bucketActivity(evening, "Europe/Istanbul", now).heat[4][7]).toBe(2);
    expect(bucketActivity(evening, "UTC", now).heat[4][4]).toBe(2);
    expect(bucketActivity(evening, "UTC", now).heat[4][7]).toBe(0);
  });

  it("keys a day on transaction_date (when it happened), falling back to created_at", () => {
    const now = new Date("2026-11-21T12:00:00Z");
    const b = bucketActivity(
      [
        { quantity_change: -1, transaction_type: "sale", transaction_date: "2026-11-15T10:00:00Z", created_at: "2026-11-18T10:00:00Z" },
        { quantity_change: -4, transaction_type: "sale", transaction_date: null, created_at: "2026-11-18T10:00:00Z" },
      ],
      "UTC",
      now,
    );
    expect(bar(b.days30, "2026-11-15")?.sold).toBe(1);
    expect(bar(b.days30, "2026-11-18")?.sold).toBe(4);
  });

  it("sorts each movement into its cause; count fixes split by sign; stock-in types stay off the chart; others are named", () => {
    expect(causeOf("sale", -1)).toBe("sold");
    expect(causeOf("waste", -1)).toBe("wasted");
    expect(causeOf("comp", -1)).toBe("given");
    for (const t of ["adjustment", "correction", "reconciliation"]) {
      expect(causeOf(t, -2)).toBe("short");
      expect(causeOf(t, 2)).toBe("over");
    }
    for (const t of ["purchase", "return", "transfer", "initial"]) expect(causeOf(t, -1)).toBeNull();
    const b = bucketActivity(
      [
        { quantity_change: 3, transaction_type: "reconciliation", transaction_date: "2026-11-20T10:00:00Z" },
        { quantity_change: -2, transaction_type: "correction", transaction_date: "2026-11-20T11:00:00Z" },
        { quantity_change: 12, transaction_type: "purchase", transaction_date: "2026-11-20T12:00:00Z" },
        { quantity_change: -1, transaction_type: "mystery", transaction_date: "2026-11-20T13:00:00Z" },
      ],
      "UTC",
      new Date("2026-11-21T12:00:00Z"),
    );
    expect(bar(b.days30, "2026-11-20")).toEqual({ date: "2026-11-20", sold: 0, wasted: 0, given: 0, short: 2, over: 3, other: 1 });
    expect(b.otherTypes).toEqual(["mystery"]);
  });

  it("lastHouseDays counts back by the calendar, across a month end", () => {
    expect(lastHouseDays("2026-03-02", 3)).toEqual(["2026-02-28", "2026-03-01", "2026-03-02"]);
  });
});

describe("a house with no known zone is refused, never drawn in UTC", () => {
  it("names the missing or unknown zone in words", () => {
    expect(() => houseZoneOrRefuse(null)).toThrow(/no time zone set.*not guessed as UTC/);
    expect(() => houseZoneOrRefuse("Mars/Olympus")).toThrow(/"Mars\/Olympus" is not a time zone/);
    expect(houseZoneOrRefuse("Europe/Istanbul")).toBe("Europe/Istanbul");
  });

  it("the door refuses before it reads the ledger", async () => {
    const tables: string[] = [];
    const client = {
      from: (t: string) => {
        tables.push(t);
        return {
          select: () => ({
            eq: () => ({ maybeSingle: () => Promise.resolve({ data: { timezone: null }, error: null }) }),
          }),
        };
      },
    };
    const svc = new InventoryService({ getClient: () => client } as unknown as DatabaseService);
    await expect(svc.getItemActivity("r1", "i1")).rejects.toThrow(/no time zone set/);
    expect(tables).toEqual(["restaurants"]);
  });

  it("is a 4xx the card can show as 'set the zone', not a 500", async () => {
    const client = {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { timezone: null }, error: null }) }) }) }),
    };
    const svc = new InventoryService({ getClient: () => client } as unknown as DatabaseService);
    const err = await svc.getItemActivity("r1", "i1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    const status = (err as HttpException).getStatus();
    expect(status).toBeGreaterThanOrEqual(400);
    expect(status).toBeLessThan(500);
    expect((err as HttpException).message).toMatch(/no time zone set/);
  });
});
