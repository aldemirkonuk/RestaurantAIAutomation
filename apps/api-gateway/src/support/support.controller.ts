import { Body, Controller, Get, HttpCode, Post, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { AllowUnverified } from "../auth/decorators/allow-unverified.decorator";
import { AllowsNoHouse } from "../common/tenant/allows-no-house.decorator";
import { SetupQuestionDto } from "./setup-question.dto";
import { SupportService, type Asker } from "./support.service";

/**
 * "Stuck? Ask a person" (r111 onboarding-g4). Open to an unverified person
 * (the line sits on /verify-email) and to one with no house yet (/get-started).
 */
@ApiTags("support")
@Controller("support")
@UseGuards(JwtAuthGuard)
@AllowUnverified()
@AllowsNoHouse()
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get("setup-question")
  @ApiOperation({ summary: "Whether a setup question can reach a person (404 = hide the line)" })
  available(): { available: true } {
    this.support.assertAvailable();
    return { available: true };
  }

  @Post("setup-question")
  @HttpCode(202)
  @ApiOperation({ summary: "Mail a setup question to a person" })
  @ApiResponse({ status: 404, description: "No support inbox configured" })
  @ApiResponse({ status: 429, description: "Three questions this hour (reason: too_many)" })
  ask(@CurrentUser() user: Asker, @Body() dto: SetupQuestionDto): Promise<{ sentTo: string }> {
    return this.support.ask(
      {
        userId: user.userId,
        email: user.email,
        emailVerified: user.emailVerified === true,
        role: user.role ?? null,
        restaurantId: user.restaurantId ?? null,
      },
      dto,
    );
  }
}
