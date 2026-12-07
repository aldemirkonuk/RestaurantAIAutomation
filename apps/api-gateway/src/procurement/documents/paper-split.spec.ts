/**
 * r113 invoices-r113-8 (DD-r112-47): the split route and service. Every
 * fixture is SYNTHETIC (blank pages of distinct widths).
 */
import { HttpException } from "@nestjs/common";
import { DatabaseService } from "../../database/database.service";
import { DocumentIntakeService } from "./document-intake.service";
import { PaperSplitController } from "./paper-split.controller";
import { PaperSplitService } from "./paper-split.service";
import { PDFDocument } from "pdf-lib";

async function bundle(n: number): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= n; i++) pdf.addPage([100 + i, 200]);
  return Buffer.from(await pdf.save());
}
const widths = async (b: Buffer) => (await PDFDocument.load(new Uint8Array(b))).getPages().map((p) => p.getWidth());

type Row = Record<string, any>;

function makeDb(t: { paper?: Row | null; paperOf?: string; file?: Buffer | null; supersede?: Row[]; links?: Record<string, Row[] | { error: string }> }) {
  const updates: Array<{ patch: Row; filters: Row }> = [];
  const reads: string[] = [];
  const client: any = {
    storage: {
      from: () => ({
        download: async () =>
          t.file ? { data: { arrayBuffer: async () => new Uint8Array(t.file as Buffer).buffer }, error: null } : { data: null, error: { message: "gone" } },
      }),
    },
    from(table: string) {
      const f: Row = {};
      let patch: Row | null = null;
      const q: any = {
        select: () => q,
        update: (p: Row) => ((patch = p), q),
        eq: (c: string, v: any) => ((f[c] = v), q),
        limit: () => q,
        in: (c: string, v: any) => ((f[`in:${c}`] = v), q),
        is: (c: string, v: any) => ((f[`is:${c}`] = v), q),
        not: (c: string, op: string, v: any) => ((f[`not:${c}`] = `${op} ${v}`), q),
        maybeSingle: async () => {
          reads.push(table);
          const mine = t.paper && f.id === t.paper.id && f.restaurant_id === (t.paperOf ?? "r1");
          return { data: mine ? t.paper : null, error: null };
        },
        then: (resolve: any, reject: any) => {
          if (patch) updates.push({ patch, filters: { ...f } });
          const link = !patch ? t.links?.[table] : undefined;
          if (link && "error" in link) return Promise.resolve({ data: null, error: { message: link.error } }).then(resolve, reject);
          if (link) return Promise.resolve({ data: link, error: null }).then(resolve, reject);
          const data = patch && patch.status === "superseded" ? (t.supersede ?? [{ id: "doc1" }]) : null;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return { db: { getClient: () => client } as unknown as DatabaseService, updates, reads };
}

const paper = (over: Row = {}): Row => ({
  id: "doc1",
  status: "needs_review",
  verified_at: null,
  paid_at: null,
  storage_path: "r1/documents/abc/bundle.pdf",
  content_type: "application/pdf",
  source_channel: "email",
  provider_id: "prov1",
  ...over,
});

describe("PaperSplitService.split", () => {
  const make = async (t: Parameters<typeof makeDb>[0] & { ingest?: jest.Mock }) => {
    const m = makeDb({ file: await bundle(3), ...t });
    let n = 0;
    const ingest = t.ingest ?? jest.fn(async () => ({ documentId: `child${++n}`, parsed: null, duplicate: false }));
    return { ...m, ingest, svc: new PaperSplitService(m.db, { ingest } as unknown as DocumentIntakeService) };
  };
  const twoPapers = [{ from: 1, to: 2 }, { from: 3, to: 3 }];

  it("files each range through the intake, stamps the children, and supersedes the bundle", async () => {
    const m = await make({ paper: paper() });
    const r = await m.svc.split("r1", "doc1", twoPapers);
    expect(r).toEqual({
      ok: true,
      parentId: "doc1",
      parentSuperseded: true,
      parts: [
        { from: 1, to: 2, documentId: "child1", alreadyOnFile: false, error: null },
        { from: 3, to: 3, documentId: "child2", alreadyOnFile: false, error: null },
      ],
    });
    const calls = m.ingest.mock.calls.map((c: any[]) => c[0]);
    expect(calls.map((c: Row) => [c.restaurantId, c.providerId, c.source, c.mimeType, c.sourceRef])).toEqual([
      ["r1", "prov1", "email", "application/pdf", "split:doc1:1-2"],
      ["r1", "prov1", "email", "application/pdf", "split:doc1:3-3"],
    ]);
    expect(await widths(calls[0].buffer)).toEqual([101, 102]);
    expect(await widths(calls[1].buffer)).toEqual([103]);
    const [stamp, sup] = m.updates;
    expect(stamp).toEqual({
      patch: { split_from_document_id: "doc1" },
      filters: { restaurant_id: "r1", "in:id": ["child1", "child2"], "is:split_from_document_id": null },
    });
    expect(sup.patch).toEqual({ status: "superseded" });
    expect(sup.filters).toMatchObject({ id: "doc1", restaurant_id: "r1", "is:verified_at": null, "is:paid_at": null });
  });

  it("a range the intake answers with the bundle itself is not filed: the bundle is superseded, then that range is filed again", async () => {
    const order: string[] = [];
    let call = 0;
    const m0 = makeDb({ file: await bundle(3), paper: paper() });
    const ingest = jest.fn(async () => {
      call++;
      order.push(`ingest${call}:${m0.updates.some((u) => u.patch.status === "superseded") ? "after" : "before"}-supersede`);
      // Call 1 is the range that prints the bundle's own number.
      return call === 1 ? { documentId: "doc1", parsed: null, duplicate: true } : { documentId: `child${call}`, parsed: null, duplicate: false };
    });
    const svc = new PaperSplitService(m0.db, { ingest } as unknown as DocumentIntakeService);
    const r = await svc.split("r1", "doc1", twoPapers);
    expect(r).toEqual({
      ok: true,
      parentId: "doc1",
      parentSuperseded: true,
      parts: [
        { from: 1, to: 2, documentId: "child3", alreadyOnFile: false, error: null },
        { from: 3, to: 3, documentId: "child2", alreadyOnFile: false, error: null },
      ],
    });
    expect(order).toEqual(["ingest1:before-supersede", "ingest2:before-supersede", "ingest3:after-supersede"]);
    // Both new children name the bundle; the bundle itself is never stamped as its own child.
    const stamped = m0.updates.filter((u) => u.patch.split_from_document_id).map((u) => u.filters["in:id"] ?? u.filters.id);
    expect(stamped).toEqual([["child2"], "child3"]);
  });

  it("if the range cannot be filed once the bundle is superseded, the bundle is put back and the split says so", async () => {
    let call = 0;
    const m0 = makeDb({ file: await bundle(3), paper: paper() });
    const ingest = jest.fn(async () => {
      call++;
      if (call === 1) return { documentId: "doc1", parsed: null, duplicate: true };
      if (call === 3) return { documentId: null, parsed: null, duplicate: false, error: "the reader was down" };
      return { documentId: `child${call}`, parsed: null, duplicate: false };
    });
    const svc = new PaperSplitService(m0.db, { ingest } as unknown as DocumentIntakeService);
    const r = await svc.split("r1", "doc1", twoPapers);
    expect(r).toMatchObject({ ok: false, status: 502, refused: expect.stringMatching(/Pages 1 to 2: the reader was down\. The paper was left as it was/) });
    const patches = m0.updates.map((u) => u.patch.status).filter(Boolean);
    expect(patches).toEqual(["superseded", "needs_review"]);
    expect(m0.updates[m0.updates.length - 1].filters).toMatchObject({ id: "doc1", restaurant_id: "r1", status: "superseded" });
  });

  it("another house's paper is not found, and nothing past it is read or written", async () => {
    const m = await make({ paper: paper(), paperOf: "r2" });
    expect(await m.svc.split("r1", "doc1", twoPapers)).toEqual({
      ok: false,
      status: 404,
      refused: "This paper is not one of this house's, so nothing was split.",
    });
    expect(m.ingest).not.toHaveBeenCalled();
    expect(m.updates).toEqual([]);
  });

  it.each([
    [{ status: "verified", verified_at: "2026-12-01T00:00:00Z" }, "This paper is verified, so it stays one paper. Nothing was split."],
    [{ verified_at: "2026-12-01T00:00:00Z" }, "This paper is verified, so it stays one paper. Nothing was split."],
    [{ paid_at: "2026-12-01T00:00:00Z" }, "This paper is marked paid, so it stays one paper. Nothing was split."],
    [{ status: "superseded" }, "This paper is superseded, so it stays one paper. Nothing was split."],
  ])("a checked, paid or replaced paper is 409 (%o)", async (over, words) => {
    const m = await make({ paper: paper(over) });
    expect(await m.svc.split("r1", "doc1", twoPapers)).toEqual({ ok: false, status: 409, refused: words });
    expect(m.ingest).not.toHaveBeenCalled();
  });

  it.each([
    ["document_deliveries", "This paper is matched to a delivery. Detach it from the delivery before splitting, so the papers are not priced twice. Nothing was split."],
    ["procurement_document_links", "This paper is matched to an order. Detach it from the order before splitting, so the papers are not priced twice. Nothing was split."],
  ])("a bundle linked through %s is 409 in words, and nothing is filed or written", async (table, words) => {
    const m = await make({ paper: paper(), links: { [table]: [{ document_id: "doc1" }] } });
    expect(await m.svc.split("r1", "doc1", twoPapers)).toEqual({ ok: false, status: 409, refused: words });
    expect(m.ingest).not.toHaveBeenCalled();
    expect(m.updates).toEqual([]);
  });

  it("a link that cannot be read is 502 and says so", async () => {
    const m = await make({ paper: paper(), links: { document_deliveries: { error: "timeout" } } });
    expect(await m.svc.split("r1", "doc1", twoPapers)).toEqual({
      ok: false,
      status: 502,
      refused: "The paper's delivery link could not be read, so nothing was split: timeout",
    });
    expect(m.ingest).not.toHaveBeenCalled();
  });

  it("a photograph is 422 before its file is read", async () => {
    const m = await make({ paper: paper({ content_type: "image/jpeg" }) });
    expect(await m.svc.split("r1", "doc1", twoPapers)).toMatchObject({ ok: false, status: 422, refused: expect.stringMatching(/photograph/) });
    expect(m.ingest).not.toHaveBeenCalled();
  });

  it("a stored file that is not a PDF is 422", async () => {
    const m = await make({ paper: paper({ content_type: null }), file: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) });
    expect(await m.svc.split("r1", "doc1", twoPapers)).toEqual({ ok: false, status: 422, refused: "This paper's file is not a PDF, so it cannot be split." });
  });

  it("ranges that leave a page out are 422, and nothing is filed", async () => {
    const m = await make({ paper: paper() });
    expect(await m.svc.split("r1", "doc1", [{ from: 1, to: 1 }, { from: 3, to: 3 }])).toEqual({
      ok: false,
      status: 422,
      refused: "Page 2 is in no range. Every page of the paper goes to one of the papers.",
    });
    expect(m.ingest).not.toHaveBeenCalled();
  });

  it("a range that fails leaves the bundle as it was; pages already on file are reported, not stamped", async () => {
    const ingest = jest
      .fn()
      .mockResolvedValueOnce({ documentId: "earlier", parsed: null, duplicate: true })
      .mockResolvedValueOnce({ documentId: null, parsed: null, duplicate: false, error: "the reader timed out" });
    const m = await make({ paper: paper(), ingest });
    const r = await m.svc.split("r1", "doc1", twoPapers);
    expect(r).toMatchObject({ ok: false, status: 502 });
    if (!r.ok) {
      expect(r.refused).toMatch(/^Pages 3 to 3: the reader timed out\. The paper was left as it was/);
      expect(r.parts?.[0]).toEqual({ from: 1, to: 2, documentId: "earlier", alreadyOnFile: true, error: null });
    }
    // Nothing new to stamp, and the bundle is not superseded.
    expect(m.updates).toEqual([]);
  });

  it("a bundle checked while it was being split is left checked, and says so", async () => {
    const m = await make({ paper: paper(), supersede: [] });
    const r = await m.svc.split("r1", "doc1", twoPapers);
    expect(r).toMatchObject({ ok: false, status: 409, refused: expect.stringMatching(/checked or paid while it was being split/) });
  });
});

describe("POST /procurement/documents/:id/split", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  it("refuses a session that does not hold the house's money before anything is read", async () => {
    const split = jest.fn();
    const c = new PaperSplitController({ split } as unknown as PaperSplitService);
    await expect(c.split(id, { ranges: [] }, { userId: "u", restaurantId: "r1", role: "staff" })).rejects.toThrow(/owner's or a manager's act/);
    expect(split).not.toHaveBeenCalled();
  });

  it("passes the house, the paper and the ranges, and a refusal reaches the house as its words and status", async () => {
    const split = jest.fn(async () => ({ ok: false, status: 409, refused: "This paper is verified, so it stays one paper. Nothing was split." }));
    const c = new PaperSplitController({ split } as unknown as PaperSplitService);
    const err = await c.split(id, { ranges: [{ from: 1, to: 1 }] }, { userId: "u", restaurantId: "r1", role: "owner" }).catch((e) => e);
    expect(split).toHaveBeenCalledWith("r1", id, [{ from: 1, to: 1 }]);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toEqual({ message: "This paper is verified, so it stays one paper. Nothing was split." });
  });
});
