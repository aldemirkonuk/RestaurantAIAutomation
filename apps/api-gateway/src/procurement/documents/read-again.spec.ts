import { HttpException } from "@nestjs/common";
import { ModelClientError, ModelSpendCeilingError } from "../../common/model-client/model-client.service";
import { DocumentExtractorService } from "./document-extractor.service";
import { DocumentIntakeService, READER_BUSY, READER_LIMIT, READER_OFF, readerFailureWords } from "./document-intake.service";
import { ReadAgainController } from "./read-again.controller";

const HOUSE = "house-1";
const DOC = "11111111-1111-4111-8111-111111111111";
const OFF = "The reader is switched off right now. The paper is kept; it can be read again later.";

const paper = (over: Record<string, unknown> = {}) =>
  new DocumentExtractorService({} as never, {} as never, {} as never).normalize(
    JSON.stringify({ docType: "invoice", docNumber: "S-1", currency: "TRY", total: 1000, lines: [{ description: "Un", qty: 10, uom: "adet", unitPrice: 100, lineTotal: 1000 }], ...over }),
    "test",
  );

function harness(opts: {
  row?: Record<string, unknown> | null;
  readError?: string;
  file?: Buffer | null;
  extract?: () => Promise<unknown>;
  available?: boolean;
  linesError?: string;
}) {
  const writes: Array<{ table: string; payload: any }> = [];
  const filters: Record<string, unknown>[] = [];
  const row = opts.row === undefined ? {} : opts.row;
  const from = (table: string) => {
    const mine: Record<string, unknown> = { table };
    filters.push(mine);
    let write = false;
    const reply = async () => {
      if (write && table === "procurement_document_lines" && opts.linesError) return { data: null, error: { message: opts.linesError } };
      if (write) return { data: { id: DOC }, error: null };
      if (table === "procurement_documents") {
        if (opts.readError) return { data: null, error: { message: opts.readError } };
        return {
          data: row && { id: DOC, provider_id: null, doc_type: "unknown", status: "needs_review", extraction_confidence: 0, storage_path: "h/documents/s/p.jpg", ...row },
          error: null,
        };
      }
      return { data: table === "procurement_document_links" ? [{ order_id: "order-1" }] : [], error: null };
    };
    const b: any = {
      select: () => b,
      eq: (k: string, v: unknown) => ((mine[k] = v), b),
      insert: (payload: unknown) => ((write = true), writes.push({ table, payload }), b),
      update: (payload: unknown) => ((write = true), writes.push({ table, payload }), b),
      single: reply,
      maybeSingle: reply,
      then: (res: any, rej: any) =>
        reply().then((r) => ({ ...r, data: write || Array.isArray(r.data) ? r.data : [] })).then(res, rej),
    };
    for (const v of ["neq", "is", "in", "order", "limit"]) b[v] = () => b;
    return b;
  };
  const bytes = opts.file === undefined ? Buffer.from([0xff, 0xd8, 0xff, 0xe0]) : opts.file;
  const download = jest.fn(async () =>
    bytes ? { data: new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), error: null } : { data: null, error: { message: "bucket secret-name is gone" } },
  );
  const extract = jest.fn(opts.extract ?? (async () => paper()));
  const service = new DocumentIntakeService(
    { getClient: () => ({ from, storage: { from: () => ({ download }) } }) } as never,
    { available: () => opts.available ?? true, extract } as never,
    { buildFromDocumentId: async () => ({ ok: false, error: "x" }), persistRevision: async () => ({ ok: false, error: "x" }) } as never,
    {
      resolveVendor: async () => ({ kind: "unresolved", providerId: null }),
      applyToDocument: async () => null,
      findSameNumberPaper: async () => ({ ok: true, paper: null }),
    } as never,
  );
  const linkAndMatch = jest.fn(async () => undefined);
  (service as unknown as Record<string, unknown>).linkAndMatch = linkAndMatch;
  const call = async (role: string, id = DOC): Promise<any> =>
    new ReadAgainController(service).readAgain(id, { userId: "u", restaurantId: HOUSE, role }).catch((e: HttpException) => { if (!e.getStatus) throw e; return { status: e.getStatus(), said: e.message }; });
  return { service, writes, filters, extract, download, linkAndMatch, call };
}

const refused = (status: number, message: string) => new ModelClientError(`Anthropic ${status}: ${message}`, status, message);

describe("what a person reads when the reader fails", () => {
  it("is the one sentence when the key is refused, and never the provider's words", () => {
    expect(READER_OFF).toBe(OFF);
    for (const e of [
      refused(401, "invalid x-api-key"),
      refused(403, "Request not allowed"),
      refused(400, "Your credit balance is too low to access the API"),
      new ModelClientError("ANTHROPIC_API_KEY is not configured"),
    ])
      expect(readerFailureWords(e)).toBe(OFF);
  });

  it("is a plain sentence for every other failure", () => {
    for (const e of [refused(529, "Overloaded"), refused(429, "rate_limit_error"), new Error("fetch failed: 10.0.0.1")]) {
      expect(readerFailureWords(e)).toBe(READER_BUSY);
    }
    expect(readerFailureWords(new ModelSpendCeilingError("spent $9.99 of $10"))).toBe(READER_LIMIT);
    expect(readerFailureWords(refused(400, "The PDF specified was password protected."))).toContain("password");
    expect(readerFailureWords(refused(413, "request_too_large"))).not.toContain("request_too_large");
  });

  it("is on the stored paper and on the upload's own answer", async () => {
    for (const setup of [{ extract: async () => Promise.reject(refused(401, "invalid x-api-key")) }, { available: false }]) {
      const h = harness({ row: null, ...setup });
      (h.service as unknown as Record<string, unknown>).persistOriginalBytes = async () => ({ path: "p", failure: null });
      const out = await h.service.ingest({ restaurantId: HOUSE, source: "photo", buffer: Buffer.from([0xff, 0xd8, 0xff]), filename: "p.jpg" });
      expect(out.unread).toBe(OFF);
      const filed = h.writes.find((w) => w.table === "procurement_documents")?.payload;
      expect(filed.notes).toBe(OFF);
      expect(filed.doc_type).toBe("unknown");
    }
  });
});

describe("reading a stored paper again", () => {
  it("fills it from its own kept file, under its own order", async () => {
    const h = harness({});
    const out = await h.call("owner");
    expect(out).toMatchObject({ documentId: DOC, duplicate: false, document: { docType: "invoice", total: 1000 } });
    expect(h.download).toHaveBeenCalledWith("h/documents/s/p.jpg");
    expect(h.linkAndMatch).toHaveBeenCalledWith(DOC, HOUSE, "order-1", expect.anything());
    expect(h.writes.filter((w) => w.table === "procurement_document_lines")).toHaveLength(1);
    expect(h.filters.filter((f) => f.table === "procurement_documents").every((f) => f.restaurant_id === HOUSE)).toBe(true);
  });

  it("is open at the door without showing the amounts", async () => {
    const out = await harness({}).call("staff");
    expect(out).toMatchObject({ documentId: DOC, amountsWithheld: true });
    expect(JSON.stringify(out)).not.toContain("1000");
  });

  it("fills a paper that needed no model", async () => {
    const h = harness({ row: { storage_path: "h/documents/s/liste.csv" }, file: Buffer.from("Ürün;Miktar;Fiyat (TL)\nRakı;2;100,00\n"), available: false });
    expect(await h.call("owner")).toMatchObject({ document: { docType: "portal_export" } });
    expect(h.extract).not.toHaveBeenCalled();
    expect(h.writes.find((w) => w.table === "procurement_documents")?.payload).toMatchObject({ extraction_model: null, doc_type: "portal_export" });
  });

  it("says the reader is still off, and changes nothing", async () => {
    const h = harness({ extract: async () => Promise.reject(refused(401, "invalid x-api-key")) });
    expect(await h.call("staff")).toEqual({ status: 503, said: OFF });
    expect(h.writes).toEqual([]);
  });

  it("never reads over a paper that was read", async () => {
    const h = harness({ row: { doc_type: "invoice", extraction_confidence: 0.8 } });
    expect((await h.call("owner")).status).toBe(409);
    expect(h.extract).not.toHaveBeenCalled();
  });

  it("tells a missing paper, a missing file and a failed look apart", async () => {
    expect((await harness({ row: null }).call("owner")).status).toBe(404);
    expect((await harness({ row: { storage_path: null } }).call("owner")).status).toBe(422);
    const failed = await harness({ readError: "connection reset" }).call("owner");
    expect(failed.status).toBe(502);
    expect(failed.said).not.toContain("connection reset");
    const gone = await harness({ file: null }).call("owner");
    expect(gone.status).toBe(502);
    expect(gone.said).not.toContain("secret-name");
    expect((await harness({}).call("owner", "x")).status).toBe(400);
  });

  it("does not quote a paper's figures to somebody who may not see them", async () => {
    const h = () => harness({ extract: async () => paper({ docType: "???", total: "1O00" }) });
    expect((await h().call("owner")).said).toContain("1O00");
    expect((await h().call("staff")).said).not.toContain("1O00");
  });

  it("tells the second of two people pressing at once that the other one read it", async () => {
    // The first one's lines are in and its header is not yet.
    const h = harness({ linesError: 'duplicate key value violates unique constraint "procurement_document_lines_document_id_line_no_key"' });
    const out = await h.call("staff");
    expect(out).toEqual({ status: 409, said: "This paper was read by somebody else just now. Open it again." });
    expect(h.writes.filter((w) => w.table === "procurement_documents")).toEqual([]);
  });

  it("keeps the database's own words out of a read that was not saved", async () => {
    const out = await harness({ linesError: "numeric field overflow in pdl_x" }).call("staff");
    expect(out.status).toBe(409);
    expect(out.said).toContain("could not be saved whole");
    expect(out.said).not.toContain("pdl_x");
  });

  it("tells the door a quantity nobody read, not a count of none", async () => {
    const extract = async () => paper({ lines: [{ description: "Un", qty: null, uom: "adet", unitPrice: 100, lineTotal: 1000 }] });
    expect((await harness({ extract }).call("staff")).document.lines[0]).toMatchObject({ qty: 0, unreadQty: true });
  });

  it("keeps the ending of a long file name, which is how the file is read again", async () => {
    const h = harness({ row: null });
    const upload = jest.fn(async () => ({ error: null }));
    (h.service as any).db = { getClient: () => ({ storage: { from: () => ({ upload }) } }) };
    const kept = await (h.service as any).persistOriginalBytes({ restaurantId: HOUSE, buffer: Buffer.from("a"), filename: `${"f".repeat(200)}.csv` }, "sha", Buffer.from("a"));
    expect(kept.path).toMatch(/\.csv$/);
  });
});
