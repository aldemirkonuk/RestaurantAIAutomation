/**
 * Order by (r113 inventory g2): when to order, from the terms the house
 * STATED for the good's usual vendor, cut in the house's zone. Weekdays are
 * stored 0 = Sunday.
 */
import { DatabaseService } from "../database/database.service";
import { ItemFiguresService } from "./item-figures.service";
import { lastHouseDays, type DayBar } from "./item-activity-days";
import { orderByOf, type StatedTerms } from "./order-by";

const IST = "Europe/Istanbul";
const NY = "America/New_York";
const MON = 1,
  WED = 3,
  THU = 4;
const terms = (t: Partial<StatedTerms>): StatedTerms => ({
  deliveryWeekdays: null,
  cutoffTime: null,
  cutoffOffsetDays: null,
  leadTimeDays: null,
  ...t,
});

describe("orderByOf: the latest delivery on or before the run-out date whose cutoff is still ahead", () => {
  // Mon 7 Dec 2026, 12:00 in Istanbul (UTC+3).
  const now = new Date("2026-12-07T09:00:00Z");

  it("weekdays: picks the LATEST reachable delivery on or before the run-out, cut in the house zone", () => {
    const o = orderByOf({
      now,
      timeZone: IST,
      runwayDays: 4, // runs out Fri 11 Dec
      vendorName: "Metro",
      terms: terms({ deliveryWeekdays: [MON, WED, THU], cutoffTime: "14:00:00", cutoffOffsetDays: 1 }),
    });
    expect(o.basis).toBe("weekdays");
    expect(o.runOutDate).toBe("2026-12-11");
    // Mon 7 is gone (cutoff Sun 6), Wed 9 and Thu 10 are reachable, Mon 14 is too late.
    expect(o.deliveryDate).toBe("2026-12-10");
    expect(o.orderBy).toBe("2026-12-09T11:00:00.000Z");
    expect(o.said).toBe("It runs out about Fri 11 Dec. To have it before then, order from Metro by Wed 9 Dec 14:00 for the Thu 10 Dec delivery.");
  });

  it("offset 1 with a Monday delivery: the cutoff is the Sunday before; past it, Monday cannot be made", () => {
    const t = terms({ deliveryWeekdays: [MON], cutoffTime: "14:00", cutoffOffsetDays: 1 });
    const sunday = new Date("2026-12-13T09:00:00Z"); // Sun 13 Dec 12:00 Istanbul
    const before = orderByOf({ now: sunday, timeZone: IST, runwayDays: 1, vendorName: "Metro", terms: t });
    expect(before.deliveryDate).toBe("2026-12-14");
    expect(before.orderBy).toBe("2026-12-13T11:00:00.000Z"); // Sun 14:00 Istanbul
    // At 14:00 sharp the cutoff is still >= now: it counts.
    const atCutoff = orderByOf({ now: new Date("2026-12-13T11:00:00Z"), timeZone: IST, runwayDays: 1, vendorName: "Metro", terms: t });
    expect(atCutoff.deliveryDate).toBe("2026-12-14");
    // One minute past it, Monday is gone and the good runs out first.
    const after = orderByOf({ now: new Date("2026-12-13T11:01:00Z"), timeZone: IST, runwayDays: 1, vendorName: "Metro", terms: t });
    expect(after.orderBy).toBeNull();
    expect(after.deliveryDate).toBe("2026-12-21");
    expect(after.said).toBe("It runs out about Mon 14 Dec. It runs out before Metro's next delivery (Mon 21 Dec).");
  });

  it("runway 0.4 runs out today and says so", () => {
    const o = orderByOf({ now, timeZone: IST, runwayDays: 0.4, vendorName: "Metro", terms: terms({ leadTimeDays: 0 }) });
    expect(o.runOutDate).toBe("2026-12-07");
    expect(o.said).toBe("It runs out today. Metro delivers the day it is ordered, so order by today.");
  });

  it("lead only: order by = run-out date minus the stated lead days; too late is said", () => {
    const o = orderByOf({ now, timeZone: IST, runwayDays: 5, vendorName: "Metro", terms: terms({ leadTimeDays: 2 }) });
    expect(o.basis).toBe("lead");
    expect(o.orderBy).toBe("2026-12-10");
    expect(o.said).toBe("It runs out about Sat 12 Dec. Metro takes 2 days, so order by Thu 10 Dec.");
    const late = orderByOf({ now, timeZone: IST, runwayDays: 1, vendorName: "Metro", terms: terms({ leadTimeDays: 3 }) });
    expect(late.orderBy).toBeNull();
    expect(late.said).toBe("It runs out about Tue 8 Dec. Metro takes 3 days, so an order today arrives after it runs out.");
  });

  it("empty weekdays ('no fixed days') is not a schedule, and nothing stated is said, never defaulted", () => {
    const empty = orderByOf({ now, timeZone: IST, runwayDays: 5, vendorName: "Metro", terms: terms({ deliveryWeekdays: [], cutoffTime: "14:00", cutoffOffsetDays: 0 }) });
    expect(empty.basis).toBe("none");
    expect(empty.said).toBe("When to order is not said: Metro's delivery days and lead time are not recorded.");
    const none = orderByOf({ now, timeZone: IST, runwayDays: 5, vendorName: "Metro", terms: null });
    expect(none.basis).toBe("none");
    expect(none.orderBy).toBeNull();
    const noCutoff = orderByOf({ now, timeZone: IST, runwayDays: 5, vendorName: "Metro", terms: terms({ deliveryWeekdays: [MON] }) });
    expect(noCutoff.said).toBe("When to order is not said: Metro's order cutoff and lead time are not recorded.");
  });

  it("no vendor and no runway", () => {
    expect(orderByOf({ now, timeZone: IST, runwayDays: 3, vendorName: null, terms: null }).said).toBe("No usual vendor is set for this good.");
    expect(orderByOf({ now, timeZone: IST, runwayDays: null, vendorName: "Metro", terms: terms({ leadTimeDays: 1 }) }).said).toBeNull();
  });

  it("counting what is on its way is said", () => {
    const o = orderByOf({ now, timeZone: IST, runwayDays: 5, vendorName: "Metro", terms: terms({ leadTimeDays: 1 }), arrivingCounted: true });
    expect(o.said).toMatch(/^It runs out about Sat 12 Dec, counting what is on its way\. /);
  });
});

describe("DST: the cutoff is the house's wall clock on the 23-hour day", () => {
  it("New York, spring forward (Sun 8 Mar 2026): a Monday delivery cut at Sun 14:00 EDT, not EST", () => {
    const now = new Date("2026-03-07T15:00:00Z"); // Sat 10:00 EST
    const o = orderByOf({ now, timeZone: NY, runwayDays: 3, vendorName: "Sysco", terms: terms({ deliveryWeekdays: [MON], cutoffTime: "14:00", cutoffOffsetDays: 1 }) });
    expect(o.deliveryDate).toBe("2026-03-09");
    expect(o.orderBy).toBe("2026-03-08T18:00:00.000Z"); // 14:00 at UTC-4
  });

  it("New York, the day before the change still cuts at EST", () => {
    const now = new Date("2026-03-06T15:00:00Z");
    const o = orderByOf({ now, timeZone: NY, runwayDays: 2, vendorName: "Sysco", terms: terms({ deliveryWeekdays: [0], cutoffTime: "14:00", cutoffOffsetDays: 1 }) });
    expect(o.deliveryDate).toBe("2026-03-08");
    expect(o.orderBy).toBe("2026-03-07T19:00:00.000Z"); // Sat 14:00 at UTC-5
  });

  it("Istanbul has no change (UTC+3 all year): the same cutoff the US change week", () => {
    const now = new Date("2026-03-07T09:00:00Z");
    const o = orderByOf({ now, timeZone: IST, runwayDays: 3, vendorName: "Metro", terms: terms({ deliveryWeekdays: [MON], cutoffTime: "14:00", cutoffOffsetDays: 1 }) });
    expect(o.orderBy).toBe("2026-03-08T11:00:00.000Z");
  });

  it("the run-out date is the house's date: 23:00 in New York is already tomorrow in UTC", () => {
    const now = new Date("2026-12-08T04:00:00Z"); // Mon 7 Dec 23:00 EST
    const o = orderByOf({ now, timeZone: NY, runwayDays: 0.02, vendorName: "Sysco", terms: terms({ leadTimeDays: 0 }) });
    expect(o.runOutDate).toBe("2026-12-07");
  });
});

/** 30 house days ending `today`, `sold` by weekday (0 = Sunday), nothing before `from`. */
function days(today: string, soldOn: (dow: number) => number, from = ""): DayBar[] {
  return lastHouseDays(today, 30).map((date) => ({
    date,
    sold: date < from ? 0 : soldOn(new Date(`${date}T00:00:00Z`).getUTCDay()),
    wasted: 0,
    given: 0,
    short: 0,
    over: 0,
    other: 0,
    closing: null,
  }));
}
/** A bar whose week is mostly Friday and Saturday: 10 each against 1 a day. */
const weekend = (dow: number) => (dow === 5 || dow === 6 ? 10 : 1);

describe("the run-out day is walked by house days and weekdays (r115 inventory-2)", () => {
  const order = (o: Partial<Parameters<typeof orderByOf>[0]>) =>
    orderByOf({ now: new Date(), timeZone: NY, runwayDays: 4, vendorName: "Metro", terms: null, ...o });

  it("a 23-hour day is one day: Sat 23:30 in New York before the change, 4 days of cover, runs out Wed", () => {
    expect(order({ now: new Date("2026-03-08T04:30:00Z") }).runOutDate).toBe("2026-03-11");
  });

  it("Kolkata at 23:30, half an hour of the day left: the house's dates, not UTC's", () => {
    const now = new Date("2026-12-11T18:00:00Z");
    expect(order({ now, timeZone: "Asia/Kolkata" }).runOutDate).toBe("2026-12-15");
    // Only the share of today still ahead is used, so 4.03 days of cover reach the fifth day.
    expect(order({ now, timeZone: "Asia/Kolkata", runwayDays: 4.03 }).runOutDate).toBe("2026-12-16");
  });

  // Thu 10 Dec 2026, 12:00 in Istanbul. 5 days of cover is Tue 15 Dec walked flat.
  const now = new Date("2026-12-10T09:00:00Z");
  const t = terms({ deliveryWeekdays: [MON, 6], cutoffTime: "14:00", cutoffOffsetDays: 1 });
  const plan = (days30: DayBar[] | null) => order({ now, timeZone: IST, runwayDays: 5, terms: t, days30 });

  it("a Friday and Saturday bar runs dry on Saturday, so the order is for the delivery before", () => {
    const flat = plan(null);
    expect([flat.runOutDate, flat.deliveryDate, flat.orderBy]).toEqual(["2026-12-15", "2026-12-14", "2026-12-13T11:00:00.000Z"]);
    const shaped = plan(days("2026-12-10", weekend));
    expect([shaped.runOutDate, shaped.deliveryDate, shaped.orderBy]).toEqual(["2026-12-12", "2026-12-12", "2026-12-11T11:00:00.000Z"]);
  });

  it("no pattern to read falls back to the flat day: an even week, too few sale days, a weekday seen twice", () => {
    expect(plan(days("2026-12-10", () => 3)).runOutDate).toBe("2026-12-15");
    expect(plan(days("2026-12-10", (d) => (d === 5 ? 10 : 0))).runOutDate).toBe("2026-12-15");
    // First moved Fri 20 Nov: 20 days, so some weekdays were seen only twice.
    expect(plan(days("2026-12-10", weekend, "2026-11-20")).runOutDate).toBe("2026-12-15");
    // 21 days sees every weekday three times: the pattern is read.
    expect(plan(days("2026-12-10", weekend, "2026-11-19")).runOutDate).toBe("2026-12-12");
  });

  it("weeks past the first use exactly the card's pace: 7n more days of cover is n weeks later", () => {
    const d = days("2026-12-10", weekend);
    expect(order({ now, timeZone: IST, runwayDays: 5 + 70, days30: d }).runOutDate).toBe("2027-02-20");
  });

  it("days the shelf closed empty are not read: a weekend bar that ran out one weekend keeps its day (r115 inventory-7)", () => {
    // 4 on Fri and Sat, 2 otherwise; nothing left to sell on Fri 20 and Sat 21 Nov.
    const out = (d: DayBar) => d.date === "2026-11-20" || d.date === "2026-11-21";
    const bar = days("2026-12-10", (d) => (d === 5 || d === 6 ? 4 : 2));
    const sold = bar.map((d) => (out(d) ? { ...d, sold: 0 } : d));
    const day = (days30: DayBar[]) => order({ now, timeZone: IST, runwayDays: 3.1, days30 }).runOutDate;
    expect(day(bar)).toBe("2026-12-12");
    // Read as zero demand, the weekend looks like any other day and the order would be planned a day late.
    expect(day(sold)).toBe("2026-12-13");
    expect(day(sold.map((d) => ({ ...d, closing: out(d) ? 0 : 5 })))).toBe("2026-12-12");
  });

  it("a flat pace booked in whole units is the flat walk, whatever the pace and the carry", () => {
    for (let pace = 0.3; pace < 4; pace += 0.037)
      for (const carry of [0, 0.4, 0.9]) {
        const ends = lastHouseDays("2026-12-10", 30);
        const booked = days("2026-12-10", () => 0).map((d) => {
          const i = ends.indexOf(d.date);
          return { ...d, sold: Math.floor(pace * (i + 1) + carry) - Math.floor(pace * i + carry) };
        });
        for (const runwayDays of [1.5, 3, 5, 6.2, 11])
          expect(order({ now, timeZone: IST, runwayDays, days30: booked }).runOutDate).toBe(order({ now, timeZone: IST, runwayDays }).runOutDate);
      }
  });

  it("a weekday whose voids outweigh its sales uses nothing, it never adds stock back", () => {
    const d = days("2026-12-10", (dow) => (dow === 0 ? -50 : dow === 1 ? 30 : 5));
    // Weights: Mon 30 of 55, the other five 5 each, Sun 0. 5 days = Thu 0.32 + Fri + Sat 1.27 + Sun 0 + Mon 3.82.
    expect(order({ now, timeZone: IST, runwayDays: 5, days30: d }).runOutDate).toBe("2026-12-14");
  });
});

describe("figures() reads the house's stated terms, never providers.lead_time_days", () => {
  function svc(answers: Record<string, { data: unknown; error: unknown }>) {
    const reads: Array<{ table: string; select?: string; eq: Array<[string, unknown]> }> = [];
    const client = {
      from: (table: string) => {
        const r = { table, eq: [] as Array<[string, unknown]>, select: undefined as string | undefined };
        reads.push(r);
        const q: Record<string, unknown> = {};
        const done = () => Promise.resolve(answers[table] ?? { data: null, error: null });
        Object.assign(q, {
          select: (s: string) => ((r.select = s), q),
          eq: (c: string, v: unknown) => (r.eq.push([c, v]), q),
          in: () => q,
          gte: () => q,
          is: () => q,
          not: () => q,
          order: () => q,
          limit: () => q,
          range: () => done(),
          maybeSingle: () => done(),
          then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => done().then(res, rej),
        });
        return q;
      },
    };
    return { s: new ItemFiguresService({ supabase: client } as unknown as DatabaseService), reads };
  }
  const base = {
    restaurant_inventory: { data: { id: "i1", kind: "food", provider_id: "p1" }, error: null },
    restaurants: { data: { timezone: IST }, error: null },
    inventory_analytics: { data: { days_of_cover: 4, velocity_per_day: 2 }, error: null },
    providers: { data: { name: "Metro", lead_time_days: 7 }, error: null },
  };

  it("uses the terms of THIS house and vendor; the providers default of 7 is never a term", async () => {
    const { s, reads } = svc({ ...base, restaurant_vendor_terms: { data: null, error: null } });
    const f = (await s.figures("r1", "i1", "staff", new Date("2026-12-07T09:00:00Z"))) as { orderBy: { said: string; basis: string } };
    expect(f.orderBy.basis).toBe("none");
    expect(f.orderBy.said).toBe("When to order is not said: Metro's delivery days and lead time are not recorded.");
    const t = reads.find((r) => r.table === "restaurant_vendor_terms");
    expect(t?.eq).toEqual([
      ["restaurant_id", "r1"],
      ["provider_id", "p1"],
    ]);
    expect(reads.find((r) => r.table === "providers")?.select).toBe("name");
    expect(JSON.stringify(f.orderBy)).not.toMatch(/minimum|amount|price/i);
  });

  it("a stated lead gives an order-by day", async () => {
    const { s } = svc({ ...base, restaurant_vendor_terms: { data: { delivery_weekdays: null, order_cutoff_time: null, order_cutoff_offset_days: null, lead_time_days: 2 }, error: null } });
    const f = (await s.figures("r1", "i1", "staff", new Date("2026-12-07T09:00:00Z"))) as { orderBy: { orderBy: string } };
    expect(f.orderBy.orderBy).toBe("2026-12-09");
  });

  const LEAD2 = { data: { delivery_weekdays: null, order_cutoff_time: null, order_cutoff_offset_days: null, lead_time_days: 2 }, error: null };

  it("walks the good's own ledger: a weekend bar's order-by day comes forward, house and good scoped", async () => {
    // 20 units a weekend night, 2 otherwise, as ledger rows (a sale is negative).
    const sales = days("2026-12-10", (d) => 2 * weekend(d)).map((d) => ({ transaction_type: "sale", quantity_change: -d.sold, transaction_date: `${d.date}T18:00:00Z`, created_at: null }));
    const at = new Date("2026-12-10T09:00:00Z");
    const run = async (rows: unknown) => {
      const { s, reads } = svc({ ...base, inventory_analytics: { data: { days_of_cover: 5, velocity_per_day: 2 }, error: null }, inventory_transactions: { data: rows, error: null }, restaurant_vendor_terms: LEAD2 });
      const f = (await s.figures("r1", "i1", "staff", at)) as { orderBy: { orderBy: string; runOutDate: string } };
      return { o: f.orderBy, reads };
    };
    expect((await run([])).o).toMatchObject({ runOutDate: "2026-12-15", orderBy: "2026-12-13" });
    const { o, reads } = await run(sales);
    expect(o).toMatchObject({ runOutDate: "2026-12-12", orderBy: "2026-12-10" });
    const ledger = reads.find((r) => r.select === "quantity_change, transaction_type, transaction_date, created_at, stock_type");
    expect(ledger?.eq).toEqual([["restaurant_id", "r1"], ["inventory_id", "i1"]]);
  });

  it("rolls the closing stock back from the good's own live stock: days it was empty do not bring the day forward", async () => {
    // 4 on Fri and Sat, 2 otherwise, out of stock Fri 20 and Sat 21 Nov, restocked with 60 on the Sunday.
    const out = (date: string) => date === "2026-11-20" || date === "2026-11-21";
    const row = (type: string, q: number, date: string) => ({ transaction_type: type, quantity_change: q, transaction_date: `${date}T12:00:00Z`, created_at: null, stock_type: "live" });
    const sold = days("2026-12-10", (d) => (d === 5 || d === 6 ? 4 : 2)).filter((d) => !out(d.date) && d.date < "2026-12-10");
    const rows = [...sold.map((d) => row("sale", -d.sold, d.date)), row("purchase", 60, "2026-11-22")];
    const left = 60 - sold.filter((d) => d.date > "2026-11-21").reduce((n, d) => n + d.sold, 0);
    const run = async (stock_live: number | null) => {
      const { s, reads } = svc({ ...base, restaurant_inventory: { data: { id: "i1", kind: "food", provider_id: "p1", stock_live }, error: null }, inventory_analytics: { data: { days_of_cover: 3.1, velocity_per_day: 2 }, error: null }, inventory_transactions: { data: rows, error: null }, restaurant_vendor_terms: LEAD2 });
      const f = (await s.figures("r1", "i1", "staff", new Date("2026-12-10T09:00:00Z"))) as { orderBy: { runOutDate: string } };
      expect(reads.find((r) => r.select === "provider_id, stock_live")?.eq).toEqual([["id", "i1"], ["restaurant_id", "r1"]]);
      return f.orderBy.runOutDate;
    };
    expect(await run(left)).toBe("2026-12-12");
    expect(await run(null)).toBe("2026-12-13");
  });

  it("a ledger that cannot be read is said, never walked flat", async () => {
    const { s } = svc({ ...base, inventory_transactions: { data: null, error: { message: "down" } }, restaurant_vendor_terms: LEAD2 });
    const f = (await s.figures("r1", "i1", "staff", new Date("2026-12-07T09:00:00Z"))) as { orderBy: { readable: boolean; said: string } };
    expect(f.orderBy).toEqual({ readable: false, said: "When to order could not be worked out: the good's daily sales could not be read (down)." });
  });

  it("an unset zone refuses the order-by only; the other figures still answer", async () => {
    const { s } = svc({ ...base, restaurants: { data: { timezone: null }, error: null } });
    const f = (await s.figures("r1", "i1", "staff", new Date("2026-12-07T09:00:00Z"))) as { orderBy: { readable: boolean; said: string }; waste: unknown };
    expect(f.orderBy.readable).toBe(false);
    expect(f.orderBy.said).toMatch(/no time zone set/);
    expect(f.waste).toBeDefined();
  });
});
