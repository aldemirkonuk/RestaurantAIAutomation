import { DatabaseService } from "../../database/database.service";
import { freeGoodsCarryZeroNet, lineNetAmount } from "./canonical-invariants";
import { replayOnParsed } from "./correctable-paths";
import { DeliveryStockService } from "./delivery-stock.service";
import { makeMockDb } from "./delivery-mock";
import { parsedFromDocumentRows, withQtyAnswered } from "./from-document-rows";
import { canonicalFromParsedDocument } from "./from-parsed-document";

/**
 * A quantity nobody read is stored as 0 (`qty` is NOT NULL) and must never be
 * counted as 0: not on the sheet, not by a check, not by a cost. A 0 a person
 * typed is a count of none and stays 0. Every value is SYNTHETIC.
 */
const row = (over = {}) => ({
  line_no: 1, description: "SYN Alpha", qty: 0, qty_bottles: 0, uom: "case", pack_size: 12, unit_price: 120, line_total: 240, ...over,
});
const unread = { lines: [{ lineNo: 1, qty: 0, unreadQty: true }] };
const parsed = (extracted: unknown, over = {}, docType = "invoice") =>
  parsedFromDocumentRows({ doc_type: docType, currency: "USD", total: 240, extracted } as any, [row(over)] as any);
const sheet = (p: ReturnType<typeof parsed>, received?: number) =>
  canonicalFromParsedDocument(p, {
    documentId: "d1",
    restaurantId: "r1",
    ...(received === undefined ? {} : { spine: { 0: { received } } }),
  } as any);

describe("an unread quantity on the canonical document", () => {
  it("is null in every layer, never 0", () => {
    const c = sheet(parsed(unread));
    expect(c.layer1.lines[0].quantity.value).toBeNull();
    expect(c.layer2.lines[0].qtyBottles).toBeNull();
    expect(c.layer3.lines[0].billed).toBeNull();
  });

  it("a 0 with no unread mark is a count of none", () => {
    const c = sheet(parsed({ lines: [{ lineNo: 1, qty: 0 }] }));
    expect(c.layer1.lines[0].quantity.value).toBe(0);
    expect(c.layer3.lines[0].billed).toBe(0);
  });

  it("a stored figure wins over a mark left behind", () => {
    expect(sheet(parsed(unread, { qty: 2, qty_bottles: 24 })).layer1.lines[0].quantity.value).toBe(2);
  });

  it("a door count beside it reaches no verdict, a count of 0 included", () => {
    expect(sheet(parsed(unread), 0).layer3.lines[0].verdict).toBe("not_adjudicated");
    expect(sheet(parsed(unread), 24).layer3.lines[0].verdict).toBe("not_adjudicated");
  });

  it("the line sum and the free-goods rule are not testable, not failed", () => {
    expect(lineNetAmount(sheet(parsed(unread)))[0].holds).toBeNull();
    expect(freeGoodsCarryZeroNet(sheet(parsed(unread, { free_goods_qty: 1 })))[0].holds).toBeNull();
  });

  it("a quantity typed on the sheet answers it, 0 included; a cleared one is unread", () => {
    const typed = (v: unknown) => sheet(replayOnParsed(parsed(unread), "lines[].quantity", 0, v));
    expect(typed(0).layer1.lines[0].quantity.value).toBe(0);
    expect(typed(2).layer3.lines[0].billed).toBe(24);
    expect(typed(null).layer1.lines[0].quantity.value).toBeNull();
  });
});

describe("withQtyAnswered", () => {
  it("takes the mark and the quantity's doubt off that line only", () => {
    const before = {
      vendorName: "SYN",
      lines: [{ lineNo: 1, unreadQty: true }, { lineNo: 2, unreadQty: true }],
      fieldChecks: [{ lineNo: 1, field: "qty" }, { lineNo: 1, field: "unitPrice" }, { lineNo: 2, field: "qty" }],
    };
    expect(withQtyAnswered(before, 1)).toEqual({
      vendorName: "SYN",
      lines: [{ lineNo: 1 }, { lineNo: 2, unreadQty: true }],
      fieldChecks: [{ lineNo: 1, field: "unitPrice" }, { lineNo: 2, field: "qty" }],
    });
    expect(before.lines[0].unreadQty).toBe(true);
  });

  it("is null when nothing was unread", () => {
    expect(withQtyAnswered({ lines: [{ lineNo: 1 }] }, 1)).toBeNull();
    expect(withQtyAnswered(null, 1)).toBeNull();
  });
});

describe("the cost of a line whose quantity nobody read", () => {
  it("is held for a person, and no cost is posted", async () => {
    const db = makeMockDb();
    db.reset();
    db.answers.deliveries = { data: { id: "del", state: "AGREED", order_id: null }, error: null };
    db.answers.document_deliveries = { data: [{ document_id: "inv-1", role: "invoice" }], error: null };
    db.answers.delivery_proposals = { data: [], error: null };
    db.answers.procurement_documents = { data: [{ id: "inv-1", doc_number: "A-1", extracted_lines: unread.lines }], error: null };
    db.answers.procurement_document_lines = {
      data: [{ ...row(), document_id: "inv-1", inventory_id: "item-1" }],
      error: null,
    };
    db.answers.inventory_transactions = { data: [{ inventory_id: "item-1", quantity_change: 24 }], error: null };
    const res = await new DeliveryStockService(db.client as unknown as DatabaseService).finaliseAtVerified("r1", "del", "u1");
    expect(db.rpcCalls.filter((c) => c.fn === "finalise_delivery_cost")).toEqual([]);
    expect(res.ok && res.value.finalised).toEqual([]);
    expect(res.ok && res.value.stillProvisional[0]?.reason).toMatch(/does not say how many bottles it bills/);
  });
});
