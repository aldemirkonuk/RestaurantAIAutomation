import { HttpException } from "@nestjs/common";
import { ReceivingController } from "./receiving.controller";
import { ReceivingService, type UnverifiedDelivery } from "./receiving.service";
import {
  HouseLettersService,
  LETTER_STATUS,
} from "../communications/letters/house-letters.service";
import { composeInvoiceRequestLetter } from "../communications/letters/invoice-request-letter";
import { DocumentIntakeService } from "./documents/document-intake.service";

/**
 * r111 invoices g2: the door's worklist gets "Attach a paper" and "Ask for
 * the invoice". The ask DRAFTS a letter for owners and managers only, from the
 * door's own facts, and never sends it.
 */
const ORDER = "11111111-1111-4111-8111-111111111111";
const row = (over: Partial<UnverifiedDelivery> = {}): UnverifiedDelivery => ({
  orderId: ORDER,
  orderNumber: "PO-9",
  countedQtyBottles: 24,
  countedAt: "2026-11-20T09:00:00.000Z",
  ageHours: 70,
  severity: "overdue",
  providerId: "p1",
  providerName: "Acme Wines",
  papers: 0,
  ...over,
});

function controller(rows: UnverifiedDelivery[]) {
  const draft = jest.fn(async () => ({
    state: "drafted",
    id: "c1",
    to: "a@b.c",
    says: "Drafted",
  }));
  const c = new ReceivingController(
    { listUnverified: jest.fn(async () => rows) } as any,
    { draftInvoiceRequest: draft } as any,
  );
  return { c, draft };
}
const user = (role: string) => ({
  userId: "u1",
  restaurantId: "house-a",
  role,
});
const status = async (p: Promise<unknown>) => {
  try {
    await p;
    return 0;
  } catch (e) {
    return (e as HttpException).getStatus();
  }
};

describe("Ask for the invoice: who may, and from which facts", () => {
  it("refuses staff in words and drafts nothing", async () => {
    const { c, draft } = controller([row()]);
    await expect(c.askForInvoice(ORDER, user("staff"))).rejects.toThrow(
      "Only an owner or a manager writes to a vendor",
    );
    expect(draft).not.toHaveBeenCalled();
  });

  it("drafts for a manager from the door's list, not from the request", async () => {
    const { c, draft } = controller([row()]);
    await c.askForInvoice(ORDER, user("Manager"));
    expect(draft).toHaveBeenCalledWith({
      restaurantId: "house-a",
      userId: "u1",
      orderId: ORDER,
      providerId: "p1",
      facts: {
        vendorName: "Acme Wines",
        orderNumber: "PO-9",
        countedAt: "2026-11-20T09:00:00.000Z",
        countedQty: 24,
      },
    });
  });

  it("an order not on this house's list is 404; one with a paper, or an unknown count, is 409", async () => {
    expect(
      await status(controller([]).c.askForInvoice(ORDER, user("owner"))),
    ).toBe(404);
    expect(
      await status(
        controller([row({ papers: 1 })]).c.askForInvoice(ORDER, user("owner")),
      ),
    ).toBe(409);
    expect(
      await status(
        controller([row({ papers: null })]).c.askForInvoice(
          ORDER,
          user("owner"),
        ),
      ),
    ).toBe(409);
  });
});

describe("the invoice request letter", () => {
  it("names the order, the day and the count, and carries no money or placeholder", () => {
    const l = composeInvoiceRequestLetter({
      vendorName: "Acme Wines",
      orderNumber: "PO-9",
      countedAt: "2026-11-20T09:00:00.000Z",
      countedQty: 24,
    });
    expect(l.subject).toBe("Invoice request — order PO-9");
    expect(l.body).toContain(
      "- Order: PO-9\n- Received on: 2026-11-20\n- Counted at our door: 24",
    );
    expect(l.body).not.toMatch(/\{|\}|\d+\.\d\d|null|undefined/);
  });
  it("leaves out what the delivery does not carry", () => {
    const l = composeInvoiceRequestLetter({
      vendorName: null,
      orderNumber: null,
      countedAt: null,
      countedQty: 6,
    });
    expect(l.subject).toBe("Invoice request");
    expect(l.body.startsWith("Hello,\n")).toBe(true);
    expect(l.body).not.toContain("Order:");
    expect(l.body).not.toContain("Received on:");
  });
});

function lettersDb(existing: any[] = []) {
  const inserted: any[] = [];
  const client = {
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        is: () => q,
        limit: () => q,
        insert: (r: any) => (inserted.push(r), q),
        single: async () => ({ data: { id: "new" }, error: null }),
        then: (res: any, rej: any) =>
          Promise.resolve(
            table === "providers"
              ? {
                  data: [
                    {
                      id: "p1",
                      name: "Acme",
                      contact_email: "orders@acme.test",
                      primary_contact: null,
                    },
                  ],
                  error: null,
                }
              : table === "provider_contacts"
                ? { data: [], error: null }
                : { data: existing, error: null },
          ).then(res, rej),
      };
      return q;
    },
  };
  return {
    svc: new HouseLettersService({ client } as any, {} as any, {} as any),
    inserted,
  };
}
const facts = {
  vendorName: "Acme",
  orderNumber: "PO-9",
  countedAt: null,
  countedQty: 24,
};

describe("draftInvoiceRequest drafts and never sends", () => {
  it("writes one HOUSE_DRAFT naming the order, and says it was not sent", async () => {
    const { svc, inserted } = lettersDb();
    const r = await svc.draftInvoiceRequest({
      restaurantId: "house-a",
      userId: "u1",
      orderId: ORDER,
      providerId: "p1",
      facts,
    });
    expect(inserted).toHaveLength(1);
    expect(inserted[0].status).toBe(LETTER_STATUS.DRAFT);
    expect(inserted[0].scheduled_send_at).toBeNull();
    expect(inserted[0].restaurant_id).toBe("house-a");
    expect(inserted[0].email_headers.invoice_request_order_id).toBe(ORDER);
    expect(r.says).toContain("not sent");
  });
  it("returns the unsent draft already there instead of a second one", async () => {
    const { svc, inserted } = lettersDb([
      {
        id: "old",
        email_headers: { invoice_request_order_id: ORDER, to: "x@y.z" },
      },
    ]);
    const r = await svc.draftInvoiceRequest({
      restaurantId: "house-a",
      userId: "u1",
      orderId: ORDER,
      providerId: "p1",
      facts,
    });
    expect(r).toMatchObject({ state: "existing", id: "old" });
    expect(inserted).toHaveLength(0);
  });
  it("an order with no vendor drafts nothing", async () => {
    const { svc, inserted } = lettersDb();
    const r = await svc.draftInvoiceRequest({
      restaurantId: "house-a",
      userId: "u1",
      orderId: ORDER,
      providerId: null,
      facts,
    });
    expect(r.state).toBe("no_vendor");
    expect(inserted).toHaveLength(0);
  });
});

function unverifiedDb(links: { data: any; error: any }) {
  const client = {
    from(table: string) {
      const q: any = {
        select: () => q,
        eq: () => q,
        or: () => q,
        in: () => q,
        order: () => q,
        limit: () => q,
        range: () => q,
        then: (res: any, rej: any) =>
          Promise.resolve(
            table === "procurement_receipt_events"
              ? {
                  data: [
                    {
                      order_id: "o1",
                      stage: "case_count",
                      counted_qty_bottles: 6,
                      occurred_at: new Date().toISOString(),
                    },
                    {
                      order_id: "o2",
                      stage: "case_count",
                      counted_qty_bottles: 6,
                      occurred_at: new Date().toISOString(),
                    },
                  ],
                  error: null,
                }
              : table === "procurement_orders"
                ? {
                    data: [
                      {
                        id: "o1",
                        order_number: "PO-1",
                        status: "PARTIALLY_RECEIVED",
                        provider_id: null,
                      },
                      {
                        id: "o2",
                        order_number: "PO-2",
                        status: "PARTIALLY_RECEIVED",
                        provider_id: null,
                      },
                    ],
                    error: null,
                  }
                : table === "procurement_document_links"
                  ? links
                  : { data: [], error: null },
          ).then(res, rej),
      };
      return q;
    },
  };
  return new ReceivingService({ getClient: () => client } as any);
}

describe("each door row says how many papers it already has", () => {
  it("counts the house's links per order; an order with none is 0", async () => {
    const items = await unverifiedDb({
      data: [{ order_id: "o1", document_id: "d1" }],
      error: null,
    }).listUnverified("house-a");
    expect(Object.fromEntries(items.map((i) => [i.orderId, i.papers]))).toEqual(
      { o1: 1, o2: 0 },
    );
  });
  it("a failed read is unknown (null), never 0", async () => {
    const items = await unverifiedDb({
      data: null,
      error: { message: "down" },
    }).listUnverified("house-a");
    expect(items.map((i) => i.papers)).toEqual([null, null]);
  });
});

describe("Attach a paper links only an order of the caller's house", () => {
  function intake(order: { data: any; error: any }) {
    const links: any[] = [];
    const client = {
      from(table: string) {
        const q: any = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => order,
          insert: async (r: any) => (
            links.push({ table, ...r }),
            { error: null }
          ),
        };
        return q;
      },
    };
    const svc = new DocumentIntakeService(
      { getClient: () => client } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    (svc as any).matchDocumentLines = jest.fn(async () => undefined);
    return { svc, links };
  }
  it("links this house's order by hand", async () => {
    const { svc, links } = intake({ data: { id: "o1" }, error: null });
    await (svc as any).linkAndMatch("d1", "house-a", "o1", { lines: [] });
    expect(links).toEqual([
      expect.objectContaining({
        table: "procurement_document_links",
        order_id: "o1",
        restaurant_id: "house-a",
        link_method: "manual",
      }),
    ]);
  });
  it("another house's order, or a failed read, links nothing", async () => {
    for (const order of [
      { data: null, error: null },
      { data: null, error: { message: "down" } },
    ]) {
      const { svc, links } = intake(order);
      await (svc as any).linkAndMatch("d1", "house-a", "o1", { lines: [] });
      expect(links).toEqual([]);
    }
  });
});
