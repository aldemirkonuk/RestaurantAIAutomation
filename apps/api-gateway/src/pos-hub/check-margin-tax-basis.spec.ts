/**
 * One reader for a sale cost's tax basis (r115 inventory-1). The sale's own
 * stamp (wine_consumption_log.cost_tax_basis, 20291218500300) is what the check
 * margin reads; the lot it was drawn from first is never asked. A sale booked
 * before that stamp reads the one settlement the stamp would have come from.
 */
import { PosHubService } from "./pos-hub.service";
import { COST_TAX_BASIS_NOT_STATED } from "./sale-cost";

const part = (order_id: string, invoiced = true) => ({ order_id, delivery_id: null, lot_id: `lot-${order_id}`, qty: 1, unit_cost: 10, invoiced });
const SALE = {
  id: "wl-1",
  wine_name: "Gin",
  quantity: 1,
  volume_ml: 750,
  total_revenue: 50,
  cost_at_sale: 10,
  cost_unit_at_sale: 10,
  cost_basis: "invoice_lot_wac",
  cost_source_order_id: "o1",
  cost_source_lot_id: "lot-o1",
  cost_parts: [part("o1")] as unknown,
  cost_tax_basis: null as string | null,
  inventory_id: "gin",
  notes: "pos:square:chk-1:a|1:#0",
};
const settled = (o: Record<string, unknown> = {}) => ({ restaurant_id: "house-a", inventory_id: "gin", source_order_id: "o1", new_cost_provenance: "invoice", new_unit_cost: 10, cost_tax_basis: "net", created_at: "2026-12-01", id: "r1", ...o });

/** Filters, orders, pages and returns only the columns asked for, so a dropped filter or column changes the answer. */
function svc(sale: Partial<typeof SALE>, revaluations: any[] = [settled()], noColumn = false) {
  const tables: Record<string, any[]> = {
    wine_consumption_log: [{ ...SALE, ...sale, restaurant_id: "house-a", source: "pos" }],
    pos_checks: [{ restaurant_id: "house-a", external_check_id: "chk-1", subtotal: 50, voided: false, items: [{ qty: 1, price: 50 }] }],
    restaurants: [{ id: "house-a", tax_basis: "prices_exclude_tax" }],
    // The decoy: the source lot says net whatever the sale says.
    inventory_lots: [{ id: "lot-o1", restaurant_id: "house-a", cost_tax_basis: "net" }],
    inventory_lot_revaluations: revaluations,
  };
  const read: string[] = [];
  const client = {
    from(table: string) {
      read.push(table);
      let rows = [...tables[table]];
      let error: { code: string; message: string } | null = null;
      let cols: string[] = [];
      const keys: Array<[string, boolean]> = [];
      let range: [number, number] = [0, 999];
      const q: any = {
        select: (c: string) => {
          cols = c.split(",").map((x) => x.trim());
          if (noColumn && /cost_tax_basis/.test(c)) error = { code: "42703", message: "no such column" };
          return q;
        },
        eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
        in: (k: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[k]))), q),
        like: () => q,
        order: (k: string, o: { ascending: boolean }) => (keys.push([k, o.ascending]), q),
        range: (a: number, b: number) => ((range = [a, b]), q),
        // main's check margin pages on id (r115-6): .gt past the last id, .limit for the page.
        gt: (k: string, v: unknown) => ((rows = rows.filter((r) => String(r[k]) > String(v))), q),
        limit: (n: number) => ((range = [range[0], range[0] + n - 1]), q),
        then: (res: any, rej: any) => {
          rows.sort((a, b) => {
            for (const [k, up] of keys) if (a[k] !== b[k]) return a[k] < b[k] === up ? -1 : 1;
            return 0;
          });
          return Promise.resolve(error ? { data: null, error } : { data: rows.slice(range[0], range[1] + 1).map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))), error: null }).then(res, rej);
        },
      };
      return q;
    },
  };
  return { s: new PosHubService({ getClient: () => client } as any, undefined as any), read };
}
const missing = async (...a: Parameters<typeof svc>) => {
  const { s, read } = svc(...a);
  const m = await s.getCheckMargin("house-a", "chk-1");
  expect(m.lines).toHaveLength(1);
  expect(m.margin).toBe(40);
  expect(read).not.toContain("inventory_lots");
  return (m.lines[0].costNote ?? "").includes(COST_TAX_BASIS_NOT_STATED);
};

describe("getCheckMargin: the sale's own tax basis", () => {
  it("a sale over two orders with different stamps is not stated, though its source lot says net", async () => {
    expect(await missing({ cost_parts: [part("o1"), part("o2")] }, [settled(), settled({ id: "r2", source_order_id: "o2", cost_tax_basis: "gross_cost" })])).toBe(true);
  });

  it("a sale that states its basis keeps it, and no settlement is read", async () => {
    const { s, read } = svc({ cost_tax_basis: "gross_cost" }, [settled({ cost_tax_basis: null })]);
    const m = await s.getCheckMargin("house-a", "chk-1");
    expect(m.lines[0].costNote).toBeNull();
    expect(read).not.toContain("inventory_lot_revaluations");
  });

  it("an old sale over one order takes the stamp its lot left on that order's settlement", async () => {
    expect(await missing({})).toBe(false);
    expect(await missing({ cost_basis: "invoice_restated", cost_parts: null })).toBe(false);
  });

  it("the newest settlement decides, of this good, this order and this house only", async () => {
    expect(await missing({}, [settled(), settled({ id: "r2", created_at: "2026-12-02", cost_tax_basis: null })])).toBe(true);
    for (const other of [{ inventory_id: "rum" }, { source_order_id: "o9" }, { restaurant_id: "house-b" }, { new_cost_provenance: "manual" }])
      expect(await missing({}, [settled(other)])).toBe(true);
  });

  it("a settlement past the first 1000 rows of the order is still found", async () => {
    const rum = Array.from({ length: 1000 }, (_, i) => settled({ id: `x${i}`, inventory_id: "rum", created_at: "2026-12-09" }));
    expect(await missing({}, [...rum, settled()])).toBe(false);
  });

  it("a bottle priced from its ledger row reads it only at the settled cost", async () => {
    const drawn = { cost_basis: "ledger_lot_draw", cost_parts: null };
    expect(await missing(drawn)).toBe(false);
    expect(await missing({ ...drawn, cost_unit_at_sale: 9.5 })).toBe(true);
  });

  it.each([
    ["a part no paper reached", { cost_parts: [part("o1", false)] }],
    ["a typed cost", { cost_basis: "agreed_lot_wac" }],
    ["a partial cost", { cost_basis: "invoice_lot_wac_partial" }],
    ["an average that kept no parts", { cost_parts: null }],
    ["a draw that names no order", { cost_basis: "ledger_lot_draw", cost_parts: null, cost_source_order_id: null as any }],
    ["parts the caller did not read", { cost_basis: "invoice_restated", cost_parts: undefined }],
  ])("%s stays not stated", async (_what, sale) => {
    expect(await missing(sale)).toBe(true);
  });

  it("a schema without the column still gives the margin, and says not stated", async () => {
    expect(await missing({}, [settled()], true)).toBe(true);
  });
});
