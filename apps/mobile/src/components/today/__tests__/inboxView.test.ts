import type { AppNotification } from "@/api/types";
import { inboxRows, relative, rowMeta } from "@/components/today/inboxView";

const NOW = Date.parse("2026-09-01T12:00:00Z");
const row = (over: Partial<AppNotification>): AppNotification => ({
  id: "n",
  type: "system",
  title: "t",
  message: "m",
  status: "unread",
  timestamp: "2026-09-01T11:00:00Z",
  ...over,
});

it("says urgency in words, not only in a coloured dot", () => {
  expect(rowMeta(row({ priority: "critical" }), NOW)).toBe("Needs you now  ·  1h ago");
  expect(rowMeta(row({ priority: "low" }), NOW)).toBe("1h ago");
});

it("does not round an age up, and never prints one from the future", () => {
  expect(relative("2026-08-30T20:00:00Z", NOW)).toBe("1d ago");
  expect(relative("2026-09-01T12:00:30Z", NOW)).toBe("just now");
  expect(relative("nonsense", NOW)).toBe("");
});

it("joins the pages, and shows a row that moved between two reads once", () => {
  const page = (ids: string[]) => ({
    data: ids.map((id) => row({ id })),
    total: 3,
    page: 1,
    limit: 2,
    hasMore: false,
  });
  expect(inboxRows([page(["a", "b"]), page(["b", "c"])]).map((r) => r.id)).toEqual(["a", "b", "c"]);
  expect(inboxRows(undefined)).toEqual([]);
});
