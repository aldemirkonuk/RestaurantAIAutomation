import { DocumentsController } from "./documents.controller";
import { foldDepositsHeld, readDepositsHeld, type HeldPaper } from "./deposits-held";

/**
 * Deposits each vendor holds (r113 invoices-r113-g5).
 * held(vendor, currency) = Σ sign × (deposits − crv) over verified invoices
 * and credit memos, in integer cents, never across currencies.
 */
const EFES = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FOREIGN = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;

/** A PostgREST stand-in that really filters eq / in / gt and pages by limit. */
function fakeDb(t: Record<string, Row[]>) {
  const seen: Array<{ table: string; eq: Record<string, unknown>; gt: unknown[] }> = [];
  const db = {
    from(table: string) {
      const eq: Record<string, unknown> = {};
      const ins: Record<string, unknown[]> = {};
      const gt: unknown[] = [];
      let gtVal: string | null = null;
      let lim = Infinity;
      seen.push({ table, eq, gt });
      const rows = () =>
        (t[table] ?? [])
          .filter((r) => Object.entries(eq).every(([k, v]) => r[k] === v))
          .filter((r) => Object.entries(ins).every(([k, vs]) => vs.includes(r[k])))
          .filter((r) => gtVal === null || String(r.id) > gtVal)
          .sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const q: any = {
        select: () => q,
        eq: (k: string, v: unknown) => ((eq[k] = v), q),
        in: (k: string, vs: unknown[]) => ((ins[k] = vs), q),
        gt: (_k: string, v: string) => ((gtVal = v), gt.push(v), q),
        order: () => q,
        limit: (n: number) => ((lim = n), q),
        range: async (a: number, b: number) => ({ data: rows().slice(a, b + 1), error: null }),
        then: (res: (v: unknown) => unknown) => res({ data: rows().slice(0, lim), error: null }),
      };
      return q;
    },
  };
  return { db, seen };
}

const paper = (id: string, extra: Row = {}): Row => ({
  id,
  restaurant_id: "house-a",
  status: "verified",
  doc_type: "invoice",
  currency: "TRY",
  total: null,
  tax: null,
  deposit_total: null,
  provider_id: EFES,
  extracted: null,
  ...extra,
});

describe("foldDepositsHeld — the held balance", () => {
  it("an invoice's 24.00 deposit less a 10.00 empties credit memo holds 14.00", () => {
    const papers = [
      { ...paper("a"), extracted: { lines: [{ lineNo: 1, lineKind: "deposit" }] } },
      { ...paper("b", { doc_type: "credit_memo", deposit_total: "10.00" }) },
    ] as unknown as HeldPaper[];
    const lines = new Map([["a", [{ line_total: "24.00", kind: "deposit", description: "Keg deposit" }]]]);
    const out = foldDepositsHeld(papers, lines, new Map([[EFES, "Efes"]]));
    expect(out.vendors).toEqual([
      { vendorId: EFES, vendor: "Efes", currency: "TRY", held: 1400, crv: 0, papers: 2 },
    ]);
  });

  it("two currencies of one vendor stay two rows and are never added", () => {
    const papers = [
      paper("a", { deposit_total: "24.00" }),
      paper("b", { deposit_total: "5.00", currency: "eur" }),
    ] as unknown as HeldPaper[];
    const out = foldDepositsHeld(papers, new Map(), new Map([[EFES, "Efes"]]));
    expect(out.vendors.map((v) => [v.currency, v.held])).toEqual([
      ["EUR", 500],
      ["TRY", 2400],
    ]);
  });

  it("a negative deposit line for empties back on an invoice lowers the held amount", () => {
    const papers = [paper("a")] as unknown as HeldPaper[];
    const lines = new Map([
      ["a", [
        { line_total: "30.00", kind: "deposit", description: "Keg deposit" },
        { line_total: "-12.00", kind: "deposit", description: "Kegs returned" },
      ]],
    ]);
    expect(foldDepositsHeld(papers, lines, new Map()).vendors[0].held).toBe(1800);
  });

  it("CRV is summed apart and is not held by the vendor", () => {
    const papers = [paper("a", { currency: "USD" })] as unknown as HeldPaper[];
    const lines = new Map([
      ["a", [
        { line_total: "1.20", kind: "deposit", description: "CA CRV" },
        { line_total: "30.00", kind: "deposit", description: "Keg deposit" },
      ]],
    ]);
    const v = foldDepositsHeld(papers, lines, new Map()).vendors[0];
    expect([v.held, v.crv]).toEqual([3000, 120]);
  });

  it("a paper with a deposit and no currency is counted and added to nothing; a statement is not a purchase", () => {
    const papers = [
      paper("a", { deposit_total: "9.00", currency: null }),
      paper("s", { deposit_total: "50.00", doc_type: "statement" }),
    ] as unknown as HeldPaper[];
    const out = foldDepositsHeld(papers, new Map(), new Map());
    expect(out).toEqual({ vendors: [], papersWithoutCurrency: 1 });
  });
});

describe("readDepositsHeld — the read", () => {
  it("reads every verified paper past 1000 by keyset on id, and every house hop names the house", async () => {
    const docs: Row[] = Array.from({ length: 1001 }, (_, i) =>
      paper(`p${String(i).padStart(5, "0")}`, { deposit_total: "1.00" }),
    );
    docs.push(paper("zz-other-house", { restaurant_id: "house-b", deposit_total: "500.00" }));
    docs.push(paper("zz-unverified", { status: "pending_review", deposit_total: "500.00" }));
    const { db, seen } = fakeDb({
      procurement_documents: docs,
      providers: [
        { id: EFES, restaurant_id: "house-a", name: "Efes" },
        { id: FOREIGN, restaurant_id: "house-b", name: "Not ours" },
      ],
    });
    const out = await readDepositsHeld(db, "house-a");
    expect(out.vendors).toEqual([
      { vendorId: EFES, vendor: "Efes", currency: "TRY", held: 100100, crv: 0, papers: 1001 },
    ]);
    const pages = seen.filter((s) => s.table === "procurement_documents");
    expect(pages).toHaveLength(2);
    expect(pages[1].gt).toEqual(["p00999"]);
    for (const s of seen.filter((x) => !["beverages", "document_corrections"].includes(x.table)))
      expect(s.eq.restaurant_id).toBe("house-a");
  });

  it("the line kind is read from the snapshot by line_no", async () => {
    const { db } = fakeDb({
      procurement_documents: [
        paper("a", { extracted: { lines: [{ lineNo: 1, lineKind: "goods" }, { lineNo: 2, lineKind: "deposit" }] } }),
      ],
      procurement_document_lines: [
        { id: "l1", document_id: "a", restaurant_id: "house-a", line_no: 1, line_total: "100.00" },
        { id: "l2", document_id: "a", restaurant_id: "house-a", line_no: 2, line_total: "24.00" },
      ],
      providers: [{ id: EFES, restaurant_id: "house-a", name: "Efes" }],
    });
    const out = await readDepositsHeld(db, "house-a");
    expect(out.vendors[0].held).toBe(2400);
  });
});

describe("GET procurement/documents/deposits-held — the gate", () => {
  const Ctor = DocumentsController as any;
  const as = (role: string, restaurantId = "house-a") => ({ userId: "u1", restaurantId, role }) as any;
  const make = (t: Record<string, Row[]>) => {
    const f = fakeDb(t);
    const db = { getClient: jest.fn(() => f.db) };
    return { c: new Ctor({}, db, ...Array.from({ length: 10 }, () => ({}))), db };
  };
  const tables = () => ({
    procurement_documents: [paper("a", { deposit_total: "24.00" }), paper("b", { provider_id: OTHER, deposit_total: "7.00" })],
    providers: [
      { id: EFES, restaurant_id: "house-a", name: "Efes" },
      { id: OTHER, restaurant_id: "house-a", name: "Tuborg" },
      { id: FOREIGN, restaurant_id: "house-b", name: "Not ours" },
    ],
  });

  it("staff get a 403 in words and nothing is read", async () => {
    const { c, db } = make(tables());
    await expect(c.depositsHeld(as("staff"))).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("an owner or a manager"),
    });
    expect(db.getClient).not.toHaveBeenCalled();
  });

  it("an owner reads every vendor's balance", async () => {
    const { c } = make(tables());
    const out = await c.depositsHeld(as("owner"));
    expect(out.vendors.map((v: any) => [v.vendor, v.held])).toEqual([
      ["Efes", 2400],
      ["Tuborg", 700],
    ]);
  });

  it("a manager narrows to one vendor of the house", async () => {
    const { c } = make(tables());
    const out = await c.depositsHeld(as("manager"), OTHER);
    expect(out.vendors).toEqual([
      { vendorId: OTHER, vendor: "Tuborg", currency: "TRY", held: 700, crv: 0, papers: 1 },
    ]);
  });

  it("another house's vendor id is a 404, never an empty answer", async () => {
    const { c } = make(tables());
    await expect(c.depositsHeld(as("owner"), FOREIGN)).rejects.toMatchObject({ status: 404 });
    await expect(c.depositsHeld(as("owner"), "not-a-uuid")).rejects.toMatchObject({ status: 404 });
  });
});
