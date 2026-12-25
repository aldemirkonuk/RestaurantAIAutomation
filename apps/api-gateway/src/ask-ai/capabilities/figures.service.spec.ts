import { readPriceMovers } from "../../procurement/documents/price-movers.reader";
import { FiguresService } from "./figures.service";

jest.mock("../../procurement/documents/price-movers.reader", () => ({
  readPriceMovers: jest.fn(),
  serializeMovers: () => ({ papers: 0, notCompared: [], increases: [], decreases: [] }),
}));
const movers = jest.mocked(readPriceMovers);

const HOUSE = "11111111-1111-4111-8111-111111111111";
const owner = { userId: "u1", restaurantId: HOUSE, role: "owner" };

/** Each table answers with its own rows; every filter is recorded. */
function client(tables: Record<string, { data?: any; error?: any }>) {
  const filters: Array<[string, string, unknown]> = [];
  return {
    filters,
    from(table: string) {
      const answer = { data: tables[table]?.data ?? null, error: tables[table]?.error ?? null };
      const q: any = { select: () => q, eq: (c: string, v: unknown) => (filters.push([table, c, v]), q), maybeSingle: async () => answer, then: (ok: any) => Promise.resolve(answer).then(ok) };
      return q;
    },
  };
}
function make(over: { goals?: any; analytics?: any; notifications?: any; schedule?: any; tables?: any } = {}) {
  const db = client({ restaurants: { data: { currency: "EUR", timezone: "Europe/Istanbul" } }, ...(over.tables ?? {}) });
  const parts = {
    goals: { getPosRevenueWindow: jest.fn(over.goals) },
    analytics: { getMenuEngineering: jest.fn(over.analytics), getVendorScorecard: jest.fn(over.analytics) },
    notifications: { getUnreadCount: jest.fn(over.notifications) },
    schedule: { getWeek: jest.fn(over.schedule) },
  };
  const svc = new FiguresService({ getClient: () => db } as any, parts.goals as any, parts.analytics as any, parts.notifications as any, parts.schedule as any);
  jest.spyOn((svc as any).logger, "error").mockImplementation(() => undefined);
  return { svc, db, ...parts };
}
const till = (o: any = {}) => async () => ({ posConnected: true, zoneUnset: false, revenue: 1200.5, checkCount: 40, pricedCheckCount: 40, from: "2026-12-19", to: "2026-12-25", firstCheckDay: "2026-01-01", ...o });

describe("figures", () => {
  it("reads sales for the asker's house, with its currency and the days it covers", async () => {
    const { svc, goals } = make({ goals: till() });
    const a = await svc.answer(owner, "figures.sales", { days: 7, restaurantId: "someone-else" });
    expect(goals.getPosRevenueWindow).toHaveBeenCalledWith(HOUSE, 7);
    expect(a).toMatchObject({ status: "read", headline: { value: 1200.5, unit: "money", currency: "EUR" }, covers: "19 December 2026 to 25 December 2026" });
  });

  it("refuses staff before anything is read", async () => {
    const { svc, goals, analytics } = make({ goals: till() });
    for (const id of ["figures.sales", "figures.vendor_spend"]) expect(await svc.answer({ ...owner, role: "staff" }, id, {})).toMatchObject({ status: "refused", rows: [] });
    expect(goals.getPosRevenueWindow).not.toHaveBeenCalled();
    expect(analytics.getVendorScorecard).not.toHaveBeenCalled();
  });

  it.each([
    ["no till", { posConnected: false, revenue: null }, "not_set_up"],
    ["no time zone", { zoneUnset: true, from: null, to: null, revenue: null }, "not_set_up"],
    ["no checks", { checkCount: 0, revenue: 0 }, "empty"],
    ["checks without totals", { revenue: null, pricedCheckCount: 0 }, "could_not_read"],
  ])("%s is said, never a zero", async (_n, o, status) => {
    const a = await make({ goals: till(o) }).svc.answer(owner, "figures.sales", {});
    expect(a.status).toBe(status);
    expect(a.headline).toBeUndefined();
  });

  it("says when the figure is only a part", async () => {
    const a = await make({ goals: till({ pricedCheckCount: 30 }) }).svc.answer(owner, "figures.sales", {});
    expect(a.line).toMatch(/10 of 40 checks carried no total/);
  });

  it("prints money without a sign when the currency could not be read", async () => {
    const a = await make({ goals: till(), tables: { restaurants: { error: { message: "down" } } } }).svc.answer(owner, "figures.sales", {});
    expect(a.headline).toMatchObject({ currency: null });
  });

  it("a failed read is said, and its cause stays in the log", async () => {
    const { svc } = make({ goals: async () => { throw new Error("relation pos_checks secret detail"); } });
    const a = await svc.answer(owner, "figures.sales", {});
    expect(a).toMatchObject({ status: "could_not_read", rows: [] });
    expect(JSON.stringify(a)).not.toContain("secret detail");
  });

  it("keeps a vendor whose spend is not known out of the list, and says so", async () => {
    const vendors = [{ vendorId: "a", vendorName: "Acme", delivered: 3, spend: 900 }, { vendorId: "b", vendorName: "Bodega", delivered: 1, spend: null }, { vendorId: "c", vendorName: "Never", delivered: 0, spend: 0 }];
    const a = await make({ analytics: async () => ({ vendors }) }).svc.answer(owner, "figures.vendor_spend", {});
    expect(a.rows.map((r) => r.label)).toEqual(["Acme"]);
    expect(a.line).toMatch(/1 vendor is left out/);
  });

  it("slow items leave out what has no figure, rather than calling it zero", async () => {
    const items = [{ name: "Fast", velocityPerDay: 2 }, { name: "Idle", velocityPerDay: 0 }, { name: "Unknown", velocityPerDay: null }];
    const a = await make({ analytics: async () => ({ items }) }).svc.answer(owner, "figures.slow_items", {});
    expect(a.rows.map((r) => r.label)).toEqual(["Idle", "Fast"]);
    expect(a.line).toMatch(/1 drink did not sell.*1 more has no bottle figure/);
  });

  it("reads one day's shifts, names from this house only, and leaves out who called out", async () => {
    const shifts = [
      { member_id: "m1", shift_date: "2026-12-26", start_time: "17:00:00", end_time: "23:00:00", role: "bar", state: "scheduled" },
      { member_id: "m2", shift_date: "2026-12-26", start_time: "09:00:00", end_time: "15:00:00", state: "callout" },
      { member_id: null, shift_date: "2026-12-26", start_time: "10:00:00", end_time: "15:00:00", state: "open" },
      { member_id: "m1", shift_date: "2026-12-25", start_time: "10:00:00", end_time: "15:00:00", state: "scheduled" },
    ];
    const { svc, db, schedule } = make({ schedule: async () => ({ schedule: { status: "published" }, shifts }), tables: { team_members: { data: [{ id: "m1", display_name: "Ana" }] } } });
    const a = await svc.answer(owner, "figures.on_shift", { date: "2026-12-26" });
    expect(schedule.getWeek).toHaveBeenCalledWith("u1", HOUSE, "2026-12-21");
    expect(db.filters).toContainEqual(["team_members", "restaurant_id", HOUSE]);
    expect(a.rows).toEqual([{ label: "Open shift", value: "10:00 to 15:00" }, { label: "Ana", value: "17:00 to 23:00", note: "bar" }]);
    expect(a.line).toBe("1 person on the schedule, 1 open shift, 1 called out.");
  });

  it("does not guess the day for a house with no time zone", async () => {
    const { svc, schedule } = make({ tables: { restaurants: { data: { timezone: null } } } });
    expect(await svc.answer(owner, "figures.on_shift", {})).toMatchObject({ status: "not_set_up" });
    expect(schedule.getWeek).not.toHaveBeenCalled();
  });

  it("does not answer a time it cannot take with its usual window", async () => {
    const { svc, goals } = make({ goals: till() });
    await expect(svc.answer(owner, "figures.sales", { day: "2026-12-24" })).rejects.toThrow("cannot be read for that time");
    await expect(svc.answer(owner, "figures.sales", { days: 0 })).rejects.toThrow("cannot be read for that time");
    expect(goals.getPosRevenueWindow).not.toHaveBeenCalled();
  });

  it("reads price changes over the month that was said", async () => {
    movers.mockResolvedValue({} as never);
    const a = await make().svc.answer(owner, "figures.price_changes", { month: "2026-10" });
    expect(movers.mock.calls[0].slice(1)).toEqual([HOUSE, "2026-10-01", "2026-10-31"]);
    expect(a).toMatchObject({ status: "empty", covers: "verified invoices, 1 October 2026 to 31 October 2026" });
  });

  it("does not call a week unpublished when its schedule was not found", async () => {
    const a = await make({ schedule: async () => ({ schedule: null, shifts: [] }) }).svc.answer(owner, "figures.on_shift", { date: "2026-12-26" });
    expect(a.line).toBe("No shift is on the schedule for this day. No published schedule was found for this week.");
  });

  it("knows no figure outside the catalogue", async () => {
    const { svc } = make();
    for (const id of ["figures.payroll", "view.team", "read.orders.open"]) await expect(svc.answer(owner, id, {})).rejects.toThrow("no such figure");
  });
});
