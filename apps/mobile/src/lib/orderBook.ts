import type { ProcurementOrder } from "@/api/types";
import { OPEN_STATUSES } from "@/lib/orderWords";

/** The gateway's `OrderListResponseDto`, newest order first. */
export interface OrderPage {
  orders: ProcurementOrder[];
  hasMore?: boolean;
}

export interface OrderBook {
  orders: ProcurementOrder[];
  /** Older finished orders exist that are not in `orders`. */
  more: boolean;
}

/** `/procurement/orders/pending` already answers these two whole. */
const PENDING = ["PENDING", "APPROVAL_NEEDED"];

/**
 * The newest orders, and every open one however old. An order still on its way
 * after fifty newer ones is the one somebody is looking for, so when the first
 * page is not the whole book the open statuses are asked for by name.
 */
export async function readOrderBook(
  read: (query: string) => Promise<OrderPage>,
): Promise<OrderBook> {
  const newest = await read("limit=50");
  if (!newest.hasMore) return { orders: newest.orders, more: false };

  const open = await Promise.all(
    OPEN_STATUSES.filter((s) => !PENDING.includes(s)).map((s) => readAll(read, s)),
  );
  const byId = new Map<string, ProcurementOrder>();
  for (const o of [...newest.orders, ...open.flat()])
    if (!byId.has(o.id)) byId.set(o.id, o);
  const at = (o: ProcurementOrder) => o.requestedAt ?? "";
  return {
    orders: [...byId.values()].sort((a, b) => at(b).localeCompare(at(a))),
    more: true,
  };
}

async function readAll(
  read: (query: string) => Promise<OrderPage>,
  status: string,
): Promise<ProcurementOrder[]> {
  const all: ProcurementOrder[] = [];
  for (let page = 1; ; page += 1) {
    const got = await read(`status=${status}&limit=100&page=${page}`);
    all.push(...got.orders);
    if (!got.hasMore || !got.orders.length) return all;
  }
}
