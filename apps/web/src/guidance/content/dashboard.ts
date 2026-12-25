import type { TourDefinition } from '../tours/registry'

// Steps follow the job, not the screen (ADR 0251 D3). Each element must exist
// on the live page; a step whose element is missing is left out by TourEngine.

export const dashboardTip = {
  pageId: 'dashboard' as const,
  title: 'Dashboard',
  body: 'The day in one glance: what the cellar holds, what is running low, and what waits on you.',
}

export const dashboardTour: TourDefinition = {
  pageId: 'dashboard',
  steps: [
    {
      element: '[data-tour="dashboard-kpis"]',
      title: 'Read the day',
      description:
        // Staff see Deliveries and Bottles in where owners see Paid to vendors
        // (DASH-W22, KpiRow.tsx), so the copy names neither money nor counts.
        'What the cellar holds, what is running low, what waits on you, and the vendor figures for today and the month. Each figure opens its page.',
    },
    {
      element: 'section[aria-label="Waiting on you"]',
      open: '[data-testid="dn-tab-orders"]',
      title: 'Approve what waits on you',
      description:
        'Orders waiting for your approval. Open one and hold to approve it.',
    },
    {
      element: 'section[aria-label="Running low"]',
      open: '[data-testid="dn-tab-low"]',
      title: 'See what is running low',
      description:
        'Wines below their minimum, the furthest below first. The Inventory link opens the inventory page, not a list of only these.',
    },
    {
      element: '[data-testid="one-tap-open-sheet"]',
      open: '[data-testid="dn-tab-tasks"]',
      title: 'Leave yourself a one-tap action',
      description:
        'Write down a piece of work, and it waits here until someone marks it done or rules it out.',
    },
  ],
}
