/**
 * r115 mail-gap g5: a file on a letter that arrived says what Receipts did with it. The outcome is
 * the one the intake sweep stored; a file the house sent says nothing; a paper is named only when
 * it is this house's; a failed read of the papers is said, never read as "no paper".
 */
import { DatabaseService } from "../database/database.service";
import { MailService } from "./mail.service";

const HOUSE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VENDOR = "c0000000-0000-4000-8000-000000000001";
const IN = "d0000000-0000-4000-8000-000000000001";
const OUT = "d0000000-0000-4000-8000-000000000002";
const MINE = "e0000000-0000-4000-8000-000000000001";
const THEIRS = "e0000000-0000-4000-8000-000000000002";

type Filter = [string, unknown[]];
type Read = { name: string; filters: Filter[] };
let reads: Read[] = [];
let files: Record<string, unknown>[] = [];
let failPapers: false | "error" | "throw" = false;

const PAPERS = [
  { id: MINE, restaurant_id: HOUSE },
  { id: THEIRS, restaurant_id: OTHER },
];
const letter = (id: string, dir: string) => ({
  id, provider_id: VENDOR, provider_name: "Ali", direction: dir, channel: "email", message_text: "See attached",
  status: dir === "inbound" ? "RECEIVED" : "SENT", sent_at: null, received_at: null,
  created_at: "2026-11-06T09:00:00Z", at: "2026-11-06T09:00:00Z", thread_waiting: false,
});

function chain(r: Read): any {
  const c: any = {};
  for (const m of ["select", "eq", "in", "or", "not", "is", "gte", "lt", "gt", "lte", "neq", "order", "limit", "maybeSingle"])
    c[m] = (...args: unknown[]) => (r.filters.push([m, args]), c);
  c.then = (ok: any, bad: any) => {
    if (r.name === "mail_thread_letters") return Promise.resolve({ data: [letter(OUT, "outbound"), letter(IN, "inbound")], error: null }).then(ok, bad);
    if (r.name === "conversation_attachments") return Promise.resolve({ data: files, error: null }).then(ok, bad);
    if (r.name === "procurement_documents") {
      if (failPapers === "throw") return Promise.reject(new Error("socket")).then(ok, bad);
      if (failPapers === "error") return Promise.resolve({ data: null, error: { message: "boom" } }).then(ok, bad);
      let rows: any[] = PAPERS;
      for (const [m, a] of r.filters) {
        if (m === "eq") rows = rows.filter((x) => x[a[0] as string] === a[1]);
        if (m === "in") rows = rows.filter((x) => (a[1] as unknown[]).includes(x[a[0] as string]));
      }
      return Promise.resolve({ data: rows, error: null }).then(ok, bad);
    }
    return Promise.resolve({ data: [], error: null }).then(ok, bad);
  };
  return c;
}
const open = (name: string) => {
  const r: Read = { name, filters: [] };
  reads.push(r);
  return chain(r);
};
const service = () => new MailService({ supabase: { rpc: open, from: open } } as unknown as DatabaseService, { get: () => undefined } as any);

const file = (over: Record<string, unknown>) => ({
  id: "f1", conversation_id: IN, filename: "invoice.pdf", mime_type: "application/pdf", size_bytes: 10, bytes_deleted_at: null,
  created_at: "2026-11-06T09:00:00Z", ingest_state: "pending", ingested_document_id: null, last_ingest_reason: null, ...over,
});
async function fates(role = "owner") {
  const page = await service().getThread(HOUSE, role, { key: "t-1" });
  return page.messages.flatMap((m) => m.attachments).map((a) => a.fate);
}
const paperReads = () => reads.filter((r) => r.name === "procurement_documents");

beforeEach(() => {
  reads = [];
  files = [];
  failPapers = false;
});

describe("a file on a letter that arrived says what Receipts did with it", () => {
  it.each([
    ["ingested", { ingested_document_id: MINE }, { documentId: MINE, reason: null }],
    // The duplicate's stored reason names a document id, which is not for a reader.
    ["duplicate", { ingested_document_id: MINE, last_ingest_reason: `already on file as document ${MINE}.` }, { documentId: MINE, reason: null }],
    ["pending", {}, { documentId: null, reason: null }],
    ["not_a_document", { last_ingest_reason: "Not a PDF." }, { documentId: null, reason: null }],
    ["failed", { last_ingest_reason: " The file could not be read. " }, { documentId: null, reason: "The file could not be read." }],
    ["backlog", {}, { documentId: null, reason: null }],
  ])("%s", async (state, row, want) => {
    files = [file({ ingest_state: state, ...row })];
    expect(await fates()).toEqual([{ state, documentRead: true, ...want }]);
  });

  it("staff read the same outcome, as Receipts' own arrivals list gives it to them", async () => {
    files = [file({ ingest_state: "ingested", ingested_document_id: MINE })];
    expect(await fates("staff")).toEqual([{ state: "ingested", documentId: MINE, documentRead: true, reason: null }]);
  });

  it("a state this page does not know, or none, says nothing", async () => {
    files = [file({ ingest_state: "held" }), file({ ingest_state: undefined })];
    expect(await fates()).toEqual([null, null]);
  });

  it("a file the house sent says nothing, and its paper is never looked up", async () => {
    files = [file({ conversation_id: OUT, ingest_state: "ingested", ingested_document_id: MINE }), file({ conversation_id: OUT })];
    expect(await fates()).toEqual([null, null]);
    expect(paperReads()).toHaveLength(0);
  });
});

describe("the paper", () => {
  it("another house's paper is never named", async () => {
    files = [file({ ingest_state: "ingested", ingested_document_id: THEIRS })];
    expect(await fates()).toEqual([{ state: "ingested", documentId: null, documentRead: true, reason: null }]);
    expect(paperReads()[0].filters).toContainEqual(["eq", ["restaurant_id", HOUSE]]);
  });

  it("several files ask once, each paper once; no paper asks nothing", async () => {
    files = [file({ ingest_state: "ingested", ingested_document_id: MINE }), file({ ingest_state: "duplicate", ingested_document_id: MINE }), file({})];
    await fates();
    expect(paperReads()).toHaveLength(1);
    expect(paperReads()[0].filters).toContainEqual(["in", ["id", [MINE]]]);
    reads = [];
    files = [file({})];
    await fates();
    expect(paperReads()).toHaveLength(0);
  });

  it.each(["error", "throw"] as const)("a failed read (%s) keeps the state, names no paper and says it was not read", async (how) => {
    failPapers = how;
    files = [file({ ingest_state: "ingested", ingested_document_id: MINE }), file({})];
    expect(await fates()).toEqual([
      { state: "ingested", documentId: null, documentRead: false, reason: null },
      { state: "pending", documentId: null, documentRead: true, reason: null },
    ]);
  });
});
