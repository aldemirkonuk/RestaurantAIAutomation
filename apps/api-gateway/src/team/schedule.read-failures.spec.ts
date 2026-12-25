import {
  ConflictException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ScheduleService } from "./schedule.service";
import { TeamService } from "./team.service";
import { asDatabaseService, makeStubDb, StubDb } from "./testing/supabase-stub";

/**
 * A FAILED READ IS NOT AN EMPTY WEEK.
 *
 * `scripts/check_read_errors_not_swallowed.py` caught four reads this branch
 * introduced that destructured only `data`. supabase-js RESOLVES with
 * `{ data, error }` rather than throwing, so on failure `data` came back
 * `undefined` and every one of them read as a legitimate empty result.
 *
 * Two of the four armed a guard against a DESTRUCTIVE action, which is what
 * makes them worth a spec of their own rather than a baseline row:
 *
 *   copyWeek  — `existing` counts the shifts already in the target week. A
 *               failed read gave `inTheWay === 0`, the "this week already has
 *               N shift(s); copying replaces the whole week" ConflictException
 *               did NOT throw, and the copy proceeded to delete and overwrite a
 *               week the manager was never warned about.
 *   publish   — `receiptRows` counts read receipts about to be cleared. A
 *               failed read gave `receiptsAtRisk === 0`, the "nobody will be
 *               recorded as having seen it" ConflictException did not throw,
 *               and the receipts were destroyed silently.
 *
 * A fifth, `src` in copyWeek, was pre-existing baseline debt in the same method
 * and is fixed alongside them: a failed source read returned `{ copied: 0 }`,
 * which reports a SUCCESSFUL copy of nothing for a week that may be full.
 *
 * Each test below forces exactly one query to fail and asserts the operation
 * REFUSES. The control at the end asserts the guards still fire normally, so a
 * blanket "throw on everything" could not pass this file.
 */

const RID = "restaurant-1";
const MANAGER = "user-manager";
const FROM = "2026-09-07"; // a Monday
const TO = "2026-09-14";

function seed(errors: Record<string, { message: string }> = {}): StubDb {
  return makeStubDb(
    {
      user_restaurant_access: [
        {
          id: "a2",
          user_id: MANAGER,
          restaurant_id: RID,
          role: "manager",
          is_active: true,
        },
      ],
      users: [
        {
          user_id: MANAGER,
          restaurant_id: RID,
          role: "manager",
          email: "moe@example.test",
        },
      ],
      team_members: [
        {
          id: "m1",
          restaurant_id: RID,
          user_id: null,
          display_name: "Someone",
          hourly_wage: 20,
        },
      ],
      team_settings: [
        {
          restaurant_id: RID,
          labor_tracking_enabled: true,
          wage_visible: true,
          labor_target_pct: 30,
        },
      ],
      schedules: [
        { id: "s-from", restaurant_id: RID, week_start: FROM, status: "draft" },
        { id: "s-to", restaurant_id: RID, week_start: TO, status: "published" },
      ],
      shifts: [
        {
          id: "sh-1",
          restaurant_id: RID,
          schedule_id: "s-from",
          member_id: "m1",
          shift_date: FROM,
          start_time: "09:00",
          end_time: "17:00",
          role: "server",
          shift_type: "regular",
          state: "scheduled",
        },
        {
          id: "sh-2",
          restaurant_id: RID,
          schedule_id: "s-to",
          member_id: "m1",
          shift_date: TO,
          start_time: "09:00",
          end_time: "17:00",
          role: "server",
          shift_type: "regular",
          state: "scheduled",
        },
      ],
      shift_breaks: [],
      schedule_receipts: [
        { id: "r-1", schedule_id: "s-to", member_id: "m1" },
      ],
      coverage_templates: [],
      notifications: [],
      system_audit_log: [],
    },
    errors,
  );
}

function service(db: StubDb): ScheduleService {
  // Built exactly as schedule.service.spec.ts builds it, so these tests
  // exercise the same object the rest of the suite does.
  const team = new TeamService(asDatabaseService(db));
  const notifications = {
    persistForRestaurant: jest.fn(async () => ({ inserted: 0 })),
  } as any;
  const push = { sendToUsers: jest.fn(async () => undefined) } as any;
  return new ScheduleService(asDatabaseService(db), team, notifications, push);
}

describe("a failed read never reads as an empty week", () => {
  it("copyWeek refuses when the source week cannot be read", async () => {
    // BEFORE: returned { copied: 0 } — a success reply for a copy that did not
    // happen, over a source week that may be full.
    const db = seed({ "shifts:select": { message: "statement timeout" } });
    await expect(
      service(db).copyWeek(MANAGER, RID, {
        fromWeekStart: FROM,
        toWeekStart: TO,
      } as any),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it("publish refuses when the read receipts cannot be counted", async () => {
    // BEFORE: receiptsAtRisk = 0, the "nobody will be recorded as having seen
    // it" guard stayed silent, and r-1 was cleared without anyone being asked.
    const db = seed({
      "schedule_receipts:select": { message: "connection reset" },
    });
    await expect(
      service(db).publish(MANAGER, RID, "s-to", {} as any),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

describe("the control — the guards these reads arm still fire", () => {
  it("copyWeek still raises the ordinary conflict when the target week is not empty", async () => {
    // Without this, a change that simply threw on every path would pass the two
    // tests above while destroying the behaviour they exist to protect.
    const db = seed();
    await expect(
      service(db).copyWeek(MANAGER, RID, {
        fromWeekStart: FROM,
        toWeekStart: TO,
      } as any),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("publish still raises the ordinary conflict when receipts are at risk", async () => {
    const db = seed();
    await expect(
      service(db).publish(MANAGER, RID, "s-to", {} as any),
    ).rejects.toMatchObject({ status: 409 });
  });
});

const STAFF = "user-staff";

/** Sam: a staff member with one shift in the FROM week, and one open shift. */
function withStaff(errors: Record<string, { message: string }> = {}): StubDb {
  const db = seed();
  db.tables.user_restaurant_access.push({
    id: "a3",
    user_id: STAFF,
    restaurant_id: RID,
    role: "staff",
    is_active: true,
  });
  db.tables.team_members.push(
    { id: "m-sam", restaurant_id: RID, user_id: STAFF, display_name: "Sam", hourly_wage: 20 },
    { id: "m-kim", restaurant_id: RID, user_id: "user-kim", display_name: "Kim", hourly_wage: 20 },
  );
  const shift = {
    restaurant_id: RID,
    schedule_id: "s-from",
    shift_date: FROM,
    start_time: "09:00",
    end_time: "17:00",
    role: "server",
  };
  db.tables.shifts.push(
    { ...shift, id: "sh-sam", member_id: "m-sam", state: "scheduled" },
    { ...shift, id: "sh-open", member_id: null, state: "open" },
  );
  Object.assign(db.errors, errors);
  return db;
}

const covers = (db: StubDb) =>
  db.tables.shifts.filter((s) => s.note?.startsWith("Cover for call-out"));

const boom = { message: "statement timeout" };

describe("a week that could not be read is never shown as a week without shifts", () => {
  it.each(["team_members:select", "schedules:select", "shifts:select", "schedule_receipts:select"])(
    "getMyWeek refuses when %s fails",
    async (key) => {
      await expect(
        service(withStaff({ [key]: boom })).getMyWeek(STAFF, RID, FROM),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    },
  );

  it("getMyWeek still answers a person's own shifts, and an honest none", async () => {
    const db = withStaff();
    const week = await service(db).getMyWeek(STAFF, RID, FROM);
    expect(week.mine.map((s: any) => s.id)).toEqual(["sh-sam"]);
    const later = await service(db).getMyWeek(STAFF, RID, "2026-10-05");
    expect(later.mine).toEqual([]);
  });

  it.each(["schedules:select", "schedule_receipts:select", "coverage_templates:select", "team_settings:select"])(
    "getWeek refuses when %s fails",
    async (key) => {
      await expect(
        service(withStaff({ [key]: boom })).getWeek(MANAGER, RID, FROM),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    },
  );

  it("getOrCreateWeek does not make a second week over one it could not read", async () => {
    const db = withStaff({ "schedules:select": boom });
    await expect(
      service(db).getOrCreateWeek(MANAGER, RID, FROM),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(db.opsOn("schedules", "insert")).toEqual([]);
  });

  it("an unreadable membership is a 503, not a refusal or a lesser role", async () => {
    await expect(
      service(withStaff({ "user_restaurant_access:select": boom })).getWeek(MANAGER, RID, FROM),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each(["listCertifications", "listTimeOff"] as const)(
    "TeamService.%s refuses rather than answering an empty list",
    async (method) => {
      const db = withStaff({
        "team_certifications:select": boom,
        "time_off_requests:select": boom,
      });
      await expect(
        new TeamService(asDatabaseService(db))[method](MANAGER, RID),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    },
  );
});

describe("acknowledge — 'seen' is only said when it was recorded", () => {
  it("a failed write is an error, not { acknowledged: true }", async () => {
    const db = withStaff({ "schedule_receipts:upsert": boom });
    await expect(
      service(db).acknowledge(STAFF, RID, "s-from"),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

describe("two presses at once", () => {
  /** Runs `act` between the service's read of the shift and its write. */
  function beforeShiftWrite(db: StubDb, act: () => void): void {
    const from = db.supabase.from;
    db.supabase.from = (table: string) => {
      const chain = from(table);
      if (table === "shifts") {
        const update = chain.update.bind(chain);
        chain.update = (payload: any) => {
          act();
          return update(payload);
        };
      }
      return chain;
    };
  }
  const row = (db: StubDb, id: string) =>
    db.tables.shifts.find((s) => s.id === id)!;

  it("the second person to claim an open shift is told, and does not take it", async () => {
    const db = withStaff();
    beforeShiftWrite(db, () =>
      Object.assign(row(db, "sh-open"), { member_id: "m-kim", state: "covered" }),
    );
    await expect(
      service(db).assignCover(STAFF, RID, "sh-open", { memberId: "m-sam" } as any),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(row(db, "sh-open").member_id).toBe("m-kim");
  });

  it("the control: an open shift is claimed", async () => {
    const db = withStaff();
    await service(db).assignCover(STAFF, RID, "sh-open", { memberId: "m-sam" } as any);
    expect(row(db, "sh-open").member_id).toBe("m-sam");
  });

  it("a second call-out on one shift opens no second cover", async () => {
    const db = withStaff();
    await service(db).reportCallout(MANAGER, RID, "sh-sam", {} as any);
    expect(covers(db)).toHaveLength(1);
    await expect(
      service(db).reportCallout(MANAGER, RID, "sh-sam", {} as any),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(covers(db)).toHaveLength(1);
  });

  it("nor when both presses read the shift before either wrote", async () => {
    const db = withStaff();
    beforeShiftWrite(db, () => {
      row(db, "sh-sam").state = "callout";
    });
    await expect(
      service(db).reportCallout(MANAGER, RID, "sh-sam", {} as any),
    ).rejects.toThrow("changed from another screen");
    expect(covers(db)).toEqual([]);
  });
});

describe("a call-out is only called covered when its cover exists", () => {
  const press = (db: StubDb) =>
    service(db).reportCallout(MANAGER, RID, "sh-sam", {} as any);
  const sam = (db: StubDb) => db.tables.shifts.find((s) => s.id === "sh-sam")!;

  it("a cover that failed to open leaves the shift as it was, and the next press opens it", async () => {
    const db = withStaff({ "shifts:insert": boom });
    await expect(press(db)).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(sam(db).state).toBe("scheduled");
    delete db.errors["shifts:insert"];
    await press(db);
    expect(sam(db).state).toBe("callout");
    expect(covers(db)).toHaveLength(1);
  });

  it("a mark that failed takes its cover back, and the next press reports it", async () => {
    const db = withStaff({ "shifts:update": boom });
    await expect(press(db)).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(sam(db).state).toBe("scheduled");
    expect(covers(db)).toEqual([]);
    delete db.errors["shifts:update"];
    await press(db);
    expect(covers(db)).toHaveLength(1);
  });

  it("says so when the cover could not be taken back", async () => {
    const db = withStaff({ "shifts:update": boom, "shifts:delete": boom });
    await expect(press(db)).rejects.toThrow("needs deleting");
  });

  it("a shift set to call-out by an edit gets its cover on the first press only", async () => {
    const db = withStaff();
    await service(db).updateShift(MANAGER, RID, "sh-sam", { state: "callout" } as any);
    await press(db);
    expect(covers(db)).toHaveLength(1);
    await expect(press(db)).rejects.toBeInstanceOf(ConflictException);
    expect(covers(db)).toHaveLength(1);
  });

  it("a cover already taken by someone still counts", async () => {
    const db = withStaff();
    const { open } = await press(db);
    await service(db).assignCover(MANAGER, RID, open.id, { memberId: "m-kim" } as any);
    await expect(press(db)).rejects.toThrow("its cover shift is on the schedule");
    expect(covers(db)).toHaveLength(1);
  });

  it("two presses that both find no cover leave one", async () => {
    const db = withStaff();
    Object.assign(sam(db), { state: "callout", updated_at: "2026-09-01T00:00:00Z" });
    const from = db.supabase.from;
    db.supabase.from = (table: string) => {
      const chain = from(table);
      const update = chain.update.bind(chain);
      chain.update = (payload: any) => {
        // A new object: the service still holds the row it read.
        const i = db.tables.shifts.indexOf(sam(db));
        db.tables.shifts[i] = { ...sam(db), updated_at: "2026-09-01T00:00:01Z" };
        return update(payload);
      };
      return chain;
    };
    await expect(press(db)).rejects.toBeInstanceOf(ConflictException);
    expect(covers(db)).toEqual([]);
  });
});

describe("a shift or schedule that could not be read is not one that is missing", () => {
  it.each([
    ["reportCallout", "shifts:select", (s: ScheduleService) => s.reportCallout(MANAGER, RID, "sh-sam", {} as any)],
    ["offerCover", "shifts:select", (s: ScheduleService) => s.offerCover(MANAGER, RID, "sh-open", { memberIds: ["m-sam"] } as any)],
    ["assignCover", "shifts:select", (s: ScheduleService) => s.assignCover(MANAGER, RID, "sh-open", { memberId: "m-sam" } as any)],
    ["acknowledge", "schedules:select", (s: ScheduleService) => s.acknowledge(STAFF, RID, "s-from")],
  ] as const)("%s", async (_name, key, act) => {
    await expect(act(service(withStaff({ [key]: boom })))).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});
