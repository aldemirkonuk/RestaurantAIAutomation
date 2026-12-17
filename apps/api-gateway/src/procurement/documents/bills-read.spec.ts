import { HttpException } from "@nestjs/common";
import { BillsExportController } from "./bills-export.controller";
import type { AccountCode, BillClass } from "./bills-export";
import { readBills } from "./bills-read";

const HOUSE = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const ALL: BillClass[] = ["Wine", "Beer", "Spirits", "Food", "Not classed", "N/A drinks", "Other", "Cider/Sake", "freight", "deposit", "discount"];
const CODES: AccountCode[] = ALL.map((c, i) => ({ class: c, account_code: String(500 + i), tax_type: "INPUT2" }));

// ---------------------------------------------------------------------------
// The read, through a fake PostgREST that records every filter.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const calls: Array<{ table: string; eq: Array<[string, unknown]> }> = [];
  const from = (table: string) => {
    const st = { eq: [] as Array<[string, unknown]>, in: [] as Array<[string, unknown[]]>, or: "", limit: Infinity, range: [0, Infinity] };
    calls.push({ table, eq: st.eq });
    const run = () => {
      let rows = (tables[table] ?? []).filter(
        (row) => st.eq.every(([k, v]) => row[k] === v) && st.in.every(([k, vs]) => vs.includes(row[k])),
      );
      if (table === "procurement_documents") {
        rows = rows.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)));
        const k = /created_at\.gt\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.gt\."([^"]+)"\)/.exec(st.or);
        if (k) rows = rows.filter((x) => String(x.created_at) > k[1] || (x.created_at === k[1] && String(x.id) > k[2]));
      }
      rows = rows.slice(st.range[0], st.range[1] + 1).slice(0, st.limit);
      return { data: rows, error: null };
    };
    const q: any = {
      select: () => q,
      eq: (k: string, v: unknown) => (st.eq.push([k, v]), q),
      in: (k: string, v: unknown[]) => (st.in.push([k, v]), q),
      gte: () => q,
      lte: () => q,
      order: () => q,
      or: (s: string) => ((st.or = s), q),
      limit: (n: number) => ((st.limit = n), Promise.resolve(run())),
      range: (a: number, b: number) => ((st.range = [a, b]), Promise.resolve(run())),
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  return { client: { from }, calls };
}

function house(nPapers: number, restaurantId = HOUSE) {
  const docs: Row[] = [];
  const lines: Row[] = [];
  for (let i = 0; i < nPapers; i++) {
    const id = `d${String(i).padStart(5, "0")}`;
    docs.push({
      id,
      restaurant_id: restaurantId,
      status: "verified",
      doc_type: "invoice",
      doc_number: `B-${i}`,
      doc_date: "2026-11-02",
      currency: "TRY",
      total: "110.00",
      tax: "0",
      created_at: `2026-11-02T10:00:00.${String(i % 7).padStart(6, "0")}+00:00`,
      extracted: { vendorName: "Vendor" },
    });
    lines.push({ id: `l${i}`, document_id: id, restaurant_id: restaurantId, line_no: 1, line_total: "110.00", inventory_id: null });
  }
  return {
    procurement_documents: docs,
    procurement_document_lines: lines,
    house_account_codes: CODES.map((c) => ({ ...c, restaurant_id: restaurantId })),
  };
}

describe("bills for the books: the read", () => {
  const vendors = async (rows: Row[]) => new Map(rows.map((r) => [r.id as string, "Vendor"]));

  it("reads 1001 papers past the 1000-row page, each once, every hop on this house", async () => {
    const { client, calls } = fakeDb(house(1001));
    const out = await readBills(client, HOUSE, "2026-11-01", "2026-11-30", "qbo", vendors);
    expect(out.bills).toBe(1001);
    expect(new Set(out.csv.trim().split("\r\n").slice(1).map((r) => r.split(",")[0])).size).toBe(1001);
    expect(calls.filter((c) => c.table === "procurement_documents")).toHaveLength(2);
    for (const c of calls) expect(c.eq).toContainEqual(["restaurant_id", HOUSE]);
  });

  it("another house's papers never reach this house's file", async () => {
    const { client } = fakeDb(house(3, OTHER));
    const out = await readBills(client, HOUSE, "2026-11-01", "2026-11-30", "xero", vendors);
    expect([out.bills, out.held.length]).toEqual([0, 0]);
    expect(out.csv).not.toContain("B-0");
  });
});

describe("bills for the books: the routes", () => {
  const ctl = (tables: Record<string, Row[]> = house(2)) => {
    const db = fakeDb(tables);
    return { c: new BillsExportController({ getClient: () => db.client } as never), db };
  };
  const staff = { userId: "u", restaurantId: HOUSE, role: "staff" };
  const owner = { userId: "u", restaurantId: HOUSE, role: "owner" };

  it("staff get a 403 in words and nothing is read", async () => {
    const { c, db } = ctl();
    const calls: Array<() => Promise<unknown>> = [
      () => c.bills(staff, "xero", "2026-11-01", "2026-11-30"),
      () => c.accountCodes(staff),
      () => c.setAccountCodes(staff, { codes: [{ class: "Wine", accountCode: "500" }] }),
    ];
    for (const call of calls) {
      const e = await Promise.resolve().then(call).catch((x) => x);
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(403);
      expect(String((e as HttpException).message)).toContain("ask a manager or an owner");
    }
    expect(db.calls).toHaveLength(0);
  });

  it("refuses an unknown format or a backwards period in words", async () => {
    const { c } = ctl();
    await expect(c.bills(owner, "sage", "2026-11-01", "2026-11-30")).rejects.toThrow("format=xero or format=qbo");
    await expect(c.bills(owner, "xero", "2026-11-30", "2026-11-01")).rejects.toThrow("after it ends");
  });

  it("an owner gets the file and the held list", async () => {
    const { c } = ctl();
    const out = await c.bills(owner, "xero", "2026-11-01", "2026-11-30");
    expect(out.bills).toBe(2);
    expect(out.filename).toBe("bills-xero-2026-11-01-to-2026-11-30.csv");
  });

  it("saving codes refuses a class a bill does not carry, before writing", async () => {
    const { c, db } = ctl();
    await expect(c.setAccountCodes(owner, { codes: [{ class: "Tips", accountCode: "1" }] })).rejects.toThrow("is not a class");
    expect(db.calls).toHaveLength(0);
  });
});
