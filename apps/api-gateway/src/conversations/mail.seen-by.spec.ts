/**
 * r112 mail-gap g2: who in the house has seen a thread. The thread page tells an owner or a manager
 * which of the house's CURRENT owners and managers were shown it, and whether their mark reaches the
 * newest letter a person wrote in. The viewer is left out, staff marks are never shown, a staff
 * viewer gets [], and a departed manager is dropped by live membership. The SQL is proven in
 * supabase/tests/20290406105200_the_house_sees_who_has_seen_a_thread_test.sql; the database here is a
 * recording fake.
 */
import { MailService } from "./mail.service";

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VENDOR = "c0000000-0000-4000-8000-000000000001";
const ME = "e0000000-0000-4000-8000-000000000001";
const AYSE = "e0000000-0000-4000-8000-000000000002";
const MEHMET = "e0000000-0000-4000-8000-000000000003";
const STAFF = "e0000000-0000-4000-8000-000000000004";
const GONE = "e0000000-0000-4000-8000-000000000005";

type Q = { name: string; payload?: any; calls: any[][] };
let queries: Q[] = [];
let fail: string | null = null;

const letters = [
  { id: "L2", provider_id: VENDOR, provider_name: "Fikri", direction: "inbound", channel: "email", message_text: "Price list", status: "DELIVERED", received_at: "2027-01-05 11:00:00+00", created_at: "2027-01-05 11:00:00+00", at: "2027-01-05 11:00:00+00", thread_subject: "Prices", thread_waiting: true },
  { id: "L1", provider_id: VENDOR, provider_name: "Fikri", direction: "inbound", channel: "email", message_text: "Hello", status: "DELIVERED", received_at: "2027-01-05 09:00:00+00", created_at: "2027-01-05 09:00:00+00", at: "2027-01-05 09:00:00+00", thread_subject: "Prices", thread_waiting: true },
];
const marks = [
  { user_id: AYSE, seen_through: "2027-01-05 11:00:00+00", seen_at: "2027-01-06 14:02:00+00" },
  { user_id: MEHMET, seen_through: "2027-01-05 09:00:00+00" },
  { user_id: STAFF, seen_through: "2027-01-05 11:00:00+00" },
  { user_id: GONE, seen_through: "2027-01-05 11:00:00+00" },
  { user_id: ME, seen_through: "2027-01-05 11:00:00+00" },
];
const access = [
  { user_id: ME, role: "owner", is_active: true, valid_from: null, valid_until: null },
  { user_id: AYSE, role: "manager", is_active: true, valid_from: null, valid_until: null },
  { user_id: MEHMET, role: "manager", is_active: true, valid_from: null, valid_until: null },
  { user_id: STAFF, role: "staff", is_active: true, valid_from: null, valid_until: null },
  // Left the house last year: the row is still there, the window is closed.
  { user_id: GONE, role: "manager", is_active: true, valid_from: null, valid_until: "2026-01-01T00:00:00Z" },
];
const users = [
  { user_id: AYSE, name: "Ayşe", email: "ayse@h.test" },
  { user_id: MEHMET, name: "Mehmet", email: "mehmet@h.test" },
];

function answer(q: Q): unknown[] {
  if (q.name === "mail_thread_letters") return letters;
  if (q.name === "mail_thread_seen_by") return marks;
  if (q.name === "user_restaurant_access") return access;
  if (q.name === "users") return users;
  return [];
}
const chain = (q: Q): any =>
  new Proxy({}, {
    get: (_t, m: string) =>
      m === "then"
        ? (ok: (r: unknown) => unknown) =>
            Promise.resolve(
              fail === q.name ? { data: null, error: { message: "boom" } } : { data: answer(q), error: null },
            ).then(ok)
        : (...a: unknown[]) => (q.calls.push([m, ...a]), chain(q)),
  });
const start = (q: Q) => (queries.push(q), chain(q));
const db = {
  supabase: {
    from: (name: string) => start({ name, calls: [] }),
    rpc: (name: string, payload: unknown) => start({ name, payload, calls: [] }),
  },
};
const svc = () => new MailService(db as any, { get: () => undefined } as any);
const open = (role: string, over: Record<string, unknown> = {}) =>
  svc().getThread(HOUSE, role, { key: "gm:v1", with: `vendor:${VENDOR}`, userId: ME, ...over });

beforeEach(() => {
  queries = [];
  fail = null;
});

describe("who in the house has seen a thread", () => {
  it("names the current owners and managers who were shown it, the viewer, staff and the departed left out", async () => {
    const page = await open("owner");
    expect(page.seenBy).toEqual([
      // `at` is when they were shown it (seen_at), never the letter's time (seen_through);
      // a mark without it is named with no time rather than the letter's.
      { name: "Ayşe", at: "2027-01-06 14:02:00+00", current: true },
      { name: "Mehmet", at: null, current: false },
    ]);
    expect(queries.find((q) => q.name === "mail_thread_seen_by")?.payload).toEqual({
      p_restaurant_id: HOUSE,
      p_person_key: `vendor:${VENDOR}`,
      p_thread_key: "gm:v1",
    });
    // Membership is read for this house, owners and managers only.
    expect(queries.find((q) => q.name === "user_restaurant_access")?.calls).toContainEqual(["eq", "restaurant_id", HOUSE]);
  });

  it("a staff viewer gets no one, and no mark is read", async () => {
    const page = await open("staff");
    expect(page.seenBy).toEqual([]);
    expect(queries.some((q) => q.name === "mail_thread_seen_by")).toBe(false);
  });

  it("an older page carries no seen line", async () => {
    const before = Buffer.from(JSON.stringify(["2027-01-06 00:00:00+00", "f0000000-0000-4000-8000-000000000001"])).toString("base64url");
    const page = await open("manager", { before });
    expect(page).not.toHaveProperty("seenBy");
  });

  it.each(["mail_thread_seen_by", "user_restaurant_access", "users"])(
    "a failed read of %s is null (could not be read), never 'no one'",
    async (table) => {
      fail = table;
      expect((await open("owner")).seenBy).toBeNull();
    },
  );

  it("a thread whose newest letters are the house's own counts back to the newest a person wrote", async () => {
    letters.unshift({ ...letters[0], id: "L3", direction: "outbound", received_at: null as any, at: "2027-01-05 12:00:00+00" });
    try {
      const page = await open("owner");
      expect(page.seenBy?.find((s) => s.name === "Ayşe")?.current).toBe(true);
    } finally {
      letters.shift();
    }
  });
});
