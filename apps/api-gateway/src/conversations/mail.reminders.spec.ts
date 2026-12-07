/**
 * The caller's "Remind me if silent" letters (r112 mail-gap g3): read and
 * dropped, on a small filtering fake of procurement_conversations.
 */
import { NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { dropReminder, myReminders } from "./mail.reminders";
import { MailService } from "./mail.service";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const OTHER_HOUSE = "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb";
const PROVIDER = "cccccccc-0000-4000-8000-cccccccccccc";
const PERSON = "dddddddd-0000-4000-8000-dddddddddddd";
const SOMEONE = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
const BERLIN = "Europe/Berlin";

const path = (row: any, col: string) =>
  col.split(/->>?/).reduce((v: any, k) => (v == null ? undefined : v[k]), row);

function book(rows: Record<string, any>[], fail: string | null = null) {
  const updates: { body: any; where: [string, unknown][] }[] = [];
  const from = () => {
    const where: [string, string, unknown][] = [];
    let lim = Infinity;
    const ord: { col: string; asc: boolean }[] = [];
    let off = 0;
    let upd: any = null;
    const run = () => {
      let out = rows.filter((r) =>
        where.every(([op, c, v]) =>
          op === "eq"
            ? path(r, c) === v
            : op === "in"
              ? (v as unknown[]).includes(path(r, c))
              : op === "ilike"
                ? String(path(r, c) ?? "").toLowerCase() === String(v).replace(/\\(.)/g, "$1").toLowerCase()
                : String(path(r, c) ?? "") > String(v),
        ),
      );
      out = [...out].sort((a, b) => {
        for (const { col, asc } of ord) {
          const x = String(path(a, col));
          const y = String(path(b, col));
          if (x !== y) return (x < y ? -1 : 1) * (asc ? 1 : -1);
        }
        return 0;
      });
      return out.slice(off, off + lim);
    };
    const self: any = {
      select: () => self,
      eq: (c: string, v: unknown) => (where.push(["eq", c, v]), self),
      in: (c: string, v: unknown[]) => (where.push(["in", c, v]), self),
      gt: (c: string, v: unknown) => (where.push(["gt", c, v]), self),
      ilike: (c: string, v: unknown) => (where.push(["ilike", c, v]), self),
      order: (col: string, o: { ascending: boolean }) => (ord.push({ col, asc: o.ascending }), self),
      limit: (n: number) => ((lim = n), self),
      range: (a: number, b: number) => ((off = a), (lim = b - a + 1), self),
      update: (body: any) => ((upd = body), self),
      maybeSingle: () => Promise.resolve(fail ? { data: null, error: { message: fail } } : { data: run()[0] ?? null, error: null }),
      then: (ok: any) => {
        if (fail) return Promise.resolve({ data: null, error: { message: fail } }).then(ok);
        if (upd) {
          updates.push({ body: upd, where: where.map(([, c, v]) => [c, v]) });
          return Promise.resolve({ data: null, error: null }).then(ok);
        }
        return Promise.resolve({ data: run(), error: null }).then(ok);
      },
    };
    return self;
  };
  return { db: { from }, updates };
}

const SENT = "2027-04-01T09:00:00+00:00";
const remindOf = (over: Record<string, unknown> = {}) => ({
  choice: "in_2_days_0900",
  due_at: "2027-04-03T07:00:00.000Z",
  local: "2027-04-03 09:00",
  zone: BERLIN,
  set_by: PERSON,
  ...over,
});
const letter = (id: string, over: Record<string, any> = {}, headers: Record<string, any> = {}) => ({
  id,
  restaurant_id: HOUSE,
  provider_id: PROVIDER,
  kind: "vendor",
  from_address: "fikri@fikritarim.com",
  direction: "outbound",
  status: "SENT",
  sent_at: SENT,
  received_at: null,
  email_headers: { subject: "Order", remind_if_silent: remindOf(), ...headers },
  ...over,
});
const inbound = (id: string, received_at: string, over: Record<string, any> = {}, headers: Record<string, any> = {}) => ({
  id,
  restaurant_id: HOUSE,
  provider_id: PROVIDER,
  kind: "vendor",
  from_address: "fikri@fikritarim.com",
  direction: "inbound",
  status: "DELIVERED",
  sent_at: null,
  received_at,
  email_headers: { from: "Fikri <fikri@fikritarim.com>", ...headers },
  ...over,
});
const AFTER_DUE = Date.parse("2027-04-03T08:00:00Z");

describe("the caller's reminders", () => {
  it("a silent letter is listed for its setter, due once its time has passed", async () => {
    const { db } = book([letter("L1")]);
    expect(await myReminders(db, HOUSE, PERSON, AFTER_DUE)).toEqual([
      {
        letterId: "L1",
        with: `vendor:${PROVIDER}`,
        subject: "Order",
        sentAt: SENT,
        dueAt: "2027-04-03T07:00:00.000Z",
        local: "2027-04-03 09:00",
        zone: BERLIN,
        due: true,
      },
    ]);
    expect((await myReminders(db, HOUSE, PERSON, Date.parse("2027-04-03T06:59:59Z")))[0].due).toBe(false);
  });

  it("ends when the person writes in after it left, not before", async () => {
    expect(await myReminders(book([letter("L1"), inbound("I1", "2027-04-02T10:00:00+00:00")]).db, HOUSE, PERSON, AFTER_DUE)).toEqual([]);
    const before = await myReminders(book([letter("L1"), inbound("I0", "2027-03-31T10:00:00+00:00")]).db, HOUSE, PERSON, AFTER_DUE);
    expect(before.map((r) => r.letterId)).toEqual(["L1"]);
  });

  it("an auto-reply or a bounce is not the person writing back", async () => {
    const rows = [
      letter("L1"),
      inbound("I1", "2027-04-01T09:01:00+00:00", {}, { transport: { autoSubmitted: "true" } }),
      inbound("I2", "2027-04-01T09:02:00+00:00", {}, { from: "Mail Delivery <MAILER-DAEMON@googlemail.com>" }),
    ];
    expect((await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).map((r) => r.letterId)).toEqual(["L1"]);
  });

  it("a letter that did not arrive, or never left, has no reminder to show", async () => {
    const rows = [
      letter("L1", {}, { delivery: { state: "did_not_arrive" } }),
      letter("L2", { status: "CANCELLED", sent_at: null }),
      letter("L3", { status: "FAILED", sent_at: null }),
    ];
    expect(await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).toEqual([]);
  });

  it("is the setter's alone, and this house's alone", async () => {
    const rows = [letter("L1", {}, { remind_if_silent: remindOf({ set_by: SOMEONE }) }), letter("L2", { restaurant_id: OTHER_HOUSE })];
    expect(await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).toEqual([]);
  });

  it("a guest is matched by kind and address; another guest writing does not end it", async () => {
    const guest = { provider_id: null, kind: "guest", from_address: "ayse@example.com" };
    const rows = [
      letter("L1", guest),
      inbound("I1", "2027-04-02T10:00:00+00:00", { ...guest, from_address: "mehmet@example.com" }),
    ];
    const out = await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE);
    expect(out.map((r) => r.with)).toEqual(["guest:ayse@example.com"]);
    rows.push(inbound("I2", "2027-04-02T11:00:00+00:00", guest));
    expect(await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).toEqual([]);
  });

  it("answered reminders do not use up the cap: sixty answered ones, oldest due, do not hide a silent one", async () => {
    const rows: Record<string, any>[] = [];
    for (let i = 0; i < 60; i++) {
      const p = `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
      const due = `2027-03-${String((i % 28) + 1).padStart(2, "0")}T07:00:00.000Z`;
      rows.push(letter(`A${i}`, { provider_id: p }, { remind_if_silent: remindOf({ due_at: due }) }));
      rows.push(inbound(`R${i}`, "2027-04-02T10:00:00+00:00", { provider_id: p }));
    }
    rows.push(letter("SILENT", {}, { remind_if_silent: remindOf({ due_at: "2027-04-03T07:00:00.000Z" }) }));
    expect((await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).map((r) => r.letterId)).toEqual(["SILENT"]);
  });

  it("a reply whose From differs only in case still ends it; an underscore is not a wildcard", async () => {
    const guest = { provider_id: null, kind: "guest", from_address: "ayse_k@example.com" };
    const rows = [letter("L1", guest), inbound("I1", "2027-04-02T10:00:00+00:00", { ...guest, from_address: "Ayse_K@Example.com" })];
    expect(await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).toEqual([]);
    const other = [letter("L1", guest), inbound("I1", "2027-04-02T10:00:00+00:00", { ...guest, from_address: "ayseXk@example.com" })];
    expect((await myReminders(book(other).db, HOUSE, PERSON, AFTER_DUE)).map((r) => r.letterId)).toEqual(["L1"]);
  });

  it("a backlog too deep to look through says so instead of returning nothing", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => {
      const p = `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
      return [letter(`A${i}`, { provider_id: p }), inbound(`R${i}`, "2027-04-02T10:00:00+00:00", { provider_id: p })];
    }).flat();
    await expect(myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).rejects.toThrow(/too many answered/);
  });

  it("oldest due first", async () => {
    const rows = [
      letter("L1", {}, { remind_if_silent: remindOf({ due_at: "2027-04-05T07:00:00.000Z" }) }),
      letter("L2", {}, { remind_if_silent: remindOf({ due_at: "2027-04-03T07:00:00.000Z" }) }),
    ];
    expect((await myReminders(book(rows).db, HOUSE, PERSON, AFTER_DUE)).map((r) => r.letterId)).toEqual(["L2", "L1"]);
  });
});

describe("dropping a reminder", () => {
  it("only its setter can; the rest of the letter's headers stay", async () => {
    const id = "f0000000-0000-4000-8000-000000000001";
    const { db, updates } = book([letter(id, {}, { delivery: { state: "arrived" } })]);
    expect(await dropReminder(db, HOUSE, SOMEONE, id)).toBe(false);
    expect(updates).toHaveLength(0);
    expect(await dropReminder(db, HOUSE, PERSON, id)).toBe(true);
    expect(updates[0].body).toEqual({ email_headers: { subject: "Order", delivery: { state: "arrived" } } });
    expect(updates[0].where).toEqual([["id", id], ["restaurant_id", HOUSE]]);
  });
});

describe("GET and DELETE /mail/reminders", () => {
  const svc = (db: any) => new MailService({ supabase: db } as any, { get: () => undefined } as any);

  it("a staff member has none, and nothing is read", async () => {
    const from = jest.fn();
    expect(await svc({ from }).reminders(HOUSE, "staff", PERSON)).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it("a failed read is a 503, never 'no reminders'", async () => {
    await expect(svc(book([], "boom").db).reminders(HOUSE, "owner", PERSON)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("another person's reminder is a 404 that says nothing about it", async () => {
    const id = "f0000000-0000-4000-8000-000000000001";
    await expect(svc(book([letter(id)]).db).dropReminder(HOUSE, "manager", SOMEONE, id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc(book([letter(id)]).db).dropReminder(HOUSE, "manager", PERSON, "not-a-uuid")).rejects.toBeInstanceOf(NotFoundException);
    expect(await svc(book([letter(id)]).db).dropReminder(HOUSE, "manager", PERSON, id)).toEqual({ letterId: id, dropped: true });
  });
});
