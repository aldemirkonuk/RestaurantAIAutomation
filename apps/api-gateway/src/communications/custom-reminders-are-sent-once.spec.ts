/**
 * A custom reminder is claimed before it is sent, so a failed advance or a
 * second instance can never mail it again; its next time steps from the
 * scheduled time. The daily summary counts the orders that really wait.
 */
import {
  ScheduledTasksService,
  computeNextFireAt,
} from "./scheduled-tasks.service";

const DUE = "2026-05-11T09:00:00+00:00";

function build(claim: { data: any[] | null; error: any }) {
  const updates: Array<{ row: any; eqs: Record<string, unknown> }> = [];
  const inserts: any[] = [];
  const reminder = {
    id: "r1",
    title: "Call the vendor",
    is_recurring: true,
    schedule_cron: "0 9 * * *",
    next_fire_at: DUE,
    recipient_emails: ["m@house.example"],
    created_by: "u1",
  };
  const client = {
    from: (table: string) => {
      const eqs: Record<string, unknown> = {};
      let row: any = null;
      const b: any = {};
      for (const m of ["select", "lte", "order", "limit"]) b[m] = () => b;
      b.eq = (c: string, v: unknown) => ((eqs[c] = v), b);
      b.update = (r: any) => ((row = r), updates.push({ row: r, eqs }), b);
      b.insert = async (r: any) => (inserts.push(r), { data: null, error: null });
      b.then = (ok: any) =>
        ok(row ? claim : { data: table === "custom_reminders" ? [reminder] : [], error: null });
      return b;
    },
  };
  const sendCustomReminder = jest.fn(async (_p: any) => ({ success: true }));
  const service = new ScheduledTasksService(
    { get: () => undefined } as any,
    {} as any,
    { getClient: () => client, supabase: client } as any,
    { sendCustomReminder } as any,
    {} as any,
    {
      runPerTenant: async (_j: string, fn: any) =>
        fn({ id: "rest-1", name: "House", isLegacyDefault: false }),
    } as any,
  );
  for (const m of ["log", "warn", "error"])
    jest.spyOn((service as any).logger, m).mockImplementation(() => undefined);
  return { service, updates, inserts, sendCustomReminder };
}

describe("custom reminders go out once", () => {
  beforeEach(() =>
    jest.useFakeTimers({ now: new Date("2026-05-11T09:15:00Z"), doNotFake: ["nextTick", "setImmediate"] }),
  );
  afterEach(() => jest.useRealTimers());

  it("claims this house's reminder at the time it was read, then sends it", async () => {
    const { service, updates, inserts, sendCustomReminder } = build({
      data: [{ id: "r1" }],
      error: null,
    });
    await service.processCustomReminders();
    expect(sendCustomReminder).toHaveBeenCalledTimes(1);
    expect(inserts).toHaveLength(1);
    expect(updates).toHaveLength(1);
    expect(updates[0].eqs).toMatchObject({
      id: "r1",
      restaurant_id: "rest-1",
      is_active: true,
      next_fire_at: DUE,
    });
    // 09:00 the next day, not 09:15.
    expect(updates[0].row.next_fire_at).toBe("2026-05-12T09:00:00.000Z");
  });

  it.each([
    ["the claim write fails", { data: null, error: { message: "fetch failed" } }],
    ["another run took it", { data: [], error: null }],
  ])("sends nothing when %s", async (_why, claim) => {
    const { service, inserts, sendCustomReminder } = build(claim);
    await service.processCustomReminders();
    expect(sendCustomReminder).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it("a monthly reminder on the 31st lands on each month's last day and returns to the 31st", () => {
    const feb = computeNextFireAt("0 9 31 * *", new Date("2026-01-31T09:00:00Z"));
    expect(feb.toISOString()).toBe("2026-02-28T09:00:00.000Z");
    expect(computeNextFireAt("0 9 31 * *", feb).toISOString()).toBe(
      "2026-03-31T09:00:00.000Z",
    );
  });
});

describe("the daily summary's pending orders", () => {
  const summary = (answer: { count: number | null; error: any }) => {
    let statuses: string[] = [];
    const b: any = {
      select: () => b,
      eq: () => b,
      in: async (_c: string, v: string[]) => ((statuses = v), answer),
    };
    const service = new ScheduledTasksService(
      { get: () => undefined } as any,
      {} as any,
      { getLowStockItems: async () => [], getClient: () => ({ from: () => b }) } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return (service as any)
      .getDailySummaryData("rest-1")
      .then((out: any) => ({ out, statuses }));
  };

  it("asks for the statuses orders really carry while they wait", async () => {
    const { out, statuses } = await summary({ count: 3, error: null });
    expect(statuses).toEqual(["PENDING", "APPROVAL_NEEDED"]);
    expect(out.pendingOrders).toBe(3);
  });

  it("throws when they cannot be counted, never a zero", async () => {
    await expect(
      summary({ count: null, error: { message: "down" } }),
    ).rejects.toThrow(/could not be counted/);
  });
});
