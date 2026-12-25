export type PageTourId = "dashboard" | "inventory" | "orders";

/** "snoozed" is no longer written; older versions saved it. */
export type TipStatus = "unseen" | "snoozed" | "dismissed" | "completed";
export type TourStatus = "unseen" | "in_progress" | "completed" | "skipped";

export interface PageGuidanceState {
  tip?: TipStatus;
  tour?: TourStatus;
}

export interface GuidanceState {
  global: { hide_all_tips: boolean };
  pages: Partial<Record<PageTourId, PageGuidanceState>>;
}

export const DEFAULT_GUIDANCE_STATE: GuidanceState = {
  global: { hide_all_tips: false },
  pages: {},
};

export const PAGE_TOUR_IDS: PageTourId[] = ["dashboard", "inventory", "orders"];

/** expo-router pathname → tour id (providers: Learn-only, no auto tip) */
export const ROUTE_TO_PAGE_TOUR: Record<string, PageTourId> = {
  "/": "dashboard",
  "/cellar": "inventory",
  "/supply": "orders",
};

export const TOUR_LABELS: Record<PageTourId, string> = {
  dashboard: "Today",
  inventory: "Cellar",
  orders: "Supply",
};
