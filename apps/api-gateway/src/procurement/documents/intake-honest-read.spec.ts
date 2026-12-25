import { bottlesAfterEdit, DocumentIntakeService, READER_BUSY } from "./document-intake.service";
import { DocumentExtractorService } from "./document-extractor.service";
import { UnreadableFileError } from "./photo-file";

/**
 * What the door does with a paper that was read badly, twice, or not at all.
 * The extractor's `normalize` is the shipped one; the database is a double that
 * records what was written. All ids and papers are synthetic.
 */
interface Call {
  table: string;
  verb: "select" | "insert" | "update";
  payload?: any;
  columns: string;
  filters: Record<string, unknown>;
}
type Answer = { data: unknown; error: { message: string } | null };

function harness(
  answer: (c: Call) => Answer | undefined,
  extract: () => Promise<unknown> = async () => paper(),
  vendors: Record<string, unknown> = {},
) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, verb: "select", columns: "", filters: {} };
    calls.push(call);
    const reply = async () => answer(call) ?? { data: call.columns.startsWith("id") ? null : [], error: null };
    const b: any = {
      select: (c: string) => ((call.columns = c ?? ""), b),
      insert: (p: unknown) => ((call.verb = "insert"), (call.payload = p), b),
      update: (p: unknown) => ((call.verb = "update"), (call.payload = p), b),
      eq: (k: string, v: unknown) => ((call.filters[k] = v), b),
      single: reply,
      maybeSingle: reply,
      then: (res: any, rej: any) => reply().then(res, rej),
    };
    for (const v of ["neq", "is", "in", "order", "limit"]) b[v] = () => b;
    return b;
  };
  const service = new DocumentIntakeService(
    { getClient: () => ({ from }) } as never,
    { available: () => true, extract } as never,
    {
      buildFromDocumentId: async () => ({ ok: false, error: "not under test" }),
      persistRevision: async () => ({ ok: false, error: "not under test" }),
    } as never,
    {
      resolveVendor: async () => ({ kind: "unresolved", providerId: null }),
      applyToDocument: async () => null,
      findSameNumberPaper: async () => ({ ok: true, paper: null }),
      ...vendors,
    } as never,
  );
  const s = service as unknown as Record<string, jest.Mock>;
  s.persistOriginalBytes = jest.fn(async () => ({ path: "p", failure: null }));
  s.linkAndMatch = jest.fn(async () => undefined);
  return { service, calls, private: s };
}

const DOCS = "procurement_documents";
const LINES = "procurement_document_lines";
const paper = (over: Record<string, unknown> = {}) =>
  new DocumentExtractorService({} as never, {} as never, {} as never).normalize(
    JSON.stringify({
      docType: "invoice",
      docNumber: "SYN-12",
      docDate: "2026-08-05",
      currency: "TRY",
      total: 1000,
      lines: [{ description: "Un", qty: 10, uom: "adet", unitPrice: 100, lineTotal: 1000 }],
      ...over,
    }),
    "test",
  );
const INPUT = {
  restaurantId: "house-1",
  source: "photo" as const,
  buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  filename: "p.jpg",
  mimeType: "image/jpeg",
};
const inserted = (c: Call) => (c.table === DOCS && c.verb === "insert" ? { data: { id: "doc-new" }, error: null } : undefined);
const written = (calls: Call[], table: string, verb: Call["verb"]) =>
  calls.filter((c) => c.table === table && c.verb === verb).map((c) => c.payload);

describe("the same file again", () => {
  const earlier = (over: Record<string, unknown>) => (c: Call) =>
    c.table === DOCS && c.verb === "select" && "sha256" in c.filters
      ? {
          data: { id: "doc-1", doc_type: "unknown", status: "needs_review", extraction_confidence: 0, storage_path: "p", ...over },
          error: null,
        }
      : undefined;

  it("fills a paper whose first read failed", async () => {
    const h = harness(earlier({}));
    const out = await h.service.ingest(INPUT);
    expect(out).toMatchObject({ documentId: "doc-1", duplicate: false });
    expect(out.parsed?.lines).toHaveLength(1);
    expect(written(h.calls, DOCS, "insert")).toHaveLength(0);
    expect(written(h.calls, LINES, "insert")[0][0]).toMatchObject({ document_id: "doc-1", restaurant_id: "house-1", qty: 10 });
    expect(written(h.calls, DOCS, "update")[0]).toMatchObject({ doc_type: "invoice", total: 1000 });
  });

  it("is a plain duplicate when the paper was read, and asks no model", async () => {
    const extract = jest.fn();
    const h = harness(earlier({ doc_type: "invoice", extraction_confidence: 0.8 }), extract);
    expect(await h.service.ingest(INPUT)).toEqual({ documentId: "doc-1", parsed: null, duplicate: true });
    expect(extract).not.toHaveBeenCalled();
  });

  it("stays a duplicate when it still cannot be read, and changes nothing", async () => {
    const h = harness(earlier({}), async () => {
      throw new Error("credit balance is too low");
    });
    // On file and still unread is not "already read": the answer says which.
    expect(await h.service.ingest(INPUT)).toEqual({ documentId: "doc-1", parsed: null, duplicate: true, unread: READER_BUSY });
    expect(h.calls.every((c) => c.verb === "select")).toBe(true);
  });
});

describe("the same unread file again, with something a person or the file cabinet knows", () => {
  const unread = (over: Record<string, unknown> = {}, also: (c: Call) => Answer | undefined = () => undefined) => (c: Call) =>
    also(c) ??
    (c.table === DOCS && "sha256" in c.filters
      ? {
          data: { id: "doc-1", doc_type: "unknown", status: "needs_review", extraction_confidence: 0, storage_path: "p", ...over },
          error: null,
        }
      : undefined);

  it("files it under the vendor and the order named this time", async () => {
    const applyToDocument = jest.fn(async () => ({ kind: "stamped" }));
    const resolveVendor = jest.fn(async () => ({ state: "unresolved", providerId: null }));
    const h = harness(unread(), undefined, { applyToDocument, resolveVendor });
    await h.service.ingest({ ...INPUT, providerId: "vendor-1", orderId: "order-1" });
    expect(applyToDocument).toHaveBeenCalledWith("house-1", "doc-1", expect.objectContaining({ state: "matched", providerId: "vendor-1" }));
    expect(resolveVendor).toHaveBeenCalledWith(expect.objectContaining({ existingProviderId: "vendor-1" }));
    expect(h.private.linkAndMatch).toHaveBeenCalledWith("doc-1", "house-1", "order-1", expect.anything());
  });

  it("says that the vendor named already has this number", async () => {
    const applyToDocument = jest.fn(async () => ({
      kind: "duplicate",
      earlier: { documentId: "doc-0", docNumber: "SYN-12" },
      reason: "already on file",
    }));
    const out = await harness(unread(), undefined, { applyToDocument }).service.ingest({ ...INPUT, providerId: "vendor-1" });
    expect(out).toMatchObject({ documentId: "doc-1", duplicate: true, duplicateOf: { documentId: "doc-0" } });
  });

  it("answers with the earlier paper when its own vendor already has the number, and writes nothing", async () => {
    const findSameNumberPaper = jest.fn(async () => ({ ok: true, paper: { documentId: "doc-0", docNumber: "SYN-12" } }));
    const h = harness(unread({ provider_id: "vendor-1" }), undefined, { findSameNumberPaper });
    expect(await h.service.ingest(INPUT)).toMatchObject({ documentId: "doc-0", duplicate: true, duplicateOf: { documentId: "doc-0" } });
    expect(findSameNumberPaper).toHaveBeenCalledWith("house-1", "vendor-1", "invoice", "SYN-12", "doc-1");
    expect(h.calls.every((c) => c.verb === "select")).toBe(true);
  });

  it("says when another photo of the same receipt was read in the meantime", async () => {
    const h = harness(
      unread({}, (c) => (c.table === DOCS && c.columns === "id, total" ? { data: [{ id: "doc-2", total: 1000 }], error: null } : undefined)),
    );
    const out = await h.service.ingest(INPUT);
    expect(out.parsed?.warnings.join(" ")).toMatch(/same total is already on file/);
    expect(written(h.calls, DOCS, "update")[0]).toMatchObject({ status: "needs_review", notes: expect.stringMatching(/already on file/) });
  });

  it("says so when the lines landed and the header did not", async () => {
    const h = harness(
      unread({}, (c) => {
        if (c.table === DOCS && c.verb === "update") return { data: null, error: { message: "timeout" } };
        if (c.table === DOCS && c.columns === "id, doc_type") return { data: { id: "doc-1", doc_type: "unknown" }, error: null };
        return undefined;
      }),
    );
    const out = await h.service.ingest(INPUT);
    expect(out).toMatchObject({ documentId: "doc-1", parsed: null });
    expect(out.error).toContain("could not be saved whole");
    expect(out.error).not.toContain("timeout");
  });

  it("is a plain duplicate when someone else filled it in the same moment", async () => {
    const h = harness(
      unread({}, (c) => {
        if (c.table === LINES && c.verb === "insert") return { data: null, error: { message: "duplicate key" } };
        if (c.table === DOCS && c.columns === "id, doc_type") return { data: { id: "doc-1", doc_type: "invoice" }, error: null };
        return undefined;
      }),
    );
    expect(await h.service.ingest(INPUT)).toEqual({ documentId: "doc-1", parsed: null, duplicate: true });
  });

  it("asks no model about a paper that already holds lines", async () => {
    const extract = jest.fn();
    const h = harness(
      unread({}, (c) => (c.table === LINES && c.verb === "select" ? { data: [{ id: "l" }], error: null } : undefined)),
      extract,
    );
    expect((await h.service.ingest(INPUT)).error).toMatch(/saved its lines and not its header/);
    expect(extract).not.toHaveBeenCalled();
  });
});

describe("what a stored paper says about itself", () => {
  it("a file of the wrong kind says what to send, and does not blame the model", async () => {
    const h = harness(inserted, async () => {
      throw new UnreadableFileError("Send it as a JPEG.");
    });
    const out = await h.service.ingest(INPUT);
    expect(out.documentId).toBe("doc-new");
    expect(out.parsed?.warnings).toContain("Send it as a JPEG.");
    expect(out.parsed?.warnings.join(" ")).not.toMatch(/could not be reached/);
  });

  it("lines that did not save hold the paper and are said", async () => {
    const h = harness((c) =>
      c.table === LINES && c.verb === "insert" ? { data: null, error: { message: "timeout" } } : inserted(c),
    );
    const out = await h.service.ingest(INPUT);
    expect(out.parsed?.warnings.join(" ")).toMatch(/could not be saved/);
    const mark = written(h.calls, DOCS, "update").find((u) => u.notes?.includes("could not be saved"));
    expect(mark).toMatchObject({ status: "needs_review" });
  });

  it("text longer than its column is cut there and kept whole in the snapshot", async () => {
    const long = "Ş".repeat(700);
    const h = harness(inserted, async () =>
      paper({ docNumber: long, lines: [{ description: long, vendorSku: long, qty: 10, uom: "adet", unitPrice: 100, lineTotal: 1000 }] }),
    );
    await h.service.ingest(INPUT);
    const doc = written(h.calls, DOCS, "insert")[0];
    expect(doc.doc_number).toHaveLength(120);
    expect(JSON.stringify(doc.extracted)).toContain(long);
    expect(written(h.calls, LINES, "insert")[0][0].description).toHaveLength(500);
    expect(written(h.calls, LINES, "insert")[0][0].vendor_sku).toHaveLength(120);
  });
});

describe("another photo of a paper whose vendor is not settled", () => {
  const twins = (rows: unknown[], error: Answer["error"] = null) => (c: Call) =>
    c.table === DOCS && c.columns === "id, total" ? { data: error ? null : rows, error } : inserted(c);

  it("is said when the kind, number and total are the same, in this house only", async () => {
    const h = harness(twins([{ id: "doc-0", total: "1000.00" }]));
    const out = await h.service.ingest(INPUT);
    expect(out.parsed?.warnings.join(" ")).toMatch(/same number \(SYN-12\) and the same total is already on file/);
    expect(h.calls.find((c) => c.columns === "id, total")?.filters).toEqual({
      restaurant_id: "house-1",
      doc_type: "invoice",
      doc_number: "SYN-12",
    });
    expect(written(h.calls, DOCS, "insert")[0].status).toBe("needs_review");
  });

  it("is not said for another total", async () => {
    const out = await harness(twins([{ id: "doc-0", total: 999 }])).service.ingest(INPUT);
    expect(out.parsed?.warnings).toEqual([]);
  });

  it("a check that failed is said, not taken as a no", async () => {
    const out = await harness(twins([], { message: "timeout" })).service.ingest(INPUT);
    expect(out.parsed?.warnings.join(" ")).toMatch(/could not be checked/);
  });
});

describe("a corrected line", () => {
  it.each([
    ["12 bottles sold in twelves are 12", { qty: 6, uom: "bottle", pack_size: 12, qty_bottles: 6 }, { qty: 12 }, 12],
    ["cases multiply", { qty: 1, uom: "case", pack_size: 12, qty_bottles: 12 }, { qty: 3 }, 36],
    ["a unit changed to case counts its pack", { qty: 2, uom: "each", pack_size: 6, qty_bottles: 2 }, { uom: "case" }, 12],
    ["an unknown unit keeps its own ratio", { qty: 1, uom: "each", pack_size: 1, qty_bottles: 6 }, { qty: 4 }, 24],
  ])("%s", (_t, before, update, bottles) => {
    expect(bottlesAfterEdit(before, update)).toBe(bottles);
  });

  const editing = (line: Record<string, unknown>, doc: Record<string, unknown>) =>
    harness((c) => {
      if (c.table === DOCS && c.verb === "select")
        return { data: { id: "d", status: "needs_review", extracted: null, ...doc }, error: null };
      if (c.table === LINES && c.columns.startsWith("qty, unit_price")) return { data: [line], error: null };
      if (c.table === LINES) return { data: { ...line, ...(c.payload ?? {}) }, error: null };
      return undefined;
    });

  it("keeps a price per twelve a price per twelve when the paper is added up again", async () => {
    const line = { line_no: 1, qty: 12, uom: "bottle", pack_size: 12, qty_bottles: 12, unit_price: 142, line_total: null, price_base_qty: 12, price_base_uom: "bottle" };
    const out = await editing(line, { total: 142 }).service.editLine("d", "l", "house-1", { description: "Papazkarası" });
    expect(out.tieOut).toEqual({ computedLinesTotal: 142, tieOutDelta: 0, tiesOut: true });
  });

  it("stores the unit it was given in the words the matcher knows, and refuses one it does not", async () => {
    const line = { line_no: 1, qty: 2, uom: "each", pack_size: 6, qty_bottles: 2, unit_price: 50, line_total: 100 };
    const h = editing(line, { total: 100 });
    await h.service.editLine("d", "l", "house-1", { uom: "KOLİ" });
    expect(written(h.calls, LINES, "update")[0]).toEqual({ uom: "case", qty_bottles: 12 });
    await expect(h.service.editLine("d", "l", "house-1", { uom: "zzz" })).rejects.toThrow("BAD_FIELD:uom");
  });
});
