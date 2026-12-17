/**
 * r114 mail-r113-8: the thread page says who each letter copied (ccAddresses),
 * apart from To, for an owner or a manager. Staff read the house's addresses
 * only as To and Cc together, so theirs is null. Null also when it was never
 * kept; empty when the letter copied nobody.
 */
import { MailService, storedCcOf } from "./mail.service";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const PROVIDER = "bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb";

function svcWith(who: Record<string, unknown>[]) {
  const row = (id: string, dir: string) => ({ id, provider_id: PROVIDER, provider_name: "Fikri", direction: dir, channel: "email", message_text: "Hi", ai_generated: false, status: "DELIVERED", received_at: "2027-01-05 11:00:00+00", created_at: "2027-01-05 11:00:00+00", at: "2027-01-05 11:00:00+00", thread_subject: "Prices", thread_waiting: false });
  const rows = who.map((w) => row(String(w.id), String(w.direction ?? "inbound")));
  const answer = (name: string, kind: string) => (kind === "rpc" ? rows : name === "procurement_conversations" ? who : []);
  const chain = (name: string, kind: string): any =>
    new Proxy({}, { get: (_t, m: string) => (m === "then" ? (ok: any) => Promise.resolve({ data: answer(name, kind), error: null }).then(ok) : () => chain(name, kind)) });
  return new MailService({ supabase: { from: (n: string) => chain(n, "from"), rpc: (n: string) => chain(n, "rpc") } } as any, { get: () => undefined } as any);
}

const copied = { id: "L1", kind: "vendor", direction: "inbound", from_address: "fikri@fikri.example", to_addresses: ["house@x.example", "ali@x.example"], cc: ["Ali@x.example"] };
const ask = { key: "gm:t1", with: `vendor:${PROVIDER}` };

describe("the thread page says who a letter copied", () => {
  it("to a manager, apart from To", async () => {
    const page = await svcWith([copied]).getThread(HOUSE, "manager", ask);
    expect(page.messages[0].ccAddresses).toEqual(["ali@x.example"]);
    expect(page.messages[0].toAddresses).toEqual(["house@x.example", "ali@x.example"]);
  });

  it("not to staff, who still read To and Cc together", async () => {
    const page = await svcWith([copied]).getThread(HOUSE, "staff", ask);
    expect(page.messages).toHaveLength(1);
    expect(page.messages[0].ccAddresses).toBeNull();
    expect(page.messages[0].toAddresses).toEqual(["house@x.example", "ali@x.example"]);
  });

  it("as not known for a letter stored before it was kept", async () => {
    const page = await svcWith([{ ...copied, cc: null }]).getThread(HOUSE, "owner", ask);
    expect(page.messages[0].ccAddresses).toBeNull();
  });

  it("as nobody for a letter the composer wrote with no one copied", async () => {
    const page = await svcWith([{ ...copied, direction: "outbound", cc: null, written_by: "u1" }]).getThread(HOUSE, "owner", ask);
    expect(page.messages[0].ccAddresses).toEqual([]);
  });

  it("keeps only addresses, and does not guess for an inbound letter with no list", () => {
    expect(storedCcOf({ direction: "inbound", cc: ["A@x.example", 7, "no-at"] })).toEqual(["a@x.example"]);
    expect(storedCcOf({ direction: "inbound", cc: null, written_by: "u1" })).toBeNull();
    expect(storedCcOf({ direction: "outbound", cc: null })).toBeNull();
  });
});
