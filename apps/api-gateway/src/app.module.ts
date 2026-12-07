import { join } from "path";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { ScheduleModule } from "@nestjs/schedule";
import { APP_INTERCEPTOR, APP_GUARD } from "@nestjs/core";
import { LivenessController } from "./health/liveness.controller";
import { ReadinessController } from "./health/readiness.controller";
import { AuthModule } from "./auth/auth.module";
import { InventoryModule } from "./inventory/inventory.module";
import { ItemNutritionModule } from "./item-nutrition/item-nutrition.module";
import { ProcurementModule } from "./procurement/procurement.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { ReportsModule } from "./reports/reports.module";
import { WebsocketModule } from "./websocket/websocket.module";
import { DatabaseModule } from "./database/database.module";
import { DashboardModule } from "./dashboard/dashboard.module";
import { AnalyticsModule } from "./analytics/analytics.module";
import { RecommendationDigestModule } from "./analytics/digest/recommendation-digest.module";
import { SetupReminderModule } from "./house/setup-reminder.module";
import { VendorPortalModule } from "./vendor-portal/vendor-portal.module";
import { SeoModule } from "./seo/seo.module";
import { VendorIntelModule } from "./vendor-intel/vendor-intel.module";
import { PriceIndexModule } from "./price-index/price-index.module";
import { CommodityModule } from "./commodity/commodity.module";
import { DistributorFeedModule } from "./distributor-feed/distributor-feed.module";
import { PosHubModule } from "./pos-hub/pos-hub.module";
import { SimposModule } from "./simpos/simpos.module";
import { LogsModule } from "./logs/logs.module";
import { OneTapActionsModule } from "./one-tap-actions/one-tap-actions.module";
import { ToastModule } from "./toast/toast.module";
import { EventsModule } from "./events/events.module";
import { CalendarModule } from "./calendar/calendar.module";
import { InventoryLedgerModule } from "./inventory-ledger/inventory-ledger.module";
import { ProvidersModule } from "./providers/providers.module";
import { PromotionsModule } from "./promotions/promotions.module";
import { CommunicationsModule } from "./communications/communications.module";
import { SettingsModule } from "./settings/settings.module";
import { PasskeysModule } from "./passkeys/passkeys.module";
import { IntegrationsModule } from "./integrations/integrations.module";
import { RetentionModule } from "./communications/retention/retention.module";
import { ArchiveModule } from "./communications/archive/archive.module";
import { TextSendersModule } from "./communications/text/text-senders.module";
import { WinesModule } from "./wines/wines.module";
import { StorageLocationsModule } from "./storage-locations/storage-locations.module";
import { CellarModule } from "./cellar/cellar.module";
import { BeveragesModule } from "./beverages/beverages.module";
import { RecipesModule } from "./recipes/recipes.module";
import { TasteModule } from "./taste/taste.module";
import { ConversationsModule } from "./conversations/conversations.module";
import { UserPreferencesModule } from "./user-preferences/user-preferences.module";
import { RestaurantTemplatesModule } from "./restaurant-templates/restaurant-templates.module";
import { OrganizationsModule } from "./organizations/organizations.module";
import { AuthorityGrantsModule } from "./organizations/authority-grants.module";
import { McpConnectionsModule } from "./mcp-connections/mcp-connections.module";
import { McpServerModule } from "./mcp-server/mcp-server.module";
import { PaymentMethodsModule } from "./payment-methods/payment-methods.module";
import { BillingModule } from "./billing/billing.module";
import { RestaurantsModule } from "./restaurants/restaurants.module";
import { TeamModule } from "./team/team.module";
import { HouseAreasModule } from "./areas/house-areas.module";
import { FloorModule } from "./floor/floor.module";
import { VendorCatalogueModule } from "./vendor-catalogue/vendor-catalogue.module";
import { DistributorDiscoveryModule } from "./distributor-discovery/distributor-discovery.module";
import { MenusModule } from "./menus/menus.module";
import { MobileModule } from "./mobile/mobile.module";
import { PushModule } from "./push/push.module";
import {
  ErrorTrackingModule,
  SentryInterceptor,
} from "./common/error-tracking";
import { RateLimitModule, RateLimitGuard } from "./common/rate-limit";
import { CacheModule } from "./common/cache/cache.module";
import { ModelClientModule } from "./common/model-client/model-client.module";
import { TenantGuard } from "./common/tenant/tenant.guard";
import { OrchestratorModule } from "./common/orchestrator/orchestrator.module";
import { UxOptimizerModule } from "./ux-optimizer/ux-optimizer.module";
import { AskAiModule } from "./ask-ai/ask-ai.module";
import { HouseModule } from "./house/house.module";

import { SupportModule } from "./support/support.module";
@Module({
  imports: [
    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      // Load monorepo root .env regardless of cwd (dist/ vs src/). Later entries override earlier.
      envFilePath: [
        join(__dirname, "..", "..", "..", ".env"),
        join(__dirname, "..", "..", ".env"),
        ".env",
        ".env.local",
      ],
    }),

    // Scheduling for cron jobs
    ScheduleModule.forRoot(),

    // Core modules
    ErrorTrackingModule, // Global error tracking (Sentry)
    RateLimitModule, // API rate limiting
    CacheModule, // Redis caching layer
    ModelClientModule, // Single choke point for model calls + NF-A emission (P1)
    OrchestratorModule, // NestJS -> Python bridge (HTTP + RabbitMQ)
    DatabaseModule,
    AuthModule,

    // Feature modules
    DashboardModule, // Aggregated dashboard endpoint (API Bus pattern)
    AnalyticsModule, // Quantitative analytics engine (finance/stats/risk/forecast)
    SetupReminderModule, // DD-r108-57
    RecommendationDigestModule, // The recommendations digest sender: opted-in members, house clock, one send per period (ADR 0149 row 26)
    VendorPortalModule, // Public vendor catalogue pages (subdomain-resolved)
    SeoModule, // Sitemaps and the /v/:slug served head (ADR 0158)
    VendorIntelModule, // Vendor price scraping + multi-source comparison
    PriceIndexModule, // Public price-index register (posted lists / shelf prices), state-scoped (ADR 0117)
    CommodityModule, // Class-E index-series register: FAO + ONS d7bu, a context line, and one dark alert (ADR 0117; commodity-signals-plan.md phase 0)
    DistributorFeedModule, // Class-C distributor connections: read-only catalogue of what each portal actually publishes (ADR 0126)
    UxOptimizerModule, // Self-learning UX agent (observe → propose → gated ship → learn)
    AskAiModule, // Ask AI (FUTURES §8): ask → propose → confirm → execute
    PosHubModule, // MultiPOS ingestion hub (canonical checks → pos_checks)
    // Fake POS terminal. Its close() makes THIS server HMAC-sign a webhook into
    // PosHubModule, which trusts the signature and depletes stock — so an unguarded
    // simpos route is a confused deputy over real inventory. Dev/demo only.
    ...(process.env.NODE_ENV !== "production" ? [SimposModule] : []),
    LogsModule, // Correlated read-only timeline across POS / stock / docs / agents
    OneTapActionsModule, // One-tap actions with backend persistence
    ToastModule, // Toast POS API integration
    InventoryModule,
    ItemNutritionModule, // What a good is made of: nutrition + the 14 allergens
    InventoryLedgerModule, // Immutable inventory transaction ledger
    ProcurementModule,
    NotificationsModule,
    ReportsModule,
    EventsModule,
    ProvidersModule,
    PromotionsModule,
    WinesModule,
    StorageLocationsModule, // Storage locations and wine-to-location mappings
    CellarModule, // Which cellar registers a house carries (inferred → confirmed)
    BeveragesModule, // Read-only lists over public.beverages / public.cocktails
    RecipesModule, // A cocktail's versioned recipe over house items, and its cost per serve (ADR 0360)
    TasteModule, // How a good, cocktail or dish tastes: layered, append-only, fused on read
    CalendarModule, // Calendar with recurrence support
    CommunicationsModule, // Gmail, SMS, and scheduled communications
    ConversationsModule, // Procurement conversation history, threads, summaries
    SettingsModule, // Restaurant settings and feature flags
    PasskeysModule, // ADR 0222: passkey enrolment on /profile
    IntegrationsModule, // Third-party OAuth grants (Drive, Excel) + scope disclosure
    RetentionModule, // How long mirrored vendor mail is kept, and the sweep that deletes it
    ArchiveModule, // The house's own copy of that mail: its choice, its export, its counts (ADR 0118 D16)
    TextSendersModule, // The house's own WhatsApp/SMS sender + each person's consent (ADR 0121)
    OrganizationsModule, // Multi-tenant org hierarchy (branches, chains)
    AuthorityGrantsModule, // ADR 0112 F12 grants: an owner names who may send to vendors (ADR 0175 D10)
    McpConnectionsModule, // Model-context (MCP) servers declared per user + restaurant
    McpServerModule, // The INBOUND half: Mudavym answers MCP for a house-scoped key (ADR 0132)
    PaymentMethodsModule, // Payment instruments on file; create refuses with no provider
    BillingModule, // Stripe: SetupIntents, reconcile, signed webhook (ADR 0110)
    RestaurantsModule, // Per-restaurant membership (URA roster + invites)
    TeamModule, // Team ops: schedules, shifts, coverage, labor, certs, performance
    HouseAreasModule, // Areas, lead marks and Away dates (ADR 0218)
    FloorModule, // The floor: waiter's phone, manager's view, nudge scanner; dark behind floor_checker (ADR 0345)
    VendorCatalogueModule, // Admin-curated vendor catalogue with search/detail endpoints
    DistributorDiscoveryModule, // Territory-gated distributor map search (geo + portfolio facets)
    MenusModule, // Menu import (scan/CSV/manual) + onboarding progress
    UserPreferencesModule, // User preference storage (JSONB)
    RestaurantTemplatesModule, // Communication templates CRUD
    PushModule, // Expo push sender for the mobile app
    MobileModule, // Mobile decision feed, today-pulse, device registry, idempotency
    HouseModule, // The house shell's counter: one read, seven registers, each answering for itself (sketch 119 D)
    SupportModule, // "Stuck? Ask a person": a setup question mailed to a human (r111 onboarding-g4)

    // Real-time communication
    WebsocketModule,
  ],
  // The two health routes, registered at the root so they answer before any
  // feature module matters.
  //
  // `LivenessController` still has NO dependencies by design — see
  // liveness.controller.ts — so it cannot be the thing that breaks the boot it
  // exists to verify.
  //
  // `ReadinessController` deliberately does have one: `DatabaseService`, which
  // is what makes its 503 mean something. To be honest about the cost — a root
  // controller whose dependency cannot be resolved kills the whole boot,
  // liveness included, and putting it in a submodule would not change that (a
  // failing module import kills boot just the same). The dependency is the
  // narrowest available: `DatabaseModule` is `@Global()` and some forty other
  // modules already resolve `DatabaseService`, so this route cannot fail to
  // wire up without the rest of the app failing first. `check_gateway_boots.sh`
  // is what proves it on every PR.
  controllers: [LivenessController, ReadinessController],
  providers: [
    // Global guards
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
    {
      provide: APP_GUARD,
      useClass: TenantGuard,
    },
    // Global interceptors
    {
      provide: APP_INTERCEPTOR,
      useClass: SentryInterceptor,
    },
  ],
})
export class AppModule {}
