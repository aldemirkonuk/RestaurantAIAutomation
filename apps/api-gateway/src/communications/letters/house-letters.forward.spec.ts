/**
 * r112 mail-gap g5 (ADR 0396 note): forward a stored letter, with its files.
 *
 * The recipient is a vendor in the book, or the account address of someone who
 * works in this house now; anyone else is 422. The server writes the body (the
 * writer's words, then a "Forwarded letter" block read from the stored row),
 * and the seal holds `forwardOf`. Owner/manager only. (Its files:
 * house-letter-files.forward.spec.ts.)
 *
 * Real: HouseLettersService over a FakeDb; the gates and the sender are stubs.
 */
import { ForbiddenException, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { FakeDb } from "../../notifications/producers/testing/fake-db";
import { HouseLettersService, houseLetterSealArgs } from "./house-letters.service";
import { FORWARD_RULE_LINE } from "./forward-letter";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb";
const ME = "cccccccc-0000-4000-8000-cccccccccccc";
const CHEF = "dddddddd-0000-4000-8000-dddddddddddd";
const GONE = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
const LETTER = "11111111-0000-4000-8000-111111111111";
const THEIRS = "22222222-0000-4000-8000-222222222222";
const UNSENT = "33333333-0000-4000-8000-333333333333";
const DELETED = "55555555-0000-4000-8000-555555555555";
const VENDOR = "44444444-0000-4000-8000-444444444444";
const MB = 1024 * 1024;

function build() {
  const db = new FakeDb() as FakeDb & { client: unknown };
  db.client = db;
  Object.assign(db.tables, {
    procurement_conversations: [
      {
        id: LETTER, restaurant_id: HOUSE, provider_id: null, kind: "guest", from_address: "jane@guest.example",
        to_addresses: ["siparis@lokanta.example"], direction: "inbound", sent_at: null,
        received_at: "2026-12-03T10:00:00.000Z", created_at: "2026-12-03T10:00:01.000Z",
        message_text: "Subject: Peanuts\nDoes the meze plate have peanuts?",
        email_headers: { from: "Jane Doe <jane@guest.example>", subject: "Peanuts" },
      },
      { id: THEIRS, restaurant_id: OTHER, direction: "inbound", message_text: "not yours", email_headers: {} },
      {
        id: DELETED, restaurant_id: HOUSE, provider_id: null, kind: "guest", from_address: "jane@guest.example", to_addresses: [],
        direction: "inbound", sent_at: null, received_at: "2025-01-03T10:00:00.000Z", created_at: "2025-01-03T10:00:01.000Z",
        raw_deleted_at: "2026-12-01T00:00:00.000Z",
        message_text: "[The raw mail was deleted on 2026-12-01 ...]", email_headers: {},
      },
      { id: UNSENT, restaurant_id: HOUSE, direction: "outbound", sent_at: null, status: "QUEUED", message_text: "x", email_headers: {} },
    ],
    providers: [{ id: VENDOR, restaurant_id: HOUSE, name: "Ege Balik", contact_email: "orders@ege.example", primary_contact: null, deleted_at: null }],
    provider_contacts: [],
    analytics_insights: [],
    user_restaurant_access: [
      { user_id: CHEF, restaurant_id: HOUSE, is_active: true, valid_from: null, valid_until: null },
      { user_id: GONE, restaurant_id: HOUSE, is_active: true, valid_from: null, valid_until: "2026-01-01T00:00:00Z" },
    ],
    users: [
      { user_id: CHEF, name: "Ayse", email: "Chef@Lokanta.example" },
      { user_id: GONE, name: "Former", email: "former@lokanta.example" },
    ],
  });
  const redeem = jest.fn(async (_: unknown) => ({ sealId: "seal-1" }));
  const gates = [
    { assertMaySend: async () => ({ mode: "send", basis: "manager", grant: null, role: "manager" }), witnessGrantUse: async () => undefined },
    { redeem, issue: async () => ({ challenge: "c", expiresAt: "", action: "" }) },
  ] as [any, any];
  const sender = {
    resolve: async () => ({ sendable: true, words: "", address: "siparis@lokanta.example", kind: "grant", grant: null, undoMs: 0, ceremony: "undo" }),
  } as any;
  const svc = new HouseLettersService(db as any, sender, {} as any, gates[0], gates[1]);
  const queue = (dto: Record<string, unknown>, role: string | null = "manager") =>
    svc.queue({
      restaurantId: HOUSE,
      userId: ME,
      role,
      dto: { subject: "Fwd: Peanuts", body: "Chef, can you answer this?", forwardOf: LETTER, ...dto } as any,
    });
  const outbound = () => (db.tables.procurement_conversations as any[]).filter((r) => r.outbound_email_type === "HOUSE_LETTER");
  return { db, svc, queue, outbound, redeem };
}

describe("forwarding a letter (r112 g5)", () => {
  it("to a vendor in the book: the body is the words, then the stored letter under a Forwarded letter line", async () => {
    const t = build();
    await t.queue({ providerId: VENDOR, to: "orders@ege.example" });
    const [row] = t.outbound();
    expect(row.provider_id).toBe(VENDOR);
    expect(row.email_headers).toMatchObject({ to: "orders@ege.example", forward_of: LETTER });
    expect(row.message_text).toBe(
      [
        "Chef, can you answer this?",
        "",
        FORWARD_RULE_LINE,
        "From: Jane Doe <jane@guest.example>",
        "Date: Thu, 03 Dec 2026 10:00:00 GMT",
        "Subject: Peanuts",
        "To: siparis@lokanta.example",
        "",
        "Does the meze plate have peanuts?",
      ].join("\n"),
    );
    expect(row.content).toBe(row.message_text);
  });

  it("the seal holds which letter goes on, and a letter that is not a forward seals as it always did", async () => {
    const t = build();
    await t.queue({ providerId: VENDOR, to: "orders@ege.example" });
    expect((t.redeem.mock.calls[0][0] as any).args).toMatchObject({ forwardOf: LETTER });
    expect(houseLetterSealArgs({ providerId: VENDOR, to: "a@b.c", subject: "s", body: "b" })).not.toHaveProperty("forwardOf");
  });

  it("to the account address of a current member, filed under that member", async () => {
    const t = build();
    await t.queue({ to: "chef@lokanta.example" });
    const [row] = t.outbound();
    expect(row).toMatchObject({ provider_id: null, kind: "team", from_address: "chef@lokanta.example" });
    expect(row.email_headers.to).toBe("chef@lokanta.example");
  });

  it("refuses an address that is neither in the book nor a member's, and a former member's, and queues nothing", async () => {
    const t = build();
    await expect(t.queue({ to: "friend@elsewhere.example" })).rejects.toThrow(UnprocessableEntityException);
    await expect(t.queue({ to: "friend@elsewhere.example" })).rejects.toThrow(/not in this house's book and is not the account address/);
    await expect(t.queue({ to: "former@lokanta.example" })).rejects.toThrow(UnprocessableEntityException);
    await expect(t.queue({ providerId: VENDOR, to: "friend@elsewhere.example" })).rejects.toThrow(/not in this house's book for that vendor/);
    expect(t.outbound()).toHaveLength(0);
  });

  it("another house's letter is 404, the same as none; a letter that has not left is 422", async () => {
    const t = build();
    await expect(t.queue({ to: "chef@lokanta.example", forwardOf: THEIRS })).rejects.toThrow(NotFoundException);
    await expect(t.queue({ to: "chef@lokanta.example", forwardOf: UNSENT })).rejects.toThrow(/has not left the house/);
  });

  it("a letter whose words mail retention deleted is 422 and nothing is queued", async () => {
    const t = build();
    await expect(t.queue({ to: "chef@lokanta.example", forwardOf: DELETED })).rejects.toThrow(/deleted under the house's mail retention/);
    expect(t.outbound()).toHaveLength(0);
  });

  it("staff are refused (403) on the send and on the ask; a forward answers no letter", async () => {
    const t = build();
    await expect(t.queue({ to: "chef@lokanta.example" }, "staff")).rejects.toThrow(ForbiddenException);
    await expect(
      t.svc.ask({ restaurantId: HOUSE, userId: ME, dto: { providerId: VENDOR, to: "orders@ege.example", subject: "s", body: "b", forwardOf: LETTER } as any }),
    ).rejects.toThrow(ForbiddenException);
    await expect(t.queue({ to: "chef@lokanta.example", answers: LETTER })).rejects.toThrow(/answers no letter/);
    expect(t.outbound()).toHaveLength(0);
  });

  it("the members a forward may go to are the live ones, by account address", async () => {
    const t = build();
    expect(await t.svc.forwardMembers(HOUSE)).toEqual([{ name: "Ayse", email: "chef@lokanta.example" }]);
  });

  it("the preview shows the body the send would write", async () => {
    const t = build();
    const p = await t.svc.preview({
      restaurantId: HOUSE, userId: ME, role: "owner",
      dto: { to: "chef@lokanta.example", subject: "Fwd: Peanuts", body: "Chef?", forwardOf: LETTER } as any,
    });
    expect(p.to).toBe("chef@lokanta.example");
    expect(p.body).toContain(`${FORWARD_RULE_LINE}\nFrom: Jane Doe <jane@guest.example>`);
  });
});
