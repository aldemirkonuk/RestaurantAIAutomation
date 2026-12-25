import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { DatabaseService } from "../../database/database.service";
import { houseFrame } from "../../common/house-frame";
import { houseDayOf, houseSlotOf } from "../../common/house-day";
import { readByIds } from "../../common/read-by-ids";
import { InsightGeneratorService } from "./insight-generator.service";
import { InsightCategory } from "./insight-catalog";

/**
 * InsightSchedulerService — manager-preference-driven refresh.
 *
 * Cadence lives in `analytics_insight_prefs` (per restaurant × category):
 *   hourly  — refresh every sweep
 *   daily   — refresh at the first sweep at or past hour_of_day on the HOUSE's
 *             clock (UTC for a house with no zone) that has not run today, so
 *             a run that failed is retried the next hour
 *   weekly  — same, Mondays only
 *   manual  — never auto-refresh (the UI's refresh button calls the API)
 *
 * A single hourly sweep walks all restaurants; categories with no pref row
 * default to daily @ 06:00. Failures are per-restaurant isolated.
 */
@Injectable()
export class InsightSchedulerService {
  private readonly logger = new Logger(InsightSchedulerService.name);
  private sweeping = false;

  constructor(
    private readonly dbService: DatabaseService,
    private readonly generator: InsightGeneratorService,
  ) {}

  static readonly ALL_CATEGORIES: InsightCategory[] = [
    "sales",
    "purchasing",
    "inventory",
    "efficiency",
    "tables",
    "staff",
    "basket",
    "risk",
    "forecast",
    "goals",
  ];

  @Cron(CronExpression.EVERY_HOUR)
  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      await this.runSweep(new Date());
    } catch (err: any) {
      this.logger.error(`Insight sweep failed: ${err?.message}`);
    } finally {
      this.sweeping = false;
    }
  }

  /** Exposed for tests and the manual "refresh all" admin path. */
  async runSweep(now: Date) {
    const client = this.dbService.getClient();
    // This is the widest blast radius in the swallowed-read class (ADR 0067):
    // the error was discarded, `restaurants` came back null, and the early
    // return no-opped the ENTIRE insight sweep — every category, every tenant,
    // every hour — while `sweep()` above logged nothing because supabase-js
    // resolves rather than throws, so its try/catch never fired. A tenant
    // list that cannot be read is not "there are no tenants"; throw, so the
    // hourly cron's own catch records a failed sweep.
    const { data: restaurants, error: restaurantsError } = await client
      .from("restaurants")
      .select("id, timezone, country")
      .limit(500);
    if (restaurantsError)
      throw new Error(
        `restaurants lookup failed, refusing to report a no-op sweep as a ` +
          `clean one: ${restaurantsError.code ?? "?"} ${restaurantsError.message}`,
      );
    if (!restaurants?.length) return;

    // A failed prefs read is survivable — every category falls back to the
    // default cadence below — but it silently ignores every operator's
    // configured schedule, so it is said out loud rather than absorbed.
    let prefRows: any[] = [];
    let prefsRead = true;
    try {
      prefRows = await readByIds<any>(
        "The insight schedules",
        restaurants.map((r: any) => r.id),
        (batch) =>
          client
            .from("analytics_insight_prefs")
            .select("*")
            .in("restaurant_id", batch),
        // Ten categories a house: a hundred houses is exactly the row cap.
        50,
      );
    } catch (err: any) {
      prefsRead = false;
      this.logger.error(
        `analytics_insight_prefs read failed — this sweep will use DEFAULT ` +
          `cadences for all ${restaurants.length} restaurants, ignoring every ` +
          `configured schedule: ${err?.message ?? err}`,
      );
    }
    const prefs = new Map<string, any>();
    for (const p of prefRows)
      prefs.set(`${p.restaurant_id}:${p.category}`, p);

    // Rows produced by superseded arithmetic are not merely stale, they are
    // retracted claims — `getStored()` already refuses to serve them, but the
    // cadence gate below would leave them in the table for up to 24 hours (a
    // `daily @ 06:00` category refreshes once a day and not before). On
    // 2026-09-03 that gap was measured: a day after the observed-day fix
    // shipped, the demo tenant's cache still held "Tuesday sales came in 100%
    // lower than your average Tuesday ($0 vs $72)". So a stale version makes a
    // category due NOW, whatever its cadence says.
    //
    // A failed scan is said out loud rather than absorbed: it means this sweep
    // could not tell which tenants are carrying superseded rows, and those
    // rows will keep being withheld from readers (correct) but not replaced
    // (the thing this block exists to do).
    const staleByRestaurant = await this.generator.staleVersionCategories();
    if (staleByRestaurant === null)
      this.logger.error(
        `stale-version scan failed — this sweep refreshes on CADENCE ONLY, so ` +
          `any tenant still holding rows from superseded arithmetic keeps ` +
          `holding them until its normal schedule comes round`,
      );

    for (const r of restaurants) {
      const stale = staleByRestaurant?.get(r.id);
      const zone = houseFrame(r as any).zone ?? "UTC";
      const slot = houseSlotOf({ closed_at: now.toISOString() }, zone)!;
      const hourReached = (p: any) => {
        const at = p.hour_of_day ?? 6;
        // With no schedule read there is no "already ran": only the exact
        // hour, or every sweep of the day would recompute every house.
        return prefsRead ? slot.hour >= at : slot.hour === at;
      };
      const due: InsightCategory[] = [];
      for (const category of InsightSchedulerService.ALL_CATEGORIES) {
        const p = prefs.get(`${r.id}:${category}`) ?? {
          cadence: "daily",
          hour_of_day: 6,
          enabled: true,
          last_run_at: null,
        };
        // A superseded row is replaced even for a category the operator set to
        // `manual` or disabled: those preferences govern how often we look for
        // NEW findings, not whether the product may keep serving a sentence it
        // has retracted.
        if (stale?.has(category)) {
          due.push(category);
          continue;
        }
        if (!p.enabled || p.cadence === "manual") continue;
        const ranToday = houseDayOf(p.last_run_at, zone) === slot.day;
        if (p.cadence === "hourly") due.push(category);
        else if (
          p.cadence === "daily" &&
          hourReached(p) &&
          !ranToday
        )
          due.push(category);
        else if (
          p.cadence === "weekly" &&
          slot.weekday === 0 &&
          hourReached(p) &&
          !ranToday
        )
          due.push(category);
      }
      if (!due.length) continue;
      try {
        const out = await this.generator.generate(r.id, {
          categories: due,
          persist: true,
        });
        if (out?.persisted === false) {
          this.logger.warn(
            `Insight refresh for ${r.id} was not stored; the next sweep tries again`,
          );
          continue;
        }
        // Only when it ran. The schedule itself belongs to the operator:
        // writing it back from this sweep's copy re-enabled a category they
        // had switched off, and wrote the defaults over every house's
        // settings after a failed read of them.
        const { error: stampError } =
          (await client.from("analytics_insight_prefs").upsert(
            due.map((category) => ({
              restaurant_id: r.id,
              category,
              last_run_at: now.toISOString(),
              updated_at: now.toISOString(),
            })),
            { onConflict: "restaurant_id,category" },
          )) ?? {};
        if (stampError)
          this.logger.warn(
            `Insight run for ${r.id} could not be recorded, so it will run again: ${stampError.message}`,
          );
        this.logger.log(`Insights refreshed for ${r.id}: [${due.join(", ")}]`);
      } catch (err: any) {
        this.logger.warn(`Insight refresh failed for ${r.id}: ${err?.message}`);
      }
    }
  }

  // ---- prefs API -----------------------------------------------------------

  async getPrefs(restaurantId: string) {
    const { data, error } = await this.dbService
      .getClient()
      .from("analytics_insight_prefs")
      .select("*")
      .eq("restaurant_id", restaurantId);
    // Falling back to defaults on a failed read is worse than failing: the
    // panel would show the operator a schedule they never chose, and saving
    // from that screen would WRITE those defaults over their real settings.
    if (error)
      throw new ServiceUnavailableException(
        `analytics_insight_prefs read failed for r=${restaurantId}: ` +
          `${error.code ?? "?"} ${error.message}`,
      );
    const byCat = new Map((data || []).map((p: any) => [p.category, p]));
    return InsightSchedulerService.ALL_CATEGORIES.map((category) => {
      const p: any = byCat.get(category);
      return {
        category,
        cadence: p?.cadence ?? "daily",
        hourOfDay: p?.hour_of_day ?? 6,
        enabled: p?.enabled ?? true,
        lastRunAt: p?.last_run_at ?? null,
      };
    });
  }

  async setPref(
    restaurantId: string,
    category: string,
    pref: { cadence?: string; hourOfDay?: number; enabled?: boolean },
  ) {
    if (
      !InsightSchedulerService.ALL_CATEGORIES.includes(
        category as InsightCategory,
      )
    )
      throw new Error(`Unknown category '${category}'`);
    const cadence = pref.cadence ?? "daily";
    if (!["hourly", "daily", "weekly", "manual"].includes(cadence))
      throw new Error(`Invalid cadence '${cadence}'`);
    const { data, error } = await this.dbService
      .getClient()
      .from("analytics_insight_prefs")
      .upsert(
        {
          restaurant_id: restaurantId,
          category,
          cadence,
          hour_of_day: Math.min(23, Math.max(0, pref.hourOfDay ?? 6)),
          enabled: pref.enabled ?? true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "restaurant_id,category" },
      )
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  }
}
