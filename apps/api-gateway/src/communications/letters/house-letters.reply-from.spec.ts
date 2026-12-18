/**
 * r111 mail-gap g1: a reply leaves from the address their letter came to.
 *
 * A reply to a letter that came in through one of this house's own mailboxes
 * is pinned to that mailbox's sending grant (HouseSenderService.forGrant), not
 * to the house's one choice, so the vendor sees the address they wrote to and
 * the thread does not split. The writer can still say "send from the house's
 * address instead" (fromHouseChoice). A fresh letter, a reply to the house's
 * own letter, and a letter that came through the shared address are unchanged.
 * The hold is over the chosen From too: seal args carry it.
 *
 * Queue: a by-table stub (it does not filter), as
 * a-reply-from-mail-answers-its-letter.spec.ts does. forGrant's own rules are
 * pinned in house-sender.for-grant.spec.ts.
 */
import { HouseLettersService, sealFrom } from "./house-letters.service";
import { HouseSenderService, GMAIL_SEND_SCOPE } from "./house-sender.service";
import { GMAIL_READ_SCOPE } from "../inbox/house-inbox-flag";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const PROVIDER = "cccccccc-0000-4000-8000-cccccccccccc";
const MGR = "dddddddd-0000-4000-8000-000000000001";
const AYSE = "dddddddd-0000-4000-8000-000000000002";
const ANSWERED = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
const SEND_MGR = "f0000000-0000-4000-8000-000000000001";
const READ_AYSE = "f0000000-0000-4000-8000-000000000002";
const SEND_AYSE = "f0000000-0000-4000-8000-000000000003";

const g = (id: string, user: string, scopes: string[], email: string | null = null, house = HOUSE, at = "2026-11-01T00:00:00Z") => ({
  id,
  user_id: user,
  integration_id: scopes.includes(GMAIL_SEND_SCOPE) ? "gmail_send" : "gmail_read",
  provider: "google",
  account_email: email,
  scopes,
  restaurant_id: house,
  revoked_at: null,
  connected_at: at,
});

// The house chose Mehmet's mailbox; Ayşe reads the mailbox the vendor wrote to
// and also connected her own sending grant. Neither send grant records an
// address (gmail_send asks for nothing but send).
const GRANTS = [
  g(SEND_MGR, MGR, [GMAIL_SEND_SCOPE], null, HOUSE, "2026-10-01T00:00:00Z"),
  g(READ_AYSE, AYSE, [GMAIL_READ_SCOPE]),
  g(SEND_AYSE, AYSE, [GMAIL_SEND_SCOPE]),
];
const CHOICE = [{ restaurant_id: HOUSE, connection_id: SEND_MGR, chosen_by: MGR }];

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

const theirLetter = (o: Record<string, unknown> = {}) => ({
  id: ANSWERED,
  restaurant_id: HOUSE,
  provider_id: PROVIDER,
  direction: "inbound",
  sent_at: null,
  received_at: "2026-11-27T09:00:00Z",
  message_id: "<v-1@fikritarim.com>",
  thread_key: "gm:18c0ffee",
  email_headers: {},
  mirrored_by_grant_id: READ_AYSE,
  ...o,
});

function build(o: { grants?: unknown[]; letter?: Record<string, unknown> | null; choice?: unknown[] } = {}) {
  const { db, inserts } = stub({
    providers: [{ id: PROVIDER, name: "Fikri", contact_email: "fikri@fikritarim.com", primary_contact: null }],
    provider_contacts: [],
    analytics_insights: [],
    integration_oauth_connections: o.grants ?? GRANTS,
    house_mail_sender_choice: o.choice ?? CHOICE,
    procurement_conversations: o.letter === null ? [] : [theirLetter(o.letter ?? {})],
  });
  const sender = new HouseSenderService(db, { get: () => undefined } as any);
  const redeem = jest.fn(async (_: any) => ({ sealId: "seal-1" }));
  const issue = jest.fn(async (_: any) => ({ challenge: "c", expiresAt: "2026-12-01T00:00:00Z", action: "queue_house_letter" }));
  const gates = [
    { assertMaySend: async () => ({ mode: "send", basis: "manager", grant: null, role: "manager" }), witnessGrantUse: async () => undefined },
    { redeem, issue },
  ] as [any, any];
  const svc = new HouseLettersService(db, sender, { getAccessToken: jest.fn() } as any, ...gates);
  return { svc, inserts, redeem, issue };
}

const dto = (o: Record<string, unknown> = {}) => ({
  providerId: PROVIDER,
  to: "fikri@fikritarim.com",
  subject: "Re: Order PO-12",
  body: "Thursday is fine.",
  answers: ANSWERED,
  ...o,
});

describe("a reply leaves from the mailbox their letter came to (r111 mail-gap g1)", () => {
  it("a reply to a letter Ayşe's mailbox read leaves through Ayşe's sending grant when the house has chosen no sender", async () => {
    const { svc, inserts, redeem } = build({ choice: [] });
    await svc.queue({ restaurantId: HOUSE, userId: MGR, dto: dto() as any, challenge: "c" } as any);
    expect(inserts[0].email_headers.sender_connection_id).toBe(SEND_AYSE);
    // Nothing proves the send grant is the same Google account: it is the same person's.
    expect(inserts[0].email_headers.reply_from).toBe("same_person");
    expect(redeem.mock.calls[0][0].args.from).toBe(`grant:${SEND_AYSE}`);
  });

  it("an unproven same-person grant never outranks the house's valid choice: the choice stands, and says why", async () => {
    // The house chose Mehmet's mailbox; nothing proves Ayşe's sending grant is the mailbox the letter came to.
    const { svc, inserts, redeem } = build();
    await svc.queue({ restaurantId: HOUSE, userId: MGR, dto: dto() as any, challenge: "c" } as any);
    expect(inserts[0].email_headers.sender_connection_id).toBe(SEND_MGR);
    expect(inserts[0].email_headers.reply_from).toBe("unproven");
    expect(redeem.mock.calls[0][0].args.from).toBe(`grant:${SEND_MGR}`);
  });

  it("'Send from the house's address instead' leaves through the house's choice and says it was asked", async () => {
    const { svc, inserts, redeem } = build();
    await svc.queue({ restaurantId: HOUSE, userId: MGR, dto: dto({ fromHouseChoice: true }) as any, challenge: "c" } as any);
    expect(inserts[0].email_headers.sender_connection_id).toBe(SEND_MGR);
    expect(inserts[0].email_headers.reply_from).toBe("asked");
    expect(redeem.mock.calls[0][0].args.from).toBe(`grant:${SEND_MGR}`);
  });

  it("a fresh letter is unchanged: the house's choice, no reason, and a hold with no From in it", async () => {
    const { svc, inserts, redeem } = build({ letter: null });
    await svc.queue({ restaurantId: HOUSE, userId: AYSE, dto: dto({ answers: undefined }) as any, challenge: "c" } as any);
    expect(inserts[0].email_headers.sender_connection_id).toBe(SEND_MGR);
    expect(inserts[0].email_headers).not.toHaveProperty("reply_from");
    expect(redeem.mock.calls[0][0].args).not.toHaveProperty("from");
  });

  it("a reply to the house's own letter is unchanged", async () => {
    const { svc, inserts, redeem } = build({ letter: { direction: "outbound", sent_at: "2026-11-26T09:00:00Z" } });
    await svc.queue({ restaurantId: HOUSE, userId: MGR, dto: dto() as any, challenge: "c" } as any);
    expect(inserts[0].email_headers.sender_connection_id).toBe(SEND_MGR);
    expect(inserts[0].email_headers).not.toHaveProperty("reply_from");
    expect(redeem.mock.calls[0][0].args).not.toHaveProperty("from");
  });

  it("a letter that came through the shared address leaves from the house's choice, and says why", async () => {
    const { svc, inserts } = build({ letter: { mirrored_by_grant_id: null } });
    await svc.queue({ restaurantId: HOUSE, userId: MGR, dto: dto() as any, challenge: "c" } as any);
    expect(inserts[0].email_headers.sender_connection_id).toBe(SEND_MGR);
    expect(inserts[0].email_headers.reply_from).toBe("shared_mailbox");
  });

  it("when the person who reads that mailbox has no sending grant, the house's choice stands and says why", async () => {
    const { svc, inserts } = build({ grants: [GRANTS[0], GRANTS[1]] });
    await svc.queue({ restaurantId: HOUSE, userId: MGR, dto: dto() as any, challenge: "c" } as any);
    expect(inserts[0].email_headers.sender_connection_id).toBe(SEND_MGR);
    expect(inserts[0].email_headers.reply_from).toBe("mailbox_gone");
  });

  it("the hold is minted over the same From the queue sends from", async () => {
    const { svc, issue } = build({ choice: [] });
    await svc.issueQueueSeal({ restaurantId: HOUSE, userId: MGR, dto: dto() as any });
    expect(issue.mock.calls[0][0].args.from).toBe(`grant:${SEND_AYSE}`);
    await svc.issueQueueSeal({ restaurantId: HOUSE, userId: MGR, dto: dto({ answers: undefined }) as any });
    expect(issue.mock.calls[1][0].args).not.toHaveProperty("from");
  });

  it("the composer's read says the reason before anything is held", async () => {
    const { svc } = build({ choice: [] });
    const pinned = await svc.replySender(HOUSE, MGR, ANSWERED, false);
    expect(pinned.identity.grant?.connectionId).toBe(SEND_AYSE);
    expect(pinned.replyFrom?.reason).toBe("same_person");
    const chosen = await build().svc.replySender(HOUSE, MGR, ANSWERED, false);
    expect(chosen.identity.grant?.connectionId).toBe(SEND_MGR);
    expect(chosen.replyFrom?.reason).toBe("unproven");
    const asked = await svc.replySender(HOUSE, MGR, ANSWERED, true);
    expect(asked.identity.grant?.connectionId).toBe(SEND_MGR);
    expect(asked.replyFrom?.reason).toBe("asked");
  });

  it("when the answered letter cannot be read, the composer's read fails rather than showing the house's address", async () => {
    const { svc } = build();
    const failing = { maybeSingle: async () => ({ data: null, error: { message: "down" } }) };
    (svc as any).db = { client: { from: () => ({ select: () => ({ eq: () => ({ eq: () => failing }) }) }) } };
    await expect(svc.replySender(HOUSE, MGR, ANSWERED, false)).rejects.toThrow("could not be read");
  });
});

describe("sealFrom", () => {
  it("sealFrom prefers the address, then the grant, so two unknown mailboxes never seal alike", () => {
    expect(sealFrom({ address: "a@x.test", grant: { connectionId: "g1" } } as any)).toBe("a@x.test");
    expect(sealFrom({ address: null, grant: { connectionId: "g1" } } as any)).toBe("grant:g1");
    expect(sealFrom({ address: null, grant: { connectionId: "g2" } } as any)).not.toBe(sealFrom({ address: null, grant: { connectionId: "g1" } } as any));
  });
});
