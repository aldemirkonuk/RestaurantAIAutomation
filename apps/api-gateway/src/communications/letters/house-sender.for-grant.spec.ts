/**
 * r111 mail-gap g1: HouseSenderService.forGrant, the sending identity of the
 * mailbox a letter came in through. A send grant is called that mailbox only
 * when it IS the reading grant or records the same address; otherwise it is
 * the same person's sending mailbox, and the address their letter came to is
 * never printed as its From. Another person's grant, another house's grant
 * and a revoked grant are never used; two candidates are ambiguous, never a
 * guess. The filtering fake database, so the house and revocation filters
 * are what refuse.
 */
import { HouseSenderService, GMAIL_SEND_SCOPE } from "./house-sender.service";
import { GMAIL_READ_SCOPE } from "../inbox/house-inbox-flag";
import { fakeDb } from "../mail-setup/fake-db.testing";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb";
const MGR = "dddddddd-0000-4000-8000-000000000001";
const AYSE = "dddddddd-0000-4000-8000-000000000002";
const SEND_MGR = "f0000000-0000-4000-8000-000000000001";
const READ_AYSE = "f0000000-0000-4000-8000-000000000002";
const SEND_AYSE = "f0000000-0000-4000-8000-000000000003";
const READ_THEIRS = "f0000000-0000-4000-8000-000000000004";

const g = (id: string, user: string, scopes: string[], email: string | null = null, house = HOUSE) => ({
  id,
  user_id: user,
  integration_id: scopes.includes(GMAIL_SEND_SCOPE) ? "gmail_send" : "gmail_read",
  provider: "google",
  account_email: email,
  scopes,
  restaurant_id: house,
  revoked_at: null,
  connected_at: "2026-11-01T00:00:00Z",
});

describe("HouseSenderService.forGrant", () => {
  const sender = (rows: unknown[]) =>
    new HouseSenderService(fakeDb({ integration_oauth_connections: { rows: rows as any[] }, users: { rows: [] } }) as any, {
      get: () => undefined,
    } as any);

  it("a send grant recording the reading mailbox's own address is that mailbox: their_letter, with its address", async () => {
    const got = await sender([
      g(READ_AYSE, AYSE, [GMAIL_READ_SCOPE], "orders@lokanta.test"),
      g(SEND_AYSE, AYSE, [GMAIL_SEND_SCOPE], "Orders@Lokanta.test"),
    ]).forGrant(HOUSE, MGR, READ_AYSE);
    expect(got.reason).toBe("their_letter");
    expect(got.identity?.address).toBe("Orders@Lokanta.test");
    expect(got.cameTo).toBe("orders@lokanta.test");
  });

  it("the address their letter came to is never printed as an unrecorded send grant's From", async () => {
    const got = await sender([
      g(READ_AYSE, AYSE, [GMAIL_READ_SCOPE], "orders@lokanta.test"),
      g(SEND_AYSE, AYSE, [GMAIL_SEND_SCOPE], null),
    ]).forGrant(HOUSE, MGR, READ_AYSE);
    expect(got.reason).toBe("same_person");
    expect(got.identity?.address).toBeNull();
    expect(got.identity?.grant?.connectionId).toBe(SEND_AYSE);
  });

  it("another person's sending grant is never borrowed for the reading mailbox", async () => {
    const got = await sender([g(READ_AYSE, AYSE, [GMAIL_READ_SCOPE]), g(SEND_MGR, MGR, [GMAIL_SEND_SCOPE])]).forGrant(
      HOUSE,
      MGR,
      READ_AYSE,
    );
    expect(got.identity).toBeNull();
    expect(got.reason).toBe("mailbox_gone");
  });

  it("two unrecorded sending grants of that person are ambiguous, never a guess", async () => {
    const got = await sender([
      g(READ_AYSE, AYSE, [GMAIL_READ_SCOPE]),
      g(SEND_AYSE, AYSE, [GMAIL_SEND_SCOPE]),
      g(SEND_MGR, AYSE, [GMAIL_SEND_SCOPE]),
    ]).forGrant(HOUSE, MGR, READ_AYSE);
    expect(got.identity).toBeNull();
    expect(got.reason).toBe("ambiguous");
  });

  it("another house's reading grant is never found for this house", async () => {
    const got = await sender([
      g(READ_THEIRS, AYSE, [GMAIL_READ_SCOPE], null, OTHER),
      g(SEND_AYSE, AYSE, [GMAIL_SEND_SCOPE]),
    ]).forGrant(HOUSE, MGR, READ_THEIRS);
    expect(got.identity).toBeNull();
    expect(got.reason).toBe("mailbox_gone");
  });

  it("a revoked reading grant is gone", async () => {
    const revoked = { ...g(READ_AYSE, AYSE, [GMAIL_READ_SCOPE]), revoked_at: "2026-11-20T00:00:00Z" };
    const got = await sender([revoked, g(SEND_AYSE, AYSE, [GMAIL_SEND_SCOPE])]).forGrant(HOUSE, MGR, READ_AYSE);
    expect(got.reason).toBe("mailbox_gone");
  });

});
