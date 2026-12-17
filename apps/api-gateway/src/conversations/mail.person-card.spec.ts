/**
 * r113 mail-gap g1: GET /mail/person says who one person is. The counts come
 * from one SQL aggregate (mail_person_addresses, proved on real Postgres by
 * supabase/tests/20290406112000_*), so a vendor with more than 1000 letters
 * is counted whole; this spec pins what the gateway asks and passes on, and
 * the 404 that never tells "not yours" from "not there".
 */
import { NotFoundException } from "@nestjs/common";
import { MailController } from "./mail.controller";
import { MailService } from "./mail.service";
import { PERSON_NOT_FOUND } from "./mail.person";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const VENDOR = "c0000000-0000-4000-8000-000000000001";

type Call = { table: string; kind: "from" | "rpc"; args: any[]; ops: Array<[string, any[]]> };

function fake(opts: {
  exists?: boolean;
  rows?: any[];
  contacts?: any[];
  /** The house the vendor's provider row belongs to; contacts are returned only to that house. */
  providerHouse?: string | null;
  openOrders?: number;
  zone?: string | null;
  fail?: string;
}) {
  const calls: Call[] = [];
  const answer = (c: Call) => {
    if (opts.fail && c.table === opts.fail) return { data: null, error: { message: "boom" } };
    if (c.kind === "rpc") return { data: opts.rows ?? [], error: null };
    if (c.table === "procurement_conversations") return { data: opts.exists === false ? [] : [{ id: "L1" }], error: null };
    if (c.table === "restaurants") return { data: { timezone: opts.zone ?? "Europe/Istanbul", country: "TR" }, error: null };
    if (c.table === "provider_contacts") {
      if (opts.providerHouse === undefined) return { data: opts.contacts ?? [], error: null };
      const proof = c.ops.find(([m, a]) => m === "eq" && a[0] === "providers.restaurant_id");
      return { data: proof && proof[1][1] === opts.providerHouse ? (opts.contacts ?? []) : [], error: null };
    }
    if (c.table === "procurement_orders") return { data: null, count: opts.openOrders ?? 0, error: null };
    return { data: [], error: null };
  };
  const chain = (c: Call): any =>
    new Proxy(
      {},
      {
        get: (_t, m: string) =>
          m === "then"
            ? (ok: any, bad: any) => Promise.resolve(answer(c)).then(ok, bad)
            : (...a: any[]) => {
                c.ops.push([m, a]);
                return chain(c);
              },
      },
    );
  const db = {
    from: (t: string) => {
      const c: Call = { table: t, kind: "from", args: [], ops: [] };
      calls.push(c);
      return chain(c);
    },
    rpc: (t: string, args: any) => {
      const c: Call = { table: t, kind: "rpc", args: [args], ops: [] };
      calls.push(c);
      return chain(c);
    },
  };
  const svc = new MailService({ supabase: db } as any, { get: () => undefined } as any);
  return { svc, calls, ctl: new MailController(svc) };
}

const ROWS = [
  { side: "from", address: "sales@v.example", letters: 1200, last_at: "2027-01-01 20:00:00+00" },
  { side: "from", address: "billing@v.example", letters: 3, last_at: "2027-02-03 09:00:00+00" },
  { side: "none", address: null, letters: 2, last_at: "2026-01-02 09:00:00+00" },
  { side: "to", address: "h-door@in.example", letters: 1203, last_at: "2027-02-03 09:00:00+00" },
];

describe("GET /mail/person", () => {
  it("passes on the SQL's whole counts, the house zone, the contacts and the open orders", async () => {
    const { ctl, calls } = fake({
      rows: ROWS,
      contacts: [{ name: "Ayşe", email: "ayse@v.example", phone: null, role: "Sales", is_primary: true }],
      openOrders: 2,
    });
    const card = await ctl.person({ userId: "u1", restaurantId: HOUSE }, "owner", `vendor:${VENDOR.toUpperCase()}`);
    expect(card).toEqual({
      key: `vendor:${VENDOR}`,
      zone: "Europe/Istanbul",
      writesFrom: [
        { address: "sales@v.example", letters: 1200, lastAt: "2027-01-01 20:00:00+00" },
        { address: "billing@v.example", letters: 3, lastAt: "2027-02-03 09:00:00+00" },
      ],
      lettersWithNoAddress: 2,
      writesTo: [{ address: "h-door@in.example", letters: 1203, lastAt: "2027-02-03 09:00:00+00" }],
      vendor: {
        providerId: VENDOR,
        contacts: [{ name: "Ayşe", email: "ayse@v.example", phone: null, role: "Sales", primary: true }],
        openOrders: 2,
      },
    });
    const rpc = calls.find((c) => c.kind === "rpc")!;
    expect(rpc.table).toBe("mail_person_addresses");
    expect(rpc.args[0]).toEqual({
      p_restaurant_id: HOUSE,
      p_provider_id: VENDOR,
      p_kind: null,
      p_address: null,
      p_withhold_house_letters: false,
    });
    // Counted by the database, never by reading rows: no letters are read here.
    expect(calls.filter((c) => c.table === "procurement_conversations").every((c) => c.ops.some(([m, a]) => m === "limit" && a[0] === 1))).toBe(true);
    const orders = calls.find((c) => c.table === "procurement_orders")!;
    expect(orders.ops).toContainEqual(["select", ["id", { count: "exact", head: true }]]);
    expect(orders.ops).toContainEqual(["eq", ["restaurant_id", HOUSE]]);
    expect(orders.ops).toContainEqual(["eq", ["provider_id", VENDOR]]);
    expect(orders.ops).toContainEqual(["not", ["status", "in", "(DELIVERED,COMPLETED,CANCELLED,REJECTED,FAILED)"]]);
    const exists = calls.find((c) => c.table === "procurement_conversations")!;
    expect(exists.ops).toContainEqual(["eq", ["restaurant_id", HOUSE]]);
  });

  it("proves the provider is this house's before it gives any contact (no restaurant_id on provider_contacts)", async () => {
    const contacts = [{ name: "Ayşe", email: "ayse@v.example", phone: "+90 555", role: "Sales", is_primary: true }];
    const own = fake({ rows: ROWS, contacts, providerHouse: HOUSE });
    const card = await own.ctl.person({ userId: "u1", restaurantId: HOUSE }, "owner", `vendor:${VENDOR}`);
    expect(card.vendor!.contacts).toHaveLength(1);
    const q = own.calls.find((c) => c.table === "provider_contacts")!;
    expect(q.ops).toContainEqual(["select", ["name, email, phone, role, is_primary, providers!inner(restaurant_id)"]]);
    expect(q.ops).toContainEqual(["eq", ["providers.restaurant_id", HOUSE]]);

    // A letter in this house names a provider that belongs to another house, or to none (NULL).
    for (const providerHouse of ["bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb", null]) {
      const other = fake({ rows: ROWS, contacts, providerHouse });
      const seen = await other.ctl.person({ userId: "u1", restaurantId: HOUSE }, "staff", `vendor:${VENDOR}`);
      expect(seen.vendor!.contacts).toEqual([]);
    }
  });

  it("asks about the caller's own house only, from the token", async () => {
    const { ctl, calls } = fake({ rows: ROWS });
    await ctl.person({ userId: "u1", restaurantId: HOUSE }, "owner", `vendor:${VENDOR}`);
    for (const c of calls.filter((x) => ["procurement_conversations", "procurement_orders"].includes(x.table))) {
      expect(c.ops).toContainEqual(["eq", ["restaurant_id", HOUSE]]);
    }
    expect(calls.find((c) => c.kind === "rpc")!.args[0].p_restaurant_id).toBe(HOUSE);
  });

  it("gives staff the vendor's addresses but never the house's own, and withholds house drafts", async () => {
    const { ctl, calls } = fake({ rows: ROWS });
    const card = await ctl.person({ userId: "u2", restaurantId: HOUSE }, "staff", `vendor:${VENDOR}`);
    expect(card.writesTo).toBeNull();
    expect(card.writesFrom).toHaveLength(2);
    expect(calls.find((c) => c.kind === "rpc")!.args[0].p_withhold_house_letters).toBe(true);
    const exists = calls.find((c) => c.table === "procurement_conversations")!;
    expect(exists.ops.filter(([m]) => m === "or")).toHaveLength(2);
  });

  it.each([
    ["a guest key to staff", "staff", "guest:jane@x.example", true],
    ["a team key to staff", "server", "team:deniz@h.example", true],
    ["another house's vendor (no mail here)", "owner", `vendor:${VENDOR}`, false],
    ["a malformed key", "owner", "vendor:not-a-uuid", true],
    ["no key", "owner", undefined, true],
  ])("answers %s with the person page's own 404 words", async (_l, role, key, exists) => {
    const { ctl } = fake({ rows: ROWS, exists: exists as boolean });
    const p = ctl.person({ userId: "u1", restaurantId: HOUSE }, role as string, key as string | undefined);
    await expect(p).rejects.toBeInstanceOf(NotFoundException);
    await expect(p).rejects.toThrow(PERSON_NOT_FOUND);
  });

  it("never asks the database about a person staff may not read", async () => {
    const { ctl, calls } = fake({ rows: ROWS });
    await expect(ctl.person({ userId: "u2", restaurantId: HOUSE }, "staff", "guest:jane@x.example")).rejects.toThrow(PERSON_NOT_FOUND);
    expect(calls).toHaveLength(0);
  });

  it("reads a guest for an owner by kind and address, with no vendor block", async () => {
    const { ctl, calls } = fake({ rows: [{ side: "from", address: "jane@x.example", letters: 2, last_at: "2027-01-06 10:00:00+00" }] });
    const card = await ctl.person({ userId: "u1", restaurantId: HOUSE }, "manager", "guest:Jane@X.example");
    expect(card.key).toBe("guest:jane@x.example");
    expect(card.vendor).toBeNull();
    expect(card.writesTo).toEqual([]);
    expect(calls.find((c) => c.kind === "rpc")!.args[0]).toMatchObject({ p_provider_id: null, p_kind: "guest", p_address: "jane@x.example" });
    expect(calls.some((c) => c.table === "provider_contacts" || c.table === "procurement_orders")).toBe(false);
  });

  it.each(["procurement_conversations", "mail_person_addresses", "provider_contacts", "procurement_orders", "restaurants"])(
    "says a failed %s read in words (503), never an empty card",
    async (table) => {
      const { ctl } = fake({ rows: ROWS, fail: table });
      await expect(ctl.person({ userId: "u1", restaurantId: HOUSE }, "owner", `vendor:${VENDOR}`)).rejects.toMatchObject({ status: 503 });
    },
  );

  it("a session with no house is refused before any read", async () => {
    const { ctl, calls } = fake({ rows: ROWS });
    expect(() => ctl.person({ userId: "u1", restaurantId: "" }, "owner", `vendor:${VENDOR}`)).toThrow();
    expect(calls).toHaveLength(0);
  });
});
