/**
 * r112 mail-gap g1 (ADR 0396 note): a reply may also go to the people their letter went to.
 *
 * Only addresses stored on the answered letter, or on the newest letter a person wrote on
 * that thread, may be copied; the house's own addresses and the writer already in To never
 * are. Owner or manager only, a reply only. The seal holds the copied people, the sent copy
 * keeps them, and the dispatcher writes the Cc line. Stub style as
 * a-reply-to-a-team-or-guest-letter.spec.ts (the service's own checks refuse).
 */
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { ForbiddenException, UnprocessableEntityException } from "@nestjs/common";
import { HouseLettersService, LETTER_STATUS, houseLetterSealArgs } from "./house-letters.service";
import { HouseSenderService, GMAIL_SEND_SCOPE } from "./house-sender.service";
import { QueueLetterDto } from "./house-letters.dto";
import { alsoToCandidates } from "./also-to";
import { HOUSE as FAKE_HOUSE, ME, G_MINE, fakeDb, grants } from "../mail-setup/fake-db.testing";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const PROVIDER = "cccccccc-0000-4000-8000-cccccccccccc";
const PERSON = "dddddddd-0000-4000-8000-dddddddddddd";
const ANSWERED = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
const GUEST = "jane@x.example";
const COLLEAGUE = "ali@x.example";
const OWN = "siparis@lokanta.example";

const redeem = jest.fn(async (_: unknown) => ({ sealId: "seal-1" }));
const GATES = [
  {
    assertMaySend: async () => ({ mode: "send", basis: "manager", grant: null, role: "manager" }),
    readout: async () => ({ readable: true, maySend: true, mode: "send", basis: "manager", grant: null, sentence: null }),
    witnessGrantUse: async () => undefined,
  },
  { redeem, issue: async () => ({}) },
] as [any, any];

function stub(rows: Record<string, unknown[]>, threadRows?: unknown[]) {
  const inserts: Record<string, any>[] = [];
  const chain = (table: string, all: unknown[]) => {
    let data = all;
    const self: any = {};
    self.eq = (col: string) => {
      if (col === "thread_key" && threadRows && table === "procurement_conversations") data = threadRows;
      return self;
    };
    for (const m of ["select", "in", "is", "or", "lte", "gte", "order", "limit", "update"]) self[m] = () => self;
    self.insert = (body: Record<string, any>) => (inserts.push(body), self);
    self.single = () => Promise.resolve({ data: { id: "letter-1" }, error: null });
    self.maybeSingle = () => Promise.resolve({ data: data[0] ?? null, error: null });
    self.then = (res: any) => Promise.resolve({ data, error: null }).then(res);
    return self;
  };
  return { db: { client: { from: (t: string) => chain(t, rows[t] ?? []) } } as any, inserts };
}

const GRANT = {
  id: "conn-1",
  user_id: PERSON,
  integration_id: "gmail_send",
  provider: "google",
  account_email: OWN,
  scopes: [GMAIL_SEND_SCOPE, "openid"],
  restaurant_id: HOUSE,
  revoked_at: null,
};

const guestLetter = (o: Record<string, unknown> = {}) => ({
  id: ANSWERED,
  restaurant_id: HOUSE,
  provider_id: null,
  kind: "guest",
  from_address: GUEST,
  to_addresses: [OWN, COLLEAGUE, "events@mudavym.com"],
  direction: "inbound",
  sent_at: null,
  message_id: "<g-1@x.example>",
  thread_key: "gm:18c0g1",
  email_headers: {},
  ...o,
});

const vendorLetter = (o: Record<string, unknown> = {}) => ({
  id: ANSWERED,
  restaurant_id: HOUSE,
  provider_id: PROVIDER,
  direction: "inbound",
  sent_at: null,
  from_address: "fikri@fikritarim.com",
  to_addresses: [OWN, "muhasebe@fikritarim.com"],
  message_id: "<v-1@fikritarim.com>",
  thread_key: "gm:18c0ffee",
  email_headers: {},
  ...o,
});

function run(
  answered: unknown[],
  over: { role?: string | null; dto?: Record<string, unknown>; thread?: unknown[]; vendor?: boolean } = {},
) {
  const { db, inserts } = stub(
    {
      providers: over.vendor
        ? [{ id: PROVIDER, name: "Fikri", contact_email: "fikri@fikritarim.com", primary_contact: null }]
        : [],
      provider_contacts: [],
      analytics_insights: [],
      integration_oauth_connections: [GRANT],
      procurement_conversations: answered,
    },
    over.thread,
  );
  const sender = new HouseSenderService(db, { get: () => undefined } as any);
  const oauth = { getAccessToken: jest.fn().mockResolvedValue("ya29.token") } as any;
  const svc = new HouseLettersService(db, sender, oauth, ...GATES);
  const dto = {
    ...(over.vendor ? { providerId: PROVIDER, to: "fikri@fikritarim.com" } : { to: GUEST }),
    subject: "Re: A table for four",
    body: "Yes, Friday at eight works.",
    answers: ANSWERED,
    ...over.dto,
  } as any;
  const role = over.role === undefined ? "owner" : over.role;
  return {
    p: svc.queue({ restaurantId: HOUSE, userId: PERSON, role, dto }),
    preview: () => svc.preview({ restaurantId: HOUSE, userId: PERSON, role, dto }),
    inserts,
  };
}

beforeEach(() => redeem.mockClear());

async function refused(p: Promise<unknown>, type: any, words: RegExp, inserts: unknown[]) {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(type);
  expect(String(err.message)).toMatch(words);
  expect(inserts).toEqual([]);
  expect(redeem).not.toHaveBeenCalled();
}

describe("a reply may also go to the people their letter went to", () => {
  it("copies a person their letter went to: sealed, stored with To and Cc, nothing else changes", async () => {
    const { p, inserts } = run([guestLetter()], { dto: { alsoTo: ["Ali@X.example"] } });
    await p;
    expect(redeem.mock.calls[0][0]).toMatchObject({ args: { to: GUEST, answers: ANSWERED, cc: ["ali@x.example"] } });
    expect(inserts[0]).toMatchObject({ kind: "guest", from_address: GUEST, to_addresses: [GUEST, "Ali@X.example"] });
    expect(inserts[0].email_headers).toMatchObject({ to: GUEST, cc: ["Ali@X.example"], answers: ANSWERED });
    // The copy is joined to the letter it answers (DD-r107-9), never stamped with its grant.
    expect(inserts[0]).not.toHaveProperty("mirrored_by_grant_id");
  });

  it("a reply that copies no one is sealed and stored exactly as before", async () => {
    const { p, inserts } = run([guestLetter()]);
    await p;
    expect((redeem.mock.calls[0][0] as { args: unknown }).args).not.toHaveProperty("cc");
    expect(inserts[0]).not.toHaveProperty("to_addresses");
    expect(inserts[0].email_headers).not.toHaveProperty("cc");
  });

  it.each([
    ["an address their letter never carried", "someone@else.example"],
    ["the house's own mailbox", OWN],
    ["the platform's relay address", "events@mudavym.com"],
    ["the writer already in To", GUEST],
  ])("refuses %s with 422, and nothing is queued", async (_label, address) => {
    const { p, inserts } = run([guestLetter()], { dto: { alsoTo: [COLLEAGUE, address] } });
    await refused(p, UnprocessableEntityException, /Only the people their letter went to/, inserts);
  });

  it("the newest letter a person wrote on the thread lends its people too", async () => {
    const newer = guestLetter({ id: "ffffffff-0000-4000-8000-ffffffffffff", to_addresses: [OWN, "deniz@x.example"] });
    const { p, inserts } = run([guestLetter()], { thread: [newer], dto: { alsoTo: ["deniz@x.example", COLLEAGUE] } });
    await p;
    expect(inserts[0].email_headers.cc).toEqual(["deniz@x.example", COLLEAGUE]);
  });

  it("copies on a vendor reply, for a manager", async () => {
    const { p, inserts } = run([vendorLetter()], { vendor: true, role: "manager", dto: { alsoTo: ["muhasebe@fikritarim.com"] } });
    await p;
    expect(inserts[0].email_headers).toMatchObject({ to: "fikri@fikritarim.com", cc: ["muhasebe@fikritarim.com"] });
  });

  it("a staff member's vendor reply that copies anyone is refused 403", async () => {
    const { p, inserts } = run([vendorLetter()], { vendor: true, role: "staff", dto: { alsoTo: ["muhasebe@fikritarim.com"] } });
    await refused(p, ForbiddenException, /owner or a manager can copy/, inserts);
  });

  it("a new letter (no letter it answers) cannot copy anyone", async () => {
    const { p, inserts } = run([], { vendor: true, dto: { answers: undefined, alsoTo: ["muhasebe@fikritarim.com"] } });
    await refused(p, UnprocessableEntityException, /Only a reply can copy/, inserts);
  });

  it("another house's letter is not one to answer, so no one is copied", async () => {
    const { p, inserts } = run([guestLetter({ restaurant_id: "99999999-0000-4000-8000-999999999999" })], {
      dto: { alsoTo: [COLLEAGUE] },
    });
    await refused(p, UnprocessableEntityException, /not one of this house's letters/, inserts);
  });

  it("See it as it leaves shows the Cc line", async () => {
    const shown = await run([guestLetter()], { dto: { alsoTo: [COLLEAGUE] } }).preview();
    expect(shown.cc).toEqual([COLLEAGUE]);
    expect((await run([guestLetter()]).preview()).cc).toEqual([]);
  });

  it("the DTO holds ten people at most", async () => {
    const many = Array.from({ length: 11 }, (_, i) => `p${i}@x.example`);
    const errors = await validate(plainToInstance(QueueLetterDto, { to: GUEST, subject: "s", body: "b", alsoTo: many }));
    expect(JSON.stringify(errors)).toMatch(/10 people at most/);
  });

  it("the seal changes when the copied people change", () => {
    const base = { to: GUEST, subject: "s", body: "b", answers: ANSWERED };
    expect(houseLetterSealArgs({ ...base, alsoTo: [COLLEAGUE] })).not.toEqual(houseLetterSealArgs({ ...base, alsoTo: ["deniz@x.example"] }));
    expect(houseLetterSealArgs({ ...base, alsoTo: [] })).toEqual(houseLetterSealArgs(base));
  });
});

describe("the people a reply may copy", () => {
  it("are the stored addresses, once each, minus the house, the relay and To; anything not an address is dropped", () => {
    expect(
      alsoToCandidates(
        [[OWN, COLLEAGUE, "ALI@x.example", "x@wineops.ai", "not an address", 7], null, [GUEST, "deniz@x.example"]],
        [GUEST],
        new Set([OWN]),
      ),
    ).toEqual([COLLEAGUE, "deniz@x.example"]);
  });
});

describe("the dispatcher writes the Cc line the seal held", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => ((globalThis as any).fetch = realFetch));
  it("sends To and Cc", async () => {
    const db = fakeDb({
      integration_oauth_connections: { rows: grants() },
      users: { rows: [] },
      procurement_conversations: {
        rows: [
          {
            id: "letter-1",
            restaurant_id: FAKE_HOUSE,
            provider_id: null,
            status: LETTER_STATUS.QUEUED,
            scheduled_send_at: "2026-11-07T09:58:00.000Z",
            message_text: "Merhaba",
            email_headers: {
              to: GUEST,
              cc: [COLLEAGUE],
              subject: "Re: x",
              written_by: ME,
              sender_connection_id: G_MINE,
              sender_address: "me@house.test",
            },
          },
        ],
      },
    });
    const sender = new HouseSenderService(db as any, { get: () => undefined } as any);
    const svc = new HouseLettersService(db as any, sender, { getAccessToken: jest.fn().mockResolvedValue("t") } as any);
    const sent: string[] = [];
    (globalThis as any).fetch = jest.fn(async (_u: string, init: RequestInit) => {
      sent.push(Buffer.from(JSON.parse(String(init.body)).raw, "base64url").toString("utf8"));
      return { ok: true, status: 200, json: async () => ({ id: "g-1" }), text: async () => "" };
    });
    expect(await svc.dispatchDue(Date.parse("2026-11-07T10:00:00Z"))).toMatchObject({ sent: 1 });
    expect(sent[0]).toMatch(/^To: jane@x\.example\r?$/m);
    expect(sent[0]).toMatch(/^Cc: ali@x\.example\r?$/m);
  });
});
