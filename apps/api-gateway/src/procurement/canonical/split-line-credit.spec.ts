/**
 * r112 (invoices-r112-8): a mixed case split into its goods is costed through
 * the landed run as the lines of its goods, so a credit on the line, and the
 * paper's charges, reach each good by its part. #2781's reader cases are
 * ported here onto the landed flow. Fixtures are SYNTHETIC.
 */
import { DatabaseService } from "../../database/database.service";
import { makeMockDb, MockDb } from "./delivery-mock";
import { DeliveryStockService } from "./delivery-stock.service";

const REST = "11111111-1111-1111-1111-111111111111";
const DEL = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const ORD = "abababab-abab-abab-abab-abababababab";
const MALBEC = "aaaaaaaa-0000-4000-8000-00000000000a";
const CHARD = "aaaaaaaa-0000-4000-8000-00000000000b";
const ROSE = "aaaaaaaa-0000-4000-8000-00000000000c";
const DOC = "inv-1";
const USER = "u1";

describe("a split mixed case is costed as its goods' lines (r112 invoices-r112-8)", () => {
  let db: MockDb;
  let service: DeliveryStockService;
  const mixed = (over: Record<string, unknown> = {}) => ({
    id: "L1", document_id: DOC, line_no: 1, inventory_id: MALBEC, qty: 1, qty_bottles: 12,
    uom: "case", pack_size: 12, unit_price: 180, line_total: 180, description: "Mixed case", vendor_sku: null, ...over,
  });
  const part = (n: number, over: Record<string, unknown>) => ({
    document_id: DOC, line_no: 1, part_no: n, inventory_id: null, order_line_id: null, qty_bottles: 6, amount: "90.00", ...over,
  });
  const twoParts = (a = "90.00", b = "90.00") => [part(1, { inventory_id: MALBEC, amount: a }), part(2, { inventory_id: CHARD, amount: b })];
  const claim = (amount: string, currency = "USD") => ({
    id: "cr-1", document_line_id: "L1", credited_amount: amount, currency, state: "credited", reason: "price_variance", document_id: DOC,
  });

  beforeEach(() => {
    db = makeMockDb();
    db.reset();
    service = new DeliveryStockService(db.client as unknown as DatabaseService);
    db.answers.deliveries = { data: { id: DEL, state: "VERIFIED", order_id: ORD }, error: null };
    db.answers.inventory_transactions = {
      data: [
        { inventory_id: MALBEC, quantity_change: 6 },
        { inventory_id: CHARD, quantity_change: 6 },
      ],
      error: null,
    };
    db.answers.document_deliveries = { data: [{ document_id: DOC, delivery_id: DEL, role: "invoice" }], error: null };
    db.answers.procurement_documents = { data: [{ id: DOC, doc_number: "A-1" }], error: null };
    db.answers.procurement_document_lines = { data: [mixed()], error: null };
    db.answers.procurement_credits = { data: [], error: null };
    db.answers.document_corrections = { data: [], error: null };
    db.answers.delivery_proposals = { data: [], error: null };
    db.answers.restaurants = { data: { currency: "USD", tax_basis: "not_vat_charging" }, error: null };
    db.rpcAnswers.finalise_delivery_cost = { data: { lots_matched: 1, lots_finalised: 1, bottles_matched: 6, bottles_finalised: 6 }, error: null };
    db.rpcAnswers.restate_sale_cost = { data: { rows_restated: 0 }, error: null };
  });

  const costs = async () => {
    const res = await service.finaliseAtVerified(REST, DEL, USER);
    return res.ok ? Object.fromEntries(res.value.finalised.map((f) => [f.inventoryId, f.unitCost])) : res.error;
  };
  /** Σ over goods of unit cost × 6 bottles, in cents. */
  const landedCents = async () => {
    const res = await service.finaliseAtVerified(REST, DEL, USER);
    if (!res.ok) throw new Error(res.error);
    return res.value.finalised.reduce((s, f) => s + Math.round(f.unitCost * 6 * 100), 0);
  };

  it("a 6+6 split of 180.00 costs each good at 15.00, not one good at the line's price", async () => {
    db.answers.procurement_line_parts = { data: twoParts(), error: null };
    expect(await costs()).toEqual({ [MALBEC]: 15, [CHARD]: 15 });
  });

  it("printed per-part prices cost each good at its own amount over its own bottles", async () => {
    db.answers.procurement_line_parts = { data: twoParts("102.00", "78.00"), error: null };
    expect(await costs()).toEqual({ [MALBEC]: 17, [CHARD]: 13 });
  });

  it("a credit of 18.00 on the split line is shared by what each good was billed: 10.20 and 7.80", async () => {
    db.answers.procurement_line_parts = { data: twoParts("102.00", "78.00"), error: null };
    db.answers.procurement_credits = { data: [claim("18.00")], error: null };
    // 91.80 + 70.20 = 162.00 = 180.00 − 18.00, to the cent.
    expect(await costs()).toEqual({ [MALBEC]: 15.3, [CHARD]: 11.7 });
  });

  it("a credit of 10.00 over three parts of 60.00 adds back to 170.00 to the cent", async () => {
    db.answers.inventory_transactions = {
      data: [MALBEC, CHARD, ROSE].map((inventory_id) => ({ inventory_id, quantity_change: 6 })),
      error: null,
    };
    db.answers.procurement_document_lines = { data: [mixed({ qty: 18, qty_bottles: 18, uom: "bottle", pack_size: null, unit_price: 10, line_total: 180 })], error: null };
    db.answers.procurement_line_parts = {
      data: [MALBEC, CHARD, ROSE].map((inventory_id, i) => part(i + 1, { inventory_id, amount: "60.00" })),
      error: null,
    };
    db.answers.procurement_credits = { data: [claim("10.00")], error: null };
    expect(await landedCents()).toBe(17000);
  });

  it("the paper's freight reaches each good by its part's value", async () => {
    db.answers.procurement_line_parts = { data: twoParts("102.00", "78.00"), error: null };
    db.answers.procurement_documents = { data: [{ id: DOC, doc_number: "A-1", freight: 18 }], error: null };
    expect(await costs()).toEqual({ [MALBEC]: 18.7, [CHARD]: 14.3 });
  });

  it("a credit in another money holds every good of the split line, not only the one the line named", async () => {
    db.answers.procurement_line_parts = { data: twoParts(), error: null };
    db.answers.procurement_credits = { data: [claim("18.00", "EUR")], error: null };
    const res = await service.finaliseAtVerified(REST, DEL, USER);
    expect(res.ok && res.value.finalised).toEqual([]);
    const held = res.ok ? res.value.stillProvisional : [];
    expect(held.map((h) => h.inventoryId).sort()).toEqual([MALBEC, CHARD].sort());
    expect(held.every((h) => /a credit of 18 on line 1 is not in the invoice's money \(EUR against USD\)/.test(h.reason))).toBe(true);
  });

  it("a split that no longer fits its corrected line holds both goods and costs neither from the line", async () => {
    db.answers.procurement_line_parts = { data: twoParts(), error: null };
    db.answers.procurement_document_lines = { data: [mixed({ line_total: 190, unit_price: 190 })], error: null };
    const res = await service.finaliseAtVerified(REST, DEL, USER);
    expect(res.ok && res.value.finalised).toEqual([]);
    const held = res.ok ? res.value.stillProvisional : [];
    expect(held.map((h) => h.inventoryId).sort()).toEqual([MALBEC, CHARD].sort());
    expect(held[0].reason).toMatch(/line 1 now totals 190 but its split does not add up to it/);
  });

  it("a split that no longer fits still carries its share of the paper's freight, so other lines keep theirs", async () => {
    db.answers.inventory_transactions = { data: [{ inventory_id: ROSE, quantity_change: 6 }], error: null };
    db.answers.procurement_line_parts = { data: twoParts(), error: null };
    db.answers.procurement_documents = { data: [{ id: DOC, doc_number: "A-1", freight: 30 }], error: null };
    db.answers.procurement_document_lines = {
      data: [
        mixed({ line_total: 190, unit_price: 190 }),
        { id: "L2", document_id: DOC, line_no: 2, inventory_id: ROSE, qty: 6, qty_bottles: 6, uom: "bottle", pack_size: null, unit_price: 10, line_total: 60, description: "Rose", vendor_sku: null },
      ],
      error: null,
    };
    // 30.00 × 60 / (190 + 60) = 7.20 of freight on the rose: (60.00 + 7.20) / 6.
    expect(await costs()).toEqual({ [ROSE]: 11.2 });
  });

  it("a re-verify never repairs a split good to the whole mixed line's price", async () => {
    db.answers.procurement_line_parts = { data: twoParts(), error: null };
    db.answers.procurement_document_lines = { data: [mixed({ line_total: 190, unit_price: 190 })], error: null };
    db.answers.inventory_lots = { data: [{ inventory_id: MALBEC, unit_cost: 190, cost_state: "final", cost_provenance: "invoice", qty: 6 }], error: null };
    const r = await service.repairPrintedCost(REST, DEL, USER);
    expect(r.ok && r.value.repaired).toEqual([]);
    expect(r.ok && r.value.flagged.map((f) => f.inventoryId)).toEqual([MALBEC]);
  });

  it("a part that names only an order line lands on that order line's good", async () => {
    db.answers.procurement_line_parts = { data: [part(1, { inventory_id: MALBEC }), part(2, { order_line_id: "ol-chard" })], error: null };
    db.answers.procurement_order_items = { data: [{ id: "ol-chard", inventory_id: CHARD }], error: null };
    expect(await costs()).toEqual({ [MALBEC]: 15, [CHARD]: 15 });
  });

  it("a price agreed on the whole mixed line is a price for neither good", async () => {
    db.answers.procurement_line_parts = { data: twoParts(), error: null };
    db.answers.delivery_proposals = { data: [{ document_id: DOC, line_no: 1, unit_price_proposed: 170, status: "accepted" }], error: null };
    expect(await costs()).toEqual({ [MALBEC]: 15, [CHARD]: 15 });
  });

  it("a part that reaches no good is never the one-line pairing for the only booked item", async () => {
    db.answers.inventory_transactions = { data: [{ inventory_id: CHARD, quantity_change: 6 }], error: null };
    db.answers.procurement_line_parts = { data: [part(1, { inventory_id: MALBEC }), part(2, { order_line_id: "ol-nogood" })], error: null };
    db.answers.procurement_order_items = { data: [{ id: "ol-nogood", inventory_id: null }], error: null };
    const res = await service.finaliseAtVerified(REST, DEL, USER);
    expect(res.ok && res.value.finalised).toEqual([]);
    expect(res.ok && res.value.stillProvisional.map((p) => p.inventoryId)).toEqual([CHARD]);
  });

  it("a failed read of the parts posts no cost: it is never read as no split", async () => {
    db.answers.procurement_line_parts = { data: null, error: { message: "timeout" } };
    const res = await service.finaliseAtVerified(REST, DEL, USER);
    expect(res).toMatchObject({ ok: false, status: 500 });
    expect(db.rpcCalls.filter((c) => c.fn === "finalise_delivery_cost")).toEqual([]);
  });

  it("a credit on a split line re-costs every good on it, each by its part", async () => {
    db.answers.procurement_line_parts = { data: twoParts("102.00", "78.00"), error: null };
    db.answers.procurement_credits = { data: [claim("18.00")], error: null };
    const r = await service.recostAfterCredit(REST, "cr-1", USER);
    expect(r.ok).toBe(true);
    const posted = db.rpcCalls.filter((c) => c.fn === "finalise_delivery_cost").map((c) => [c.args.p_inventory_id, c.args.p_unit_cost]);
    expect(posted).toEqual([
      [MALBEC, 15.3],
      [CHARD, 11.7],
    ]);
  });
});
