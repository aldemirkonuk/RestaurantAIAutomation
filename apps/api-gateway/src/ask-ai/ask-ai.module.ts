import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DatabaseModule } from "../database/database.module";
import { AuthModule } from "../auth/auth.module";
import { ProcurementModule } from "../procurement/procurement.module";
import { SealModule } from "../common/seal/seal.module";
import { AskAiController } from "./ask-ai.controller";
import { AskAiService } from "./ask-ai.service";
import { ReadingsModule } from "../ask-readings/readings.module";
import { BoundAskController } from "./bound-ask.controller";
import { BoundAskService } from "./bound-ask.service";
import { AnalyticsModule } from "../analytics/analytics.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { TeamModule } from "../team/team.module";
import { AskRouteController } from "./capabilities/ask-route.controller";
import { FiguresService } from "./capabilities/figures.service";

/**
 * AuthModule is required, not optional: AskAiController is guarded by
 * JwtAuthGuard, and a guard resolves in the context of the module declaring the
 * controller. Omitting it aborts application startup — the failure LogsModule
 * and one-tap-actions both hit earlier in this milestone, and the one
 * `scripts/check_gateway_boots.sh` exists to catch.
 *
 * ProcurementModule supplies the executors. Ask AI depends on procurement and
 * procurement knows nothing about Ask AI, which keeps the dependency acyclic —
 * Nest fails circular forwardRefs by injecting undefined at runtime rather than
 * erroring at build time.
 *
 * ModelClientModule is @Global, so ModelClientService and NfVerdictService need
 * no import line.
 */
@Module({
  // SealModule supplies the seal a proposal is applied with from the house
  // counter (sketch 119 D). Not circular: SealModule imports only Database.
  // ReadingsModule + BoundAsk* are the ADR 0145 /ask Readings lane (#430).
  imports: [
    DatabaseModule,
    ConfigModule,
    AuthModule,
    ProcurementModule,
    SealModule,
    ReadingsModule,
    // The services whose numbers the assistant reads out; none imports Ask AI.
    AnalyticsModule,
    NotificationsModule,
    TeamModule,
  ],
  controllers: [AskAiController, BoundAskController, AskRouteController],
  providers: [AskAiService, BoundAskService, FiguresService],
  exports: [AskAiService],
})
export class AskAiModule {}
