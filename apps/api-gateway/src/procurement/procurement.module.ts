import { Module, forwardRef } from "@nestjs/common";
import { ProcurementController } from "./procurement.controller";
import { ProcurementService } from "./procurement.service";
import { RecurringOrdersService } from "./recurring-orders.service";
import { RecurringOrdersController } from "./recurring-orders.controller";
// Recurrence ON THE ORDER (founder, 2026-09-05; ADR 0125's addendum). Distinct
// from `RecurringOrdersService` above, which owns the `recurring_orders`
// TEMPLATE table: a template repeats four facts, an order repeats the whole
// agreement. Registered here rather than left as a class Nest cannot construct —
// slice 1 of ADR 0104 D12 shipped exactly that mistake, and the first route to
// inject one would have failed at boot with a DI error CI cannot see.
import { OrderRecurrenceService } from "./order-recurrence.service";
import { OrderRecurrenceController } from "./order-recurrence.controller";
import { DatabaseModule } from "../database/database.module";
import { AuthModule } from "../auth/auth.module";
import { EventsModule } from "../events/events.module";
import { InventoryLedgerModule } from "../inventory-ledger/inventory-ledger.module";
import { OrchestratorModule } from "../common/orchestrator/orchestrator.module";
import {
  PlatformOperatorGuard,
  PlatformOperatorService,
} from "../common/orchestrator/platform-operator.service";
import { CommunicationsModule } from "../communications/communications.module";
import { WebsocketModule } from "../websocket/websocket.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { DocumentsController } from "./documents/documents.controller";
import { BillsExportController } from "./documents/bills-export.controller";
import { CostPeriodsController } from "./documents/cost-periods.controller";
import { DocumentIntakeService } from "./documents/document-intake.service";
import { MemberForwardIntakeService } from "./documents/member-forward-intake.service";
import { LinePartsController } from "./documents/line-parts.controller";
import { PaperSplitController } from "./documents/paper-split.controller";
import { ReadAgainController } from "./documents/read-again.controller";
import { PaperSplitService } from "./documents/paper-split.service";
import { LinePartsService } from "./documents/line-parts.service";
import { DocumentExtractorService } from "./documents/document-extractor.service";
import { ReceivingController } from "./receiving.controller";
import { ReceivingService } from "./receiving.service";
import { CreditsController } from "./documents/credits.controller";
import { ArrivalAsksController } from "./arrival-asks.controller";
import { ArrivalAsksService } from "./arrival-asks.service";
import { SettingsModule } from "../settings/settings.module";
import { OrganizationsModule } from "../organizations/organizations.module";
// The seal on an order (founder, 2026-09-04). Not circular: SealModule imports
// DatabaseModule and nothing else.
import { SealModule } from "../common/seal/seal.module";
// Who may send to a vendor (ADR 0175 D10; founder, 2026-09-21). Not circular:
// VendorSendAuthorityModule imports DatabaseModule and nothing else.
import { VendorSendAuthorityModule } from "../organizations/vendor-send-authority.module";
import { DeliveriesController } from "./deliveries.controller";
import { CanonicalDocumentService } from "./canonical/canonical-document.service";
import { LineMappingService } from "./canonical/line-mapping.service";
import { VendorResolutionService } from "./vendor-identity/vendor-resolution.service";
import { DeliverySpineService } from "./canonical/delivery-spine.service";
import { DocumentCorrectionService } from "./canonical/document-correction.service";
// The 832 catalogue half of the document door (ADR 0126, batch 56). Not
// circular: DistributorFeedModule imports Database, Config, Auth and
// Organizations, and nothing in that graph imports procurement — so no
// forwardRef, and Nest resolves it at build time rather than injecting
// `undefined` at runtime.
import { DistributorFeedModule } from "../distributor-feed/distributor-feed.module";
import { DeliveryService } from "./canonical/delivery.service";
import { DeliveryStockService } from "./canonical/delivery-stock.service";
import { DeliveryClockService } from "./canonical/delivery-clock.service";
// r113 (DD-r111-34): the paper's drink preview. Not circular: RecipesModule
// imports Database and Auth only.
import { RecipesModule } from "../recipes/recipes.module";

/**
 * `SettingsModule` and `OrganizationsModule` are the approval gate's two halves
 * (ADR 0116). `ApprovalThresholdsService` supplies the house's rules and
 * `OrganizationsService.resolveRestaurantRole` supplies the actor's rank, and
 * `ProcurementService.approveOrder` refuses the seal when the two disagree.
 *
 * Neither import is circular: `SettingsModule` imports Database, Auth,
 * SettingsAudit and VendorTerms; `OrganizationsModule` imports Database and
 * Auth. Nothing in either graph imports procurement, so no `forwardRef` is
 * needed and Nest resolves both at build time rather than injecting `undefined`
 * at runtime — which is the failure mode a `forwardRef` on a real cycle would
 * have produced, and which a gate must never suffer silently.
 */
@Module({
  imports: [
    DatabaseModule,
    RecipesModule,
    AuthModule,
    EventsModule,
    InventoryLedgerModule,
    OrchestratorModule,
    CommunicationsModule,
    WebsocketModule,
    SettingsModule,
    OrganizationsModule,
    SealModule,
    VendorSendAuthorityModule,
    DistributorFeedModule,
    forwardRef(() => NotificationsModule),
  ],
  controllers: [
    ProcurementController,
    RecurringOrdersController,
    OrderRecurrenceController,
    // r114 invoices-g1: bills for the books; before DocumentsController so
    // export/* is never read as a paper id.
    BillsExportController,
    DocumentsController,
    // r111 invoices-r111-g5: a mixed-case line split into its goods.
    LinePartsController,
    PaperSplitController,
    ReadAgainController,
    ReceivingController,
    CreditsController,
    // r111 invoices-r111-g1: the owner closes a month (#2761).
    CostPeriodsController,
    DeliveriesController,
    // ADR 0207 round 3 — "Did it arrive?" and the Incomplete orders register.
    ArrivalAsksController,
  ],
  providers: [
    ProcurementService,
    ArrivalAsksService,
    RecurringOrdersService,
    OrderRecurrenceService,
    DocumentIntakeService,
    // onboarding-r110-g1: a house lead's forwarded invoice reaches intake.
    MemberForwardIntakeService,
    LinePartsService,
    PaperSplitService,
    DocumentExtractorService,
    ReceivingService,
    // ADR 0104 D12 slice 2. Slice 1 shipped these unregistered — the class
    // existed and Nest could not construct it, so the first route to inject one
    // would have failed at boot with a DI error CI cannot see.
    CanonicalDocumentService,
    LineMappingService,
    VendorResolutionService,
    DeliverySpineService,
    // ADR 0104 D12 slice 3 — the correction door. Registered here for the same
    // reason slice 1's two classes had to be: an unregistered provider is a DI
    // failure at boot that CI cannot see.
    DocumentCorrectionService,
    // ADR 0104 D12 slice 3 stop 2 — the delivery's doors and the durable clock
    // ladder of ADR 0103 D9/A10. Registered here, like the two above, because
    // an unregistered provider is a DI failure at boot that CI cannot see.
    DeliveryService,
    DeliveryStockService,
    DeliveryClockService,
    // The operator gate on `clocks/run` and `execute-check` (2026-09-29): both
    // run every house's scheduled work. OrchestratorModule provides these but
    // does not export them; like AnalyticsModule, this module provides its own
    // (they need only DatabaseService), rather than widening that module.
    PlatformOperatorService,
    PlatformOperatorGuard,
  ],
  // Exported for callers that already depend on procurement. The inbound-email
  // path deliberately does NOT call it directly — ProcurementModule imports
  // OrchestratorModule, so that would need a circular forwardRef, and Nest fails
  // those by injecting undefined at runtime rather than erroring at build time.
  // The email channel runs as a sweep inside DocumentIntakeService instead.
  // ReceivingService is exported for the house counter (house/house.module.ts),
  // which reads the unverified-delivery register through it rather than
  // repeating the query — one register, one reader.
  exports: [
    ProcurementService,
    RecurringOrdersService,
    DocumentIntakeService,
    ReceivingService,
  ],
})
export class ProcurementModule {}
