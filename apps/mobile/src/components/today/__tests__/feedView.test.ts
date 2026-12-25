import type { FeedItem } from "@/api/types";
import type { OutboxEntry } from "@/state/outbox";
import {
  cardView,
  itemKey,
  liveEntryFor,
  pinHidden,
  restore,
  todayBadge,
  todayHeadline,
  unreadNotice,
  visibleItems,
} from "@/components/today/feedView";

function item(over: Partial<FeedItem>): FeedItem {
  return {
    id: "receipt_verification:o1",
    kind: "receipt_verification",
    title: "Verify delivery",
    subtitle: "",
    wineName: null,
    providerName: null,
    amount: null,
    quantity: null,
    priority: "critical",
    score: 95,
    createdAt: "2026-09-01T10:00:00Z",
    entityId: "o1",
    orderId: "o1",
    conversationId: null,
    notificationId: "n1",
    draftContent: null,
    meta: {},
    ...over,
  };
}

function entry(over: Partial<OutboxEntry>): OutboxEntry {
  return {
    id: "e1",
    actorUserId: "u1",
    restaurantId: "r1",
    path: "/x",
    method: "POST",
    label: "Receipt verified",
    createdAt: 0,
    holdUntil: 0,
    attempts: 0,
    status: "pending",
    feedItemId: "receipt_verification:o1",
    ...over,
  };
}

const NONE: ReadonlySet<string> = new Set();

describe("cardView", () => {
  it("offers the count on a delivery that waits for one", () => {
    expect(cardView(item({})).primary).toEqual({ act: "confirmCount", label: "Counts match" });
  });

  it("never offers Counts match on a delivery that did not match", () => {
    const view = cardView(item({ meta: { matchStatus: "short" } }));
    expect(view.primary?.act).toBe("open");
    expect(view.secondary?.act).toBe("markRead");
  });

  it("never offers an order action on a paper that names no order", () => {
    const view = cardView(item({ orderId: null }));
    expect([view.primary?.act, view.secondary, view.opens]).toEqual(["markRead", null, false]);
  });

  it("has no dead button for a reply the phone cannot open", () => {
    const draft = item({ kind: "draft_approval", notificationId: null });
    expect(cardView(draft).primary?.act).toBe("open");
    expect(cardView({ ...draft, orderId: null }).primary).toBeNull();
  });
});

describe("which cards show", () => {
  const counted = item({});
  const shortage = item({ notificationId: "n2", meta: { matchStatus: "short" } });

  it("shows the shortage that follows a count, under one id for both (an older gateway)", () => {
    expect(shortage.id).toBe(counted.id);
    const gone = new Set([itemKey(counted)]);
    expect(visibleItems([counted], gone, {})).toEqual([]);
    expect(visibleItems([shortage], gone, {})).toEqual([shortage]);
  });

  it("does the same when the receive screen hid the card", () => {
    const hidden = { [counted.id]: "receiving" };
    const pins = pinHidden([counted], hidden, {});
    expect(visibleItems([counted], NONE, pins)).toEqual([]);
    const later = pinHidden([shortage], hidden, pins);
    expect(visibleItems([shortage], NONE, later)).toEqual([shortage]);
    expect(pinHidden([counted], {}, later)).toEqual({});
  });

  it("brings a refused card back, and only that one", () => {
    const gone = new Set([itemKey(counted), "alert:a1"]);
    expect([...restore(gone, [counted.id])]).toEqual(["alert:a1"]);
  });
});

describe("liveEntryFor", () => {
  const who = { userId: "u1", restaurantId: "r1" };
  const id = "receipt_verification:o1";

  it("finds an action still on its way, so it is not offered again", () => {
    for (const status of ["holding", "pending", "inflight"] as const)
      expect(liveEntryFor([entry({ status })], id, who)?.id).toBe("e1");
  });

  it("offers the card again after a refusal", () => {
    expect(liveEntryFor([entry({ status: "failed" })], id, who)).toBeUndefined();
  });

  it("does not read another person's or another house's queue", () => {
    expect(liveEntryFor([entry({ actorUserId: "u2" })], id, who)).toBeUndefined();
    expect(liveEntryFor([entry({ restaurantId: "r2" })], id, who)).toBeUndefined();
  });
});

describe("todayHeadline", () => {
  it("counts what is on the screen", () => {
    expect(todayHeadline({ known: true, failed: false, count: 1 })).toBe("One thing needs you");
    expect(todayHeadline({ known: true, failed: true, count: 3 })).toBe("3 things need you");
  });

  it("claims a clear desk only after a read that worked", () => {
    expect(todayHeadline({ known: true, failed: false, count: 0 })).toBe("Nothing needs you");
    expect(todayHeadline({ known: false, failed: false, count: 0 })).toBeNull();
    expect(todayHeadline({ known: true, failed: true, count: 0 })).toBeNull();
  });

  it("claims neither a clear desk nor a full count over a part nobody read", () => {
    const partial = { known: true, failed: false, partial: true };
    expect(todayHeadline({ ...partial, count: 0 })).toBeNull();
    expect(todayHeadline({ ...partial, count: 1 })).toBe("At least 1 thing needs you");
    expect(todayHeadline({ ...partial, count: 3 })).toBe("At least 3 things need you");
  });
});

describe("a part of the feed that could not be read", () => {
  const counts = { total: 5, orderApprovals: 0, draftApprovals: 0, receiptVerifications: 0, alerts: 5 };

  it("is named", () => {
    expect(unreadNotice({ unreadable: ["orders"] })).toMatch(/read just now: orders to approve\. /);
    expect(unreadNotice({ unreadable: ["orders", "conversations", "notifications"] })).toMatch(
      /: orders to approve; vendor replies; deliveries and alerts\. /,
    );
  });

  it("is not made up for a whole list, or for one kept from before", () => {
    expect([unreadNotice({ unreadable: [] }), unreadNotice({}), unreadNotice(undefined)]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("makes the tab's count a minimum", () => {
    expect(todayBadge({ counts })?.text).toBe("5");
    expect(todayBadge({ counts, unreadable: ["orders"] })).toEqual({
      text: "5+",
      spoken: "at least 5 waiting",
    });
    const none = { ...counts, total: 0 };
    expect(todayBadge({ counts: none, unreadable: ["orders"] })?.text).toBe("?");
    expect(todayBadge({ counts: none, unreadable: [] })).toBeNull();
  });
});
