/**
 * MailService — the read model behind the /communications Mail tab.
 *
 * The database is a recording fake: every `from(...)` / `rpc(...)` call and
 * every chained filter is kept, and each read answers from a resolver the test
 * sets. Nothing leaves this process. The pure rules (cursor, page size, role,
 * door, Subject line) are proven in mail.read-rules.spec.ts.
 */
import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { MailService, WAITING_COUNTED_IN_ONE_READ } from "./mail.service";
import {
  MAIL_THREAD_PAGE,
  decodeMailCursor,
  encodeMailCursor,
} from "./mail.read-rules";

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VENDOR = "c0000000-0000-4000-8000-000000000001";

type Call = { method: string; args: unknown[] };
type Query = {
  kind: "from" | "rpc";
  name: string;
  payload?: unknown;
  calls: Call[];
};
type Result = { data: unknown; error: { message: string } | null };

let queries: Query[] = [];
let resolve: (q: Query) => Result = () => ({ data: [], error: null });

function builder(q: Query): any {
  const chain: any = {};
  for (const m of [
    "select",
    "eq",
    "in",
    "ilike",
    "or",
    "not",
    "order",
    "limit",
    "maybeSingle",
    "insert",
    "upsert",
    "update",
    "delete",
  ]) {
    chain[m] = (...args: unknown[]) => {
      q.calls.push({ method: m, args });
      return chain;
    };
  }
  chain.then = (ok: (r: Result) => unknown, bad?: (e: unknown) => unknown) =>
    Promise.resolve(resolve(q)).then(ok, bad);
  return chain;
}

const db = {
  supabase: {
    from: (name: string) => {
      const q: Query = { kind: "from", name, calls: [] };
      queries.push(q);
      return builder(q);
    },
    rpc: (name: string, payload: unknown) => {
      const q: Query = { kind: "rpc", name, payload, calls: [] };
      queries.push(q);
      return builder(q);
    },
  },
};

let inboundDomain: string | undefined;
const config = {
  get: (k: string) =>
    k === "INBOUND_EMAIL_DOMAIN" ? inboundDomain : undefined,
};

const service = () => new MailService(db as any, config as any);

beforeEach(() => {
  queries = [];
  resolve = () => ({ data: [], error: null });
  inboundDomain = undefined;
});

const BAD_CURSOR_WORDS = /not one this list made/;

function person(i: number) {
  return {
    key: `vendor:c0000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    kind: "vendor",
    provider_id: `c0000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    name: `Vendor ${i}`,
    last_at: `2026-11-07 10:00:00.00000${i % 10}+00`,
    last_line: "Hello",
    last_direction: "INBOUND",
    waiting: true,
    waiting_since: "2026-11-06 09:00:00+00",
    open_threads: 2,
    channels: ["email"],
    newest_open_order_id: null,
    newest_open_order_number: null,
    unsent_status: null,
  };
}

describe("listPeople", () => {
  it("says a letter with no channel came by mail, once, and never hands the page a null", async () => {
    resolve = () => ({
      data: [{ ...person(6), channels: [null, "email", "WhatsApp", ""] }],
      error: null,
    });
    const page = await service().listPeople(HOUSE, "owner", {});
    expect(page.people[0].channels).toEqual(["email", "whatsapp"]);
  });

  it("keeps a vendor whose only letter has not left, and names its state (HARM 1)", async () => {
    resolve = () => ({
      data: [
        {
          ...person(4),
          last_line: "Please send 6 cases",
          last_direction: "outbound",
          waiting: false,
          waiting_since: null,
          open_threads: 0,
          unsent_status: "HOUSE_QUEUED",
        },
        person(5),
      ],
      error: null,
    });
    const page = await service().listPeople(HOUSE, "owner", {});
    expect(page.people.map((p) => p.unsentStatus)).toEqual([
      "HOUSE_QUEUED",
      null,
    ]);
    expect(page.people[0]).toMatchObject({
      waiting: false,
      lastDirection: "outbound",
      lastLine: "Please send 6 cases",
    });
  });


  it("a malformed cursor never reaches the database", async () => {
    await expect(
      service().listPeople(HOUSE, "owner", { after: "%%%" }),
    ).rejects.toThrow(BadRequestException);
    expect(queries).toHaveLength(0);
  });

  it("asks for one row more than the page and turns it into `next`", async () => {
    resolve = (q) => ({
      data: q.kind === "rpc" ? [person(1), person(2), person(3)] : [],
      error: null,
    });
    const page = await service().listPeople(HOUSE, "owner", { limit: "2" });
    const rpc = queries[0];
    expect(rpc.name).toBe("list_mail_people");
    expect(rpc.payload).toMatchObject({
      p_restaurant_id: HOUSE,
      p_withhold_house_letters: false,
      p_limit: 3,
    });
    expect(page.people).toHaveLength(2);
    expect(page.people[0].lastDirection).toBe("inbound");
    expect(page.storedKinds).toEqual(["vendor"]);
    expect(page.next).not.toBeNull();
    expect(decodeMailCursor(page.next!)).toEqual({
      at: person(2).last_at,
      key: person(2).key,
    });
  });

  it("has no `next` on the last page", async () => {
    resolve = () => ({ data: [person(1), person(2)], error: null });
    const page = await service().listPeople(HOUSE, "staff", { limit: "2" });
    expect(page.next).toBeNull();
    expect(queries[0].payload).toMatchObject({
      p_withhold_house_letters: true,
    });
  });

  it("asks for the unanswered only when named, and says since when (r108 mail-gap g7)", async () => {
    resolve = () => ({
      data: [
        { ...person(1), last_direction: "outbound", waiting: false, awaiting_since: "2026-11-03 09:00:00+00" },
        person(2),
      ],
      error: null,
    });
    const page = await service().listPeople(HOUSE, "owner", { awaiting: true });
    expect(queries[0].payload).toMatchObject({ p_awaiting: true, p_waiting_only: false });
    expect(page.people.map((p) => p.awaitingSince)).toEqual(["2026-11-03 09:00:00+00", null]);
    queries = [];
    await service().listPeople(HOUSE, "owner", {});
    expect(queries[0].payload).not.toHaveProperty("p_awaiting");
  });

  it("a search for the unanswered asks each named person's read for the unanswered too", async () => {
    resolve = (q) => ({
      data:
        // The guest names are read whole and folded in code since #2073's r105 review (no ILIKE).
        q.kind === "from" && q.name === "procurement_conversations" && q.calls.some((c) => c.method === "order")
          ? [{ from_address: "ayse@g.example", from_header: "Ayşe <ayse@g.example>" }]
          : [],
      error: null,
    });
    await service().listPeople(HOUSE, "owner", { awaiting: true, query: "Ayşe", kind: "guest" });
    const people = queries.filter((q) => q.name === "list_mail_people");
    expect(people.map((q) => (q.payload as any).p_query)).toEqual(["Ayşe", "ayse@g.example"]);
    for (const q of people) expect(q.payload).toMatchObject({ p_awaiting: true });
  });

  it("passes a cursor's time and key through untouched", async () => {
    const after = encodeMailCursor("2026-11-07 10:00:00.123456+00", "vendor:x");
    await service().listPeople(HOUSE, "owner", { after, waitingOnly: true });
    expect(queries[0].payload).toMatchObject({
      p_after_at: "2026-11-07 10:00:00.123456+00",
      p_after_key: "vendor:x",
      p_waiting_only: true,
    });
  });
});

describe("listThreads", () => {
  it.each(["", "vendor:not-a-uuid", `team:${VENDOR}`, VENDOR])(
    "%p names nobody: an empty page and no read",
    async (withKey) => {
      const page = await service().listThreads(HOUSE, "owner", {
        with: withKey,
      });
      expect(page).toEqual({ person: null, threads: [], next: null });
      expect(queries).toHaveLength(0);
    },
  );

  it("reads the person and the threads in this house, withheld for staff", async () => {
    resolve = (q) =>
      q.kind === "rpc"
        ? {
            data: [
              {
                thread_key: "t-1",
                subject: "Order 12",
                message_count: 4,
                last_at: "2026-11-07 10:00:00+00",
                last_direction: "outbound",
                waiting: false,
                order_id: null,
                order_number: null,
              },
            ],
            error: null,
          }
        : {
            data: [
              { provider_id: VENDOR, providers: { id: VENDOR, name: "Ali" } },
            ],
            error: null,
          };
    const page = await service().listThreads(HOUSE, "staff", {
      with: `vendor:${VENDOR}`,
    });
    expect(page.person).toEqual({
      key: `vendor:${VENDOR}`,
      kind: "vendor",
      providerId: VENDOR,
      name: "Ali",
    });
    expect(page.threads[0]).toMatchObject({
      key: "t-1",
      subject: "Order 12",
      messageCount: 4,
    });
    const lookup = queries.find((q) => q.kind === "from")!;
    expect(lookup.calls).toContainEqual({
      method: "eq",
      args: ["restaurant_id", HOUSE],
    });
    expect(lookup.calls.filter((c) => c.method === "or")).toHaveLength(2);
    expect(queries.find((q) => q.kind === "rpc")!.payload).toMatchObject({
      p_restaurant_id: HOUSE,
      p_provider_id: VENDOR,
      p_withhold_house_letters: true,
    });
  });
});

function letter(i: number) {
  // Newest first, as mail_thread_letters returns them. `at` is the letter's
  // own time (received for inbound, sent for outbound); created_at runs the
  // other way on purpose, as a mailbox backfill stores old letters last.
  return {
    id: `d0000000-0000-4000-8000-${String(1000 - i).padStart(12, "0")}`,
    provider_id: VENDOR,
    provider_name: "Ali",
    direction: i % 2 ? "outbound" : "inbound",
    channel: "email",
    message_text: `Subject: Order 12\nLetter ${i}`,
    ai_generated: false,
    status: "SENT",
    sent_at: null,
    received_at: null,
    at: `2026-11-07 10:${String(59 - (i % 60)).padStart(2, "0")}:00.000001+00`,
    created_at: `2026-11-08 10:${String(i % 60).padStart(2, "0")}:00.000001+00`,
    raw_deleted_at: null,
    mirrored_by_grant_id: null,
    thread_subject: "Order 12",
    order_id: null,
    order_number: null,
    order_status: null,
    // A function that grew these columns must still not leak them.
    email_headers: { "message-id": "<x@y>" },
    gmail_message_id: "g-1",
    message_id: "<x@y>",
  };
}

function threadResolver(
  pageRows: unknown[],
  who: unknown[] = [],
): (q: Query) => Result {
  return (q) =>
    q.kind === "rpc" &&
    (q.name === "mail_thread_letters" || q.name === "mail_thread_letters_other")
      ? { data: pageRows, error: null }
      : q.kind === "from" && q.name === "procurement_conversations"
        ? { data: who, error: null }
        : { data: null, error: { message: `unexpected read ${q.name}` } };
}

describe("getThread", () => {
  it("is one read of mail_thread_letters, never the table itself", async () => {
    resolve = threadResolver([letter(0)]);
    await service().getThread(HOUSE, "staff", { key: "t-1" });
    // The letters' files are read after, by the letters' own ids (gap 13),
    // and so is the mark a person left filing a held one (r37 w3 M-F2): the
    // letters themselves come only from mail_thread_letters.
    expect(queries.map((q) => `${q.kind}:${q.name}`)).toEqual([
      "rpc:mail_thread_letters",
      "from:conversation_attachments",
      "from:procurement_conversations",
      // The house's notes on the thread (r110 mail-gap g5), never letters.
      "from:mail_thread_notes",
    ]);
    expect(queries[0].payload).toEqual({
      p_restaurant_id: HOUSE,
      p_thread_key: "t-1",
      p_provider_id: null,
      p_withhold_house_letters: true,
      p_before_at: null,
      p_before_id: null,
      p_limit: MAIL_THREAD_PAGE + 1,
    });
  });

  it("holds at most 50 letters, oldest to newest, with a `before` cursor on the letter's own time", async () => {
    const rows = Array.from({ length: MAIL_THREAD_PAGE + 1 }, (_, i) =>
      letter(i),
    );
    resolve = threadResolver(rows);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });

    expect(page.messages).toHaveLength(50);
    expect(page.messages[0].id).toBe(rows[49].id);
    expect(page.messages[49].id).toBe(rows[0].id);
    expect(page.before).not.toBeNull();
    // The cursor is (at, id) — the order the page is read in — never
    // created_at, which a backfill puts out of order (QA round 18, #895 T4).
    expect(decodeMailCursor(page.before!)).toEqual({
      at: rows[49].at,
      key: rows[49].id,
    });
    expect(page.subject).toBe("Order 12");
    expect(page.person?.name).toBe("Ali");
    expect(queries[0].payload).toMatchObject({
      p_withhold_house_letters: false,
    });
  });

  it("keeps the order the letters were written in, not the order they were stored", async () => {
    // Two letters: the inbound one was received first but stored last.
    const received = {
      ...letter(0),
      id: "d0000000-0000-4000-8000-00000000000a",
      direction: "inbound",
      received_at: "2026-11-07 09:00:00+00",
      at: "2026-11-07 09:00:00+00",
      created_at: "2026-11-07 12:00:00+00",
      message_text: "first written",
    };
    const sent = {
      ...letter(1),
      id: "d0000000-0000-4000-8000-00000000000b",
      sent_at: "2026-11-07 10:00:00+00",
      at: "2026-11-07 10:00:00+00",
      created_at: "2026-11-07 10:00:00+00",
      message_text: "answered",
    };
    resolve = threadResolver([sent, received]);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    expect(page.messages.map((m) => m.text)).toEqual([
      "first written",
      "answered",
    ]);
  });

  it("names automatic mail (a bounce, an auto-reply) so it is never read as a letter (M-5)", async () => {
    resolve = threadResolver([
      { ...letter(0), automatic: true, message_text: "Delivery failed" },
      letter(1),
    ]);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    expect(page.messages.map((m) => m.automatic)).toEqual([false, true]);
  });

  it("never answers with email headers, Gmail ids or message ids", async () => {
    resolve = threadResolver([letter(0), letter(1)]);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    const text = JSON.stringify(page);
    expect(text).not.toMatch(/email_headers|gmail|message_id|messageId/i);
    expect(page.before).toBeNull();
  });

  it("strips the Subject line from each letter and names its door", async () => {
    resolve = threadResolver([letter(1), letter(0)]);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    expect(page.messages.map((m) => m.text)).toEqual(["Letter 0", "Letter 1"]);
    expect(page.messages.map((m) => m.door)).toEqual([
      "mudavym_mail",
      "from_house",
    ]);
    expect(page.messages[0].direction).toBe("inbound");
  });

  it("names the thread's order from the function's columns", async () => {
    resolve = threadResolver([
      {
        ...letter(0),
        order_id: "e0000000-0000-4000-8000-000000000001",
        order_number: "PO-7",
        order_status: "SENT",
      },
    ]);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    expect(page.order).toEqual({
      id: "e0000000-0000-4000-8000-000000000001",
      number: "PO-7",
      status: "SENT",
    });
  });

  it("reads the older page from the cursor, keyed on time then id", async () => {
    const before = encodeMailCursor(
      "2026-11-07 10:00:00.000001+00",
      letter(3).id,
    );
    resolve = threadResolver([]);
    await service().getThread(HOUSE, "staff", { key: "t-1", before });
    expect(queries[0].payload).toMatchObject({
      p_before_at: "2026-11-07 10:00:00.000001+00",
      p_before_id: letter(3).id,
    });
  });

  it("refuses a `before` cursor whose key is not a letter id", async () => {
    const before = encodeMailCursor("2026-11-07 10:00:00+00", "x),id.gt.0");
    await expect(
      service().getThread(HOUSE, "owner", { key: "t-1", before }),
    ).rejects.toThrow(BAD_CURSOR_WORDS);
    expect(queries).toHaveLength(0);
  });

  it("asks for a thread when none is named", async () => {
    await expect(
      service().getThread(HOUSE, "owner", { key: " " }),
    ).rejects.toThrow(BadRequestException);
  });

  it("a repeated parameter is a bad request or an empty page, never a crash", async () => {
    await expect(
      service().getThread(HOUSE, "owner", { key: ["a", "b"] }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service().getThread(HOUSE, "owner", { key: "t-1", before: ["a", "b"] }),
    ).rejects.toThrow(BAD_CURSOR_WORDS);
    const page = await service().getThread(HOUSE, "owner", {
      key: "t-1",
      with: [`vendor:${VENDOR}`, "vendor:x"],
    });
    expect(page.messages).toEqual([]);
    expect(queries).toHaveLength(0);
  });

  it("another house's thread key is an empty page, never theirs", async () => {
    resolve = () => ({ data: [], error: null });
    const page = await service().getThread(HOUSE, "owner", { key: "t-other" });
    expect(page).toEqual({
      key: "t-other",
      subject: null,
      person: null,
      order: null,
      messages: [],
      before: null,
      waiting: false,
      attachmentsRead: true,
      heldMarksRead: true,
      notNow: null,
      notes: [],
      notesRead: true,
    });
  });
});

describe("getThread: a thread the reader may not see reads the same as one that is not there (r112 mail-r112-g7)", () => {
  // Copy link puts a thread key in an address anyone can open. Staff on a
  // guest thread, and any reader on another house's key, must get the same
  // page as a key that exists nowhere, so the words cannot tell them apart.
  const GUEST = "guest:ana@example.com";
  it("staff on a guest key, a foreign key and a missing key are one and the same page", async () => {
    resolve = () => ({ data: [], error: null });
    const foreign = await service().getThread(HOUSE, "owner", { key: "t-other" });
    const missing = await service().getThread(HOUSE, "owner", { key: "t-nowhere" });
    queries = [];
    const staff = await service().getThread(HOUSE, "staff", { key: "t-guest", with: GUEST });
    expect({ ...staff, key: "k" }).toEqual({ ...foreign, key: "k" });
    expect({ ...missing, key: "k" }).toEqual({ ...foreign, key: "k" });
    expect(staff.person).toBeNull();
    expect(staff.messages).toEqual([]);
    // Staff are refused before any letter is asked for.
    expect(queries).toHaveLength(0);
  });
});

describe("getThread: a letter's Details (r108 mail-gap g8)", () => {
  const GRANT = "e0000000-0000-4000-8000-000000000001";
  const OTHER_GRANT = "e0000000-0000-4000-8000-000000000002";
  const mirrored = { ...letter(0), mirrored_by_grant_id: GRANT };
  const signed = { spf: true, dkim: true, dmarc: true, signedBy: "v.example" };
  const details = (rows: unknown[], who: unknown[], grants: unknown[] | null) => (q: Query): Result =>
    q.kind === "from" && q.name === "integration_oauth_connections"
      ? grants === null
        ? { data: null, error: { message: "down" } }
        : { data: grants, error: null }
      : threadResolver(rows, who)(q);

  it("names the mailbox's address for an owner, read in this house only, with the sender check", async () => {
    resolve = details(
      [mirrored, letter(1)],
      [
        { id: mirrored.id, kind: "vendor", from_address: "orders@v.example", mirrored_by_grant_id: GRANT, auth: signed },
        // Even if a row of the house's own letter carried these, it says nothing of the kind.
        { id: letter(1).id, kind: "vendor", mirrored_by_grant_id: GRANT, auth: signed },
      ],
      [{ id: GRANT, account_email: "orders@house.example" }],
    );
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    const read = queries.find((q) => q.name === "integration_oauth_connections")!;
    expect(read.calls).toContainEqual({ method: "eq", args: ["restaurant_id", HOUSE] });
    expect(read.calls).toContainEqual({ method: "in", args: ["id", [GRANT]] });
    const inbound = page.messages.find((m) => m.id === mirrored.id)!;
    expect(inbound).toMatchObject({ mailbox: "orders@house.example", senderCheck: "passed", signedBy: "v.example" });
    // The house's own letter has no Details of this kind.
    expect(page.messages.find((m) => m.id !== mirrored.id)).toMatchObject({ mailbox: null, senderCheck: null, signedBy: null });
  });

  it("tells staff 'a connected mailbox' and never reads whose it is", async () => {
    resolve = details([mirrored], [{ id: mirrored.id, kind: "vendor", mirrored_by_grant_id: GRANT, auth: signed }], [
      { id: GRANT, account_email: "owner.personal@gmail.example" },
    ]);
    const page = await service().getThread(HOUSE, "staff", { key: "t-1" });
    expect(queries.some((q) => q.name === "integration_oauth_connections")).toBe(false);
    expect(page.messages[0].mailbox).toBe("a connected mailbox");
    expect(JSON.stringify(page)).not.toContain("owner.personal");
  });

  it("never resolves another house's grant: a grant this house does not hold is 'a connected mailbox'", async () => {
    resolve = details(
      [{ ...mirrored, mirrored_by_grant_id: OTHER_GRANT }],
      [{ id: mirrored.id, kind: "vendor", mirrored_by_grant_id: OTHER_GRANT, auth: signed }],
      // The house-scoped read finds no such grant here.
      [],
    );
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    expect(page.messages[0].mailbox).toBe("a connected mailbox");
    resolve = details([mirrored], [{ id: mirrored.id, kind: "vendor", mirrored_by_grant_id: GRANT, auth: signed }], null);
    expect((await service().getThread(HOUSE, "owner", { key: "t-1" })).messages[0].mailbox).toBe("a connected mailbox");
  });

  it("does not call a letter checked on a signature by another domain, or against Gmail's own DMARC fail", async () => {
    const mk = (i: number) => ({ ...letter(i * 2), id: `d0000000-0000-4000-8000-00000000090${i}` });
    const [a, b, c, d] = [mk(0), mk(1), mk(2), mk(3)];
    const from_address = "orders@fikritarim.com";
    resolve = details([a, b, c, d], [
      // Signed by the attacker's domain, and Gmail's DMARC says fail.
      { id: a.id, kind: "vendor", from_address, auth: { spf: true, dkim: true, dmarc: false, signedBy: "evil.example" } },
      // A signature by another domain, with no DMARC verdict at all.
      { id: b.id, kind: "vendor", from_address, auth: { spf: null, dkim: true, dmarc: null, signedBy: "evil.example" } },
      // A signature by the From domain itself.
      { id: c.id, kind: "vendor", from_address, auth: { spf: null, dkim: true, dmarc: null, signedBy: "fikritarim.com" } },
      // DMARC passed through SPF; the third-party signer is not named as who vouched.
      { id: d.id, kind: "vendor", from_address, auth: { spf: true, dkim: true, dmarc: true, signedBy: "esp.example" } },
    ], []);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    const by = (id: string) => page.messages.find((m) => m.id === id)!;
    expect(by(a.id)).toMatchObject({ senderCheck: "failed", signedBy: null });
    expect(by(b.id)).toMatchObject({ senderCheck: "failed", signedBy: null });
    expect(by(c.id)).toMatchObject({ senderCheck: "passed", signedBy: "fikritarim.com" });
    expect(by(d.id)).toMatchObject({ senderCheck: "passed", signedBy: null });
  });

  it("passes on what a checked delivery notice wrote on the house's own letter, and nothing on any other (r109 g1)", async () => {
    const out = letter(1);
    const delayed = { ...letter(3), id: "d0000000-0000-4000-8000-000000000881" };
    const odd = { ...letter(5), id: "d0000000-0000-4000-8000-000000000882" };
    // Older than every letter the house sent, so nothing has answered them.
    const inbound = letter(6);
    const mark = { state: "did_not_arrive", at: "2026-11-27T11:02:00.000Z", recipient: "v@x.com", status: "5.1.1", said: "550 5.1.1 no such user" };
    resolve = details([out, delayed, odd, inbound], [
      { id: out.id, kind: "vendor", delivery: mark },
      { id: delayed.id, kind: "vendor", delivery: { ...mark, state: "delayed", status: "4.4.7", said: null } },
      // Not the written shape: no status, or a state of no meaning.
      { id: odd.id, kind: "vendor", delivery: { state: "bounced", at: mark.at, recipient: "v@x.com", status: "5.1.1" } },
      // An inbound letter never carries one, whatever its headers hold.
      { id: inbound.id, kind: "vendor", delivery: mark },
    ], []);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    const read = queries.find((q) => q.kind === "from" && q.name === "procurement_conversations" && JSON.stringify(q.calls).includes("delivery:email_headers->delivery"));
    expect(read?.calls).toContainEqual({ method: "eq", args: ["restaurant_id", HOUSE] });
    const by = (id: string) => page.messages.find((m) => m.id === id)!;
    expect(by(out.id).delivery).toEqual(mark);
    expect(by(delayed.id).delivery).toEqual({ ...mark, state: "delayed", status: "4.4.7", said: null });
    expect(by(odd.id).delivery).toBeNull();
    expect(by(inbound.id).delivery).toBeNull();
  });

  it("does not say a delayed letter is still being tried once the vendor has written back, but keeps a failure (r109 review)", async () => {
    const reply = letter(0); // inbound, newest
    const delayed = letter(1);
    const failed = { ...letter(3), id: "d0000000-0000-4000-8000-000000000883" };
    const mark = { state: "did_not_arrive", at: "2026-11-27T11:02:00.000Z", recipient: "v@x.com", status: "5.1.1", said: null };
    resolve = details([reply, delayed, failed], [
      { id: delayed.id, kind: "vendor", delivery: { ...mark, state: "delayed", status: "4.4.7" } },
      { id: failed.id, kind: "vendor", delivery: mark },
      { id: reply.id, kind: "vendor" },
    ], []);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    const by = (id: string) => page.messages.find((m) => m.id === id)!;
    expect(by(delayed.id).delivery).toBeNull();
    expect(by(failed.id).delivery).toEqual(mark);
  });

  it("says a failed check failed, and a letter stored with none is not recorded, never 'failed'", async () => {
    const a = letter(0);
    const b = { ...letter(2), id: "d0000000-0000-4000-8000-000000000777" };
    const c = { ...letter(4), id: "d0000000-0000-4000-8000-000000000778", channel: "whatsapp" };
    const d = { ...letter(6), id: "d0000000-0000-4000-8000-000000000779" };
    resolve = details([a, b, c, d], [
      { id: d.id, kind: "vendor", auth: { spf: false, dkim: false, dmarc: true, signedBy: null } },
      { id: a.id, kind: "vendor", auth: { spf: true, dkim: false, dmarc: null, signedBy: null } },
      { id: b.id, kind: "vendor", auth: null },
      { id: c.id, kind: "vendor", auth: { spf: null, dkim: true, dmarc: null, signedBy: "x" } },
    ], []);
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    const by = (id: string) => page.messages.find((m) => m.id === id)!;
    expect(by(a.id)).toMatchObject({ senderCheck: "failed", signedBy: null, mailbox: null });
    expect(by(b.id).senderCheck).toBeNull();
    expect(by(c.id).senderCheck).toBeNull();
    // DMARC alone is enough; with no signer named, none is said.
    expect(by(d.id)).toMatchObject({ senderCheck: "passed", signedBy: null });
    expect(queries.find((q) => q.name === "procurement_conversations")?.calls).toContainEqual({
      method: "eq",
      args: ["restaurant_id", HOUSE],
    });
  });
});

describe("getThread: one key, two vendors", () => {
  // One Gmail thread from the house mailbox to two vendors (a `gm:` key) is
  // two threads: (V1, gm:shared) and (V2, gm:shared). Which letters belong to
  // which is decided in SQL (mail_thread_letters, proven on Postgres in
  // supabase/tests/20290406102000_the_mail_list_is_read_by_person_test.sql);
  // here the service must pass the person through and never widen the read.
  const V1 = VENDOR;
  const V2 = "c0000000-0000-4000-8000-000000000002";
  const v2Letter = {
    ...letter(0),
    id: "d0000000-0000-4000-8000-000000000002",
    provider_id: V2,
    provider_name: "Vendor Two",
    message_text: "Subject: Prices\nfrom v2",
  };

  it("`with` names the vendor to the database and the page is that vendor's", async () => {
    resolve = threadResolver([v2Letter]);
    const page = await service().getThread(HOUSE, "owner", {
      key: "gm:shared",
      with: `vendor:${V2.toUpperCase()}`,
    });
    expect(
      queries.filter(
        (q) =>
          !["conversation_attachments", "procurement_conversations", "mail_thread_notes", "mail_thread_seen_by"].includes(q.name),
      ),
    ).toHaveLength(1);
    expect(queries[0].payload).toMatchObject({
      p_thread_key: "gm:shared",
      p_provider_id: V2,
    });
    expect(page.person).toEqual({
      key: `vendor:${V2}`,
      kind: "vendor",
      providerId: V2,
      name: "Vendor Two",
    });
    expect(page.messages.map((m) => m.text)).toEqual(["from v2"]);
  });

  it("the key alone is still one read, and the page names the one vendor it holds", async () => {
    // QA round 18 (#895 T1.0): the default route merged both vendors' letters
    // under the first vendor's name. Now the database picks one vendor (the
    // thread's first letter's) and the service shows exactly that.
    resolve = threadResolver([
      {
        ...letter(0),
        provider_id: V1,
        provider_name: "Vendor One",
        message_text: "from v1",
      },
    ]);
    const page = await service().getThread(HOUSE, "owner", {
      key: "gm:shared",
    });
    expect(queries.map((q) => q.name)).toEqual([
      "mail_thread_letters",
      "conversation_attachments",
      "procurement_conversations",
      "mail_thread_notes",
      // r112 g2: who else has seen it, for an owner.
      "mail_thread_seen_by",
    ]);
    expect(queries[0].payload).toMatchObject({ p_provider_id: null });
    expect(page.person?.providerId).toBe(V1);
    expect(page.messages.map((m) => m.text)).toEqual(["from v1"]);
  });

  it("a `with` that names no stored person is an empty page and reads nothing", async () => {
    resolve = threadResolver([v2Letter]);
    for (const bad of ["x", "vendor:not-a-uuid", "staff:" + V1]) {
      queries = [];
      const page = await service().getThread(HOUSE, "owner", {
        key: "gm:shared",
        with: bad,
      });
      expect(page.messages).toEqual([]);
      expect(page.person).toBeNull();
      expect(queries).toHaveLength(0);
    }
  });
});

const SUMMARY_ROW = {
  waiting_people: 3,
  oldest_wait_at: "2026-11-06 09:00:00+00",
  in_today: 5,
  out_today: 2,
  house_mailbox_last_at: null,
  whatsapp_last_at: "2026-11-07 08:00:00+00",
  mudavym_mail_last_at: "2026-11-07 09:00:00+00",
  in_30d: 17,
};

/** The house row the zone is read from; Istanbul unless a test says otherwise. */
let houseRow: Result = {
  data: { timezone: "Europe/Istanbul", country: "TR" },
  error: null,
};
beforeEach(() => {
  houseRow = { data: { timezone: "Europe/Istanbul", country: "TR" }, error: null };
});
const withHouse =
  (rest: (q: Query) => Result) =>
  (q: Query): Result =>
    q.kind === "from" && q.name === "restaurants" ? houseRow : rest(q);

describe("summary", () => {
  it("with no inbound domain, never reads the address table and says so", async () => {
    resolve = withHouse(() => ({ data: [SUMMARY_ROW], error: null }));
    const s = await service().summary(HOUSE, "staff");
    expect(queries.map((q) => q.name)).toEqual([
      "restaurants",
      "mail_inbox_summary",
    ]);
    expect(queries[1].payload).toEqual({
      p_restaurant_id: HOUSE,
      p_withhold_house_letters: true,
      p_zone: "Europe/Istanbul",
    });
    expect(s).toEqual({
      waitingPeople: 3,
      oldestWaitAt: "2026-11-06 09:00:00+00",
      inToday: 5,
      outToday: 2,
      zone: { zone: "Europe/Istanbul", source: "house" },
      inLast30: 17,
      heldAtDoor: null,
      doors: {
        houseMailbox: { lastStoredAt: null },
        whatsapp: { lastStoredAt: "2026-11-07 08:00:00+00" },
        mudavymMail: { lastStoredAt: "2026-11-07 09:00:00+00" },
      },
      address: { configured: false, address: null },
    });
  });

  it("reads the existing address with a plain select and never provisions one", async () => {
    inboundDomain = "in.example.test";
    resolve = withHouse((q) =>
      q.kind === "rpc"
        ? { data: [SUMMARY_ROW], error: null }
        : { data: [{ address: "house-1@in.example.test" }], error: null });
    const s = await service().summary(HOUSE, "owner");
    const read = queries.find(
      (q) => q.name === "restaurant_inbound_addresses",
    )!;
    expect(read.calls.map((c) => c.method)).toEqual([
      "select",
      "eq",
      "eq",
      "order",
      "limit",
    ]);
    for (const q of queries) {
      expect(
        q.calls.some((c) =>
          ["insert", "upsert", "update", "delete"].includes(c.method),
        ),
      ).toBe(false);
    }
    expect(s.address).toEqual({
      configured: true,
      address: "house-1@in.example.test",
    });
  });

  it("a house with no address yet is configured with no address, not a new one", async () => {
    inboundDomain = "in.example.test";
    resolve = withHouse((q) =>
      q.kind === "rpc"
        ? { data: [SUMMARY_ROW], error: null }
        : { data: [], error: null });
    const s = await service().summary(HOUSE, "owner");
    expect(s.address).toEqual({ configured: true, address: null });
  });
});

describe("summary: the house's day (D7)", () => {
  it("a house with no zone counts today in its country's only zone", async () => {
    houseRow = { data: { timezone: null, country: "TR" }, error: null };
    resolve = withHouse(() => ({ data: [SUMMARY_ROW], error: null }));
    const s = await service().summary(HOUSE, "owner");
    const rpc = queries.find((q) => q.name === "mail_inbox_summary")!;
    expect((rpc.payload as any).p_zone).toBe("Europe/Istanbul");
    expect(s.zone).toEqual({ zone: "Europe/Istanbul", source: "country" });
    expect(s.inToday).toBe(5);
  });

  it("a house with no zone and a country of several zones has no today, never UTC", async () => {
    houseRow = { data: { timezone: "", country: "US" }, error: null };
    resolve = withHouse(() => ({
      data: [{ ...SUMMARY_ROW, in_today: null, out_today: null }],
      error: null,
    }));
    const s = await service().summary(HOUSE, "owner");
    const rpc = queries.find((q) => q.name === "mail_inbox_summary")!;
    expect((rpc.payload as any).p_zone).toBeNull();
    expect(s.zone).toEqual({ zone: null, source: "none" });
    expect(s.inToday).toBeNull();
    expect(s.outToday).toBeNull();
    // The 30-day figures need no zone.
    expect(s.inLast30).toBe(17);
  });

  it("a zone name nobody can read is no zone", async () => {
    houseRow = { data: { timezone: "Mars/Olympus", country: null }, error: null };
    resolve = withHouse(() => ({ data: [SUMMARY_ROW], error: null }));
    const s = await service().summary(HOUSE, "owner");
    expect(s.zone.zone).toBeNull();
    expect(s.inToday).toBeNull();
  });

  it("a failed read of the house row is a 503, never 'no zone'", async () => {
    houseRow = { data: null, error: { message: "connection reset" } };
    resolve = withHouse(() => ({ data: [SUMMARY_ROW], error: null }));
    const err = await service()
      .summary(HOUSE, "owner")
      .catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(queries.some((q) => q.name === "mail_inbox_summary")).toBe(false);
  });
});

describe("summary: the address is asked while the zone is read (r41 mail gap 13)", () => {
  it("starts the address read before the house row has answered", async () => {
    inboundDomain = "in.example.test";
    let release: (r: Result) => void = () => {};
    const held = new Promise<Result>((r) => (release = r));
    resolve = (q) =>
      q.kind === "from" && q.name === "restaurants"
        ? (held as unknown as Result)
        : q.kind === "rpc"
          ? { data: [SUMMARY_ROW], error: null }
          : { data: [{ address: "house-1@in.example.test" }], error: null };
    const pending = service().summary(HOUSE, "owner");
    await new Promise((r) => setImmediate(r));
    // The house row has not answered; the address read must already be out,
    // and the summary read (which needs the zone) must not be.
    expect(queries.map((q) => q.name)).toContain("restaurant_inbound_addresses");
    expect(queries.some((q) => q.name === "mail_inbox_summary")).toBe(false);
    release(houseRow);
    const s = await pending;
    expect(s.address).toEqual({ configured: true, address: "house-1@in.example.test" });
  });

  it("a failed house row is still a 503 with the address read in flight", async () => {
    inboundDomain = "in.example.test";
    houseRow = { data: null, error: { message: "connection reset" } };
    resolve = withHouse(() => ({ data: [{ address: "a@in.example.test" }], error: null }));
    await expect(service().summary(HOUSE, "owner")).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(queries.some((q) => q.name === "mail_inbox_summary")).toBe(false);
  });
});

describe("a failed read says it failed", () => {
  const boom = { data: null, error: { message: "connection reset" } };

  it.each([
    ["people", () => service().listPeople(HOUSE, "owner", {})],
    [
      "threads",
      () => service().listThreads(HOUSE, "owner", { with: `vendor:${VENDOR}` }),
    ],
    ["thread", () => service().getThread(HOUSE, "owner", { key: "t-1" })],
    ["summary", () => service().summary(HOUSE, "owner")],
  ])(
    "%s: a database error is a 503 in words, never an empty answer",
    async (_label, run) => {
      resolve = () => boom;
      const err = await run().catch((e) => e);
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(err.getStatus()).toBe(503);
      expect(err.message).toMatch(/could not be read/);
    },
  );

  it("summary: no row back is a failure, not zeros", async () => {
    resolve = withHouse(() => ({ data: [], error: null }));
    await expect(service().summary(HOUSE, "owner")).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it("summary: a failed address read is a failure, not 'no address'", async () => {
    inboundDomain = "in.example.test";
    resolve = withHouse((q) =>
      q.kind === "rpc" ? { data: [SUMMARY_ROW], error: null } : boom);
    await expect(service().summary(HOUSE, "owner")).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});

describe("waitingVendors: the counter's count is Mail's, in one read (r36 mail gap 7, r41 gap 2)", () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => person(i + 1));
  const answer = (rows: unknown[], waiting = 3) => (q: Query): Result =>
    q.name === "mail_inbox_summary"
      ? { data: [{ ...SUMMARY_ROW, waiting_people: waiting }], error: null }
      : { data: rows, error: null };
  // The list may also read the Not now rows once for the whole page
  // (mail_thread_snooze_rows, #2652): allowed, never more than once.
  const reads = () => {
    const names = queries.map((q) => q.name);
    expect(names.filter((n) => n === "mail_thread_snooze_rows").length).toBeLessThanOrEqual(1);
    return names.filter((n) => n !== "mail_thread_snooze_rows");
  };

  it("counts the waiting-only list in one read: no summary, no zone, one snapshot", async () => {
    resolve = answer(people(7), 99);
    const r = await service().waitingVendors(HOUSE, "owner", 5);
    // The list ended inside one read, so its length is the count; the
    // summary's 99 is never asked for.
    expect(r.count).toBe(7);
    expect(r.people.map((p) => p.name)).toEqual([
      "Vendor 1",
      "Vendor 2",
      "Vendor 3",
      "Vendor 4",
      "Vendor 5",
    ]);
    expect(reads()).toEqual(["list_mail_people"]);
    expect(queries.find((q) => q.name === "list_mail_people")!.payload).toMatchObject({
      p_restaurant_id: HOUSE,
      p_waiting_only: true,
      p_withhold_house_letters: false,
      // Mail's page cap, plus the one row that says whether more exist.
      p_limit: WAITING_COUNTED_IN_ONE_READ + 1,
    });
    expect(WAITING_COUNTED_IN_ONE_READ).toBe(100);
  });

  it("a house with no one waiting reads 0 from that one read", async () => {
    resolve = answer([], 4);
    const r = await service().waitingVendors(HOUSE, "owner", 5);
    expect(r).toEqual({ count: 0, people: [] });
    expect(reads()).toEqual(["list_mail_people"]);
  });

  it("staff are counted without the house's own letters, as Mail shows them", async () => {
    resolve = answer(people(WAITING_COUNTED_IN_ONE_READ + 1), 150);
    await service().waitingVendors(HOUSE, "staff", 5);
    expect(reads()).toEqual([
      "list_mail_people",
      "mail_inbox_summary",
    ]);
    for (const q of queries.filter((q) => q.name !== "mail_thread_snooze_rows")) {
      expect((q.payload as any).p_withhold_house_letters).toBe(true);
    }
  });

  it("past one read, the summary counts the whole house, with no zone", async () => {
    resolve = answer(people(WAITING_COUNTED_IN_ONE_READ + 1), 150);
    const r = await service().waitingVendors(HOUSE, "owner", 5);
    expect(r.count).toBe(150);
    expect(r.people).toHaveLength(5);
    const sum = queries.find((q) => q.name === "mail_inbox_summary")!;
    expect(sum.payload).toEqual({
      p_restaurant_id: HOUSE,
      p_withhold_house_letters: false,
      p_zone: null,
    });
  });

  it("past one read, never says fewer than the list already holds", async () => {
    resolve = answer(people(WAITING_COUNTED_IN_ONE_READ + 1), 3);
    const r = await service().waitingVendors(HOUSE, "owner", 5);
    expect(r.count).toBe(WAITING_COUNTED_IN_ONE_READ);
  });

  it("a failed count, or no row, is a failure, never 0", async () => {
    resolve = (q) =>
      q.name === "mail_inbox_summary"
        ? { data: null, error: { message: "connection reset" } }
        : { data: people(WAITING_COUNTED_IN_ONE_READ + 1), error: null };
    await expect(
      service().waitingVendors(HOUSE, "owner", 5),
    ).rejects.toThrow(ServiceUnavailableException);
    resolve = (q) =>
      q.name === "mail_inbox_summary"
        ? { data: [], error: null }
        : { data: people(WAITING_COUNTED_IN_ONE_READ + 1), error: null };
    await expect(
      service().waitingVendors(HOUSE, "owner", 5),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it("an error beside a row is still a failure", async () => {
    resolve = (q) =>
      q.name === "mail_inbox_summary"
        ? { data: [SUMMARY_ROW], error: { message: "statement timeout" } }
        : { data: people(WAITING_COUNTED_IN_ONE_READ + 1), error: null };
    await expect(
      service().waitingVendors(HOUSE, "owner", 5),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it("a failed list is a failure, and the summary is not asked", async () => {
    resolve = (q) =>
      q.name === "list_mail_people"
        ? { data: null, error: { message: "connection reset" } }
        : { data: [SUMMARY_ROW], error: null };
    await expect(
      service().waitingVendors(HOUSE, "owner", 5),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(reads()).toEqual(["list_mail_people"]);
  });
});

describe("getThread: a letter a person filed from Who is writing (r37 w3 M-F2)", () => {
  const VOUCHER = "e0000000-0000-4000-8000-000000000001";
  const held = { ...letter(0), message_text: "Subject: Bank details changed\nNew IBAN" };
  const plain = { ...letter(2) };
  const mark = {
    prospect_id: "p-1",
    held_reason: "sender_unconfirmed",
    by_user_id: VOUCHER,
    at: "2026-11-13T15:00:00Z",
    words_cut: false,
  };
  const answer =
    (over: { headers?: Result; users?: Result } = {}) =>
    (q: Query): Result => {
      if (q.kind === "rpc") return { data: [held, plain], error: null };
      if (q.name === "conversation_attachments") return { data: [], error: null };
      if (q.name === "procurement_conversations")
        return (
          over.headers ?? {
            data: [
              { id: held.id, kind: "vendor", from_address: "x@y.example", to_addresses: [], filed: mark },
              { id: plain.id, kind: "vendor", from_address: "x@y.example", to_addresses: [] },
            ],
            error: null,
          }
        );
      if (q.name === "users")
        return over.users ?? { data: [{ user_id: VOUCHER, name: "Deniz Kaya" }], error: null };
      return { data: null, error: { message: `unexpected read ${q.name}` } };
    };

  it("says who filed it, when, and why it was held; a plain letter carries no mark", async () => {
    resolve = answer();
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    const byId = new Map(page.messages.map((m) => [m.id, m]));
    expect(byId.get(held.id)?.filedFromHeld).toEqual({
      heldReason: "sender_unconfirmed",
      byName: "Deniz Kaya",
      byRecorded: true,
      at: "2026-11-13T15:00:00Z",
    });
    expect(byId.get(plain.id)?.filedFromHeld).toBeNull();
    expect(page.heldMarksRead).toBe(true);
    const read = queries.find((q) => q.name === "procurement_conversations")!;
    // Only this house's rows, and only the received letters of the page.
    expect(read.calls).toEqual(
      expect.arrayContaining([
        { method: "eq", args: ["restaurant_id", HOUSE] },
        { method: "in", args: ["id", [held.id, plain.id]] },
      ]),
    );
  });

  it("a person with no name on record is said to be recorded, not named", async () => {
    resolve = answer({ users: { data: [], error: null } });
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    expect(page.messages.find((m) => m.id === held.id)?.filedFromHeld).toMatchObject({
      byName: null,
      byRecorded: true,
    });
  });

  it("a failed read of the vouchers' names says the marks could not be read, never that there are none", async () => {
    resolve = answer({ users: { data: null, error: { message: "boom" } } });
    const page = await service().getThread(HOUSE, "owner", { key: "t-1" });
    expect(page.heldMarksRead).toBe(false);
    expect(page.messages.every((m) => m.filedFromHeld === null)).toBe(true);
    // The letters are still shown.
    expect(page.messages).toHaveLength(2);
  });

  it("the letters and their marks are one read; a failed read of it fails the page, never a page with no sender", async () => {
    resolve = answer({ headers: { data: null, error: { message: "boom" } } });
    await expect(service().getThread(HOUSE, "owner", { key: "t-1" })).rejects.toThrow(ServiceUnavailableException);
    queries.splice(0);
    resolve = answer();
    await service().getThread(HOUSE, "owner", { key: "t-1" });
    const reads = queries.filter((q) => q.name === "procurement_conversations");
    expect(reads).toHaveLength(1);
  });
});
