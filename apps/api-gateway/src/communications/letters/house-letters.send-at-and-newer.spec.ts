/**
 * r110's siblings on one queue (r111 mail-gap g7). "Send at…" (#2658) and the
 * newer-in-thread guard (#2663) each pass alone; this pins them on one letter,
 * which only the r111 union can run: a reply set to leave Monday 08:00 over a
 * thread that moved on is refused before anything is written or sealed, and
 * "Send mine as well" keeps the time it was set for. The DTO keeps both fields.
 */
import "reflect-metadata";
import { ConflictException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { HouseLettersService } from "./house-letters.service";
import { HouseSenderService, GMAIL_SEND_SCOPE } from "./house-sender.service";
import { QueueLetterDto } from "./house-letters.dto";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const PROVIDER = "cccccccc-0000-4000-8000-cccccccccccc";
const ME = "dddddddd-0000-4000-8000-dddddddddddd";
const AYSE = "dddddddd-0000-4000-8000-00000000a1se";
const ANSWERED = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
const NEWER = "f0000000-0000-4000-8000-000000000001";
const SEEN = { id: ANSWERED, createdAt: "2027-03-27T10:00:00.000Z" };
const THREAD = "gm:18c0ffee";
const NOW = Date.parse("2027-03-27T12:00:00Z"); // a Saturday, Berlin on CET
const BERLIN = "Europe/Berlin";

function build() {
  const inserts: Record<string, any>[] = [];
  const tables: Record<string, unknown[]> = {
    restaurants: [{ timezone: BERLIN, country: "DE" }],
    providers: [{ id: PROVIDER, name: "Fikri", contact_email: "fikri@fikritarim.com", primary_contact: null }],
    provider_contacts: [],
    analytics_insights: [],
    procurement_conversations: [
      {
        id: ANSWERED,
        restaurant_id: HOUSE,
        provider_id: PROVIDER,
        direction: "inbound",
        status: "RECEIVED",
        created_at: SEEN.createdAt,
        received_at: SEEN.createdAt,
        message_id: "<v-1@fikritarim.com>",
        thread_key: THREAD,
        email_headers: {},
      },
      {
        id: NEWER,
        restaurant_id: HOUSE,
        provider_id: PROVIDER,
        thread_key: THREAD,
        direction: "outbound",
        status: "SENT",
        created_at: "2027-03-27T11:00:00.000Z",
        sent_at: "2027-03-27T11:00:00.000Z",
        message_text: "Thursday works, thank you.",
        email_headers: { written_by: AYSE },
      },
    ],
    users: [{ user_id: AYSE, name: "Ayşe", restaurant_id: HOUSE }],
    user_restaurant_access: [],
    integration_oauth_connections: [
      {
        id: "conn-1",
        user_id: ME,
        integration_id: "gmail_send",
        provider: "google",
        account_email: "siparis@lokanta.example",
        scopes: [GMAIL_SEND_SCOPE, "openid"],
        restaurant_id: HOUSE,
        revoked_at: null,
      },
    ],
  };
  const from = (table: string) => {
    const data = tables[table] ?? [];
    const self: any = {};
    for (const m of ["select", "eq", "in", "is", "or", "lte", "gte", "gt", "order", "limit", "update"]) self[m] = () => self;
    self.insert = (body: Record<string, any>) => (inserts.push(body), self);
    self.single = () => Promise.resolve({ data: { id: "letter-1" }, error: null });
    self.maybeSingle = () => Promise.resolve({ data: data[0] ?? null, error: null });
    self.then = (res: any) => Promise.resolve({ data, error: null }).then(res);
    return self;
  };
  const db = { client: { from } } as any;
  const sender = new HouseSenderService(db, { get: () => undefined } as any);
  const oauth = { getAccessToken: jest.fn().mockResolvedValue("ya29.token") } as any;
  const redeem = jest.fn(async () => ({ sealId: "seal-1" }));
  const authority = {
    assertMaySend: async () => ({ mode: "send", basis: "manager", grant: null, role: "manager" }),
    witnessGrantUse: async () => undefined,
  };
  const svc = new HouseLettersService(db, sender, oauth, authority as any, { redeem } as any);
  const queue = (extra: Record<string, unknown> = {}) =>
    svc.queue({
      restaurantId: HOUSE,
      userId: ME,
      role: "manager",
      dto: {
        providerId: PROVIDER,
        to: "fikri@fikritarim.com",
        subject: "Re: Delivery",
        body: "Thursday is fine.",
        answers: ANSWERED,
        seenThrough: SEEN,
        sendAt: "monday_0800",
        ...extra,
      } as any,
    });
  return { queue, inserts, redeem };
}

describe("a reply set to leave later, over a thread that moved on", () => {
  beforeEach(() => jest.spyOn(Date, "now").mockReturnValue(NOW));
  afterEach(() => jest.restoreAllMocks());

  it("is refused 409 NEWER_IN_THREAD before anything is written or sealed", async () => {
    const { queue, inserts, redeem } = build();
    const err = await queue().then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: "NEWER_IN_THREAD", items: [{ id: NEWER, who: "Ayşe" }] });
    expect(inserts).toHaveLength(0);
    expect(redeem).not.toHaveBeenCalled();
  });

  it("'Send mine as well' keeps Monday 08:00 on the house's clock", async () => {
    const { queue, inserts } = build();
    const out = await queue({ acknowledged: [NEWER] });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].scheduled_send_at).toBe("2027-03-29T06:00:00.000Z");
    expect(inserts[0].email_headers.send_at_chosen).toEqual({ choice: "monday_0800", local: "2027-03-29 08:00", zone: BERLIN });
    expect(out.dispatchAt).toBe("2027-03-29T06:00:00.000Z");
  });
});

describe("QueueLetterDto keeps both r110 fields", () => {
  const dto = (o: Record<string, unknown>) =>
    plainToInstance(QueueLetterDto, { to: "fikri@fikritarim.com", subject: "Re: Delivery", body: "Thursday is fine.", ...o });

  it("a letter with sendAt, seenThrough and acknowledged validates whole", async () => {
    const d = dto({ sendAt: "monday_0800", seenThrough: SEEN, acknowledged: [NEWER] });
    expect(await validate(d, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    expect(d.sendAt).toBe("monday_0800");
    expect(d.seenThrough).toEqual(SEEN);
  });

  it("each is still checked when the other is present", async () => {
    const badTime = await validate(dto({ sendAt: "at_noon", seenThrough: SEEN }));
    expect(badTime.map((e) => e.property)).toEqual(["sendAt"]);
    const badSeen = await validate(dto({ sendAt: "monday_0800", seenThrough: { id: "x", createdAt: "soon" } }));
    expect(badSeen.map((e) => e.property)).toEqual(["seenThrough"]);
  });
});
