import type { ProcurementOrder } from "@/api/types";
import { readOrderBook, type OrderPage } from "@/lib/orderBook";

const order = (id: string, status: string, requestedAt: string) =>
  ({ id, status, requestedAt }) as ProcurementOrder;

function gateway(pages: Record<string, OrderPage>) {
  const asked: string[] = [];
  return {
    asked,
    read: async (q: string) => {
      asked.push(q);
      return pages[q] ?? { orders: [], hasMore: false };
    },
  };
}

it("asks once when the first page is the whole book", async () => {
  const g = gateway({
    "limit=50": { orders: [order("a", "COMPLETED", "2026-12-01")], hasMore: false },
  });
  expect(await readOrderBook(g.read)).toMatchObject({ more: false, orders: [{ id: "a" }] });
  expect(g.asked).toEqual(["limit=50"]);
});

it("finds an open order older than the newest fifty, on any page of its status", async () => {
  const g = gateway({
    "limit=50": {
      orders: [order("new", "COMPLETED", "2026-12-20"), order("seen", "APPROVED", "2026-12-10")],
      hasMore: true,
    },
    "status=APPROVED&limit=100&page=1": {
      orders: [order("seen", "APPROVED", "2026-12-10")],
      hasMore: true,
    },
    "status=APPROVED&limit=100&page=2": {
      orders: [order("old", "APPROVED", "2026-06-01")],
      hasMore: false,
    },
    "status=PARTIALLY_RECEIVED&limit=100&page=1": {
      orders: [order("half", "PARTIALLY_RECEIVED", "2026-09-01")],
      hasMore: false,
    },
  });
  const book = await readOrderBook(g.read);
  expect(book.more).toBe(true);
  expect(book.orders.map((o) => o.id)).toEqual(["new", "seen", "half", "old"]);
});

it("fails when one status could not be read, instead of returning a short list", async () => {
  await expect(
    readOrderBook(async (q) => {
      if (q.includes("IN_TRANSIT")) throw new Error("503");
      return { orders: [], hasMore: q === "limit=50" };
    }),
  ).rejects.toThrow("503");
});
