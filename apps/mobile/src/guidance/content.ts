import type { PageTourId } from "./types";

export interface TipDefinition {
  pageId: PageTourId;
  body: string;
}

export interface TourStep {
  title: string;
  description: string;
}

export const TIP_REGISTRY: Record<PageTourId, TipDefinition> = {
  dashboard: {
    pageId: "dashboard",
    body: "What needs a decision now: stock at risk and orders to approve.",
  },
  inventory: {
    pageId: "inventory",
    body: "Your stock. Tap a wine to count it or reorder.",
  },
  orders: {
    pageId: "orders",
    body: "Your open orders, from approval to delivery.",
  },
};

export const TOUR_REGISTRY: Record<PageTourId, TourStep[]> = {
  dashboard: [
    {
      title: "The strip at the top",
      description: "The numbers for this shift.",
    },
    {
      title: "The cards",
      description: "One decision each. Swipe or tap to settle it.",
    },
    {
      title: "Settings and Help",
      description: "Both are at the top right.",
    },
  ],
  inventory: [
    {
      title: "Filters",
      description: "Show only what is low, due to reorder, or not moving.",
    },
    {
      title: "A wine",
      description: "Tap it to see its history or count it.",
    },
  ],
  orders: [
    {
      title: "Open",
      description: "Every order not yet delivered.",
    },
    {
      title: "Done",
      description: "Recent finished orders, to check against a delivery.",
    },
  ],
};
