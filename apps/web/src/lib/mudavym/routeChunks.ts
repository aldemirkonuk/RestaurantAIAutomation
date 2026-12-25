/**
 * Route chunks that can be fetched before the click (sketch: TanStack Router
 * `preload="intent"`, Next.js hover prefetch). One factory per route: the
 * router's lazy component and the rail's intent call share it, so the module is
 * imported once and the route renders through the same promise.
 */

let reports: Promise<typeof import('../../pages/reports/next/ReportsNext')> | null = null;

/** Loads the /reports chunk; memoised so a hover and the click share one fetch. */
export const loadReports = () => {
  if (!reports) {
    reports = import('../../pages/reports/next/ReportsNext');
    // A failed fetch must not be remembered: the next try asks again.
    reports.catch(() => {
      reports = null;
    });
  }
  return reports;
};

/**
 * A room path with a chunk that may be fetched early. A module is fetched once
 * however many imports name it, so these and App.tsx's lazy components share
 * one download; the names must match App.tsx (routeChunks.test.ts holds them).
 */
export const ROUTE_LOADERS: Record<string, () => Promise<unknown>> = {
  '/': () => import('../../pages/dashboard/next/DashboardNext'),
  '/notifications': () => import('../../pages/notifications/next/NotificationsNext'),
  '/calendar': () => import('../../pages/calendar/next/CalendarNext'),
  '/recommendations': () => import('../../pages/recommendations/next/RecommendationsNext'),
  '/orders': () => import('../../pages/orders/next/OrdersNext'),
  '/receiving': () => import('../../pages/receiving/next/ReceivingNext'),
  '/vendors': () => import('../../pages/providers/next/ProvidersNext'),
  '/promotions': () => import('../../pages/promotions/next/PromotionsNext'),
  '/vendor-prices': () => import('../../pages/vendor-prices/next/VendorPricesNext'),
  '/inventory': () => import('../../pages/inventory/next/InventoryRoute'),
  '/dishes': () => import('../../pages/dishes/DishesPage'),
  '/cellar': () => import('../../pages/cellar/next/CellarNext'),
  '/receipts': () => import('../../pages/receipts/next/ReceiptsNext'),
  '/documents-reports': () => import('../../pages/documents-reports/next/DocumentsReportsNext'),
  '/reports': loadReports,
  '/logs': () => import('../../pages/logs/next/LogsNext'),
  '/menu': () => import('../../pages/menu/next/MenuNext'),
  '/team': () => import('../../pages/team/next/TeamNext'),
  '/communications': () => import('../../pages/communications/next/CommunicationsNext'),
  '/settings': () => import('../../pages/settings/next/SettingsNext'),
  '/connections': () => import('../../pages/connections/next/ConnectionsNext'),
  '/help': () => import('../../pages/help/next/HelpNext'),
};
