import { Suspense } from 'react'
import { lazyWithRefresh } from './lib/lazyWithRefresh'

import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LazyMotion } from 'framer-motion'
import { StillWhenMotionFails, recoverMotionFeatures } from './lib/motionRecovery'
import { AppToaster } from './components/mudavym/AppToaster'
import { AuthProvider } from './contexts/AuthContext'
import { GroundChoiceSync } from './lib/mudavym/GroundChoiceSync'
import { RealtimeProvider } from './contexts/RealtimeContext'
import { WebSocketProvider } from './lib/websocket'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ToastProvider } from './contexts/ToastContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { HousePageLoader } from './components/mudavym/HousePageLoader'
import { ScrollToTop } from './components/mudavym/ScrollToTop'
import { RouteHead } from './lib/seo/RouteHead'
import { RootDoor } from './pages/landing/RootDoor'
import { RegisterDoor } from './pages/landing/RegisterDoor'
import { RenamedRoute } from './lib/renamedRoute'
import { keepFreshWindows } from './lib/freshWindows'
// SyncStatus disabled — floating bottom-right sync widget (re-enable when needed)
import { AppOfflineBanner } from './components/mudavym/AppOfflineBanner'

// Layout
import { DashboardLayout } from './components/layout/DashboardLayout'
import { ProtectedRoute } from './components/ProtectedRoute'
import { HouseSetupOnly } from './components/HouseSetupOnly'

import { PageGate } from './components/mudavym'
import { ShellCatchAll } from './components/mudavym/ShellCatchAll'
import { loadReports } from './lib/mudavym/routeChunks'

// Sign-in, sign-up and the inventory pages load with their own route, not in
// the bundle every visitor downloads. They used to be static imports here, and
// that put the register form's phone library (libphonenumber-js,
// react-phone-number-input) and the whole inventory desk in the entry chunk a
// stranger on `/` waits for (2026-11-07 bundle QA, H1). They are named exports,
// so each factory lifts the one export into the `default` slot React.lazy reads.
// The r18 bundle walk (2026-11-13) lazy-loaded Register and the inventory pages
// the same way; `entry-chunk.test.ts` guards the entry chunk as well.
const Login = lazyWithRefresh(() => import('./pages/Login').then((m) => ({ default: m.Login })))
const Register = lazyWithRefresh(() => import('./pages/Register').then((m) => ({ default: m.Register })))
const ForgotPassword = lazyWithRefresh(() => import('./pages/ForgotPassword').then((m) => ({ default: m.ForgotPassword })))
const ResetPassword = lazyWithRefresh(() => import('./pages/ResetPassword').then((m) => ({ default: m.ResetPassword })))
const VerifyEmail = lazyWithRefresh(() => import('./pages/VerifyEmail').then((m) => ({ default: m.VerifyEmail })))
const InviteLanding = lazyWithRefresh(() => import('./pages/InviteLanding').then((m) => ({ default: m.InviteLanding })))
const SignedOutNotFound = lazyWithRefresh(() => import('./pages/landing/PublicNotFound').then((m) => ({ default: m.SignedOutNotFound })))
const NoAccess = lazyWithRefresh(() => import('./pages/NoAccess').then((m) => ({ default: m.NoAccess })))
const ChooseHouse = lazyWithRefresh(() => import('./pages/ChooseHouse').then((m) => ({ default: m.ChooseHouse })))
const InventoryCommandPage = lazyWithRefresh(() =>
  import('./pages/inventory/command/InventoryCommandPage').then((m) => ({ default: m.InventoryCommandPage })),
)
const InventoryRoute = lazyWithRefresh(() => import('./pages/inventory/next/InventoryRoute'))

// Onboarding pages (lazy loaded)
// Mudavym redesign variants (ADR 0044) — reachable only behind their per-page flag
const DashboardNext = lazyWithRefresh(() => import('./pages/dashboard/next/DashboardNext'))
// The landing page a stranger sees at `/` (ADR 0320); RootDoor picks it or the dashboard.
const Landing = lazyWithRefresh(() => import('./pages/landing/Landing'))
// The platform told as one sample night, chapter by chapter on scroll (founder, 2026-10-28).
const Story = lazyWithRefresh(() => import('./pages/story/Story'))
const OrdersNext = lazyWithRefresh(() => import('./pages/orders/next/OrdersNext'))
const ReceivingNext = lazyWithRefresh(() => import('./pages/receiving/next/ReceivingNext'))
const DoorNext = lazyWithRefresh(() => import('./pages/receiving/next/DoorNext'))
const ProvidersNext = lazyWithRefresh(() => import('./pages/providers/next/ProvidersNext'))
const CommunicationsNext = lazyWithRefresh(() => import('./pages/communications/next/CommunicationsNext'))
const TeamNext = lazyWithRefresh(() => import('./pages/team/next/TeamNext'))
const ReceiptsNext = lazyWithRefresh(() => import('./pages/receipts/next/ReceiptsNext'))
const DocumentsReportsNext = lazyWithRefresh(() => import('./pages/documents-reports/next/DocumentsReportsNext'))
const ReportsNext = lazyWithRefresh(loadReports)
const NotificationsNext = lazyWithRefresh(() => import('./pages/notifications/next/NotificationsNext'))
const RecommendationsNext = lazyWithRefresh(() => import('./pages/recommendations/next/RecommendationsNext'))
const RecommendationsCatalogView = lazyWithRefresh(() => import('./pages/recommendations/next/CatalogView'))
const CalendarNext = lazyWithRefresh(() => import('./pages/calendar/next/CalendarNext'))
const SettingsNext = lazyWithRefresh(() => import('./pages/settings/next/SettingsNext'))
const ProfileNext = lazyWithRefresh(() => import('./pages/profile/next/ProfileNext'))
const ConnectionsNext = lazyWithRefresh(() => import('./pages/connections/next/ConnectionsNext'))
const CellarNext = lazyWithRefresh(() => import('./pages/cellar/next/CellarNext'))
const DishesPage = lazyWithRefresh(() => import('./pages/dishes/DishesPage'))
// A NEW route (ADR 0160 sec110 item 7), not a redesign of a shipping page —
// no `mudavym_design_*` flag (`LIVE_PAGES` in useMudavymDesign.ts makes
// it on for every house with no per-house column). It still goes through
// `PageGate` below, same as every other Mudavym page, so it gets the real
// house header — bell, search, house switcher — rather than none at all.
const MenuNext = lazyWithRefresh(() => import('./pages/menu/next/MenuNext'))
// r110 menu-g3: the current menu laid out for the guests, to print.
const MenuPrint = lazyWithRefresh(() => import('./pages/menu/next/MenuPrint'))
// r114 menu-g3: what the current menu changed, to print (prices for the till, new, taken off).
const MenuChangesPrint = lazyWithRefresh(() => import('./pages/menu/next/MenuChangesPrint'))
// r115 menu-g2: a kept menu as guests will see it, in a new tab; signed in, outside the guest closure.
const MenuGuestPreview = lazyWithRefresh(() => import('./pages/menu/next/MenuGuestPreview'))
// The guest's menu (r111 menu-g1, ADR 0403): public, outside the app shell, no sign-in.
const MenuGuest = lazyWithRefresh(() => import('./pages/menu/next/MenuGuest'))
const CanonicalDocumentPage = lazyWithRefresh(() => import('./pages/documents/next/CanonicalDocumentPage'))
const GetStarted = lazyWithRefresh(() => import('./pages/GetStarted'))
const HouseContents = lazyWithRefresh(() => import('./pages/HouseContents'))
const HouseMenu = lazyWithRefresh(() => import('./pages/HouseMenu'))
const HouseCount = lazyWithRefresh(() => import('./pages/HouseCount'))
const HouseSheet = lazyWithRefresh(() => import('./pages/HouseSheet'))
const DeliveryRedirect = lazyWithRefresh(() => import('./pages/receiving/DeliveryRedirect'))
const SimposTerminalPage = lazyWithRefresh(() => import('./pages/simpos/SimposTerminalPage'))
const SimposOrderLogPage = lazyWithRefresh(() => import('./pages/simpos/SimposOrderLogPage'))
const SimposScenariosPage = lazyWithRefresh(() => import('./pages/simpos/SimposScenariosPage'))

// Heavy pages (lazy loaded)
// ADR 0145 — `/ask`, live for every house in code (LIVE_PAGES).
const AskNext = lazyWithRefresh(() => import('./pages/ask/next/AskNext'))
const AuthorizeIntegrationNext = lazyWithRefresh(() => import('./pages/authorize-integration/next/AuthorizeIntegrationNext'))
const CompleteIntegrationConsent = lazyWithRefresh(() => import('./pages/authorize-integration/CompleteIntegrationConsent'))
const AdminDesk = lazyWithRefresh(() => import('./pages/admin/next/AdminDesk'))

// Standard pages (lazy loaded)
// Sketch 113 direction B (ADR 0160 §113 / ADR 0165), behind
// `mudavym_design_promotions` — OFF by default, so `Promotions` above stays
// every house's page until the founder turns it on. [2026-09-27, ADR 0149 row
// 54: superseded — founder item 53 put `promotions` in LIVE_PAGES, so every
// house gets PromotionsNext; `Promotions` is reachable only by QA override.]
// [2026-09-28, ADR 0149 cutover (CUTOVER-MANIFEST-2026-09-28.md, group `promotions`): `Promotions.tsx`
// is deleted; the gate has no legacy slot.]
const PromotionsNext = lazyWithRefresh(() => import('./pages/promotions/next/PromotionsNext'))
const LogsNext = lazyWithRefresh(() => import('./pages/logs/next/LogsNext'))
const HelpNext = lazyWithRefresh(() => import('./pages/help/next/HelpNext'))
const Privacy = lazyWithRefresh(() => import('./pages/Privacy'))
const Terms = lazyWithRefresh(() => import('./pages/Terms'))
const GmailSession = lazyWithRefresh(() => import('./pages/notes/GmailSession'))
// Public vendor catalogue — resolved by slug, also served on a vendors.* subdomain.
const VendorPortal = lazyWithRefresh(() => import('./pages/VendorPortal'))
// Owner/manager only — vendor pricing is the restaurant's negotiating position.
// [2026-09-28, ADR 0149 cutover (CUTOVER-MANIFEST-2026-09-28.md, group `vendor_prices`): the legacy
// `VendorPriceCompare.tsx` this line named is deleted.]
const VendorPricesNext = lazyWithRefresh(() => import('./pages/vendor-prices/next/VendorPricesNext'))
const DevTruth = lazyWithRefresh(() => import('./pages/DevTruth'))

// Dev/Test pages
const DevSandbox = lazyWithRefresh(() => import('./pages/DevSandbox'))

// Studio pages — separate layout with StudioLayout
const Studio = lazyWithRefresh(() => import('./pages/studio/Studio'))
const StudioApprovalQueue = lazyWithRefresh(() => import('./pages/studio/StudioApprovalQueue'))
const StudioCertify = lazyWithRefresh(() => import('./pages/studio/StudioCertify'))
const StudioInviteRedeem = lazyWithRefresh(() => import('./pages/studio/StudioInviteRedeem'))

// The reads that keep their own fresh window despite 'always' below:
// lib/freshWindows.ts (r41 inventory audit gap 5).
const queryClient = keepFreshWindows(new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000, // 5s - short enough that page navigations trigger background refetch
      refetchOnWindowFocus: true, // Refetch when user tabs back
      refetchOnMount: 'always', // Always refetch on component mount for fresh data
      retry: 1, // Only retry once
      throwOnError: false, // Don't throw errors to error boundary
    },
    mutations: {
      throwOnError: false, // Don't throw errors to error boundary
    },
  },
}))

// The shell animates with `m` components; their features arrive after the
// first paint instead of riding in the entry chunk (lib/motionFeatures.ts).
// The fetch starts as this module runs, before the first render asks for it.
// A failed fetch reloads once if the chunk is stale, else the page is drawn
// still (lib/motionRecovery.tsx): never left at the components' `initial`.
const motion = recoverMotionFeatures(import('./lib/motionFeatures').then((mod) => mod.default))
const loadMotionFeatures = motion.features

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            {/* ADR 0169 — the person's Mudavym ground follows their account,
                not this browser. Renders nothing; it joins the synchronous
                ground store to `/users/:userId/preferences`. Mounted here so
                it is inside the QueryClientProvider and above every route,
                public ones included (where it resolves to a signed-out
                paper). */}
            <GroundChoiceSync />
            {/* Nested INSIDE AuthProvider (not outside it, as sonner's
                Toaster/OfflineBanner below still are) so its gate
                (`useMudavymDesign('shell')`, ToastContext.tsx) reads the
                restaurant identity reactively from context rather than only
                ever falling back to a localStorage snapshot — the same
                identity DashboardLayout's copy of the gate reads. */}
            <ToastProvider>
              <WebSocketProvider>
                <RealtimeProvider>
                  <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <RouteHead />
            <ScrollToTop />
            <Suspense fallback={<HousePageLoader />}>
              <Routes>
                {/* The root: a stranger's landing page, a signed-in person's dashboard
                    (ADR 0320). The dashboard is this route's index child so that it
                    renders through the same DashboardLayout outlet as before. */}
                <Route path="/" element={<RootDoor landing={<Landing />} />}>
                  <Route index element={<PageGate page="dashboard" next={<DashboardNext />} />} />
                </Route>
                {/* Public Routes */}
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<RegisterDoor landing={<Landing />} form={<Register />} />} />
                <Route path="/story" element={<Story />} />
                <Route path="/forgot-password" element={<ForgotPassword />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/verify-email" element={<VerifyEmail />} />
                <Route path="/invite/:code" element={<InviteLanding />} />
                <Route path="/m/:token" element={<MenuGuest />} />
                <Route path="/no-access" element={<NoAccess />} />
                <Route path="/choose-house" element={<ChooseHouse />} />
                {/* Public: linked from the auth screens and the consent page, so
                    it must be readable before you have an account. */}
                <Route path="/privacy" element={<Privacy />} />
                {/* Public, same reason as /privacy. G9 (census, 2026-09-25):
                    required by ADR 0145's round-6r notice and the owner
                    data-terms acceptance work; placeholder text per OD-132/
                    OD-124 until a lawyer reviews it (founder Q11, 2026-09-22). */}
                <Route path="/terms" element={<Terms />} />
                {/* Public on purpose, unlisted: not in PUBLIC_ROUTES, so noindex,
                    nofollow, robots-disallowed, no sitemap entry (ADR 0356). */}
                <Route path="/notes/gmail-session" element={<GmailSession />} />
                {/* Public vendor catalogue. No auth: this is what a vendor chose
                    to publish, and our own ingester reads it back as structured data. */}
                <Route path="/v/:slug" element={<VendorPortal />} />
                {/* ADR 0213's first-proof GetStarted (#455) is the plan of record. [2026-09-28,
                    ADR 0149 cutover (CUTOVER-MANIFEST-2026-09-28.md, group `arrival_book`): #414's Skyleaf
                    Arrival book, which sat in this route's `next` slot behind
                    `mudavym_design_arrival`, is deleted, so the route renders
                    GetStarted directly — what every house already got with the
                    flag off (ON for 0 of 14, census J1).] */}
                <Route
                  path="/get-started"
                  element={
                    <GetStarted />
                  }
                />
                <Route
                  path="/house"
                  element={
                    <ProtectedRoute>
                      <HouseSetupOnly>
                        <HouseContents />
                      </HouseSetupOnly>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/house/menu"
                  element={
                    <ProtectedRoute>
                      <HouseSetupOnly>
                        <HouseMenu />
                      </HouseSetupOnly>
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/house/count"
                  element={
                    <ProtectedRoute>
                      <HouseCount />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/house/sheet"
                  element={
                    <ProtectedRoute>
                      <HouseSheet />
                    </ProtectedRoute>
                  }
                />
                <Route path="/onboarding" element={<Navigate to="/get-started" replace />} />

                {/* Studio routes — separate layout with StudioLayout, outside DashboardLayout */}
                <Route
                  path="/studio"
                  element={
                    <ProtectedRoute
                      requiredStudioRole={['developer', 'certified_contributor', 'review_admin']}
                    >
                      <Studio />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/studio/queue"
                  element={
                    <ProtectedRoute requiredStudioRole={['developer', 'review_admin']}>
                      <StudioApprovalQueue />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/studio/certify"
                  element={
                    <ProtectedRoute requiredStudioRole={['developer', 'review_admin']}>
                      <StudioCertify />
                    </ProtectedRoute>
                  }
                />
                {/*
                  Authenticated but deliberately NOT studio-role gated (ADR 0020): the
                  invitee has no studio role yet — granting one is what this page does.
                  A logged-out invitee is bounced to /login, which returns them here via
                  location.state.from (Login.tsx:36,53), so the token survives the detour.
                */}
                <Route
                  path="/studio/invite/:token"
                  element={
                    <ProtectedRoute>
                      <StudioInviteRedeem />
                    </ProtectedRoute>
                  }
                />

                {/*
                  Door receiving — deliberately outside DashboardLayout.
                  It is full-screen and one-handed, used at a loading dock by
                  someone who is not navigating the app. Sidebar, tips and the
                  agent FAB would all be taps in the way of a driver waiting.
                */}
                <Route
                  path="/receiving/:orderId/door"
                  element={
                    <ProtectedRoute>
                      <PageGate page="receiving_door" next={<DoorNext />} />
                    </ProtectedRoute>
                  }
                />

                {/*
                  SimPOS terminal — chrome-free on purpose (decision C26).
                  A fake POS used to drive real traffic into Mudavym; sidebar
                  and agent chrome would break the terminal illusion. Mapped
                  to a Vercel subdomain rewrite in production.
                */}
                <Route
                  path="/simpos/:restaurantId"
                  element={
                    <ProtectedRoute>
                      {import.meta.env.PROD ? <Navigate to="/" replace /> : <SimposTerminalPage />}
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/simpos/:restaurantId/orders"
                  element={
                    <ProtectedRoute>
                      {import.meta.env.PROD ? <Navigate to="/" replace /> : <SimposOrderLogPage />}
                    </ProtectedRoute>
                  }
                />
                {/*
                  The scenario harness's verdict page (ADR 0093). Dev-only for
                  the same reason its siblings are: SimposModule is not loaded
                  in production, so a production build would render a page
                  whose every request 404s.
                */}
                <Route
                  path="/simpos/:restaurantId/scenarios"
                  element={
                    <ProtectedRoute>
                      {import.meta.env.PROD ? <Navigate to="/" replace /> : <SimposScenariosPage />}
                    </ProtectedRoute>
                  }
                />

                {/*
                  Third-party authorization consent — outside DashboardLayout on
                  purpose. It is a decision point on the way to an external
                  provider, so sidebar navigation and page tips would only offer
                  ways to wander off mid-grant.
                */}
                <Route
                  path="/authorize/complete"
                  element={<CompleteIntegrationConsent />}
                />
                <Route
                  path="/authorize/:integrationId"
                  element={
                    <ProtectedRoute>
                      <PageGate page="authorize_integration" next={<AuthorizeIntegrationNext />} />
                    </ProtectedRoute>
                  }
                />

                {/* Protected Routes with Dashboard Layout */}
                <Route
                  element={
                    <ProtectedRoute>
                      <DashboardLayout />
                    </ProtectedRoute>
                  }
                >
                  {/* `/inventory` is enrolled in the gate (founder, 2026-09-04) with the
                      SAME page on both branches. The command page is not being
                      redesigned — the gate is what mounts `HouseHeader`
                      (PageGate.tsx), so without this route the one page the house
                      runs on all day was the only surface with no bell, no account
                      menu and no theme switch. Flag off, `legacy` renders the page
                      with no wrapper and no class: byte-for-byte what shipped. */}
                  {/* [2026-10-30, ADR 0315 amendment: `next` is now InventoryRoute, which
                      draws InventoryNext only where `mudavym_design_inventory_next` is ON
                      (OFF for every house by default) and the command page otherwise. [2026-10-31: on for every house since the flip after #677, and on by default for new houses from migration mudavym_design_inventory_next_default_on.]] */}
                  <Route path="/inventory" element={<PageGate page="inventory" legacy={<InventoryCommandPage />} next={<InventoryRoute />} />} />
                  {/* `/inventory-legacy` is retired (ADR 0019 §B). It redirects
                      rather than 404s because every capability it had was ported
                      onto `/inventory` first — a bookmark lands somewhere that can
                      still do the job. Without this it fell to the catch-all and
                      landed on the Dashboard, which reads as a broken app. */}
                  <Route path="/inventory-legacy" element={<Navigate to="/inventory" replace />} />
                  <Route path="/orders" element={<PageGate page="orders" next={<OrdersNext />} />} />
                  {/* One order, asked for by id — an email/SMS/push deep link
                      (notification_agent.py, email_composer_service.py) or a
                      hand-off from another page. Same gate, same two trees as
                      `/orders`: [2026-09-28 cutover: `Orders` (legacy) deleted —
                      CUTOVER-MANIFEST-2026-09-28.md]; `OrdersNext` reads it
                      and opens that order's row (OrdersNext.tsx). */}
                  <Route path="/orders/:id" element={<PageGate page="orders" next={<OrdersNext />} />} />
                  {/* One event, three renderings, chosen by role — see ReceivingHome.
                      [2026-09-26, ADR 0149 row 54: the desk is in LIVE_PAGES,
                      so every house gets ReceivingNext; ReceivingHome is
                      reachable only through the QA override.] [2026-09-28:
                      ReceivingHome deleted at the cutover, CUTOVER-MANIFEST-2026-09-28.md.] */}
                  <Route path="/receiving" element={<PageGate page="receiving" next={<ReceivingNext />} />} />
                  {/* One delivery, asked for by id — the in-app notification
                      actionUrls `delivery-clock.service.ts` and
                      `delivery.service.ts` already build (`/deliveries/:id`),
                      which had no route at all until now. A delivery has no
                      page of its own once it is past the door — the manager
                      decision queue on `/receiving` is where the founder's
                      "worst money first" verdicts on it live (ReceivingNext's
                      RcManagerQueue) — so this resolves the delivery to its
                      order and hands off there. Not the door
                      (`/receiving/:orderId/door`): that screen is the one-time
                      box count at the truck, and every notification a delivery
                      sends is about something AFTER that — a clock closing, a
                      vendor's proposal, a paperwork mismatch — none of which
                      the door screen has any control for. */}
                  <Route path="/deliveries/:id" element={<DeliveryRedirect />} />
                  <Route path="/wines" element={<PageGate page="cellar" next={<CellarNext category="wines" />} />} />
                  {/* `/cellar` is the parent surface (founder, 2026-08-29/30): what is in
                      the building, with /wines /beer /whiskey /cocktails as its children.
                      Flag off, the parent and the three new children land on the shipping
                      wine list rather than the catch-all — a bookmark still does the job. */}
                  <Route path="/cellar" element={<PageGate page="cellar" next={<CellarNext />} />} />
                  <Route path="/beer" element={<PageGate page="cellar" next={<CellarNext category="beer" />} />} />
                  <Route path="/whiskey" element={<PageGate page="cellar" next={<CellarNext category="whiskey" />} />} />
                  <Route path="/cocktails" element={<PageGate page="cellar" next={<CellarNext category="cocktails" />} />} />
                  <Route path="/dishes" element={<PageGate page="inventory" next={<DishesPage />} />} />
                  <Route path="/spirits" element={<PageGate page="cellar" next={<CellarNext category="spirits" />} />} />
                  <Route path="/non-alcoholic" element={<PageGate page="cellar" next={<CellarNext category="non_alcoholic" />} />} />
                  <Route path="/soft-drinks" element={<PageGate page="cellar" next={<CellarNext category="soft_drinks" />} />} />
                  {/* [2026-09-28 cutover, CUTOVER-MANIFEST-2026-09-28.md: the redirect slot below is gone too.]
                      ADR 0160 sec110 item 7 — a NEW route with no legacy page, so
                      `legacy` here was a redirect to /cellar (the surface it is
                      linked from) rather than a real fallback — see the
                      `MenuNext` import above for why the flag is always on. */}
                  <Route path="/menu" element={<PageGate page="menu" next={<MenuNext />} />} />
                  <Route path="/menu/print" element={<PageGate page="menu" next={<MenuPrint />} />} />
                  <Route path="/menu/changes/print" element={<PageGate page="menu" next={<MenuChangesPrint />} />} />
                  <Route path="/menu/preview/:menuId" element={<PageGate page="menu" next={<MenuGuestPreview />} />} />
                  <Route path="/reports" element={<PageGate page="reports" next={<ReportsNext />} />} />
                  <Route path="/recommendations" element={<PageGate page="recommendations" next={<RecommendationsNext />} />} />
                  <Route
                    path="/recommendations/catalog"
                    element={
                      <PageGate
                        page="recommendations"
                        next={<RecommendationsCatalogView />}
                      />
                    }
                  />
                  {/* ADR 0221: the word is "vendors". The page slug and flag stay
                      `providers` (mudavym_design_providers), as do the gateway's
                      /providers API paths; only the address and the words moved. */}
                  <Route path="/vendors" element={<PageGate page="providers" next={<ProvidersNext />} />} />
                  {/* The old address, kept for good: stored notifications, bookmarks
                      and mail carry it. The rest of the path, the query
                      (`?vendor=<id>` opens that card) and the hash come along. */}
                  <Route path="/providers/*" element={<RenamedRoute from="/providers" to="/vendors" />} />
                  {/* Vendor price comparison — ADR 0160 §112, direction A,
                      behind a per-house flag like every other Mudavym page.
                      Memory founder-sketch-decisions-106-115.md, "19-lane
                      blocking answers (AskUserQuestion, 2026-09-19 ~09:20Z)":
                      "vendor-prices = behind a flag (vendor_prices
                      mudavym_design_* column migration, he flips it; NOT
                      live on merge)". Gated on mudavym_design_vendor_prices
                      (migration 20261022000000, renamed seven times — see
                      vendor-prices.md), OFF by default. Role gate
                      is enforced server-side too (owner/manager on
                      /vendor-intel/*, staff on the identity routes) — a
                      hidden route is not access control.
                      [2026-09-27, ADR 0149 row 54: no longer flag-gated in
                      effect — founder item 53 ("Live in code at cutover
                      (Recommended)") put vendor_prices in LIVE_PAGES for
                      every house, superseding the per-house flip above, after
                      its provenance lane (#482) merged. The PageGate stays so
                      the QA override can still reach the legacy page until
                      the deletion manifest removes it.] [2026-09-28: removed —
                      CUTOVER-MANIFEST-2026-09-28.md.] */}
                  <Route path="/vendor-prices" element={<PageGate page="vendor_prices" next={<VendorPricesNext />} />} />
                  {/* dev/truth — three instruments that make the product's own
                      numbers checkable (reach · as-of · swallow). The gateway
                      routes behind them 404 in production, so this renders its
                      own failure there rather than a blank screen. Throwaway:
                      delete when the claims stop needing checking.
                      [2026-09-29, founder: "only devs can open it" — gated on
                      the Studio developer role only; review_admin is not
                      admitted, unlike /studio/queue and /studio/certify. The
                      gateway refuses non-developers too.] */}
                  <Route path="/dev/truth" element={<ProtectedRoute requiredStudioRole={['developer']}><DevTruth /></ProtectedRoute>} />
                  {/* Discovery moved into Vendors as a tab; keep the old path
                      working so existing links and bookmarks land in the right place
                      (ADR 0221 renamed the target from /providers to /vendors). */}
                  <Route
                    path="/distributors/*"
                    element={<RenamedRoute from="/distributors" to="/vendors" defaults={{ tab: 'discover' }} />}
                  />
                  {/* Flag-gated and held back from LIVE_PAGES (2026-09-25):
                      legacy keeps Trusted senders / Prospects until "Who is
                      writing" is live on /communications (PR #470).
                      [2026-09-27, ADR 0149 row 54: #470 merged and "Who is
                      writing" renders on /communications ungated; founder
                      item 53 ("Live in code at cutover (Recommended)") put
                      promotions in LIVE_PAGES for every house. The PageGate
                      stays for the QA override only.] [2026-09-28: the legacy
                      page is deleted — CUTOVER-MANIFEST-2026-09-28.md; the gate stays for the header.] */}
                  <Route path="/promotions" element={<PageGate page="promotions" next={<PromotionsNext />} />} />
                  {/* Both halves split by role INSIDE the element: the legacy
                      entry always did (TeamCommandPage.tsx:36-37) and TeamNext
                      now does too. Routed straight to the manager surface, a
                      non-manager with the flag on got the shift desk — and
                      `GET certifications` carries no role requirement
                      server-side, so the whole credential file rendered to any
                      member. */}
                  <Route path="/team" element={<PageGate page="team" next={<TeamNext />} />} />
                  <Route path="/calendar" element={<PageGate page="calendar" next={<CalendarNext />} />} />
                  {/* Same reasoning as `/inventory-legacy` above: `/calendar-classic`
                      is retired (ADR 0019 §B) and its one exclusive — reminders that
                      actually fire — was ported onto `/calendar` first. */}
                  <Route path="/calendar-classic" element={<Navigate to="/calendar" replace />} />
                  <Route path="/communications" element={<PageGate page="communications" next={<CommunicationsNext />} />} />
                  <Route path="/documents-reports" element={<PageGate page="documents_reports" next={<DocumentsReportsNext />} />} />
                  <Route path="/receipts" element={<PageGate page="receipts" next={<ReceiptsNext />} />} />
                  <Route path="/credits" element={<Navigate to="/receipts?tab=credits" replace />} />
                  {/* ADR 0104 D12 slice 2 — one incoming document as the canonical
                      Mudavym document. Live in code for every house since ADR
                      0149 row 36 (2026-09-17, mudavym_design_document no longer
                      read); the legacy branch was a redirect to /receipts rather
                      than a second page, because /receipts already IS this
                      view's other face. [2026-09-28: redirect slot removed, CUTOVER-MANIFEST-2026-09-28.md.] */}
                  <Route
                    path="/documents/:id"
                    element={
                      <PageGate
                        page="document"
                        next={<CanonicalDocumentPage />}
                      />
                    }
                  />
                  <Route path="/logs" element={<PageGate page="logs" next={<LogsNext />} />} />
                  <Route path="/notifications" element={<PageGate page="notifications" next={<NotificationsNext />} />} />
                  <Route path="/settings" element={<PageGate page="settings" next={<SettingsNext />} />} />
                  <Route path="/profile" element={<PageGate page="profile" next={<ProfileNext />} />} />
                  {/* `/connections` — what acts for this house (ADR 0114). A NEW
                      route, not a redesign, so its `legacy` was a redirect to
                      `/profile` [2026-09-28: removed at the cutover, CUTOVER-MANIFEST-2026-09-28.md]. The page refuses in words
                      for a non-manager, and the two registers that would leak are
                      role-gated at the gateway as well (G19). */}
                  <Route path="/connections" element={<PageGate page="connections" next={<ConnectionsNext />} />} />
                  {/* ADR 0160 §111 / ADR 0149 row 52: resolves to the Mudavym
                      redesign for every house in code (LIVE_PAGES) — no
                      `mudavym_design_help` ACTIVE flag. `legacy` stays mounted,
                      untouched, until the founder approves its deletion.
                      [2026-09-28: `Help.tsx` deleted, CUTOVER-MANIFEST-2026-09-28.md.] */}
                  <Route path="/help" element={<PageGate page="help" next={<HelpNext />} />} />
                  {/* Gated: the sidebar link is owner-only, but the URL was not —
                      any authenticated staff member could open the admin UI. */}
                  <Route path="/admin" element={<PageGate page="admin" next={<AdminDesk />} />} />
                  <Route path="/admin/health" element={<PageGate page="admin" next={<Navigate to="/admin" replace />} />} />
                  
                  {/* AI Assistants.
                      `/wine-agent` and `/wineagent` are retired (ADR 0019 §B): both
                      rendered the same under-construction placeholder with no
                      behaviour behind it. Everything that said "Wine Agent" in the
                      UI already navigated to `/sommelier`.
                      [2026-09-25, ADR 0145: `/ask` is the page now — the
                      founder's 2026-09-12 answer "/sommelier redirects here".
                      `ask` is in LIVE_PAGES, so every house gets `AskNext`; the
                      old chat stays mounted only as `legacy` (a per-browser QA
                      override) until the ADR 0149 cutover deletes it.]
                      [2026-09-28: `SommelierAI.tsx` deleted, CUTOVER-MANIFEST-2026-09-28.md.] */}
                  <Route path="/ask" element={<PageGate page="ask" next={<AskNext />} />} />
                  <Route path="/ask/f/:folioId" element={<PageGate page="ask" next={<AskNext />} />} />
                  <Route path="/sommelier" element={<Navigate to="/ask" replace state={{ from: 'sommelier' }} />} />
                  <Route path="/services" element={<Navigate to="/settings?tab=services" replace />} />
                  
                  {/* Dev/Test Pages */}
                  <Route path="/dev-sandbox" element={<ProtectedRoute requiredRole={['owner', 'manager']}><DevSandbox /></ProtectedRoute>} />

                </Route>
                <Route
                  element={
                    <SignedOutNotFound>
                      <ProtectedRoute>
                        <DashboardLayout />
                      </ProtectedRoute>
                    </SignedOutNotFound>
                  }
                >
                  {/*
                    Its own group, after every known address: a signed-out
                    visitor is told the page does not exist, never asked to
                    sign in for it; a known address above still asks.

                    Catch-all, NESTED under DashboardLayout on purpose (sketch
                    119, the shared pieces): `DashboardLayout` has already made
                    the shell/legacy choice for the whole page before this
                    renders, so the in-app 404 (shell on) or the silent
                    `Navigate` home (shell off, today's behaviour) is never a
                    separate race against the flag check. A path outside the
                    host's own crawlable-prefix allow-list never reaches this —
                    the host answers its own real 404 first (ADR 0158).
                  */}
                  <Route path="*" element={<ShellCatchAll />} />
                </Route>
              </Routes>
            </Suspense>
                  </Router>
                </RealtimeProvider>

                {/* Toast Notifications — ONE Toaster, house-styled when the
                    shell gate is on, legacy otherwise (AppToaster.tsx). */}
                <AppToaster />
                {/* Offline Banner - legacy: in flow here, after the router,
                    when offline. House-styled with the shell gate on: fixed
                    to the foot of the window (house-offline-banner.css says
                    why), whenever a queued change is not yet confirmed. */}
                <AppOfflineBanner />
                
                {/* Sync Status Indicator - disabled (was floating bottom-right)
                <SyncStatus position="bottom-right" />
                */}
              </WebSocketProvider>
            </ToastProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </ErrorBoundary>
  )
}

function AppWithMotion() {
  return (
    <LazyMotion features={loadMotionFeatures}>
      <StillWhenMotionFails stopped={motion.stopped}>
        <App />
      </StillWhenMotionFails>
    </LazyMotion>
  )
}

export default AppWithMotion
