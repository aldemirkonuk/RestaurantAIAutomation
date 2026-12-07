import { RabbitMqBridgeService, ccOf } from "./rabbitmq-bridge.service";

/**
 * r114 mail-r113-8: an inbound letter keeps who was copied apart from To.
 * `to_addresses` holds To and Cc as one list; `email_headers.cc` is the Cc
 * line alone, read from Gmail's own full header map on both the team-and-guest
 * and the vendor path. The address webhook's map leaves To and Cc out, so its
 * letters keep no Cc rather than a false "nobody".
 */

const HOUSE = "11111111-1111-4111-8111-111111111111";
const GRANT = "22222222-2222-4222-8222-222222222222";
const PROVIDER = "33333333-3333-4333-8333-333333333333";

function harness(opts: { existing?: boolean } = {}) {
  const inserts: Array<{ table: string; body: Record<string, any> }> = [];
  const tables: string[] = [];
  const from = (table: string) => {
    tables.push(table);
    const b: any = {};
    for (const m of ["select", "eq", "ilike", "not", "order", "limit", "is", "in"]) {
      b[m] = () => b;
    }
    b.insert = (body: Record<string, any>) => {
      inserts.push({ table, body });
      return b;
    };
    const result = () => {
      if (table === "providers") return { data: [{ id: PROVIDER, restaurant_id: HOUSE, name: "Fikri" }], error: null };
      if (table === "procurement_conversations" && !inserts.length) {
        return { data: opts.existing ? [{ id: "x" }] : [], error: null };
      }
      return { data: [], error: null };
    };
    b.single = () => Promise.resolve({ data: { id: "row-1" }, error: null });
    b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve);
    return b;
  };
  const db = { supabase: { from } };
  const gateway = { emitRestaurantNotification: jest.fn(), emitConversationUpdated: jest.fn() };
  const responder = { analyzeAndDraftReply: jest.fn(), persistManagerNotification: jest.fn() };
  const promotions = { extractAndStore: jest.fn() };
  const prospects = { captureFromColdEmail: jest.fn(), domainOf: () => "d" };
  const bridge = new RabbitMqBridgeService(
    { get: () => undefined } as any,
    gateway as any,
    db as any,
    responder as any,
    promotions as any,
    prospects as any,
  );
  return { bridge, inserts, tables, gateway, responder, promotions, prospects };
}

const event = (over: Record<string, unknown> = {}) => ({
  payload: {
    restaurant_id: HOUSE,
    from: "Guest <guest@diner.example>",
    subject: "A table for six",
    body: "Saturday at eight?",
    gmail_message_id: "gm-1",
    gmail_thread_id: "gt-1",
    received_at: "2026-11-19T10:00:00.000Z",
    source: "house-inbox",
    mirrored_by_grant_id: GRANT,
    house_mail_kind: "guest",
    from_address: "guest@diner.example",
    to_addresses: ["Owner@House.example", "owner@house.example", "not-an-address"],
    headers: { "authentication-results": "mx.google.com; dkim=pass header.i=@diner.example; dmarc=pass" },
    ...over,
  },
});

const COPIED = { from: "Guest <guest@diner.example>", to: "owner@house.example", cc: '"Ali" <Ali@House.example>, b@x.example' };

describe("an inbound letter keeps its Cc line", () => {
  it("on the team-and-guest path", async () => {
    const h = harness();
    await (h.bridge as any).handleInboundEmail(event({ headers: COPIED }));
    expect(h.inserts[0].body.email_headers.cc).toEqual(["ali@house.example", "b@x.example"]);
  });

  it("on the vendor path", async () => {
    const h = harness();
    await (h.bridge as any).handleInboundEmail(
      event({ house_mail_kind: "vendor", from: "Fikri <fikri@fikritarim.com>", headers: { ...COPIED, from: "Fikri <fikri@fikritarim.com>" } }),
    );
    const row = h.inserts.find((i) => i.table === "procurement_conversations")!;
    expect(row.body.email_headers.cc).toEqual(["ali@house.example", "b@x.example"]);
  });

  it("as an empty list when Gmail's map names no Cc", async () => {
    const h = harness();
    await (h.bridge as any).handleInboundEmail(event({ headers: { from: "Guest <guest@diner.example>" } }));
    expect(h.inserts[0].body.email_headers.cc).toEqual([]);
  });

  it("not at all from the address webhook, or from a map with no From", () => {
    expect(ccOf("inbound-domain", COPIED)).toBeUndefined();
    expect(ccOf("house-inbox", { cc: "b@x.example" })).toBeUndefined();
    expect(ccOf("house-inbox", COPIED)).toEqual(["ali@house.example", "b@x.example"]);
  });

  it("and a letter from the address webhook is stored with no cc key", async () => {
    const h = harness();
    await (h.bridge as any).handleInboundEmail(event({ source: "inbound-domain", headers: COPIED }));
    expect(h.inserts[0].body.email_headers).not.toHaveProperty("cc");
  });
});
