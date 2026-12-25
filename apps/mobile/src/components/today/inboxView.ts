import type { AppNotification } from "@/api/types";

export function relative(iso: string | null | undefined, now: number): string {
  const then = new Date(iso ?? "").getTime();
  if (!iso || Number.isNaN(then)) return "";
  const mins = Math.max(0, Math.floor((now - then) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** The quiet line under a row. Urgency is said in words, not only in a dot. */
export function rowMeta(item: AppNotification, now: number): string {
  const urgency =
    item.priority === "critical" ? "Needs you now" : item.priority === "high" ? "Important" : "";
  return [urgency, relative(item.timestamp ?? item.createdAt, now)].filter(Boolean).join("  ·  ");
}

/** `useNotifications` asks for one page of this size and drops `hasMore`. */
export const INBOX_PAGE = 50;

export function capWords(count: number): string | null {
  return count >= INBOX_PAGE ? `The newest ${INBOX_PAGE}. Older ones are on the web.` : null;
}
