/**
 * Remind me if silent (r112 mail-gap g3), set at send. The due time is read on
 * the house's clock from the day the letter LEAVES; the queue reuses the
 * by-table stub of house-letters.send-at.spec.ts. The read is pinned in
 * conversations/mail.reminders.spec.ts.
 */
import { BadRequestException, ConflictException } from "@nestjs/common";
import { HouseLettersService } from "./house-letters.service";
import { HouseSenderService, GMAIL_SEND_SCOPE } from "./house-sender.service";
import { houseClockRemind } from "./remind-if-silent";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const PROVIDER = "cccccccc-0000-4000-8000-cccccccccccc";
const PERSON = "dddddddd-0000-4000-8000-dddddddddddd";
const BERLIN = "Europe/Berlin";
const NY = "America/New_York";

describe("when a reminder is due, on the house's clock", () => {
  it("in 2 days 09:00 crosses New York's 2026-11-01 fall-back as 09:00 EST, not EDT", () => {
    // Friday 2026-10-30 14:00 EDT; Sunday 09:00 is after the 02:00 fall-back: -05:00.
    const out = houseClockRemind("in_2_days_0900", Date.parse("2026-10-30T18:00:00Z"), NY);
    expect(out).toEqual({ choice: "in_2_days_0900", due_at: "2026-11-01T14:00:00.000Z", local: "2026-11-01 09:00", zone: NY });
  });

  it("in a week and Monday are 09:00 too; Monday is never the day it leaves", () => {
    const fri = Date.parse("2026-10-30T18:00:00Z");
    expect(houseClockRemind("in_a_week_0900", fri, NY).due_at).toBe("2026-11-06T14:00:00.000Z");
    expect(houseClockRemind("monday_0900", fri, NY).local).toBe("2026-11-02 09:00");
    const mon = Date.parse("2026-11-02T12:00:00Z");
    expect(houseClockRemind("monday_0900", mon, NY).local).toBe("2026-11-09 09:00");
  });

  it("the day is the house's day, not UTC's", () => {
    // 23:30Z Saturday is already Sunday 00:30 in Berlin: two days on is Tuesday.
    expect(houseClockRemind("in_2_days_0900", Date.parse("2027-03-27T23:30:00Z"), BERLIN).local).toBe("2027-03-30 09:00");
  });
});

// ── queue ────────────────────────────────────────────────────────────────────

function stub(rows: Record<string, unknown[]>) {
  const inserts: Record<string, any>[] = [];
  const chain = (data: unknown[]) => {
    const self: any = {};
    for (const m of ["select", "eq", "in", "is", "or", "lte", "gte", "order", "limit", "update"]) self[m] = () => self;
    self.insert = (body: Record<string, any>) => (inserts.push(body), self);
    self.single = () => Promise.resolve({ data: { id: "letter-1" }, error: null });
    self.maybeSingle = () => Promise.resolve({ data: data[0] ?? null, error: null });
    self.then = (res: any) => Promise.resolve({ data, error: null }).then(res);
    return self;
  };
  return { db: { client: { from: (t: string) => chain(rows[t] ?? []) } } as any, inserts };
}

const BOOK = {
  providers: [{ id: PROVIDER, name: "Fikri", contact_email: "fikri@fikritarim.com", primary_contact: null }],
  provider_contacts: [],
  analytics_insights: [],
  procurement_conversations: [],
  integration_oauth_connections: [
    {
      id: "conn-1",
      user_id: PERSON,
      integration_id: "gmail_send",
      provider: "google",
      account_email: "siparis@lokanta.example",
      scopes: [GMAIL_SEND_SCOPE, "openid"],
      restaurant_id: HOUSE,
      revoked_at: null,
    },
  ],
};

const NOW = Date.parse("2027-03-27T12:00:00Z"); // Saturday, Berlin winter time

function queueWith(opts: { role?: string; restaurant?: Record<string, unknown> | null; extra?: Record<string, unknown> }) {
  const { db, inserts } = stub({
    ...BOOK,
    restaurants: opts.restaurant === null ? [] : [opts.restaurant ?? { timezone: BERLIN, country: "DE" }],
  });
  const sender = new HouseSenderService(db, { get: () => undefined } as any);
  const oauth = { getAccessToken: jest.fn().mockResolvedValue("ya29.token") } as any;
  const redeem = jest.fn(async () => ({ sealId: "seal-1" }));
  const authority = {
    assertMaySend: async () => ({ mode: "send", basis: "manager", grant: null, role: "manager" }),
    witnessGrantUse: async () => undefined,
  };
  const requests = { one: jest.fn(), claim: jest.fn(), unclaim: jest.fn() };
  const svc = new HouseLettersService(db, sender, oauth, authority as any, { redeem } as any, requests as any);
  const run = svc.queue({
    restaurantId: HOUSE,
    userId: PERSON,
    role: opts.role ?? "manager",
    dto: {
      providerId: PROVIDER,
      to: "fikri@fikritarim.com",
      subject: "Order for Monday",
      body: "Two cases, please.",
      remindIfSilent: "in_2_days_0900",
      ...opts.extra,
    } as any,
  });
  return { run, inserts, redeem };
}

describe("queue with Remind me if silent", () => {
  beforeEach(() => jest.spyOn(Date, "now").mockReturnValue(NOW));
  afterEach(() => jest.restoreAllMocks());

  it("is counted from the day the letter leaves, recorded as the setter's, and said", async () => {
    // Leaves Monday 2027-03-29 08:00; two days on is Wednesday 09:00 CEST (07:00Z), not Monday.
    const { run, inserts, redeem } = queueWith({ extra: { sendAt: "monday_0800" } });
    const out = await run;
    expect(inserts[0].email_headers.remind_if_silent).toEqual({
      choice: "in_2_days_0900",
      due_at: "2027-03-31T07:00:00.000Z",
      local: "2027-03-31 09:00",
      zone: BERLIN,
      set_by: PERSON,
    });
    expect(out.remindIfSilent).toEqual(inserts[0].email_headers.remind_if_silent);
    expect(out.says).toContain("If they have not written back by 2027-03-31 09:00 (Europe/Berlin), Mail will remind you.");
    // Not part of the seal: the words are sealed, not the reminder.
    expect(JSON.stringify((redeem.mock.calls[0] as any[])[0].args)).not.toMatch(/remind/i);
  });

  it("a letter that leaves now counts from today", async () => {
    const { run, inserts } = queueWith({});
    await run;
    expect(inserts[0].email_headers.remind_if_silent.local).toBe("2027-03-29 09:00");
  });

  it("a letter with no reminder records none", async () => {
    const { run, inserts } = queueWith({ extra: { remindIfSilent: undefined } });
    const out = await run;
    expect(inserts[0].email_headers).not.toHaveProperty("remind_if_silent");
    expect(out.remindIfSilent).toBeNull();
    expect(out.says).not.toMatch(/remind you/);
  });

  it("a staff member is refused in words, and nothing is queued", async () => {
    const { run, inserts, redeem } = queueWith({ role: "staff" });
    await expect(run).rejects.toBeInstanceOf(BadRequestException);
    await expect(run).rejects.toThrow(/owner or a manager can ask to be reminded/);
    expect(inserts).toHaveLength(0);
    expect(redeem).not.toHaveBeenCalled();
  });

  it("a house with no zone is a 409, never read as UTC", async () => {
    const { run, inserts } = queueWith({ restaurant: { timezone: null, country: "US" } });
    await expect(run).rejects.toBeInstanceOf(ConflictException);
    await expect(run).rejects.toThrow(/reminder cannot be set on the house's clock/);
    expect(inserts).toHaveLength(0);
  });
});
