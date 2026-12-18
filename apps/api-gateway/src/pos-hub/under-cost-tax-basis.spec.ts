/**
 * The under-cost list reads the till's lines with the check margin's own
 * columns (#3292): each sale's cost_tax_basis, and what a sale booked before
 * 20291218500300 needs to read its order's settlement. A database from before
 * that column still answers the list, with no basis stated; the lots are never
 * asked.
 */
import { PosHubService } from "./pos-hub.service";

const HOUSE = "11111111-1111-1111-1111-111111111111";
const AT = "2026-11-19T18:00:00+00:00";
const NOW = new Date("2026-11-20T12:00:00Z");

type Row = Record<string, unknown>;

function fake(noColumn: boolean) {
  const tables: Record<string, Row[]> = {
    restaurants: [{ id: HOUSE, timezone: "Europe/Istanbul", country: null, tax_basis: "prices_exclude_tax", currency: "TRY" }],
    pos_checks: [{ id: "pc1", restaurant_id: HOUSE, external_check_id: "k1", subtotal: 8, items: [{ qty: 1, price: 8 }], voided: false, closed_at: AT }],
    wine_consumption_log: [
      { id: "wl1", restaurant_id: HOUSE, source: "pos", wine_name: "House red", quantity: 1, volume_ml: 150, total_revenue: 8, cost_at_sale: 9, cost_basis: "invoice_lot_wac", cost_source_order_id: "o1", cost_unit_at_sale: 9, cost_parts: null, inventory_id: "red", cost_tax_basis: "net", notes: "pos:square:k1:a|1:#0", created_at: AT },
    ],
    inventory_lot_revaluations: [],
    inventory_lots: [],
  };
  const selects: Array<{ table: string; columns: string }> = [];
  const client = {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      let error: { code: string; message: string } | null = null;
      const q: any = {
        select: (c: string) => {
          selects.push({ table, columns: c });
          if (noColumn && table === "wine_consumption_log" && /cost_tax_basis/.test(c)) error = { code: "42703", message: "column wine_consumption_log.cost_tax_basis does not exist" };
          return q;
        },
        eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
        in: (k: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[k]))), q),
        gte: (k: string, v: string) => ((rows = rows.filter((r) => Date.parse(String(r[k])) >= Date.parse(v))), q),
        lt: (k: string, v: string) => ((rows = rows.filter((r) => Date.parse(String(r[k])) < Date.parse(v))), q),
        order: () => q,
        or: () => q,
        range: () => q,
        limit: (n: number) => Promise.resolve(error ? { data: null, error } : { data: rows.slice(0, n), error: null }),
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then: (res: any, rej: any) => Promise.resolve(error ? { data: null, error } : { data: rows, error: null }).then(res, rej),
      };
      return q;
    },
  };
  return { svc: new PosHubService({ getClient: () => client } as never), selects };
}

describe("rung under cost: the sale's own tax basis (#3292)", () => {
  it("reads each line's cost_tax_basis and the settlement columns, never the lots", async () => {
    const { svc, selects } = fake(false);
    const r = await svc.getUnderCost(HOUSE, 7, NOW);
    expect(r.buttons.map((b) => b.button)).toEqual(["House red"]);
    const lines = selects.filter((s) => s.table === "wine_consumption_log").map((s) => s.columns);
    expect(lines).toHaveLength(1);
    for (const c of ["cost_tax_basis", "inventory_id", "cost_unit_at_sale", "cost_parts"]) expect(lines[0]).toContain(c);
    expect(selects.map((s) => s.table)).not.toContain("inventory_lots");
  });

  it("a database from before the column still answers the list (42703), reading the lines once more without it", async () => {
    const { svc, selects } = fake(true);
    const r = await svc.getUnderCost(HOUSE, 7, NOW);
    expect(r.buttons.map((b) => b.button)).toEqual(["House red"]);
    const lines = selects.filter((s) => s.table === "wine_consumption_log").map((s) => s.columns);
    expect(lines).toHaveLength(2);
    expect(lines[1]).not.toContain("cost_tax_basis");
  });
});
