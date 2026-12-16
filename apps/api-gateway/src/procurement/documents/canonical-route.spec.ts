import { HttpException } from "@nestjs/common";
import { DocumentsController } from "./documents.controller";
import { TR_WINE_INVOICE } from "../canonical/__fixtures__/synthetic-documents";
import { runInvariants } from "../canonical/canonical-invariants";

/**
 * `GET /procurement/documents/:id/canonical` — ADR 0104 D12 slice 2,
 * deliverable 1. All ids and numbers are SYNTHETIC.
 *
 * What this route must never do is return `deliveries: []` for a read that
 * FAILED: the page renders an empty spine as "this document belongs to no
 * delivery" and collapses to the sheet, so a broken query would present itself
 * as a complete, ordinary answer (ADR 0067). `null` plus `failedRead` is the
 * shape that cannot be misread.
 */

const CANONICAL = {
  documentId: "doc-1",
  restaurantId: "rest-1",
  docType: "invoice",
  direction: "issued_by_vendor",
  jurisdiction: "TR",
  revision: 1,
  layer1: { lines: [] },
  layer2: { providerId: null, vendorResolution: null, lines: [] },
  layer3: { lines: [], tiesOut: null, tieOutDeltaCents: null, verdicts: [] },
};

describe("DocumentsController.canonicalDocument", () => {
  let controller: DocumentsController;

  const mockMaybeSingle = jest.fn();
  const mockCreateSignedUrl = jest.fn();
  const mockChain: any = {
    from: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: mockMaybeSingle,
    storage: {
      from: jest.fn().mockReturnValue({ createSignedUrl: mockCreateSignedUrl }),
    },
  };
  const mockDb = { getClient: jest.fn(() => mockChain) };
  const canonical = { buildFromDocumentId: jest.fn() };
  const spine = { forDocument: jest.fn() };
  const corrections = { correctionLog: jest.fn() };

  // An owner: the whole object. The staff half is the describe at the end.
  const user = { userId: "u1", restaurantId: "rest-1", role: "owner" };

  const spineDoc = (id: string, role: string, selected = false) => ({
    documentId: id,
    role,
    docType: "invoice",
    docNumber: `SYN-${id}`,
    docDate: "2026-08-14",
    status: "needs_review",
    total: 170.4,
    currency: "TRY",
    createdAt: "2026-08-14T09:12:00Z",
    isSelected: selected,
  });

  const spineRow = (id: string, documents: unknown[]) => ({
    deliveryId: id,
    state: "RECONCILING",
    provenance: "ORDERED",
    deliveredAt: "2026-08-12T07:41:00Z",
    agreedAt: null,
    verifiedAt: null,
    jurisdiction: "TR",
    providerId: null,
    selectedRole: "invoice",
    documents,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockChain.from.mockReturnThis();
    mockChain.select.mockReturnThis();
    mockChain.eq.mockReturnThis();
    mockChain.storage.from.mockReturnValue({
      createSignedUrl: mockCreateSignedUrl,
    });
    mockMaybeSingle.mockResolvedValue({
      data: {
        storage_path: "rest-1/documents/abc/fatura.pdf",
        content_type: "application/pdf",
        filename: "fatura.pdf",
        status: "needs_review",
        intake_verdict: null,
        intake_reason: null,
        source_channel: "upload",
        extraction_model: null,
        sha256: "abc",
        created_at: "2026-08-14T09:12:00Z",
      },
      error: null,
    });
    mockCreateSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://example.invalid/signed" },
      error: null,
    });
    canonical.buildFromDocumentId.mockResolvedValue({
      ok: true,
      value: CANONICAL,
    });
    spine.forDocument.mockResolvedValue({ ok: true, value: [] });
    // ADR 0104 D5, slice 3. `[]` is a real answer — nobody has corrected this
    // document — and is deliberately not the same as the log read failing.
    corrections.correctionLog.mockResolvedValue({ ok: true, value: [] });

    controller = new DocumentsController(
      {} as any,
      mockDb as any,
      canonical as any,
      spine as any,
      corrections as any,
      // The 832 catalogue half (ADR 0126). Nothing on the canonical read path
      // reaches it; a stub would have to pretend otherwise.
      {} as any,
      // OrganizationsService — reached only by the deliberate currency
      // restatement (founder, 2026-09-06), which this file never calls.
      {} as any,
      // DeliveryService — the door-count route's other half. Stubbed rather
      // than omitted because `tsc -p tsconfig.spec.json` counts the arguments
      // and `tsconfig.json` does not look at this file at all.
      {} as any,
      // DeliveryStockService — the half that books stock at the door (A1).
      {} as any,
      // LineMappingService — the mapping memory (ADR 0104 D12 slice 4).
      {} as any,
      // SealChallengeService — the seal on verify / line_edit /
      // currency_restate (founder, 2026-09-06, batch 64). Stubbed here; the
      // redemption itself is proven in `documents.seal.spec.ts` against a
      // real double. `tsc -p tsconfig.spec.json` counts the arguments.
      {} as any,
      {} as never, // RecipesService: no route under test prices a drink
    );
  });

  it("returns the canonical object, the spine and a signed original", async () => {
    spine.forDocument.mockResolvedValue({
      ok: true,
      value: [
        spineRow("dl-1", [
          spineDoc("doc-po", "purchase_order"),
          spineDoc("doc-1", "invoice", true),
        ]),
      ],
    });

    const res: any = await controller.canonicalDocument("doc-1", user);
    expect(res.canonical.documentId).toBe("doc-1");
    expect(res.deliveries).toHaveLength(1);
    // Siblings exclude the document being shown.
    expect(res.siblings.map((s: any) => s.documentId)).toEqual(["doc-po"]);
    expect(res.original.imageUrl).toBe("https://example.invalid/signed");
    expect(res.original.pages).toBeNull();
    expect(res.failedRead).toBeUndefined();
  });

  it("returns an EMPTY spine when the document is on no delivery", async () => {
    const res: any = await controller.canonicalDocument("doc-1", user);
    // A real answer: the page collapses the spine and shows the sheet alone.
    expect(res.deliveries).toEqual([]);
    expect(res.siblings).toEqual([]);
    expect(res.failedRead).toBeUndefined();
  });

  it("reports a failed spine read as failedRead with a NULL spine, never []", async () => {
    spine.forDocument.mockResolvedValue({
      ok: false,
      error: "document_deliveries read failed for doc-1: connection reset",
    });
    const res: any = await controller.canonicalDocument("doc-1", user);
    expect(res.deliveries).toBeNull();
    expect(res.siblings).toBeNull();
    expect(res.failedRead.join(" ")).toContain("connection reset");
  });

  it("says WHY the original is missing rather than only that it is", async () => {
    mockMaybeSingle.mockResolvedValue({
      data: { storage_path: null, content_type: null, filename: null },
      error: null,
    });
    const res: any = await controller.canonicalDocument("doc-1", user);
    expect(res.original.imageUrl).toBeNull();
    expect(res.original.reason).toContain("no original was stored");
  });

  it("distinguishes a file that exists but could not be signed", async () => {
    mockCreateSignedUrl.mockResolvedValue({
      data: null,
      error: { message: "object not found" },
    });
    const res: any = await controller.canonicalDocument("doc-1", user);
    expect(res.original.imageUrl).toBeNull();
    expect(res.original.reason).toContain("could not be signed");
  });

  it("does not claim 'no original was stored' when the metadata read FAILED", async () => {
    // Measured 2026-09-04: this route selected a `filename` column that
    // `procurement_documents` has never had, PostgREST answered 42703 for the
    // whole select, and three documents with originals sitting in the bucket
    // reported "no original was stored for this document".
    mockMaybeSingle.mockResolvedValue({
      data: null,
      error: { message: "column procurement_documents.nope does not exist" },
    });
    const res: any = await controller.canonicalDocument("doc-1", user);
    expect(res.original.imageUrl).toBeNull();
    expect(res.original.reason).toMatch(/could not be read/);
    expect(res.original.reason).not.toMatch(/no original was stored/);
    expect(res.failedRead.join(" ")).toContain("does not exist");
  });

  it("carries the paper's and the house's money codes, role-free, from their own columns (r110 F2)", async () => {
    let table = "";
    mockChain.from.mockImplementation((t: string) => ((table = t), mockChain));
    mockMaybeSingle.mockImplementation(() =>
      Promise.resolve(
        table === "restaurants"
          ? { data: { currency: "usd " }, error: null }
          : { data: { storage_path: null, currency: " try" }, error: null },
      ),
    );
    const res: any = await controller.canonicalDocument("doc-1", user);
    expect(res.money).toEqual({ paperCurrency: "TRY", houseCurrency: "USD" });
    expect(mockChain.eq).toHaveBeenCalledWith("id", "rest-1");
    mockMaybeSingle.mockImplementation(() =>
      Promise.resolve(table === "restaurants" ? { data: null, error: { message: "boom" } } : { data: { currency: "TRY" }, error: null }),
    );
    const failed: any = await controller.canonicalDocument("doc-1", user);
    // A failed house read is said, and never read as "the same money".
    expect(failed.money).toEqual({ paperCurrency: "TRY", houseCurrency: null });
    expect(failed.failedRead).toContain("the house's money: boom");
    mockChain.from.mockReset();
    mockChain.from.mockReturnThis();
  });

  it("404s a document that is not this restaurant's", async () => {
    canonical.buildFromDocumentId.mockResolvedValue({
      ok: false,
      error: "document doc-x not found for restaurant rest-1",
    });
    await expect(controller.canonicalDocument("doc-x", user)).rejects.toThrow(
      HttpException,
    );
  });

  it("carries the canonical read's notes out to the page", async () => {
    canonical.buildFromDocumentId.mockResolvedValue({
      ok: true,
      value: CANONICAL,
      notes: ["migration 20260904120000 has not been applied"],
    });
    const res: any = await controller.canonicalDocument("doc-1", user);
    expect(res.notes).toHaveLength(1);
  });
  /**
   * B4 merge-train verify 3 (2026-12-05): staff read every price, tax and total
   * on a paper through this route (₺10.800,00 / ₺1.800,00 in the walk) while
   * `GET :id` withheld them. The route stays open to staff — the door frame
   * counts from it — and the amounts are cut.
   */
  describe("a session that does not hold the house's money", () => {
    const PAPER = { ...TR_WINE_INVOICE, layer3: { ...TR_WINE_INVOICE.layer3, verdicts: runInvariants(TR_WINE_INVOICE) } };
    const moneyLog = {
      revision: 2,
      kind: "correction",
      path: "lines[0].netPrice",
      label: "Unit price",
      before: { value: 240, as_printed: "240,00", source: "extracted", confidence: null, revision: 1 },
      after: { value: 180, as_printed: "180,00", source: "human_corrected", confidence: null, revision: 2 },
      reason: "re-read",
      correctedBy: null,
      correctedByName: null,
      correctedAt: "2026-12-05T10:00:00Z",
    };
    beforeEach(() => {
      canonical.buildFromDocumentId.mockResolvedValue({ ok: true, value: PAPER });
      spine.forDocument.mockResolvedValue({
        ok: true,
        value: [spineRow("dl-1", [spineDoc("doc-po", "purchase_order"), spineDoc("doc-1", "invoice", true)])],
      });
      corrections.correctionLog.mockResolvedValue({ ok: true, value: [moneyLog] });
    });

    it.each(["staff", null, "sommelier"])("role %s: amounts blanked, shape kept, said at the root", async (role) => {
      const res: any = await controller.canonicalDocument("doc-1", { ...user, role } as never);
      expect(res.amountsWithheld).toBe(true);
      const l1 = res.canonical.layer1;
      expect(l1.lines.length).toBe(PAPER.layer1.lines.length);
      for (const l of l1.lines) {
        expect(l.netPrice.value).toBeNull();
        expect(l.netAmount.value).toBeNull();
        expect(l.quantity.value).not.toBeNull();
      }
      for (const t of Object.values(l1.totals) as any[]) expect(t.value).toBeNull();
      for (const v of l1.vatBreakdown) expect(v.taxAmount.value).toBeNull();
      expect(JSON.stringify(res)).not.toMatch(/4\.392,00|3\.600,00|732,00/);
      expect(res.siblings[0]).not.toHaveProperty("total");
      for (const d of res.deliveries[0].documents) expect(d).not.toHaveProperty("total");
      expect(res.corrections[0].after.value).toBeNull();
      expect(res.corrections[0].reason).toBe("re-read");
      // Not money, and the door's: still here.
      expect(res.original.imageUrl).toBe("https://example.invalid/signed");
      expect(res.canonical.layer3.tiesOut).toBe(PAPER.layer3.tiesOut);
    });

    it.each(["owner", "manager", "admin"])("role %s: the whole object, no flag", async (role) => {
      const res: any = await controller.canonicalDocument("doc-1", { ...user, role } as never);
      expect(res.amountsWithheld).toBeUndefined();
      expect(res.canonical).toBe(PAPER);
      expect(res.siblings[0].total).toBe(170.4);
      expect(res.corrections[0].after.value).toBe(180);
    });
  });
});
