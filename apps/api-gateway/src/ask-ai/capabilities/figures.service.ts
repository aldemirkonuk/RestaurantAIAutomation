import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { AdvancedAnalyticsService } from "../../analytics/advanced-analytics.service";
import { GoalsService } from "../../analytics/goals.service";
import { houseToday, readHouseZone } from "../../common/house-day";
import { DatabaseService } from "../../database/database.service";
import { NotificationsService } from "../../notifications/notifications.service";
import { readPriceMovers, serializeMovers } from "../../procurement/documents/price-movers.reader";
import { ScheduleService } from "../../team/schedule.service";
import { capabilityById, cleanParams, dayWords, Params, refusalFor } from "./capability-catalogue";
import { monthSpan, shiftDay, weekdayOf } from "./request-text";

export interface FigureCell {
  label: string;
  value: number | string;
  /** `money` is printed in `currency`; anything else is the word after the number. */
  unit?: "money" | string;
  currency?: string | null;
  note?: string;
}
export interface FigureAnswer {
  capability: string;
  title: string;
  /** `read` has figures; `empty` was read and holds nothing; the rest hold no figure and say why. */
  status: "read" | "empty" | "not_set_up" | "could_not_read" | "refused";
  /** One sentence: the answer, or why there is none. */
  line: string;
  headline?: FigureCell;
  rows: FigureCell[];
  /** What the figure covers, so it is never read as more than it is. */
  covers?: string;
  /** Where the same figure is on the site. */
  href?: string;
  hrefTitle?: string;
}

export interface FigureAsker { userId: string; restaurantId: string; role: string | null }
type Body = Omit<FigureAnswer, "capability" | "title">;

const TOP = 5;
const TIMES = ["days", "day", "month", "date"];
const NO_ZONE: Body = { status: "not_set_up", line: "Set the house's time zone first, so each day is the house's own.", rows: [], href: "/settings?tab=time-zone", hrefTitle: "Settings" };
const window = (from: string, to: string) => (from === to ? dayWords(from) : `${dayWords(from)} to ${dayWords(to)}`);

/**
 * Answers a question with a number another page already shows, by asking the
 * same service that page asks. No model, no arithmetic of its own beyond
 * picking the first few rows, and never a zero for something that was not read.
 */
@Injectable()
export class FiguresService {
  private readonly logger = new Logger(FiguresService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly goals: GoalsService,
    private readonly analytics: AdvancedAnalyticsService,
    private readonly notifications: NotificationsService,
    private readonly schedule: ScheduleService,
  ) {}

  async answer(asker: FigureAsker, capabilityId: string, rawParams: unknown): Promise<FigureAnswer> {
    const cap = capabilityById(capabilityId);
    if (!cap || cap.kind !== "reading" || cap.engine !== "figures") throw new NotFoundException("There is no such figure.");
    if (!asker.restaurantId) throw new BadRequestException("Choose a house first.");
    const head = { capability: cap.id, title: cap.title };
    // Before any read: a role that may not see the figure costs no query.
    const refusal = refusalFor(cap, asker.role);
    if (refusal) return { ...head, status: "refused", line: refusal, rows: [] };
    const params = cleanParams(cap, rawParams);
    // A time this figure cannot take is an error, never its usual window in place of it.
    const asked = rawParams && typeof rawParams === "object" ? (rawParams as Record<string, unknown>) : {};
    if (TIMES.some((k) => asked[k] !== undefined && asked[k] !== null && params[k] === undefined)) throw new BadRequestException(`${cap.title} cannot be read for that time.`);
    try {
      return { ...head, ...(await this.read(cap.id, asker, params)) };
    } catch (error: any) {
      this.logger.error(`${cap.id} could not be read for ${asker.restaurantId}: ${error?.message ?? error}`);
      return { ...head, status: "could_not_read", line: `${cap.title} could not be read just now. Nothing here says it is zero.`, rows: [] };
    }
  }

  private read(id: string, asker: FigureAsker, params: Params): Promise<Body> {
    const days = Number(params.days ?? 30);
    switch (id) {
      case "figures.sales": return this.sales(asker, days);
      case "figures.top_items": return this.items(asker, days, "top");
      case "figures.slow_items": return this.items(asker, days, "slow");
      case "figures.vendor_spend": return this.vendorSpend(asker);
      case "figures.price_changes": return this.priceChanges(asker, params);
      case "figures.on_shift": return this.onShift(asker, params.date === undefined ? null : String(params.date));
      case "figures.notifications": return this.unread(asker);
      default: throw new Error(`${id} has no reader`);
    }
  }

  /** The house's own currency; null is "not recorded or not read", and the figure is then printed without a sign. */
  private async currency(restaurantId: string): Promise<string | null> {
    const { data, error } = await this.db.getClient().from("restaurants").select("currency").eq("id", restaurantId).maybeSingle();
    return error ? null : ((data?.currency as string | null) ?? null);
  }

  private async sales({ restaurantId }: FigureAsker, days: number): Promise<Body> {
    const where = { href: `/reports?days=${[7, 30, 90, 365].find((d) => d >= days) ?? 365}`, hrefTitle: "Reports" };
    const till = await this.goals.getPosRevenueWindow(restaurantId, days);
    if (!till.posConnected) return { status: "not_set_up", line: "No till is connected yet, so there are no sales to read.", rows: [], href: "/settings?tab=pos", hrefTitle: "Settings" };
    if (till.zoneUnset || !till.from || !till.to) return NO_ZONE;
    const covers = window(till.from, till.to);
    if (!till.checkCount) return { status: "empty", line: "The till recorded no checks in this time.", rows: [], covers, ...where };
    if (till.revenue === null) return { status: "could_not_read", line: `${till.checkCount} checks were recorded, and none carried a total.`, rows: [], covers, ...where };
    const unpriced = till.checkCount - (till.pricedCheckCount ?? till.checkCount);
    const currency = await this.currency(restaurantId);
    return {
      status: "read", line: unpriced ? `${unpriced} of ${till.checkCount} checks carried no total, so this is a part of the takings.` : "What the till took.",
      headline: { label: "Sales", value: till.revenue, unit: "money", currency },
      rows: [{ label: "Checks", value: till.checkCount }],
      covers: till.firstCheckDay && till.firstCheckDay > till.from ? `${covers}; the till starts on ${dayWords(till.firstCheckDay)}` : covers,
      ...where,
    };
  }

  private async items({ restaurantId }: FigureAsker, days: number, which: "top" | "slow"): Promise<Body> {
    const { items } = await this.analytics.getMenuEngineering(restaurantId, days);
    const where = { covers: `drinks with a menu price, last ${days} days`, href: "/reports", hrefTitle: "Reports" };
    const measured = items.filter((i) => i.velocityPerDay !== null) as Array<{ name: string; velocityPerDay: number }>;
    if (!measured.some((i) => i.velocityPerDay > 0)) return { status: "empty", line: "No drink sales are recorded in this time.", rows: [], ...where };
    const sorted = measured.sort((a, b) => (which === "top" ? b.velocityPerDay - a.velocityPerDay : a.velocityPerDay - b.velocityPerDay) || a.name.localeCompare(b.name));
    const shown = (which === "top" ? sorted.filter((i) => i.velocityPerDay > 0) : sorted).slice(0, TOP);
    const idle = measured.filter((i) => i.velocityPerDay === 0).length;
    const unknown = items.length - measured.length;
    const unmeasured = unknown ? ` ${unknown} more ${unknown === 1 ? "has" : "have"} no bottle figure.` : "";
    return {
      status: "read",
      line: which === "top" ? `${shown[0].name} sells most.${unmeasured}` : `${idle ? `${idle} ${idle === 1 ? "drink" : "drinks"} did not sell at all.` : `${shown[0].name} sells least.`}${unmeasured}`,
      rows: shown.map((i) => ({ label: i.name, value: Math.round(i.velocityPerDay * 100) / 100, unit: "bottles a day" })),
      ...where,
    };
  }

  private async vendorSpend({ restaurantId }: FigureAsker): Promise<Body> {
    const { vendors } = await this.analytics.getVendorScorecard(restaurantId);
    const where = { covers: "orders of the last 365 days", href: "/vendors?view=scorecard", hrefTitle: "Vendor scorecard" };
    const bought = vendors.filter((v) => v.delivered > 0);
    if (!bought.length) return { status: "empty", line: "No delivered order is recorded in the last year.", rows: [], ...where };
    const currency = await this.currency(restaurantId);
    const unread = bought.filter((v) => v.spend === null).length;
    const known = bought.filter((v) => v.spend !== null);
    if (!known.length) return { status: "could_not_read", line: "Every vendor has a delivery with no recorded cost, so no total is given.", rows: [], ...where };
    return {
      status: "read",
      line: unread ? `${unread} ${unread === 1 ? "vendor is" : "vendors are"} left out: a delivery has no recorded cost.` : "The largest first.",
      rows: known.slice(0, TOP).map((v) => ({ label: v.vendorName === v.vendorId ? "A vendor with no name" : v.vendorName, value: v.spend as number, unit: "money", currency })),
      ...where,
    };
  }

  private async priceChanges({ restaurantId }: FigureAsker, params: Params): Promise<Body> {
    let from: string, to: string;
    if (params.day !== undefined) from = to = String(params.day);
    else if (params.month !== undefined) [from, to] = monthSpan(String(params.month));
    else {
      const today = await this.today(restaurantId);
      if (!today) return NO_ZONE;
      to = today;
      from = shiftDay(to, -(Number(params.days ?? 30) - 1));
    }
    const m = serializeMovers(await readPriceMovers(this.db.getClient(), restaurantId, from, to));
    const where = { covers: `verified invoices, ${window(from, to)}`, href: "/receipts", hrefTitle: "Receipts" };
    if (!m.papers) return { status: "empty", line: "No verified invoice falls in this time.", rows: [], ...where };
    const skipped = m.notCompared.length ? ` ${m.notCompared.length} lines could not be compared.` : "";
    const moved = [...m.increases, ...m.decreases].slice(0, TOP);
    if (!moved.length) return { status: "empty", line: `No price moved on these invoices.${skipped}`, rows: [], ...where };
    return {
      status: "read",
      line: `${m.increases.length} went up, ${m.decreases.length} went down.${skipped}`,
      rows: moved.map((x) => ({ label: x.name || "An item with no name", value: Number(x.last), unit: "money", currency: x.currency, note: `was ${x.first} a bottle` })),
      ...where,
    };
  }

  private async onShift(asker: FigureAsker, date: string | null): Promise<Body> {
    const day = date ?? (await this.today(asker.restaurantId));
    if (!day) return NO_ZONE;
    const monday = shiftDay(day, -((weekdayOf(day) + 6) % 7));
    const week = await this.schedule.getWeek(asker.userId, asker.restaurantId, monday);
    const where = { covers: dayWords(day), href: "/team", hrefTitle: "Team" };
    const onDay = (week.shifts as any[]).filter((s) => s.shift_date === day);
    const out = onDay.filter((s) => s.state === "callout").length;
    const shifts = onDay.filter((s) => s.state !== "callout").sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
    // The schedule row is null both when there is none and when it was not read, so only a row that is there is called unpublished.
    const draft = !week.schedule ? " No published schedule was found for this week." : week.schedule.status !== "published" ? " This week is not published yet." : "";
    if (!shifts.length) return { status: "empty", line: `No shift is on the schedule for this day.${draft}`, rows: [], ...where };
    const { data, error } = await this.db.getClient().from("team_members").select("id, display_name").eq("restaurant_id", asker.restaurantId);
    if (error) throw new Error(error.message);
    const names = new Map((data ?? []).map((m: any) => [m.id, m.display_name as string]));
    const open = shifts.filter((s) => !s.member_id || s.state === "open").length;
    const people = new Set(shifts.filter((s) => s.member_id && s.state !== "open").map((s) => s.member_id)).size;
    return {
      status: "read",
      line: `${people} ${people === 1 ? "person" : "people"} on the schedule${open ? `, ${open} open ${open === 1 ? "shift" : "shifts"}` : ""}${out ? `, ${out} called out` : ""}.${draft}`,
      rows: shifts.map((s) => ({
        label: s.member_id && s.state !== "open" ? (names.get(s.member_id) ?? "Someone with no name") : "Open shift",
        value: `${String(s.start_time).slice(0, 5)} to ${String(s.end_time).slice(0, 5)}`,
        ...(s.role ? { note: String(s.role) } : {}),
      })),
      ...where,
    };
  }

  private async unread({ userId, restaurantId }: FigureAsker): Promise<Body> {
    const count = await this.notifications.getUnreadCount({ userId, restaurantId });
    const where = { href: "/notifications", hrefTitle: "Notifications" };
    if (!count) return { status: "empty", line: "You have read everything.", rows: [], ...where };
    return { status: "read", line: "Not read yet.", headline: { label: "Unread", value: count }, rows: [], ...where };
  }

  /** Today on the house's clock; null for a house with no zone, never UTC's day in its place. */
  private async today(restaurantId: string): Promise<string | null> {
    const { zone } = await readHouseZone(this.db.getClient() as any, restaurantId);
    return zone ? houseToday(zone) : null;
  }
}
