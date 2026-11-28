/**
 * The price_moved producer (r109 g4): one notification per verified paper that
 * moved a price, to owners and managers only, once.
 *
 * Reads go through a small table-backed client that models the operators the
 * producer and `readLastPrintedPrices` use, including the embedded
 * `procurement_document_lines!inner` filter, so the compare runs the real
 * price-move.ts and the real last-other-paper basis.
 */
import { PriceMovedProducer } from "./price-moved.producer";
import { ProducerLedgerService } from "./producer-ledger.service";
import { FakeDb, fakeDatabase, fakeNotifications } from "./testing/fake-db";

const TENANT = "rest-1";
const OTHER = "rest-2";
const OWNER = "u-owner";
const MANAGER = "u-manager";
const STAFF = "u-staff";
const MEMBERS = [OWNER, MANAGER, STAFF];
const ZONE = "America/New_York";
const AUDIENCE = { ready: [...MEMBERS], deferred: [] as string[] };
const NOW = new Date("2026-11-27T18:00:00Z");
const GOOD = "inv-red";

type Row = Record<string, any>;

class Q {
  private f: Array<(r: Row) => boolean> = [];
  private nested: Array<(l: Row) => boolean> = [];
  private lim: number | null = null;
  private ord: Array<{ col: string; asc: boolean }> = [];
  private win: { from: number; to: number } | null = null;
  constructor(private rows: Row[]) {}
  select() { return this; }
  private add(col: string, test: (v: any) => boolean) {
    if (col.startsWith("procurement_document_lines."))
      this.nested.push((l) => test(l[col.split(".")[1]]));
    else this.f.push((r) => test(r[col]));
    return this;
  }
  eq(c: string, v: any) { return this.add(c, (x) => x === v); }
  neq(c: string, v: any) { return this.add(c, (x) => x !== v); }
  ilike(c: string, v: string) { return this.add(c, (x) => String(x ?? "").toLowerCase() === v.toLowerCase()); }
  in(c: string, vs: any[]) { return this.add(c, (x) => vs.includes(x)); }
  gte(c: string, v: any) { return this.add(c, (x) => x != null && x >= v); }
  gt(c: string, v: any) { return this.add(c, (x) => Number(x) > v); }
  lt(c: string, v: any) { return this.add(c, (x) => x != null && x < v); }
  not(c: string, _op: string, v: string) {
    const set = v.replace(/[()]/g, "").split(",");
    return this.add(c, (x) => !set.includes(x));
  }
  or() { return this; }
  order(col: string, o?: { ascending?: boolean }) { this.ord.push({ col, asc: o?.ascending !== false }); return this; }
  range(from: number, to: number) { this.win = { from, to }; return this; }
  limit(n: number) { this.lim = n; return this; }
  private run() {
    let out = this.rows.filter((r) => this.f.every((t) => t(r)));
    if (this.nested.length) {
      out = out
        .map((r) => ({
          ...r,
          procurement_document_lines: (r.procurement_document_lines ?? []).filter((l: Row) =>
            this.nested.every((t) => t(l)),
          ),
        }))
        .filter((r) => r.procurement_document_lines.length > 0);
    }
    if (this.ord.length) {
      out = [...out].sort((a, b) => {
        for (const { col, asc } of this.ord) {
          const c = a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0;
          if (c) return c * (asc ? 1 : -1);
        }
        return 0;
      });
    }
    if (this.win) out = out.slice(this.win.from, this.win.to + 1);
    if (this.lim != null) out = out.slice(0, this.lim);
    // PostgREST answers at most 1000 rows whatever the read asked for
    return out.slice(0, 1000);
  }
  maybeSingle() { return Promise.resolve({ data: this.run()[0] ?? null, error: null }); }
  then(res: any, rej: any) { return Promise.resolve({ data: this.run(), error: null }).then(res, rej); }
}

function build() {
  const db = new FakeDb();
  const tables: Record<string, Row[]> = {
    procurement_documents: [],
    procurement_document_lines: [],
    document_corrections: [] as Row[],
    providers: [{ id: "prov-1", name: "Anadolu Wines", restaurant_id: null }],
    restaurants: [{ id: TENANT, currency: "USD" }, { id: OTHER, currency: "USD" }],
    user_restaurant_access: [
      { restaurant_id: TENANT, user_id: OWNER, role: "owner", is_active: true },
      { restaurant_id: TENANT, user_id: MANAGER, role: "manager", is_active: true },
      { restaurant_id: TENANT, user_id: STAFF, role: "staff", is_active: true },
    ],
  };
  const failing = new Set<string>();
  const client = {
    from(t: string) {
      if (failing.has(t))
        return { select() { return this; }, in() { return this; }, order() { return this; }, range() { return this; }, then: (res: any) => Promise.resolve({ data: null, error: { message: `${t} is down` } }).then(res) };
      // The lines live on their paper for the embedded read, flat for the list.
      if (t === "procurement_documents")
        return new Q(
          tables.procurement_documents.map((d) => ({
            ...d,
            procurement_document_lines: tables.procurement_document_lines.filter((l) => l.document_id === d.id),
          })),
        );
      return new Q(tables[t] ?? []);
    },
  };
  const notifications = fakeNotifications(MEMBERS);
  const ledger = new ProducerLedgerService(fakeDatabase(db, MEMBERS) as any, notifications as any);
  const producer = new PriceMovedProducer({ getClient: () => client } as any, ledger);
  return { tables, notifications, producer, failing };
}

let n = 0;
function paper(t: Record<string, Row[]>, over: Row, lines: Row[]) {
  const id = over.id ?? `doc-${++n}`;
  t.procurement_documents.push({
    id, restaurant_id: TENANT, doc_type: "invoice", doc_number: "4471", provider_id: "prov-1",
    currency: "USD", status: "verified", verified_at: "2026-11-27T10:00:00Z", ...over,
  });
  lines.forEach((l, i) =>
    t.procurement_document_lines.push({
      document_id: id, restaurant_id: over.restaurant_id ?? TENANT, line_no: i + 1,
      inventory_id: GOOD, description: "House Red", qty_bottles: 12, uom: "bottle", ...l,
    }),
  );
  return id;
}
/** An earlier verified paper that priced the good at 5.00 a bottle. */
const earlier = (t: Record<string, Row[]>, over: Row = {}) =>
  paper(t, { id: "doc-old", doc_number: "4400", verified_at: "2026-10-01T10:00:00Z", ...over }, [{ line_total: 60 }]);

const sent = (nn: any) => nn.persistForRestaurant.calls.map((c: any[]) => c[1]);
const audiences = (nn: any) => nn.persistForRestaurant.calls.map((c: any[]) => c[2]?.onlyUserIds);

describe("PriceMovedProducer", () => {
  it("says a move once, in the house's words, and opens the paper", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables);
    paper(tables, { id: "doc-new" }, [{ line_total: 84 }]); // 7.00 a bottle vs 5.00
    const tally = await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    const [row] = sent(notifications);
    expect(tally.emitted).toBeGreaterThan(0);
    expect(row.message).toBe("Anadolu Wines, invoice 4471: House Red up 40% (5.00 -> 7.00).");
    expect(row.actionUrl).toBe("/receipts?doc=doc-new");
    expect(row.type).toBe("price_change");
  });

  it("lists three lines, then 'and N more'", async () => {
    const { tables, notifications, producer } = build();
    const goods = ["a", "b", "c", "d", "e"];
    paper(tables, { id: "doc-old", verified_at: "2026-10-01T10:00:00Z" },
      goods.map((g) => ({ inventory_id: g, description: `Wine ${g}`, line_total: 60 })));
    paper(tables, { id: "doc-new" },
      goods.map((g) => ({ inventory_id: g, description: `Wine ${g}`, line_total: 84 })));
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications)[0].message).toBe(
      "Anadolu Wines, invoice 4471: Wine a up 40% (5.00 -> 7.00), Wine b up 40% (5.00 -> 7.00), Wine c up 40% (5.00 -> 7.00), and 2 more.",
    );
  });

  it("[REVERT-FAILS] no move, or a move under the threshold, writes nothing", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables);
    paper(tables, { id: "doc-same" }, [{ line_total: 60 }]);
    paper(tables, { id: "doc-small", verified_at: "2026-11-27T11:00:00Z" }, [{ line_total: 63 }]); // 5 percent
    const tally = await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications)).toHaveLength(0);
    expect(tally.emitted).toBe(0);
  });

  it("[REVERT-FAILS] another house's paper, and a paper in another money, are not compared", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables);
    paper(tables, { id: "theirs", restaurant_id: OTHER }, [{ line_total: 84 }]);
    paper(tables, { id: "lira", currency: "TRY", verified_at: "2026-11-27T11:00:00Z" }, [{ line_total: 84 }]);
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications)).toHaveLength(0);
  });

  it("[REVERT-FAILS] two papers checked in one window are each compared with what came before, not with each other", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables, { doc_date: "2026-10-01" }); // 5.00 a bottle
    // A new paper at 10.00, checked first; then a late-filed older paper, also 10.00.
    paper(tables, { id: "doc-new", doc_date: "2026-11-26", verified_at: "2026-11-27T09:00:00Z" }, [{ line_total: 120 }]);
    paper(tables, { id: "doc-late", doc_number: "4300", doc_date: "2026-10-15", verified_at: "2026-11-27T10:00:00Z" }, [{ line_total: 120 }]);
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications).map((r: any) => r.actionUrl)).toContain("/receipts?doc=doc-new");
    expect(sent(notifications).find((r: any) => r.actionUrl === "/receipts?doc=doc-new").message).toBe(
      "Anadolu Wines, invoice 4471: House Red up 100% (5.00 -> 10.00).",
    );
  });

  it("[REVERT-FAILS] a re-run writes nothing", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables);
    paper(tables, { id: "doc-new" }, [{ line_total: 84 }]);
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    const first = sent(notifications).length;
    const second = await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(first).toBeGreaterThan(0);
    expect(sent(notifications)).toHaveLength(first);
    expect(second.emitted).toBe(0);
    expect(second.alreadyClaimed).toBeGreaterThan(0);
  });

  it("[REVERT-FAILS] a move on a late line of a long paper is read past the 1000-row cap", async () => {
    const { tables, notifications, producer } = build();
    const goods = Array.from({ length: 25 }, (_, j) => `z${j + 1}`);
    paper(tables, { id: "doc-old", verified_at: "2026-10-01T10:00:00Z" },
      goods.map((g) => ({ inventory_id: g, description: `Wine ${g}`, line_total: 60 })));
    // 49 papers of 25 priced-but-uncompared lines, then the one that moved on line 22:
    // 50 x 25 = 1250 lines, so a capped read never reaches line 22.
    for (let k = 1; k <= 49; k++)
      paper(tables, { id: `doc-${String(k).padStart(2, "0")}`, doc_number: `n${k}`, verified_at: `2026-11-27T09:${String(k).padStart(2, "0")}:00Z` },
        Array.from({ length: 25 }, (_, j) => ({ inventory_id: `p${k}-${j}`, description: `Other ${k}-${j}`, line_total: 60 })));
    paper(tables, { id: "doc-99", doc_number: "4471", verified_at: "2026-11-27T10:30:00Z" },
      goods.map((g, j) => ({ inventory_id: g, description: `Wine ${g}`, line_total: j === 21 ? 84 : 60 })));
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications).map((r: any) => r.message)).toEqual([
      "Anadolu Wines, invoice 4471: Wine z22 up 40% (5.00 -> 7.00).",
    ]);
  });

  it("[REVERT-FAILS] staff are never in the audience", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables);
    paper(tables, { id: "doc-new" }, [{ line_total: 84 }]);
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    const who = audiences(notifications).flat();
    expect(who.length).toBeGreaterThan(0);
    expect(who).not.toContain(STAFF);
    expect(new Set(who)).toEqual(new Set([OWNER, MANAGER]));
  });

  // r109 invoices walk: a correction writes document_corrections, never the line columns.
  const fix = (document_id: string, path: string, value: number, over: Row = {}) => ({
    id: `c-${document_id}-${path}`, document_id, revision: 2, kind: "correction", field_path: path, after: { value }, ...over,
  });

  it("[REVERT-FAILS] a line total the owner corrected is priced as corrected, not as first read", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables); // 5.00 a bottle
    paper(tables, { id: "doc-new" }, [{ line_total: 120 }]); // read as 10.00: +100 percent
    tables.document_corrections.push(fix("doc-new", "lines[0].netAmount", 60)); // corrected to 5.00
    const tally = await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications)).toHaveLength(0);
    expect(tally.emitted).toBe(0);
  });

  it("[REVERT-FAILS] the basis paper is read as corrected too", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables, {}); // stored 5.00 a bottle ...
    tables.document_corrections.push(fix("doc-old", "lines[0].netAmount", 120)); // ... corrected to 10.00
    paper(tables, { id: "doc-new" }, [{ line_total: 120 }]); // 10.00: no move from 10.00
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications)).toHaveLength(0);
  });

  it("a correction to the basis makes a real move visible, and a correction to another paper does not leak", async () => {
    const { tables, notifications, producer } = build();
    earlier(tables, {});
    paper(tables, { id: "doc-new" }, [{ line_total: 84 }]); // 7.00 against 5.00
    tables.document_corrections.push(fix("someone-else", "lines[0].netAmount", 1));
    await producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW);
    expect(sent(notifications)[0].message).toBe("Anadolu Wines, invoice 4471: House Red up 40% (5.00 -> 7.00).");
  });

  it("[REVERT-FAILS] an unreadable corrections table fails the run and sends nothing", async () => {
    const { tables, notifications, producer, failing } = build();
    earlier(tables);
    paper(tables, { id: "doc-new" }, [{ line_total: 84 }]);
    failing.add("document_corrections");
    await expect(producer.sweepTenant(TENANT, ZONE, AUDIENCE, NOW)).rejects.toThrow(/corrections to these papers could not be read/);
    expect(sent(notifications)).toHaveLength(0);
  });
});
