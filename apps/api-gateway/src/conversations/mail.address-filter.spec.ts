/**
 * r115 mail-gap g6: the mail of one house address.
 *
 * GET /mail/people?address= lists only the people with a letter that came to that address of the
 * house. It goes to list_mail_people as p_house_address, on the list read and on every name-search
 * read, only after it is proven to be one of THIS house's. GET /mail/addresses lists the ones that
 * have received a letter. Both are an owner's or a manager's; staff are refused (403).
 */
import { BadRequestException, ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { MailController } from "./mail.controller";
import { MailService } from "./mail.service";

const HOUSE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const USER = { userId: "aaaaaaaa-0000-4000-8000-000000000001", restaurantId: HOUSE };

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {
  integration_oauth_connections: [
    { restaurant_id: HOUSE, account_email: "Orders@House.example", revoked_at: "2026-11-01T00:00:00Z" },
    { restaurant_id: HOUSE, account_email: null },
    { restaurant_id: OTHER, account_email: "theirs@other.example" },
  ],
  restaurant_inbound_addresses: [
    { restaurant_id: HOUSE, address: "house@in.mudavym.example" },
    { restaurant_id: OTHER, address: "other@in.mudavym.example" },
  ],
  users: [{ email: "deniz@x.example", name: "Deniz", restaurant_id: HOUSE }],
};
let calls: Array<{ fn: string; args: Row }>;
let failing: string | null;
const from = (t: string) => {
  const filters: Array<(r: Row) => boolean> = [];
  const chain: any = new Proxy({}, {
    get: (_, k) => {
      if (k === "eq") return (c: string, v: unknown) => (filters.push((r) => r[c] === v), chain);
      if (k === "then") {
        const out = failing === t ? { data: null, error: { message: "boom" } } : { data: (tables[t] ?? []).filter((r) => filters.every((f) => f(r))), error: null };
        return (res: any, rej: any) => Promise.resolve(out).then(res, rej);
      }
      return () => chain;
    },
  });
  return chain;
};
const rpc = async (fn: string, args: Row) => {
  calls.push({ fn, args });
  if (failing === fn) return { data: null, error: { message: "boom" } };
  if (fn === "mail_house_addresses")
    return { data: [{ address: "orders@house.example", last_at: "2026-12-11T09:00:00Z" }, { address: "house@in.mudavym.example", last_at: "2026-12-01T09:00:00Z" }], error: null };
  return { data: [], error: null };
};
const controller = () => new MailController(new MailService({ supabase: { from, rpc } } as any, { get: () => undefined } as any));
const people = (address: unknown, role: string | null = "owner", over: { q?: string; mine?: string } = {}) =>
  controller().people(USER, role, undefined, undefined, undefined, over.q, undefined, undefined, over.mine, address);
const lists = () => calls.filter((c) => c.fn === "list_mail_people").map((c) => c.args);

beforeEach(() => {
  calls = [];
  failing = null;
});

describe("GET /mail/people?address= (r115 mail-gap g6)", () => {
  it.each([
    [" ORDERS@house.example ", "orders@house.example"], // a mailbox since disconnected: its letters stay
    ["house@in.mudavym.example", "house@in.mudavym.example"],
  ])("%s goes to SQL as one of this house's", async (asked, sent) => {
    await people(asked, "manager");
    expect(lists()[0]).toMatchObject({ p_restaurant_id: HOUSE, p_withhold_house_letters: false, p_house_address: sent });
  });

  it.each([undefined, ""])("no address (%p): the call is the one it was, and no address is read", async (none) => {
    failing = "integration_oauth_connections";
    await people(none);
    expect(lists().length).toBeGreaterThan(0);
    for (const args of lists()) expect(args).not.toHaveProperty("p_house_address");
  });

  it("a name found by search is read for the same address", async () => {
    await people("orders@house.example", "owner", { q: "deniz" });
    const named = lists().filter((a) => a.p_query === "deniz@x.example");
    expect(named).toHaveLength(1);
    expect(named[0]).toMatchObject({ p_house_address: "orders@house.example" });
  });

  it.each(["theirs@other.example", "other@in.mudavym.example", "nobody@x.example", "  ", ["orders@house.example"], "orders"])(
    "%p is not one of this house's: 400 in words, and no list is read",
    async (asked) => {
      await expect(people(asked)).rejects.toThrow(new BadRequestException("That address is not one of this house's. Nothing was listed."));
      expect(lists()).toHaveLength(0);
    },
  );

  it.each(["staff", null])("a caller who is %p is refused (403), before any address is read", async (role) => {
    await expect(people("orders@house.example", role)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(people("theirs@other.example", role)).rejects.toBeInstanceOf(ForbiddenException);
    expect(calls).toHaveLength(0);
  });

  it.each(["integration_oauth_connections", "restaurant_inbound_addresses"])("a failed read of %s is 503, never 'not yours'", async (table) => {
    failing = table;
    await expect(people("orders@house.example")).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(lists()).toHaveLength(0);
  });
});

describe("GET /mail/addresses (r115 mail-gap g6)", () => {
  it("lists this house's addresses that received a letter", async () => {
    expect(await controller().addresses(USER, "manager")).toEqual({
      addresses: [{ address: "orders@house.example", lastAt: "2026-12-11T09:00:00Z" }, { address: "house@in.mudavym.example", lastAt: "2026-12-01T09:00:00Z" }],
    });
    expect(calls).toEqual([{ fn: "mail_house_addresses", args: { p_restaurant_id: HOUSE } }]);
  });

  it("staff are refused (403), a session with no house too, and a failed read is 503", async () => {
    await expect(controller().addresses(USER, "staff")).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller().addresses({ userId: USER.userId, restaurantId: "" }, "owner")).rejects.toBeInstanceOf(ForbiddenException);
    expect(calls).toHaveLength(0);
    failing = "mail_house_addresses";
    await expect(controller().addresses(USER, "owner")).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
