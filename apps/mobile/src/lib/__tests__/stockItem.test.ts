import {
  dailyOut,
  findStock,
  signalsUnread,
  stockFacts,
  stockLevel,
  stockQty,
  unreadStock,
  wholeItem,
} from "../stockItem";

/** Keys as inventory.service.ts sends them. */
const row = (over: Record<string, unknown> = {}) =>
  ({
    id: "i1",
    wineName: "Öküzgözü",
    stock_live: 14,
    threshold_min: 20,
    libraryProducer: "Kavaklıdere",
    libraryVintage: 2021,
    libraryGrape: "Öküzgözü",
    ...over,
  }) as any;

it("reads the stock column the gateway sends", () => {
  expect(stockQty(row())).toBe(14);
  expect(stockQty(row({ stock_live: "14.5" }))).toBe(14.5);
});
it("an unread count is not a zero and not out of stock", () => {
  const item = row({ stock_live: null });
  expect(stockQty(item)).toBeNull();
  expect(stockLevel(item)).toBe("unread");
});
it("finds low stock from the house's own minimum", () => {
  expect(stockLevel(row())).toBe("low");
  expect(stockLevel(row({ stock_live: 21 }))).toBe("ok");
  expect(stockLevel(row({ stock_live: 0 }))).toBe("out");
  const list = [row(), row({ id: "i2", stock_live: 50 }), row({ id: "i3", stock_live: null })];
  expect(findStock(list, "low", "").map((i) => i.id)).toEqual(["i1"]);
});
it("counts the rows the low filter had to leave out", () => {
  const list = [row(), row({ id: "i3", stock_live: null }), row({ id: "i4", stock_live: null, wineName: "Boğazkere" })];
  expect(unreadStock(list, "")).toBe(2);
  expect(unreadStock(list, "boğaz")).toBe(1);
});
it("shows and searches the producer, vintage and grape", () => {
  expect(stockFacts(row())).toEqual({
    producer: "Kavaklıdere",
    vintage: "2021",
    grape: "Öküzgözü",
  });
  expect(findStock([row()], "all", "kavak")).toHaveLength(1);
  expect(findStock([row()], "all", "2021")).toHaveLength(1);
});
it("knows when the reorder marks were not read", () => {
  expect(signalsUnread([row({ analyticsReadable: false })])).toBe(true);
  expect(signalsUnread([row({ analyticsReadable: true })])).toBe(false);
});
it("draws the bottles that went out, and tells no reading from none sold", () => {
  expect(
    dailyOut({ daily: [{ date: "2026-12-01", out: 3, in: 12 }, { date: "2026-12-02", out: 0, in: 0 }] }),
  ).toEqual([3, 0]);
  expect(dailyOut(undefined)).toBeNull();
});

describe("one wine from its two reads", () => {
  const listed = row({
    stock_live: 9,
    wac: 380,
    velocityPerDay: 1.4,
    reorderSuggested: true,
    locations: [{ locationId: "l1", qty: 9 }],
  });
  // `GET /inventory/:house/item/:id` runs neither the lot nor the sales reads.
  const alone = {
    id: "i1",
    wineName: "Öküzgözü",
    stock_live: 7,
    openMl: 0,
    reorderSuggested: false,
    deadStock: false,
    locations: [],
  };

  it("takes the count from the item and the rest from the list", () => {
    expect(wholeItem(alone, listed)).toMatchObject({
      stock_live: 7,
      wac: 380,
      velocityPerDay: 1.4,
      reorderSuggested: true,
      libraryProducer: "Kavaklıdere",
      locations: [{ locationId: "l1", qty: 9 }],
    });
  });
  it("makes do with whichever read arrived", () => {
    expect(wholeItem(undefined, listed)).toBe(listed);
    expect(wholeItem(alone, undefined)).toBe(alone);
    expect(wholeItem(undefined, undefined)).toBeUndefined();
  });
});
