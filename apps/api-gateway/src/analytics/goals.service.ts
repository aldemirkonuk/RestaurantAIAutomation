import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DatabaseService } from "../database/database.service";
import { AnalyticsService, SalesGate } from "./analytics.service";
import * as E from "./engine";
import { InsightGeneratorService } from "./insights/insight-generator.service";
import { ORDER_SPEND_STATUSES } from "../procurement/order-status";
import { WholeReadError, readWholeWindow } from "../common/read-whole-window";
import { checkSizes, type PosCheckSizes } from "./pos-check-sizes";
import {
  HOUSE_ZONE_UNSET,
  HOUSE_ZONE_UNSET_PACE,
  houseDayBounds,
  houseDayOf,
  houseSlotOf,
  houseToday,
  readHouseZone,
  shiftHouseDay,
  type HouseZone,
} from "../common/house-day";
import { goalReadingWithheldFor, isSalesGatedGoal } from "./sales-gated-goals";
import { goalsForRole } from "./report-registers-role";
import {
  figureOrNull,
  goalSchedule,
  goalShape,
  presentStoredReading,
  scoreGoal,
} from "./goal-score";
import {
  UncountedConsumptionError,
  UnitsLabel,
  bottlesOf,
  unitsLabel,
} from "./consumption-units";
import { UncostedOrdersError, orderCostOrNull } from "./order-cost";
import { LEVEL_NO_START_PACE, UnpricedChecksError } from "./check-average";
import {
  ModelClientService,
  NfEventRef,
} from "../common/model-client/model-client.service";
import { NfVerdictService } from "../common/model-client/nf-verdict.service";
import {
  SCHEMA_BASIS,
  cuttingSpecVerdict,
} from "./goal-cutting-verdict";
import {
  resolveModel,
  routingContext,
} from "../common/model-client/model-routing";
import {
  catalogueForPrompt,
  checkCuttingSpec,
  type CuttingSpec,
  type SpecRejection,
} from "./report-cuttings";

/**
 * GoalsService — metric-linked goals with AI assistance.
 *
 * A goal = a measure key + target + deadline. Progress is computed from the
 * same data the analytics engine reads, pace is compared to the linear
 * schedule, the deadline outcome is projected with Holt's trend method, and
 * "what to do about it" is pulled from the stored insight feed (relevant
 * categories), so the assistance is grounded in this restaurant's own math.
 *
 * Supported metric keys: wine_revenue, bottles_sold, purchase_spend, checks,
 * avg_check, wine_attach_rate, and — since 2026-09-04 (ADR 0120) —
 * days_of_inventory, the first of the twelve gaps the scenario catalogue named.
 *
 * `pos_revenue` is computed by the same query but is deliberately NOT in
 * SUPPORTED_METRICS: it exists for `getPosRevenueWindow` (OD-85), and offering
 * it as a goal target is a separate product decision nobody has made.
 */
@Injectable()
export class GoalsService {
  private readonly logger = new Logger(GoalsService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly insightGenerator: InsightGeneratorService,
    // Both @Global providers (ModelClientModule, ConfigModule), so neither
    // needs an import line in AnalyticsModule — the same call DatabaseModule
    // already made. Only `proposeCuttingSpec` uses them.
    private readonly configService: ConfigService,
    private readonly modelClient: ModelClientService,
    // OD-59 / ADR 0029 P3.0: this call grades its own output. Without it the
    // task type recorded `call_level_v0` alone — "HTTP 200, not truncated" —
    // which says nothing about whether the assistant named an analysis this
    // sheet actually carries.
    private readonly nfVerdicts: NfVerdictService,
    /**
     * Only `days_of_inventory` uses this, and it reads ONE published field
     * (`daysInventoryOutstanding`) rather than re-deriving the ratio. Two
     * implementations of "how many days of stock" is how `/reports` and a goal
     * end up disagreeing about the same cellar.
     *
     * No cycle: `AnalyticsService`'s constructor takes `DatabaseService` alone
     * (analytics.service.ts), so it does not reach back here.
     */
    private readonly analyticsService: AnalyticsService,
  ) {}

  static readonly SUPPORTED_METRICS: Record<
    string,
    {
      label: string;
      unit: "currency" | "units" | "count" | "percent" | "days";
      insightCategories: string[];
    }
  > = {
    wine_revenue: {
      label: "Wine revenue",
      unit: "currency",
      insightCategories: ["sales", "efficiency"],
    },
    bottles_sold: {
      label: "Bottles sold",
      unit: "units",
      insightCategories: ["sales", "basket"],
    },
    purchase_spend: {
      label: "Purchasing spend",
      unit: "currency",
      insightCategories: ["purchasing", "risk"],
    },
    checks: {
      label: "Checks served",
      unit: "count",
      insightCategories: ["sales", "tables"],
    },
    avg_check: {
      label: "Average check",
      unit: "currency",
      insightCategories: ["efficiency", "staff", "basket"],
    },
    wine_attach_rate: {
      label: "Wine attach rate",
      unit: "percent",
      insightCategories: ["efficiency", "basket", "staff"],
    },
    /**
     * Days of stock on hand — the seventh, added 2026-09-04 (ADR 0120).
     *
     * The founder's answer to "which of the twelve gaps first": this one, and
     * it was chosen because it was already computed. `/analytics/financial/:rid`
     * has published `daysInventoryOutstanding` all along
     * (`analytics.service.ts:444-451`); the only thing missing was an entry
     * here, so the goals desk could hold a house to it.
     *
     * It is UNLIKE the other six in a way that matters downstream: they are
     * cumulative sums over a window, and this is a STOCK LEVEL read at an
     * instant. There is no daily series, so no Holt projection is drawn — the
     * same shape `avg_check` and `wine_attach_rate` already have, and the page
     * already says "there is not enough history to project the deadline".
     *
     * Insight categories are `purchasing` and `risk`: what moves days-of-stock
     * is what you buy and how much capital you leave sitting, which is the same
     * pair `purchase_spend` reads. `sales` is deliberately absent — selling
     * faster does move it, but the levers the feed would hand back under that
     * category are about revenue, and this goal is about the cellar.
     */
    days_of_inventory: {
      label: "Days of stock",
      unit: "days",
      insightCategories: ["purchasing", "risk"],
    },
  };

  // ==========================================================================
  // CRUD
  // ==========================================================================

  /**
   * The goal rows a caller without sales may read (ADR 0298 decision 9).
   *
   * A days-of-stock goal is scored from the till, so `getGoalProgress` refuses
   * it without sales. Its STORED `current_value` and `baseline_value` are the
   * same ratio, written when an owner or manager last read it, and the row
   * went back to staff unchanged on every route that returns a goal: the
   * refusal's number, read beside it (cost-math walk 2026-11-11: staff saw
   * `current_value` 312.07 under "cannot be read here"). With cellar at cost
   * on the stock routes, days of stock gives the cost of what sold. So both
   * are withheld (null) for such a caller; the target and the dates are the
   * house's own setting and stay.
   *
   * ADR 0348 item 3 widened it from days of stock to every goal whose reading
   * is money, the till or what was paid to suppliers
   * (`goalReadingWithheldFor`): a revenue, spend, checks, average-check or
   * attach-rate goal reached staff with its stored reading (walk r33 R-F4).
   * A bottles-sold goal is a volume and is answered as before. The goal
   * producers still skip only `isSalesGatedGoal`; they read as a sales holder.
   */
  static withholdTillGoalValues<T extends Record<string, any> | null>(
    row: T,
    gate: SalesGate = {},
  ): T {
    if (!row || gate.withSales === true) return row;
    if (goalReadingWithheldFor(row.metric_key, gate).length === 0) return row;
    return { ...row, current_value: null, baseline_value: null };
  }

  /**
   * A goal's progress for a caller its reading is withheld from (ADR 0348
   * item 3, the withhold shape: the route stays, the figures do not). The
   * name, the metric, the target, the direction and the dates are the
   * house's own setting and stay; the title a person typed often carries the
   * target anyway, so hiding the target too would hide nothing. The reading
   * and everything scored from it (progress, pace, projection) are null, and
   * `withheldForRole` names the classes, so the page says the reading is
   * written for owners and managers rather than "could not be scored".
   * Nothing is read for such a caller and nothing is recorded: the refusal is
   * about the caller, not the goal. The levers (stored insights) are not sent
   * either; they are sentences about the same money.
   */
  static withheldProgress(
    goal: Record<string, any>,
    withheldForRole: string[],
    gate: SalesGate = {},
  ) {
    const spec = GoalsService.SUPPORTED_METRICS[goal.metric_key];
    return {
      goal: GoalsService.presentGoalRow(goal, gate),
      metricLabel: spec?.label ?? goal.metric_key,
      unit: spec?.unit ?? "count",
      current: null,
      target: figureOrNull(goal.target_value),
      progressPct: null,
      met: null,
      expectedByNow: null,
      onTrack: null,
      daysLeft: null,
      paceUnread: null,
      projectedAtDeadline: null,
      projectionHitsTarget: null,
      units: null,
      suggestedActions: [],
      withheldForRole,
      generatedAt: new Date().toISOString(),
    };
  }

  /** `goal-score.ts` `presentStoredReading`, where the insight feed reads it too. */
  static presentStoredReading<T extends Record<string, any> | null>(row: T): T {
    return presentStoredReading(row);
  }

  /** Both rules a stored row goes out under: the refusal, then the sales gate. */
  static presentGoalRow<T extends Record<string, any> | null>(
    row: T,
    gate: SalesGate = {},
  ): T {
    return GoalsService.withholdTillGoalValues(
      GoalsService.presentStoredReading(row),
      gate,
    );
  }

  /**
   * Store what the latest live reading found. Scoped to the house as well as
   * the id. A failed write is logged and never fails the read: the reader
   * still gets the live answer, and the stored row stays as it was.
   */
  private async recordReading(
    restaurantId: string,
    goalId: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    try {
      const { error } = await this.dbService
        .getClient()
        .from("analytics_goals")
        .update(patch)
        .eq("restaurant_id", restaurantId)
        .eq("id", goalId);
      if (error)
        this.logger.warn(`goal reading not stored for ${goalId}: ${error.message}`);
    } catch (err: any) {
      this.logger.warn(`goal reading not stored for ${goalId}: ${err?.message ?? err}`);
    }
  }

  /**
   * `gate` is the caller's sales gate (ADR 0298 decision 9). Without sales a
   * days-of-stock goal's stored values are withheld
   * (`withholdTillGoalValues`); every other row is answered as before.
   */
  async listGoals(
    restaurantId: string,
    status = "active",
    gate: SalesGate = {},
  ) {
    const q = this.dbService
      .getClient()
      .from("analytics_goals")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: false });
    const { data, error } =
      status === "all" ? await q : await q.eq("status", status);
    if (error) throw new Error(error.message);
    // Each goal carries its metric's unit (r28 gap 6), so the bench and its
    // export print a baseline as money, a percent or days rather than a bare
    // number. The bench used to read the overview's `activeGoals`, which
    // carried it; since it reads this list (audit G9) the list must. A key
    // outside the catalogue says no unit (null) instead of borrowing one.
    const rows = (data || []).map((g: any) => ({
      ...GoalsService.presentGoalRow(g, gate),
      unit: GoalsService.SUPPORTED_METRICS[g?.metric_key]?.unit ?? null,
    }));
    // A role that may not read a goal's metric (`goalSees`, the caller's
    // ROLE_POLICY row, set on every role-facing route) is handed the goal's
    // id and the fact that it is withheld, never its name, target or reading:
    // a name can carry an amount (r108, #2204). `listGoalsWithProgress` and
    // the recommendations feed (#2837) count and drop these stubs. A caller
    // with only a sales gate (the producers, the exports) is answered by
    // `presentGoalRow` above, as before. Restored at the B1 train: the
    // integ union kept the stub's readers and dropped this writer.
    if (!gate.goalSees) return rows;
    const { readable, withheld } = goalsForRole(rows, gate.goalSees);
    return withheld.length === 0 ? rows : [...readable, ...withheld];
  }

  /**
   * The recommendation rules a goal may name as its source
   * (`analytics_goals.source_rule_key`, migration `20260903161000`).
   *
   * These are the `rule("…")` keys evaluated in `recommendations.service.ts`.
   * The list is duplicated here rather than imported because
   * `RecommendationsService` depends on this service — importing back would
   * close a cycle — and because the catalogue is the CONTRACT for a stored
   * string: a rule that is renamed must break this list loudly, not silently
   * orphan every goal that named the old key.
   *
   * `goal_behind_<uuid>` is generated per goal at read time, so it is matched
   * by shape rather than listed.
   */
  static readonly RECOMMENDATION_RULE_KEYS: readonly string[] = [
    "sales_below_weekday_baseline",
    "weekly_demand_slide",
    "stockout_imminent",
    "dead_stock_capital",
    "plowhorse_repricing",
    "puzzle_activation",
    "vendor_concentration",
    "revenue_concentration",
    "weekday_gap",
    "spend_acceleration",
    "staff_spread",
    "pairing_promotion",
    // ADR 0193 (2026-09-21): price advice toward the house's target margin.
    "margin_target_unset",
    "margin_to_target",
    "margin_advice_blind",
    // ADR 0193 round 2: glass advice waits for the house's pour size.
    "pour_size_unconfirmed",
    // ADR 0193 round 3: locked prices worth a look.
    "price_locks_to_review",
  ];

  private static readonly GOAL_BEHIND_KEY =
    /^goal_behind_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

  /** True only for a key the engine actually evaluates. */
  static isRecommendationRuleKey(key: string): boolean {
    return (
      GoalsService.RECOMMENDATION_RULE_KEYS.includes(key) ||
      GoalsService.GOAL_BEHIND_KEY.test(key)
    );
  }

  /**
   * A percent measure is scored as a 0-1 share (`wine_attach_rate`: the share
   * of checks that carry a wine), so a target above 1 is more than the whole.
   * The goals form sent "50" as typed and the goal then read "5000.0%" (r31
   * walk w3, F1); the form now sends 0.5, and the writer refuses the rest.
   */
  static percentTargetRefusal(metricKey: string, target: number): string | null {
    if (GoalsService.SUPPORTED_METRICS[metricKey]?.unit !== "percent") return null;
    return target > 1
      ? `A ${GoalsService.SUPPORTED_METRICS[metricKey].label.toLowerCase()} target is a share of the whole, from 0 to 1: 50% is 0.5, and ${target} is more than the whole.`
      : null;
  }

  async createGoal(
    restaurantId: string,
    input: {
      name: string;
      metricKey: string;
      targetValue: number;
      deadline?: string;
      period?: string;
      direction?: "at_least" | "at_most";
      createdBy?: string;
      /**
       * The recommendation this goal came from, or absent when a person typed
       * it. Validated against the catalogue above — an unknown key is refused
       * with words rather than stored as a string nothing can resolve.
       */
      sourceRuleKey?: string | null;
    },
    gate: SalesGate = {},
  ) {
    if (!GoalsService.SUPPORTED_METRICS[input.metricKey]) {
      throw new Error(
        `Unsupported metric '${input.metricKey}'. Supported: ${Object.keys(GoalsService.SUPPORTED_METRICS).join(", ")}`,
      );
    }
    if (!(Number(input.targetValue) > 0))
      throw new Error("targetValue must be > 0");
    const overWhole = GoalsService.percentTargetRefusal(input.metricKey, Number(input.targetValue));
    if (overWhole) throw new Error(overWhole);
    const sourceRuleKey =
      input.sourceRuleKey === undefined || input.sourceRuleKey === null
        ? null
        : String(input.sourceRuleKey);
    if (
      sourceRuleKey !== null &&
      !GoalsService.isRecommendationRuleKey(sourceRuleKey)
    ) {
      throw new Error(
        `Unknown recommendation rule '${sourceRuleKey}'. A goal's source must be a rule the engine evaluates: ${GoalsService.RECOMMENDATION_RULE_KEYS.join(", ")}, or goal_behind_<goal id>.`,
      );
    }
    // The baseline window opens on the house's own date (ADR 0296). With no
    // zone, a windowed metric refuses with the zone sentence rather than
    // writing a baseline measured on UTC days.
    const house = await readHouseZone(this.dbService.getClient(), restaurantId);
    // A purchases goal is a running total from its first day: the scorer
    // never reads its baseline (goal-score.ts), and the baseline window is
    // the period before the goal existed. An uncosted order there stores the
    // goal unread with the reason; the first live reading scores it. Every
    // other refusal still refuses here.
    let baseline: number | null;
    let baselineUnread: string | null = null;
    try {
      baseline = await this.computeMetric(
        restaurantId,
        input.metricKey,
        house.zone ? this.periodStart(input.period, house.zone) : null,
        house.zone,
        gate,
      );
    } catch (err) {
      // Likewise an average check with no priced check behind it: not known,
      // stored unread with why, never a baseline of 0 (r113 reports-2).
      if (!(err instanceof UncostedOrdersError) && !(err instanceof UnpricedChecksError)) throw err;
      baseline = null;
      baselineUnread = err.message;
    }
    const { data, error } = await this.dbService
      .getClient()
      .from("analytics_goals")
      .insert({
        restaurant_id: restaurantId,
        name: input.name?.trim() || "Untitled goal",
        metric_key: input.metricKey,
        target_value: input.targetValue,
        baseline_value: baseline,
        current_value: baseline,
        // Why the reading at creation was refused, so no reader of the stored
        // row takes the null for $0 (`presentStoredReading`).
        current_unread: baselineUnread,
        // The baseline is a live reading too, taken now.
        current_read_at: new Date().toISOString(),
        direction: input.direction ?? "at_least",
        period: input.period ?? "custom",
        deadline: input.deadline ?? null,
        created_by: input.createdBy ?? null,
        source_rule_key: sourceRuleKey,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    // The baseline is stored for the house, and goes back to the caller under
    // the same rules as every other route that returns a goal: a staff login
    // that sets a revenue goal is not answered the house's revenue (ADR 0348
    // item 3, "POST goals ... a baseline revenue, spend or average check").
    return GoalsService.presentGoalRow(data, gate);
  }

  async updateGoalStatus(
    restaurantId: string,
    goalId: string,
    status: string,
    gate: SalesGate = {},
  ) {
    const allowed = ["active", "achieved", "missed", "archived"];
    if (!allowed.includes(status)) throw new Error("Invalid status");
    const { data, error } = await this.dbService
      .getClient()
      .from("analytics_goals")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("restaurant_id", restaurantId)
      .eq("id", goalId)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return GoalsService.presentGoalRow(data, gate);
  }

  /**
   * Edit a goal in place — the founder's *"they will have access to edit change
   * as they like"*.
   *
   * `metric_key` is deliberately NOT editable. `baseline_value` was measured
   * against the old metric at creation, and every progress figure, the pace
   * line and the Holt projection are computed against that baseline; swapping
   * the metric under it would leave a goal whose "we started at" is a reading
   * of a different quantity. Archive it and set a new one — the UI says so.
   *
   * A field the caller did not send is not written. A patch of `{}` therefore
   * touches nothing but `updated_at`, which is the honest outcome of "the user
   * opened the form and pressed save without changing anything".
   */
  async updateGoal(
    restaurantId: string,
    goalId: string,
    input: {
      name?: string;
      targetValue?: number;
      deadline?: string | null;
      direction?: "at_least" | "at_most";
      period?: string;
    },
    gate: SalesGate = {},
  ) {
    const patch: Record<string, unknown> = {};

    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) throw new Error("A goal needs a name");
      patch.name = name.slice(0, 160);
    }
    if (input.targetValue !== undefined) {
      const target = Number(input.targetValue);
      if (!(target > 0)) throw new Error("targetValue must be > 0");
      if (target > 1) {
        // Only a target above the whole needs the goal's measure: read it then.
        const { data: kept, error: keptError } = await this.dbService
          .getClient()
          .from("analytics_goals")
          .select("metric_key")
          .eq("restaurant_id", restaurantId)
          .eq("id", goalId)
          .maybeSingle();
        if (keptError) throw new Error(keptError.message);
        const overWhole = kept ? GoalsService.percentTargetRefusal(String(kept.metric_key), target) : null;
        if (overWhole) throw new Error(overWhole);
      }
      patch.target_value = target;
    }
    if (input.deadline !== undefined) {
      if (input.deadline === null || input.deadline === "") {
        patch.deadline = null;
      } else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.deadline))) {
        throw new Error("deadline must be YYYY-MM-DD");
      } else {
        patch.deadline = input.deadline;
      }
    }
    if (input.direction !== undefined) {
      if (input.direction !== "at_least" && input.direction !== "at_most")
        throw new Error("direction must be at_least or at_most");
      patch.direction = input.direction;
    }
    if (input.period !== undefined) {
      const allowed = ["day", "week", "month", "quarter", "custom"];
      if (!allowed.includes(String(input.period)))
        throw new Error(`period must be one of ${allowed.join(", ")}`);
      patch.period = input.period;
    }
    if ((input as Record<string, unknown>).metricKey !== undefined)
      throw new Error(
        "A goal's metric cannot be changed after it is set — its baseline was measured against the old one. Archive this goal and set a new one.",
      );

    patch.updated_at = new Date().toISOString();

    const { data, error } = await this.dbService
      .getClient()
      .from("analytics_goals")
      .update(patch)
      .eq("restaurant_id", restaurantId)
      .eq("id", goalId)
      .select()
      // `.single()` here answered a missing goal with PostgREST's own
      // "Cannot coerce the result to a single JSON object" — measured with
      // curl on 2026-09-03. That is a sentence about our query, handed to a
      // manager as though it were about their goal. `maybeSingle` lets the
      // absence be named as an absence.
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data)
      throw new Error("No goal with that id belongs to this restaurant.");
    return GoalsService.presentGoalRow(data, gate);
  }

  // ==========================================================================
  // Progress + AI assistance
  // ==========================================================================

  /**
   * Progress for every goal of one status, in one call.
   *
   * `listGoals` alone cannot drive a progress bar honestly: `current_value` is
   * a STORED column, written at creation as the baseline and only refreshed
   * when someone opens that one goal's progress (`getGoalProgress`, :359). A
   * bar drawn off the list would therefore read "0% of the way there" for a
   * goal that is in fact half done — an absence reported as a measurement,
   * which is the fault ADR 0020 exists to stop.
   *
   * Capped at `MAX_PROGRESS_GOALS`, and the cap is REPORTED rather than
   * silently applied: a house with more goals than that must see that the list
   * it is looking at is partial.
   */
  async listGoalsWithProgress(
    restaurantId: string,
    status = "active",
    gate: SalesGate = {},
  ) {
    // The house's zone is read once for every goal on the list (ADR 0296),
    // alongside the list itself. A failed read throws: every goal would fail
    // on it alike, and a list of six identical failures says less than one.
    const [goals, house] = await Promise.all([
      this.listGoals(restaurantId, status, gate),
      readHouseZone(this.dbService.getClient(), restaurantId),
    ]);
    // Withheld stubs are not computed: no query reads a purchase for a role
    // that may not see it, and they do not use up the screenful.
    const held = goals.filter((g: any) => g?.withheldForRole === true);
    const readableGoals = goals.filter((g: any) => g?.withheldForRole !== true);
    const computed = readableGoals.slice(0, GoalsService.MAX_PROGRESS_GOALS);
    const progress = await Promise.all(
      computed.map(async (g: any) => {
        try {
          return await this.getGoalProgress(restaurantId, g.id, house, gate);
        } catch (err: any) {
          // One goal whose metric query broke must not blank the other five.
          // `null` progress is rendered as "this goal could not be read",
          // never as zero progress.
          this.logger.warn(
            `goal progress failed for ${g.id}: ${err?.message ?? err}`,
          );
          // `zoneUnset` says the reason is the house's missing zone, so the
          // reports goal card can link it to Settings, as it does the pace
          // reason (ADR 0296 §5), without matching the sentence's words.
          // The reading was just refused, so the stored number is not where
          // the goal stands (presentStoredReading).
          return {
            goal: { ...g, current_value: null },
            unreadable: true,
            reason: String(err?.message ?? ""),
            zoneUnset: err?.message === HOUSE_ZONE_UNSET,
          };
        }
      }),
    );
    return {
      status,
      goals: [
        ...progress,
        ...held.map((g: any) => ({ goal: g, withheldForRole: true })),
      ],
      total: goals.length,
      computed: computed.length,
      truncated: readableGoals.length > computed.length,
      ...(held.length > 0 ? { withheldForRole: held.length } : {}),
      supportedMetrics: Object.entries(GoalsService.SUPPORTED_METRICS).map(
        ([key, m]) => ({ key, label: m.label, unit: m.unit }),
      ),
      basis: {
        current:
          "each goal's current value is recomputed from the same query the analytics engine reads, over the window that opens on the goal's creation date",
        peers:
          "no other restaurant's books are in this comparison: every figure here is this house against its own baseline, schedule and projection",
        units:
          "Bottles sold counts bottles by each line's own mode: a bottle line is its quantity, a glass line is its millilitres over the item's stated bottle size, or over the 750 ml stand-in the stock moves by when no size is stated; each Bottles sold goal's `units` counts the lines and items in its window resting on that stand-in; a goal whose window holds a line with no bottle figure is not scored (ADR 0297)",
        spend:
          "Purchasing spend sums each delivered order's recorded cost; an order with no recorded cost is not counted as $0, and a goal whose window holds one is not scored until its cost is recorded",
      },
      generatedAt: new Date().toISOString(),
    };
  }

  /** Recomputing progress is several queries per goal; six is a screenful. */
  static readonly MAX_PROGRESS_GOALS = 6;

  /**
   * @param known the house's zone when the caller already read it
   *   (`listGoalsWithProgress`); read here otherwise.
   */
  async getGoalProgress(
    restaurantId: string,
    goalId: string,
    known?: HouseZone,
    gate: SalesGate = {},
  ) {
    const [{ data: goal, error }, house] = await Promise.all([
      this.dbService
        .getClient()
        .from("analytics_goals")
        .select("*")
        .eq("restaurant_id", restaurantId)
        .eq("id", goalId)
        .single(),
      known
        ? Promise.resolve(known)
        : readHouseZone(this.dbService.getClient(), restaurantId),
    ]);
    if (error || !goal) throw new Error(error?.message || "Goal not found");
    // A goal whose metric this role may not read is answered as withheld
    // before any figure is computed, with no name or target (r108, #2204;
    // the same stub `listGoals` hands such a role).
    if (gate.goalSees && goalsForRole([goal], gate.goalSees).withheld.length > 0)
      return { goal: { id: goal.id, withheldForRole: true }, withheldForRole: true };
    // ADR 0348 item 3: a reading this caller may not read is not computed,
    // not recorded and not sent (`withheldProgress`).
    const withheldForRole = goalReadingWithheldFor(goal.metric_key, gate);
    if (withheldForRole.length > 0)
      return GoalsService.withheldProgress(goal, withheldForRole, gate);

    const spec = GoalsService.SUPPORTED_METRICS[goal.metric_key];
    // The goal's window opens on the house date it was created (ADR 0296),
    // not the UTC date: a goal set at 22:00 in Los Angeles was set that day.
    const zone = house.zone;
    const periodStart = zone
      ? (houseDayOf(goal.created_at, zone) ??
        this.periodStart(goal.period, zone))
      : null;
    // The live reading, and what the stored row records about it (reports
    // lane r2). A reading refused because of the house's data (no zone, a
    // good without a cost, a read that failed) is recorded as refused, so no
    // reader of the stored row shows the last good number as where the goal
    // stands now (`presentStoredReading`). A refusal that is about this
    // caller (days of stock for someone without sales) says nothing about the
    // goal and records nothing.
    const callerRefused =
      isSalesGatedGoal(goal.metric_key) && gate.withSales !== true;
    let reading: Awaited<ReturnType<GoalsService["computeMetricWithSeries"]>>;
    try {
      reading = await this.computeMetricWithSeries(
        restaurantId,
        goal.metric_key,
        periodStart,
        undefined,
        zone,
        gate,
      );
    } catch (err: any) {
      if (!callerRefused)
        await this.recordReading(restaurantId, goalId, {
          current_unread: String(err?.message ?? "the reading failed"),
          current_read_at: new Date().toISOString(),
        });
      throw err;
    }
    const { current, dailySeries, units } = reading;
    const readAt = new Date();
    await this.recordReading(restaurantId, goalId, {
      current_value: current,
      current_unread: null,
      current_read_at: readAt.toISOString(),
      updated_at: readAt.toISOString(),
    });

    const target = Number(goal.target_value) || 0;

    // Pace vs schedule, by the one scorer every goal reader shares
    // (goal-score.ts): it reads the direction, and a level's schedule runs
    // from its baseline, not from 0. The schedule runs from the midnight that
    // opened the goal's first day to the midnight that opens its deadline day,
    // both on the house's clock (ADR 0296). With no zone the deadline has no
    // midnight to count to, so the pace is not computed and `paceUnread`
    // carries the reason: the reports desk prints it, the goals export
    // withholds the pace with it, and the recommendations margin says "Pace
    // unknown" rather than "No deadline". Only days of stock gets here with no
    // zone; every other metric has already thrown HOUSE_ZONE_UNSET.
    let paceUnread: string | null = null;
    if (goal.deadline && !zone) paceUnread = HOUSE_ZONE_UNSET_PACE;
    // The one schedule every goal reader passes (goal-score.ts
    // `goalSchedule`); the feed and the recommendations rule reach it through
    // `storedGoalSchedule`, which opens the goal on the same house day.
    const schedule = goalSchedule(periodStart, goal.deadline, zone);
    const scheduled = schedule.start !== null && schedule.end !== null;
    const score = scoreGoal({
      direction: goal.direction,
      shape: goalShape(goal.metric_key),
      current,
      target,
      baseline: figureOrNull(goal.baseline_value),
      start: schedule.start,
      end: schedule.end,
      at: readAt.getTime(),
    });
    // An unknown target is no progress, never 0% (the desk draws no bar).
    const progressPct = score.progressPct;
    const { daysLeft, expectedByNow, onTrack } = score;
    // A level set with no baseline has no start to pace from, and nothing
    // backfills one (r113 reports-2): say so rather than leave the pace blank.
    if (
      goal.deadline &&
      !paceUnread &&
      goalShape(goal.metric_key) === "level" &&
      figureOrNull(goal.baseline_value) === null &&
      onTrack === null
    )
      paceUnread = LEVEL_NO_START_PACE;
    let projected: number | null = null;
    if (scheduled && daysLeft !== null) {
      // Projection: Holt trend on the cumulative series → deadline. Levels
      // carry no daily series, so none is drawn for them.
      if (dailySeries.length >= 7) {
        const cumulative: number[] = [];
        let acc = 0;
        for (const v of dailySeries) {
          acc += v;
          cumulative.push(acc);
        }
        const holt = E.holtLinear(cumulative, 0.4, 0.2, Math.max(1, daysLeft));
        projected = holt ? holt.forecast[holt.forecast.length - 1] : null;
      }
    }

    // Suggested actions: top stored insights from the goal's related
    // categories — the "levers" grounded in this restaurant's own data.
    const suggestions = await this.insightGenerator.getStored(restaurantId, {
      categories: spec?.insightCategories,
      limit: 4,
    });

    return {
      goal: {
        ...goal,
        current_value: current,
        current_unread: null,
        current_read_at: readAt.toISOString(),
      },
      metricLabel: spec?.label ?? goal.metric_key,
      unit: spec?.unit ?? "count",
      current,
      target,
      progressPct,
      /** Whether the reading meets the target, by the goal's direction. */
      met: score.met,
      expectedByNow,
      onTrack,
      daysLeft,
      /** Why a goal with a deadline has no pace (null otherwise): ADR 0296. */
      paceUnread,
      projectedAtDeadline: projected,
      projectionHitsTarget:
        projected !== null
          ? goal.direction === "at_most"
            ? projected <= target
            : projected >= target
          : null,
      // A Bottles sold goal's bottle basis: how many lines and items in its
      // window rest on the 750 ml stand-in (ADR 0297). Null for every other
      // metric.
      units: units ?? null,
      suggestedActions: suggestions.map((s: any) => ({
        sentence: s.sentence,
        category: s.category,
        score: s.score,
      })),
      generatedAt: new Date().toISOString(),
    };
  }

  // ==========================================================================
  // "Ask the book to make an analysis for this goal" (ADR 0020 / 0051)
  // ==========================================================================

  /**
   * Ask the assistant which of the analyses this product ALREADY computes
   * answers a goal, and how it should be drawn.
   *
   *   *"the Goals section that owners/managers decide, and it can be edited
   *    (will be using AI to create the analytics and their wanted feature if
   *    not already created)"*            — the founder, /reports, 2026-09-03
   *
   * The line this must not cross: the deterministic engine writes every number
   * and every sentence a reader sees as a measurement, and a model never does
   * (`insights/insight-verbalizer.ts` templates over computed arithmetic; ADR
   * 0020). So the model is not asked for an analysis — it is asked to CONFIGURE
   * one, and its whole answer is three enum values plus one sentence of its own
   * that is labelled as a proposal and never printed on a chart.
   *
   * Everything the model says is checked before it leaves this method
   * (`checkCuttingSpec`), and a spec that fails validation is REPORTED, not
   * repaired: a repaired spec would be shown to the reader as the assistant's
   * proposal while being something else.
   *
   * Failure posture: this method does not throw for a model failure. The goals
   * desk must keep working when the assistant does not, and "the book could not
   * answer" is a sentence the page can print, whereas a 500 is a blank panel.
   */
  async proposeCuttingSpec(
    restaurantId: string,
    goalId: string,
    /**
     * The user who pressed "Ask the book". Metered as `context.asked_by`
     * (ADR 0120). `null` — never a placeholder — when the caller cannot name
     * them, so "we recorded that we do not know" stays distinguishable from a
     * row written before the field existed.
     */
    askedBy: string | null = null,
  ): Promise<{
    available: boolean;
    reason: string | null;
    spec: CuttingSpec | null;
    rejected: { reason: SpecRejection; detail: string } | null;
    goal: { id: string; name: string; metricKey: string } | null;
  }> {
    const { data: goal, error } = await this.dbService
      .getClient()
      .from("analytics_goals")
      .select("id, name, metric_key, target_value, direction, deadline, period")
      .eq("restaurant_id", restaurantId)
      .eq("id", goalId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!goal)
      throw new Error("No goal with that id belongs to this restaurant.");

    const named = {
      id: String(goal.id),
      name: String(goal.name),
      metricKey: String(goal.metric_key),
    };
    const metric = GoalsService.SUPPORTED_METRICS[goal.metric_key];

    // A provider that is not configured says so and does nothing. It does not
    // fall back to a hand-written "sensible" pick, because a fallback dressed
    // as an assistant's answer is exactly the fabrication this whole seam is
    // built to prevent.
    if (!this.configService.get<string>("ANTHROPIC_API_KEY")) {
      return {
        available: false,
        reason:
          "ANTHROPIC_API_KEY is not configured on this gateway, so no model can be asked. Every analysis on the sheet is still available to choose by hand.",
        spec: null,
        rejected: null,
        goal: named,
      };
    }

    // Composing a cutting spec is the `compose` class (ADR 0120): the model is
    // writing a configuration, not looking something up, so the founder's
    // routing sends it to Sonnet 5. `GOAL_CUTTING_MODEL` still outranks the
    // class — an operator who set it on a running gateway meant it.
    const routing = resolveModel({
      config: this.configService,
      taskClass: "compose",
      siteEnvVar: "GOAL_CUTTING_MODEL",
    });
    const model = routing.model;
    const meter = routingContext(routing, askedBy);

    const system = `You configure an existing restaurant analytics page. You do NOT write analysis, numbers, or findings.

The page can lay down exactly these analyses, and no others:
${catalogueForPrompt()}

RULES
- Choose exactly ONE analysisId from the list above. Never invent an id.
- Choose ONE graph from that analysis's own "Drawings" list. Never choose a drawing that is not listed for it.
- Only the analysis marked "Takes days" accepts a "days" value, and only one of the values listed for it. For every other analysis, days must be null.
- "why" is one sentence naming the goal's measure and why that analysis speaks to it. Do NOT state any figure, trend, total or percentage: you have not been shown this restaurant's data and you must not imply that you have.

OUTPUT — respond with ONLY valid JSON, no prose, no code fence:
{"analysisId":"...","graph":"...","days":null,"why":"..."}`;

    const goalLine = `Goal "${named.name}": measure ${metric?.label ?? named.metricKey} (${metric?.unit ?? "count"}), ${goal.direction === "at_most" ? "keep at most" : "reach at least"} ${goal.target_value}${goal.deadline ? ` by ${goal.deadline}` : ", no deadline"}, period ${goal.period}.`;

    const eventRef = new NfEventRef();
    /** The grader, run once per exit. `record` never throws (nf-verdict.service). */
    const grade = (reading: Parameters<typeof cuttingSpecVerdict>[0]["reading"]) =>
      this.nfVerdicts.record(
        eventRef,
        SCHEMA_BASIS,
        cuttingSpecVerdict({
          reading,
          model,
          taskClass: routing.taskClass,
          routedBy: routing.routedBy,
        }),
      );

    let payload: any;
    try {
      payload = await this.modelClient.call({
        body: {
          model,
          max_tokens: 400,
          system,
          messages: [
            {
              role: "user",
              content: `${goalLine}\n\nWhich single analysis on this page should the owner put on their sheet to watch this goal, and how should it be drawn?`,
            },
          ],
        },
        nf: {
          // NF-A ledger (P1 §5.3): one invocation, one row. `task_type` is the
          // group-by column of the headline spend query, so this call is
          // separable from the other nine model sites in the gateway.
          subjectId: "GoalsDesk",
          taskType: "goal_cutting_spec",
          stimulus: "goal",
          choice: (p: any) => {
            const t = (p?.content || []).find((b: any) => b.type === "text");
            try {
              return String(JSON.parse(stripFence(t?.text ?? "")).analysisId);
            } catch {
              return "unparsed";
            }
          },
          restaurantId,
          // Metering keys written literally, so the row's shape is readable
          // from this source rather than assembled out of a spread.
          context: {
            goal_id: named.id,
            metric_key: named.metricKey,
            task_class: meter.task_class,
            model_routed_by: meter.model_routed_by,
            asked_by: meter.asked_by,
          },
          eventRef,
        },
        timeoutMs: 20_000,
      });
    } catch (err: any) {
      // The emitter wrote a failure row for the CALL. The task verdict is
      // `null` — the grader ran and the case is untestable — because a model
      // that never answered cannot be judged on how it configured the sheet.
      grade({
        status: "degraded",
        why: "model_unreachable",
        detail: String(err?.message ?? err),
      });
      return {
        available: true,
        reason: `The book could not be reached (${String(err?.message ?? err).slice(0, 200)}). Nothing was proposed.`,
        spec: null,
        rejected: null,
        goal: named,
      };
    }

    const text =
      (payload?.content || []).find((b: any) => b.type === "text")?.text ?? "";
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFence(text));
    } catch {
      grade({
        status: "degraded",
        why: "answer_not_json",
        detail: "the model's answer was not readable as JSON",
      });
      return {
        available: true,
        reason: null,
        spec: null,
        rejected: {
          reason: "not-an-object",
          detail: "the model's answer was not readable as JSON",
        },
        goal: named,
      };
    }

    const check = checkCuttingSpec(parsed);
    if (!check.ok) {
      this.logger.warn(
        `goal cutting spec refused (${check.reason}): ${check.detail}`,
      );
      grade({
        status: "refused_by_check",
        reason: check.reason,
        detail: check.detail,
      });
      return {
        available: true,
        reason: null,
        spec: null,
        rejected: { reason: check.reason, detail: check.detail },
        goal: named,
      };
    }

    grade({
      status: "accepted",
      analysisId: check.spec.analysisId,
      graph: check.spec.graph,
      days: check.spec.days,
    });
    return {
      available: true,
      reason: null,
      spec: check.spec,
      rejected: null,
      goal: named,
    };
  }

  // ==========================================================================
  // Metric computation (lean, per metric key)
  // ==========================================================================

  /**
   * The first house date of a goal's period, on the house's clock (ADR 0296).
   * A week opens on Sunday, a quarter on its first month's 1st, and a custom
   * goal looks back 30 days — the same periods as before, now counted on the
   * house's calendar instead of the server's.
   */
  private periodStart(period: string | undefined, zone: string): string {
    const today = houseToday(zone);
    const [y, m, d] = today.split("-").map(Number);
    const two = (n: number) => String(n).padStart(2, "0");
    switch (period) {
      case "day":
        return today;
      case "week":
        return shiftHouseDay(
          today,
          -new Date(Date.UTC(y, m - 1, d)).getUTCDay(),
        );
      case "quarter":
        return `${y}-${two(Math.floor((m - 1) / 3) * 3 + 1)}-01`;
      case "month":
        return `${y}-${two(m)}-01`;
      default:
        return shiftHouseDay(today, -30); // custom default: trailing 30d
    }
  }

  private async computeMetric(
    restaurantId: string,
    metricKey: string,
    sinceDate: string | null,
    zone: string | null,
    gate: SalesGate = {},
  ): Promise<number> {
    const { current } = await this.computeMetricWithSeries(
      restaurantId,
      metricKey,
      sinceDate,
      undefined,
      zone,
      gate,
    );
    return current;
  }

  /**
   * @param sinceDate the window's first HOUSE date (YYYY-MM-DD); null only
   *   when `zone` is null.
   * @param untilDate optional inclusive last house date. Goal progress leaves
   *   it off — a goal runs to "now" — but the POS revenue endpoint needs a
   *   closed range so a chart's x-axis matches its total.
   * @param zone the house's zone (`readHouseZone`). Every series below is
   *   filed on the house's day (ADR 0296); with no zone a windowed metric
   *   throws `HOUSE_ZONE_UNSET`.
   */
  private async computeMetricWithSeries(
    restaurantId: string,
    metricKey: string,
    sinceDate: string | null,
    untilDate: string | undefined,
    zone: string | null,
    /**
     * The caller's sales gate (ADR 0298 d9). Days of stock is the cost of
     * what the till sold over today's stock at cost (cost-math lane 3.1), so
     * it is read only for a caller who sees sales; anyone else gets the
     * withheld sentence below.
     */
    gate: SalesGate = {},
    /**
     * `pos_revenue` only. `hoursBefore` asks for the weekday x hour grid
     * (`hourGrid`, `tradingDays`) over the window's days BEFORE that house
     * date. The till passes its today: a day still trading would count as a
     * whole one of its weekday and pull that weekday's later hours down.
     * Goal sweeps never ask, so they never pay for it.
     *
     * `sizes` (reports-r115-g3) bands every priced check in the window by
     * size (`checkSizes`); only the till window asks.
     */
    opts: { hoursBefore?: string; sizes?: boolean } = {},
  ): Promise<{
    current: number;
    dailySeries: number[];
    dailyDates: string[];
    rowCount: number;
    /**
     * `pos_revenue` only: the checks filed on each of `dailyDates` (same
     * index), counted off the very rows the revenue is summed from.
     */
    dailyChecks?: number[];
    /**
     * `pos_revenue` only: of those checks, the ones that carry a total (same
     * index). `pos_checks.total` is nullable and revenue counts a null as 0, so
     * a day's takings are only an average over THESE (ADR 0020).
     */
    dailyPricedChecks?: number[];
    /** Rows that carried a figure; `rowCount` for every metric but pos_revenue. */
    pricedRowCount?: number;
    /** Bottles sold only: the bottle basis of the window (ADR 0297). */
    units?: UnitsLabel;
    /** Only with `opts.hoursBefore`: see `PosRevenueWindow.hourGrid`. */
    hourGrid?: PosHourCell[];
    /** Only with `opts.hoursBefore`: see `PosRevenueWindow.tradingDays`. */
    tradingDays?: number[];
    /** Only with `opts.sizes`: see `PosRevenueWindow.sizes`. */
    sizes?: PosCheckSizes;
  }> {
    /**
     * Days of stock, before everything else, and deliberately OUTSIDE the
     * try/catch below.
     *
     * That catch logs and falls through to a sum of nothing, which returns
     * `0` — the shape that lets a failed query read as "this house bought
     * nothing". The other six metrics have lived with it since before this
     * change and repairing them is its own piece of work (since ADR 0292 the
     * check, consumption and, since reports lane r3, order reads refuse
     * through it with `WholeReadError`); what must not happen
     * is a NEW metric inheriting it, because a days-of-stock goal reading
     * "0 days" is not a light cellar, it is an unread one.
     *
     * `daysInventoryOutstanding` is `null` unless every on-hand row carries a
     * recorded cost (ADR 0051), so a null is thrown rather than zeroed. It
     * surfaces exactly where the honesty machinery already is:
     * `listGoalsWithProgress` catches per goal and renders "this goal could not
     * be scored (<reason>)", and `createGoal` refuses with the same sentence
     * rather than writing a goal that can never be read.
     *
     * The window arguments are ignored on purpose and the caller is not misled
     * about it: a stock level is what is on the shelf NOW, not a total over a
     * period, and there is no historical series of it anywhere in this gateway.
     * So it is also the one metric whose number needs no house zone. Its pace
     * against a deadline still does (`getGoalProgress`, `paceUnread`).
     */
    if (metricKey === "days_of_inventory") {
      const financial: any = await this.analyticsService.getFinancialSummary(
        restaurantId,
        0,
        { withSales: gate.withSales === true },
      );
      const dio = financial?.daysInventoryOutstanding;
      if (typeof dio !== "number" || !Number.isFinite(dio)) {
        // Still a refusal, not a number: a days-of-stock built on the costed
        // part of what sold would be a guess under the goal's name. It is
        // caught per goal (listGoalsWithProgress) and shown as "could not be
        // scored (<reason>)", so the reason names which input is missing
        // (batch review 2026-11-11, finding 2).
        const missing: string[] = [];
        const cov = financial?.cogsCoverage;
        if (financial?.cogs == null && cov && cov.itemsMoved > 0)
          missing.push(
            `the cost of what the till sold is known for ${cov.itemsCosted} of ${cov.itemsMoved} items sold`,
          );
        const stock = financial?.tillStock;
        if (stock && stock.uncostedOnTill > 0)
          missing.push(
            `${stock.uncostedOnTill} of the ${stock.goodsOnTill} goods on hand the till sells ${stock.uncostedOnTill === 1 ? "has" : "have"} no recorded cost`,
          );
        else if (stock && stock.goodsOnTill === 0)
          missing.push("no good on hand is one the till sells");
        else if (!stock && financial?.inventoryValue == null)
          missing.push("a good on hand has no recorded cost");
        const span = financial?.cogsWindow?.spanDays;
        if (typeof span === "number" && span < 28)
          missing.push(`the till covers ${span} of the 28 days it needs`);
        throw new Error(
          gate.withSales === true
            ? "Days of stock cannot be read for this restaurant yet: it is today's stock at cost of the goods the till sells over the cost of what the till sold, so it is only known when every such good on hand has a recorded cost, every bottle sold carries its cost, and the till covers 28 days." +
              (missing.length ? ` Here ${missing.join("; ")}.` : "")
            : "Days of stock cannot be read here: it is read from the till's sales, which reach owners and managers only.",
        );
      }
      return { current: dio, dailySeries: [], dailyDates: [], rowCount: 1, pricedRowCount: 1 };
    }

    // No zone, no house days: thrown HERE, outside the try below, whose catch
    // would turn it into a sum of nothing — a house with no zone set is not a
    // house that sold nothing (ADR 0296; ADR 0116).
    if (!zone || !sinceDate) throw new Error(HOUSE_ZONE_UNSET);

    const client = this.dbService.getClient();
    // Every series is read from 24 h before the window's first house midnight
    // (a check opened the night before and closed after midnight is filed on
    // the first day) up to the last instant of its last house day. `untilDate`
    // is the house's today in every caller, so that end is still to come —
    // except on the eve of a clock change at midnight, when it is an hour
    // early (ADR 0296 §1, `localMidnight`).
    const bounds = houseDayBounds(sinceDate, untilDate ?? sinceDate, zone);
    const sinceIso = bounds.readFromIso;
    const untilIso = untilDate
      ? new Date(Date.parse(bounds.endIso) - 1).toISOString()
      : null;

    // A row is filed on its house day by `houseDayOf` (the one rule), and a
    // row whose day falls outside the window is dropped — so one day's figure
    // is the same in every window that holds it (A-027). `subjectOf` hands
    // `houseDayOf` what it files: a check is handed whole, so the rule picks
    // its instant; any other row is handed its own instant.
    const fileByHouseDay = <T>(
      rows: T[],
      subjectOf: (row: T) => Parameters<typeof houseDayOf>[0],
    ): Array<{ row: T; day: string }> => {
      const out: Array<{ row: T; day: string }> = [];
      for (const row of rows) {
        const day = houseDayOf(subjectOf(row), zone);
        if (day === null || day < sinceDate) continue;
        if (untilDate !== undefined && day > untilDate) continue;
        out.push({ row, day });
      }
      return out;
    };

    const daily = new Map<string, number>();
    const hours =
      metricKey === "pos_revenue" && opts.hoursBefore
        ? new Map<number, PosHourCell>()
        : null;
    const tradedOn: Array<Set<string>> = Array.from({ length: 7 }, () => new Set());
    const dailyChecksByDay = new Map<string, number>();
    const dailyPricedByDay = new Map<string, number>();
    let rowCount = 0;
    // Checks that carried a total (pos_revenue only; the others count every row).
    let pricedRows: number | null = null;
    let units: UnitsLabel | undefined;
    const add = (date: string, v: number) => {
      daily.set(date, (daily.get(date) || 0) + v);
    };
    const checksByDay = new Map<string, number>();
    // The totals the till stated, for "How big the checks run" (pos_revenue
    // with opts.sizes only). Unpriced checks are never pushed: no total is
    // not a $0 check.
    const pricedTotals: number[] | null =
      metricKey === "pos_revenue" && opts.sizes ? [] : null;

    try {
      if (metricKey === "purchase_spend") {
        // Read whole or refused (ADR 0292, reports lane r3). This read kept
        // neither the cap nor its error: a failed read summed no orders, and
        // a "keep purchases under" goal then read as met.
        const data = await readWholeWindow<any>(
          "The delivered orders in this window",
          () => {
            let q = client
              .from("procurement_orders")
              .select(
                "id, total_cost, final_price, delivered_at, created_at, status",
                { count: "exact" },
              )
              .eq("restaurant_id", restaurantId)
              .in("status", ORDER_SPEND_STATUSES)
              .gte("delivered_at", sinceIso);
            if (untilIso) q = q.lte("delivered_at", untilIso);
            return q;
          },
        );
        const orders = fileByHouseDay(
          data,
          (o) => o.delivered_at || o.created_at,
        );
        rowCount = orders.length;
        // An order with no recorded cost is unknown, never $0: summed as 0 it
        // made a "keep purchases under" goal read lower than the truth, and
        // so read as met (order-cost.ts). The whole window refuses instead,
        // and the goal says how many orders wait on a cost.
        const costed = orders.map(({ row, day }) => ({
          day,
          cost: orderCostOrNull(row),
        }));
        const uncosted = costed.filter((o) => o.cost == null).length;
        if (uncosted > 0) throw new UncostedOrdersError(uncosted, orders.length);
        for (const o of costed) add(o.day, o.cost as number);
      } else if (metricKey === "bottles_sold") {
        // Read whole or refused (ADR 0292): an unranged select stopped at
        // PostgREST's 1,000 rows and reported the first thousand lines as
        // the window's bottles. The whole read is then filed on house days
        // (ADR 0296).
        const read = await readWholeWindow<any>(
          "The consumption lines in this window",
          () => {
            let q = client
              .from("wine_consumption_log")
              .select(
                "id, inventory_id, consumption_type, quantity, volume_ml, created_at, restaurant_inventory(bottle_size_ml)",
                { count: "exact" },
              )
              .eq("restaurant_id", restaurantId)
              .gte("created_at", sinceIso);
            if (untilIso) q = q.lte("created_at", untilIso);
            return q;
          },
        );
        const lines = fileByHouseDay(read, (c) => c.created_at);
        rowCount = lines.length;
        // Bottles by each line's own mode (ADR 0297): `quantity` counts
        // servings, so ten glasses are two bottles, not ten. A line with no
        // bottle figure refuses the total rather than leaving it short. Each
        // line keeps the house day it was filed on (ADR 0296).
        const counted = lines.map(({ row: c, day }) => ({
          ...bottlesOf(c),
          inventoryId: c.inventory_id ?? null,
          date: day,
        }));
        units = unitsLabel(counted);
        if (!units.complete) throw new UncountedConsumptionError(units);
        for (const c of counted) add(c.date, c.bottles as number);
      } else {
        // Check-based metrics (pos_revenue, wine_revenue, checks, avg_check,
        // attach rate). One query serves all of them on purpose: OD-85 asked
        // for POS revenue on four web surfaces, and a second hand-written sum
        // of `pos_checks` would be free to drift from the one goal progress
        // already trusts.
        //
        // Read whole or refused (ADR 0292). The unranged select this replaces
        // stopped at PostgREST's 1,000 rows: the 90-day till counted 1,000 of
        // 3,313 checks, $187k against $626k, with no day after Aug 15 (A-005).
        // `items` is fetched only for the two metrics that read it, so the
        // 365-day ribbon does not page every check's lines for a sum of totals.
        const needsItems =
          metricKey === "wine_revenue" || metricKey === "wine_attach_rate";
        const read = await readWholeWindow<any>(
          "The POS checks in this window",
          () => {
            let q: any = needsItems
              ? client
                  .from("pos_checks")
                  .select("id, total, opened_at, closed_at, items", {
                    count: "exact",
                  })
              : client
                  .from("pos_checks")
                  .select("id, total, opened_at, closed_at", {
                    count: "exact",
                  });
            q = q
              .eq("restaurant_id", restaurantId)
              // Voided checks are not revenue — see pos_checks.voided. Goal
              // progress is the most visible of the three readers: it drives
              // the sentences the hourly sweep shows the owner.
              .eq("voided", false)
              .gte("opened_at", sinceIso);
            if (untilIso) q = q.lte("opened_at", untilIso);
            return q;
          },
        );
        // Each check is handed whole, so `houseDayOf` files it by when it
        // closed, else when it opened (ADR 0296).
        const checks = fileByHouseDay(read, (c) => c);
        rowCount = checks.length;
        if (metricKey === "pos_revenue") {
          // The whole check total — the tender the restaurant actually booked,
          // which is the denominator a COGS ratio needs. `wine_revenue` below
          // deliberately sums only itemised wine lines and is NOT a substitute.
          // A check with no total is unpriced, not $0: it adds nothing to the
          // takings, but its day stays in the series with its check counted, so
          // a day is never drawn with a revenue and no count (integ 2026-11-28 +
          // r112 reports).
          pricedRows = 0;
          for (const { row: c, day } of checks) {
            const t = recordedTotal(c.total);
            const priced = Number.isFinite(t);
            add(day, priced ? t : 0);
            dailyChecksByDay.set(day, (dailyChecksByDay.get(day) || 0) + 1);
            if (priced) {
              pricedRows++;
              dailyPricedByDay.set(day, (dailyPricedByDay.get(day) || 0) + 1);
              pricedTotals?.push(t);
            }
            // The same check, on the same instant, by hour (ADR 0296): its
            // slot's day IS `day`, so the grid sums to the days it covers.
            if (hours && day < (opts.hoursBefore as string)) {
              const slot = houseSlotOf(c, zone);
              if (!slot) continue;
              const key = slot.weekday * 24 + slot.hour;
              const cell =
                hours.get(key) ??
                { weekday: slot.weekday, hour: slot.hour, revenue: 0, checks: 0, pricedChecks: 0 };
              cell.checks++;
              if (priced) {
                cell.revenue += t;
                cell.pricedChecks++;
              }
              hours.set(key, cell);
              tradedOn[slot.weekday].add(day);
            }
          }
        } else if (metricKey === "checks") {
          for (const { day } of checks) add(day, 1);
        } else if (metricKey === "avg_check") {
          // Over the checks that carry a total: an unpriced check is no $0 sale.
          const totals = checks
            .map(({ row: c }) => recordedTotal(c.total))
            .filter((t) => !Number.isNaN(t));
          // With none, the average is not known, not 0 (r113 reports-2).
          if (totals.length === 0) throw new UnpricedChecksError(checks.length);
          const total = totals.reduce((s: number, t) => s + t, 0);
          return {
            current: total / totals.length,
            dailySeries: [],
            dailyDates: [],
            rowCount: checks.length,
            pricedRowCount: totals.length,
          };
        } else if (metricKey === "wine_attach_rate") {
          const withWine = checks.filter(({ row: c }) =>
            (Array.isArray(c.items) ? c.items : []).some(
              (it: any) => it?.is_wine,
            ),
          ).length;
          return {
            current: checks.length ? withWine / checks.length : 0,
            dailySeries: [],
            dailyDates: [],
            rowCount: checks.length,
          };
        } else {
          // wine_revenue: sum of wine items when itemized; whole check total
          // is NOT used so the number stays honest.
          for (const { row: c, day } of checks) {
            const items: any[] = Array.isArray(c.items) ? c.items : [];
            const wine = items
              .filter((it) => it?.is_wine)
              .reduce(
                (s, it) => s + (Number(it.price) || 0) * (Number(it.qty) || 1),
                0,
              );
            add(day, wine);
          }
        }
      }
    } catch (err: any) {
      // A window that could not be read whole is never summed to a figure:
      // it reaches the caller, which already says "could not be read" per
      // goal (listGoalsWithProgress) and refuses rather than writing a wrong
      // baseline (createGoal) or current_value (getGoalProgress). ADR 0292.
      if (err instanceof WholeReadError) throw err;
      // Same for a total that would rest on a line with no bottle figure.
      if (err instanceof UncountedConsumptionError) throw err;
      // And for a spend that would rest on an order with no recorded cost.
      if (err instanceof UncostedOrdersError) throw err;
      // And for an average check with no priced check behind it.
      if (err instanceof UnpricedChecksError) throw err;
      this.logger.warn(`computeMetric(${metricKey}) failed: ${err?.message}`);
    }

    const dates = Array.from(daily.keys()).sort();
    const dailySeries = dates.map((d) => daily.get(d) || 0);
    const current = dailySeries.reduce((a, b) => a + b, 0);
    return {
      current,
      dailySeries,
      dailyDates: dates,
      rowCount,
      pricedRowCount: pricedRows ?? rowCount,
      units,
      ...(metricKey === "pos_revenue"
        ? {
            dailyChecks: dates.map((d) => dailyChecksByDay.get(d) || 0),
            dailyPricedChecks: dates.map((d) => dailyPricedByDay.get(d) || 0),
          }
        : {}),
      ...(hours
        ? {
            hourGrid: Array.from(hours.keys())
              .sort((a, b) => a - b)
              .map((k) => hours.get(k) as PosHourCell),
            tradingDays: tradedOn.map((s) => s.size),
          }
        : {}),
      ...(pricedTotals ? { sizes: checkSizes(pricedTotals) } : {}),
    };
  }

  // ==========================================================================
  // POS-backed sales revenue (OD-85)
  // ==========================================================================

  /**
   * Has this restaurant EVER had a POS check land?
   *
   * Deliberately unwindowed and deliberately not filtered on `voided`: the
   * question is "is a POS wired to this tenant", not "did they sell anything
   * this month". Without it, a connected-but-quiet week and a restaurant with
   * no POS at all would both read as `0`, and only one of those is true.
   *
   * Errors are NOT swallowed. `computeMetricWithSeries` catches and returns 0,
   * which is the pattern that lets a broken query masquerade as "no sales";
   * here a failure must reach the caller so the UI can say "couldn't load"
   * rather than "no POS connected".
   *
   * It answers with the house's FIRST check (earliest opened, voided or not),
   * so the window can also say on which house day the till began: a sparse
   * series cannot tell a day that rang nothing from a day before the POS was
   * wired, and a prior window cut from before the first check is not a window
   * the house traded in.
   */
  private async hasPosHistory(restaurantId: string): Promise<boolean> {
    return (await this.firstPosCheck(restaurantId)) !== null;
  }

  /**
   * The restaurant's earliest POS check (by when it opened), or null when it
   * has never had one. The same unwindowed, unfiltered read `hasPosHistory`
   * always made, ordered so its one row also says when the till began: a
   * prior window that starts before that day is not a whole window.
   */
  private async firstPosCheck(
    restaurantId: string,
  ): Promise<{ opened_at?: string | null; closed_at?: string | null } | null> {
    const { data, error } = await this.dbService
      .getClient()
      .from("pos_checks")
      .select("id, opened_at, closed_at")
      .eq("restaurant_id", restaurantId)
      .order("opened_at", { ascending: true })
      .limit(1);
    if (error) throw new Error(error.message);
    return (data || [])[0] ?? null;
  }

  /**
   * Sales revenue booked through the POS over a closed range of HOUSE days.
   *
   * `revenue`/`checkCount` are `null` — never `0` — when no POS is connected.
   * Every consumer of this payload renders an empty state off `posConnected`,
   * because a zero here would be a claim about the restaurant's trading rather
   * than a statement about our data (ADR 0020).
   *
   * The window is the last `days` days on the house's clock, today included,
   * and each check is filed on its house day (ADR 0296). A house with no zone
   * answers `zoneUnset: true` with `null` figures and no window — not UTC
   * days (ADR 0116) — and readers say so and point to Settings.
   */
  async getPosRevenueWindow(
    restaurantId: string,
    days = 30,
    compare?: "prior" | "year",
  ): Promise<PosRevenueWindow> {
    const span = Math.min(Math.max(Math.trunc(days) || 30, 1), 365);
    // Both reads are by key and independent; neither error is swallowed.
    const [first, house] = await Promise.all([
      this.firstPosCheck(restaurantId),
      readHouseZone(this.dbService.getClient(), restaurantId),
    ]);
    const connected = first !== null;
    const zone = house.zone;
    const firstCheckDay = zone && first ? houseDayOf(first, zone) : null;
    const to = zone ? houseToday(zone) : null;
    const from = to ? shiftHouseDay(to, -(span - 1)) : null;
    const unread = {
      restaurantId,
      from,
      to,
      days: span,
      timezone: zone,
      zoneUnset: zone === null,
      firstCheckDay,
      revenue: null,
      checkCount: null,
      pricedCheckCount: null,
      dailySeries: [],
    };

    if (!connected) return { ...unread, posConnected: false };
    if (!zone || !from || !to) return { ...unread, posConnected: true };

    const {
      current,
      dailySeries,
      dailyDates,
      rowCount,
      pricedRowCount,
      dailyChecks,
      dailyPricedChecks,
      hourGrid,
      tradingDays,
      sizes,
    } = await this.computeMetricWithSeries(
      restaurantId,
      "pos_revenue",
      from,
      to,
      zone,
      {},
      // The weekday x hour grid ("When the till rings") over the window's
      // whole days: today is still trading. The size bands read the whole
      // window, today included, so they sum to `pricedCheckCount`.
      { hoursBefore: to, sizes: true },
    );

    const window: PosRevenueWindow = {
      restaurantId,
      from,
      to,
      days: span,
      timezone: zone,
      zoneUnset: false,
      posConnected: true,
      firstCheckDay,
      // Checks rang and none carried a total: the sum of nothing is not a $0
      // day, it is takings the till did not state (r112 reports).
      revenue: noTotals(pricedRowCount, rowCount) ? null : current,
      checkCount: rowCount,
      pricedCheckCount: pricedRowCount ?? rowCount,
      dailySeries: dailyDates.map((date, i) => ({
        date,
        revenue: dailySeries[i] ?? 0,
        checks: dailyChecks?.[i] ?? 0,
        pricedChecks: dailyPricedChecks?.[i] ?? 0,
      })),
      hourGrid: hourGrid ?? [],
      tradingDays: tradingDays ?? [0, 0, 0, 0, 0, 0, 0],
      ...(sizes ? { sizes } : {}),
    };
    if (compare !== "prior" && compare !== "year") return window;

    // "The window before": the same-length window just before, ending the day
    // before this one starts. "Same weeks last year": this window moved back
    // 364 days, 52 whole weeks, so every day lands on its own weekday (365
    // would slide a Friday onto a Thursday, and takings are weekday-shaped).
    // A year window longer than 364 days would reach into this one, so it is
    // refused, never silently cut. Both are filed on the same house clock and
    // sparse like the main series: a day with no check stays absent.
    if (compare === "year" && span > YEAR_COMPARE_MAX_DAYS)
      return { ...window, priorRefused: YEAR_COMPARE_TOO_LONG };
    const priorTo =
      compare === "year" ? shiftHouseDay(to, -YEAR_SHIFT_DAYS) : shiftHouseDay(from, -1);
    const priorFrom =
      compare === "year"
        ? shiftHouseDay(from, -YEAR_SHIFT_DAYS)
        : shiftHouseDay(priorTo, -(span - 1));
    const before = await this.computeMetricWithSeries(
      restaurantId,
      "pos_revenue",
      priorFrom,
      priorTo,
      zone,
    );
    // The till's first check says where its history begins. A prior window
    // that starts before that day was never wholly rung, so its sum is a
    // partial one dressed as the window's: it is withheld (revenue and count
    // null, `since` set) and the days that do exist stay in the series.
    const since = houseDayOf(first, zone);
    const partial = since !== null && since > priorFrom;
    return {
      ...window,
      prior: {
        from: priorFrom,
        to: priorTo,
        revenue: partial || noTotals(before.pricedRowCount, before.rowCount) ? null : before.current,
        checkCount: partial ? null : before.rowCount,
        pricedCheckCount: partial ? null : (before.pricedRowCount ?? before.rowCount),
        ...(partial ? { since } : {}),
        dailySeries: before.dailyDates.map((date, i) => ({
          date,
          revenue: before.dailySeries[i] ?? 0,
          checks: before.dailyChecks?.[i] ?? 0,
          pricedChecks: before.dailyPricedChecks?.[i] ?? 0,
        })),
      },
    };
  }
}

/** "Same weeks last year" moves a window back 52 whole weeks (reports-r114-g4). */
export const YEAR_SHIFT_DAYS = 364;
/** Past this a year window would overlap the window it is compared with. */
export const YEAR_COMPARE_MAX_DAYS = 364;
export const YEAR_COMPARE_TOO_LONG =
  "Same weeks last year reads windows of up to 364 days: a longer one would reach into the window it is set against.";

/** Checks were read, and not one carried a total: the takings are unknown, not $0. */
function noTotals(priced: number | undefined, rows: number): boolean {
  return rows > 0 && (priced ?? rows) === 0;
}

/**
 * Models fence JSON even when told not to. Stripping the fence is a transport
 * concern, not a repair of the ANSWER — the values inside are still validated
 * against the catalogue before anything is honoured.
 */
export function stripFence(text: string): string {
  return String(text ?? "")
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
}

/**
 * A check's total as a number, or NaN when the till sent none. `Number(null)`
 * is 0, which filed a check with no total as a $0 sale: it sank the average
 * and drew an all-unpriced day as a $0 bar. A recorded $0 (a comp) is a 0.
 */
function recordedTotal(v: unknown): number {
  if (v === null || v === undefined || v === "") return NaN;
  return Number(v);
}

/**
 * One weekday x hour cell of the till: the checks filed (ADR 0296) in that
 * hour of that weekday across the window's whole days. `revenue` sums the
 * `pricedChecks` alone; a cell with `pricedChecks < checks` has takings that
 * are not known, and a reader says so rather than drawing the partial sum.
 */
export interface PosHourCell {
  /** 0 = Monday .. 6 = Sunday, of the check's house day. */
  weekday: number;
  /** 0-23 on the house's clock. */
  hour: number;
  revenue: number;
  checks: number;
  pricedChecks: number;
}

/** Sales revenue for one restaurant over one closed day range. */
export interface PosRevenueWindow {
  restaurantId: string;
  /** Inclusive first HOUSE day of the window, YYYY-MM-DD; null when `zoneUnset`. */
  from: string | null;
  /** Inclusive last house day (the house's today), YYYY-MM-DD; null when `zoneUnset`. */
  to: string | null;
  days: number;
  /** The IANA zone the days are filed in (ADR 0296); null when `zoneUnset`. */
  timezone: string | null;
  /** True when the house has no zone: no day can be filed, so no figure is stated. */
  zoneUnset: boolean;
  /** False when this restaurant has never had a POS check. */
  posConnected: boolean;
  /**
   * The house day of the house's first POS check, YYYY-MM-DD, voided or not;
   * null when there is none or the house has no zone. A day before it is not a
   * day the till rang nothing: there was no till.
   */
  firstCheckDay: string | null;
  /** Sum of non-voided `pos_checks.total`. `null` when `posConnected` is false or `zoneUnset`. */
  revenue: number | null;
  /** Non-voided checks filed in the window. `null` when `posConnected` is false or `zoneUnset`. */
  checkCount: number | null;
  /**
   * Sparse — only days that actually had a check appear. `checks` is that
   * house day's count of the non-voided checks `revenue` is summed from, so a
   * day is never drawn with a revenue and no count (the till's "Bars and a
   * line" needs both on every day). `pricedChecks` is how many of them carry
   * a total (never more than `checks`): `pos_checks.total` is nullable and
   * `revenue` counts a null as 0, so an average check divides by THIS count.
   */
  dailySeries: Array<{ date: string; revenue: number; checks: number; pricedChecks: number }>;
  /**
   * Of `checkCount`, the checks that carried a total. `revenue` is the sum of
   * these alone, so an average check divides by this, not by `checkCount`.
   * `revenue` is null when checks were read and not one carried a total.
   */
  pricedCheckCount: number | null;
  /**
   * Only with `compare=year` over a window longer than 364 days: why no
   * `prior` was read (it would overlap this window). Absent otherwise.
   */
  priorRefused?: string;
  /**
   * The weekday x hour grid of the window's WHOLE days (`from` up to the day
   * before `to`; today is still trading), sparse: only cells with a check,
   * at most 168, ordered Monday 00 first. Its revenues sum to the window's
   * revenue less today's. Absent on an unread window (no POS, no zone) and
   * never sent to staff (the withheld reply has no grid).
   */
  hourGrid?: PosHourCell[];
  /**
   * Per weekday (0 = Monday), how many of the grid's days had at least one
   * check: the divisor of a weekday's mean. A weekday with 0 has no trading
   * day in the window, which is not a weekday that sold nothing.
   */
  tradingDays?: number[];
  /**
   * "How big the checks run" (reports-r115-g3): the window's priced checks
   * banded by size, in integer cents, today included, so its bands + `zero`
   * + `refunds` count `pricedCheckCount` and its band and refund takings sum
   * to `revenue`. Absent on an unread window and never sent to staff (the
   * withheld reply is built without reading a check). See `checkSizes`.
   */
  sizes?: PosCheckSizes;
  /**
   * Only with `compare=prior`: the same-length window just before this one.
   * With `compare=year`: this window 364 days earlier, weekday for weekday.
   * Absent when not asked for, and when no window could be filed
   * (`posConnected: false`, `zoneUnset`).
   */
  prior?: {
    from: string;
    to: string;
    /** `null` when the till began inside this window (`since`): a partial sum is not the window's. */
    revenue: number | null;
    checkCount: number | null;
    pricedCheckCount: number | null;
    /** The house day of the till's first check, set only when it falls after `from`. */
    since?: string;
    dailySeries: Array<{ date: string; revenue: number; checks: number; pricedChecks: number }>;
  };
}
