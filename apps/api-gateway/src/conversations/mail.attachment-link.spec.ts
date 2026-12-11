/**
 * GET /mail/attachments/:id/link (r28 mail gap 13; r114 mail-r113-6): a file
 * is only reachable through a letter the caller may read. Staff read vendor
 * letters only (mail_thread_letters withholds team and guest threads), so a
 * guest or team letter's file is "not in this house's mail" to them, the same
 * answer as another house's file. Owners and managers get the link.
 *
 * The fake database filters stored rows by the .eq() and status .or() calls
 * the service makes, so dropping a predicate changes the answer.
 */
import { NotFoundException } from "@nestjs/common";
import { ATTACHMENT_NOT_FOUND, MailService } from "./mail.service";

const HOUSE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HOUSE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const id = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fileId = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Row = Record<string, unknown>;

const letters: Row[] = [
  { id: id(1), restaurant_id: HOUSE_A, kind: "vendor", status: null },
  { id: id(2), restaurant_id: HOUSE_A, kind: "guest", status: null },
  { id: id(3), restaurant_id: HOUSE_A, kind: "team", status: null },
  { id: id(4), restaurant_id: HOUSE_A, kind: "vendor", status: "HOUSE_DRAFT" },
  { id: id(5), restaurant_id: HOUSE_B, kind: "vendor", status: null },
];
const files: Row[] = letters.map((l, i) => ({
  id: fileId(i + 1),
  conversation_id: l.id,
  filename: `file-${i + 1}.pdf`,
  mime_type: "application/pdf",
  storage_path: `p/${i + 1}.pdf`,
  bytes_deleted_at: null,
}));

function query(rows: Row[]): any {
  let out = rows.slice();
  const q: any = {
    select: () => q,
    eq: (col: string, v: unknown) => {
      out = out.filter((r) => r[col] === v);
      return q;
    },
    // "status.is.null,status.neq.HOUSE_DRAFT"
    or: (expr: string) => {
      const neq = /status\.neq\.(\w+)/.exec(expr)?.[1];
      out = out.filter((r) => r.status === null || r.status !== neq);
      return q;
    },
    limit: (n: number) => Promise.resolve({ data: out.slice(0, n), error: null }),
  };
  return q;
}

function service(): MailService {
  const supabase = {
    from: (t: string) =>
      query(t === "conversation_attachments" ? files : t === "procurement_conversations" ? letters : []),
    storage: {
      from: () => ({
        createSignedUrl: (path: string) =>
          Promise.resolve({ data: { signedUrl: `https://signed/${path}` }, error: null }),
      }),
    },
  };
  return new MailService({ supabase } as any, {} as any);
}

async function outcome(role: string, file: string, house = HOUSE_A): Promise<number> {
  try {
    const link = await service().attachmentLink(house, role, file);
    expect(link.url).toMatch(/^https:\/\/signed\//);
    return 200;
  } catch (e) {
    if (e instanceof NotFoundException) {
      expect((e.getResponse() as any).message ?? e.message).toBe(ATTACHMENT_NOT_FOUND);
      return 404;
    }
    throw e;
  }
}

describe("attachmentLink: staff reach a file only through a letter they may read", () => {
  it.each([
    ["a vendor letter", 1, 200],
    ["a guest letter", 2, 404],
    ["a team letter", 3, 404],
    ["an undecided credit-claim draft", 4, 404],
    ["another house's letter", 5, 404],
  ])("staff, %s: %p", async (_label, n, want) => {
    expect(await outcome("staff", fileId(n))).toBe(want);
  });

  it.each(["owner", "manager"])("%s opens a guest or team letter's file", async (role) => {
    expect(await outcome(role, fileId(2))).toBe(200);
    expect(await outcome(role, fileId(3))).toBe(200);
    expect(await outcome(role, fileId(4))).toBe(200);
  });

  it("a manager is still refused another house's file", async () => {
    expect(await outcome("manager", fileId(5))).toBe(404);
  });

  it("a role it does not know is treated as staff", async () => {
    expect(await outcome("waiter", fileId(2))).toBe(404);
    expect(await outcome("waiter", fileId(1))).toBe(200);
  });
});
