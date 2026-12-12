import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from "class-validator";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { Roles } from "../../auth/decorators/roles.decorator";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { DatabaseService } from "../../database/database.service";
import { DeliveryStockService } from "../canonical/delivery-stock.service";
import {
  HouseLettersService,
  type CreditLetter,
} from "../../communications/letters/house-letters.service";
import {
  Credit,
  CreditState,
  recoveryStats,
  recoveryStatsByCurrency,
  transition,
} from "./credit-ledger";

type AuthedUser = { userId: string; restaurantId: string };

const STATES = [
  "open",
  "requested",
  "promised",
  "credited",
  "rejected",
  "written_off",
] as const;

export class TransitionCreditDto {
  @ApiProperty({ enum: STATES })
  @IsIn(STATES as unknown as string[])
  to!: CreditState;

  @ApiPropertyOptional({
    description:
      "What the vendor actually allowed. Required to mark a claim credited — partial settlement is the norm, and recording the amount we asked for instead would overstate recovery by exactly the disputed part.",
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  creditedAmount?: number;

  @ApiPropertyOptional({
    description:
      "The credit memo that settles this claim. Required to mark it credited — without the document it is a promise, and a promise counted as recovery is a number a bookkeeper will disprove.",
  })
  @IsOptional()
  @IsUUID()
  creditDocumentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

/**
 * Draft the claim's letter, and say what happened in words rather than failing
 * the move (ADR 0230). The claim IS requested by the time this runs; a letter
 * that could not be drafted is reported beside it, and
 * `POST :id/request-letter` drafts it again. A module function rather than a
 * method so the controller's handler list stays its routes.
 */
async function draftLetter(
  letters: HouseLettersService,
  user: AuthedUser,
  creditId: string,
): Promise<CreditLetter> {
  try {
    return await letters.draftForCredit({
      restaurantId: user.restaurantId,
      userId: user.userId,
      creditId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { state: "failed", id: null, to: null, says: message };
  }
}

/**
 * Vendor credit claims — the money a distributor owes back.
 *
 * The one thing this surface exists to keep honest: CLAIMED IS NOT RECOVERED.
 * A restaurant that has asked for $4,200 has recovered nothing. Recovery means a
 * credit memo exists. Those are different fields, different states, and only one
 * of them appears as `recovered`.
 *
 * OWNER OR MANAGER ONLY, on every route here (ADR 0167, founder 2026-09-19:
 * "Refuse staff on all four"). Until then the class carried `JwtAuthGuard` alone,
 * so any signed-in member of the house, staff included, could read the chase list
 * and the recovery figures the staff view deliberately omits, and could move a
 * claim to `rejected` or `written_off`. `RolesGuard` reads `req.user.role`, which
 * for a token that names a house is the role IN THAT HOUSE (ADR 0162, answer A),
 * so this is decided per house and a role held elsewhere does not carry over.
 */
/** The chase list's window; one more row is asked for so a full one says so. */
const CREDITS_LIST_WINDOW = 200;
/** PostgREST answers at most max_rows = 1000 (supabase/config.toml) per read. */
const STATS_PAGE = 1000;
/** Pages read before the figures are called a floor (50,000 claims). */
const STATS_MAX_PAGES = 50;

@ApiTags("procurement-credits")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("owner", "manager")
@Controller("procurement/credits")
export class CreditsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly letters: HouseLettersService,
    private readonly stock: DeliveryStockService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Open claims, oldest first — the manager's chase list",
  })
  @ApiQuery({ name: "state", required: false })
  @ApiQuery({ name: "providerId", required: false })
  async list(
    @CurrentUser() user: AuthedUser,
    @Query("state") state?: string,
    @Query("providerId") providerId?: string,
  ) {
    let q = this.db
      .getClient()
      .from("procurement_credits")
      .select("*")
      .eq("restaurant_id", user.restaurantId)
      // Oldest first: an ageing claim is the one at risk of never being settled,
      // and after a while a distributor simply will not entertain it.
      .order("opened_at", { ascending: true })
      .limit(CREDITS_LIST_WINDOW + 1);
    if (state) q = q.eq("state", state);
    if (providerId) q = q.eq("provider_id", providerId);

    const { data, error } = await q;
    if (error)
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    const read = data ?? [];
    // A 201st row says the oldest 200 are not all the claims there are.
    const hasMore = read.length > CREDITS_LIST_WINDOW;
    const items = hasMore ? read.slice(0, CREDITS_LIST_WINDOW) : read;

    // Each claim's letters (ADR 0230): the draft it links to, and what became
    // of it. Read separately so a failure here is named rather than printed as
    // "no letter" — `letters: null` + `lettersError` is unknown, never none.
    let byCredit: Record<string, unknown[]> | null = null;
    let lettersError: string | null = null;
    let lettersCapped = false;
    try {
      const result = await this.letters.lettersForCredits(
        user.restaurantId,
        items.map((r: { id: string }) => r.id),
      );
      byCredit = result.byCredit;
      lettersCapped = result.capped;
    } catch (err) {
      lettersError = err instanceof Error ? err.message : String(err);
    }
    return {
      items: items.map((r: { id: string }) => ({
        ...r,
        // A claim PRESENT in `byCredit` keeps its letters even when the read
        // was capped — its own letter survived the window, so it is known
        // either way. A claim ABSENT from a capped read is unknown, not
        // none (audit round 1, R4): the window may have cut it, not the
        // vendor conversation. Only an uncapped absence is a real "[]".
        letters: byCredit
          ? byCredit[r.id] ?? (lettersCapped ? null : [])
          : null,
      })),
      lettersError,
      lettersCapped,
      hasMore,
    };
  }

  @Post(":id/request-letter")
  @ApiOperation({
    summary:
      "Draft the letter asking the vendor for this credit, for a claim already asked for (ADR 0230)",
    description:
      "Drafts only — nothing is sent until someone sends the draft from Communications. Returns the claim's existing unsent draft instead of making a second one.",
  })
  async requestLetter(
    @Param("id") id: string,
    @CurrentUser() user: AuthedUser,
  ) {
    const { data: row, error } = await this.db
      .getClient()
      .from("procurement_credits")
      .select("id, state")
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .maybeSingle();
    if (error)
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    if (!row) throw new HttpException("Claim not found", HttpStatus.NOT_FOUND);
    if (!["requested", "promised"].includes(row.state))
      throw new HttpException(
        `This claim is "${row.state}". A letter is drafted when the claim is asked for — move it to requested first.`,
        HttpStatus.CONFLICT,
      );
    return { letter: await draftLetter(this.letters, user, id) };
  }

  @Get("stats")
  @ApiOperation({
    summary: "Recovery figures",
    description:
      "`recovered` counts only claims settled by a credit memo, using the amount the vendor allowed. `outstanding` and `promised` are explicitly not recovery. `rejected` is reported alongside so the figure has a denominator — a recovery number with nothing to divide it by flatters.",
  })
  async stats(@CurrentUser() user: AuthedUser) {
    // Every claim, page by page in id order (keyset, so a claim opened while
    // this reads is neither counted twice nor skipped). One .limit(5000) read
    // got at most max_rows = 1000 back, so `capped` (>= 5000) could never be
    // true and a house past 1,000 claims read a figure that silently stopped.
    const data: Array<Record<string, any>> = [];
    let capped = false;
    let after: string | null = null;
    for (let page = 0; ; page++) {
      if (page >= STATS_MAX_PAGES) {
        capped = true;
        break;
      }
      let q = this.db
        .getClient()
        .from("procurement_credits")
        .select(
          "id, state, claimed_amount, credited_amount, credit_document_id, opened_at, self_evidenced, currency",
        )
        .eq("restaurant_id", user.restaurantId);
      if (after !== null) q = q.gt("id", after);
      const { data: got, error } = await q
        .order("id", { ascending: true })
        .limit(STATS_PAGE);
      if (error)
        throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
      const rows = got ?? [];
      data.push(...rows);
      if (rows.length < STATS_PAGE) break;
      after = rows[rows.length - 1].id;
    }

    const credits: Credit[] = data.map((r) => ({
      state: r.state as CreditState,
      claimedAmount: Number(r.claimed_amount ?? 0),
      creditedAmount:
        r.credited_amount == null ? null : Number(r.credited_amount),
      creditDocumentId: r.credit_document_id,
      openedAt: r.opened_at,
      selfEvidenced: !!r.self_evidenced,
      currency: r.currency ?? null,
    }));

    return {
      ...recoveryStats(credits),
      // The same figures kept apart by the claim's own currency. The combined
      // ones above add lira to euros when a house claims in both; nothing here
      // converts, so a screen reads these and shows each currency on its own.
      byCurrency: recoveryStatsByCurrency(credits),
      // How many rows the figures were computed from, and whether the read
      // stopped at its page budget with a full last page. Then every figure is
      // a floor, and only the server can know it.
      rowsCounted: credits.length,
      capped,
      // Claims the vendor's own paperwork proves. Worth separating: these are
      // the ones worth a phone call, and a low settlement rate on them says
      // something about the distributor rather than about the claim.
      selfEvidencedOpen: credits.filter(
        (c) =>
          c.selfEvidenced &&
          ["open", "requested", "promised"].includes(c.state),
      ).length,
    };
  }

  @Post(":id/transition")
  @ApiOperation({
    summary: "Move a claim through the ledger",
    description:
      "Refuses transitions that would let unverifiable money be reported as recovered. `credited` requires both the amount allowed and the credit memo, and is terminal — a reopenable settled claim would let the same money count twice across periods.",
  })
  async transition(
    @Param("id") id: string,
    @Body() body: TransitionCreditDto,
    @CurrentUser() user: AuthedUser,
  ) {
    const { data: row, error } = await this.db
      .getClient()
      .from("procurement_credits")
      .select("*")
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .maybeSingle();
    if (error)
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    if (!row) throw new HttpException("Claim not found", HttpStatus.NOT_FOUND);

    const current: Credit = {
      state: row.state,
      claimedAmount: Number(row.claimed_amount ?? 0),
      creditedAmount:
        row.credited_amount == null ? null : Number(row.credited_amount),
      creditDocumentId: row.credit_document_id,
      openedAt: row.opened_at,
      selfEvidenced: !!row.self_evidenced,
    };

    const outcome = transition(current, {
      to: body.to,
      creditedAmount: body.creditedAmount ?? null,
      creditDocumentId: body.creditDocumentId ?? null,
    });
    if (!outcome.ok || !outcome.next)
      throw new HttpException(
        outcome.error ?? "Invalid transition",
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {
      state: outcome.next.state,
      notes: body.notes ?? row.notes,
    };
    if (outcome.next.creditedAmount != null)
      patch.credited_amount = outcome.next.creditedAmount;
    if (outcome.next.creditDocumentId)
      patch.credit_document_id = outcome.next.creditDocumentId;

    // Timestamps are the aging data. Without them a chase list cannot say which
    // claim has been sitting with a distributor for three weeks.
    if (outcome.next.state === "requested") {
      patch.requested_at = now;
      patch.requested_by = user.userId;
    }
    if (outcome.next.state === "promised") patch.promised_at = now;
    if (["credited", "rejected", "written_off"].includes(outcome.next.state)) {
      patch.settled_at = now;
      patch.settled_by = user.userId;
    }

    const { data, error: updErr } = await this.db
      .getClient()
      .from("procurement_credits")
      .update(patch)
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .select("*")
      .single();

    if (updErr)
      throw new HttpException(updErr.message, HttpStatus.INTERNAL_SERVER_ERROR);

    // Asking the vendor drafts the letter that asks them (founder, 2026-09-25,
    // round 5; ADR 0230). Drafted, never sent: it waits in /communications
    // until a person sends it.
    if (outcome.next.state === "requested") {
      return { ...data, letter: await draftLetter(this.letters, user, id) };
    }
    // r110 (DD-r109-29): a credited price claim lowers the cost of its lots and
    // restates the sales made from them. The credit is what the vendor allowed,
    // so it STANDS when the re-cost fails; the failure is said, in words.
    if (outcome.next.state === "credited") {
      const r = await this.stock
        .recostAfterCredit(user.restaurantId, id, user.userId ?? null)
        .catch((e: unknown) => ({ ok: false as const, status: 500, error: e instanceof Error ? e.message : String(e) }));
      return { ...data, recost: r.ok ? { ok: true, ...r.value } : { ok: false, error: r.error } };
    }
    return data;
  }
}
