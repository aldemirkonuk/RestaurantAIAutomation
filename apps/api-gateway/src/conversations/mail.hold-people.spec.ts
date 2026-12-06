/**
 * r112 mail-fix (mail-gap g2 web): who a thread can be given to, and "Mine".
 *
 * GET /mail/thread/hold/people answers an owner or a manager with this house's
 * active owners and managers as [{userId, name}]. Staff, ended access and
 * another house's managers are never on it, and staff are refused (403).
 *
 * GET /mail/people?mine=1 lists only the people one of whose threads the
 * caller has: the caller's user id goes to list_mail_people as p_held_by, on
 * the list read and on every name-search read. Staff are refused (403).
 * Without mine, p_held_by is not named, so the call is the one it was before.
 */
import { ForbiddenException } from "@nestjs/common";
import { MailHoldersService } from "./mail-holders.service";
import { MailController } from "./mail.controller";
import { MailService } from "./mail.service";

const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const AYSE = "aaaaaaaa-0000-4000-8000-000000000001";
const DENIZ = "aaaaaaaa-0000-4000-8000-000000000002";
const CEM = "aaaaaaaa-0000-4000-8000-000000000003"; // staff
const GONE = "aaaaaaaa-0000-4000-8000-000000000004"; // a manager whose access was ended
const THEIRS = "aaaaaaaa-0000-4000-8000-000000000005"; // a manager of another house

type Row = Record<string, any>;
const tables: Record<string, Row[]> = {
  user_restaurant_access: [
    { user_id: AYSE, restaurant_id: HOUSE, role: "manager", is_active: true },
    { user_id: DENIZ, restaurant_id: HOUSE, role: "owner", is_active: true },
    { user_id: CEM, restaurant_id: HOUSE, role: "staff", is_active: true },
    { user_id: GONE, restaurant_id: HOUSE, role: "manager", is_active: false },
    { user_id: THEIRS, restaurant_id: OTHER, role: "manager", is_active: true },
  ],
  users: [
    { user_id: AYSE, name: "Ayşe", role: "manager", restaurant_id: HOUSE },
    { user_id: DENIZ, name: "Deniz", role: "owner", restaurant_id: null },
    { user_id: CEM, name: "Cem", role: "staff", restaurant_id: HOUSE },
    { user_id: GONE, name: "Gökhan", role: "manager", restaurant_id: HOUSE },
    { user_id: THEIRS, name: "Tarık", role: "manager", restaurant_id: OTHER },
  ],
};
const from = (t: string) => {
  const filters: Array<(r: Row) => boolean> = [];
  const chain: any = {
    select: () => chain,
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), chain),
    in: (k: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[k])), chain),
    then: (res: any, rej: any) =>
      Promise.resolve({ data: (tables[t] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(res, rej),
  };
  return chain;
};
const holders = () => new MailHoldersService({ supabase: { from, rpc: async () => ({ data: [], error: null }) } } as any);

describe("GET /mail/thread/hold/people (r112 mail-fix)", () => {
  it("answers a manager with this house's active owners and managers, by name", async () => {
    const got = await holders().people(HOUSE, AYSE, "manager");
    expect(got).toEqual([
      { userId: AYSE, name: "Ayşe" },
      { userId: DENIZ, name: "Deniz" },
    ]);
  });

  it("staff are refused (403), and a session with no person too", async () => {
    await expect(holders().people(HOUSE, CEM, "staff")).rejects.toBeInstanceOf(ForbiddenException);
    await expect(holders().people(HOUSE, undefined, "owner")).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("another house's manager is never on this house's list", async () => {
    const got = await holders().people(OTHER, THEIRS, "manager");
    expect(got).toEqual([{ userId: THEIRS, name: "Tarık" }]);
    expect((await holders().people(HOUSE, AYSE, "manager")).map((p) => p.userId)).not.toContain(THEIRS);
  });

  it("a manager whose access has ended (valid_until past) or not begun is not offered, though is_active is still true", async () => {
    const ENDED = "aaaaaaaa-0000-4000-8000-000000000006";
    const LATER = "aaaaaaaa-0000-4000-8000-000000000007";
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    tables.user_restaurant_access.push(
      { user_id: ENDED, restaurant_id: HOUSE, role: "manager", is_active: true, valid_until: past },
      { user_id: LATER, restaurant_id: HOUSE, role: "manager", is_active: true, valid_from: future },
    );
    tables.users.push(
      { user_id: ENDED, name: "Ela", role: "manager", restaurant_id: HOUSE },
      { user_id: LATER, name: "Lale", role: "manager", restaurant_id: HOUSE },
    );
    try {
      const ids = (await holders().people(HOUSE, AYSE, "manager")).map((p) => p.userId);
      expect(ids).toEqual([AYSE, DENIZ]);
    } finally {
      tables.user_restaurant_access.splice(-2);
      tables.users.splice(-2);
    }
  });

  it("the controller route passes the token's house, person and role", async () => {
    const svc = { people: jest.fn().mockResolvedValue([]) };
    const c = new MailController({} as any, svc as any);
    await c.holdPeople({ userId: AYSE, restaurantId: HOUSE } as any, "manager");
    expect(svc.people).toHaveBeenCalledWith(HOUSE, AYSE, "manager");
  });
});

describe("GET /mail/people?mine=1 (r112 mail-fix)", () => {
  const page = { people: [], next: null } as any;
  const controller = () => {
    const mail = { listPeople: jest.fn().mockResolvedValue(page) };
    const c = new MailController(mail as any, { onPeople: async (_h: string, _u: string, p: unknown) => p } as any);
    return { c, mail };
  };
  const user = (userId: string) => ({ userId, restaurantId: HOUSE }) as any;

  it("an owner's Mine asks for the people whose threads the owner has", async () => {
    const { c, mail } = controller();
    await c.people(user(DENIZ), "owner", undefined, undefined, undefined, undefined, undefined, undefined, "1");
    expect(mail.listPeople.mock.calls[0][2]).toMatchObject({ heldBy: DENIZ });
  });

  it("without mine, nobody's threads are asked for", async () => {
    const { c, mail } = controller();
    await c.people(user(DENIZ), "owner");
    expect(mail.listPeople.mock.calls[0][2].heldBy).toBeNull();
  });

  it("staff asking for Mine are refused (403), and nothing is read", async () => {
    const { c, mail } = controller();
    expect(() => c.people(user(CEM), "staff", undefined, undefined, undefined, undefined, undefined, undefined, "1")).toThrow(
      ForbiddenException,
    );
    expect(mail.listPeople).not.toHaveBeenCalled();
  });

  it("p_held_by reaches list_mail_people on the list read and on each name-search read", async () => {
    const rpcs: Row[] = [];
    const db = {
      supabase: {
        rpc: (name: string, payload: Row) => {
          rpcs.push({ name, payload });
          const rows = payload.p_query === "j@x.example"
            ? [{ key: "guest:j@x.example", kind: "guest", provider_id: null, name: "j@x.example", last_at: "2027-01-05T10:00:00+00:00", last_line: "Hi", last_direction: "inbound", waiting: false, open_threads: 1, channels: ["email"] }]
            : [];
          const r = { data: rows, error: null };
          const chain: any = new Proxy({}, { get: (_t, m: string) => (m === "then" ? (ok: any) => Promise.resolve(r).then(ok) : () => chain) });
          return chain;
        },
        from: (name: string) => {
          const data = name === "procurement_conversations" ? [{ from_address: "j@x.example", from_header: "Jane Roe <j@x.example>" }] : [];
          const chain: any = new Proxy({}, { get: (_t, m: string) => (m === "then" ? (ok: any) => Promise.resolve({ data, error: null }).then(ok) : () => chain) });
          return chain;
        },
      },
    };
    const svc = new MailService(db as any, { get: () => undefined } as any);
    await svc.listPeople(HOUSE, "owner", { query: "Jane Roe", heldBy: AYSE });
    const people = rpcs.filter((r) => r.name === "list_mail_people");
    expect(people.length).toBeGreaterThanOrEqual(2);
    for (const r of people) expect(r.payload.p_held_by).toBe(AYSE);

    rpcs.length = 0;
    await svc.listPeople(HOUSE, "owner", {});
    expect(rpcs.filter((r) => r.name === "list_mail_people").every((r) => !("p_held_by" in r.payload))).toBe(true);
  });
});
