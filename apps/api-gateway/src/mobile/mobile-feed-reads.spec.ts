import { ServiceUnavailableException } from "@nestjs/common";
import { MobileController } from "./mobile.controller";
import { MobileService } from "./mobile.service";

/**
 * A part of the phone's feed that could not be read is named; it is never an
 * empty list or a zero (ADR 0020).
 */

const down = () => Promise.reject(new Error("statement timeout"));

function make(over: {
  orders?: () => Promise<any[]>;
  conversations?: () => Promise<any[]>;
  notifications?: () => Promise<any[]>;
  sales?: () => Promise<any>;
  checks?: { data: any[] | null; error: { message: string } | null };
}) {
  const till: any = {
    select: () => till,
    eq: () => till,
    limit: async () => over.checks ?? { data: [], error: null },
  };
  const none = async () => [];
  return new MobileService(
    { supabase: { from: () => till } } as any,
    { listPendingOrders: over.orders ?? none } as any,
    { getPendingConversations: over.conversations ?? none } as any,
    { getUnreadNotifications: over.notifications ?? none } as any,
    { getSalesData: over.sales ?? down } as any,
  );
}

const alert = {
  id: "n-1",
  type: "system",
  title: "Alert",
  priority: "critical",
};

describe("GET /mobile/feed", () => {
  it("names the part it could not read and keeps the rest", async () => {
    const feed = await make({
      orders: down,
      notifications: async () => [alert],
    }).getFeed("u", "r");
    expect(feed.unreadable).toEqual(["orders"]);
    expect(feed.items.map((i) => i.id)).toEqual(["alert:n-1"]);
  });

  it("names nothing when every part answered, even with nothing in it", async () => {
    const feed = await make({}).getFeed("u", "r");
    expect(feed.unreadable).toEqual([]);
    expect(feed.items).toEqual([]);
  });

  it("refuses when no part answered, and the route keeps the 503", async () => {
    const svc = make({
      orders: down,
      conversations: down,
      notifications: down,
    });
    const route = new MobileController(svc, {} as any);
    await expect(
      route.getFeed({ userId: "u", restaurantId: "r" }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("gives two delivery notices of one order two ids", async () => {
    const notice = (id: string, extra = {}) => ({
      id,
      type: "invoice_received",
      metadata: { orderId: "o-1", ...extra },
    });
    const feed = await make({
      notifications: async () => [
        notice("n-1"),
        notice("n-2", { matchStatus: "discrepancy" }),
      ],
    }).getFeed("u", "r");
    expect(new Set(feed.items.map((i) => i.id)).size).toBe(2);
    expect(feed.items.map((i) => i.entityId)).toEqual(["o-1", "o-1"]);
  });
});

describe("GET /mobile/today-pulse", () => {
  it("does not count decisions over a feed that was read in part", async () => {
    const pulse = await make({
      orders: down,
      notifications: async () => [alert],
    }).getTodayPulse("u", "r");
    expect(pulse.pendingDecisions).toBeNull();
    expect(pulse.criticalCount).toBeNull();
  });

  it("counts them when the whole feed was read", async () => {
    const pulse = await make({
      notifications: async () => [alert],
    }).getTodayPulse("u", "r");
    expect(pulse.pendingDecisions).toBe(1);
    expect(pulse.criticalCount).toBe(1);
  });

  it.each([
    ["no_till", { data: [], error: null }],
    ["unreadable", { data: [{ id: "c-1" }], error: null }],
    ["unreadable", { data: null, error: { message: "timeout" } }],
  ] as const)("says %s when the sales read fails", async (word, checks) => {
    const pulse = await make({ checks: checks as any }).getTodayPulse("u", "r");
    expect(pulse.revenueToday).toBeNull();
    expect(pulse.sales).toBe(word);
  });

  it("says read when the figure came back", async () => {
    const pulse = await make({
      sales: async () => ({ totalRevenue: 420, total: 9 }),
    }).getTodayPulse("u", "r");
    expect(pulse).toMatchObject({
      sales: "read",
      revenueToday: 420,
      checksToday: 9,
    });
  });
});
