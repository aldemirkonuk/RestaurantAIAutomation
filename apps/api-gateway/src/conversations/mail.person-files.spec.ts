/**
 * r113 mail-gap g2: GET /mail/person/files lists every file one person's
 * letters carried, 50 a page. Which files is decided in SQL (mail_person_files,
 * proved on real Postgres by supabase/tests/20290406112100_*); this spec pins
 * what the gateway asks, the page and its next link, and the 404 that never
 * tells "not yours" from "not there".
 */
import { BadRequestException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { MailController } from "./mail.controller";
import { MailService } from "./mail.service";
import { PERSON_FILES_NOT_FOUND, PERSON_FILES_PAGE } from "./mail.person-files";
import { encodeMailCursor } from "./mail.read-rules";

const HOUSE = "aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa";
const VENDOR = "c0000000-0000-4000-8000-000000000001";
const USER = { userId: "u1", restaurantId: HOUSE } as any;

type Call = { table: string; kind: "from" | "rpc"; args: any[]; ops: Array<[string, any[]]> };

function fake(opts: { exists?: boolean; rows?: any[]; zone?: string | null; fail?: string } = {}) {
  const calls: Call[] = [];
  const answer = (c: Call) => {
    if (opts.fail && c.table === opts.fail) return { data: null, error: { message: "boom" } };
    if (c.kind === "rpc") return { data: opts.rows ?? [], error: null };
    if (c.table === "procurement_conversations") return { data: opts.exists === false ? [] : [{ id: "L1" }], error: null };
    if (c.table === "restaurants") return { data: opts.zone === null ? { timezone: null, country: null } : { timezone: "Europe/Istanbul", country: "TR" }, error: null };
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
  return { calls, ctl: new MailController(svc) };
}

const id = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n),
  filename: `file-${n}.pdf`,
  mime_type: "application/pdf",
  size_bytes: 1000 + n,
  bytes_deleted_at: null,
  at: `2027-02-01 09:${String(59 - (n % 60)).padStart(2, "0")}:00+00`,
  letter_id: "a0000000-0000-4000-8000-000000000001",
  letter_at: "2027-02-01 09:00:00+00",
  letter_direction: "inbound",
  thread_key: "gm:v1",
  ...over,
});
const rpcOf = (calls: Call[]) => calls.find((c) => c.kind === "rpc")!;

describe("GET /mail/person/files", () => {
  it("asks the SQL for one page and one more, for the vendor named, unwithheld for an owner", async () => {
    const { ctl, calls } = fake({ rows: [row(1)] });
    const page = await ctl.personFiles(USER, "owner", `vendor:${VENDOR.toUpperCase()}`);
    const rpc = rpcOf(calls);
    expect(rpc.table).toBe("mail_person_files");
    expect(rpc.args[0]).toEqual({
      p_restaurant_id: HOUSE,
      p_person_key: `vendor:${VENDOR}`,
      p_withhold_house_letters: false,
      p_before: null,
      p_before_id: null,
      p_limit: PERSON_FILES_PAGE + 1,
    });
    expect(PERSON_FILES_PAGE).toBe(50);
    expect(page).toEqual({
      key: `vendor:${VENDOR}`,
      zone: "Europe/Istanbul",
      next: null,
      files: [
        {
          id: id(1),
          filename: "file-1.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1001,
          removedAt: null,
          at: "2027-02-01 09:58:00+00",
          letter: { id: "a0000000-0000-4000-8000-000000000001", at: "2027-02-01 09:00:00+00", direction: "inbound", threadKey: "gm:v1" },
        },
      ],
    });
  });

  it("staff read withheld, as on the thread page", async () => {
    const { ctl, calls } = fake();
    await ctl.personFiles(USER, "staff", `vendor:${VENDOR}`);
    expect(rpcOf(calls).args[0].p_withhold_house_letters).toBe(true);
    const exists = calls.find((c) => c.table === "procurement_conversations")!;
    expect(exists.ops).toContainEqual(["or", ["status.is.null,status.neq.HOUSE_DRAFT"]]);
    expect(exists.ops).toContainEqual(["or", ["status.is.null,status.neq.HOUSE_CANCELLED"]]);
  });

  it("51 rows are 50 shown and a next link at the 50th; 50 rows are no next link", async () => {
    const many = Array.from({ length: 51 }, (_, i) => row(i + 1));
    const a = await fake({ rows: many }).ctl.personFiles(USER, "owner", `vendor:${VENDOR}`);
    expect(a.files).toHaveLength(50);
    expect(a.next).toBe(encodeMailCursor(many[49].at, many[49].id));
    const b = await fake({ rows: many.slice(0, 50) }).ctl.personFiles(USER, "owner", `vendor:${VENDOR}`);
    expect(b.files).toHaveLength(50);
    expect(b.next).toBeNull();
  });

  it("the next link becomes the SQL's keyset", async () => {
    const { ctl, calls } = fake();
    const cur = encodeMailCursor("2027-02-01 09:00:00+00", id(7).toUpperCase());
    await ctl.personFiles(USER, "owner", `vendor:${VENDOR}`, cur);
    expect(rpcOf(calls).args[0]).toMatchObject({ p_before: "2027-02-01 09:00:00+00", p_before_id: id(7) });
  });

  it("a link this list did not make is a 400, never a first page", async () => {
    const { ctl } = fake();
    await expect(ctl.personFiles(USER, "owner", `vendor:${VENDOR}`, "nope!")).rejects.toBeInstanceOf(BadRequestException);
    const notAnId = encodeMailCursor("2027-02-01 09:00:00+00", "gm:v1");
    await expect(ctl.personFiles(USER, "owner", `vendor:${VENDOR}`, notAnId)).rejects.toBeInstanceOf(BadRequestException);
  });

  it("a guest for an owner: the address lower-cased, from that address", async () => {
    const { ctl, calls } = fake();
    const page = await ctl.personFiles(USER, "manager", "guest:Jane@X.example");
    expect(page.key).toBe("guest:jane@x.example");
    expect(rpcOf(calls).args[0].p_person_key).toBe("guest:jane@x.example");
    const exists = calls.find((c) => c.table === "procurement_conversations")!;
    expect(exists.ops).toContainEqual(["eq", ["kind", "guest"]]);
    expect(exists.ops).toContainEqual(["eq", ["from_address", "jane@x.example"]]);
  });

  it.each([
    ["staff asking about a guest", "staff", "guest:jane@x.example"],
    ["staff asking about a team member", "staff", "team:sam@h.example"],
    ["a malformed key", "owner", "vendor:nope"],
    ["no key", "owner", undefined],
  ])("%s is 404 in the person page's words, and nothing is read", async (_l, role, key) => {
    const { ctl, calls } = fake();
    const p = ctl.personFiles(USER, role as string, key as any);
    await expect(p).rejects.toBeInstanceOf(NotFoundException);
    await expect(p).rejects.toThrow(PERSON_FILES_NOT_FOUND);
    expect(calls).toHaveLength(0);
  });

  it("a person this house has no mail with (another house's vendor) is the same 404", async () => {
    const { ctl, calls } = fake({ exists: false, rows: [row(1)] });
    await expect(ctl.personFiles(USER, "owner", `vendor:${VENDOR}`)).rejects.toThrow(PERSON_FILES_NOT_FOUND);
    expect(calls.find((c) => c.table === "procurement_conversations")!.ops).toContainEqual(["eq", ["restaurant_id", HOUSE]]);
  });

  it("an outbound letter, a removed file and a file with no name pass through in words", async () => {
    const { ctl } = fake({
      rows: [row(1, { letter_direction: "outbound", bytes_deleted_at: "2027-03-01 00:00:00+00", filename: "  ", size_bytes: null })],
      zone: null,
    });
    const page = await ctl.personFiles(USER, "owner", `vendor:${VENDOR}`);
    expect(page.zone).toBeNull();
    expect(page.files[0]).toMatchObject({
      filename: "A file with no name",
      sizeBytes: null,
      removedAt: "2027-03-01 00:00:00+00",
      letter: { direction: "outbound" },
    });
  });

  it.each(["procurement_conversations", "mail_person_files"])("a failed %s read is a 503, never an empty list", async (t) => {
    const { ctl } = fake({ fail: t });
    await expect(ctl.personFiles(USER, "owner", `vendor:${VENDOR}`)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
