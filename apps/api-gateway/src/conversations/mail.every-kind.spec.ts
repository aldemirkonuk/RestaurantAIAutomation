/**
 * The Mail read model reads every kind it files (r77 walk w3 finding 1): a
 * team and a guest person come back with their stored kind, a letter carries
 * who it is from and to, and anyone but the house's owner or a manager reads
 * vendors only. The SQL is proven in supabase/tests/20290406103000_*_test.sql;
 * this proves what the service asks of it. The database is a recording fake.
 */
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { MailService } from "./mail.service";
import { mailKindOf, otherPersonOf } from "./mail.read-rules";

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VENDOR = "c0000000-0000-4000-8000-000000000001";
type Q = { kind: "from" | "rpc"; name: string; payload?: any; calls: any[][] };
type R = { data: unknown; error: { message: string } | null };
let queries: Q[] = [];
let resolve: (q: Q) => R = () => ({ data: [], error: null });
const chain = (q: Q): any =>
  new Proxy({}, {
    get: (_t, m: string) =>
      m === "then"
        ? (ok: (r: R) => unknown) => Promise.resolve(resolve(q)).then(ok)
        : (...a: unknown[]) => (q.calls.push([m, ...a]), chain(q)),
  });
const start = (q: Q) => (queries.push(q), chain(q));
const db = {
  supabase: {
    from: (name: string) => start({ kind: "from", name, calls: [] }),
    rpc: (name: string, payload: unknown) => start({ kind: "rpc", name, payload, calls: [] }),
  },
};
const svc = () => new MailService(db as any, { get: () => undefined } as any);
beforeEach(() => {
  queries = [];
  resolve = () => ({ data: [], error: null });
});

const person = (kind: string, key: string, providerId: string | null) => ({
  key, kind, provider_id: providerId, name: key.split(":")[1], last_at: "2027-01-05 10:00:00+00",
  last_line: "Hi", last_direction: "inbound", waiting: false, open_threads: 1, channels: ["email"],
});
const PEOPLE = [
  person("team", "team:deniz@h.example", null),
  person("guest", "guest:g@x.example", null),
  person("vendor", `vendor:${VENDOR}`, VENDOR),
];
/** The people RPC answers; a table read for `kind` finds a row only for the kinds named. */
const stored = (kinds: string[]) => (q: Q): R => ({
  data: q.kind === "rpc" ? PEOPLE : q.calls.some((c) => c[0] === "eq" && c[1] === "kind" && kinds.includes(c[2])) ? [{ id: "x" }] : [],
  error: null,
});

describe("people", () => {
  it("come back with their stored kind, and no provider for a team or guest person", async () => {
    resolve = stored([]);
    const page = await svc().listPeople(HOUSE, "owner", {});
    expect(page.people.map((p) => [p.kind, p.providerId])).toEqual([["team", null], ["guest", null], ["vendor", VENDOR]]);
  });

  it.each([
    [[], ["vendor"]],
    [["team"], ["vendor", "team"]],
    [["guest"], ["vendor", "guest"]],
    [["team", "guest"], ["vendor", "team", "guest"]],
  ])("storedKinds follows what is stored: %p", async (kinds, expected) => {
    resolve = stored(kinds);
    expect((await svc().listPeople(HOUSE, "manager", {})).storedKinds).toEqual(expected);
    expect(queries.filter((q) => q.kind === "from").every((q) => q.calls.some((c) => (c[1] === "restaurant_id" && c[2] === HOUSE) || (q.name === "users" && c[0] === "in" && c[1] === "user_id")))).toBe(true);
  });

  it("are vendors only to staff or a role-less token, and no table is read", async () => {
    resolve = stored(["team", "guest"]);
    for (const role of ["staff", undefined]) {
      queries = [];
      expect((await svc().listPeople(HOUSE, role, {})).storedKinds).toEqual(["vendor"]);
      expect(queries.map((q) => q.name)).toEqual(["list_mail_people"]);
      expect(queries[0].payload.p_withhold_house_letters).toBe(true);
    }
  });

  it("asks SQL for one kind only when one is named, so the page holds that kind (r103 mail-1)", async () => {
    resolve = stored([]);
    await svc().listPeople(HOUSE, "owner", { kind: "team" });
    expect(queries[0].payload.p_kind).toBe("team");
    queries = [];
    await svc().listPeople(HOUSE, "owner", {});
    expect("p_kind" in queries[0].payload).toBe(false);
    queries = [];
    await svc().listPeople(HOUSE, "owner", { kind: "" });
    expect("p_kind" in queries[0].payload).toBe(false);
  });

  it("refuses a kind it does not know, with a 400 and no read", async () => {
    await expect(svc().listPeople(HOUSE, "owner", { kind: "robot" })).rejects.toThrow(BadRequestException);
    await expect(svc().listPeople(HOUSE, "owner", { kind: ["team"] })).rejects.toThrow(BadRequestException);
    expect(queries).toEqual([]);
  });

  it("a failed read of what is stored is a 503, never 'vendors only'", async () => {
    resolve = (q) => (q.kind === "rpc" ? { data: [], error: null } : { data: null, error: { message: "boom" } });
    await expect(svc().listPeople(HOUSE, "owner", {})).rejects.toThrow(ServiceUnavailableException);
  });
});

describe("one team or guest person", () => {
  const WITH = "Team:Deniz@H.Example";
  const row = { id: "L1", provider_id: null, direction: "inbound", channel: "email", message_text: "Subject: Rota\nShift swap", ai_generated: false, status: "DELIVERED", received_at: "2027-01-05 11:00:00+00", created_at: "2027-01-05 11:00:00+00", at: "2027-01-05 11:00:00+00", thread_subject: "Rota", thread_waiting: false };
  const who = { id: "L1", kind: "team", from_address: "deniz@h.example", to_addresses: ["house@x.example", "ops@x.example"] };

  it("has threads read by kind and lower-cased address, and is named by its address", async () => {
    resolve = (q) => ({ data: q.kind === "rpc" ? [{ thread_key: "gm:t1", subject: "Rota", message_count: 2, letter_count: 2, last_at: "2027-01-05 11:30:00+00" }] : [{ id: "x" }], error: null });
    const page = await svc().listThreads(HOUSE, "owner", { with: WITH });
    expect(queries.find((q) => q.kind === "rpc")).toMatchObject({ name: "list_mail_threads_other", payload: { p_kind: "team", p_address: "deniz@h.example", p_withhold_house_letters: false } });
    const read = queries.find((q) => q.kind === "from")!;
    expect(read.calls).toEqual(expect.arrayContaining([["eq", "kind", "team"], ["eq", "from_address", "deniz@h.example"]]));
    expect(page.person).toEqual({ key: "team:deniz@h.example", kind: "team", providerId: null, name: "deniz@h.example" });
    expect(page.threads.map((t) => [t.key, t.subject, t.letterCount])).toEqual([["gm:t1", "Rota", 2]]);
  });

  it("is nobody, and no read, to a caller who may not read them", async () => {
    expect(await svc().listThreads(HOUSE, "staff", { with: WITH })).toEqual({ person: null, threads: [], next: null });
    const page = await svc().getThread(HOUSE, "staff", { key: "gm:t1", with: WITH });
    expect([page.person, page.messages, queries.length]).toEqual([null, [], 0]);
  });

  it("is nobody when the house holds no mail from that address", async () => {
    expect((await svc().listThreads(HOUSE, "owner", { with: WITH })).person).toBeNull();
  });

  it("has letters that carry their kind, sender and recipients", async () => {
    resolve = (q) => ({ data: q.kind === "rpc" ? [row] : q.name === "procurement_conversations" ? [who] : [], error: null });
    const page = await svc().getThread(HOUSE, "owner", { key: "gm:t1", with: WITH });
    expect(queries[0]).toMatchObject({ name: "mail_thread_letters_other", payload: { p_kind: "team", p_address: "deniz@h.example", p_thread_key: "gm:t1", p_withhold_house_letters: false } });
    expect(page.person?.providerId).toBeNull();
    expect(page.messages[0]).toMatchObject({ kind: "team", fromAddress: "deniz@h.example", toAddresses: ["house@x.example", "ops@x.example"], text: "Shift swap" });
    const read = queries.find((q) => q.name === "procurement_conversations")!;
    expect(read.calls).toContainEqual(["eq", "restaurant_id", HOUSE]);
    expect(read.calls).toContainEqual(["in", "id", ["L1"]]);
  });

  it("gives a vendor's letter its kind, sender and recipients too", async () => {
    resolve = (q) => ({ data: q.kind === "rpc" ? [{ ...row, provider_id: VENDOR, provider_name: "V" }] : q.name === "procurement_conversations" ? [{ ...who, kind: "vendor", from_address: "s@v.example", to_addresses: ["h@x.example"] }] : [], error: null });
    const page = await svc().getThread(HOUSE, "staff", { key: "gm:v1", with: `vendor:${VENDOR}` });
    expect(queries[0].name).toBe("mail_thread_letters");
    expect(page.messages[0]).toMatchObject({ kind: "vendor", fromAddress: "s@v.example", toAddresses: ["h@x.example"] });
  });

  it("fails the page when the addresses cannot be read, never a letter with no sender", async () => {
    resolve = (q) => (q.kind === "rpc" ? { data: [row], error: null } : q.name === "procurement_conversations" ? { data: null, error: { message: "boom" } } : { data: [], error: null });
    await expect(svc().getThread(HOUSE, "owner", { key: "gm:t1", with: WITH })).rejects.toThrow(ServiceUnavailableException);
  });
});

describe("a thread opened by its key alone (no `with`)", () => {
  const row = { id: "L1", provider_id: null, direction: "inbound", channel: "email", message_text: "Subject: Rota\nShift swap", ai_generated: false, status: "DELIVERED", received_at: "2027-01-05 11:00:00+00", created_at: "2027-01-05 11:00:00+00", at: "2027-01-05 11:00:00+00", thread_subject: "Rota", thread_waiting: false };
  // The key-alone person lookup; the thread's notes read (r110 mail-gap g5) also filters on the key and is not it.
  const isLookup = (q: Q) =>
    q.kind === "from" && q.name !== "mail_thread_notes" && q.calls.some((c) => c[0] === "eq" && c[1] === "thread_key");
  /** A house whose only letters under the key are a guest's. */
  const guestThread = (q: Q): R => {
    if (q.kind === "rpc") return { data: q.name === "mail_thread_letters_other" ? [row] : [], error: null };
    if (isLookup(q)) return { data: [{ kind: "guest", from_address: "g@x.example" }], error: null };
    return { data: [{ id: "L1", kind: "guest", from_address: "g@x.example", to_addresses: ["house@x.example"] }], error: null };
  };

  it("opens a guest or team letter for the owner and names the person it found", async () => {
    resolve = guestThread;
    const page = await svc().getThread(HOUSE, "owner", { key: "gm:t9" });
    expect(page.messages).toHaveLength(1);
    expect(page.person).toEqual({ key: "guest:g@x.example", kind: "guest", providerId: null, name: "g@x.example" });
    expect(queries.filter((q) => q.kind === "rpc").map((q) => [q.name, q.payload.p_kind ?? null, q.payload.p_address ?? null])).toEqual([
      ["mail_thread_letters", null, null],
      ["mail_thread_letters_other", "guest", "g@x.example"],
      // r112 g2: who else has seen it, for an owner.
      ["mail_thread_seen_by", null, null],
    ]);
    const lookup = queries.find(isLookup)!;
    expect(lookup.calls).toEqual(expect.arrayContaining([["eq", "restaurant_id", HOUSE], ["eq", "thread_key", "gm:t9"]]));
  });

  it("is still withheld from a caller who may not read them: no lookup, no second read", async () => {
    resolve = guestThread;
    for (const role of ["staff", undefined]) {
      queries = [];
      const page = await svc().getThread(HOUSE, role, { key: "gm:t9" });
      expect(page.messages).toEqual([]);
      expect(queries.map((q) => q.name)).toEqual(["mail_thread_letters"]);
    }
  });

  it("leaves a vendor thread to the vendor read, with no lookup", async () => {
    resolve = (q) => ({ data: q.kind === "rpc" ? [{ ...row, provider_id: VENDOR, provider_name: "V" }] : [], error: null });
    const page = await svc().getThread(HOUSE, "owner", { key: "gm:v1" });
    expect(page.person?.providerId).toBe(VENDOR);
    expect(queries.some(isLookup)).toBe(false);
  });

  it("is an empty page when no kind holds the key, and a 503 when the lookup fails", async () => {
    resolve = (q) => ({ data: [], error: null });
    expect((await svc().getThread(HOUSE, "owner", { key: "gm:none" })).messages).toEqual([]);
    resolve = (q) => (isLookup(q) ? { data: null, error: { message: "boom" } } : { data: [], error: null });
    await expect(svc().getThread(HOUSE, "owner", { key: "gm:t9" })).rejects.toThrow(ServiceUnavailableException);
  });
});

describe("the key rules", () => {
  it("reads a team or guest key lower-cased, and nothing else", () => {
    expect(otherPersonOf(" Guest:A@B.co ")).toEqual({ kind: "guest", address: "a@b.co" });
    for (const raw of ["", "team:", "team:nobody", `vendor:${VENDOR}`, "guest:a b@c.d", "team:a@b@c", 42, undefined]) expect(otherPersonOf(raw)).toBeNull();
  });
  it("reads a stored kind as one of three, anything else as a vendor's", () => {
    expect([mailKindOf("team"), mailKindOf("guest"), mailKindOf("x"), mailKindOf(null)]).toEqual(["team", "guest", "vendor", "vendor"]);
  });
});

describe("people are named, not listed by address (r104 mail-gap g3)", () => {
  const TEAM = { ...person("team", "team:ayse@h.example", null), name: "ayse@h.example" };
  const GUEST = { ...person("guest", "guest:j@x.example", null), name: "j@x.example" };
  const NOBODY = { ...person("guest", "guest:n@x.example", null), name: "n@x.example" };
  const read = (q: Q): R => {
    if (q.kind === "rpc") return { data: [TEAM, GUEST, NOBODY], error: null };
    if (q.name === "user_restaurant_access") return { data: [{ user_id: "u1", role: "manager" }], error: null };
    if (q.name === "users") return { data: [{ user_id: "u1", email: "Ayse@H.Example", name: "Ayse", role: "staff" }], error: null };
    if (q.calls.some((c) => c[1] === "kind" && c[2] === "guest" && c[0] === "eq") && q.calls.some((c) => c[0] === "select" && String(c[1]).includes("from_header"))) {
      return { data: [
        { from_address: "j@x.example", from_header: "Jane Roe <j@x.example>" },
        { from_address: "j@x.example", from_header: "Old Name <j@x.example>" },
        { from_address: "n@x.example", from_header: "n@x.example" },
      ], error: null };
    }
    return { data: [{ id: "x" }], error: null };
  };

  it("names a staff member from the roster with their role, and a guest from the newest From name", async () => {
    resolve = read;
    const page = await svc().listPeople(HOUSE, "owner", {});
    const byKey = Object.fromEntries(page.people.map((p) => [p.key, p.name]));
    expect(byKey["team:ayse@h.example"]).toBe("Ayse (manager)");
    expect(byKey["guest:j@x.example"]).toBe("Jane Roe");
    // No display name: the address, and the key never changes.
    expect(byKey["guest:n@x.example"]).toBe("n@x.example");
    expect(page.people.map((p) => p.key)).toEqual(["team:ayse@h.example", "guest:j@x.example", "guest:n@x.example"]);
  });

  it("reads the roster of this house only, and the guest names of this house only", async () => {
    resolve = read;
    await svc().listPeople(HOUSE, "owner", {});
    const access = queries.find((q) => q.name === "user_restaurant_access")!;
    expect(access.calls).toContainEqual(["eq", "restaurant_id", HOUSE]);
    const users = queries.filter((q) => q.name === "users");
    expect(users.some((q) => q.calls.some((c) => c[0] === "eq" && c[1] === "restaurant_id" && c[2] === HOUSE))).toBe(true);
    expect(users.some((q) => q.calls.some((c) => c[0] === "in" && c[1] === "user_id" && c[2][0] === "u1"))).toBe(true);
    const guests = queries.find((q) => q.name === "procurement_conversations" && q.calls.some((c) => c[0] === "in" && c[1] === "from_address"))!;
    expect(guests.calls).toContainEqual(["eq", "restaurant_id", HOUSE]);
    expect(guests.calls).toContainEqual(["in", "from_address", ["j@x.example", "n@x.example"]]);
  });

  it("asks again, without the guests already seen, when one busy guest used up the shared read", async () => {
    let passes = 0;
    resolve = (q) => {
      const isNames = q.name === "procurement_conversations" && q.calls.some((c) => c[0] === "in" && c[1] === "from_address");
      if (!isNames) return read(q);
      passes += 1;
      const asked = q.calls.find((c) => c[0] === "in" && c[1] === "from_address")![2] as string[];
      return { data: asked.includes("j@x.example") ? [{ from_address: "j@x.example", from_header: "Jane Roe <j@x.example>" }] : [{ from_address: "n@x.example", from_header: "Nia Net <n@x.example>" }], error: null };
    };
    const page = await svc().listPeople(HOUSE, "owner", {});
    const byKey = Object.fromEntries(page.people.map((p) => [p.key, p.name]));
    expect(passes).toBe(2);
    expect(byKey["guest:j@x.example"]).toBe("Jane Roe");
    expect(byKey["guest:n@x.example"]).toBe("Nia Net");
    const names = queries.filter((q) => q.name === "procurement_conversations" && q.calls.some((c) => c[0] === "in" && c[1] === "from_address"));
    expect(names[1].calls).toContainEqual(["in", "from_address", ["n@x.example"]]);
    // Only rows that carry a From header are read.
    expect(names[0].calls).toContainEqual(["not", "email_headers->>from", "is", null]);
  });

  it("names the person on a thread the same way", async () => {
    resolve = (q) => (q.kind === "rpc" ? { data: [{ thread_key: "gm:t1", subject: "Hi", message_count: 1, letter_count: 1, last_at: "2027-01-05 11:30:00+00" }], error: null } : read(q));
    const page = await svc().listThreads(HOUSE, "owner", { with: "guest:j@x.example" });
    expect(page.person).toEqual({ key: "guest:j@x.example", kind: "guest", providerId: null, name: "Jane Roe" });
  });

  it("reads no roster for vendors only, and a failed roster read is a 503", async () => {
    resolve = (q) => (q.kind === "rpc" ? { data: [person("vendor", `vendor:${VENDOR}`, VENDOR)], error: null } : { data: [], error: null });
    await svc().listPeople(HOUSE, "owner", {});
    expect(queries.map((q) => q.name)).not.toContain("users");
    resolve = (q) => (q.kind === "rpc" ? { data: [TEAM], error: null } : q.name === "users" ? { data: null, error: { message: "boom" } } : { data: [], error: null });
    await expect(svc().listPeople(HOUSE, "owner", {})).rejects.toThrow(ServiceUnavailableException);
  });
});
