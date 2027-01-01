import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  RawBodyRequest,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { Public } from "../auth/decorators/public.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { holdsHouseMoney } from "../procurement/documents/document-money-gate";
import { ApiHeader, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { CatalogMatcherService, HISTORY_SOURCE } from "./catalog-matcher.service";
import { NoHouseZone, PosHubService, type WebhookPurpose } from "./pos-hub.service";
import { PosDayImportService } from "./day-import";
import { OrganizationsService } from "../organizations/organizations.service";
import { PosMappingReviewService } from "./pos-mapping-review.service";
import { PosHistoryImportService } from "./pos-history-import.service";
import { HOUSE_KEY_PROVIDER, PosWebhookKeysService } from "./pos-webhook-keys.service";
import { bellNoteForTill } from "./refused-checks-note";
import {
  ListSaleUnitReviewQueryDto,
  SetSaleUnitBatchDto,
  SetSaleUnitDto,
} from "./dto/pos-mapping-review.dto";
import {
  ApproveProposalDto,
  ApproveProposalsBatchDto,
} from "./dto/pos-catalog-approve.dto";

/** A house id is a UUID: anything else is not looked up for a key. */
const HOUSE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Postgres reads a uuid written without hyphens, in braces or in capitals as the same
 * house. Such a spelling would skip the house-key rung (HOUSE_ID and the key cache are
 * keyed on the lower-case 8-4-4-4-12 text) yet still write to that house, so the
 * provider-wide secret could sign for a house that holds its own key. A path id that
 * Postgres would read as a uuid must be spelled the one canonical way.
 */
export function isNonCanonicalHouseId(restaurantId: string): boolean {
  const bare = restaurantId.replace(/[{}-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(bare)) return false;
  const canonical = `${bare.slice(0, 8)}-${bare.slice(8, 12)}-${bare.slice(12, 16)}-${bare.slice(16, 20)}-${bare.slice(20)}`;
  return restaurantId !== canonical;
}

/**
 * POS Hub — multi-POS ingestion surface.
 *
 *   GET  /pos-hub/providers                      registry + coverage summary
 *   GET  /pos-hub/status/:restaurantId           ingestion stats by source
 *   POST /pos-hub/webhook/:provider/:restaurantId   push path (webhooks/middleware)
 *   POST /pos-hub/webhook/:provider/:restaurantId/dry-run   signed test: read, never written
 *   POST /pos-hub/keys/:restaurantId             owner mints (or rotates) the house's till key
 *   GET  /pos-hub/keys/:restaurantId             owner: whether the house holds a key (never the secret)
 *   POST /pos-hub/import/:restaurantId           batch import (canonical JSON)
 *   GET/POST /pos-hub/mappings/:restaurantId     pos_item_mappings CRUD
 *   GET  /pos-hub/mappings/:restaurantId/sale-unit-review   rows missing a unit, with evidence
 *   POST /pos-hub/mappings/:restaurantId/sale-unit          batch: the human's answers
 *   POST /pos-hub/mappings/:restaurantId/:mappingId/sale-unit   one answer
 *   GET  /pos-hub/unresolved/:restaurantId       the open queue of lines that moved no stock
 *   GET  /pos-hub/check-margin/:restaurantId/:checkId   a check's cost and margin, from the cost kept at sale
 *   GET  /pos-hub/under-cost/:restaurantId?days=7|30   till buttons that took less than they cost
 *   POST /pos-hub/catalog-match/:restaurantId/proposals/approve   confirm many, with their units
 */
@ApiTags("pos-hub")
// Guarded at class level. Only the provider webhook is @Public() — it authenticates
// by HMAC signature instead (PosHubService.verifyWebhookSignature, fails closed,
// keyed per (provider, restaurant)).
// Before this, catalog-match approve/reject were reachable unauthenticated, so the
// human approval gate could be operated by anyone for any restaurant.
@UseGuards(JwtAuthGuard)
@Controller("pos-hub")
export class PosHubController {
  constructor(
    private readonly posHub: PosHubService,
    private readonly catalogMatcher: CatalogMatcherService,
    private readonly mappingReview: PosMappingReviewService,
    private readonly history: PosHistoryImportService,
    private readonly dayImport: PosDayImportService,
    private readonly organizations: OrganizationsService,
    private readonly webhookKeys: PosWebhookKeysService,
  ) {}

  @Get("providers")
  @ApiOperation({
    summary: "POS provider registry",
    description:
      "All supported/planned providers across tiers (cloud, enterprise, partner-gated, Türkiye) with adapter status and capabilities.",
  })
  getProviders() {
    return this.posHub.getProviders();
  }

  @Get("status/:restaurantId")
  @ApiOperation({ summary: "Ingestion status by source (30-day window)" })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  getStatus(@Param("restaurantId") restaurantId: string) {
    return this.posHub.getStatus(restaurantId);
  }

  @Public() // authenticated by HMAC signature, not JWT
  @Post("webhook/:provider/:restaurantId")
  @ApiOperation({
    summary: "Ingest a POS webhook payload",
    description:
      "Normalizes the provider payload into canonical checks, upserts pos_checks (idempotent on external check id), and — for closed checks — depletes stock via apply_stock_movement/record_glass_pour. Use provider 'generic_webhook' with the canonical JSON shape to bridge any POS today. Requires a hex HMAC-SHA256 signature in X-Pos-Hub-Signature, keyed per (provider, restaurant): POS_WEBHOOK_SECRET_<PROVIDER>__<RESTAURANT_ID> then POS_WEBHOOK_SECRET_<PROVIDER> — both signing '<provider>:<restaurantId>.' + rawBody — falling back to the legacy process-wide POS_HUB_WEBHOOK_SECRET over the raw body alone. Fails closed when no secret is configured.",
  })
  @ApiHeader({
    name: "X-Pos-Hub-Signature",
    description:
      "Hex HMAC-SHA256. With a scoped secret (POS_WEBHOOK_SECRET_<PROVIDER>[__<RESTAURANT_ID>]) the signed message is `<provider>:<restaurantId>.` + rawBody; on the legacy POS_HUB_WEBHOOK_SECRET fallback it is rawBody alone.",
    required: true,
  })
  async webhook(
    @Param("provider") provider: string,
    @Param("restaurantId") restaurantId: string,
    @Body() payload: unknown,
    @Headers("x-pos-hub-signature") signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    // B17/B28: HMAC guard, fail closed (see PosHubService.verifyWebhookSignature).
    // The provider and restaurant from the path are passed as the identity the
    // key is resolved for AND (on a scoped secret) signed over, so a signature
    // minted for one tenant cannot authenticate another's payload.
    await this.assertSigned(provider, restaurantId, signature, request, "write");
    try {
      const result = await this.posHub.ingest(restaurantId, provider, payload);
      // ADR 0281 (amended 2026-10-05): the till is told whether its refusals
      // reached the bell, never how many owners and managers there are, who
      // is Away or quiet, or a database's words. The legacy secret binds no
      // house, so this answer may reach someone outside it.
      return { ...result, bellNote: bellNoteForTill(result.bellNote) };
    } catch (error) {
      throw new HttpException(
        error.message || "Ingestion failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * The house's own key (r114 onboarding-r114-g1) is read first, then the env
   * rungs (PosHubService.resolveWebhookSecret). Fails closed on every path.
   */
  private async assertSigned(
    provider: string,
    restaurantId: string,
    signature: string | undefined,
    request: RawBodyRequest<Request>,
    purpose: WebhookPurpose,
  ): Promise<void> {
    const unauthorized = () =>
      new HttpException("Webhook signature verification failed", HttpStatus.UNAUTHORIZED);
    // Cheap refusals first, so an unsigned or malformed request costs no database read. The
    // house's key is read only for the one provider it opens and only for a real house id.
    if (!signature || !request.rawBody) throw unauthorized();
    // One spelling per house and per provider, so the house-key rung cannot be stepped
    // around by writing the same house or provider another way.
    if (isNonCanonicalHouseId(restaurantId) || provider !== provider.trim()) throw unauthorized();
    const house =
      provider === HOUSE_KEY_PROVIDER && HOUSE_ID.test(restaurantId)
        ? await this.webhookKeys.houseKey(restaurantId)
        : null;
    if (
      !this.posHub.verifyWebhookSignature(
        request.rawBody,
        signature,
        { provider, restaurantId, purpose },
        house,
      )
    ) {
      throw unauthorized();
    }
  }

  @Public() // authenticated by HMAC signature, not JWT
  @Post("webhook/:provider/:restaurantId/dry-run")
  @ApiOperation({
    summary: "Check a signed till payload without writing it",
    description:
      "Signed like the webhook but over `<provider>:<restaurantId>:dry-run.` + rawBody, so a test signature never books a check; the legacy process-wide key does not open this route. Reads the payload and the house's till links and answers {checks, lines, linked, unlinked}. Writes no check, moves no stock.",
  })
  async webhookDryRun(
    @Param("provider") provider: string,
    @Param("restaurantId") restaurantId: string,
    @Body() payload: unknown,
    @Headers("x-pos-hub-signature") signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    await this.assertSigned(provider, restaurantId, signature, request, "dry-run");
    try {
      return await this.posHub.dryRun(restaurantId, provider, payload);
    } catch (error) {
      throw new HttpException(error.message || "Could not read it", HttpStatus.BAD_REQUEST);
    }
  }

  @Get("keys/:restaurantId")
  @UseGuards(RolesGuard)
  // Owner and manager at the guard; the handler admits the owner alone. ADR 0164
  // keeps @Roles("owner") out of the gateway (ADR-0164-ROLES-EXACT-MANAGERS-KEPT),
  // so an owner-only route says so in its own check, as price-index reopen does.
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Whether the house holds a till key, and since when (never the secret)" })
  async describeKey(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user: { restaurantId?: string; role?: string | null },
  ) {
    if (user?.role !== "owner" || user?.restaurantId !== restaurantId) {
      throw new ForbiddenException("The owner of this house reads its till key.");
    }
    return this.webhookKeys.describe(restaurantId);
  }

  /**
   * r114 onboarding-r114-g1: the owner mints the house's till key, shown
   * once; a second call replaces it and the old key stops. Owner only: the
   * guard admits owner and manager (ADR 0164 keeps @Roles("owner") out of the
   * gateway) and the handler refuses anyone but the owner, as price-index
   * reopen does. The house in the path must be the session's own
   * (JwtAuthGuard's tenant match, checked again here).
   * Pinned by pos-webhook-keys.spec.ts and route-access.expected.json.
   */
  @Post("keys/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Mint or replace the house's till signing key (shown once)" })
  async mintKey(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser() user: { userId?: string; restaurantId?: string; role?: string | null },
  ) {
    if (user?.role !== "owner") {
      throw new ForbiddenException("The owner makes the till's key.");
    }
    if (!user?.restaurantId || user.restaurantId !== restaurantId) {
      throw new ForbiddenException("This session is for another house.");
    }
    return this.webhookKeys.mint(restaurantId, user.userId ?? null);
  }

  @Post("import/:restaurantId/day")
  @ApiOperation({
    summary: "Bring in a day's sales from the till's item-sales export",
    description:
      "Body: {csv}. Each house day becomes one closed check `day:YYYY-MM-DD` that draws stock like a till check (r112 invoices-r112-g1). Owner or manager only.",
  })
  async importDay(
    @Param("restaurantId") restaurantId: string,
    @CurrentUser("userId") userId: string,
    @Body() body: { csv?: unknown },
  ) {
    // The role check comes first, awaited: a day draws stock.
    await this.organizations.assertCanManageRestaurant(
      userId,
      restaurantId,
      "bring in a day's sales from the till's export",
    );
    const result = await this.dayImport.importDay(restaurantId, body?.csv);
    if (!result.ok) {
      throw new HttpException({ message: result.refused }, result.status);
    }
    return { ...result, ingest: { ...result.ingest, bellNote: bellNoteForTill(result.ingest.bellNote) } };
  }

  @Post("import/:restaurantId/day-report/:documentId")
  @ApiOperation({
    summary: "Bring in a day from a paper read as the till's Z or PLU report",
    description:
      "No body. The paper must be this house's and read as doc_type sales_report. Its lines must tie to the report's printed item total within 0.01 x (lines + 1), or it is held with words (422). A report that ties goes through the CSV day import with every one of its guards (r113 invoices-r113-7). Owner or manager only.",
  })
  async importDayReport(
    @Param("restaurantId") restaurantId: string,
    @Param("documentId") documentId: string,
    @CurrentUser("userId") userId: string,
  ) {
    // The role check comes first, awaited: a day draws stock.
    await this.organizations.assertCanManageRestaurant(
      userId,
      restaurantId,
      "bring in a day's sales from the till's report",
    );
    const result = await this.dayImport.importDayFromReport(restaurantId, documentId);
    if (!result.ok) {
      throw new HttpException({ message: result.refused }, result.status);
    }
    return { ...result, ingest: { ...result.ingest, bellNote: bellNoteForTill(result.ingest.bellNote) } };
  }

  @Post("import/:restaurantId")
  @ApiOperation({
    summary: "Batch-import historical checks",
    description:
      "Body: array of CanonicalCheck (or {checks: [...]}) — the csv_import path for nightly exports and backfills.",
  })
  async importChecks(
    @Param("restaurantId") restaurantId: string,
    @Body() payload: unknown,
  ) {
    try {
      const result = await this.posHub.ingest(
        restaurantId,
        "csv_import",
        payload,
      );
      // ADR 0281, founder 2026-10-05: "Only 'the bell was rung'". Any member
      // of the house can run this import, so it is told what the till is told.
      return { ...result, bellNote: bellNoteForTill(result.bellNote) };
    } catch (error) {
      throw new HttpException(
        error.message || "Import failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * r109 onboarding g3: a till's item-sales export (date, item, qty, optional
   * net), owner or manager only. Saved to pos_sales_history, never as checks,
   * and it moves no stock (ADR 0281, amended 2026-11-27).
   */
  @Post("import/:restaurantId/history")
  @ApiOperation({
    summary: "Bring the till's last 90 days of item sales, without moving stock",
    description: "Body: { csv: string } — Square, Toast or Lightspeed item-sales export, up to 5 MB and 50,000 rows.",
  })
  async importHistory(
    @Req() req: Request & { user?: { userId?: string } },
    @Param("restaurantId") restaurantId: string,
    @Body() body: { csv?: unknown },
  ) {
    const userId = req.user?.userId;
    if (!userId) throw new HttpException("Sign in to bring the till's sales in.", HttpStatus.UNAUTHORIZED);
    return this.history.importHistory(userId, restaurantId, body?.csv);
  }

  /**
   * r112 onboarding g1: a week of what the house sold, per good, as a proposed
   * par ("a week of what you sold over D days"). Owner or manager of the
   * caller's own house only; nothing is written.
   */
  @Get("history/:restaurantId/par-proposals")
  @ApiOperation({ summary: "Pars proposed from the till's past sales (a week of what was sold)" })
  async historyParProposals(
    @Req() req: Request & { user?: { userId?: string; restaurantId?: string } },
    @Param("restaurantId") restaurantId: string,
  ) {
    const userId = this.historyCaller(req, restaurantId);
    return this.history.parProposals(userId, restaurantId);
  }

  /** "Keep these": the ticked pars, stamped as the house's own. */
  @Post("history/:restaurantId/pars")
  @ApiOperation({ summary: "Keep the ticked pars proposed from the till's past sales" })
  async keepHistoryPars(
    @Req() req: Request & { user?: { userId?: string; restaurantId?: string } },
    @Param("restaurantId") restaurantId: string,
    @Body() body: { items?: unknown },
  ) {
    const userId = this.historyCaller(req, restaurantId);
    return this.history.keepPars(userId, restaurantId, body?.items);
  }

  /** The till's past item names no good is linked to become match proposals. */
  @Post("history/:restaurantId/match")
  @ApiOperation({ summary: "Queue the till's unlinked past item names as match proposals" })
  async matchHistoryItems(
    @Req() req: Request & { user?: { userId?: string; restaurantId?: string } },
    @Param("restaurantId") restaurantId: string,
  ) {
    const userId = this.historyCaller(req, restaurantId);
    await this.history.assertCanUseHistory(userId, restaurantId, "link the till's past items to your goods");
    return this.catalogMatcher.pullAndMatch(restaurantId, HISTORY_SOURCE);
  }

  /**
   * The signed-in caller, for their own house only: the house in the path must
   * be the one the session names (houseOf), so a manager of one house cannot
   * read or set another's pars by changing the URL.
   */
  private historyCaller(
    req: Request & { user?: { userId?: string; restaurantId?: string } },
    restaurantId: string,
  ): string {
    const userId = req.user?.userId;
    if (!userId) throw new HttpException("Sign in to read the till's sales.", HttpStatus.UNAUTHORIZED);
    const house = req.user?.restaurantId;
    if (!house || house !== restaurantId) {
      throw new HttpException("This session is for another house.", HttpStatus.FORBIDDEN);
    }
    return userId;
  }

  // ==========================================================================
  // Who links a till button to a good (r113 onboarding-r113-7).
  //
  // Every route below that WRITES pos_item_mappings or its proposals decides
  // how much stock one sale draws, so each carries RolesGuard +
  // @Roles("owner", "manager"): the house's role from the access row
  // (jwt.strategy.ts, ADR 0162), exact, so staff, a role-less session and the
  // platform admin get 403 (ADR 0164, ADR 0317). The house itself was already
  // checked: JwtAuthGuard runs assertTenantMatch on :restaurantId. The reads
  // (mappings, proposals, sale-unit review, unresolved) stay open to the house.
  // Pinned by pos-mapping-writes-need-a-manager.spec.ts.
  // ==========================================================================

  @Get("mappings/:restaurantId")
  @ApiOperation({ summary: "List POS item → wine mappings" })
  async listMappings(@Param("restaurantId") restaurantId: string) {
    return this.posHub.listItemMappings(restaurantId);
  }

  @Post("mappings/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Create/update a POS item mapping",
    description:
      "Body: { source?, external_item_id?, item_name?, is_wine, master_wine_id?, inventory_id?, category? }. source '*' applies across providers. Replies with the saved row plus `past_sales`: the item's queued pos_unresolved_lines replayed through the live depletion path (keyed, never twice), counted, with a `message`.",
  })
  async upsertMapping(
    @Param("restaurantId") restaurantId: string,
    @Body() body: any,
  ) {
    try {
      return await this.posHub.upsertItemMapping(restaurantId, body || {});
    } catch (error) {
      // ADR 0141: a refusal the service chose (403 foreign item, 422 failed
      // ownership read) reaches the caller as itself, not re-wrapped as a 400.
      if (error instanceof HttpException) throw error;
      throw new HttpException(
        error.message || "Mapping failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // ==========================================================================
  // Sale-unit review — read the evidence, a human writes the answer.
  //
  // Inherits the class-level @UseGuards(JwtAuthGuard) and is deliberately NOT
  // @Public(): the only unauthenticated route on this controller is the
  // provider webhook, which authenticates by HMAC instead. These three write
  // and read the mapping table that decides how much stock a sale depletes,
  // which is exactly the kind of route the catalog-match guard fix above was
  // added for.
  // ==========================================================================

  @Get("mappings/:restaurantId/sale-unit-review")
  @ApiOperation({
    summary:
      "Mappings whose sale volume the import cannot resolve, with the evidence to decide",
    description:
      "By default, every mapping whose sale volume the import cannot resolve now (no usable sale_volume_ml, and no sale_unit the linked inventory row can turn into one); with includeAnswered=true, every mapping. Each carries: the POS identity (item_name, external_item_id, source), its sale_unit and sale_volume_ml, the linked restaurant_inventory row (wine_name, bottle_size_ml, pour_size_ml, menu_price_current, menu_price_glass) or an inventory_link of 'unmapped'/'dangling' when there isn't one, and the observed POS line price from recent closed checks (count, min, max, latest). Observed price and bottle price are returned as separate raw numbers — no ratio, no suggested unit: sale_unit is never inferred (decision B36). `next_sale` states what applyStockEffects does to stock on the row's next sale as things stand: whole_bottle, volume (with its ml), or depletes_nothing with a reason and, when the line is queued, the pos_unresolved_lines reason it is queued under. It is a description of current behaviour, not a recommendation.",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  async saleUnitReview(
    @Param("restaurantId") restaurantId: string,
    @Query() query: ListSaleUnitReviewQueryDto,
  ) {
    try {
      return await this.mappingReview.listNeedingSaleUnit(restaurantId, {
        includeAnswered: query.includeAnswered,
        checkLimit: query.checkLimit,
      });
    } catch (error) {
      throw new HttpException(
        error.message || "Sale-unit review failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Post("mappings/:restaurantId/sale-unit")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Record sale units for many mappings in one pass",
    description:
      "Body: { items: [{ mapping_id, sale_unit, sale_volume_ml? }] }. sale_volume_ml is 10 to 30000 ml, null clears it, and leaving it out keeps what is stored. Each entry is applied independently — one bad id does not discard the rest — and the response reports per-entry ok/error. Only 'glass' and 'bottle' are accepted; the value written is the one sent, never derived.",
  })
  async setSaleUnitBatch(
    @Param("restaurantId") restaurantId: string,
    @Body() body: SetSaleUnitBatchDto,
  ) {
    try {
      return await this.mappingReview.setSaleUnitBatch(
        restaurantId,
        body.items,
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Sale-unit batch update failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * r115 drinks-g1: how many serves of its recipe one sale of a till button
   * is (a pitcher 4, a half pour 0.5). It changes what every later sale of
   * the button draws from stock and counts as sold, so it is an owner's or a
   * manager's write: RolesGuard is exact (ADR 0164), staff get 403 before
   * any read. The house is JwtAuthGuard's tenant match on :restaurantId, and
   * the service refuses a mapping of another house (403) and a button that
   * sells no recipe (422).
   */
  @Patch("mappings/:restaurantId/:mappingId/serves")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Set how many serves of its drink recipe one sale of a till button is",
    description:
      "Body: { serves_per_sale: number | null } — 0.25 to 50 in quarter steps, null for 1. Only on a button that names a recipe. Sales already booked keep the number they were stamped with.",
  })
  @ApiParam({ name: "mappingId", description: "pos_item_mappings.id" })
  async setServesPerSale(
    @Param("restaurantId") restaurantId: string,
    @Param("mappingId") mappingId: string,
    @Body() body: { serves_per_sale?: unknown },
  ) {
    return this.posHub.setServesPerSale(restaurantId, mappingId, body?.serves_per_sale ?? null);
  }

  @Post("mappings/:restaurantId/:mappingId/sale-unit")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Record the sale unit for one mapping",
    description:
      "Body: { sale_unit: 'glass' | 'bottle' }. Loads the existing row and changes only sale_unit, so the inventory link, is_wine and category survive the write.",
  })
  @ApiParam({ name: "mappingId", description: "pos_item_mappings.id" })
  async setSaleUnit(
    @Param("restaurantId") restaurantId: string,
    @Param("mappingId") mappingId: string,
    @Body() body: SetSaleUnitDto,
  ) {
    try {
      return await this.mappingReview.setSaleUnit(
        restaurantId,
        mappingId,
        body.sale_unit,
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Sale-unit update failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Post("catalog-match/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Pull the POS catalog and match it against inventory (decisions D32-39)",
    description:
      "Body: { source }. Pulls the POS-side catalog (only 'simpos' is wired today), matches every unmapped item against restaurant_inventory via external id / SKU / trigram tiers (thresholds shared with the invoice line-matcher), auto-maps at >=0.9 confidence when unambiguous, and queues everything else in pos_catalog_match_proposals. Never overwrites an existing mapping silently.",
  })
  async catalogMatch(
    @Param("restaurantId") restaurantId: string,
    @Body() body: { source?: string },
  ) {
    try {
      return await this.catalogMatcher.pullAndMatch(
        restaurantId,
        body?.source || "simpos",
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Catalog match failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("catalog-match/:restaurantId/proposals")
  @ApiOperation({
    summary: "List pending (or other-status) catalog match proposals",
  })
  async listProposals(
    @Param("restaurantId") restaurantId: string,
    @Query("status") status?: string,
  ) {
    return this.catalogMatcher.listProposals(restaurantId, status || "pending");
  }

  @Post("catalog-match/:restaurantId/proposals/approve")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Approve many proposals in one request, each with its sale unit",
    description:
      "Body: { items: [{ proposal_id, sale_unit?, sale_volume_ml? }] }. Each entry is applied independently and the response reports per-entry ok/error; an entry with neither sale_unit nor sale_volume_ml for a bottle-counted good fails with words, not a null link. The per-proposal route below is one request per wine, which makes the default 100-per-60s rate limit a function of menu size — the lens run lost 7 of 107 approvals to a 429 that way.",
  })
  async approveProposals(
    @Param("restaurantId") restaurantId: string,
    @Body() body: ApproveProposalsBatchDto,
  ) {
    try {
      return await this.catalogMatcher.approveProposalsBatch(
        restaurantId,
        body.items,
      );
    } catch (error) {
      throw new HttpException(
        error.message || "Approve failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Post("catalog-match/:restaurantId/proposals/:proposalId/approve")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Approve a proposal — writes the pos_item_mappings row",
    description:
      "Body (optional): { sale_unit?, sale_volume_ml? } — the answer to 'how much stock does one sale of this button remove?'. Written onto the same mapping row, so an approved item can actually deplete. When the good is counted in bottles (uom 'bottle' or unset), omitting both is refused with a 400 that says to pick bottle or glass (r115, DD-r114-25); for a good counted in another unit, omitted means null, not a guess (ADR 0011).",
  })
  async approveProposal(
    @Param("restaurantId") restaurantId: string,
    @Param("proposalId") proposalId: string,
    @Body() body: ApproveProposalDto,
  ) {
    try {
      return await this.catalogMatcher.approveProposal(
        restaurantId,
        proposalId,
        {
          sale_unit: body?.sale_unit ?? null,
          sale_volume_ml: body?.sale_volume_ml ?? null,
        },
      );
    } catch (error) {
      // ADR 0141: a foreign candidate item is refused as a 403, not a 400.
      if (error instanceof HttpException) throw error;
      throw new HttpException(
        error.message || "Approve failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Post("catalog-match/:restaurantId/proposals/:proposalId/reject")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Reject a proposal — leaves the item unmapped" })
  async rejectProposal(
    @Param("restaurantId") restaurantId: string,
    @Param("proposalId") proposalId: string,
  ) {
    try {
      return await this.catalogMatcher.rejectProposal(restaurantId, proposalId);
    } catch (error) {
      throw new HttpException(
        error.message || "Reject failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  @Get("unresolved/:restaurantId")
  @ApiOperation({
    summary: "POS lines that arrived and moved no stock, folded per button",
    description:
      "The open `pos_unresolved_lines` queue (decision B20), grouped by (source, external_item_id, item_name, reason) with occurrences, units and revenue per button. `reason` is 'unmapped' (we do not know what the button is) or 'no_sale_volume' (we do, but not how much one sale removes). This table has had a writer since B20 and no reader in the product until now — a queue nobody can see is the dropped line B20 exists to prevent.",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  async listUnresolved(@Param("restaurantId") restaurantId: string) {
    try {
      return await this.mappingReview.listUnresolvedLines(restaurantId);
    } catch (error) {
      throw new HttpException(
        error.message || "Unresolved-line read failed",
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  /**
   * A check's cost and margin are the house's purchase side, so this read is
   * an owner's or a manager's (the line `seesHouseAmounts` draws: staff see
   * counts, not money). `RolesGuard` is exact (ADR 0164): staff, a role-less
   * session and `admin` get 403 before any consumption row is read. The class
   * guard stays `JwtAuthGuard` alone, so no other pos-hub route changes.
   * Found by the B2 merge-train walk (2026-12-04): a staff session read
   * revenue 12, cost 3.5, margin 8.5, marginPct 70.8 here. Pinned by
   * `check-margin-needs-a-manager.spec.ts` and `route-access.expected.json`.
   */
  @Get("check-margin/:restaurantId/:checkId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "A check's wine cost and margin, from the cost kept when each line sold",
    description:
      "Reads wine_consumption_log.cost_at_sale, written at sale time, never a lot. A later invoice does not move it. Lines booked before costs were kept, or with no recorded cost, say 'cost not kept' and stay out of the totals.",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  @ApiParam({ name: "checkId", description: "The till's check id" })
  async checkMargin(
    @Param("restaurantId") restaurantId: string,
    @Param("checkId") checkId: string,
    @CurrentUser() user: { role?: string | null },
  ) {
    // A check's cost and margin is the house's money: the same gate as the
    // vendor-prices and sealed-changes reads. Refused before any read, so a
    // staff call costs no database call. The house itself is JwtAuthGuard's
    // assertTenantMatch (path :restaurantId against the token).
    if (!holdsHouseMoney(user?.role ?? null)) {
      throw new ForbiddenException(
        "A check's cost and margin is the house's money, so an owner or a manager reads it.",
      );
    }
    try {
      return await this.posHub.getCheckMargin(restaurantId, checkId);
    } catch (error) {
      throw new HttpException(
        error.message || "Check margin read failed",
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  /**
   * RUNG UNDER COST (r114 invoices-g4): the till buttons that took less than
   * they cost over the last 7 or 30 house days, with the worst check of each.
   * The house's money, so owner and manager (RolesGuard, exact) and the same
   * holdsHouseMoney refusal as the check margin, before any read. The house
   * is JwtAuthGuard's assertTenantMatch (path :restaurantId against the
   * token). No time zone is a 422 in words: the days would have no edges.
   */
  @Get("under-cost/:restaurantId")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Till buttons that rang under their cost, over 7 or 30 house days",
    description:
      "Each check read as its check margin reads it (like with like, cost kept at sale). Comps are 'given', apart; tax-withheld, uncosted and discount-not-stated lines are counted apart.",
  })
  @ApiParam({ name: "restaurantId", description: "Restaurant UUID" })
  async underCost(
    @Param("restaurantId") restaurantId: string,
    @Query("days") days: string | undefined,
    @CurrentUser() user: { role?: string | null },
  ) {
    if (!holdsHouseMoney(user?.role ?? null)) {
      throw new ForbiddenException(
        "What the till took against what it cost is the house's money, so an owner or a manager reads it.",
      );
    }
    const n = days === undefined || days === "" ? 30 : Number(days);
    if (n !== 7 && n !== 30)
      throw new HttpException("Ask for days=7 or days=30.", HttpStatus.BAD_REQUEST);
    try {
      return await this.posHub.getUnderCost(restaurantId, n);
    } catch (error) {
      if (error instanceof NoHouseZone) throw new UnprocessableEntityException(error.message);
      throw new HttpException(
        (error as Error).message || "The under-cost read failed",
        HttpStatus.BAD_GATEWAY,
      );
    }
  }
}
