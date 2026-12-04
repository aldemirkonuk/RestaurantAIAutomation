import { Module, forwardRef } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { NotificationsService } from "./notifications.service";
import { LowStockAlertsService } from "./low-stock-alerts.service";
import { NotificationsController } from "./notifications.controller";
import { WebsocketModule } from "../websocket/websocket.module";
import { CommunicationsModule } from "../communications/communications.module";
import { DatabaseModule } from "../database/database.module";
import { PushModule } from "../push/push.module";
import { AuthModule } from "../auth/auth.module";
import { AnalyticsModule } from "../analytics/analytics.module";
import { VendorIntelModule } from "../vendor-intel/vendor-intel.module";
import { UxOptimizerModule } from "../ux-optimizer/ux-optimizer.module";
import { ProducerLedgerService } from "./producers/producer-ledger.service";
import { GoalReachedProducer } from "./producers/goal-reached.producer";
import { CeilingHeldProducer } from "./producers/ceiling-held.producer";
import { DeliveryRecordedProducer } from "./producers/delivery-recorded.producer";
import { InvoiceConfirmedProducer } from "./producers/invoice-confirmed.producer";
import { PriceMovedProducer } from "./producers/price-moved.producer";
import { SaleRecordProducer } from "./producers/sale-record.producer";
import { MarketPriceProducer } from "./producers/market-price.producer";
import { GrantSuspendedProducer } from "./producers/grant-suspended.producer";
import { AddedToolProducer } from "./producers/added-tool.producer";
import { ExperimentEndedProducer } from "./producers/experiment-ended.producer";
import { MailGrantAbsentProducer } from "./producers/mail-grant-absent.producer";
import { MenuDueProducer } from "./producers/menu-due.producer";
import { MailWaitingProducer } from "./producers/mail-waiting.producer";
import { NotificationProducersService } from "./producers/notification-producers.service";
import { AreaRoutingModule } from "../areas/area-routing.module";

@Module({
  imports: [
    AuthModule,
    ConfigModule,
    WebsocketModule,
    forwardRef(() => CommunicationsModule),
    DatabaseModule,
    PushModule,
    // The goal-reached producer asks `GoalsService.getGoalProgress` for the
    // number rather than re-summing the metric, and the sale-record producer
    // asks `getPosRevenueWindow` whether a POS is wired at all. forwardRef for
    // the same reason CalendarModule uses one: AuthModule already imports
    // CommunicationsModule and this module imports both, so a plain import here
    // sits on a cycle. `scripts/check_gateway_boots.sh` is what proves it
    // resolves — tsc and jest cannot see a Nest injector.
    forwardRef(() => AnalyticsModule),
    // The market-price producer calls `VendorComparisonService
    // .belowTrailingAverage` — the SAME read `GET /vendor-intel/below-average`
    // serves the page's market box — rather than repeating its arithmetic, so
    // the box and the book cannot disagree about the same bottle.
    forwardRef(() => VendorIntelModule),
    // The experiment-ended producer asks `UxOptimizerService.adminExperimentReport`
    // for both arms' figures — the SAME method `GET /ux/experiments/:key/both-arms`
    // serves — rather than repeating the arithmetic, so the notice and the route
    // cannot disagree about the same experiment. A plain import, not a forwardRef:
    // UxOptimizerModule imports Database, Config and Auth, none of which import
    // this module, so it sits on no cycle. `check_gateway_boots.sh` is what proves
    // that, since tsc and jest cannot see a Nest injector.
    UxOptimizerModule,
    // ADR 0218: the funnel routes a broadcast by area label and Away. Database
    // only, so it joins no cycle.
    AreaRoutingModule,
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    LowStockAlertsService,
    // The producers (p4 fourth pass). The ledger is the only thing that writes;
    // the six below only decide what happened.
    ProducerLedgerService,
    GoalReachedProducer,
    CeilingHeldProducer,
    DeliveryRecordedProducer,
    InvoiceConfirmedProducer,
    PriceMovedProducer,
    SaleRecordProducer,
    MarketPriceProducer,
    GrantSuspendedProducer,
    AddedToolProducer,
    ExperimentEndedProducer,
    MailGrantAbsentProducer,
    MenuDueProducer,
    MailWaitingProducer,
    NotificationProducersService,
  ],
  exports: [
    NotificationsService,
    LowStockAlertsService,
    NotificationProducersService,
  ],
})
export class NotificationsModule {}
