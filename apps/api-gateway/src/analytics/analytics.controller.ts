import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import {
  ApiTags,
  ApiOperation,
  ApiHeader,
  ApiParam,
  ApiQuery,
  ApiResponse,
} from "@nestjs/swagger";
import { AnalyticsService, SalesGate } from "./analytics.service";
import { policyFor } from "../ask-readings/reading-data-classes";
import { AdvancedAnalyticsService } from "./advanced-analytics.service";
import { RecommendationsService } from "./recommendations.service";
import {
  RecommendationActionsService,
  RecommendationStatus,
  ActRefused,
  RuleWideActForbidden,
  actorOf,
} from "./recommendation-actions.service";
import { insightRowTarget } from "./insights/item-state";
import {
  readerSees,
  registerReadable,
  withheldRegister,
} from "./report-registers-role";
import { TableAnalyticsService } from "./table-analytics.service";
import { GoalsService } from "./goals.service";
import { goalScenarioBook } from "./goal-scenarios";
import { GoalScenarioRequestsService } from "./goal-scenario-requests.service";
import { ConsultantsService } from "./consultants.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { ServiceKeyGuard } from "../auth/guards/service-key.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Public } from "../auth/decorators/public.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { InsightGeneratorService } from "./insights/insight-generator.service";
import { ColdStartMemo } from "./insights/cold-start-memo";
import { InsightSchedulerService } from "./insights/insight-scheduler.service";
import {
  annotatedCandidates,
  catalogCoverage,
} from "./insights/insight-implementations";
import { DataRequirement } from "./insights/insight-catalog";
import { DayExclusionsService } from "./insights/day-exclusions.service";
import {
  insightReadable,
  insightsForRole,
  lensHidden,
  seesFor,
  withheldLens,
} from "./role-reads";
import { Persona } from "./metric-registry";

/**
 * Analytics Controller — the quantitative API surface.
 *
 * Endpoints map onto the four engine lenses:
 *   • /metrics                  — the formula library (metric registry)
 *   • /financial/:id            — P&L & capital-efficiency (COGS%, GMROI, turnover)
 *   • /inventory-science/:id    — EOQ, safety stock, reorder, ABC-XYZ, stockout P
 *   • /risk/:id                 — HHI, Gini, VaR/CVaR, Sharpe, drawdown
 *   • /forecast/:id             — Holt-Winters demand projection
 */
/**
 * `horizon` reaches `new Array(horizon)` in the smoothers, so an unbounded
 * value is a resource-exhaustion vector, not just a silly input — CodeQL
 * flagged it as js/resource-exhaustion at forecasting.ts:49.
 *
 * Two failure modes, both closed here rather than in the engine, because the
 * boundary is where untrusted input should stop:
 *  - `?horizon=999999999` allocated a billion-element array.
 *  - `?horizon=abc` produced NaN. The previous `parseInt(...) ?? 14` did NOT
 *    catch that: `??` tests for null/undefined, and NaN is neither, so the NaN
 *    flowed through and `new Array(NaN)` yields an empty forecast reported as
 *    a successful one.
 *
 * Anything unparseable or out of range returns undefined so the service applies
 * its own default, rather than this silently substituting a number the caller
 * did not ask for.
 */
const MAX_FORECAST_HORIZON = 365;

/**
 * Whether this caller may read the till (ADR 0298 decision 9). ADR 0290 §5's
 * rule, as the dashboard calendar applies it: `withSales =
 * policyFor(role).sees.includes("sales")`, ADR 0145's ROLE_POLICY (owner and
 * manager see `sales`, staff do not; an unknown or missing role reads the
 * staff row). The role is re-read on every request from the person's access
 * row in the house the token names (`jwt.strategy.ts`), so a demotion closes
 * the gate on the next request; no route receives `admin` (OD-241). The route
 * stays open; the till's figures are withheld and named withheld.
 */
function salesGateFor(user?: { role?: string | null }): SalesGate {
  return { withSales: policyFor(user?.role).sees.includes("sales") };
}

/**
 * The till window as a reader without `sales` gets it: the route answers, every
 * figure is `null` and `salesWithheld` says why. `null`, never `0` or `[]`: an
 * empty series would read as "the house took nothing", and `posConnected:
 * false` as "no till", which are claims about the house, not about the reader.
 */
function withheldPosRevenue(restaurantId: string, days: number) {
  return {
    restaurantId,
    days,
    salesWithheld: true as const,
    from: null,
    to: null,
    timezone: null,
    zoneUnset: null,
    posConnected: null,
    revenue: null,
    checkCount: null,
    dailySeries: null,
    consumption: null,
  };
}

/** The basket as a reader without `sales` gets it: no pair and no count. */
function withheldBasket(restaurantId: string) {
  return {
    restaurantId,
    salesWithheld: true as const,
    transactionCount: null,
    pairs: null,
  };
}

/** The gate the goal routes hand on: the till's, and what the role may read of a goal. */
function goalGateFor(user?: { role?: string | null }): SalesGate {
  return { ...salesGateFor(user), goalSees: readerSees(user) };
}

function parseHorizon(raw?: string): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1 || n > MAX_FORECAST_HORIZON)
    return undefined;
  return n;
}

/**
 * A recommendation write that was not made (ADR 0191): 403 when the actor may
 * not make it, 400 when it is malformed. A refusal that carries a code — an
 * undo of someone else's act (round 4, `not_your_act`), or a change or clear
 * of someone else's note (round 5, `not_your_note`) — says it in the body
 * next to the sentence, so a page can word that one refusal as its own.
 */
function refusedAct(error: ActRefused): HttpException {
  const status = error.forbidden
    ? HttpStatus.FORBIDDEN
    : HttpStatus.BAD_REQUEST;
  if (!error.code) return new HttpException(error.message, status);
  return new HttpException(
    { statusCode: status, message: error.message, code: error.code },
    status,
  );
}

/**
 * A lens refusal the service already worded keeps its status and sentence: a
 * window that could not be read whole is a 503 (`WholeReadError`, ADR 0292)
 * and a role refusal a 403. Re-wrapping them as 500 turned the gateway's own
 * sentence into "Request failed with status code 500" on /reports (audit G11).
 * Anything else is still a 500.
 */
function lensFailure(error: any, fallback: string): HttpException {
  if (error instanceof HttpException) return error;
  return new HttpException(
    error?.message || fallback,
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

@ApiTags("analytics")
@Controller("analytics")
// Every route here is tenant-scoped and several cost money: POST /consult/:id
// reaches ConsultantsService -> api.anthropic.com. Without this guard the class
// was unauthenticated by omission (no @UseGuards, no @Public), so an anonymous
// caller could flip PUT /consultants/:id/toggle on and drive the paid model.
@UseGuards(JwtAuthGuard)
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly advanced: AdvancedAnalyticsService,
    private readonly recommendationsService: RecommendationsService,
    private readonly recommendationActions: RecommendationActionsService,
    private readonly tableAnalytics: TableAnalyticsService,
    private readonly goalsService: GoalsService,
    private readonly goalScenarioRequests: GoalScenarioRequestsService,
    private readonly consultantsService: ConsultantsService,
    private readonly insightGenerator: InsightGeneratorService,
    private readonly scheduler: InsightSchedulerService,
    private readonly dayExclusions: DayExclusionsService,
  ) {}

  @Get("metrics")
  @ApiOperation({
    summary: "List available analytics metrics (formula library)",
    description:
      "Returns the metric registry — every computable metric with its formula, theorem lineage, personas, and satisfied catalogue feature ids. Filterable by persona or domain.",
  })
  @ApiQuery({
    name: "persona",
    required: false,
    enum: [
      "manager",
      "trader",
      "private_equity",
      "economist",
      "statistician",
      "operations",
    ],
  })
  @ApiQuery({ name: "domain", required: false })
  @ApiResponse({ status: 200, description: "Metric registry" })
  getMetrics(
    @Query("persona") persona?: Persona,
    @Query("domain") domain?: string,
  ) {
    return this.analyticsService.getMetricCatalog({ persona, domain });
  }

  @Get("financial/:restaurantId")
  @ApiOperation({
    summary: "Financial & capital-efficiency summary",
    description:
      "COGS %, gross margin, prime cost, inventory turnover, DIO, GMROI, and dead-stock capital lock.",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  @ApiQuery({
    name: "labor",
    required: false,
    description: "Labor $ for prime-cost calc (optional)",
  })
  async getFinancial(
    @Param("restaurantId") restaurantId: string,
    @Query("labor") laborStr?: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    // Figures of record are the house's cost and margin: an owner's or a
    // manager's. Staff are answered before the cellar is read (r108).
    if (!registerReadable("financial", readerSees(user)))
      return withheldRegister("financial");
    try {
      const labor = laborStr ? parseFloat(laborStr) : 0;
      return await this.analyticsService.getFinancialSummary(
        restaurantId,
        Number.isFinite(labor) ? labor : 0,
        salesGateFor(user),
      );
    } catch (error) {
      throw lensFailure(error, "Failed to compute financial summary");
    }
  }

  @Get("inventory-science/:restaurantId")
  @ApiOperation({
    summary: "Inventory-science replenishment analytics",
    description:
      "Per-SKU EOQ, dynamic safety stock, reorder point, stockout probability, days-of-cover, and ABC-XYZ classification.",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  @ApiQuery({
    name: "serviceLevel",
    required: false,
    description: "Cycle service level 0-1 (default 0.95)",
  })
  @ApiQuery({
    name: "leadTimeDays",
    required: false,
    description: "Average vendor lead time in days (default 7)",
  })
  async getInventoryScience(
    @Param("restaurantId") restaurantId: string,
    @Query("serviceLevel") serviceLevelStr?: string,
    @Query("leadTimeDays") leadTimeStr?: string,
  ) {
    try {
      return await this.analyticsService.getInventoryScience(restaurantId, {
        serviceLevel: serviceLevelStr ? parseFloat(serviceLevelStr) : undefined,
        leadTimeDays: leadTimeStr ? parseFloat(leadTimeStr) : undefined,
      });
    } catch (error) {
      throw lensFailure(error, "Failed to compute inventory science");
    }
  }

  @Get("risk/:restaurantId")
  @ApiOperation({
    summary: "Risk & concentration profile",
    description:
      "Vendor concentration (HHI), revenue concentration (Gini), and demand risk (VaR/CVaR, Sharpe, Sortino, max drawdown).",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  async getRisk(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    try {
      return await this.analyticsService.getRiskProfile(
        restaurantId,
        salesGateFor(user),
      );
    } catch (error) {
      throw lensFailure(error, "Failed to compute risk profile");
    }
  }

  @Get("forecast/:restaurantId")
  @ApiOperation({
    summary: "Demand forecast",
    description:
      "Holt-Winters (weekly-seasonal) demand projection with Holt/SES fallback and backtest accuracy (MAE/RMSE/MAPE/MASE).",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  @ApiQuery({
    name: "masterWineId",
    required: false,
    description: "Forecast a single wine (omit for aggregate)",
  })
  @ApiQuery({
    name: "horizon",
    required: false,
    description: "Days to forecast (default 14)",
  })
  async getForecast(
    @Param("restaurantId") restaurantId: string,
    @Query("masterWineId") masterWineId?: string,
    @Query("horizon") horizonStr?: string,
  ) {
    try {
      return await this.analyticsService.getDemandForecast(restaurantId, {
        masterWineId,
        horizon: parseHorizon(horizonStr),
      });
    } catch (error) {
      throw lensFailure(error, "Failed to compute forecast");
    }
  }

  // ==========================================================================
  // Insights — stored feed, on-demand generation, catalog, prefs
  // ==========================================================================

  @Get("insight-catalog")
  @ApiOperation({
    summary: "Insight candidate-type catalog summary",
    description:
      "Total candidate types (dimension × measure × comparator) and per-category counts. Each type multiplies by live entities at runtime.",
  })
  getInsightCatalog() {
    return this.insightGenerator.getCatalogSummary();
  }

  @Get("insight-catalog/types")
  @ApiOperation({
    summary: "Full enumerated insight catalog (Browse All Types)",
    description:
      "Every dimension × measure × comparator candidate type with category, data requirements, and whether a generator implements it today. Pass restaurantId to also receive which requirements this restaurant satisfies. `coverage` is the honest split: computable now = implemented AND data available; the rest are blocked on data or not built yet (ADR 0020 — the catalogue is a roadmap, not a capability claim).",
  })
  @ApiQuery({ name: "restaurantId", required: false })
  async getInsightCatalogTypes(@Query("restaurantId") restaurantId?: string) {
    const catalog = this.insightGenerator.getCatalogTypes();
    // `implemented` per type + the coverage split are the only honest basis for
    // a "computable now" figure; data availability alone counted the roadmap.
    const candidates = annotatedCandidates();
    const unknown = {
      ...catalog,
      candidates,
      available: null,
      coverage: catalogCoverage(null),
    };
    if (!restaurantId) return unknown;
    try {
      const available =
        await this.insightGenerator.getAvailability(restaurantId);
      return {
        ...catalog,
        candidates,
        available,
        coverage: catalogCoverage(new Set<DataRequirement>(available)),
      };
    } catch {
      // Availability unknown — say so with nulls rather than guessing a count.
      return unknown;
    }
  }

  /**
   * Turn a catalogue type on or off for this house (founder, 2026-09-21 —
   * ADR 0191: the catalogue is actionable, not a read-only leaf).
   *
   * Writes the SAME `recommendation_actions` row the Reports insight panel
   * already writes for a raw insight (`insight:<candidate_key>`, NEW-434) —
   * no parallel store. Written at RULE SCOPE (the bare key, no `#subject#grain`
   * suffix), which `suppression.ts`'s `suppressingKeysFor` already treats as
   * "this rule, entirely": `InsightGeneratorService.generate()` filters every
   * live instance of this type against that key, everywhere it is read (this
   * feed, Reports, the contextual rails) — "off" here holds house-wide, not
   * just on this page.
   *
   * Owner/manager only: this is a standing house policy, so it is
   * role-gated and the actor is read from the JWT — never the body — per the
   * `goal-scenarios/requests` precedent in this controller: a
   * client-supplied actor id is an unverified claim. The feed's own
   * rule-scope dismiss and restore (`POST recommendations/:restaurantId/
   * action`) are now gated and audited too — the founder, 2026-09-21:
   * "owner/manager only and audited EVERYWHERE" (ADR 0191).
   *
   * Off is a rule-wide dismissal and carries a reason label like every
   * dismissal (`item-state.ts` DISMISS_REASONS); a missing label is a 400.
   *
   * Audited: every toggle files a `system_audit_log` row
   * (`RecommendationActionsService.setTypeEnabled`), and the receipt comes
   * back in the response so a lost audit row is visible, not silent.
   */
  @Put("insight-catalog/types/:restaurantId/:candidateKey/toggle")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Turn a catalogue type on or off for this house (owner/manager, audited)",
    description:
      "Body: { enabled: boolean, reason?: not_relevant|disagree }. 'Off' (reason required) suppresses every live instance of this type house-wide (feed, Reports, contextual rails) by writing recommendation_actions at rule scope — the same store and the same `insight:<candidate_key>` key NEW-434 already uses. 'On' restores it. The actor is the authenticated caller, not the body; each toggle files a system_audit_log row and returns its receipt as `audit`, and is kept in the append-only history (receipt `history`).",
  })
  async toggleCatalogType(
    @Param("restaurantId") restaurantId: string,
    @Param("candidateKey") candidateKey: string,
    @Body() body: { enabled?: boolean; reason?: string | null },
    @CurrentUser() user?: { userId?: string; role?: string },
  ) {
    const actor = typeof user?.userId === "string" ? user.userId : "";
    if (!actor)
      // An audited policy change with no one to name is refused BEFORE it is
      // written, never filed anonymously.
      throw new HttpException(
        "A signed-in user is required to change a type for the house",
        HttpStatus.UNAUTHORIZED,
      );
    try {
      if (typeof body?.enabled !== "boolean")
        throw new Error("enabled (boolean) is required");
      if (!candidateKey?.trim()) throw new Error("candidateKey is required");
      const { row, ruleKey, audit, history } =
        await this.recommendationActions.setTypeEnabled(
          restaurantId,
          candidateKey,
          body.enabled,
          actor,
          body.reason ?? null,
          // The house role the token names. `RolesGuard` above admits exactly
          // owner and manager (ADR 0164), so the service's own refusal of the
          // platform admin (round 4, answer 7) is a second line, not the first.
          actorOf(user).role,
        );
      return {
        candidateKey,
        ruleKey,
        enabled: body.enabled,
        updatedAt: row.updatedAt,
        audit,
        history,
      };
    } catch (error) {
      if (error instanceof ActRefused) throw refusedAct(error);
      throw new HttpException(
        error.message || "Failed to toggle the catalogue type",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("insights/:restaurantId")
  @ApiOperation({
    summary: "Plain-language insight feed",
    description:
      "Stored top insights (instant). Pass refresh=true to recompute now; categories=a,b to filter.",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  @ApiQuery({ name: "refresh", required: false })
  @ApiQuery({ name: "categories", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiQuery({
    name: "candidateKey",
    required: false,
    description:
      "One catalogue type (ADR 0191's 'open live items'): always computed live, filtered before the per-category cap, uncapped, never persisted.",
  })
  async getInsights(
    @Param("restaurantId") restaurantId: string,
    @Query("refresh") refresh?: string,
    @Query("categories") categoriesStr?: string,
    @Query("limit") limitStr?: string,
    @Query("candidateKey") candidateKey?: string,
    @CurrentUser() user?: { userId?: string; role?: string | null },
  ) {
    const sees = seesFor(user);
    // A forced compute of one type the caller may not read is not run: the
    // type is named by the caller, so its sentence would be theirs alone.
    if (candidateKey?.trim() && !insightReadable(candidateKey.trim(), sees))
      return { source: "withheld", insights: [], withheldForRole: 1 };
    try {
      const raw = await this.readInsights(
        restaurantId,
        refresh,
        categoriesStr,
        limitStr,
        candidateKey,
      );
      // Staff read the sentences of the classes they see (ADR 0348 decision
      // 3): never a named server's ranking, the till, a spend or a margin.
      const answer = Array.isArray((raw as { insights?: unknown }).insights)
        ? (() => {
            const held = insightsForRole(
              (raw as { insights: unknown[] }).insights,
              sees,
            );
            // Said only when something was withheld: a holder's answer is
            // the one it always was.
            return held.withheldForRole > 0
              ? {
                  ...raw,
                  insights: held.kept,
                  withheldForRole: held.withheldForRole,
                }
              : raw;
          })()
        : raw;
      return await this.forViewer(restaurantId, user, answer);
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to fetch insights",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * The person's own snoozes, applied where a named person is looking (ADR
   * 0191 round 3, answer 4: a staff snooze is "Only them"). Runs on this
   * route's answer after the house state has been applied, never inside the
   * generator: the stored cache, the digest and the MCP reader stay the
   * house's one truth. `personalSnoozesReadable: false` means what this
   * person snoozed for themselves could not be read, so some of it may be
   * showing — the page says so.
   */
  private async forViewer<T extends { insights?: unknown }>(
    restaurantId: string,
    user: { userId?: string } | undefined,
    answer: T,
  ): Promise<T & { hiddenForYou?: number; personalSnoozesReadable?: boolean }> {
    const list = (answer as { insights?: unknown }).insights;
    if (!Array.isArray(list)) return answer;
    const view = await this.recommendationActions.viewFor(
      restaurantId,
      actorOf(user).userId,
      list as unknown[],
      insightRowTarget,
    );
    return {
      ...answer,
      insights: view.kept,
      hiddenForYou: view.hiddenForYou,
      personalSnoozesReadable: view.personalSnoozesReadable,
    };
  }

  private async readInsights(
    restaurantId: string,
    refresh?: string,
    categoriesStr?: string,
    limitStr?: string,
    candidateKey?: string,
  ) {
    const categories = categoriesStr
      ? (categoriesStr.split(",").map((c) => c.trim()) as any)
      : undefined;
    if (candidateKey?.trim()) {
      // Live, never stored: a stored row carries no suppression key, so an
      // act on it could not be written at the instance's own scope.
      return await this.insightGenerator.generate(restaurantId, {
        categories,
        candidateKeys: [candidateKey.trim()],
        persist: false,
      });
    }
    if (refresh === "true") {
      // A refresh always computes. Its own clean "nothing to say" is then
      // what the next plain read carries, instead of a second compute of the
      // same nothing (r39 walk w6); any other answer is stored or retried.
      this.coldStart.clear(restaurantId);
      const fresh = await this.insightGenerator.generate(restaurantId, {
        categories,
        persist: true,
      });
      this.coldStart.hold(ColdStartMemo.keyOf(restaurantId, categories), fresh);
      return fresh;
    }
    const stored = await this.insightGenerator.readStored(restaurantId, {
      categories,
      limit: limitStr ? parseInt(limitStr, 10) : undefined,
    });
    // Stored rows go out through the same shared per-item state as a live
    // compute (ADR 0191): withheld counts and the readability flag travel
    // with them, and a cache whose every row is withheld is an answer, not
    // a cold start.
    if (stored.read > 0)
      return {
        source: "stored",
        insights: stored.rows,
        suppressed: stored.withheld.dismissed,
        withheld: stored.withheld,
        suppressionsReadable: stored.suppressionsReadable,
      };
    // cold start: compute live once and persist. A clean answer of nothing
    // is held a while, so a quiet house does not recompute on every load
    // (r36 reports gap 8, `cold-start-memo.ts`).
    return await this.coldStart.run(
      ColdStartMemo.keyOf(restaurantId, categories),
      () =>
        this.insightGenerator.generate(restaurantId, {
          categories,
          persist: true,
        }),
    );
  }

  /**
   * The held "nothing to say" answers of the cold start (r36 gap 8). Made on
   * first use rather than as a field initializer, so a controller built
   * without its constructor (`Object.create`, as some specs do) still has
   * one; Nest builds one controller, so production holds one memo either way.
   */
  private coldStartMemo?: ColdStartMemo<
    Awaited<ReturnType<InsightGeneratorService["generate"]>>
  >;
  private get coldStart(): ColdStartMemo<
    Awaited<ReturnType<InsightGeneratorService["generate"]>>
  > {
    return (this.coldStartMemo ??= new ColdStartMemo());
  }

  @Get("insight-prefs/:restaurantId")
  @ApiOperation({ summary: "Per-category insight refresh preferences" })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  async getInsightPrefs(@Param("restaurantId") restaurantId: string) {
    return this.scheduler.getPrefs(restaurantId);
  }

  @Put("insight-prefs/:restaurantId/:category")
  @ApiOperation({
    summary: "Set refresh cadence for an insight category",
    description:
      "Body: { cadence: hourly|daily|weekly|manual, hourOfDay?, enabled? }",
  })
  async setInsightPref(
    @Param("restaurantId") restaurantId: string,
    @Param("category") category: string,
    @Body() body: { cadence?: string; hourOfDay?: number; enabled?: boolean },
  ) {
    try {
      return await this.scheduler.setPref(restaurantId, category, body || {});
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to set preference",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // ==========================================================================
  // Tables / floor geometry / staff / basket
  // ==========================================================================

  @Get("tables/:restaurantId")
  @ApiOperation({ summary: "List floor tables (geometry facts)" })
  async listTables(@Param("restaurantId") restaurantId: string) {
    return this.tableAnalytics.listTables(restaurantId);
  }

  /**
   * Owner or manager only, as the PATCH below (ADR 0303 residual 12: it
   * carried only the class JwtAuthGuard, so any staff login of the house
   * could add or overwrite a table). No web or mobile code calls it yet.
   */
  @Post("tables/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Create/update a floor table",
    description:
      "Body: { label, seats, zone?, is_outdoor?, distance_to_kitchen_m?, distance_to_bar_m?, distance_to_pool_m?, x_pos?, y_pos? }. Upserts on (restaurant, label).",
  })
  async upsertTable(
    @Param("restaurantId") restaurantId: string,
    @Body() body: any,
  ) {
    try {
      return await this.tableAnalytics.upsertTable(restaurantId, body || {});
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to upsert table",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("venue/:restaurantId")
  @ApiOperation({
    summary: "Venue feature profile (pool, outside bar, outdoor...)",
  })
  async getVenue(@Param("restaurantId") restaurantId: string) {
    return this.tableAnalytics.getVenueProfile(restaurantId);
  }

  @Put("venue/:restaurantId")
  @ApiOperation({
    summary: "Set venue feature profile",
    description:
      "Body: { features: { has_pool: true, has_outside_bar: false, ... } }",
  })
  async setVenue(
    @Param("restaurantId") restaurantId: string,
    @Body() body: { features?: Record<string, unknown> },
  ) {
    try {
      return await this.tableAnalytics.setVenueProfile(
        restaurantId,
        body?.features ?? {},
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to set venue profile",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * Rename or hide one table the till has named (ADR 0303). Owner or manager
   * only (founder fork F1, 2026-10-04); RolesGuard is exact, so admin is not
   * admitted (ADR 0164). The class JwtAuthGuard pins :restaurantId to the
   * caller's house, and the service scopes every read and write to it.
   *
   * A hide, or a show, reaches the stored table insights at once (amendment
   * item 7). The live compute already leaves a hidden table out, but the
   * `tables` rows the 06:00 run stored (ADR 0191's cache) may name it, and
   * would otherwise stand until the category's next run. So the house's
   * stored `tables` rows go BEFORE the write (when they cannot go, nothing
   * is written: 503) and are recomputed after it in a `finally`, whether the
   * write was taken or refused, so the next read is answered from the cache
   * as before. On that path no stored row names the old state once the
   * PATCH has answered. Not serialized: a read that computes the category
   * between the drop and the write and persists after the recompute (a
   * cold-start GET, the sweep, a second toggle's own `refreshStored`)
   * stores rows naming the old state until the
   * next run; `analytics_insights` has no unique index (residual 5). A
   * rename touches no stored row: it does not change which tables are
   * ranked. A body refused by the service after the drop (a bad name beside
   * `hidden`, an unknown table) has cost one recompute: the rows are
   * recomputed from the house's current checks, not restored from the
   * dropped copy. When the fresh rows cannot be written, `refreshStored`
   * drops the stale ones (a read of the category computes live; a mixed
   * read goes without it until the next run), and when even that is refused
   * leaves them and logs an error (residual 4).
   */
  @Patch("tables/:restaurantId/:tableId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Rename or hide a table",
    description:
      "Body: { label?: string (1-60 characters), hidden?: boolean }. 400 on a bad body, 404 for a table that is not this house's, 409 when another table of the house already has the name. A hidden table still catches its checks, and they stay in takings; the room (table-performance), its export and hot-tables leave it out and count those checks, and every table insight leaves it out: with hidden in the body, the house's stored table insights are cleared before the write (503 and no change when they cannot be) and recomputed after it, so that, when the recompute writes, the next read does not name a table hidden just now, and names one shown again; when the fresh rows cannot be written, the stored table insights are left out until the next run (a read of the tables category alone computes it live), and when they cannot be cleared after that, the stale rows stand until the next run (ADR 0303 residual 4). Its checks stay in the servers' figures and in the waiter adjustment's table control (ADR 0303).",
  })
  async renameOrHideTable(
    @Param("restaurantId") restaurantId: string,
    @Param("tableId") tableId: string,
    @Body() body: { label?: unknown; hidden?: unknown },
  ) {
    const togglesHidden =
      !!body && typeof body === "object" && typeof body.hidden === "boolean";
    if (togglesHidden) {
      const gone = await this.insightGenerator.dropStored(restaurantId, [
        "tables",
      ]);
      if (!gone)
        throw new ServiceUnavailableException(
          "The table insights could not be cleared, so the table was left as it was. Try again.",
        );
    }
    try {
      return await this.tableAnalytics.renameOrHideTable(
        restaurantId,
        tableId,
        body,
      );
    } finally {
      // For a taken write and for a refused one alike: the rows went before
      // the write, so they are recomputed from the house's current checks
      // either way (amendment item 7).
      if (togglesHidden)
        await this.insightGenerator.refreshStored(restaurantId, ["tables"]);
    }
  }

  /**
   * Owner or manager only (the founder, 2026-10-30: a waiter sees no figures
   * for now). Each table's average check, revenue per seat and tip %. Until
   * 2026-10-31 it carried only the class JwtAuthGuard, so any staff login of
   * the house could read it; its export (`reports/exports`) was already owner
   * or manager only. RolesGuard is exact, so admin is not admitted (ADR 0164).
   * Pinned by `analytics-money-needs-a-manager.spec.ts`.
   */
  @Get("table-performance/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Per-table metrics + geometry correlations + learned driver weights",
    description:
      "Avg check, revenue/seat, wine attach, tip% per table; Pearson + seats-controlled partial correlations vs kitchen/bar/pool distance; ridge-learned attribute weights.",
  })
  @ApiQuery({ name: "sinceDays", required: false })
  async getTablePerformance(
    @Param("restaurantId") restaurantId: string,
    @Query("sinceDays") sinceDaysStr?: string,
  ) {
    return this.tableAnalytics.getTablePerformance(
      restaurantId,
      sinceDaysStr ? parseInt(sinceDaysStr, 10) : undefined,
    );
  }

  /**
   * Owner or manager only, as `table-performance` above: every server's
   * revenue, average check, tip % and peer rank, by name.
   */
  @Get("waiters/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Waiter performance — raw and table-adjusted",
    description:
      "Per-server revenue, avg check, wine attach, tip%; peer ranks; ridge fixed-effects 'adjusted plus-minus' controlling for table assignments.",
  })
  @ApiQuery({ name: "sinceDays", required: false })
  async getWaiters(
    @Param("restaurantId") restaurantId: string,
    @Query("sinceDays") sinceDaysStr?: string,
  ) {
    return this.tableAnalytics.getWaiterPerformance(
      restaurantId,
      sinceDaysStr ? parseInt(sinceDaysStr, 10) : undefined,
    );
  }

  @Get("basket/:restaurantId")
  @ApiOperation({
    summary: "Item-pair affinity (market basket)",
    description:
      "Support/confidence/lift/χ² for item pairs on the same check — wine-wine now, food-wine when POS items land.",
  })
  async getBasket(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    // Which items sell together is read off the till's checks, so it is a
    // sales figure (ADR 0298 decision 9): staff keep the route and are told it
    // is withheld; the checks are never read for them (ADR 0348 decision 3).
    if (!salesGateFor(user).withSales) return withheldBasket(restaurantId);
    return this.tableAnalytics.getBasketAffinity(restaurantId);
  }

  /**
   * Owner or manager only, as `table-performance` above: each open check's
   * spend so far and pace per minute, with its table and its server's name.
   */
  @Get("hot-tables/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Live table surge watchlist",
    description:
      "Open checks whose $/min pace is ≥2σ (robust) above that table's history — tables to focus on right now.",
  })
  async getHotTables(@Param("restaurantId") restaurantId: string) {
    return this.tableAnalytics.getHotTables(restaurantId);
  }

  // ==========================================================================
  // Goals — metric-linked, AI-assisted
  // ==========================================================================

  /**
   * The book of scenarios a house might set as a goal (ADR 0120).
   *
   *   *"we're going to create possible analytic scenarios a restaurant might
   *    set as a goal"*                            — the founder, 2026-09-04
   *
   * Deliberately NOT tenant-scoped, and the path says so: no `:restaurantId`
   * segment, no restaurant id read anywhere in `goalScenarioBook()`. It is a
   * catalogue of what a goal CAN be, with the operator benchmark for each and
   * the source that published it — never a reading of anyone's books, and never
   * a suggested target.
   *
   * Declared before `goals/:restaurantId` for readability only; Nest matches on
   * the literal path, and `goal-scenarios` cannot collide with `goals/…`.
   */
  @Get("goal-scenarios")
  @ApiOperation({
    summary: "The catalogue of goal scenarios a restaurant might set",
    description:
      "Static. No tenant data is read and no target is ever suggested — each scenario carries the operator benchmark RANGE with its source URL and date, plus one standing caveat that a range is a fact about the houses in that report and not about yours. A scenario the goals module cannot hold today says so, and names the measure it would need.",
  })
  getGoalScenarios() {
    return goalScenarioBook();
  }

  /**
   * A house asks for a scenario, in words (ADR 0120 Q4).
   *
   *   *"Not yet; request a scenario instead."*   — the founder, 2026-09-05
   *
   * The house may not author a scenario — the catalogue above stays one truth,
   * because each of its rows carries an operator source a reader can check.
   * This route stores the sentence and nothing else: no metric key is guessed
   * from it, no model reads it, and `GET goal-scenarios` does not join it.
   *
   * A plain authenticated write, deliberately not sealed: it moves no money and
   * sends nothing (ADR 0113). The actor is read from the token, never the body.
   */
  @Post("goal-scenarios/requests/:restaurantId")
  @ApiOperation({
    summary: "Ask Mudavym for a scenario the catalogue does not carry",
    description:
      "Body: { words }. Stores who asked, when, the words and the house. It does NOT create a scenario — the catalogue is Mudavym's, and a row on it must carry an operator source a reader can check. Refused with its reason when the words are empty, longer than 2000 characters, or the call carries no user.",
  })
  async requestGoalScenario(
    @Param("restaurantId") restaurantId: string,
    @Body() body: { words?: string },
    @CurrentUser() user?: { userId?: string },
  ) {
    try {
      return await this.goalScenarioRequests.record({
        restaurantId,
        words: typeof body?.words === "string" ? body.words : "",
        requestedBy: typeof user?.userId === "string" ? user.userId : null,
      });
    } catch (error) {
      throw new HttpException(
        error.message || "The request was not stored",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * Every house's requests — platform admin only (ADR 0099's ServiceKeyGuard,
   * the same pattern the both-arms experiment report uses).
   *
   * `@Public()` short-circuits the class's JWT check so that `ServiceKeyGuard`
   * — which FAILS CLOSED on an unset or empty `ADMIN_API_KEY` — is what
   * decides. It authenticates a machine, not a user, so this handler derives
   * neither a tenant nor a user from the request: the read is cross-tenant by
   * design, which is exactly why no user token may reach it.
   */
  @Get("goal-scenarios/requests")
  @Public()
  @UseGuards(ServiceKeyGuard)
  @ApiHeader({ name: "X-Admin-Key", required: true })
  @ApiQuery({ name: "limit", required: false })
  @ApiOperation({
    summary: "What houses have asked to be able to hold themselves to",
    description:
      "Newest first, across every house, with the house's name and the asker's. Words a person typed — never parsed into a metric, never shown to a model, never read into the catalogue. A read that fails is an error with its reason, never an empty list.",
  })
  async listGoalScenarioRequests(@Query("limit") limit?: string) {
    try {
      const parsed = Number.parseInt(limit ?? "", 10);
      return await this.goalScenarioRequests.listAll(
        Number.isFinite(parsed) ? parsed : undefined,
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to read the scenario requests",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get("goals/:restaurantId")
  @ApiOperation({
    summary: "List goals (status=active|all|achieved|missed|archived)",
  })
  @ApiQuery({ name: "status", required: false })
  async listGoals(
    @Param("restaurantId") restaurantId: string,
    @Query("status") status?: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    // The goal routes hand the token's gate on (ADR 0298 decision 9).
    return this.goalsService.listGoals(
      restaurantId,
      status || "active",
      goalGateFor(user),
    );
  }

  @Post("goals/:restaurantId")
  // Every write answers with the whole goal row (target, baseline = the till's
  // reading, current), so it is the same door as the withheld GETs: an owner's
  // or a manager's (RolesGuard is exact).
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Create a metric-linked goal",
    description:
      "Body: { name, metricKey (wine_revenue|bottles_sold|purchase_spend|checks|avg_check|wine_attach_rate), targetValue, deadline?, period?, direction?, sourceRuleKey? }. " +
      "`sourceRuleKey` records which recommendation the goal came from; it is validated against the rule catalogue and an unknown key is a 400, never a stored string nothing resolves. Absent means a person typed it.",
  })
  async createGoal(
    @Param("restaurantId") restaurantId: string,
    @Body() body: any,
    @CurrentUser() user?: { role?: string | null },
  ) {
    try {
      return await this.goalsService.createGoal(
        restaurantId,
        body || {},
        salesGateFor(user),
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to create goal",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("goals/:restaurantId/progress")
  @ApiOperation({
    summary: "Progress for every goal of one status, in one call",
    description:
      "listGoals alone cannot drive a progress bar: `current_value` is a stored column refreshed only when one goal's progress is opened, so a bar drawn off the list reads 0% for a goal that is half done. This recomputes each one. Capped at 6 goals and it reports the cap rather than applying it silently.",
  })
  @ApiQuery({ name: "status", required: false })
  async listGoalsWithProgress(
    @Param("restaurantId") restaurantId: string,
    @Query("status") status?: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    try {
      return await this.goalsService.listGoalsWithProgress(
        restaurantId,
        status || "active",
        goalGateFor(user),
      );
    } catch (error) {
      throw lensFailure(error, "Failed to compute goal progress");
    }
  }

  @Patch("goals/:restaurantId/:goalId")
  // Every write answers with the whole goal row (target, baseline = the till's
  // reading, current), so it is the same door as the withheld GETs: an owner's
  // or a manager's (RolesGuard is exact).
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Edit a goal (name, targetValue, deadline, direction, period)",
    description:
      "metricKey is deliberately not editable: baseline_value was measured against the old metric and every progress figure is computed against that baseline. Archive and set a new goal instead.",
  })
  async updateGoal(
    @Param("restaurantId") restaurantId: string,
    @Param("goalId") goalId: string,
    @Body() body: any,
    @CurrentUser() user?: { role?: string | null },
  ) {
    try {
      return await this.goalsService.updateGoal(
        restaurantId,
        goalId,
        body || {},
        salesGateFor(user),
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to update goal",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Post("goals/:restaurantId/:goalId/cutting-spec")
  // Every write answers with the whole goal row (target, baseline = the till's
  // reading, current), so it is the same door as the withheld GETs: an owner's
  // or a manager's (RolesGuard is exact).
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Ask the assistant which catalogued analysis shows this goal",
    description:
      "The model CONFIGURES the deterministic engine — it returns an analysis id, a drawing and a window, every one of them validated against a closed catalogue server-side (report-cuttings.ts). It never writes a figure, a sentence on a chart, or a new analysis. Without ANTHROPIC_API_KEY the route answers `available:false` with the reason and proposes nothing.",
  })
  async proposeGoalCuttingSpec(
    @Param("restaurantId") restaurantId: string,
    @Param("goalId") goalId: string,
    @CurrentUser() user?: { userId?: string },
  ) {
    try {
      return await this.goalsService.proposeCuttingSpec(
        restaurantId,
        goalId,
        // Metered as `context.asked_by` (ADR 0120). Read from the token, never
        // from the body: "who asked" is a fact about the session, and a
        // client-supplied one would be an assertion about someone else.
        typeof user?.userId === "string" ? user.userId : null,
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to propose a cutting",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("goals/:restaurantId/:goalId/progress")
  @ApiOperation({
    summary: "Goal progress with AI assistance",
    description:
      "Current value, pace vs linear schedule, Holt projection to deadline, and suggested actions pulled from the insight feed.",
  })
  async getGoalProgress(
    @Param("restaurantId") restaurantId: string,
    @Param("goalId") goalId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    try {
      return await this.goalsService.getGoalProgress(
        restaurantId,
        goalId,
        undefined,
        goalGateFor(user),
      );
    } catch (error) {
      throw lensFailure(error, "Failed to compute goal progress");
    }
  }

  @Put("goals/:restaurantId/:goalId/status")
  // Every write answers with the whole goal row (target, baseline = the till's
  // reading, current), so it is the same door as the withheld GETs: an owner's
  // or a manager's (RolesGuard is exact).
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Update goal status (active|achieved|missed|archived)",
  })
  async updateGoalStatus(
    @Param("restaurantId") restaurantId: string,
    @Param("goalId") goalId: string,
    @Body() body: { status?: string },
    @CurrentUser() user?: { role?: string | null },
  ) {
    try {
      return await this.goalsService.updateGoalStatus(
        restaurantId,
        goalId,
        body?.status || "",
        salesGateFor(user),
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to update goal",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // ==========================================================================
  // Consultant agents (toggle-gated LLM layer, default OFF)
  // ==========================================================================

  @Get("consultants/:restaurantId")
  @ApiOperation({ summary: "Consultant toggle state + available personas" })
  async getConsultants(@Param("restaurantId") restaurantId: string) {
    return {
      enabled: await this.consultantsService.isEnabled(restaurantId),
      personas: Object.keys(ConsultantsService.PERSONAS),
    };
  }

  @Put("consultants/:restaurantId/toggle")
  @ApiOperation({
    summary: "Enable/disable consultant agents",
    description: "Body: { enabled: boolean }. Default is disabled.",
  })
  async toggleConsultants(
    @Param("restaurantId") restaurantId: string,
    @Body() body: { enabled?: boolean },
  ) {
    return this.consultantsService.setEnabled(
      restaurantId,
      body?.enabled === true,
    );
  }

  @Post("consult/:restaurantId")
  @ApiOperation({
    summary: "Run a consultant persona over the analytics evidence pack",
    description:
      "Body: { persona: finance|economics|statistics|physics }. Returns weighted claims + simple resolutions, every claim citing evidence paths. Gated by the toggle (default off). Metered as the `consult` task class (ADR 0120 Q2) — the ledger names this call apart from `compose`.",
  })
  async consult(
    @Param("restaurantId") restaurantId: string,
    @Body() body: { persona?: string },
    @CurrentUser() user?: { userId?: string; role?: string | null },
  ) {
    try {
      return await this.consultantsService.consult(
        restaurantId,
        body?.persona || "finance",
        // Metered as `context.asked_by` (ADR 0120). Read from the token, never
        // from the body: "who asked" is a fact about the session, and a
        // client-supplied one would be an assertion about someone else.
        typeof user?.userId === "string" ? user.userId : null,
        salesGateFor(user),
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Consultant run failed",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // ==========================================================================
  // Advanced lenses + combination endpoints
  // ==========================================================================

  @Get("menu-engineering/:restaurantId")
  @ApiOperation({
    summary: "Menu engineering quadrants",
    description:
      "Stars / Plowhorses / Puzzles / Dogs from margin (unit_price − WAC) × velocity, with a concrete action per quadrant.",
  })
  async getMenuEngineering(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    const hidden = lensHidden("menuEngineering", seesFor(user));
    if (hidden.length) return withheldLens(restaurantId, hidden);
    return this.advanced.getMenuEngineering(restaurantId);
  }

  @Get("vendor-scorecard/:restaurantId")
  @ApiOperation({
    summary: "Vendor scorecard",
    description:
      "Per-vendor lead-time distribution (mean/median/p90/σ), on-time rate, unit-price trend, spend share + HHI.",
  })
  async getVendorScorecard(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    const hidden = lensHidden("vendorScorecard", seesFor(user));
    if (hidden.length) return withheldLens(restaurantId, hidden);
    return this.advanced.getVendorScorecard(restaurantId);
  }

  @Get("seasonality/:restaurantId")
  @ApiOperation({
    summary: "Seasonality profile",
    description:
      "Weekday demand profile, weekly seasonal factors (classical decomposition), 28-day trend, per-category best/worst days.",
  })
  async getSeasonality(@Param("restaurantId") restaurantId: string) {
    return this.advanced.getSeasonality(restaurantId);
  }

  @Get("cashflow/:restaurantId")
  @ApiOperation({
    summary: "Cashflow & spend pacing",
    description:
      "30-day purchasing spend vs prior, Holt 4-week projection, committed open-order exposure.",
  })
  async getCashflow(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    const hidden = lensHidden("cashflow", seesFor(user));
    if (hidden.length) return withheldLens(restaurantId, hidden);
    return this.advanced.getCashflow(restaurantId);
  }

  @Get("wine/:restaurantId/:masterWineId")
  @ApiOperation({
    summary: "Wine-360 (combination)",
    description:
      "One wine, every lens: demand profile, days of cover, stockout probability, reorder point, forecast, rank, margin.",
  })
  async getWine360(
    @Param("restaurantId") restaurantId: string,
    @Param("masterWineId") masterWineId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    const hidden = lensHidden("wine360", seesFor(user));
    if (hidden.length) return withheldLens(restaurantId, hidden);
    return this.advanced.getWine360(restaurantId, masterWineId);
  }

  // ==========================================================================
  // POS-backed sales revenue (OD-85)
  // ==========================================================================

  @Get("pos-revenue/:restaurantId")
  @ApiOperation({
    summary: "Sales revenue booked through the POS, over a day range",
    description:
      "Sum of non-voided `pos_checks.total` over the window, and, with `include=consumption`, the per-wine " +
      "bottle/glass breakdown for the same window (`consumption`; absent when not asked for). " +
      "`posConnected: false` means this restaurant has never had a POS check land — `revenue` and `checkCount` " +
      "are then `null`, NOT `0`, and every consumer must render an empty state rather than a figure. " +
      "Reuses the same query goal progress runs on, so the two can never disagree. " +
      "Days are the house's days (ADR 0296): each check is filed on the date its house's clock read when it closed, " +
      "else when it opened. A house with no time zone answers `zoneUnset: true` with `null` figures and `consumption: null`. " +
      "A reader whose role does not see sales (staff) gets `salesWithheld: true` with every figure `null` (ADR 0298 decision 9).",
  })
  @ApiQuery({
    name: "days",
    required: false,
    description: "Window length in days (1–365, default 30).",
  })
  @ApiQuery({
    name: "include",
    required: false,
    description:
      "`consumption` also reads the per-wine breakdown for the window. Not read otherwise: no page draws it.",
  })
  @ApiQuery({
    name: "compare",
    required: false,
    description:
      "`prior` also answers the same-length window just before this one, as `prior`. `year` answers this window " +
      "364 days earlier (the same weeks last year, weekday for weekday), as `prior`; over 364 days it answers " +
      "`priorRefused` instead. Any other value is ignored.",
  })
  @ApiResponse({ status: 200, description: "POS revenue window" })
  async getPosRevenue(
    @Param("restaurantId") restaurantId: string,
    @Query("days") days?: string,
    @Query("compare") compare?: string,
    @CurrentUser() user?: { role?: string | null },
    @Query("include") include?: string,
  ) {
    const parsed = Number.parseInt(days ?? "", 10);
    const span = Number.isFinite(parsed)
      ? Math.min(Math.max(parsed, 1), 365)
      : 30;
    // The till's takings are a sales figure (ADR 0298 decision 9). Staff keep
    // the route and are told the figures are withheld; neither the checks nor
    // the house's clock are read for them (ADR 0348 decision 3).
    if (!salesGateFor(user).withSales)
      return withheldPosRevenue(restaurantId, span);
    try {
      const mode =
        compare === "prior" || compare === "year" ? compare : undefined;
      const window = mode
        ? await this.goalsService.getPosRevenueWindow(restaurantId, span, mode)
        : await this.goalsService.getPosRevenueWindow(restaurantId, span);
      // The breakdown is a whole-window read of the consumption log (every
      // page of it, in sequence, after every page of the checks). No reader
      // of this route draws it: /reports' till reads the figures and the
      // daily series (rp-registers-trade.tsx `till.select`), /recommendations
      // reads the daily series, and the till export reads the window alone
      // (report-cutting-reader.service.ts). So it is read only when asked for
      // (r41 /reports audit gap 8). At the one live house's measured rate of
      // about 131 consumption lines a day, a 365-day till load no longer
      // waits on 48 consumption pages after its 22 check pages; a 30-day load
      // on 4 after 2. `undefined`, so the key is dropped from the JSON body
      // and the response type stays one shape for every caller.
      if (!wantsConsumption(include))
        return { ...window, consumption: undefined };
      // Skipped entirely when no POS is wired: there is nothing to break down,
      // and issuing the query anyway would only make "no POS" cost two round
      // trips to discover. Skipped too when the house has no zone: its days
      // cannot be filed (ADR 0296), so the breakdown is `null` — not known —
      // rather than an empty list that would read as "sold no wine".
      const { from, to, timezone } = window;
      const consumption = !window.posConnected
        ? []
        : !window.zoneUnset && from && to && timezone
          ? await this.analyticsService.getPosConsumptionBreakdown(
              restaurantId,
              from,
              to,
              timezone,
            )
          : null;
      return { ...window, consumption };
    } catch (error) {
      // Deliberately a 500 rather than an empty payload: "we could not load
      // this" and "you have no POS" are different sentences, and the UI shows
      // different things for each.
      throw lensFailure(error, "Failed to load POS revenue");
    }
  }

  @Get("overview/:restaurantId")
  @ApiOperation({
    summary: "Full overview (combination of all endpoints)",
    description:
      "Financial + risk + inventory + menu engineering + seasonality + cashflow + insights + goals in one parallel call (API-bus pattern).",
  })
  async getOverview(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user?: { role?: string | null },
  ) {
    const sees = seesFor(user);
    const overview = await this.advanced.getOverview(
      restaurantId,
      salesGateFor(user),
      sees,
    );
    // The overview carries the same registers by another door (r108, #2204).
    // The service already leaves them unread for such a role; this answers
    // them as their own routes do whatever the service returned, so the
    // route's guarantee does not rest on one caller remembering to pass
    // `sees`.
    const cashHidden = lensHidden("cashflow", sees);
    return {
      ...overview,
      financial: registerReadable("financial", readerSees(user))
        ? overview.financial
        : withheldRegister("financial"),
      cashflow: cashHidden.length ? { withheldForRole: cashHidden } : overview.cashflow,
    };
  }

  @Get("recommendations/:restaurantId")
  @ApiOperation({
    summary: "Actionable recommendations (active feed)",
    description:
      "Deterministic rule engine translating computed numbers into actions — each item carries the observation, the action, the rationale, the rule key, an urgency, and the manager's stored disposition (pinned/acted/feedback). Dismissed/snoozed/done cards are filtered out unless includeHidden=true.",
  })
  @ApiQuery({ name: "includeHidden", required: false })
  async getRecommendations(
    @Param("restaurantId") restaurantId: string,
    @Query("includeHidden") includeHidden?: string,
    @CurrentUser() user?: { userId?: string; role?: string },
  ) {
    try {
      return await this.recommendationsService.getRecommendations(
        restaurantId,
        {
          includeHidden: includeHidden === "true",
          withSales: salesGateFor(user).withSales,
          // Margin per wine is the house's cost by another door: staff get
          // neither the menu ranking (plowhorse, puzzle), the price advice nor
          // the lock review's off-target count (r108, r111, ADR 0348).
          withMargin: registerReadable("menu-engineering", readerSees(user)),
          // Likewise the capital locked in idle stock and the purchasing pace:
          // the financial and cashflow registers staff are refused by their
          // own routes (r111).
          withMoney: registerReadable("financial", readerSees(user)),
          withSpend: registerReadable("cashflow", readerSees(user)),
          // The insight-derived rules, the risk profile and the goals read
          // only what the role sees, as /insights does (r112 reports).
          sees: readerSees(user),
          // The person's own snoozes (ADR 0191 round 3) hide cards from them
          // alone; the digest calls this service with no viewer.
          viewerId: actorOf(user).userId,
        },
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to compute recommendations",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post("recommendations/:restaurantId/action")
  @ApiOperation({
    summary: "Set a recommendation's disposition (NEW-284…NEW-298)",
    description:
      "Body: { ruleKey, status?, reason?, snoozeUntil?, snoozeFor?, pinned?, acted?, feedback?, assignedTo?, assignedName?, snapshot? }. Upserts the state of one item so it survives recompute and holds on every surface (ADR 0191). A dismissal needs a reason label (not_relevant|disagree); 'already_handled' is recorded as done and 'not_now' as the caller's own snooze (round 3). A snooze needs a future snoozeUntil; snoozeFor 'me' hides the card from the caller alone, 'house' from everyone (owner/manager only — 403 otherwise); absent, a staff snooze is the caller's own. A RULE-WIDE dismiss or restore (a key with no subject and no period) is owner/manager only — 403 otherwise — and files a system_audit_log row whose receipt comes back as `audit`. Every house status write is kept in the append-only history (receipt `history`); `recordedAs` says what the write became. Round 4: a status write over someone else's act (dismissed, done, or snoozed for everyone) is theirs or an owner's/manager's to make — 403 with code `not_your_act` otherwise; the platform admin makes no house act (403). Round 5: a note (pinned, feedback, assignedTo/assignedName) is gated the same way — the platform admin is refused, staff change or clear only their own note, owners/managers any (403 with code `not_your_note` otherwise), and every note change files its own system_audit_log row (receipt `noteAudit`). Sketch 122 Q2 (2026-09-25): `acted: true` stamps acted_at and acted_by (\"Mark as briefed\"); `acted: false` is its Undo. Both are a note, gated like a pin: a first stamp is anyone's but the platform admin's, while re-stamping or taking back someone else's is staff-their-own, owners/managers any (403 `not_your_note` otherwise), and each is audited as a note change. The actor is the authenticated caller; a body `createdBy` is ignored.",
  })
  async setRecommendationAction(
    @Param("restaurantId") restaurantId: string,
    @Body()
    body: {
      ruleKey?: string;
      status?: RecommendationStatus;
      reason?: string | null;
      snoozeUntil?: string | null;
      snoozeFor?: string | null;
      pinned?: boolean;
      acted?: boolean;
      feedback?: "helpful" | "not_helpful" | null;
      assignedTo?: string | null;
      assignedName?: string | null;
      snapshot?: {
        observation?: string;
        recommendation?: string;
        category?: string;
        urgency?: string;
      };
    },
    @CurrentUser() user?: { userId?: string; role?: string },
  ) {
    try {
      if (!body?.ruleKey) throw new Error("ruleKey is required");
      const out = await this.recommendationActions.setActionAs(
        restaurantId,
        body.ruleKey,
        {
          status: body.status,
          reason: body.reason,
          snoozeUntil: body.snoozeUntil,
          snoozeFor: body.snoozeFor,
          pinned: body.pinned,
          acted: body.acted,
          feedback: body.feedback,
          assignedTo: body.assignedTo,
          assignedName: body.assignedName,
        },
        body.snapshot,
        actorOf(user),
      );
      // The row's own fields at the top level, as before, plus the audit
      // receipt when this was a rule-wide act (null otherwise), the history
      // receipt, what the write was recorded as, and — when it became the
      // caller's own snooze — that snooze instead of a house row.
      return {
        ...(out.row ?? { ruleKey: body.ruleKey }),
        audit: out.audit,
        history: out.history,
        noteAudit: out.noteAudit,
        recordedAs: out.recordedAs,
        personal: out.personal,
      };
    } catch (error) {
      if (error instanceof RuleWideActForbidden)
        throw new HttpException(error.message, HttpStatus.FORBIDDEN);
      if (error instanceof ActRefused) throw refusedAct(error);
      throw new HttpException(
        error.message || "Failed to set recommendation action",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Post("recommendations/:restaurantId/bulk-action")
  @ApiOperation({
    summary: "Bulk-set disposition on many cards (NEW-293)",
    description:
      "Body: { items: [{ ruleKey, snapshot? }], status?, reason?, snoozeUntil?, snoozeFor?, pinned? }. Same rules as the single write; a selection holding any rule-wide dismiss or restore, or a snooze for everyone, is refused whole (403) for anyone but an owner/manager, before anything is written; so is one holding someone else's act for staff (code `not_your_act`, round 4) or someone else's note (code `not_your_note`, round 5). Returns { updated, audit: { recorded, missed }, history: { recorded, missed }, noteAudit: { recorded, missed }, snoozedForYou }.",
  })
  async bulkRecommendationAction(
    @Param("restaurantId") restaurantId: string,
    @Body()
    body: {
      items?: Array<{
        ruleKey: string;
        snapshot?: {
          observation?: string;
          recommendation?: string;
          category?: string;
          urgency?: string;
        };
      }>;
      status?: RecommendationStatus;
      reason?: string | null;
      snoozeUntil?: string | null;
      snoozeFor?: string | null;
      pinned?: boolean;
    },
    @CurrentUser() user?: { userId?: string; role?: string },
  ) {
    try {
      const items = Array.isArray(body?.items) ? body.items : [];
      if (items.length === 0) throw new Error("items[] is required");
      return await this.recommendationActions.bulkSetActionAs(
        restaurantId,
        items,
        {
          status: body.status,
          reason: body.reason,
          snoozeUntil: body.snoozeUntil,
          snoozeFor: body.snoozeFor,
          pinned: body.pinned,
        },
        actorOf(user),
      );
    } catch (error) {
      if (error instanceof RuleWideActForbidden)
        throw new HttpException(error.message, HttpStatus.FORBIDDEN);
      if (error instanceof ActRefused) throw refusedAct(error);
      throw new HttpException(
        error.message || "Failed to bulk-set recommendation actions",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("recommendations/:restaurantId/actions")
  @ApiOperation({
    summary: "Cards in a given disposition (snoozed/dismissed/done tabs)",
    description:
      "Each item says `undoableByYou` for the caller (ADR 0191 round 4): whether they may return it to the book — owners and managers anyone's, staff only their own act as the history names it, the platform admin none; null when the history could not be read.",
  })
  @ApiQuery({ name: "status", required: false, example: "dismissed" })
  async listRecommendationActions(
    @Param("restaurantId") restaurantId: string,
    @Query("status") status?: string,
    @CurrentUser() user?: { userId?: string; role?: string },
  ) {
    try {
      const s = (status || "all") as RecommendationStatus | "all";
      return {
        items: await this.recommendationActions.listByStatus(
          restaurantId,
          s,
          actorOf(user),
        ),
      };
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to list recommendation actions",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get("recommendations/:restaurantId/snoozed-for-me")
  @ApiOperation({
    summary: "The caller's own snoozes still in force (ADR 0191 round 3)",
    description:
      "Cards the signed-in person snoozed for themselves alone — hidden from them, shown to everyone else. Never another person's: the user is read from the JWT. A failed read is a 500, never an empty list.",
  })
  async listSnoozedForMe(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user?: { userId?: string },
  ) {
    try {
      return {
        items: await this.recommendationActions.listForMe(
          restaurantId,
          actorOf(user).userId ?? "",
        ),
      };
    } catch (error) {
      if (error instanceof ActRefused)
        throw new HttpException(error.message, HttpStatus.FORBIDDEN);
      throw new HttpException(
        error.message || "Failed to read your snoozes",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post("recommendations/:restaurantId/snoozed-for-me/wake")
  @ApiOperation({
    summary: "End the caller's own snooze on one card now (ADR 0191 round 3)",
    description:
      "Body: { ruleKey }. Deletes the signed-in person's own snooze on that key; the card is back for them. Returns { woke } — false when there was none.",
  })
  async wakeForMe(
    @Param("restaurantId") restaurantId: string,
    @Body() body: { ruleKey?: string },
    @CurrentUser() user?: { userId?: string },
  ) {
    try {
      return await this.recommendationActions.wakeForMe(
        restaurantId,
        actorOf(user).userId ?? "",
        String(body?.ruleKey ?? ""),
      );
    } catch (error) {
      if (error instanceof ActRefused)
        throw new HttpException(error.message, HttpStatus.FORBIDDEN);
      throw new HttpException(
        error.message || "Failed to wake the card",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("recommendations/:restaurantId/history")
  @ApiOperation({ summary: "Acted/dismissed/completed history (NEW-302)" })
  async recommendationHistory(@Param("restaurantId") restaurantId: string) {
    try {
      return {
        items: await this.recommendationActions.listHistory(restaurantId),
      };
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to load recommendation history",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // ---- Days the engine must not count (the exclusion store) ---------------
  //
  // The second half of "if the person says dismiss, it should be avoided at
  // all costs": a dismissal silences an ENTRY, an exclusion removes a DAY from
  // the arithmetic underneath every entry. A closure that dragged the Wednesday
  // average down is not answered by hiding the sentence — the average is still
  // wrong. Stored separately from `recommendation_actions` on purpose: one is
  // what a manager did with a card, the other is what the analysis may look at.
  //
  // Ruling a day out and counting it again are an owner's or a manager's
  // (OPS-04, 2026-10-07; ADR 0317). Two readers count with a struck day:
  // (a) every baseline the insight generator builds (`InsightGeneratorService`)
  // leaves it out; (b) the calendar's forecast/actual pairing does not pair it
  // on its trading, so a struck day with no weather observation writes no row
  // to `prediction_outcomes` (`calendar/day-record.service.ts` `keepPairs`).
  // Sales are owners' and managers' (ADR 0145's `sales` class, ADR 0290 §5).
  // Both writes carry `RolesGuard`
  // with `@Roles("owner", "manager")`,
  // the pattern the insight-catalog toggle and the table rename above use:
  // the role is the one on the caller's access row in the token's house, and
  // RolesGuard is exact, so admin is not admitted (ADR 0164). The read stays
  // open, so staff still see which days are struck.

  @Get("exclusions/:restaurantId")
  @ApiOperation({
    summary: "Business dates excluded from the analytics baselines",
    description:
      "Closures, buyouts and outages the manager has ruled out. `readable:false` means the store could not be read AT ALL — which is not the same as an empty list, and the caller must not present its numbers as clean.",
  })
  async listDayExclusions(@Param("restaurantId") restaurantId: string) {
    return this.dayExclusions.list(restaurantId);
  }

  @Post("exclusions/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Exclude a business date from the insight baselines (owner/manager)",
    description:
      "Body: { businessDate: 'YYYY-MM-DD', reason? }. Owner or manager of this house only; anyone else is 403. created_by is the signed-in caller; a body `createdBy` is ignored.",
  })
  async excludeDay(
    @Param("restaurantId") restaurantId: string,
    @Body()
    body: { businessDate?: string; reason?: string | null; createdBy?: string },
    @CurrentUser() user?: { userId?: string; role?: string },
  ) {
    try {
      if (!body?.businessDate) throw new Error("businessDate is required");
      return await this.dayExclusions.exclude(
        restaurantId,
        body.businessDate,
        body.reason ?? null,
        // Who ruled the day out is the person on the token, never a body
        // field: the rule the page's card acts already follow (ADR 0191).
        actorOf(user).userId,
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to exclude the day",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Delete("exclusions/:restaurantId/:businessDate")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Put an excluded business date back in the analysis (owner/manager)",
    description: "Owner or manager of this house only; anyone else is 403.",
  })
  async includeDay(
    @Param("restaurantId") restaurantId: string,
    @Param("businessDate") businessDate: string,
  ) {
    try {
      await this.dayExclusions.include(restaurantId, businessDate);
      return { restored: businessDate };
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to restore the day",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("recommendations/:restaurantId/digest")
  @ApiOperation({
    summary: "Daily recommendation digest preferences (NEW-303)",
  })
  async getRecommendationDigest(@Param("restaurantId") restaurantId: string) {
    return this.recommendationActions.getDigestPref(restaurantId);
  }

  @Put("recommendations/:restaurantId/digest")
  @ApiOperation({
    summary: "Set daily recommendation digest preferences (NEW-303)",
    description:
      "Body: { digestEnabled?, digestHour?, digestMinUrgency?, recipientEmail? }. Persists the house's toggle, hour and urgency floor. The sender (analytics/digest, ADR 0149 row 26; off unless DIGEST_SEND_ENABLED) mails only members who asked for it via /recommendations/digest/subscription; recipientEmail is stored and never mailed.",
  })
  async setRecommendationDigest(
    @Param("restaurantId") restaurantId: string,
    @Body()
    body: {
      digestEnabled?: boolean;
      digestHour?: number;
      digestMinUrgency?: string;
      recipientEmail?: string | null;
    },
  ) {
    try {
      return await this.recommendationActions.setDigestPref(
        restaurantId,
        body || {},
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to set digest preferences",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // ==========================================================================
  // HEALTH
  // ==========================================================================

  @Get("health")
  @ApiOperation({ summary: "Analytics service health check" })
  healthCheck() {
    return {
      status: "healthy",
      service: "analytics",
      timestamp: new Date().toISOString(),
    };
  }
}

/**
 * Whether `GET /analytics/pos-revenue` was asked for its per-wine breakdown:
 * `include=consumption`, alone or in a comma list. Anything else is not asking.
 */
export function wantsConsumption(include: string | undefined): boolean {
  return (include ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .includes("consumption");
}
