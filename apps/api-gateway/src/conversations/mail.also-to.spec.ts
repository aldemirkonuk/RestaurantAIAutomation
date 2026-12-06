/**
 * r112 mail-gap g1: the thread page offers an owner or a manager the people the letter a reply
 * would answer went to (alsoTo), as stored, minus the house's own mailbox and the writer; on the
 * newest page only. The queue checks the same rule again (house-letters.also-to.spec.ts).
 */
import { MailService } from "./mail.service";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const ANSWERED = "eeeeeeee-0000-4000-8000-eeeeeeeeeeee";
const GUEST = "jane@x.example";
const COLLEAGUE = "ali@x.example";

describe("the thread page offers the others to an owner or a manager", () => {
  // Recording fake as mail.every-kind.spec.ts: every read answers from `answer`.
  const row = { id: "L1", provider_id: null, direction: "inbound", channel: "email", message_text: "Hi", ai_generated: false, status: "DELIVERED", received_at: "2027-01-05 11:00:00+00", created_at: "2027-01-05 11:00:00+00", at: "2027-01-05 11:00:00+00", thread_subject: "Rota", thread_waiting: false };
  const who = { id: "L1", kind: "guest", from_address: GUEST, to_addresses: ["house@x.example", COLLEAGUE, "Jane@X.example"] };
  const answer = (name: string, kind: string) =>
    kind === "rpc" ? [row] : name === "procurement_conversations" ? [who] : name === "integration_oauth_connections" ? [{ account_email: "House@x.example", restaurant_id: HOUSE }] : [];
  const chain = (name: string, kind: string): any =>
    new Proxy({}, { get: (_t, m: string) => (m === "then" ? (ok: any) => Promise.resolve({ data: answer(name, kind), error: null }).then(ok) : () => chain(name, kind)) });
  const svc = () =>
    new MailService({ supabase: { from: (n: string) => chain(n, "from"), rpc: (n: string) => chain(n, "rpc") } } as any, { get: () => undefined } as any);

  it("names the people their letter went to, without the house or the writer", async () => {
    const page = await svc().getThread(HOUSE, "owner", { key: "gm:t1", with: `guest:${GUEST}` });
    expect(page.alsoTo).toEqual([COLLEAGUE]);
  });

  it("offers no one on an older page", async () => {
    const before = Buffer.from(JSON.stringify(["2027-01-06 00:00:00+00", ANSWERED])).toString("base64url");
    const page = await svc().getThread(HOUSE, "owner", { key: "gm:t1", with: `guest:${GUEST}`, before });
    expect(page.alsoTo ?? []).toEqual([]);
  });
});
