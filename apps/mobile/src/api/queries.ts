import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "./client";
import type {
  FeedResponse,
  HouseCurrency,
  InventoryItem,
  ListedPaper,
  NotificationPage,
  PaperDetail,
  ProcurementOrder,
  TodayPulse,
} from "./types";
import { useSession } from "@/state/session";
import { readOrderBook, type OrderPage } from "@/lib/orderBook";
import { wholeItem } from "@/lib/stockItem";
import { weekStartOf } from "@/lib/weekStart";

/**
 * Prefixes, for invalidating. Every query that reads a house's data ends its
 * key with that house, so one house's rows are never shown in another, and a
 * prefix still reaches them all.
 */
export const feedKey = ["mobile", "feed"] as const;
export const pulseKey = ["mobile", "pulse"] as const;
export const notificationsKey = ["notifications"] as const;

function useAuthed() {
  const status = useSession((s) => s.status);
  const restaurantId = useSession((s) => s.user?.restaurantId);
  const userId = useSession((s) => s.user?.id);
  return { enabled: status === "signedIn", restaurantId, userId };
}

export function useFeed() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: [...feedKey, restaurantId],
    queryFn: () => api<FeedResponse>("/mobile/feed"),
    enabled,
    refetchInterval: 60_000,
  });
}

/**
 * The house's reporting currency (`GET /settings/currency`, open to every
 * signed-in role). A failed read resolves to `readable: false` so screens say
 * so instead of guessing; that answer is never kept (stale at once).
 */
export function useHouseCurrency() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["settings", "currency", restaurantId],
    queryFn: async (): Promise<HouseCurrency> => {
      try {
        const r = await api<{ code?: string | null; readable?: boolean }>("/settings/currency");
        return { code: r?.code ?? null, readable: r?.readable !== false };
      } catch {
        return { code: null, readable: false };
      }
    },
    enabled,
    staleTime: (q) => (q.state.data?.readable === false ? 0 : 60 * 60_000),
  });
}

export function useTodayPulse() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: [...pulseKey, restaurantId],
    queryFn: () => {
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      return api<TodayPulse>(
        `/mobile/today-pulse?start=${encodeURIComponent(midnight.toISOString())}`,
      );
    },
    enabled,
    refetchInterval: 5 * 60_000,
  });
}

/** Whole cellar in one list; search/filter happens client-side like web. */
export function useInventory() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["inventory", "list", restaurantId],
    queryFn: async () => {
      const body = await api<any>(`/inventory/${restaurantId}`);
      return (body.items ?? body.data ?? body) as InventoryItem[];
    },
    enabled: enabled && !!restaurantId,
  });
}

/**
 * One wine. The item route sends its stock and name only; pace, cost, shelves
 * and the library's facts come from the wine's row in the whole list.
 */
export function useInventoryItem(itemId: string) {
  const { enabled, restaurantId } = useAuthed();
  const row = useInventory().data?.find((i) => i.id === itemId);
  const item = useQuery({
    queryKey: ["inventory", "item", itemId, restaurantId],
    queryFn: async () => {
      const body = await api<any>(`/inventory/${restaurantId}/item/${itemId}`);
      return (body.item ?? body.data ?? body) as InventoryItem;
    },
    enabled: enabled && !!restaurantId && !!itemId,
  });
  return { ...item, data: wholeItem(item.data, row) };
}

/** 14-day depletion series + busy-hours heatmap for the detail page. */
export function useItemActivity(itemId: string) {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["inventory", "activity", itemId, restaurantId],
    queryFn: () => api<any>(`/inventory/${restaurantId}/item/${itemId}/activity`),
    enabled: enabled && !!restaurantId && !!itemId,
    staleTime: 10 * 60_000,
  });
}

export function useInventorySummary() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["inventory", "summary", restaurantId],
    queryFn: () => api<any>(`/inventory/${restaurantId}/summary`),
    enabled: enabled && !!restaurantId,
    staleTime: 5 * 60_000,
  });
}

export function usePendingOrders() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["orders", "pending", restaurantId],
    queryFn: () => api<ProcurementOrder[]>("/procurement/orders/pending"),
    enabled,
  });
}

/** The newest orders and every open one; see `lib/orderBook.ts`. */
export function useOrderHistory() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["orders", "history", restaurantId],
    queryFn: () =>
      readOrderBook((query) =>
        api<OrderPage>(`/procurement/orders/history?${query}`),
      ),
    enabled,
  });
}

export function useOrder(id: string) {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["orders", "item", id, restaurantId],
    queryFn: () => api<ProcurementOrder>(`/procurement/orders/${id}`),
    enabled: enabled && !!id,
  });
}

export function useOrderConversations(orderId: string) {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["orders", "conversations", orderId, restaurantId],
    queryFn: async () => {
      const body = await api<any>(`/procurement/orders/${orderId}/conversations`);
      return (body.conversations ?? body) as any[];
    },
    enabled: enabled && !!orderId,
  });
}

export const papersKey = ["papers"] as const;

/** The vendor's papers filed on one order, newest first. */
export function useOrderPapers(orderId: string) {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: [...papersKey, "order", orderId, restaurantId],
    // Not `view=summary`: that leaves out the parse, which is where a line
    // says nobody read its quantity.
    queryFn: async () =>
      (
        await api<{ items: ListedPaper[] }>(
          `/procurement/documents?orderId=${encodeURIComponent(orderId)}`,
        )
      ).items,
    enabled: enabled && !!orderId,
  });
}

/** One paper with its lines. */
export function usePaper(id: string) {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: [...papersKey, "one", id, restaurantId],
    queryFn: () => api<PaperDetail>(`/procurement/documents/${id}`),
    enabled: enabled && !!id,
  });
}

/** Read a paper that was kept unread. The gateway may take two minutes over it. */
export const readPaperAgain = (id: string) =>
  api(`/procurement/documents/${id}/read-again`, { method: "POST", timeoutMs: 150_000 });

/** Monday of the current week, YYYY-MM-DD (the Team domain's week key). */
export function currentWeekStart(): string {
  return weekStartOf(new Date());
}

export function useTeamWeek() {
  const { enabled, restaurantId } = useAuthed();
  const weekStart = currentWeekStart();
  return useQuery({
    queryKey: ["team", "week", restaurantId, weekStart],
    queryFn: () =>
      api<any>(`/restaurants/${restaurantId}/team/week?weekStart=${weekStart}`),
    enabled: enabled && !!restaurantId,
    refetchInterval: 10 * 60_000,
    retry: false,
  });
}

export function useTeamMembers() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["team", "members", restaurantId],
    queryFn: async () => {
      const body = await api<any>(`/restaurants/${restaurantId}/team/members`);
      return (body.members ?? body.data ?? body) as any[];
    },
    enabled: enabled && !!restaurantId,
    staleTime: 10 * 60_000,
    retry: false,
  });
}

// ---------------------------------------------------------------------------
// Notification inbox
//
// The gateway's notifications controller is JWT-guarded but still takes the
// user id as a query param (notifications.controller.ts:83-95) — the same
// contract the web client uses (apps/web/src/services/api/notifications.ts:102).
// Mobile follows it rather than inventing a second shape.
// ---------------------------------------------------------------------------

export type InboxFilter = "unread" | "read" | "archived";

/** Newest first, fifty at a time; `fetchNextPage` brings the older ones. */
export function useNotifications(filter: InboxFilter) {
  const { enabled, restaurantId, userId } = useAuthed();
  return useInfiniteQuery({
    queryKey: [...notificationsKey, "pages", userId, restaurantId, filter],
    initialPageParam: 1,
    getNextPageParam: (last: NotificationPage) =>
      last.hasMore ? last.page + 1 : undefined,
    queryFn: async ({ pageParam }): Promise<NotificationPage> => {
      const params = new URLSearchParams({
        userId: String(userId),
        status: filter,
        limit: "50",
        page: String(pageParam),
      });
      if (restaurantId) params.set("restaurantId", restaurantId);
      return api<NotificationPage>(`/notifications?${params.toString()}`);
    },
    enabled: enabled && !!userId,
    refetchInterval: 2 * 60_000,
    retry: false,
  });
}

export function useUnreadCount() {
  const { enabled, restaurantId, userId } = useAuthed();
  return useQuery({
    queryKey: [...notificationsKey, "unread-count", userId, restaurantId],
    queryFn: async () => {
      const params = new URLSearchParams({ userId: String(userId) });
      if (restaurantId) params.set("restaurantId", restaurantId);
      const body = await api<{ count: number }>(
        `/notifications/unread/count?${params.toString()}`,
      );
      return Number(body?.count ?? 0);
    },
    enabled: enabled && !!userId,
    refetchInterval: 2 * 60_000,
    retry: false,
  });
}

/**
 * Inbox mutations. Deliberately *not* routed through the outbox: unlike an
 * order approval, marking something read has no business consequence worth
 * replaying days later, and a queued archive that lands after the row is gone
 * is noise. They fail loudly and the list refetches.
 */
export function useNotificationActions() {
  const qc = useQueryClient();
  const { restaurantId, userId } = useAuthed();
  // Waited for, so a row's button stays busy until the list it leaves is read
  // again, and is never offered a second time in between.
  const settle = () => {
    void qc.invalidateQueries({ queryKey: [...feedKey] });
    return qc.invalidateQueries({ queryKey: [...notificationsKey] });
  };

  const markRead = useMutation({
    mutationFn: (id: string) =>
      api(`/notifications/${id}/read`, { method: "PATCH" }),
    onSettled: settle,
  });

  const markUnread = useMutation({
    mutationFn: (id: string) =>
      api(`/notifications/${id}/unread`, { method: "PATCH" }),
    onSettled: settle,
  });

  const archive = useMutation({
    mutationFn: (id: string) =>
      api(`/notifications/${id}/archive`, { method: "PATCH" }),
    onSettled: settle,
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}`, { method: "DELETE" }),
    onSettled: settle,
  });

  const markAllRead = useMutation({
    mutationFn: () => {
      const params = new URLSearchParams({ userId: String(userId) });
      if (restaurantId) params.set("restaurantId", restaurantId);
      return api(`/notifications/read/all?${params.toString()}`, {
        method: "PATCH",
      });
    },
    onSettled: settle,
  });

  return { markRead, markUnread, archive, remove, markAllRead };
}

// ---------------------------------------------------------------------------
// Analytics insight engine — plain-language conclusions
// ---------------------------------------------------------------------------

export interface InsightSentence {
  sentence: string;
  category: string;
  score: number;
}

export interface InsightFeed {
  insights: InsightSentence[];
  /** Insights this role may not read: counted, never passed off as none. */
  withheldForRole: number;
}

/** Top plain-language insights (stored feed; server computes on cold start). */
export function useInsightFeed() {
  const { enabled, restaurantId } = useAuthed();
  return useQuery({
    queryKey: ["analytics", "insight-feed", restaurantId],
    queryFn: async (): Promise<InsightFeed> => {
      const body = await api<any>(
        `/analytics/insights/${restaurantId}?limit=12`,
      );
      const rows: any[] = body.insights ?? [];
      return {
        insights: rows
          .map((r) => ({
            sentence: r.sentence,
            category: r.category,
            score: Number(r.score ?? 0),
          }))
          .filter((r) => r.sentence) as InsightSentence[],
        withheldForRole: Number(body.withheldForRole ?? 0) || 0,
      };
    },
    enabled: enabled && !!restaurantId,
    staleTime: 5 * 60_000,
    retry: false,
  });
}
