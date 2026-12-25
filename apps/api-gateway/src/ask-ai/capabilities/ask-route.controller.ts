import { Body, Controller, Get, HttpCode, Logger, Post, Query, Req, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { AuthedRateLimit, AuthedRateLimitGuard } from "../../common/rate-limit/authed-rate-limit.guard";
import { FigureAskDto, RouteAskDto } from "../dto/bound-ask.dto";
import { capabilitiesFor } from "./capability-catalogue";
import { FiguresService } from "./figures.service";
import { matchRequest, suggestionsFor } from "./request-matcher";

type AskRequest = { user: { userId: string; restaurantId: string; role: string | null } };

/**
 * The part of the assistant that needs no model: what it can do, which of
 * those a request asks for, and the figures it reads out of other services.
 * The house and the role come from the token, never from the body.
 */
@Controller("ask")
@UseGuards(JwtAuthGuard, AuthedRateLimitGuard, RolesGuard)
export class AskRouteController {
  private readonly logger = new Logger(AskRouteController.name);
  constructor(private readonly figures: FiguresService) {}

  @Get("capabilities")
  capabilities(@Req() req: AskRequest, @Query("page") page?: string) {
    return {
      capabilities: capabilitiesFor(req.user.role).map((c) => ({ id: c.id, kind: c.kind, title: c.title, about: c.about, example: c.example })),
      suggestions: suggestionsFor(typeof page === "string" ? page.slice(0, 200) : undefined, req.user.role),
    };
  }

  @Post("route")
  @HttpCode(200)
  @AuthedRateLimit({ limit: 60, windowSeconds: 60, scope: "user", bucket: "mudavym-ask-route" })
  route(@Req() req: AskRequest, @Body() body: RouteAskDto) {
    const today = body.today ?? new Date().toISOString().slice(0, 10);
    const decision = matchRequest({ text: body.text, role: req.user.role, today, page: body.page });
    // The words stay out of the log; how often it had to ask back is what tells us where it is weak.
    if (decision.kind === "ask_back" || decision.kind === "unknown") this.logger.log(`request not matched: ${decision.kind}`);
    return decision;
  }

  @Post("figures")
  @HttpCode(200)
  @AuthedRateLimit(
    { limit: 30, windowSeconds: 60, scope: "user", bucket: "mudavym-ask-figures" },
    { limit: 600, windowSeconds: 3600, scope: "restaurant", bucket: "mudavym-ask-figures" },
  )
  figure(@Req() req: AskRequest, @Body() body: FigureAskDto) {
    return this.figures.answer(req.user, body.capability, body.params);
  }
}
