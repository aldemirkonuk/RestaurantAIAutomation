import { Body, Controller, Get, HttpException, HttpStatus, Post, Query, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { DatabaseService } from "../../database/database.service";
import { TwoWaysError, readCostTwoWays } from "./cost-two-ways";

/**
 * r111 invoices-r111-g1, the gateway half of #2761: the owner closes a month,
 * and that month's cost of goods never moves again. A later correction to a
 * sale dated in a closed month is posted into the first open month, and the
 * month that receives it says "includes N corrections to closed months".
 *
 * Close and reopen are the owner's. Managers read. Staff get a 403 in words.
 * The role is the one in the token's house (ADR 0162), checked here before the
 * database is touched; the SQL functions check again and refuse with 42501.
 * The house is always the token's, never one named in the body.
 */
type AuthedUser = { userId: string; restaurantId: string; role?: string | null };
type RpcError = { code?: string; message: string } | null;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const READERS = new Set(["owner", "manager"]);

export const NO_TIME_ZONE =
  "This house has no time zone, so its months have no edges. Set the time zone in Settings before closing a month.";

function role(user: AuthedUser): string {
  return String(user.role ?? "").trim().toLowerCase();
}

/** A six-place decimal, rounded once to cents, half away from zero, exactly. */
export function sixPlacesToCents(x: number | string | null | undefined): string | null {
  if (x == null || x === "") return null;
  // PostgREST may send numeric(14,6) as a JSON number: 14 digits fit a double, and toFixed avoids "1e-7".
  const s = typeof x === "number" ? (Number.isFinite(x) ? x.toFixed(6) : "") : String(x).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const neg = m[1] === "-";
  const frac = (m[3] ?? "").padEnd(6, "0").slice(0, 6);
  const micro = BigInt(m[2]) * 1_000_000n + BigInt(frac);
  const c = (micro + 5_000n) / 10_000n;
  const body = `${c / 100n}.${(c % 100n).toString().padStart(2, "0")}`;
  return neg && c !== 0n ? `-${body}` : body;
}

/** The house's current month, "YYYY-MM", on its own clock. */
export function houseMonth(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** The SQL's words without its function-name prefix; the code picks the status. */
function fromRpc(error: NonNullable<RpcError>, what: string): HttpException {
  const words = error.message.replace(/^[a-z_ ]+:\s*/, "");
  const said = words.charAt(0).toUpperCase() + words.slice(1);
  if (error.code === "42501") return new HttpException(`${said}.`, HttpStatus.FORBIDDEN);
  if (error.code === "22023") return new HttpException(`${said}.`, HttpStatus.CONFLICT);
  return new HttpException(`${what} could not be done, and nothing changed: ${error.message}`, HttpStatus.INTERNAL_SERVER_ERROR);
}

@ApiTags("procurement")
@UseGuards(JwtAuthGuard)
@Controller("procurement/cost-periods")
export class CostPeriodsController {
  /** Seam for the house clock in specs. */
  now: () => Date = () => new Date();

  constructor(private readonly db: DatabaseService) {}

  private mustRead(user: AuthedUser) {
    if (!READERS.has(role(user)))
      throw new HttpException(
        "The house's closed months and cost of goods are for the owner and managers; ask one of them.",
        HttpStatus.FORBIDDEN,
      );
  }

  private mustOwn(user: AuthedUser, act: "close" | "reopen") {
    if (role(user) !== "owner")
      throw new HttpException(`Only the owner can ${act} a month; ask the owner.`, HttpStatus.FORBIDDEN);
  }

  private month(body: { month?: unknown } | undefined): string {
    const m = typeof body?.month === "string" ? body.month.trim() : "";
    if (!MONTH.test(m)) throw new HttpException("Say which month as YYYY-MM, for example 2026-10.", HttpStatus.BAD_REQUEST);
    return m;
  }

  @Get()
  @ApiOperation({ summary: "Cost of goods by month, which months are closed, and the next month the owner can close" })
  @ApiQuery({ name: "from", required: false, description: "YYYY-MM; default five months before to" })
  @ApiQuery({ name: "to", required: false, description: "YYYY-MM; default the house's current month" })
  async list(@CurrentUser() user: AuthedUser, @Query("from") from?: string, @Query("to") to?: string) {
    this.mustRead(user);
    const client = this.db.getClient();
    const { data: house, error: houseErr } = await client
      .from("restaurants")
      .select("timezone")
      .eq("id", user.restaurantId)
      .maybeSingle();
    if (houseErr)
      throw new HttpException(`The house could not be read, so no month is shown: ${houseErr.message}`, HttpStatus.INTERNAL_SERVER_ERROR);
    const tz = String((house as { timezone?: string | null } | null)?.timezone ?? "").trim();
    // A house with no clock cannot close, and the page says so (not a 500).
    if (!tz) return { timeZoneMissing: true, message: NO_TIME_ZONE, months: [], nextToClose: null, latestClosed: null, canClose: false, canReopen: false };

    let current: string;
    try {
      current = houseMonth(this.now(), tz);
    } catch {
      return { timeZoneMissing: true, message: `This house's time zone "${tz}" is not one the clock knows. ${NO_TIME_ZONE}`, months: [], nextToClose: null, latestClosed: null, canClose: false, canReopen: false };
    }
    const end = to ?? current;
    const start = from ?? addMonths(end, -5);
    if (!MONTH.test(start) || !MONTH.test(end) || start > end)
      throw new HttpException("Say the months as from=YYYY-MM and to=YYYY-MM, from first.", HttpStatus.BAD_REQUEST);
    if (addMonths(start, 36) <= end) throw new HttpException("Ask for at most 36 months at a time.", HttpStatus.BAD_REQUEST);

    const { data: rows, error } = await client.rpc("cost_of_goods_by_month", {
      p_restaurant_id: user.restaurantId,
      p_from: `${start}-01`,
      p_to: `${end}-01`,
    });
    if (error) throw fromRpc(error, "Reading the cost of goods by month");

    // The latest month still closed decides what can close or reopen next.
    const { data: closed, error: closedErr } = await client
      .from("cost_periods")
      .select("period_start, closed_at, closed_by")
      .eq("restaurant_id", user.restaurantId)
      .is("reopened_at", null)
      .order("period_start", { ascending: false })
      .limit(1000);
    if (closedErr)
      throw new HttpException(`The closed months could not be read: ${closedErr.message}`, HttpStatus.INTERNAL_SERVER_ERROR);
    const closedRows = (closed ?? []) as { period_start: string; closed_at: string; closed_by: string }[];
    const byMonth = new Map(closedRows.map((c) => [c.period_start.slice(0, 7), c]));
    const latestClosed = closedRows[0]?.period_start.slice(0, 7) ?? null;
    // Months close in order; the first close is the last month that is over.
    const candidate = latestClosed ? addMonths(latestClosed, 1) : addMonths(current, -1);
    const nextToClose = candidate < current ? candidate : null;
    const owner = role(user) === "owner";

    type Row = {
      period_start: string;
      closed: boolean;
      sales_cost: number | string | null;
      adjustments: number | string | null;
      corrections: number | null;
      cost_of_goods: number | string | null;
      sales_uncosted: number | null;
    };
    return {
      timeZoneMissing: false,
      timeZone: tz,
      months: ((rows ?? []) as Row[]).map((r) => {
        const month = String(r.period_start).slice(0, 7);
        const n = Number(r.corrections ?? 0);
        const c = byMonth.get(month);
        return {
          month,
          closed: !!r.closed,
          closedAt: c?.closed_at ?? null,
          closedBy: c?.closed_by ?? null,
          salesCost: sixPlacesToCents(r.sales_cost),
          adjustments: sixPlacesToCents(r.adjustments),
          corrections: n,
          // Rounded once from the six-place figure, never salesCost + adjustments in cents.
          costOfGoods: sixPlacesToCents(r.cost_of_goods),
          salesUncosted: Number(r.sales_uncosted ?? 0),
          note: n > 0 ? `includes ${n} ${n === 1 ? "correction" : "corrections"} to closed months` : null,
        };
      }),
      latestClosed,
      nextToClose,
      canClose: owner && nextToClose != null,
      canReopen: owner && latestClosed != null,
    };
  }

  @Get("two-ways")
  @ApiOperation({
    summary: "A closed month's cost of goods two ways: by the books (counts and purchases) and by the till, with the difference named",
    description:
      "Owners and managers (403 in words otherwise). Read-only. The stock counts are the ones taken when a month was closed, not at month end, and the answer says when. A sale with no cost is said, never added as 0, and the difference is withheld in words whenever either figure is not whole.",
  })
  @ApiQuery({ name: "month", required: true, description: "YYYY-MM, a closed month" })
  async twoWays(@CurrentUser() user: AuthedUser, @Query("month") month?: string) {
    this.mustRead(user);
    const m = this.month({ month });
    try {
      return await readCostTwoWays(this.db.getClient() as never, user.restaurantId, m, addMonths(m, -1));
    } catch (e) {
      if (e instanceof TwoWaysError) throw new HttpException(e.message, e.status);
      throw e;
    }
  }

  @Post("close")
  @ApiOperation({ summary: "The owner closes a month: its cost of goods is kept and never moves again" })
  async close(@CurrentUser() user: AuthedUser, @Body() body: { month?: string }) {
    this.mustOwn(user, "close");
    const month = this.month(body);
    const { data, error } = await this.db.getClient().rpc("close_cost_period", {
      p_restaurant_id: user.restaurantId,
      p_month: `${month}-01`,
      p_closed_by: user.userId,
    });
    if (error) throw fromRpc(error, `Closing ${month}`);
    const d = (data ?? {}) as { sales_cost?: number | string; sales_uncosted?: number; goods_counted?: number };
    return {
      month,
      closed: true,
      salesCost: sixPlacesToCents(d.sales_cost),
      salesUncosted: Number(d.sales_uncosted ?? 0),
      goodsCounted: Number(d.goods_counted ?? 0),
    };
  }

  @Post("reopen")
  @ApiOperation({ summary: "The owner reopens the latest closed month; refused while a later month is closed; audited" })
  async reopen(@CurrentUser() user: AuthedUser, @Body() body: { month?: string }) {
    this.mustOwn(user, "reopen");
    const month = this.month(body);
    const { data, error } = await this.db.getClient().rpc("reopen_cost_period", {
      p_restaurant_id: user.restaurantId,
      p_month: `${month}-01`,
      p_reopened_by: user.userId,
    });
    if (error) throw fromRpc(error, `Reopening ${month}`);
    const d = (data ?? {}) as { corrections_folded_back?: number };
    return { month, closed: false, correctionsFoldedBack: Number(d.corrections_folded_back ?? 0) };
  }
}
