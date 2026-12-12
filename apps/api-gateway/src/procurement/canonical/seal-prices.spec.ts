/**
 * r113 (DD-r111-34): the price each good on a paper would be sealed at, read
 * by verify's own `agreedPrices` and `pickPrice`, for the drink preview.
 */
import { DatabaseService } from "../../database/database.service";
import { makeMockDb, MockDb } from "./delivery-mock";
import { DeliveryStockService } from "./delivery-stock.service";

const REST = "11111111-1111-1111-1111-111111111111";
const DEL = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const DOC = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const ITEM = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const X = "ffffffff-ffff-ffff-ffff-ffffffffffff";

describe("DeliveryStockService.sealPricesOfDocument", () => {
  let db: MockDb;
  let service: DeliveryStockService;
  const agreed = (byItem: Map<string, unknown>, held = new Map<string, string>()) =>
    jest
      .spyOn(service as unknown as { agreedPrices: (...a: unknown[]) => unknown }, "agreedPrices")
      .mockImplementation(async () => ({ ok: true, value: { byItem, unattached: [], held, heldCause: new Map() } }));

  beforeEach(() => {
    db = makeMockDb();
    db.reset();
    service = new DeliveryStockService(db.client as unknown as DatabaseService);
    db.answers.deliveries = { data: { id: DEL, state: "AGREED", order_id: null }, error: null };
    db.answers.inventory_transactions = {
      data: [{ inventory_id: ITEM, quantity_change: 10 }, { inventory_id: X, quantity_change: 4 }],
      error: null,
    };
    db.answers.document_deliveries = { data: [{ document_id: DOC, delivery_id: DEL }], error: null };
    db.answers.procurement_documents = { data: [{ id: DOC }], error: null };
    db.answers.procurement_document_lines = { data: [{ document_id: DOC, inventory_id: ITEM }], error: null };
  });

  it("gives the price verify would post for a good on this paper, and skips a good that is not on it", async () => {
    const spy = agreed(new Map([[ITEM, { unitCost: 12.5, provenance: "invoice" }], [X, { unitCost: 3, provenance: "invoice" }]]));
    const r = await service.sealPricesOfDocument(REST, DOC);
    spy.mockRestore();
    expect(r).toEqual({
      ok: true,
      value: { prices: [{ inventoryId: ITEM, deliveryId: DEL, unitCost: 12.5, provenance: "invoice" }], held: [], deliveryIds: [DEL] },
    });
  });

  it("a good verify would leave provisional is held with verify's own sentence", async () => {
    const spy = agreed(new Map(), new Map([[ITEM, "a paper in USD costs nothing here. The lot stays provisional."]]));
    const r = await service.sealPricesOfDocument(REST, DOC);
    spy.mockRestore();
    expect(r.ok && r.value.prices).toEqual([]);
    expect(r.ok && r.value.held).toEqual([{ inventoryId: ITEM, why: "a paper in USD costs nothing here. The lot stays provisional." }]);
  });

  it("nothing counted at the door asks verify for no price", async () => {
    db.answers.inventory_transactions = { data: [], error: null };
    const spy = agreed(new Map());
    const r = await service.sealPricesOfDocument(REST, DOC);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(r).toEqual({ ok: true, value: { prices: [], held: [], deliveryIds: [DEL] } });
  });

  it("another house's paper is a 404, and an unreadable one a 500 in words", async () => {
    db.answers.procurement_documents = { data: [], error: null };
    expect(await service.sealPricesOfDocument(REST, DOC)).toMatchObject({ ok: false, status: 404 });
    db.answers.procurement_documents = { data: null, error: { message: "boom" } };
    expect(await service.sealPricesOfDocument(REST, DOC)).toMatchObject({ ok: false, status: 500, error: expect.stringContaining("boom") });
  });
});
