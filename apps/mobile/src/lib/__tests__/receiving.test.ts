const values = new Map<string, string>();
jest.mock("@/lib/mmkv", () => ({
  outboxStorage: {
    getString: (k: string) => values.get(k),
    set: (k: string, v: string) => void values.set(k, v),
    delete: (k: string) => void values.delete(k),
    getAllKeys: () => [...values.keys()],
  },
}));
import {
  draftKey,
  emptyDraft,
  loadDraft,
  pruneDrafts,
  saveDraft,
  savePage,
} from "../receivingDraft";
import {
  MAX_PAPER_CHARS,
  pageBlock,
  paperBody,
  parsePrice,
  receiptBody,
  receivingFigures,
  stepBlock,
  whatHappensNext,
} from "../receivingRequest";

const shelf = (n: number) => ({
  readable: true,
  quantityInStockUom: n,
  stockUom: "bottle",
  words: `${n} bottles`,
});
const order = (over: Record<string, unknown> = {}) =>
  ({
    id: "o1",
    status: "DELIVERED",
    quantity: 5,
    unitType: "case",
    bottlesTotal: 60,
    finalPrice: 1200,
    priceUom: "case",
    pricePackSize: 12,
    currency: "TRY",
    received: shelf(0),
    ...over,
  }) as any;
const draft = (over = {}) => ({ ...emptyDraft(), ...over });

beforeEach(() => values.clear());

describe("the count", () => {
  it("cannot be recorded until a person has stated it", () => {
    const d = draft();
    expect(stepBlock("check", d, receivingFigures(order(), d))).toBe(
      "Count the good bottles first.",
    );
    const counted = draft({ accepted: 60 });
    expect(stepBlock("check", counted, receivingFigures(order(), counted))).toBeNull();
  });
  it("a second delivery adds to what the first booked: the server takes the total", () => {
    const part = order({ status: "PARTIALLY_RECEIVED", received: shelf(48) });
    expect(receivingFigures(part, draft()).startBottles).toBe(48);
    expect(receivingFigures(order({ received: shelf(48) }), draft()).startBottles).toBe(0);
  });
  it("a second delivery is not counted over an unread first one", () => {
    const part = order({
      status: "PARTIALLY_RECEIVED",
      received: { readable: false, why: "timeout" },
    });
    expect(stepBlock("count", draft({ accepted: 12 }), receivingFigures(part, draft()))).toMatch(
      /could not be read/,
    );
  });
  it("offers one full case at a time only when the pack is whole", () => {
    expect(receivingFigures(order(), draft()).packSize).toBe(12);
    expect(receivingFigures(order({ bottlesTotal: 61 }), draft()).packSize).toBeNull();
  });
  it("rejected bottles need a reason of their own", () => {
    const d = draft({ accepted: 58, rejected: 2 });
    expect(stepBlock("rejected", d, receivingFigures(order(), d))).toBe(
      "Say why they were rejected.",
    );
  });
});

describe("the paper", () => {
  it("reads a decimal comma and refuses a thousands mark", () => {
    expect(parsePrice("12,5")).toBe(12.5);
    expect(parsePrice("1250.50")).toBe(1250.5);
    expect(parsePrice("1.250")).toBeNaN();
    expect(parsePrice("1,250")).toBeNaN();
    expect(parsePrice(" ")).toBeNull();
  });
  it("a different price needs a reason and a currency", () => {
    const d = draft({ accepted: 60, invoiceQty: 60, priceText: "110" });
    expect(stepBlock("paper", d, receivingFigures(order(), d))).toMatch(/currency/);
    const said = { ...d, currency: "TRY" };
    expect(stepBlock("paper", said, receivingFigures(order(), said))).toMatch(/Say why/);
    const why = { ...said, overrideReason: "Agreed by phone" };
    expect(stepBlock("paper", why, receivingFigures(order(), why))).toBeNull();
    expect(receiptBody(why, receivingFigures(order(), why))).toEqual({
      countedUom: "bottle",
      invoiceUom: "bottle",
      invoiceCurrency: "TRY",
      invoiceQuantityInInvoiceUom: 60,
      invoiceUnitPrice: 110,
      acceptedQuantityInCountedUom: 60,
      rejectedQuantityInCountedUom: 0,
      rejectedReason: undefined,
      priceOverrideReason: "Agreed by phone",
      note: undefined,
    });
  });
  it("names one photo as a photo and several as one paper", () => {
    expect(paperBody(order(), 1)).toMatchObject({ mimeType: "image/jpeg", source: "photo", orderId: "o1" });
    expect(paperBody(order(), 2)).not.toHaveProperty("mimeType");
  });
  it("refuses a page the server would refuse", () => {
    const page = { key: "k", hints: [], size: 10 };
    expect(pageBlock(draft({ pages: Array(10).fill(page) }), 10)).toMatch(/10 pages/);
    expect(pageBlock(draft({ pages: [page] }), MAX_PAPER_CHARS)).toMatch(/too large/);
    expect(pageBlock(draft({ pages: [page] }), 10)).toBeNull();
  });
});

it("says the order closes only when the gateway would close it", () => {
  const say = (over: object) => {
    const d = draft(over);
    return whatHappensNext(d, receivingFigures(order(), d).match);
  };
  expect(say({ accepted: 60, invoiceQty: 60 })).toBe("The order will close.");
  expect(say({ accepted: 60 })).toMatch(/stays open until its invoice/);
  expect(say({ accepted: 48, invoiceQty: 60 })).toMatch(/^12 still to come/);
});

describe("the kept count", () => {
  it("comes back for the same person, house and order only", () => {
    const key = draftKey("ece", "r1", "o1");
    saveDraft(key, draft({ accepted: 41, step: "rejected" }), 5);
    expect(loadDraft(key)).toMatchObject({ accepted: 41, step: "rejected", savedAt: 5 });
    expect(loadDraft(draftKey("ali", "r1", "o1")).accepted).toBeNull();
    expect(loadDraft(draftKey("ece", "r2", "o1")).accepted).toBeNull();
  });
  it("goes after 30 days, with its photos", () => {
    const old = savePage("AAAA");
    saveDraft(draftKey("ece", "r1", "old"), draft({ pages: [{ key: old, hints: [], size: 4 }] }), 0);
    const now = 31 * 24 * 60 * 60 * 1000;
    saveDraft(draftKey("ece", "r1", "new"), draft({ accepted: 1 }), now);
    values.set("outbox:v1", "[]");
    pruneDrafts(now);
    expect([...values.keys()].sort()).toEqual([draftKey("ece", "r1", "new"), "outbox:v1"].sort());
  });
});
