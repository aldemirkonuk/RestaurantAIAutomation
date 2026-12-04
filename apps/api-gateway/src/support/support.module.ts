import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CommunicationsModule } from "../communications/communications.module";
import { SupportController } from "./support.controller";
import { SupportService } from "./support.service";

/**
 * Setup questions to a person (r111 onboarding-g4). Only AppModule imports
 * it, so it adds no edge to an existing ring. AuthModule supplies what
 * JwtAuthGuard injects; DatabaseModule is global.
 */
@Module({
  imports: [AuthModule, CommunicationsModule],
  controllers: [SupportController],
  providers: [SupportService],
})
export class SupportModule {}
