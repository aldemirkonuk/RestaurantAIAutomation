import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  Logger,
} from "@nestjs/common";
import { leaveOutThePaper, wantsSummary } from "./list-summary";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { Roles } from "../../auth/decorators/roles.decorator";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import { DatabaseService } from "../../database/database.service";
import { DocumentIntakeService } from "./document-intake.service";
import { houseIdsFor } from "./house-ids";
import {
  verifiedCsv,
  verifiedLinesCsv,
  type ExportRow,
} from "./documents-export";
import {
  readClassedLines,
  readPurchasesByCategory,
} from "./purchases-by-category";
import { houseVendor, readDepositsHeld } from "./deposits-held";
import {
  ApplyExtractionDto,
  CorrectFieldDto,
  UploadDocumentDto,
  VerifyFieldDto,
} from "./dto/documents.dto";
import { CanonicalDocumentService } from "../canonical/canonical-document.service";
import {
  parsedFromDocumentRows,
  readSnapshot,
} from "../canonical/from-document-rows";
import { DeliverySpineService } from "../canonical/delivery-spine.service";
import { DocumentCorrectionService } from "../canonical/document-correction.service";
import { createHash } from "node:crypto";
import { composePages, ComposePagesError } from "./compose-pages";
import { looksLikeEdi832 } from "../../distributor-feed/parse-edi832";
import { DISTRIBUTORS } from "../../distributor-feed/distributor-feed.registry";
import { CatalogIngestService } from "../../distributor-feed/catalog-ingest.service";
import { OrganizationsService } from "../../organizations/organizations.service";
import { isIso4217, notACurrencyBecause } from "../../common/iso-4217";
import { documentMoneyState } from "./invoice-currency";
import { filedAtSentence, rateProblem, roundRate } from "./fx-convert";
import { DeliveryService } from "../canonical/delivery.service";
import { CorrectionRecost, DeliveryStockService } from "../canonical/delivery-stock.service";
import { movesCost } from "../canonical/correction-overlay";
import { LineMappingService } from "../canonical/line-mapping.service";
import { DoorCountDto } from "../dto/deliveries.dto";
import { paperForTheDoor, PaperForDoor } from "./door-count-paper";
import { SealChallengeService } from "../../common/seal/seal-challenge.service";
import {
  DEFAULT_MOVE_THRESHOLD_PCT,
  addPerBottle,
  money,
  perBottlePrinted,
  printedPriceMove,
  type PrintedLine,
} from "./price-move";
import { latestPerSale, readEveryPage, settledSales, summariseChanges, checkOfNotes, type CheckRow, type RestatementRow, type RevaluationRow, type SaleRow, type SettlementRow, type SettledSale, type TableRow } from "./sealed-changes";
import { summariseCoverage, type CoverageRow, type EstimateDelivery } from "./sale-cost-coverage";
import { readLastPrintedPrices, type Earlier } from "./last-printed-prices";
import { MoversReadError, readPriceMovers, serializeMovers, windowProblem } from "./price-movers.reader";
import { RecipeImpactError, readRecipeImpact } from "./recipe-impact.reader";
import { RecipesService } from "../../recipes/recipes.service";
import {
  DOCUMENT_SEAL_SUBJECT_KIND,
  DocumentSealAct,
  FIELD_VERIFY_VERDICT,
  documentCurrencySealArgs,
  documentFieldCorrectSealArgs,
  documentFieldVerifySealArgs,
  documentLineEditSealArgs,
  documentVerifySealArgs,
} from "./document-seal";
import { CORRECTABLE_PATHS, splitPath } from "../canonical/correctable-paths";
import { tieOutStatement, overlayHeaderCorrections, HeaderCorrection, TieOutPaper } from "./statement-tieout";
import type { ParsedStatementEntry } from "./parsed-document";
import {
  assertHoldsHouseMoney,
  doorEchoOf,
  holdsHouseMoney,
  withholdCanonicalAmounts,
  withholdCorrectionAmounts,
  withholdLineAmounts,
  withholdListedAmounts,
  withholdSpineDocumentAmounts,
} from "./document-money-gate";

/**
 * The document columns a verify seal is taken over, as ONE literal string.
 *
 * A module-level `const` of literal names IN THIS FILE, rather than an import
 * from `document-seal.ts`: `scripts/check_read_columns_exist.py` resolves a
 * const only within the file that reads it, so an imported list would count as
 * an unreadable read — a `.select()` nobody is checking. `document-seal.spec.ts`
 * asserts that every field the seal functions touch is named here, so the pure
 * module and this list cannot drift apart in silence.
 */
export const DOCUMENT_SEAL_DOC_COLUMNS =
  "id, status, doc_type, currency, doc_number, doc_date, total, freight, fuel_surcharge, split_case_fee, delivery_fee, deposit_total, tax, other_charges, discount_total";

/**
 * r114 N-4: a till report (doc_type sales_report, #3025) is not a bill. It has
 * no purchase lines, so verifying it posts nothing, but a "verified" till
 * report reads as a paper someone stood behind as a purchase. `doc_type` is
 * read with the seal columns only to refuse it here; it is not hashed.
 */
export const TILL_REPORT_NOT_VERIFIED =
  "This paper is the till's report of a day's sales, not a bill, so it is not verified and nothing was sealed. Bring its day in from the till report on this paper instead.";

/** The line columns a verify seal is taken over. See above for why it is here. */
export const DOCUMENT_SEAL_LINE_COLUMNS =
  "id, line_no, qty, uom, pack_size, qty_bottles, free_goods_qty, unit_price, line_total, allowance, description, vintage, vendor_sku";

/**
 * `fullName`, `name` and `email` are read for ONE purpose: an admitted class-C
 * price names the person who handed the catalogue over, as the session named
 * them. All three optional because a token that carries none of them is a real
 * state, and the row then says the name is unknown rather than inventing one.
 *
 * `name` IS THE FIELD THE SESSION ACTUALLY HAS, and it was missing from this
 * type until 2026-09-06. `JwtStrategy.validate` (`auth/strategies/
 * jwt.strategy.ts:55-69`) returns `{ userId, email, name, role, restaurantId,
 * … }` and sets no `fullName` anywhere in this gateway, so `uploadedByName`
 * below carried the uploader's EMAIL ADDRESS while claiming to be a name —
 * silently, because the fallback made it look deliberate. The same defect was
 * measured and fixed on `distributor-feed.controller.ts` on 2026-09-05 and
 * named there as still open here (ADR 0126 §7); this is that one line.
 */
type AuthedUser = {
  userId: string;
  restaurantId: string;
  fullName?: string;
  name?: string;
  email?: string;
  /**
   * The role in the token's house, which `JwtStrategy` re-derives from the
   * access row per request. Read by `assertHoldsHouseMoney` and the upload's
   * door echo (`document-money-gate.ts`). Absent or null holds no money.
   */
  role?: string | null;
};

/** The house shape (`procurement.service.ts`, `vendor-intel.controller.ts`). */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A path param that is not a uuid is the CALLER'S mistake, and it is caught
 * here rather than by Postgres.
 *
 * Every `:id` and `:lineId` on this controller lands in a `uuid` column. Passed
 * a malformed one, PostgREST answers `22P02 invalid input syntax for type uuid`,
 * the route's catch-all turns that into a 500, and the caller is told the server
 * broke when nothing did. Measured on the slice 4 live re-drive against
 * `…/lines/:lineId/link-item`, and its `link`, `PATCH lines/:lineId` and
 * `line-mappings` siblings all carried the same hole.
 *
 * This runs BEFORE the handler's `try`, so the 400 cannot be re-wrapped as a
 * 500 by the catch that exists for real failures.
 */
function requireUuid(value: string, label: string): void {
  if (typeof value === "string" && UUID_RE.test(value)) return;
  throw new HttpException(
    `The ${label} in this address is not an id we can read: "${value}".`,
    HttpStatus.BAD_REQUEST,
  );
}

/** Another vendor's price counts for this long (r108 g14). */
const OTHER_VENDOR_DAYS = 180;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Vendor documents — upload, review, and the four-way match's evidence base.
 *
 *   POST /procurement/documents          upload/photograph a document (extract only)
 *   GET  /procurement/documents          list, newest first
 *   GET  /procurement/documents/:id      one document with its lines
 *   POST /procurement/documents/:id/verify   a human confirms the extraction
 *
 * EXTRACTION IS NOT APPLICATION. Every route here reads or annotates a document.
 * None of them writes stock, cost or an order — applying a document to a
 * delivery goes through verifyReceipt, where the match engine runs and a human
 * accepts the outcome. The dead InvoiceScannerModal this supersedes posted to
 * /invoices/:id/add-to-inventory, which would have stocked whatever a model read
 * off a photograph without the match ever running.
 *
 * restaurantId comes from the token on every route, never from the request.
 *
 * THE DOOR IS OPEN; THE DESK IS NOT. `JwtAuthGuard` is the only class guard,
 * because the upload and the door count are the delivery door and staff use
 * them. Eleven handlers here — the field-correct and field-verify seal mints
 * and their writes, `extraction`, `match`, the order-line `link`, the
 * line-edit seal mint and its write, and the verify seal mint and its write —
 * refuse a session that does not hold the house's money
 * (`assertHoldsHouseMoney`, `document-money-gate.ts`) before any seal is
 * minted, redeemed or read. The upload answers a non-holder with the door's
 * keys only and `amountsWithheld: true`.
 *
 * One read is refused on the route itself: `GET :id/price-moves` answers the
 * house's landed lot cost, so it carries `RolesGuard` + `@Roles("owner",
 * "manager")` on the method, the receiving queue's pattern. The class guard
 * is still `JwtAuthGuard` alone.
 *
 * NOT COVERED, for every caller staff included:
 * - The upload still pairs. `ingest` → `linkAndMatch` links the document to a
 *   caller-supplied `orderId` (or, without one, to the order whose number the
 *   paper prints) and persists exact-SKU line pairings. `link()` does not check
 *   that the `orderId` is this house's order. Filed OPEN in
 *   `.planning/tech-debt.d/2026-10-07-fix-document-money-writes-for-holders.md`.
 * - `link-item` stays open, but it is not price-free: the `inventory_id` it
 *   writes decides which item `finalise_delivery_cost` prices
 *   (`line-mapping.service.ts`, the link door's doc). Leaving it open is safe
 *   only once the deliveries verify is a holder's act, which is still OPEN in
 *   the same file.
 */
@ApiTags("procurement-documents")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("procurement/documents")
export class DocumentsController {
  private readonly logger = new Logger(DocumentsController.name);

  constructor(
    private readonly intake: DocumentIntakeService,
    private readonly db: DatabaseService,
    private readonly canonical: CanonicalDocumentService,
    private readonly spine: DeliverySpineService,
    private readonly corrections: DocumentCorrectionService,
    private readonly catalogIngest: CatalogIngestService,
    // WHO the caller is AT THIS HOUSE, for the deliberate currency change
    // (founder, 2026-09-06). `OrganizationsModule` is already a
    // `ProcurementModule` import for the approval gate, so this adds no edge to
    // the module graph and no `forwardRef`.
    private readonly organizations: OrganizationsService,
    private readonly deliveries: DeliveryService,
    private readonly deliveryStock: DeliveryStockService,
    private readonly mapping: LineMappingService,
    // THE SEAL ON THE THREE WRITE ACTS (founder, 2026-09-06, batch 64:
    // "Decide as a module: seal all three"). `SealModule` is already a
    // `ProcurementModule` import for the order seal, so this adds no edge to
    // the module graph. See `document-seal.ts` for what each act binds.
    private readonly seals: SealChallengeService,
    // r113 (DD-r111-34): the receipts preview prices a drink through the
    // sheet's own derivation. RecipesModule imports Database and Auth only,
    // so this adds no cycle.
    private readonly recipes: RecipesService,
  ) {}

  /**
   * Redeem the seal one of the three sealed acts has to carry back, or refuse in
   * the seal's own words.
   *
   * ONE HELPER, THREE ACTS, and the shape is `payment-methods.controller.ts`'s
   * `assertSealed` deliberately: a second policy for redeeming is a second
   * opinion about what "exactly once" means.
   *
   * AN ABSENT SEAL IS REFUSED BEFORE THE DOCUMENT IS READ. `readArgs` is only
   * called when a token was actually sent. Reading first would answer a caller
   * with no seal with whatever the read said — when the table is unreachable,
   * that is a 500 about Postgres rather than the sentence telling them to begin
   * the hold, and when the document is another house's it is a 404 that leaks
   * nothing but teaches nothing either. The cheap, certain refusal comes first.
   */
  private async assertSealed(
    user: AuthedUser,
    documentId: string,
    act: DocumentSealAct,
    challenge: string | undefined,
    readArgs: () => Promise<Record<string, unknown>>,
  ): Promise<void> {
    const present = (challenge ?? "").trim().length > 0;
    const args = present ? await readArgs() : {};
    await this.seals.redeem({
      restaurantId: user.restaurantId,
      actorUserId: user.userId,
      subjectKind: DOCUMENT_SEAL_SUBJECT_KIND,
      subjectId: documentId,
      action: act,
      args,
      challenge: challenge ?? null,
    });
  }

  /**
   * Mint the seal for one act on one document, at the moment the gesture BEGINS.
   *
   * The three mint routes below all land here. A token fetched at the moment of
   * the write would be one more thing the same request asked for itself, which
   * is the assertion model with extra steps (founder, 2026-09-04; ADR 0116
   * addendum) — so the pages call these when the hold STARTS, and
   * `HoldToApprove`/`SwipeToConfirm`'s `onChallenge` is what guarantees it.
   */
  private async mintSeal(
    user: AuthedUser,
    documentId: string,
    act: DocumentSealAct,
    args: Record<string, unknown>,
  ): Promise<{ challenge: string; expiresAt: string; act: string }> {
    const issued = await this.seals.issue({
      restaurantId: user.restaurantId,
      actorUserId: user.userId,
      subjectKind: DOCUMENT_SEAL_SUBJECT_KIND,
      subjectId: documentId,
      action: act,
      args,
    });
    return {
      challenge: issued.challenge,
      expiresAt: issued.expiresAt,
      act: issued.action,
    };
  }

  /**
   * The facts a VERIFY seal is taken over: the whole transcription.
   *
   * ONE READER, used by the mint and by the redemption. Two readers is how issue
   * and redemption learn to disagree, and the disagreement would surface as a
   * refusal nobody could explain.
   *
   * A FAILED READ IS NEVER AN EMPTY ONE (ADR 0067). supabase-js resolves
   * `{ data, error }` and never throws, so an outage here would otherwise hash
   * "a document with no lines" — and a seal minted over that would be redeemable
   * against a document whose lines had simply not loaded.
   */
  private async readVerifySealArgs(
    documentId: string,
    restaurantId: string,
  ): Promise<Record<string, unknown>> {
    const client = this.db.getClient();
    const { data: doc, error: docError } = await client
      .from("procurement_documents")
      .select(DOCUMENT_SEAL_DOC_COLUMNS)
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (docError)
      throw new HttpException(
        `This document could not be read, so nothing was sealed and nothing was changed: ${docError.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (!doc) throw new HttpException("Not found", HttpStatus.NOT_FOUND);
    // Both the mint and the write read these args, so a till report is refused
    // before any seal is issued, in words (r114 N-4).
    if ((doc as { doc_type?: unknown }).doc_type === "sales_report")
      throw new HttpException(TILL_REPORT_NOT_VERIFIED, HttpStatus.CONFLICT);

    const { data: lines, error: linesError } = await client
      .from("procurement_document_lines")
      .select(DOCUMENT_SEAL_LINE_COLUMNS)
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId);
    if (linesError)
      throw new HttpException(
        `This document's lines could not be read, so nothing was sealed and nothing was changed: ${linesError.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

    return documentVerifySealArgs(
      doc as Record<string, unknown>,
      (lines ?? []) as Record<string, unknown>[],
    );
  }

  /**
   * The facts a LINE EDIT seal is taken over: the document's status, the line as
   * it stands, and the correction about to be written to it.
   *
   * The PATCH comes from the caller at both ends and is canonicalised by
   * `documentLineEditSealArgs`, so the mint and the write have to name the same
   * correction. Everything else is read here.
   */
  private async readLineEditSealArgs(
    documentId: string,
    lineId: string,
    restaurantId: string,
    patch: Record<string, unknown> | null | undefined,
  ): Promise<Record<string, unknown>> {
    const client = this.db.getClient();
    const { data: doc, error: docError } = await client
      .from("procurement_documents")
      .select("id, status")
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (docError)
      throw new HttpException(
        `This document could not be read, so nothing was sealed and nothing was changed: ${docError.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (!doc) throw new HttpException("Not found", HttpStatus.NOT_FOUND);

    const { data: line, error: lineError } = await client
      .from("procurement_document_lines")
      .select(DOCUMENT_SEAL_LINE_COLUMNS)
      .eq("id", lineId)
      .eq("document_id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (lineError)
      throw new HttpException(
        `This line could not be read, so nothing was sealed and nothing was changed: ${lineError.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

    return documentLineEditSealArgs({
      documentId,
      lineId,
      status: (doc as { status?: unknown }).status ?? null,
      line: (line as Record<string, unknown> | null) ?? null,
      patch,
    });
  }

  /**
   * The facts a CURRENCY RESTATEMENT seal is taken over: the code the document
   * carries NOW, the code being written, and the document's status.
   */
  private async readCurrencySealArgs(
    documentId: string,
    restaurantId: string,
    next: string,
  ): Promise<Record<string, unknown>> {
    const { data: doc, error } = await this.db
      .getClient()
      .from("procurement_documents")
      .select("id, status, currency")
      .eq("id", documentId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error)
      throw new HttpException(
        `This document could not be read, so nothing was sealed and nothing was changed: ${error.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (!doc) throw new HttpException("Not found", HttpStatus.NOT_FOUND);
    return documentCurrencySealArgs({
      documentId,
      status: (doc as { status?: unknown }).status ?? null,
      previous: (doc as { currency?: string | null }).currency ?? null,
      next,
    });
  }

  /**
   * The canonical document, for a seal on one of the two canonical-face acts.
   *
   * ONE READER, and it is the SAME ONE the write uses.
   * `DocumentCorrectionService.append` opens with this exact call, so what the
   * seal hashes and what the correction is appended to are the same object built
   * the same way. A second reader here — a raw `.select()` on the columns, say —
   * would hash something adjacent to what gets corrected, and the two would
   * disagree the first time a replayed correction moved a derived figure.
   *
   * A FAILED READ IS NEVER AN EMPTY DOCUMENT (ADR 0067). `buildFromDocumentId`
   * resolves `{ ok: false, error }` and never throws, so this maps the two
   * outcomes apart in the same words the correction door itself uses: the
   * tenant-scoped miss is a 404, everything else is a 500 that says nothing was
   * sealed and nothing was changed.
   */
  private async readCanonicalForSeal(
    documentId: string,
    restaurantId: string,
  ): Promise<{ revision: number | null; layer1: unknown }> {
    const built = await this.canonical.buildFromDocumentId(
      restaurantId,
      documentId,
    );
    if (!built.ok) {
      if (built.error.includes("not found"))
        throw new HttpException("Not found", HttpStatus.NOT_FOUND);
      throw new HttpException(
        `This document could not be read, so nothing was sealed and nothing was changed: ${built.error}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return { revision: built.value.revision, layer1: built.value.layer1 };
  }

  /**
   * The facts a FIELD CORRECTION seal is taken over: the revision being
   * corrected, in full, plus the path and value about to be appended to it.
   */
  private async readFieldCorrectSealArgs(
    documentId: string,
    restaurantId: string,
    path: string,
    value: unknown,
  ): Promise<Record<string, unknown>> {
    const { revision, layer1 } = await this.readCanonicalForSeal(
      documentId,
      restaurantId,
    );
    return documentFieldCorrectSealArgs({
      documentId,
      revision,
      layer1,
      path,
      value,
    });
  }

  /**
   * The facts a FIELD TICK seal is taken over: the field's path, the value the
   * person was looking at, whether the document carries that field at all, and
   * the verdict.
   *
   * The envelope is read through `CORRECTABLE_PATHS` — the same closed registry
   * `verifyField` validates the path against — rather than by walking the object
   * with a dotted string, which is the prototype-pollution door that registry
   * exists to keep shut. A path the registry does not hold is `fieldPresent:
   * false` here and a 400 from the write; the seal invents no field to hash.
   */
  private async readFieldVerifySealArgs(
    documentId: string,
    restaurantId: string,
    path: string,
  ): Promise<Record<string, unknown>> {
    const { layer1 } = await this.readCanonicalForSeal(documentId, restaurantId);
    const parsed = splitPath(path);
    const spec = parsed ? CORRECTABLE_PATHS[parsed.template] : undefined;
    const envelope =
      parsed && spec
        ? spec.read(
            layer1 as Parameters<typeof spec.read>[0],
            parsed.line,
          )
        : null;
    return documentFieldVerifySealArgs({
      documentId,
      path,
      fieldPresent: !!envelope,
      value: envelope ? (envelope.value ?? null) : null,
      verdict: FIELD_VERIFY_VERDICT,
    });
  }

  /**
   * Sign the stored original for viewing, or say why it could not be signed.
   *
   * Shared by `GET :id` and `GET :id/canonical` so the two panes cannot drift:
   * the canonical page's `OriginalPane` and the receipts page's `PaperPane`
   * show the same object through the same one-hour link. `null` with a reason
   * beats `null` alone — "no file was stored" and "the file exists and could
   * not be signed" send a manager to two different places.
   */
  private async signOriginal(
    storagePath: string | null,
  ): Promise<{ imageUrl: string | null; reason: string | null }> {
    if (!storagePath)
      return {
        imageUrl: null,
        reason: "no original was stored for this document",
      };
    try {
      const { data: signed, error } = await this.db
        .getClient()
        .storage.from("vendor-attachments")
        .createSignedUrl(storagePath, 3600);
      if (error || !signed?.signedUrl)
        return {
          imageUrl: null,
          reason: `the stored original could not be signed: ${error?.message ?? "no URL returned"}`,
        };
      return { imageUrl: signed.signedUrl, reason: null };
    } catch (err) {
      return {
        imageUrl: null,
        reason: `the stored original could not be signed: ${err?.message ?? "unknown error"}`,
      };
    }
  }

  @Get(":id/canonical")
  @ApiOperation({
    summary: "One document as the canonical Mudavym document (ADR 0104)",
    description:
      "The three-layer canonical object, the delivery spine it sits on, the other documents on those deliveries, and a one-hour signed link to the original. READ-ONLY: no corrections, no claims, no writes of any kind. " +
      "A read that FAILED is reported in `failedRead` and the affected field is null — never an empty array, which would render as 'this document is on no delivery' (ADR 0067). `deliveries: []` is a real answer and means exactly that. " +
      "Open to every signed-in person at the house, because the door frame counts a paper's lines from it. A session that does not hold the house's money gets every amount blanked (`value: null`, no `as_printed`) with the shape kept, the spine documents without `total`, correction-log values on amounts blanked, money verdicts without their figures, and `amountsWithheld: true` at the root.",
  })
  async canonicalDocument(
    @Param("id") id: string,
    @CurrentUser() user: AuthedUser,
  ) {
    const built = await this.canonical.buildFromDocumentId(
      user.restaurantId,
      id,
      { door: true },
    );
    if (!built.ok) {
      // "not found" is a 404; anything else is a read that broke.
      if (built.error.includes("not found"))
        throw new HttpException("Not found", HttpStatus.NOT_FOUND);
      throw new HttpException(built.error, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    const [{ data: row, error: rowErr }, spine, log, { data: house, error: houseErr }] = await Promise.all([
      this.db
        .getClient()
        .from("procurement_documents")
        /**
         * NO `filename` COLUMN. `procurement_documents` has never had one — the
         * web client's `ProcurementDocument.filename` is a field the API shapes,
         * not a column — and naming it here made PostgREST answer 42703 for the
         * WHOLE select, which then reported a stored original as "no original
         * was stored" (measured 2026-09-04, before this line was corrected).
         * The name comes off the end of `storage_path`, which is where intake
         * put it.
         */
        .select(
          "storage_path, content_type, status, intake_verdict, intake_reason, source_channel, extraction_model, sha256, created_at, currency",
        )
        .eq("id", id)
        .eq("restaurant_id", user.restaurantId)
        .maybeSingle(),
      this.spine.forDocument(user.restaurantId, id),
      this.corrections.correctionLog(user.restaurantId, id),
      // The house's money, ROLE-FREE (r110 F2): a code is not money, and the
      // sheet needs it to say a foreign-money paper's real cause to staff, who
      // may not read /price-moves. Same column that route compares against.
      this.db.getClient().from("restaurants").select("currency").eq("id", user.restaurantId).maybeSingle(),
    ]);

    const failedRead: string[] = [];
    if (rowErr) failedRead.push(`document metadata: ${rowErr.message}`);
    if (houseErr) failedRead.push(`the house's money: ${houseErr.message}`);
    const code = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : "") || null;
    if (!spine.ok) failedRead.push(spine.error);
    if (!log.ok) failedRead.push(log.error);

    /**
     * When the metadata read FAILED there is no `storage_path` to sign — and
     * "we could not read where the file is" is not "there is no file". Saying
     * the second would send someone to look for paper that is sitting in the
     * bucket, so the two answers are kept apart here.
     */
    const original = rowErr
      ? {
          imageUrl: null,
          reason:
            "the document's stored-file metadata could not be read, so this screen cannot say whether an original exists",
        }
      : await this.signOriginal((row?.storage_path as string) ?? null);
    const storagePath = (row?.storage_path as string) ?? null;

    const deliveries = spine.ok ? spine.value : null;
    const siblings = deliveries
      ? Array.from(
          new Map(
            deliveries
              .flatMap((d) => d.documents)
              .filter((d) => d.documentId !== id)
              .map((d) => [d.documentId, d]),
          ).values(),
        )
      : null;

    /**
     * B4 verify 3 (2026-12-05): this read sent staff every price, tax and total
     * on the paper while `GET :id` withheld them. Same rule as that route and
     * the list (`holdsHouseMoney`), cut in `document-money-gate.ts`: the
     * canonical object keeps its shape with the amounts blanked, the spine's
     * documents lose their totals, a correction on an amount loses its values,
     * and the root says `amountsWithheld: true`. The read stays open to staff,
     * because the door frame counts a paper's lines from it (r24).
     */
    const holder = holdsHouseMoney(user?.role ?? null);
    const spineFor = (rows: typeof deliveries) =>
      holder || !rows
        ? rows
        : rows.map((d) => ({ ...d, documents: d.documents.map(withholdSpineDocumentAmounts) }));
    const shownSiblings = holder || !siblings ? siblings : siblings.map(withholdSpineDocumentAmounts);
    const shownLog = log.ok ? (holder ? log.value : log.value.map(withholdCorrectionAmounts)) : null;

    return {
      canonical: holder ? built.value : withholdCanonicalAmounts(built.value),
      /**
       * The paper's and the house's money codes, as /price-moves compares them
       * (trimmed, upper-cased). NULL is "not known or not read", never a match.
       */
      money: {
        paperCurrency: rowErr ? null : code((row as { currency?: unknown } | null)?.currency),
        houseCurrency: houseErr ? null : code((house as { currency?: unknown } | null)?.currency),
      },
      // NULL means the read failed and `failedRead` says so. An empty array
      // means the reads succeeded and this document is on no delivery — the
      // page then collapses the spine and shows the sheet alone.
      deliveries: spineFor(deliveries),
      siblings: shownSiblings,
      /**
       * ADR 0104 D5. NULL means the log could not be read and `failedRead` says
       * so; `[]` means the reads succeeded and nobody has corrected or verified
       * a field on this document. Collapsing the two would let a broken query
       * render as "this document has never been touched", which is the sentence
       * a vendor dispute gets argued from.
       */
      corrections: shownLog,
      original: {
        ...original,
        contentType: (row?.content_type as string) ?? null,
        // The last path segment intake wrote, not a column.
        filename: storagePath ? (storagePath.split("/").pop() ?? null) : null,
        // Page count is not derivable from any column we hold; it needs the
        // object itself. Stated as unknown rather than defaulted to 1.
        pages: null,
      },
      intake: {
        status: (row?.status as string) ?? null,
        verdict: (row?.intake_verdict as string) ?? null,
        reason: (row?.intake_reason as string) ?? null,
        sourceChannel: (row?.source_channel as string) ?? null,
        extractionModel: (row?.extraction_model as string) ?? null,
        sha256: (row?.sha256 as string) ?? null,
        createdAt: (row?.created_at as string) ?? null,
      },
      // Things that are true about this READ rather than about the document:
      // a schema lag, a partial failure. Absent when there is nothing to say.
      ...(built.notes?.length ? { notes: built.notes } : {}),
      ...(failedRead.length ? { failedRead } : {}),
      ...(holder ? {} : { amountsWithheld: true as const }),
    };
  }

  /**
   * Correct one layer-1 field (ADR 0104 D5).
   *
   * NOT AN EDIT. Layer 1 is append-only: this writes revision n+1 carrying the
   * whole corrected document and an audit row saying who changed what, from
   * what, to what and why. Both tables refuse UPDATE and DELETE by trigger, so
   * a correction can be superseded but never rewritten.
   *
   * Class-level `@UseGuards(JwtAuthGuard)` covers it; `restaurantId` comes from
   * the token and scopes the document read, so another tenant's id is a 404.
   */
  /**
   * Begin the hold on a field correction. Returns a one-time seal, once.
   *
   * THE PATH AND THE VALUE ARE IN THE BODY HERE TOO, and that is the point
   * rather than an inconvenience: the seal is taken over the correction about to
   * be made, so a token obtained to change the issue date cannot be spent to
   * change a unit price. The page sends the SAME body to both routes.
   *
   * `reason` may differ between the two calls and deliberately does not refuse
   * anything — it is what a person types ABOUT the decision, not the decision.
   */
  /**
   * MAY A SEAL BE MINTED FOR THIS PATH AT ALL — asked at the mint, in the
   * write's own words (auditor, 2026-09-11).
   *
   * `mintCurrencySeal` states the rule this restores: *"EVERYTHING THAT WOULD
   * REFUSE THE WRITE REFUSES THE SEAL FIRST ... A manager handed a seal that is
   * going to be refused a second and a half later learns that the seal is
   * decoration."* The two canonical-face mints shipped without it: a path
   * outside the closed registry minted a real token, and the write then refused
   * it 400 — so a person could be asked to hold a gesture that could never be
   * spent, which teaches exactly the lesson the ceremony exists to prevent.
   *
   * THE REGISTRY IS SHARED, THE SENTENCE IS THIS ROUTE'S. `splitPath` and
   * `CORRECTABLE_PATHS` are the same two the write validates against
   * (`DocumentCorrectionService.correct` / `.verifyField`), so the two ends
   * cannot drift apart as fields are added. The wording mirrors the write's and
   * adds the mint's own tail, the way the currency mint does, because "nothing
   * was sealed" is a different fact from "nothing was written".
   */
  private assertSealablePath(
    path: string | undefined,
    act: "field_correct" | "field_verify",
  ): void {
    const asked = String(path ?? "");
    const parsed = splitPath(asked);
    if (parsed && CORRECTABLE_PATHS[parsed.template]) return;
    const why = !parsed
      ? `\`${asked}\` is not a field path. Use a layer-1 field name (\`documentNumber\`, \`seller.name\`, \`totals.taxInclusiveAmount\`) or \`lines[n].field\`.`
      : act === "field_correct"
        ? `\`${asked}\` is not a correctable field. Correctable fields are: ${Object.keys(
            CORRECTABLE_PATHS,
          ).join(", ")}.`
        : `\`${asked}\` is not a verifiable field.`;
    throw new HttpException(
      `${why} Nothing was sealed and nothing was changed: a seal names the act it approves, and there is no act here to approve.`,
      HttpStatus.BAD_REQUEST,
    );
  }

  @Post(":id/corrections-seal-challenge")
  @ApiOperation({
    summary: "Mint the one-time seal a field correction has to carry back",
    description:
      "`challenge` (returned once, never stored in the clear), `expiresAt` and `act` — the act is `field_correct`, so this token cannot be spent on `POST :id/fields/verify`, on a line correction or on a verification. It is bound to this actor, this document, the REVISION being corrected in full, and the exact path and value asked for: a correction somebody else appended in between, or a line corrected on the /receipts face in between, refuses it. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async mintFieldCorrectSeal(
    @Param("id") id: string,
    @Body() body: CorrectFieldDto,
    @CurrentUser() user: AuthedUser,
  ): Promise<{ challenge: string; expiresAt: string; act: string }> {
    // The role FIRST: a person the write would refuse is never handed a seal
    // for it, whatever the path (`document-money-gate.ts`).
    assertHoldsHouseMoney(user, "field_correct");
    // Before the document is read and before anything is issued: a path the
    // write would refuse never becomes a token somebody can be asked to hold.
    this.assertSealablePath(body?.path, "field_correct");
    return this.mintSeal(
      user,
      id,
      "field_correct",
      await this.readFieldCorrectSealArgs(
        id,
        user.restaurantId,
        body?.path,
        body?.value ?? null,
      ),
    );
  }

  @Post(":id/corrections")
  @ApiOperation({
    summary:
      "Correct one field of the canonical document, behind a redeemed seal (ADR 0104 D5)",
    description:
      "Appends a new revision and an append-only correction row. The corrected value is replayed through the same mapper the read path uses, so the bottle-equivalent, the tie-out and every EN 16931 invariant follow it — a correction is never a cosmetic overlay. Takes a one-time seal in `X-Seal-Challenge`, minted by `POST :id/corrections-seal-challenge` when the hold begins and redeemed exactly once here (founder, 2026-09-11, batch 69). 400 names the field when the path is not in the closed correctable list; 409 means another correction landed first and nothing was written. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async correctField(
    @Param("id") id: string,
    @Body() body: CorrectFieldDto,
    @CurrentUser() user: AuthedUser,
    // The same header the other four document acts carry, and the same header
    // the order and payment writes carry. One thing for a caller to learn; the
    // act the token was minted for is what keeps them apart, not the shape.
    @Headers("x-seal-challenge") challenge?: string,
  ) {
    // The role before the seal, so a refused person spends no seal.
    assertHoldsHouseMoney(user, "field_correct");
    // BEFORE the write. An absent seal is refused before the document is read,
    // so a caller with no seal gets the sentence telling them to begin the hold
    // rather than whatever the read happened to say.
    await this.assertSealed(user, id, "field_correct", challenge, () =>
      this.readFieldCorrectSealArgs(
        id,
        user.restaurantId,
        body?.path,
        body?.value ?? null,
      ),
    );

    const result = await this.corrections.correct(
      user.restaurantId,
      id,
      user.userId,
      { path: body.path, value: body.value ?? null, reason: body.reason },
    );
    if (!result.ok) throw new HttpException(result.error, result.status);
    if (!movesCost(body.path)) return result.value;
    // r109 (DD-r108-20): a correction to the paper's money re-costs the lots
    // it settled. The revision has landed and stands whatever happens here, so
    // a failure comes back in words beside it, never as a failed correction.
    let recost: { ok: true; value: CorrectionRecost } | { ok: false; error: string };
    try {
      const r = await this.deliveryStock.recostAfterCorrection(
        user.restaurantId,
        id,
        result.value.revision,
        user.userId,
        body.path,
      );
      recost = r.ok ? r : { ok: false, error: r.error };
    } catch (e) {
      recost = { ok: false, error: `the correction stands, but its cost could not be re-run: ${(e as Error).message}` };
    }
    return { ...result.value, recost };
  }

  /**
   * The per-field `verified_by` tick (ADR 0104 D5).
   *
   * A human standing behind a value they did NOT change. The field's `source`
   * stays whatever it was — an extracted number that a manager confirmed is
   * still an extracted number, now with a name against it.
   */
  /**
   * Begin the hold on a field tick. Returns a one-time seal, once.
   *
   * The seal is taken over the value AS SHOWN, because that is the whole content
   * of the assertion: a tick says a human looked at THIS number and stands
   * behind it. A token minted while the field read 142,00 cannot be spent after
   * somebody corrected it to 132,00 — the person's name would otherwise stand
   * against a figure they never saw, which is the same hole the document-wide
   * `verify` seal closes at document granularity.
   */
  @Post(":id/fields/verify-seal-challenge")
  @ApiOperation({
    summary: "Mint the one-time seal a field tick has to carry back",
    description:
      "`challenge` (returned once, never stored in the clear), `expiresAt` and `act` — the act is `field_verify`, so this token cannot be spent on a correction or on the document-wide verification. Bound to this actor, this document, the field's path, the value it shows now, whether the document carries that field at all, and the verdict being recorded. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async mintFieldVerifySeal(
    @Param("id") id: string,
    @Body() body: VerifyFieldDto,
    @CurrentUser() user: AuthedUser,
  ): Promise<{ challenge: string; expiresAt: string; act: string }> {
    assertHoldsHouseMoney(user, "field_verify");
    this.assertSealablePath(body?.path, "field_verify");
    return this.mintSeal(
      user,
      id,
      "field_verify",
      await this.readFieldVerifySealArgs(id, user.restaurantId, body?.path),
    );
  }

  @Post(":id/fields/verify")
  @ApiOperation({
    summary:
      "Tick one field as verified by a human, behind a redeemed seal (ADR 0104 D5)",
    description:
      "Records `verified_by` and `verified_at` on one field's envelope as a new revision, with an append-only row of kind `verification`. The value and its `source` are unchanged. Takes a one-time seal in `X-Seal-Challenge`, minted by `POST :id/fields/verify-seal-challenge` when the hold begins and redeemed exactly once here (founder, 2026-09-11, batch 69): the value somebody is standing behind has to be the one they read. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async verifyFieldTick(
    @Param("id") id: string,
    @Body() body: VerifyFieldDto,
    @CurrentUser() user: AuthedUser,
    @Headers("x-seal-challenge") challenge?: string,
  ) {
    assertHoldsHouseMoney(user, "field_verify");
    await this.assertSealed(user, id, "field_verify", challenge, () =>
      this.readFieldVerifySealArgs(id, user.restaurantId, body?.path),
    );

    const result = await this.corrections.verifyField(
      user.restaurantId,
      id,
      user.userId,
      { path: body.path },
    );
    if (!result.ok) throw new HttpException(result.error, result.status);
    return result.value;
  }

  /**
   * THE DOOR COUNT — a document we AUTHOR (ADR 0104 D2/D11, ADR 0103 A6).
   *
   * `POST /procurement/documents` reads a document somebody else wrote. This one
   * records what a person at the door SAYS they counted: `doc_type
   * receiving_advice`, `source manual`, `direction issued_by_us`, explicit lines,
   * an optional photograph as evidence, and no extraction at all — so
   * `extraction_confidence` is NULL rather than 0.
   *
   * WHY IT IS ITS OWN ROUTE AND NOT A BRANCH INSIDE THE UPLOAD DOOR. The upload
   * door's whole contract is "here are bytes, tell me what they say". A count
   * has no bytes to read and nothing to be confident about; folding it in would
   * have made `contentBase64` optional on a route whose only job is to receive
   * it, and every reader would then have to work out which kind of document a
   * given request was. The two doors are different sentences, so they are
   * different routes.
   *
   * A LINE NOBODY COUNTED IS ABSENT, NOT ZERO. There is no `notCounted` flag:
   * the lines somebody counted are submitted and the rest keep the canonical
   * `not counted` they already carry (ADR 0103 A6).
   */
  @Post("door-count")
  @ApiOperation({
    summary:
      "Record a door count as a receiving_advice document (ADR 0104 D11)",
    description:
      "Writes the count as OUR document, with the lines somebody actually counted and, optionally, one photograph as evidence. `createDelivery` makes the commercial event in the same call and attaches the count to it with the `door_count` role; `deliveryId` attaches it to an existing one. `forDocumentId` counts a paper: each line names the paper's line, takes its item, unit and size from it, and the delivery carries the paper and its one order. A counted line that names an item is booked on the delivery as provisional stock (ADR 0103 A1); `booking.notBooked` says why any other line was not.",
  })
  async doorCount(@Body() body: DoorCountDto, @CurrentUser() user: AuthedUser) {
    let photo: {
      bytes: Buffer;
      filename: string | null;
      mimeType: string | null;
    } | null = null;
    if (body.photoBase64) {
      let bytes: Buffer;
      try {
        bytes = Buffer.from(body.photoBase64, "base64");
      } catch {
        throw new HttpException(
          "photoBase64 is not valid base64",
          HttpStatus.BAD_REQUEST,
        );
      }
      if (!bytes.length)
        throw new HttpException(
          "photoBase64 decoded to no bytes. Send a photograph or send none — an empty one is a failed upload wearing the shape of evidence.",
          HttpStatus.BAD_REQUEST,
        );
      photo = {
        bytes,
        filename: body.photoFilename ?? null,
        mimeType: body.photoMimeType ?? null,
      };
    }

    // Row 1.3 at the door too: the count and the delivery it creates carry a
    // vendor and an order only when they are this house's.
    const ids =
      body.providerId || body.orderId
        ? await houseIdsFor(this.db.getClient(), user.restaurantId, {
            providerId: body.providerId ?? null,
            orderId: body.orderId ?? null,
          })
        : { providerId: null, orderId: null, refused: [] as string[] };

    /**
     * A COUNT OF A PAPER BOOKS BY THE PAPER (r24). Each line takes its item,
     * unit and size from the paper's own line; the delivery carries the paper
     * (so the vendor's side is on it and VERIFIED has a price) and the paper's
     * order. A paper already on one open delivery is counted onto THAT one, so
     * two receivers on a stale page do not make two deliveries of one truck.
     * Every refusal here comes before anything is written.
     */
    let paper: PaperForDoor | null = null;
    let targetDeliveryId = body.deliveryId ?? null;
    if (body.forDocumentId) {
      const read = await paperForTheDoor(
        this.db.getClient(),
        user.restaurantId,
        body.forDocumentId,
        body.lines,
        // The house-checked order, never the body's raw id: a paper with no
        // linked order takes this one as its own, so another house's order
        // id would otherwise land on this house's delivery (row 1.3).
        ids.orderId,
      );
      if (!read.ok) throw new HttpException(read.error, read.status);
      paper = read.value;
      if (!targetDeliveryId && body.createDelivery) {
        if (paper.openDeliveryIds.length > 1)
          throw new HttpException(
            `This paper is on ${paper.openDeliveryIds.length} open deliveries, so which truck this count is for cannot be told. Open the delivery and count there; nothing was recorded.`,
            HttpStatus.CONFLICT,
          );
        targetDeliveryId = paper.openDeliveryIds[0] ?? null;
      }
    }

    const result = await this.intake.recordDoorCount({
      restaurantId: user.restaurantId,
      providerId: ids.providerId,
      countedBy: user.userId,
      countedAt: body.countedAt ?? null,
      lines: paper ? paper.lines : body.lines,
      signedBy: body.signedBy ?? null,
      note: body.note ?? null,
      photo,
      countedFor: paper?.documentId ?? null,
    });
    /**
     * THE SAME COUNT TWICE IS A CONFLICT, AND IT NAMES THE DOCUMENT.
     *
     * 409, not 422. 422 says "I understood the request and cannot process this
     * content" — but the content is fine; it is the SECOND request for a state
     * that already exists, which is what 409 is for, and it lets a caller tell
     * "you already recorded this" from "your body is wrong" without parsing
     * prose. The document id travels in the message and in `documentId`, so the
     * receiver is taken to the count rather than told to type it again.
     */
    if (result.duplicate && result.documentId)
      throw new HttpException(
        `This count was already recorded as document ${result.documentId}. A re-count at a different moment is a different document — change the time it was counted, or open the one that exists.`,
        HttpStatus.CONFLICT,
      );
    if (result.error || !result.documentId)
      throw new HttpException(
        result.error ?? "the door count could not be recorded",
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

    let delivery: unknown = null;
    let differsOnLines: number | null = null;
    let deliveryId: string | null = null;
    if (targetDeliveryId) {
      const linked = await this.deliveries.linkDocument(
        user.restaurantId,
        targetDeliveryId,
        result.documentId,
        "door_count",
      );
      if (!linked.ok)
        throw new HttpException(
          // The COUNT landed. Saying "the door count failed" would send a
          // receiver to type it again on top of a document that already exists.
          `The door count was recorded as ${result.documentId} but could not be attached to delivery ${targetDeliveryId}: ${linked.error}`,
          linked.status,
        );
      delivery = linked.value.delivery;
      deliveryId = targetDeliveryId;
      if (paper) {
        // Already there is the usual case (the paper's own delivery).
        const carried = await this.deliveries.linkDocument(
          user.restaurantId,
          targetDeliveryId,
          paper.documentId,
          paper.role,
        );
        if (!carried.ok)
          throw new HttpException(
            `The door count was recorded as ${result.documentId} on delivery ${targetDeliveryId}, but the paper could not be put on it: ${carried.error}. Nothing was booked; count again once it is.`,
            carried.status,
          );
        delivery = carried.value.delivery;
      }
    } else if (body.createDelivery) {
      const created = await this.deliveries.create(
        user.restaurantId,
        user.userId,
        {
          orderId: paper ? paper.orderId : ids.orderId,
          providerId: ids.providerId,
          jurisdiction: body.jurisdiction ?? null,
          deliveredAt: body.countedAt ?? null,
          documents: [
            { documentId: result.documentId, role: "door_count" },
            ...(paper ? [{ documentId: paper.documentId, role: paper.role }] : []),
          ],
        },
      );
      if (!created.ok)
        throw new HttpException(
          `The door count was recorded as ${result.documentId} but the delivery could not be created: ${created.error}`,
          created.status,
        );
      delivery = created.value.delivery;
      differsOnLines = created.value.differsOnLines;
      deliveryId = created.value.delivery.id;
    }

    /**
     * STOCK IS BOOKED AT THE DOOR (ADR 0103 A1 / A5).
     *
     * The bottles are on the shelf and the staff can pour them; what nobody has
     * yet is a price, so the lots are `cost_state = provisional` and carry NO
     * unit cost — absent, never zero. Verification settles the cost later.
     *
     * A count with no delivery books nothing, and that is not a silent skip:
     * `booking` is null and the caller can see that the count was recorded as a
     * document without becoming stock. A line that names no item comes back in
     * `booking.notBooked` with its reason rather than being guessed onto a
     * shelf by its description.
     */
    let booking: unknown = null;
    if (deliveryId) {
      const booked = await this.deliveryStock.bookAtTheDoor(
        user.restaurantId,
        deliveryId,
        result.documentId,
        user.userId,
      );
      /**
       * A FAILED BOOKING DOES NOT FAIL THE COUNT — AND IS NOT HIDDEN EITHER.
       *
       * Measured live on 2026-09-06 against a database that did not yet carry
       * this stop's migration: the booking read failed, the endpoint answered
       * 500, and the response carried no `deliveryId` — although the count AND
       * the delivery were both already durable. The receiver's only move is to
       * press the button again, which then 409s on the content hash. The door's
       * whole promise is that one tap in a stairwell succeeds.
       *
       * So the count is 201 with the ids, and the booking's failure travels in
       * the receipt: `failed: true`, `bottlesMoved: 0`, and the reason in words.
       * That is the opposite of a silent success — a caller reading `booking`
       * at all sees the failure, and one ignoring it sees zero bottles moved,
       * never a number that did not happen.
       */
      booking = booked.ok
        ? booked.value
        : {
            failed: true,
            deliveryId,
            documentId: result.documentId,
            booked: [],
            notBooked: [],
            bottlesMoved: 0,
            error: booked.error,
          };
      if (!booked.ok)
        this.logger.error(
          `door count ${result.documentId} was recorded and attached to delivery ${deliveryId} but booked no stock: ${booked.error}`,
        );
    }

    return {
      documentId: result.documentId,
      document: result.parsed,
      delivery,
      // NULL = the count is a document and nothing more: no delivery, so no
      // stock. Never an empty booking receipt, which would read as "booked
      // nothing" (ADR 0103 A6).
      booking,
      // NULL = no comparison was possible (no order, or the read failed).
      // 0 = compared, and nothing differed. The two are never the same answer.
      differsOnLines,
      // The paper this count was of, and the order its delivery names.
      ...(paper ? { countedFor: { documentId: paper.documentId, orderId: paper.orderId } } : {}),
      ...(result.storageError ? { storageError: result.storageError } : {}),
      ...(ids.refused.length ? { linkRefused: ids.refused } : {}),
    };
  }

  @Post()
  @ApiOperation({
    summary: "Upload or photograph a vendor document",
    description:
      "Accepts base64 content for a PDF, image, EDI file, or e-invoice (UBL-TR XML, or a zip holding one, read field by field and kept once per ETTN). Classifies it (invoice / packing slip / credit memo / EDI 832 price list), extracts lines, and stores it for review. Writes no stock, cost or orders. Identical content is deduplicated per restaurant, so the same invoice arriving by email and by photo is one document. " +
      "AN EDI 832 PRICE CATALOGUE IS ALSO ADMITTED HERE (ADR 0126, batch 56) rather than at a door of its own: it is stored as a `price_list`, and when `distributorKey` names a measured distributor its lines are read against the price-code meanings a manager of this house has stated. The per-line outcome comes back in `catalog` — what was priced, and for each refused line the reason and the code that refused it. There is never a bare row count. The upload is open to every signed-in person at the house, because it is the delivery door. A session that does not hold the house's money gets `document` cut down to the keys the door reads (`docType`, `docNumber`, and per line `lineNo`, `qty`, `uom`, `packSize`, `qtyBottles`) and `amountsWithheld: true` at the root; owners and managers get the whole parse.",
  })
  async upload(
    @Body() body: UploadDocumentDto,
    @CurrentUser() user: AuthedUser,
  ) {
    let buffer: Buffer;
    let filename = body.filename ?? null;
    let mimeType = body.mimeType ?? null;
    if (body.pages !== undefined) {
      // ONE PAPER, MANY PAGES (r108 g13): the pages become one PDF here, so the
      // extractor and the dedup index see one paper, not one per photograph.
      if (body.contentBase64 !== undefined)
        throw new HttpException(
          "Send either contentBase64 or pages, not both.",
          HttpStatus.BAD_REQUEST,
        );
      try {
        buffer = await composePages(
          body.pages.map((p) => Buffer.from(p, "base64")),
        );
      } catch (e) {
        if (e instanceof ComposePagesError)
          throw new HttpException(e.message, HttpStatus.BAD_REQUEST);
        throw e;
      }
      filename = filename ?? "paper.pdf";
      mimeType = "application/pdf";
    } else {
      try {
        buffer = Buffer.from(body.contentBase64 ?? "", "base64");
      } catch {
        throw new HttpException(
          "contentBase64 is not valid base64",
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    if (!buffer.length)
      throw new HttpException("Document is empty", HttpStatus.BAD_REQUEST);

    // Proposal-receipt row 1.3: a vendor or order id from the body is kept
    // only when it is this house's. A foreign one is dropped and said; the
    // paper itself is never refused for it (`house-ids.ts`).
    const ids =
      body.providerId || body.orderId
        ? await houseIdsFor(this.db.getClient(), user.restaurantId, {
            providerId: body.providerId ?? null,
            orderId: body.orderId ?? null,
          })
        : { providerId: null, orderId: null, refused: [] as string[] };

    const result = await this.intake.ingest({
      restaurantId: user.restaurantId,
      providerId: ids.providerId,
      orderId: ids.orderId,
      source: body.source ?? (body.pages ? "photo" : "upload"),

      buffer,
      filename,
      mimeType,
      sourceRef: `user:${user.userId}`,
    });

    if (result.error)
      throw new HttpException(result.error, HttpStatus.UNPROCESSABLE_ENTITY);

    /**
     * The catalogue half.
     *
     * Run on the BYTES, not on `result.parsed`, and run even when the door
     * reports a duplicate: `ingest` returns `parsed: null` for a document it
     * has already stored, and a house re-uploading the same catalogue after
     * finally stating what its codes mean is the ordinary case, not an error.
     * The database's own unique index on (source_ref, content_hash) decides
     * what is genuinely new, so re-admitting is idempotent and the report says
     * how many rows were already there.
     *
     * The sha256 is recomputed here rather than plumbed back out of `ingest`:
     * it is the same one-line hash over the same bytes, and the provenance
     * stamped on each admitted row must be the FILE's hash, not a hash of the
     * text after decoding.
     */
    const text = buffer.toString("utf8");
    const catalog = looksLikeEdi832(text)
      ? await this.admitCatalogue(text, buffer, body, user, result.documentId)
      : null;

    // THE DOOR STAYS OPEN, ITS ANSWER DOES NOT CARRY THE MONEY. The upload
    // itself is never refused (ADR 0126: a role check here would lose paper
    // at the moment it arrives), but a session that does not hold the house's
    // money is sent back only the keys the door reads, and told so at the root
    // — an omitted price must not read as a paper that printed none.
    const holder = holdsHouseMoney(user.role ?? null);
    return {
      documentId: result.documentId,
      duplicate: result.duplicate,
      // The parse is returned so the receiving screen can show what was read
      // immediately, without a second round trip.
      document: holder ? result.parsed : doorEchoOf(result.parsed),
      ...(holder ? {} : { amountsWithheld: true }),
      // On file and not read: said to everybody, because the door's cut-down
      // echo carries no warnings.
      ...(result.unread ? { unread: result.unread } : {}),
      ...(catalog ? { catalog } : {}),
      // ADR 0104 D15 — and so is what resolving the vendor answered, refusals
      // included. Omitting a refusal would leave the caller unable to tell
      // `unresolved` from "resolution never ran".
      ...(result.vendor ? { vendor: result.vendor } : {}),
      // Proposal-receipt §3 row 1.4: a paper whose number this vendor already
      // has on file names the earlier paper, beside `duplicate: true`; a stamp
      // that did not land says so. Never "vendor matched, duplicate false".
      ...(result.duplicateOf ? { duplicateOf: result.duplicateOf } : {}),
      ...(result.vendorStampError
        ? { vendorStampError: result.vendorStampError }
        : {}),
      ...(ids.refused.length ? { linkRefused: ids.refused } : {}),
    };
  }

  /**
   * Price an 832's lines, or say in words why none of them was priced.
   *
   * A catalogue with no `distributorKey` is NOT an error and NOT a silent
   * nothing: the file is on the record, and the answer names the keys the
   * register holds so the person can send it again with one. Guessing the
   * sender from the file's own `N1*SU` was the rejected alternative — one
   * house's statement of what `CON` means is not a statement about another
   * distributor's paper.
   */
  private async admitCatalogue(
    text: string,
    buffer: Buffer,
    body: UploadDocumentDto,
    user: AuthedUser,
    documentId: string | null,
  ) {
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const receivedAt = new Date().toISOString();
    if (!body.distributorKey) {
      const known = Object.keys(DISTRIBUTORS).sort();
      return {
        distributorKey: null,
        sha256,
        documentId,
        uploadedBy: user.userId,
        uploadedAt: receivedAt,
        admitted: 0,
        refusedWhole:
          "This is an EDI 832 price catalogue and no sender was named with it, so not one line was priced. A price code means whatever ONE distributor's implementation guide says it means, and this house's statements are recorded per sender — reading them against the wrong distributor's paper would file an invented trade level against real money. Send the file again naming `distributorKey`.",
        knownDistributorKeys: known,
        sentence: `Stored, and nothing priced: name the sender (${known.join(", ")}) and upload the same file again.`,
      };
    }
    return this.catalogIngest.admit({
      restaurantId: user.restaurantId,
      distributorKey: body.distributorKey,
      raw: text,
      sha256,
      documentId,
      uploadedBy: user.userId,
      // `fullName ?? name ?? email`, in that order: `fullName` stays first in
      // case a future strategy sets it, `name` is what resolves today, and the
      // email is the last resort rather than the first answer. A session with
      // none of the three stays `null`, which the row reads as "unknown" — an
      // absent name is never filled in with a placeholder.
      uploadedByName:
        (user.fullName ?? user.name ?? user.email ?? "").trim() || null,
      receivedAt,
      declaredCurrency: body.declaredCurrency ?? null,
      providerId: body.providerId ?? null,
      filename: body.filename ?? null,
    });
  }

  /**
   * THE LIST SAYS WHAT THE SHEET SAYS (founder walk-through, 2026-10-01, W7).
   *
   * `ties_out` / `tie_out_delta` are written at intake, on a line edit and on a
   * currency restatement. A document read before the tie-out rule learned to
   * count a tax stated only in the VAT breakdown (W5) keeps its old "does not
   * tie out" in those columns, while the formatted sheet recomputes on read and
   * says the lines add up. So the list recomputes too, with the same mapping
   * the sheet uses (`parsedFromDocumentRows` → `applyTieOut`), from one read of
   * the listed documents' lines. Nothing is written: the stored columns stay as
   * they are (W5, "leave rows").
   *
   * A failed or partial line read keeps the stored verdict for EVERY row and
   * says so in the log. It never computes from a short READ: a document whose
   * lines did not all arrive would read as billing less than it does, which is
   * a wrong verdict, not a missing one.
   *
   * A document with NO stored lines is another matter. Its lines may have failed
   * to save at intake (document-intake.service.ts, "stored but its lines
   * failed"), and nothing here can tell that apart from a paper with no lines.
   * It computes as billing nothing, so with a stated total it reads "does not
   * tie out", the same as its sheet; with no total, `applyTieOut` says nothing
   * either way (`tiesOut: null`). That over-alarms; it never says "adds up". It stays that way so
   * the list says what the sheet says (walk-through RECEIPTS-W48b, 2026-10-02).
   * A "lines not read" state of its own is a follow-up in the tech-debt fragment.
   */
  private async tieOutsAsRuledNow(
    rows: Record<string, unknown>[],
  ): Promise<
    Map<
      string,
      {
        ties_out: boolean | null;
        tie_out_delta: number | null;
        computed_lines_total: number | null;
      }
    >
  > {
    const out = new Map<
      string,
      {
        ties_out: boolean | null;
        tie_out_delta: number | null;
        computed_lines_total: number | null;
      }
    >();
    const ids = rows.map((r) => r.id as string).filter(Boolean);
    if (!ids.length) return out;

    // Paged, because PostgREST caps a response at its max-rows setting and a
    // capped page is indistinguishable from "these are all the lines". The ids
    // are cut into slices that are read together (at most SLICE_WORKERS at once),
    // each slice paged on its own, so a long list no longer waits on one page
    // after another. A document sits in exactly one slice and each slice is
    // ordered by (document_id, line_no), so every paper's lines arrive complete
    // and in order, as the serial read gave them.
    const PAGE = 1000;
    const SLICE_IDS = 25;
    const SLICE_WORKERS = 4;
    const slices: string[][] = [];
    for (let i = 0; i < ids.length; i += SLICE_IDS) slices.push(ids.slice(i, i + SLICE_IDS));
    const sliceLines: Record<string, unknown>[][] = slices.map(() => []);
    let failed: string | null = null;
    let next = 0;
    const worker = async () => {
      while (failed === null) {
        const at = next++;
        if (at >= slices.length) return;
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await this.db
            .getClient()
            .from("procurement_document_lines")
            .select(
              "document_id, line_no, vendor_sku, description, vintage, format_ml, qty, uom, pack_size, qty_bottles, free_goods_qty, unit_price, line_total, allowance, deposit, price_base_qty, price_base_uom",
            )
            .in("document_id", slices[at])
            .order("document_id", { ascending: true })
            .order("line_no", { ascending: true })
            .range(from, from + PAGE - 1);
          if (error) {
            failed = error.message;
            return;
          }
          sliceLines[at].push(...((data ?? []) as Record<string, unknown>[]));
          if (!data || data.length < PAGE) break;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SLICE_WORKERS, slices.length) }, worker));
    if (failed !== null) {
      this.logger.warn(
        `list: the lines could not be read (${failed}), so every row keeps its stored tie-out verdict`,
      );
      return out;
    }
    const lineRows = sliceLines.flat();

    const byDoc = new Map<string, Record<string, unknown>[]>();
    for (const l of lineRows) {
      const k = l.document_id as string;
      const list = byDoc.get(k);
      if (list) list.push(l);
      else byDoc.set(k, [l]);
    }
    for (const row of rows) {
      const id = row.id as string;
      const parsed = parsedFromDocumentRows(row, byDoc.get(id) ?? []);
      out.set(id, {
        ties_out: parsed.tiesOut,
        tie_out_delta: parsed.tieOutDelta,
        computed_lines_total: parsed.computedLinesTotal,
      });
    }
    return out;
  }

  /**
   * WHO SENT IT, ON THE LIST (founder walk-through, 2026-10-01, W8).
   *
   * Six invoices from one delivery day read "Invoice · Sep 11 · $547.47" and
   * nothing told them apart but their numbers. The name is the one the sheet
   * prints as the seller: the linked vendor's `company_name`, else its `name`,
   * else the name the paper itself carried (`extracted.vendorName`). One read
   * of the vendors behind the listed documents; nothing is written.
   *
   * A failed vendor read falls back to the paper's name for every row and says
   * so in the log. A row with neither stays `null`, so the screen prints no
   * name rather than a placeholder (ADR 0020).
   */
  private async vendorNamesFor(
    rows: Record<string, unknown>[],
    restaurantId: string,
  ): Promise<Map<string, string | null>> {
    const providerIds = [
      ...new Set(
        rows
          .map((r) => r.provider_id as string | null)
          .filter((id): id is string => !!id),
      ),
    ];
    const byProvider = new Map<string, string | null>();
    if (providerIds.length) {
      const { data, error } = await this.db
        .getClient()
        .from("providers")
        .select("id, name, company_name")
        .in("id", providerIds)
        // Only this house's vendor rows name a row (row 1.3): a provider id a
        // paper carries from before the house check never prints another
        // house's vendor name.
        .eq("restaurant_id", restaurantId);
      if (error)
        this.logger.warn(
          `List: vendors could not be read (${error.message}); rows name the vendor the paper carried.`,
        );
      for (const p of (data ?? []) as {
        id: string;
        name: string | null;
        company_name: string | null;
      }[])
        byProvider.set(p.id, p.company_name || p.name || null);
    }
    const out = new Map<string, string | null>();
    for (const row of rows) {
      const fromVendor = row.provider_id
        ? (byProvider.get(row.provider_id as string) ?? null)
        : null;
      out.set(
        row.id as string,
        fromVendor ?? readSnapshot(row.extracted).vendorName ?? null,
      );
    }
    return out;
  }

  /**
   * WHAT BECAME OF EACH EMAILED FILE (proposal-receipt rows 1.2 and 3.6).
   *
   * One row per attachment that reached this house's mail, newest first, with
   * the outcome the intake sweep recorded: added (a document), already on
   * file (the paper that holds it), not a paper, could not be read (why), or
   * waiting. Declared before `:id` so "arrivals" is never read as an id.
   *
   * No money is on it: a file name, when it came, and what happened to it.
   * The list is capped and says so (`more`), never a silent 1,000-row cut.
   */
  @Get("arrivals")
  @ApiOperation({
    summary: "What became of each file emailed to this house",
  })
  @ApiQuery({ name: "limit", required: false })
  async arrivals(
    @CurrentUser() user: AuthedUser,
    @Query("limit") limit?: string,
  ) {
    const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const { data, error } = await this.db
      .getClient()
      .from("conversation_attachments")
      .select(
        "id, filename, mime_type, size_bytes, created_at, ingest_state, ingested_document_id, last_ingest_reason, ingest_attempts, provider_id",
      )
      .eq("restaurant_id", user.restaurantId)
      .order("created_at", { ascending: false })
      .limit(n + 1);
    if (error)
      throw new HttpException(
        `The emailed files could not be read: ${error.message}`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const rows = (data ?? []) as Record<string, unknown>[];
    return {
      items: rows.slice(0, n).map((r) => ({
        id: r.id,
        filename: r.filename,
        mimeType: r.mime_type ?? null,
        sizeBytes: r.size_bytes ?? null,
        arrivedAt: r.created_at,
        state: r.ingest_state,
        documentId: r.ingested_document_id ?? null,
        reason: r.last_ingest_reason ?? null,
        attempts: r.ingest_attempts ?? 0,
      })),
      more: rows.length > n,
    };
  }

  /**
   * MAY THIS SESSION TAKE THE VERIFIED CSV (r108, DD-r108-22)? The web shows
   * the export link only on this answer, so the rule lives once, here, in
   * `holdsHouseMoney` (the `money` row of ROLE_POLICY), and the web keeps no
   * role list of its own. The export itself still refuses on the same rule.
   */
  @Get("purchases-by-category")
  @ApiOperation({
    summary:
      "Verified purchases of a period by kind, one result per currency (owner/manager)",
    description:
      "Every verified paper dated in [from, to], its lines classed by the good each is linked to (Wine, Beer, Spirits, Cider/Sake, N/A drinks, Food, Other; unlinked = Not classed). Deposits stand apart. A paper's charges and paper-level tax are spread over its classes by line-net share, so classes plus deposits equal the papers' totals to the cent. Two currencies are never added.",
  })
  @ApiQuery({ name: "from", required: true, description: "YYYY-MM-DD" })
  @ApiQuery({ name: "to", required: true, description: "YYYY-MM-DD" })
  async purchasesByCategory(
    @CurrentUser() user: AuthedUser,
    @Query("from") from: string,
    @Query("to") to: string,
  ) {
    if (!holdsHouseMoney(user.role ?? null))
      throw new HttpException(
        "What the house bought is the house's money, so an owner or a manager reads it.",
        HttpStatus.FORBIDDEN,
      );
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!day.test(from ?? "") || !day.test(to ?? "") || from > to)
      throw new HttpException(
        "Say the period as two dates, from and to, as YYYY-MM-DD with from on or before to.",
        HttpStatus.BAD_REQUEST,
      );
    try {
      return await readPurchasesByCategory(
        this.db.getClient(),
        user.restaurantId,
        from,
        to,
      );
    } catch (e) {
      throw new HttpException(
        `${(e as Error).message}, so no purchases are shown.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * r113 invoices-r113-g5: the deposits each vendor holds for the house, one
   * figure per currency (deposits-held.ts). Owner and manager only, on the
   * same money rule as the purchases above. `vendorId` narrows to one of this
   * house's vendors; another house's vendor is a 404, never an empty answer.
   */
  @Get("deposits-held")
  @ApiOperation({
    summary: "Deposits each vendor holds for the house, per currency (owner/manager)",
    description:
      "held = sum over verified invoices and credit memos of sign x deposits, in cents. A credit memo or a negative deposit line for empties returned lowers it. CRV is summed apart (back only if redeemed). Two currencies are never added.",
  })
  @ApiQuery({ name: "vendorId", required: false })
  async depositsHeld(
    @CurrentUser() user: AuthedUser,
    @Query("vendorId") vendorId?: string,
  ) {
    if (!holdsHouseMoney(user.role ?? null))
      throw new HttpException(
        "What the vendors hold is the house's money, so an owner or a manager reads it.",
        HttpStatus.FORBIDDEN,
      );
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (vendorId !== undefined && !uuid.test(vendorId))
      throw new HttpException("That vendor is not one of this house's.", HttpStatus.NOT_FOUND);
    try {
      const db = this.db.getClient();
      if (vendorId && !(await houseVendor(db, user.restaurantId, vendorId)))
        throw new HttpException("That vendor is not one of this house's.", HttpStatus.NOT_FOUND);
      return await readDepositsHeld(db, user.restaurantId, vendorId);
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new HttpException(
        `${(e as Error).message}, so no deposits are shown.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get("export/verified.csv/allowed")
  @ApiOperation({
    summary: "Whether this session may take the verified-papers CSV",
  })
  exportVerifiedAllowed(@CurrentUser() user: AuthedUser): {
    allowed: boolean;
  } {
    return { allowed: holdsHouseMoney(user.role ?? null) };
  }

  @Get("export/verified.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="verified-papers.csv"')
  @ApiOperation({
    summary:
      "Every verified paper of this house as one CSV (managers: money roles only)",
  })
  @ApiQuery({
    name: "lines",
    required: false,
    description:
      "1 = one row per line, with its category, VAT rate, net, tax share and deposit (r110 g4)",
  })
  async exportVerified(
    @CurrentUser() user: AuthedUser,
    @Query("lines") lines?: string,
  ): Promise<string> {
    // The role before any read: a person who may not see house money gets a
    // refusal in words, not an empty file.
    if (!holdsHouseMoney(user.role ?? null))
      throw new HttpException(
        "The papers' money is for the people who keep the books here; ask a manager for the export.",
        HttpStatus.FORBIDDEN,
      );
    // Paged past the list's 200-row cap so the file holds the whole book.
    // Keyset on (created_at, id): an offset page shifts when a paper is verified
    // mid-read and writes the boundary row twice. The cursor is the raw
    // timestamptz string the database gave, never a JS Date (milliseconds only).
    const PAGE = 1000;
    const rows: Record<string, unknown>[] = [];
    let after: { at: string; id: string } | null = null;
    for (;;) {
      let q = this.db
        .getClient()
        .from("procurement_documents")
        .select("*")
        .eq("restaurant_id", user.restaurantId)
        .eq("status", "verified")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      if (after)
        q = q.or(
          `created_at.gt."${after.at}",and(created_at.eq."${after.at}",id.gt."${after.id}")`,
        );
      const { data, error } = await q.limit(PAGE);
      if (error)
        throw new HttpException(
          `The verified papers could not be read, so no file was made: ${error.message}`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      const page = (data ?? []) as Record<string, unknown>[];
      rows.push(...page);
      if (page.length < PAGE) break;
      const last = page[page.length - 1];
      after = { at: String(last.created_at), id: String(last.id) };
    }
    const names = await this.vendorNamesFor(rows, user.restaurantId);
    const out: ExportRow[] = rows.map((r) => ({
      doc_number: (r.doc_number as string | null) ?? null,
      doc_date: (r.doc_date as string | null) ?? null,
      doc_type: (r.doc_type as string | null) ?? null,
      vendor: names.get(r.id as string) ?? null,
      currency: (r.currency as string | null) ?? null,
      subtotal: (r.subtotal as number | null) ?? null,
      freight: (r.freight as number | null) ?? null,
      tax: (r.tax as number | null) ?? null,
      total: (r.total as number | null) ?? null,
    }));
    if (lines !== "1") return verifiedCsv(out);
    let classed: Awaited<ReturnType<typeof readClassedLines>>;
    try {
      classed = await readClassedLines(
        this.db.getClient(),
        user.restaurantId,
        rows.map((r) => r.id as string),
      );
    } catch (e) {
      throw new HttpException(
        `${(e as Error).message}, so no file was made.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return verifiedLinesCsv(
      out.map((o, i) => ({
        ...o,
        lines: (classed.get(rows[i].id as string) ?? [])
          .slice()
          .sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0)),
      })),
    );
  }

  @Get()
  @ApiOperation({ summary: "List vendor documents, newest first" })
  @ApiQuery({ name: "status", required: false })
  @ApiQuery({ name: "docType", required: false })
  @ApiQuery({
    name: "orderId",
    required: false,
    description:
      "Only documents linked to this order. Resolved through procurement_document_links, which is many-to-many because one distributor invoice routinely covers several POs.",
  })
  @ApiQuery({ name: "limit", required: false })
  @ApiQuery({
    name: "view",
    required: false,
    description:
      "summary: each row leaves out the parsed paper (extracted) and the EDI text (raw_payload). The derived fields are computed before they are left out.",
  })
  @ApiQuery({
    name: "q",
    required: false,
    description:
      "Find papers by vendor name or document number (part of either, any case).",
  })
  @ApiQuery({
    name: "before",
    required: false,
    description:
      "ISO time: only papers created before it. Pass the last row's `nextBefore` (and `beforeId`) to read the next older page.",
  })
  @ApiQuery({
    name: "beforeId",
    required: false,
    description:
      "With `before`: the id of the last row read. Papers filed in the same instant share a time, so the next page starts after that exact row. Pass the last page's `nextBeforeId`.",
  })
  async list(
    @CurrentUser() user: AuthedUser,
    @Query("status") status?: string,
    @Query("docType") docType?: string,
    @Query("orderId") orderId?: string,
    @Query("limit") limit?: string,
    @Query("view") view?: string,
    @Query("q") q?: string,
    @Query("before") before?: string,
    @Query("beforeId") beforeId?: string,
  ) {
    const n = Math.min(200, Math.max(1, parseInt(limit ?? "50", 10) || 50));
    const beforeAt = before ? new Date(before) : null;
    if (before && (!beforeAt || Number.isNaN(beforeAt.getTime())))
      throw new HttpException(
        "`before` has to be a date and time, such as 2026-11-01T00:00:00Z.",
        HttpStatus.BAD_REQUEST,
      );
    // Papers filed in one transaction share a created_at, so a time alone skips
    // the ones that tie with the page's last row (r105). The cursor is the pair
    // (created_at, id). The time is passed through as the database wrote it
    // (microseconds): a Date would cut it to milliseconds and move the cursor.
    if (
      beforeId &&
      (!before ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(beforeId) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}(:?\d{2})?)?$/.test(before))
    )
      throw new HttpException(
        "`beforeId` goes with `before` and has to be the id of a paper, with `before` its exact time.",
        HttpStatus.BAD_REQUEST,
      );
    // Letters, digits, space and . - # / only: the rest would break the filter
    // grammar below, and no paper is found by a comma.
    const term = (q ?? "").replace(/[^\p{L}\p{N} .\-#/]/gu, "").trim().slice(0, 60);

    let documentIds: string[] | null = null;
    // The order read needs only orderId, so it starts WITH the links read
    // (p6 s6): three round trips for the answer, not four. Both reads are
    // awaited below, so a failed one is named exactly as before.
    // A query builder only fires when awaited, so it is wrapped in a promise
    // to start now.
    const orderRead = orderId
      ? Promise.resolve(
          this.db
            .getClient()
            .from("procurement_orders")
            .select("order_number, currency, currency_source")
            .eq("id", orderId)
            .eq("restaurant_id", user.restaurantId)
            .maybeSingle(),
        )
      : null;
    orderRead?.catch(() => undefined); // read below; no unhandled rejection if the links read throws first
    if (orderId) {
      const { data: links, error: linkErr } = await this.db
        .getClient()
        .from("procurement_document_links")
        .select("document_id")
        .eq("restaurant_id", user.restaurantId)
        .eq("order_id", orderId);
      if (linkErr)
        throw new HttpException(
          linkErr.message,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      documentIds = (links ?? []).map((l) => l.document_id);
      // No links means no documents, not "all documents". Falling through to an
      // unfiltered query here would hand the receiving screen every invoice the
      // restaurant has ever received and let it pre-fill from the wrong one.
      if (!documentIds.length) return { items: [] };
    }

    // One more than asked for, so "there are older papers" is KNOWN, not
    // guessed from a full page.
    let query = this.db
      .getClient()
      .from("procurement_documents")
      // `procurement_document_lines(count)`: how many lines each paper has, on
      // this same read, so the page can hold room for them before they arrive.
      .select("*, procurement_document_lines(count)")
      .eq("restaurant_id", user.restaurantId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(n + 1);
    if (status) query = query.eq("status", status);
    if (docType) query = query.eq("doc_type", docType);
    if (documentIds) query = query.in("id", documentIds);
    // The cursor is the row's own created_at string. Round-tripping it through a
    // JS Date cut it to milliseconds, and rows between the cut and the stored
    // microseconds fell out of the next page. A well-formed ISO time is passed
    // through untouched; anything else is normalised (r104b). Ties on that
    // instant are broken by id (r105), so a page never splits one moment.
    const cursorAt = beforeAt
      ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(before as string)
        ? (before as string)
        : beforeAt.toISOString()
      : null;
    if (cursorAt && beforeId)
      query = query.or(`created_at.lt."${cursorAt}",and(created_at.eq."${cursorAt}",id.lt."${beforeId}")`);
    else if (cursorAt) query = query.lt("created_at", cursorAt);
    if (term) {
      // A vendor is named by the provider row or by what the paper itself
      // carried (`vendorNamesFor` reads both), so the search reads both.
      const { data: found, error: findErr } = await this.db
        .getClient()
        .from("providers")
        .select("id")
        .eq("restaurant_id", user.restaurantId)
        .or(`name.ilike.%${term}%,company_name.ilike.%${term}%`)
        .limit(200);
      if (findErr)
        throw new HttpException(
          `The vendors could not be searched, so no papers were filtered: ${findErr.message}`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      const ids = ((found ?? []) as { id: string }[]).map((p) => p.id);
      query = query.or(
        [
          `doc_number.ilike.%${term}%`,
          `extracted->>vendorName.ilike.%${term}%`,
          ...(ids.length ? [`provider_id.in.(${ids.join(",")})`] : []),
        ].join(","),
      );
    }

    const { data: fetched, error } = await query;
    if (error)
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    const hasMore = (fetched ?? []).length > n;
    const data = (fetched ?? []).slice(0, n);
    const lastRow = data[data.length - 1] as { created_at?: string; id?: string } | undefined;
    const nextBefore = hasMore ? (lastRow?.created_at ?? null) : null;
    const nextBeforeId = hasMore ? (lastRow?.id ?? null) : null;

    /*
     * B4 — THE INVOICE AND ITS ORDER, SIDE BY SIDE (founder, 2026-09-06 batch
     * 65: *"we will have time To make sure that the invoice is good with the
     * order we had"*).
     *
     * Two derived fields per document, computed HERE rather than in the client:
     *
     *   `moneyState` — whether this document's money is filed, and the sentence
     *     saying why not. `documentMoneyState` is the same function
     *     `verifyReceipt` refuses a price with, so the screen and the gate
     *     cannot disagree about whether a document is held. A second
     *     implementation of that verdict in the browser is how a page comes to
     *     show an enabled field the server will reject.
     *
     *   `orderCurrency` — what the order this document is filed against was
     *     PLACED in, so a reconciliation screen can print it beside the
     *     invoice's own. NOTHING IS CONVERTED and nothing is judged here: the
     *     two codes are handed over as they are, and a screen that shows them
     *     differing has said the useful thing.
     *
     * Only present when the caller asked for one order's documents. Reading an
     * order per row on an unfiltered list would be a query per document for a
     * comparison nothing on that screen makes.
     */
    const [verdicts, vendorNames] = await Promise.all([
      this.tieOutsAsRuledNow((data ?? []) as Record<string, unknown>[]),
      this.vendorNamesFor(
        (data ?? []) as Record<string, unknown>[],
        user.restaurantId,
      ),
    ]);
    const items = (data ?? []).map((raw) => {
      // The embed is read into `line_count` and not passed on as itself. A
      // count that did not come back is null: unknown, not zero lines.
      const { procurement_document_lines: counted, ...row } = raw as Record<string, unknown> & {
        procurement_document_lines?: Array<{ count?: number | string | null }> | null;
      };
      const rawCount = counted?.[0]?.count;
      const lineCount = rawCount == null ? NaN : Number(rawCount);
      return {
        ...(row as Record<string, unknown>),
        line_count: Number.isFinite(lineCount) && lineCount >= 0 ? lineCount : null,
        ...(verdicts.get((row as { id: string }).id) ?? {}),
        vendorName: vendorNames.get((row as { id: string }).id) ?? null,
        moneyState: documentMoneyState(
          row as { currency?: string | null; extracted?: unknown },
        ),
      };
    });
    // r41 gap 2: the summary view leaves the paper off each row, after every
    // field above was derived from it (list-summary.ts).
    if (wantsSummary(view)) items.forEach(leaveOutThePaper);
    // B4 verify (2026-12-05): staff saw every paper's total in /receipts'
    // lanes. A session that does not hold the house's money gets each row
    // without its amounts, and the list says so at its root.
    const holder = holdsHouseMoney(user?.role ?? null);
    if (!holder) items.forEach((row) => withholdListedAmounts(row as Record<string, unknown>));
    const withheld = holder ? {} : { amountsWithheld: true as const };

    if (!orderId) return { items, hasMore, nextBefore, nextBeforeId, ...withheld };

    const { data: order, error: orderError } = await orderRead!;
    // A FAILED READ IS NOT AN ORDER WITHOUT A CURRENCY (ADR 0067). The screen
    // must not print "the order names no currency" because the read broke, so
    // the failure is named and the comparison says it could not be made.
    if (orderError)
      return {
        items,
        ...withheld,
        order: {
          id: orderId,
          currency: null,
          currencySource: null,
          orderNumber: null,
          failure: `The order's own currency could not be read (${orderError.message}), so the invoice cannot be compared against it here. That is a failed read, not an order without a currency.`,
        },
      };

    const orderRow = order as {
      order_number?: string | null;
      currency?: string | null;
      currency_source?: string | null;
    } | null;
    return {
      items,
      ...withheld,
      order: {
        id: orderId,
        currency: orderRow?.currency ?? null,
        currencySource: orderRow?.currency_source ?? null,
        orderNumber: orderRow?.order_number ?? null,
        failure: null,
      },
    };
  }

  @Get("sale-cost-coverage")
  @ApiOperation({
    summary: "How much of the till's drinks cost is exact: from checked papers, partly checked, on an estimate, not kept (r109 g2)",
    description:
      "Pages the house's wine_consumption_log for the last 7 or 30 days in 1000s and sums cost_at_sale in integer micro-units by basis. A null cost is counted, never read as 0; voided lines are left out. The estimate figure lists its deliveries. Two currencies are refused in words. Owners and managers only.",
  })
  @ApiQuery({ name: "days", required: false })
  async saleCostCoverage(@CurrentUser() user: AuthedUser, @Query("days") daysQ?: string) {
    if (!holdsHouseMoney(user?.role ?? null)) {
      const role = user?.role ? String(user.role).trim() : "";
      throw new HttpException(
        `What the till's cost of sales is read from is the house's money, so an owner or a manager reads it. ` +
          `${role ? `You are signed in as ${role} at this house` : "This session could not be shown to hold any role at this house"}, so nothing was read.`,
        HttpStatus.FORBIDDEN,
      );
    }
    const days = daysQ === "30" ? 30 : 7;
    const client = this.db.getClient();
    const rid = user.restaurantId;
    const fail = (what: string, e: { message: string }) =>
      new HttpException(`${what} could not be read, so no cost is shown: ${e.message}`, HttpStatus.INTERNAL_SERVER_ERROR);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const CHUNK = 100;
    const chunks = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
    const { data: house, error: houseErr } = await client.from("restaurants").select("currency").eq("id", rid).maybeSingle();
    if (houseErr) throw fail("The house", houseErr);
    const currency = ((house as { currency?: string | null } | null)?.currency ?? "").trim().toUpperCase() || null;
    let rows: CoverageRow[];
    try {
      rows = await readEveryPage<CoverageRow>((from, to) =>
        client
          .from("wine_consumption_log")
          .select("id, cost_at_sale, cost_basis, cost_source_order_id, quantity, volume_ml")
          .eq("restaurant_id", rid)
          .gte("recorded_at", since)
          .order("recorded_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );
    } catch (e) {
      throw fail("The till's sales", e as Error);
    }
    const orderIds = [...new Set(rows.map((r) => r.cost_source_order_id).filter((x): x is string => !!x))];
    type O = { id: string; provider_id: string | null; delivered_at: string | null; currency: string | null };
    let orders: O[] = [];
    let names = new Map<string, string>();
    const papers = new Map<string, { state: "in_review" | "checked"; documentId: string }>();
    try {
      orders = (await Promise.all(chunks(orderIds).map((xs) => readEveryPage<O>((f, t) => client.from("procurement_orders").select("id, provider_id, delivered_at, currency").eq("restaurant_id", rid).in("id", xs).order("id", { ascending: true }).range(f, t))))).flat();
      const providerIds = [...new Set(orders.map((o) => o.provider_id).filter((x): x is string => !!x))];
      const provs = (await Promise.all(chunks(providerIds).map((xs) => readEveryPage<{ id: string; name: string | null }>((f, t) => client.from("providers").select("id, name").in("id", xs).order("id", { ascending: true }).range(f, t))))).flat();
      names = new Map(provs.map((p) => [p.id, p.name ?? ""]));
      const links = (await Promise.all(chunks(orderIds).map((xs) => readEveryPage<{ order_id: string; document_id: string }>((f, t) => client.from("procurement_document_links").select("order_id, document_id").eq("restaurant_id", rid).in("order_id", xs).order("document_id", { ascending: true }).range(f, t))))).flat();
      const docIds = [...new Set(links.map((l) => l.document_id))];
      const docs = (await Promise.all(chunks(docIds).map((xs) => readEveryPage<{ id: string; status: string }>((f, t) => client.from("procurement_documents").select("id, status").eq("restaurant_id", rid).in("id", xs).order("id", { ascending: true }).range(f, t))))).flat();
      const status = new Map(docs.map((d) => [d.id, d.status]));
      for (const l of links) {
        const st = status.get(l.document_id);
        if (!st || st === "rejected" || st === "superseded") continue;
        const had = papers.get(l.order_id);
        const state = st === "verified" ? "checked" : "in_review";
        if (!had || (had.state === "in_review" && state === "checked")) papers.set(l.order_id, { state, documentId: l.document_id });
      }
    } catch (e) {
      throw fail("The deliveries those costs came from", e as Error);
    }
    // Nothing is converted: a figure read from two monies is not one figure.
    const monies = [...new Set([currency, ...orders.map((o) => (o.currency ?? "").trim().toUpperCase() || null)].filter((x): x is string => !!x))];
    if (monies.length > 1)
      throw new HttpException(
        `The till's drinks cost for the last ${days} days was read from deliveries in ${monies.join(" and ")}, and nothing here converts one into the other, so no total is shown.`,
        HttpStatus.CONFLICT,
      );
    const orderBy = new Map(orders.map((o) => [o.id, o]));
    const describe = (id: string | null): Omit<EstimateDelivery, "orderId" | "cost" | "sales"> => {
      const o = id ? orderBy.get(id) : undefined;
      const p = id ? papers.get(id) : undefined;
      return {
        vendor: o?.provider_id ? names.get(o.provider_id) || null : null,
        deliveredAt: o?.delivered_at ?? null,
        paper: p ?? { state: "none", documentId: null },
      };
    };
    return { days, currency, food: "Food costs are not drawn yet.", ...summariseCoverage(rows, describe) };
  }

  @Get(":id/changes")
  @ApiOperation({
    summary: "What sealing this paper changed: stock value and the till's cost of sales (r108 g17)",
    description:
      "Read from the revaluation and restatement receipts of the order(s) the paper is linked to, every page, summed in integer micro-units. A prior cost that was not known is counted and left out of the figure. Owners and managers only.",
  })
  async sealedChanges(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    if (!holdsHouseMoney(user?.role ?? null)) {
      const role = user?.role ? String(user.role).trim() : "";
      throw new HttpException(
        `What sealing a paper changed is the house's money, so an owner or a manager reads it. ` +
          `${role ? `You are signed in as ${role} at this house` : "This session could not be shown to hold any role at this house"}, so nothing was read.`,
        HttpStatus.FORBIDDEN,
      );
    }
    const client = this.db.getClient();
    const rid = user.restaurantId;
    const fail = (what: string, e: { message: string }) =>
      new HttpException(`${what} could not be read, so no change is shown: ${e.message}`, HttpStatus.INTERNAL_SERVER_ERROR);
    const { data: paper, error: paperErr } = await client
      .from("procurement_documents")
      .select("id, status")
      .eq("id", id)
      .eq("restaurant_id", rid)
      .maybeSingle();
    if (paperErr) throw fail("The paper", paperErr);
    if (!paper)
      throw new HttpException("This paper is not one of this house's, so no change is shown.", HttpStatus.NOT_FOUND);
    // Lot and sale costs are the house's money; the figures are spoken in it.
    // B4 merge verify: a failed read is said, never spoken as "no currency".
    const { data: house, error: houseErr } = await client.from("restaurants").select("currency").eq("id", rid).maybeSingle();
    if (houseErr) throw fail("The house's currency", houseErr);
    const currency = ((house as { currency?: string | null } | null)?.currency ?? "").trim().toUpperCase() || null;
    const { data: links, error: linkErr } = await client
      .from("procurement_document_links")
      .select("order_id")
      .eq("document_id", id)
      .eq("restaurant_id", rid);
    if (linkErr) throw fail("The paper's orders", linkErr);
    const orders = [...new Set(((links ?? []) as { order_id: string | null }[]).map((l) => l.order_id).filter((x): x is string => !!x))];
    // The deliveries the paper is linked to, and the lots they booked: a door
    // delivery with no order books its lots with a null source_order_id, so the
    // order is not the only way to a lot (and its revaluations and settlements).
    const { data: dd, error: ddErr } = await client.from("document_deliveries").select("delivery_id").eq("document_id", id);
    if (ddErr) throw fail("The paper's deliveries", ddErr);
    const deliveries = [...new Set(((dd ?? []) as { delivery_id: string }[]).map((r) => r.delivery_id))];
    const empty = summariseChanges([], []);
    // "No order" is only said when there is no delivery either.
    if (!orders.length && !deliveries.length)
      return { status: (paper as { status: string }).status, currency, orders, deliveries: 0, otherPapers: 0, ...empty, salesList: [], salesUnnamed: 0 };
    // The receipts carry an order, not a paper: an order another paper also
    // priced shows the order's figures, and says how many papers share them.
    let otherPapers = 0;
    if (orders.length) {
      const { data: shared, error: sharedErr } = await client
        .from("procurement_document_links")
        .select("document_id")
        .eq("restaurant_id", rid)
        .in("order_id", orders)
        .neq("document_id", id);
      if (sharedErr) throw fail("The order's other papers", sharedErr);
      otherPapers = new Set(((shared ?? []) as { document_id: string }[]).map((l) => l.document_id)).size;
    }
    const CHUNK = 100;
    const chunks = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
    let revaluations: RevaluationRow[] = [];
    let restatements: RestatementRow[] = [];
    let settlements: SettlementRow[] = [];
    try {
      const lotRows = deliveries.length
        ? (
            await Promise.all(
              chunks(deliveries).map((ds) =>
                readEveryPage<{ id: string }>((from, to) =>
                  client.from("inventory_lots").select("id").eq("restaurant_id", rid).in("delivery_id", ds).order("id", { ascending: true }).range(from, to),
                ),
              ),
            )
          ).flat()
        : [];
      const lotIds = [...new Set(lotRows.map((l) => l.id))];
      const byOrder = orders.length
        ? await Promise.all([
            readEveryPage<RevaluationRow>((from, to) =>
              client
                .from("inventory_lot_revaluations")
                .select("id, qty_at_revaluation, prior_unit_cost, new_unit_cost, created_at")
                .eq("restaurant_id", rid)
                .in("source_order_id", orders)
                .order("created_at", { ascending: true })
                .order("id", { ascending: true })
                .range(from, to),
            ),
            readEveryPage<RestatementRow>((from, to) =>
              client
                .from("wine_consumption_cost_restatements")
                .select("id, consumption_id, prior_cost_at_sale, new_cost_at_sale, created_at")
                .eq("restaurant_id", rid)
                .in("source_order_id", orders)
                .order("created_at", { ascending: true })
                .order("id", { ascending: true })
                .range(from, to),
            ),
          ])
        : ([[], []] as [RevaluationRow[], RestatementRow[]]);
      const byLot = await Promise.all(
        chunks(lotIds).map((ls) =>
          Promise.all([
            readEveryPage<RevaluationRow>((from, to) =>
              client
                .from("inventory_lot_revaluations")
                .select("id, qty_at_revaluation, prior_unit_cost, new_unit_cost, created_at")
                .eq("restaurant_id", rid)
                .in("lot_id", ls)
                .order("created_at", { ascending: true })
                .order("id", { ascending: true })
                .range(from, to),
            ),
            readEveryPage<SettlementRow>((from, to) =>
              client
                .from("inventory_lot_draw_settlements")
                .select("id, txn_id, prior_total, difference")
                .eq("restaurant_id", rid)
                .in("lot_id", ls)
                .order("seq", { ascending: true })
                .order("id", { ascending: true })
                .range(from, to),
            ),
          ]),
        ),
      );
      // A revaluation reached by both its order and its lot is one row.
      const seen = new Map<string, RevaluationRow>();
      for (const r of [...byOrder[0], ...byLot.flatMap(([v]) => v)]) seen.set(r.id ?? `${seen.size}`, r);
      revaluations = [...seen.values()];
      restatements = byOrder[1];
      settlements = byLot.flatMap(([, st]) => st);
    } catch (e) {
      throw fail("The cost receipts", e as Error);
    }
    // r109 g3: the sales it re-costed, by table. Every read is this house's.
    let salesList: SettledSale[] = [];
    const ids = latestPerSale(restatements).map((r) => r.consumption_id);
    try {
      const sales = (
        await Promise.all(
          chunks(ids).map((xs) =>
            readEveryPage<SaleRow>((from, to) =>
              client.from("wine_consumption_log").select("id, wine_name, quantity, volume_ml, consumption_type, recorded_at, notes").eq("restaurant_id", rid).in("id", xs).order("id", { ascending: true }).range(from, to),
            ),
          ),
        )
      ).flat();
      const checkIds = [...new Set(sales.map((x) => checkOfNotes(x.notes)?.check).filter((x): x is string => !!x))];
      const checks = (
        await Promise.all(
          chunks(checkIds).map((xs) =>
            readEveryPage<CheckRow>((from, to) =>
              client.from("pos_checks").select("source, external_check_id, table_id, table_ref").eq("restaurant_id", rid).in("external_check_id", xs).order("id", { ascending: true }).range(from, to),
            ),
          ),
        )
      ).flat();
      const tableIds = [...new Set(checks.map((x) => x.table_id).filter((x): x is string => !!x))];
      const tables = (
        await Promise.all(
          chunks(tableIds).map((xs) =>
            readEveryPage<TableRow>((from, to) =>
              client.from("restaurant_tables").select("id, label").eq("restaurant_id", rid).in("id", xs).order("id", { ascending: true }).range(from, to),
            ),
          ),
        )
      ).flat();
      salesList = settledSales(restatements, sales, checks, tables);
    } catch (e) {
      throw fail("The sales it re-costed", e as Error);
    }
    const summary = summariseChanges(revaluations, restatements, settlements);
    return {
      status: (paper as { status: string }).status,
      currency,
      orders,
      deliveries: deliveries.length,
      otherPapers,
      ...summary,
      salesList,
      // Counted in the total, not named: a settlement on the delivery path
      // carries no check, and a restatement whose sale row is gone.
      salesUnnamed: new Set(settlements.map((x) => x.txn_id)).size + (ids.length - salesList.length),
    };
  }

  /**
   * r111 invoices-r111-g4: what each price change cost the house over a window
   * (MarginEdge "Impact $"). Declared before `@Get(":id")`, which would
   * otherwise take "price-movers" as a paper id. Owner and manager only: the
   * house's buying money is not staff's to read (a 403 in words, not the
   * guard's bare "Forbidden resource").
   */
  @Get("price-movers")
  @ApiOperation({
    summary: "What each price change cost the house over a window",
    description:
      "impact = sum over a good's verified lines of (price - first price in the window) x bottles. Compared only within one currency and one stated tax basis; every other line is listed as not compared, with the reason.",
  })
  @ApiQuery({ name: "from", required: true })
  @ApiQuery({ name: "to", required: true })
  async priceMoversInWindow(
    @CurrentUser() user: AuthedUser,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const role = String(user.role ?? "").toLowerCase();
    if (role !== "owner" && role !== "manager")
      throw new HttpException(
        "What price changes cost the house is for the owner and managers; ask one of them to read it.",
        HttpStatus.FORBIDDEN,
      );
    const problem = windowProblem(from, to);
    if (problem) throw new HttpException(problem, HttpStatus.BAD_REQUEST);
    try {
      const read = await readPriceMovers(this.db.getClient(), user.restaurantId, from as string, to as string);
      return { from, to, ...serializeMovers(read) };
    } catch (e) {
      if (e instanceof MoversReadError) throw new HttpException(e.message, HttpStatus.INTERNAL_SERVER_ERROR);
      throw e;
    }
  }

  /**
   * The answer carries the house's landed lot cost (`inventory_lots.unit_cost`)
   * for every mapped good on the paper, so it is an owner's or a manager's
   * read, refused on the server, not only hidden on the page (PR 2981 seam
   * gate, 2026-12-04). Before this the route carried only the class
   * `JwtAuthGuard`, and both web callers asked for it whatever the role.
   * `RolesGuard` is exact (ADR 0164): staff, a role-less session and `admin`
   * get 403 before the handler reads anything. Pinned by
   * `price-moves-needs-a-manager.spec.ts` and `route-access.expected.json`.
   */
  @Get(":id/price-moves")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Lines whose printed price per bottle moved against the good's last other verified paper",
    description:
      "Owners and managers only (403 in words otherwise). Information only: it never blocks a verification and never changes a cost. A line is compared only when it is mapped to a good, its printed total can be counted per bottle, and another verified paper of this house in the same currency priced that good per bottle (r108 g15); every other line is listed as not compared, with the reason.",
  })
  @ApiQuery({ name: "thresholdPct", required: false })
  async priceMoves(
    @Param("id") id: string,
    @CurrentUser() user: AuthedUser,
    @Query("thresholdPct") thresholdPct?: string,
  ) {
    // r109 (DD-r109-8a): both prices and the percent are the house's money, so
    // the same rule as another vendor's prices, before any read. Rejected:
    // leaving the r104 behaviour open to staff. The first statement of the
    // route, with the role trimmed, so it is THE gate: another change that
    // guards this route lands on the same lines and is resolved to one gate
    // rather than merging cleanly into a second one that can never speak.
    if (!holdsHouseMoney(user?.role ? String(user.role).trim() : null))
      throw new HttpException(
        "A line's price moves are shown to the owner and managers of the house.",
        HttpStatus.FORBIDDEN,
      );
    const parsed = Number(thresholdPct);
    const threshold =
      thresholdPct != null && Number.isFinite(parsed) && parsed >= 0
        ? parsed
        : DEFAULT_MOVE_THRESHOLD_PCT;
    const client = this.db.getClient();
    // A paper that is not this house's is a 404 in words, never an empty list
    // that reads as "nothing moved" (ADR 0020).
    const { data: paper, error: paperErr } = await client
      .from("procurement_documents")
      .select("id, currency, status, doc_date, verified_at")
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .maybeSingle();
    if (paperErr)
      throw new HttpException(
        `The paper could not be read, so no price was compared: ${paperErr.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (!paper)
      throw new HttpException(
        "This paper is not one of this house's, so no price was compared.",
        HttpStatus.NOT_FOUND,
      );
    // A lot's cost is in the house's money. A paper priced in another money is
    // not compared unconverted: 25 percent "up" between TRY and USD is no move.
    const { data: house, error: houseErr } = await client
      .from("restaurants")
      .select("currency")
      .eq("id", user.restaurantId)
      .maybeSingle();
    if (houseErr)
      throw new HttpException(
        `The house's own currency could not be read, so no price was compared: ${houseErr.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    const paperCurrency = ((paper as { currency?: string | null }).currency ?? "").trim().toUpperCase();
    const houseCurrency = ((house as { currency?: string | null } | null)?.currency ?? "").trim().toUpperCase();
    const currencyReason: "currency_differs" | "currency_unknown" | null =
      !paperCurrency || !houseCurrency
        ? "currency_unknown"
        : paperCurrency !== houseCurrency
          ? "currency_differs"
          : null;
    const { data: lines, error } = await client
      .from("procurement_document_lines")
      .select("id, line_no, description, uom, unit_price, inventory_id, line_total, qty, pack_size, qty_bottles, format_ml")
      .eq("document_id", id)
      .eq("restaurant_id", user.restaurantId)
      .order("line_no", { ascending: true });
    if (error)
      throw new HttpException(
        `The lines could not be read, so no price was compared: ${error.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    type Line = PrintedLine & {
      id: string;
      line_no: number;
      description: string | null;
      inventory_id: string | null;
      format_ml?: number | null;
    };
    const rows = (lines ?? []) as Line[];
    const goods = [...new Set(rows.map((l) => l.inventory_id).filter((x): x is string => !!x))];
    // r108 g15: against the newest OTHER verified paper's printed price, not a
    // lot cost (landed, tax basis, FX and revaluations; maybe this paper's own).
    const last = currencyReason ? new Map<string, Earlier>() : await this.lastPrintedPrices(id, paperCurrency, goods, user.restaurantId, paper);
    return {
      thresholdPct: threshold,
      // Carried so the page can say WHY nothing was compared (r106): the two
      // codes are the whole reason when the reason is currency_differs.
      paperCurrency: paperCurrency || null,
      houseCurrency: houseCurrency || null,
      lines: rows.map((l) => {
        const head = { lineId: l.id, lineNo: l.line_no, description: l.description };
        if (currencyReason) return { ...head, compared: false as const, reason: currencyReason };
        const next = perBottlePrinted(l);
        if (typeof next === "string") return { ...head, compared: false as const, reason: next };
        const prev = l.inventory_id ? last.get(l.inventory_id) : undefined;
        // A 375 ml bottle is not the same unit as a 750 ml one of the good.
        if (prev && prev.formatMl != null && l.format_ml != null && Number(prev.formatMl) !== Number(l.format_ml))
          return { ...head, compared: false as const, reason: "unit_differs" as const };
        return { ...head, ...printedPriceMove(prev?.price, next, threshold) };
      }),
    };
  }

  /** The last other paper's printed price per good (last-printed-prices.ts). */
  private lastPrintedPrices(
    paperId: string,
    currency: string,
    goods: string[],
    restaurantId: string,
    paper: { status?: string | null; doc_date?: string | null; verified_at?: string | null },
    other?: { providerId: string; sinceIso: string },
  ): Promise<Map<string, Earlier>> {
    return readLastPrintedPrices(this.db.getClient(), paperId, currency, goods, restaurantId, paper, other);
  }

  @Get(":id/vendor-prices")
  @ApiOperation({
    summary: "Another vendor's last price for each good on this paper",
    description:
      "Owner and manager only. Per paired line: the newest line on a verified paper of a DIFFERENT vendor, same money, within 180 days, never this paper, counted per bottle by the price-moves rule (r108 g14). `cheaper` only when the other price is lower, and only then a `sentence`. Information only; it never changes a cost.",
  })
  async vendorPrices(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    if (!holdsHouseMoney(user.role ?? null))
      throw new HttpException(
        "Another vendor's prices are shown to the owner and managers of the house.",
        HttpStatus.FORBIDDEN,
      );
    const client = this.db.getClient();
    const { data: paper, error: paperErr } = await client
      .from("procurement_documents")
      .select("id, currency, provider_id")
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .maybeSingle();
    if (paperErr)
      throw new HttpException(
        `The paper could not be read, so no vendor was compared: ${paperErr.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (!paper)
      throw new HttpException(
        "This paper is not one of this house's, so no vendor was compared.",
        HttpStatus.NOT_FOUND,
      );
    const paperCurrency = ((paper as { currency?: string | null }).currency ?? "").trim().toUpperCase();
    const providerId = (paper as { provider_id?: string | null }).provider_id ?? null;
    const none = (notCompared: "currency_unknown" | "vendor_unknown") => ({
      paperCurrency: paperCurrency || null,
      providerId,
      notCompared,
      lines: [] as never[],
    });
    if (!paperCurrency) return none("currency_unknown");
    if (!providerId) return none("vendor_unknown");

    const { data: lines, error } = await client
      .from("procurement_document_lines")
      .select("id, line_no, description, uom, inventory_id, line_total, qty, pack_size, qty_bottles, format_ml")
      .eq("document_id", id)
      .eq("restaurant_id", user.restaurantId)
      .not("inventory_id", "is", null)
      .order("line_no", { ascending: true });
    if (error)
      throw new HttpException(
        `The lines could not be read, so no vendor was compared: ${error.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    type Line = PrintedLine & { id: string; line_no: number; description: string | null; inventory_id: string; format_ml?: number | null };
    const rows = (lines ?? []) as Line[];
    const goods = [...new Set(rows.map((l) => l.inventory_id))];
    const sinceIso = new Date(Date.now() - OTHER_VENDOR_DAYS * 86_400_000).toISOString();
    const last = await this.lastPrintedPrices(
      id,
      paperCurrency,
      goods,
      user.restaurantId,
      // Another vendor's price is not bounded by this paper's date (#2269 as
      // built); only the price-move "was" is (#2370).
      {},
      { providerId, sinceIso },
    );
    const vendorIds = [...new Set([...last.values()].map((e) => e.providerId).filter((x): x is string => !!x))];
    const names = new Map<string, string>();
    if (vendorIds.length) {
      const { data, error: nameErr } = await client
        .from("providers")
        .select("id, name, company_name")
        .in("id", vendorIds);
      if (nameErr)
        throw new HttpException(
          `The other vendors could not be named, so no vendor was compared: ${nameErr.message}`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      for (const v of (data ?? []) as { id: string; name: string | null; company_name: string | null }[]) {
        const n = (v.name ?? v.company_name ?? "").trim();
        if (n) names.set(v.id, n);
      }
    }
    const day = (iso: string | null | undefined) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
      return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : null;
    };
    return {
      paperCurrency,
      providerId,
      notCompared: null as null,
      lines: rows.map((l) => {
        const head = { lineId: l.id, lineNo: l.line_no, description: l.description };
        const mine = perBottlePrinted(l);
        if (typeof mine === "string") return { ...head, compared: false as const, reason: mine };
        const o = last.get(l.inventory_id);
        if (!o) return { ...head, compared: false as const, reason: "no_other_vendor" as const };
        // A 375 ml bottle is not the same unit as a 750 ml one of the good.
        if (o.formatMl != null && l.format_ml != null && Number(o.formatMl) !== Number(l.format_ml))
          return { ...head, compared: false as const, reason: "unit_differs" as const };
        const vendor = (o.providerId && names.get(o.providerId)) || null;
        const cheaper = o.price.cents * mine.milliBottles < mine.cents * o.price.milliBottles;
        const on = day(o.on);
        return {
          ...head,
          compared: true as const,
          cheaper,
          thisPaper: mine.value,
          other: { providerId: o.providerId ?? null, vendor, price: o.price.value, on },
          sentence:
            cheaper && vendor
              ? `Bought for ${money(o.price.value)} a bottle from ${vendor}${on ? ` on ${on}` : ""} (this paper ${money(mine.value)})`
              : null,
        };
      }),
    };
  }

  /**
   * The header corrections of some papers, read in a total order (document,
   * revision, id) a page at a time, ids in chunks so no URL grows past a limit.
   * A failed read stops the tie-out in words: a paper that may have been
   * corrected is not compared as first read (ADR 0020).
   */
  private async headerCorrectionsOf(
    client: ReturnType<DatabaseService["getClient"]>,
    ids: string[],
  ): Promise<Map<string, HeaderCorrection[]>> {
    const out = new Map<string, HeaderCorrection[]>();
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      for (let from = 0; ; from += 1000) {
        const { data, error } = await client
          .from("document_corrections")
          .select("id, document_id, revision, kind, field_path, after")
          .in("document_id", chunk)
          .in("field_path", ["documentNumber", "totals.taxInclusiveAmount", "currency"])
          .order("document_id", { ascending: true })
          .order("revision", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + 999);
        if (error)
          throw new HttpException(
            `The corrections to these papers could not be read, so nothing was tied out: ${error.message}`,
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        for (const r of (data ?? []) as (HeaderCorrection & { document_id: string })[])
          out.set(r.document_id, [...(out.get(r.document_id) ?? []), r]);
        if (!data || data.length < 1000) break;
      }
    }
    return out;
  }

  @Get(":id/statement-tieout")
  @ApiOperation({
    summary: "A vendor's statement against this house's papers",
    description:
      "Owner and manager only. Each invoice or credit row the statement lists is matched to this house's paper from the same vendor by document number, never by amount alone, and compared in cents in one money: checked_same, on_file_not_checked, amount_differs (differsBy), never_received, or not_compared (with a reason). notOnStatement lists the vendor's papers dated inside the statement's span that it does not list, in the statement's money only; notOnStatementOtherMoney counts those left out because their money is another or not known (r110). Payments are ignored and nothing is marked paid (r109 g5).",
  })
  async statementTieout(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    if (!holdsHouseMoney(user.role ?? null))
      throw new HttpException(
        `A vendor's statement is tied out for the owner and managers of the house. You are signed in as ${user.role ?? "no role"}.`,
        HttpStatus.FORBIDDEN,
      );
    const client = this.db.getClient();
    const { data: paper, error: paperErr } = await client
      .from("procurement_documents")
      .select("id, doc_type, currency, provider_id, extracted")
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .maybeSingle();
    if (paperErr)
      throw new HttpException(
        `The statement could not be read, so nothing was tied out: ${paperErr.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (!paper)
      throw new HttpException(
        "This paper is not one of this house's, so nothing was tied out.",
        HttpStatus.NOT_FOUND,
      );
    const p = paper as { doc_type?: string | null; currency?: string | null; provider_id?: string | null; extracted?: unknown };
    if (p.doc_type !== "statement")
      throw new HttpException(
        `This paper was read as ${p.doc_type ?? "no kind"}, not a vendor's statement, so there is nothing to tie out.`,
        HttpStatus.CONFLICT,
      );
    const raw = (p.extracted as { statementEntries?: unknown } | null)?.statementEntries;
    const entries = (Array.isArray(raw) ? raw : []).filter(
      (e): e is ParsedStatementEntry =>
        !!e && typeof e === "object" && ["invoice", "credit", "payment"].includes((e as { kind?: string }).kind ?? ""),
    );
    const providerId = p.provider_id ?? null;
    const papers: TieOutPaper[] = [];
    if (providerId && entries.length) {
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await client
          .from("procurement_documents")
          .select("id, doc_type, doc_number, doc_date, total, currency, status")
          .eq("restaurant_id", user.restaurantId)
          .eq("provider_id", providerId)
          .in("doc_type", ["invoice", "credit_memo"])
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error)
          throw new HttpException(
            `The vendor's papers could not be read, so nothing was tied out: ${error.message}`,
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        papers.push(...((data ?? []) as TieOutPaper[]));
        if (!data || data.length < PAGE) break;
      }
    }
    // The papers as corrected, not as first read (a correction never writes these columns).
    const fixes = providerId
      ? await this.headerCorrectionsOf(client, [id, ...papers.map((x) => x.id)])
      : new Map<string, HeaderCorrection[]>();
    const corrected = papers.map((x) => overlayHeaderCorrections(x, fixes.get(x.id) ?? []));
    const money = overlayHeaderCorrections(
      { doc_number: null, total: null, currency: p.currency ?? null },
      fixes.get(id) ?? [],
    ).currency;
    const out = tieOutStatement(entries, corrected, { vendorNamed: !!providerId, currency: money });
    return {
      currency: (money ?? "").trim().toUpperCase() || null,
      providerId,
      notCompared: providerId ? null : ("vendor_unknown" as const),
      entriesRead: entries.length,
      ...out,
    };
  }

  /**
   * HOW MANY documents the house has, optionally in one status: a number,
   * never the documents.
   *
   * [2026-11-14, r41 inventory audit gap 2: /inventory's quiet line printed
   * "N invoices wait for a match" from `GET /procurement/documents?status=
   * needs_review&limit=100`, so every visit, for every role, downloaded up to
   * 100 whole invoices (raw mail text, extracted line prices, a tie-out check
   * per document) to print one number. The session's call: a head-only count
   * (`count: "exact", head: true`, idx_pd_restaurant) that carries no row and
   * no money. Rejected: `limit=1` on the list (no total comes back) and
   * reading the total off the list's headers (the list carries no count).]
   *
   * Declared before `@Get(":id")` so Nest matches `count` here, not as an id.
   * A failed or missing count is a 500 in words, never `0`: a page that read
   * "no invoices wait" over a failed read would call a failure health.
   */
  @Get("count")
  @ApiOperation({
    summary:
      "How many vendor documents the house has, optionally in one status",
  })
  @ApiQuery({ name: "status", required: false })
  async count(
    @CurrentUser() user: AuthedUser,
    @Query("status") status?: string,
  ): Promise<{ count: number }> {
    // procurement_documents_status_check (baseline).
    const DOCUMENT_STATUSES: ReadonlySet<string> = new Set([
      "received",
      "extracting",
      "needs_review",
      "verified",
      "rejected",
      "superseded",
    ]);
    if (status !== undefined && !DOCUMENT_STATUSES.has(status))
      throw new HttpException(
        `"${status}" is not a document status. It is one of: ${[...DOCUMENT_STATUSES].join(", ")}.`,
        HttpStatus.BAD_REQUEST,
      );
    let q = this.db
      .getClient()
      .from("procurement_documents")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", user.restaurantId);
    if (status) q = q.eq("status", status);
    const { count, error } = await q;
    if (error || typeof count !== "number")
      throw new HttpException(
        "The house's documents could not be counted just now.",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    return { count };
  }

  @Get(":id")
  @ApiOperation({ summary: "One document with its lines and linked orders" })
  async detail(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    const { data: doc, error } = await this.db
      .getClient()
      .from("procurement_documents")
      .select("*")
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .maybeSingle();
    if (error)
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    if (!doc) throw new HttpException("Not found", HttpStatus.NOT_FOUND);

    // The signing needs only the document's own storage_path, so it runs in
    // the same wave as the lines and links reads — one storage round trip off
    // every receipt open. signOriginal never throws (it returns the reason).
    const [
      { data: lines, error: linesErr },
      { data: links, error: linksErr },
      signedOriginal,
    ] = await Promise.all([
      this.db
        .getClient()
        .from("procurement_document_lines")
        .select("*")
        .eq("document_id", id)
        .order("line_no"),
      this.db
        .getClient()
        .from("procurement_document_links")
        .select("*")
        .eq("document_id", id),
      this.signOriginal(doc.storage_path ?? null),
    ]);

    // ADR 0020: a read that failed is not a paper with no lines. Answering
    // `lines: []` made the card read "no lines on this paper" for a database
    // that was only unreachable, and the sheet below it offered a verify.
    if (linesErr)
      throw new HttpException(
        `The lines on this paper could not be read: ${linesErr.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (linksErr)
      throw new HttpException(
        `The orders this paper is linked to could not be read: ${linksErr.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

    // Decision E48 — the receipts page renders the stored photo/PDF beside
    // the extracted lines. storage_path is a private-bucket object path, not
    // a URL, so it needs a short-lived signed URL to be viewable at all.
    // Best-effort: a signing failure must not take down the rest of the
    // document, since the extraction and match evidence do not depend on it.
    // Shared with `GET :id/canonical` so the two panes cannot drift.
    //
    // AND THE REASON TRAVELS WITH IT. This destructured `imageUrl` alone and
    // dropped `reason` on the floor, so "no file was ever stored", "the path is
    // there and signing failed" and "the bucket is unreachable" all reached the
    // screen as the same `null` — the canonical route has carried the reason
    // since slice 2 and this one had not (ADR 0067).
    const { imageUrl, reason: imageUrlReason } = signedOriginal;

    // The rate a manager filed this paper at, so the card still says "filed at
    // ..." after a reload. It is read from the NEWEST restatement only: a rate
    // from an older conversion, with a relabel after it, is a conversion into a
    // money the paper is no longer filed in (r105). A failed read says so; it is
    // never read as "filed at no rate" (ADR 0020).
    const { data: fxRows, error: fxError } = await this.db
      .getClient()
      .from("procurement_document_currency_changes")
      .select("paper_currency, new_currency, exchange_rate, rate_date")
      .eq("document_id", id)
      .eq("restaurant_id", user.restaurantId)
      .eq("change_kind", "restated")
      .limit(1)
      .order("changed_at", { ascending: false });
    const newest = ((fxRows ?? []) as {
      paper_currency: string | null;
      new_currency: string;
      exchange_rate: number | string | null;
      rate_date: string | null;
    }[])[0] ?? null;
    const fxFiled =
      newest &&
      newest.exchange_rate != null &&
      newest.paper_currency &&
      newest.rate_date &&
      (newest.new_currency ?? "").trim().toUpperCase() ===
        ((doc as { currency?: string | null }).currency ?? "").trim().toUpperCase()
        ? (newest as {
            paper_currency: string;
            new_currency: string;
            exchange_rate: number | string;
            rate_date: string;
          })
        : null;
    const filedAt = fxFiled
      ? {
          from: fxFiled.paper_currency,
          to: fxFiled.new_currency,
          rate: Number(fxFiled.exchange_rate),
          rateDate: fxFiled.rate_date,
          sentence: filedAtSentence(
            fxFiled.paper_currency,
            fxFiled.new_currency,
            Number(fxFiled.exchange_rate),
            fxFiled.rate_date,
          ),
        }
      : null;

    const out = {
      document: {
        ...doc,
        imageUrl,
        imageUrlReason,
        filedAt,
        filedAtReason: fxError
          ? `The rate this paper was filed at could not be read (${fxError.message}).`
          : null,
      } as Record<string, unknown>,
      lines: (lines ?? []) as Record<string, unknown>[],
      links: links ?? [],
    };
    // B4 verify 2 (2026-12-05): the list withholds a paper's amounts from a
    // session that does not hold the house's money, and this read by id gave
    // them all back. Same rule, same columns, and the lines' prices with them;
    // the answer says so at its root, as the list does.
    if (holdsHouseMoney(user?.role ?? null)) return out;
    withholdListedAmounts(out.document);
    out.lines.forEach(withholdLineAmounts);
    return { ...out, amountsWithheld: true as const };
  }

  /**
   * The extraction door. Class-level `@UseGuards(JwtAuthGuard)` signs the
   * caller in, `assertHoldsHouseMoney` refuses one who does not hold the
   * house's money (the reading writes every price on the document), and
   * `restaurantId` comes from the token exactly as it does on every sibling
   * route — the id in the path is scoped by it, never trusted on its own.
   */
  @Post(":id/extraction")
  @ApiOperation({
    summary: "Apply an extraction produced outside this gateway",
    description:
      "Fills a document that was stored UNREAD (ADR 0104 D6) with an extraction someone else performed — today, a Claude Code session reading the PDF, because the configured Anthropic key has no credit. The body is the same JSON DocumentExtractorService asks a model for, and it goes through the same `normalize` (validation, tie-out, warnings) that a model's answer does; `model` is recorded verbatim in extraction_model so the row says who read the page. " +
      "409 if the document already has lines or a non-degraded extraction: this door FILLS an unread document and never overwrites a read one, because overwriting would silently discard a manager's corrections. 422 if the body is not the contract's JSON, or carries no lines. Writes no stock, cost or orders — the gateway's own extractor remains the product path. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before anything is read or written.",
  })
  async applyExtraction(
    @Param("id") id: string,
    @Body() body: ApplyExtractionDto,
    @CurrentUser() user: AuthedUser,
  ) {
    // Outside the try below, whose catch turns unknown messages into 500s.
    assertHoldsHouseMoney(user, "extraction");
    let applied: Awaited<
      ReturnType<DocumentIntakeService["applyExternalExtraction"]>
    >;
    try {
      applied = await this.intake.applyExternalExtraction(
        user.restaurantId,
        id,
        body.rawText,
        body.model,
        user.userId,
      );
    } catch (error) {
      const msg: string = error?.message ?? "Failed to apply the extraction";
      if (msg === "NOT_FOUND")
        throw new HttpException("Not found", HttpStatus.NOT_FOUND);
      if (msg.startsWith("ALREADY_READ:"))
        throw new HttpException(msg.slice(13), HttpStatus.CONFLICT);
      if (msg.startsWith("UNPARSABLE:"))
        throw new HttpException(msg.slice(11), HttpStatus.UNPROCESSABLE_ENTITY);
      throw new HttpException(msg, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    // The document as `GET :id` returns it, read back through that route's own
    // code rather than reassembled here — the two shapes cannot drift if there
    // is only one of them.
    const detail = await this.detail(id, user);
    return {
      ...detail,
      warnings: applied.warnings,
      tieOut: applied.tieOut,
      // Never omitted when it failed: a document whose lines landed and whose
      // revision did not is a different thing from one where both did.
      revision: applied.revision,
      // ADR 0104 D15 — what resolving the vendor answered on this read.
      ...(applied.vendor ? { vendor: applied.vendor } : {}),
      ...(applied.duplicateOf ? { duplicateOf: applied.duplicateOf } : {}),
      ...(applied.vendorStampError
        ? { vendorStampError: applied.vendorStampError }
        : {}),
    };
  }

  @Post(":id/match")
  @ApiOperation({
    summary: "Pair this document's lines with the lines that were ordered",
    description:
      "Writes only unambiguous matches (exact vendor SKU, no substitution). Everything else comes back under `suggested` for one-tap confirmation and is NOT persisted — a wrong link writes one wine's invoice price onto another wine's cost lot, which looks fine and surfaces months later as margin drift on two products. Lines a human already paired are left alone, so re-running never reverts a correction. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before anything is read or written.",
  })
  async match(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    // Outside the try: a refusal is a 403 in words, never a re-wrapped 500.
    assertHoldsHouseMoney(user, "match");
    try {
      return await this.intake.matchDocumentLines(id, user.restaurantId);
    } catch (error) {
      throw new HttpException(
        error.message || "Failed to match lines",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post(":id/lines/:lineId/link-item")
  @ApiOperation({
    summary: "Link this line to a shelf, and remember the pairing for this vendor",
    description:
      "ADR 0104 D12 slice 4. A person names the restaurant item this line is about; the line carries it from then on (`procurement_document_lines.inventory_id`), which is what lets a VERIFIED delivery finalise the cost for that item (ADR 0103 A1/A12). " +
      "The act is also APPENDED to the mapping memory, so the next document from the same vendor carries the shelf as a PROPOSAL — a tick a person gives, never a booking and never a number. " +
      "`source` says whether the person accepted what the memory proposed (`remembered`) or chose the shelf themselves (`chosen`). " +
      "Pass `inventoryId: null` for \"not this one\": the line is cleared AND the memory FORGETS the pairing — it is not averaged away, it is gone, because a majority of wrong ticks is still the wrong shelf. " +
      "Nothing here books stock or writes a cost.",
  })
  async linkLineToItem(
    @Param("id") documentId: string,
    @Param("lineId") lineId: string,
    @Body() body: { inventoryId?: string | null; source?: "chosen" | "remembered" },
    @CurrentUser() user: AuthedUser,
  ) {
    requireUuid(documentId, "document id");
    requireUuid(lineId, "line id");
    try {
      return await this.mapping.linkLineToItem({
        documentId,
        lineId,
        restaurantId: user.restaurantId,
        userId: user.userId,
        inventoryId: body?.inventoryId ?? null,
        // Default `chosen`: claiming a person merely confirmed what we proposed,
        // when we do not know that, would overstate the memory's own record.
        source: body?.source === "remembered" ? "remembered" : "chosen",
      });
    } catch (error) {
      const msg: string = error?.message ?? "Failed to link the line to an item";
      if (msg === "NOT_FOUND")
        throw new HttpException(
          "Document or line not found",
          HttpStatus.NOT_FOUND,
        );
      if (msg === "ITEM_NOT_FOUND")
        throw new HttpException(
          "That item does not belong to this restaurant, so the line was not linked.",
          HttpStatus.NOT_FOUND,
        );
      throw new HttpException(msg, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  /**
   * r113 (DD-r111-34): before a paper is sealed, which drinks' cost a serve it
   * moves, priced through the drink sheet's own derivation with this paper's
   * delivered units at the price the seal would post. Writes nothing. Owner
   * and manager only, by `RolesGuard` and in words (a cost is house money).
   */
  @Get(":id/recipe-impact")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Which drinks' cost a serve sealing this paper would move",
    description:
      "Owners and managers only (403 in words otherwise). Information only: it never changes a cost. Each drink whose current recipe names a good on this paper, with its cost a serve now and after the seal, priced as /cocktails prices it. A good the seal would leave provisional is listed in `held` with the reason, and its drinks' move is not said. A paper that is not this house's is a 404.",
  })
  async recipeImpact(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    requireUuid(id, "document id");
    if (!holdsHouseMoney(user?.role ? String(user.role).trim() : null))
      throw new HttpException(
        "Which drinks a paper moves is shown to the owner and managers of the house.",
        HttpStatus.FORBIDDEN,
      );
    try {
      return await readRecipeImpact(
        { db: this.db, deliveryStock: this.deliveryStock, recipes: this.recipes },
        user.restaurantId,
        id,
      );
    } catch (e) {
      if (e instanceof RecipeImpactError) throw new HttpException(e.message, e.status);
      throw e;
    }
  }

  @Get(":id/held-costs")
  @ApiOperation({
    summary: "Which items on this paper could not be costed, and whether the house's tax basis is why",
    description:
      "The items whose landed cost the delivery holds (the lot stays provisional), each with its sentence, and `taxBasisKnown`: false when the house has not said how it treats the tax it pays. Owners and managers only: a cost is desk work. A document that is not this house's is a 404, the same as one that does not exist; an unreadable step is a 500 in words, never an empty list.",
  })
  async heldCosts(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    requireUuid(id, "document id");
    if (!holdsHouseMoney(user?.role ? String(user.role).trim() : null))
      throw new HttpException(
        "What a paper's cost is held for is desk work, so it is an owner's or a manager's to read. Ask a manager or an owner of this house.",
        HttpStatus.FORBIDDEN,
      );
    const read = await this.deliveryStock.heldCostsOfDocument(user.restaurantId, id);
    if (!read.ok) throw new HttpException(read.error, read.status);
    return read.value;
  }

  @Get(":id/line-mappings")
  @ApiOperation({
    summary: "Who linked which line to which shelf on this document, and when",
    description:
      "The append-only log behind the mapping memory (ADR 0104 D5/D12). Newest first. An `unlinked` row is a person saying \"not this one\" — a real act, kept, not a gap.",
  })
  async lineMappings(@Param("id") id: string, @CurrentUser() user: AuthedUser) {
    requireUuid(id, "document id");
    const log = await this.mapping.logFor(id, user.restaurantId);
    // A failed read is not an empty log (ADR 0067).
    if (!log.ok)
      throw new HttpException(log.error, HttpStatus.INTERNAL_SERVER_ERROR);
    return { entries: log.value };
  }

  @Post(":id/lines/:lineId/link")
  @ApiOperation({
    summary: "Confirm a suggested line pairing",
    description:
      "The human half of line matching. Pass orderLineId to accept a suggestion, or null to unlink one that was wrong. " +
      "The answer is APPENDED, never substituted (ADR 0059): a pairing the machine proposed keeps its proposed_confidence / proposed_method untouched, and this endpoint adds confirmed_by / confirmed_at beside them. " +
      "Only a pairing no machine ever proposed gets match_method 'manual' — there is no proposal there to preserve. " +
      "Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before anything is read or written. " +
      "An orderLineId that is not a uuid is refused with 400 before any read. " +
      "A uuid that is not a line of one of this restaurant's orders is refused with 404, the same answer as an id that does not exist.",
  })
  async linkLine(
    @Param("id") documentId: string,
    @Param("lineId") lineId: string,
    @Body() body: { orderLineId?: string | null },
    @CurrentUser() user: AuthedUser,
  ) {
    requireUuid(documentId, "document id");
    requireUuid(lineId, "line id");
    // A wrong pairing writes one wine's invoice price onto another wine's cost
    // lot (`match`'s description), so it is desk work. Outside the try.
    assertHoldsHouseMoney(user, "line_link");
    // The body's id reaches the same uuid column, through the ownership read in
    // confirmLineMatch. Malformed, it would come back as 22P02 and leave the
    // catch below as a 500, so it is the caller's 400 here, before any read.
    const orderLineId = body?.orderLineId ?? null;
    if (
      orderLineId !== null &&
      !(typeof orderLineId === "string" && UUID_RE.test(orderLineId))
    )
      throw new HttpException(
        "The orderLineId in this request is not an id we can read.",
        HttpStatus.BAD_REQUEST,
      );
    try {
      return await this.intake.confirmLineMatch(
        documentId,
        lineId,
        user.restaurantId,
        user.userId,
        orderLineId,
      );
    } catch (error) {
      if (error?.message === "NOT_FOUND")
        throw new HttpException("Line not found", HttpStatus.NOT_FOUND);
      // The same answer for another house's order line and for an id that does
      // not exist (document-intake.service.ts, confirmLineMatch).
      if (error?.message === "ORDER_LINE_NOT_FOUND")
        throw new HttpException(
          "This restaurant has no order line with that id, so the line was not paired.",
          HttpStatus.NOT_FOUND,
        );
      throw new HttpException(
        error?.message || "Failed to confirm the pairing",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Begin the hold on a line correction. Returns a one-time seal, once.
   *
   * THE PATCH IS IN THE BODY HERE TOO, and that is the point rather than an
   * inconvenience: the seal is taken over the correction about to be made, so a
   * token obtained for "qty 12" cannot be spent to write 120. The page sends the
   * same patch to both routes; anything else refuses with "This document changed
   * after the seal was issued".
   */
  @Post(":id/lines/:lineId/edit-seal-challenge")
  @ApiOperation({
    summary: "Mint the one-time seal a line correction has to carry back",
    description:
      "`challenge` (returned once, never stored in the clear), `expiresAt` and `act` — the act is `line_edit`, so this token cannot be spent on `POST :id/verify` or `PATCH :id/currency`. It is bound to this actor, this document, this line AS IT STANDS and this exact patch: a second manager's correction landing in between refuses it. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async mintLineEditSeal(
    @Param("id") documentId: string,
    @Param("lineId") lineId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthedUser,
  ): Promise<{ challenge: string; expiresAt: string; act: string }> {
    assertHoldsHouseMoney(user, "line_edit");
    return this.mintSeal(
      user,
      documentId,
      "line_edit",
      await this.readLineEditSealArgs(
        documentId,
        lineId,
        user.restaurantId,
        body ?? {},
      ),
    );
  }

  @Patch(":id/lines/:lineId")
  @ApiOperation({
    summary: "Correct one extracted line by hand, behind a redeemed seal",
    description:
      "The receipts brief's editable half (ADR 0045 §5): a manager fixes what the model misread, then confirms. Only a pre-verification document (received / needs_review) may be edited — a verified document is the record a vendor dispute leans on, and there is deliberately no un-verify. Edits are anonymous drafts; provenance is carried by verify, which stamps who confirmed the final transcription. The document's tie-out is recomputed through the same rule extraction uses, so an edit can never leave a stale ties-out claim standing. Note the tie-out arithmetic prefers a line's stated lineTotal over qty × unitPrice — that is the paper's own claim; correcting qty alone moves the tie-out only when the line has no stated total, which is the honest reading, not a bug. qty_bottles is derived and follows qty/packSize corrections automatically unless set explicitly. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async editLine(
    @Param("id") documentId: string,
    @Param("lineId") lineId: string,
    @Body()
    body: {
      qty?: number;
      unitPrice?: number | null;
      lineTotal?: number | null;
      description?: string | null;
      vintage?: number | null;
      packSize?: number;
      qtyBottles?: number;
      freeGoodsQty?: number;
      allowance?: number | null;
      uom?: string;
      vendorSku?: string | null;
    },
    @CurrentUser() user: AuthedUser,
    // The seal travels in the SAME header as the order and payment writes, so a
    // caller has one thing to learn and the acts cannot be confused by shape —
    // only by the act the token was minted for, which the seal service compares.
    @Headers("x-seal-challenge") challenge?: string,
  ) {
    // A malformed id is refused BEFORE any seal is read or spent: the 400 costs
    // nothing and a seal is scarce (one redemption). This is the ordering main's
    // line-route-uuid-guard spec asserts, where every collaborator throws if it
    // is reached before the guard.
    requireUuid(documentId, "document id");
    requireUuid(lineId, "line id");
    // The role after the ids and before the seal: a refused person spends no
    // seal, and nothing below is read for them.
    assertHoldsHouseMoney(user, "line_edit");

    // BEFORE the write, and outside the try/catch below: a refused seal is a
    // 403 with a whole sentence, and this method's catch turns unknown messages
    // into 500s. It is deliberately NOT wrapped.
    await this.assertSealed(user, documentId, "line_edit", challenge, () =>
      this.readLineEditSealArgs(
        documentId,
        lineId,
        user.restaurantId,
        (body ?? {}) as Record<string, unknown>,
      ),
    );

    try {
      return await this.intake.editLine(
        documentId,
        lineId,
        user.restaurantId,
        body ?? {},
      );
    } catch (error) {
      const msg: string = error?.message ?? "Failed to edit line";
      if (msg === "NOT_FOUND")
        throw new HttpException(
          "Document or line not found",
          HttpStatus.NOT_FOUND,
        );
      if (msg.startsWith("NOT_EDITABLE:"))
        throw new HttpException(
          `Only a document awaiting review can be edited — this one is ${msg.slice(13)}.`,
          HttpStatus.CONFLICT,
        );
      if (msg.startsWith("BAD_FIELD:") || msg === "EMPTY_PATCH")
        throw new HttpException(msg, HttpStatus.BAD_REQUEST);
      throw new HttpException(msg, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  /**
   * RULE 3 — the house deliberately changes an invoice's currency.
   *
   * Founder, 2026-09-06 (batch 63): *"take the houses own currency, but AI needs
   * to or otherwise house delibaretly chnage it to other currency if the invoice
   * is other than their default"*. Rules 1 and 2 (`invoice-currency.ts`) file an
   * invoice's money under the document's own currency, or the house's, or
   * WITHHOLD it — refused when neither states one, held when the model saw a
   * different one. This is the door out of both.
   *
   * WHAT IT DOES
   *   1. Refuses anyone who is not a manager or an owner here, in a sentence
   *      that names what they are and who can do it. Staff are DISABLED with the
   *      sentence on the page, never shown a button that fails.
   *   2. Writes the audit row FIRST — who, when, the previous value, the
   *      document's status at the time, and what the re-filing is about to
   *      move. If the log cannot be written the currency is not changed:
   *      a restatement nobody recorded is exactly what this rule exists to stop.
   *   3. Re-files the money off `procurement_documents.extracted` — the whole
   *      parse, kept precisely so a held document does not have to be uploaded
   *      again — and says what moved.
   *
   * SEALED SINCE 2026-09-06 (batch 64), AND THE QUESTION BELOW IS WHY.
   *
   * This docblock used to end "NOT SEALED, DELIBERATELY", on the grounds that
   * sealing one route inside an unsealed corridor *"would read as a policy while
   * leaving the other six non-GET routes on this controller open"*, and that
   * whether procurement as a whole should be sealed was a founder question
   * rather than a decision to take one route at a time. It was put to the
   * founder and the answer was **"Decide as a module: seal all three"** — verify,
   * line edit and currency restatement, each taking a redeemed seal like the
   * payment and register acts do. So the gate here is now role, PLUS a
   * one-time seal bound to this document and to the pair of codes
   * (`document-seal.ts`), PLUS the append-only log.
   *
   * The rest of the controller is still unsealed and is meant to be visible as
   * such: `scripts/check_money_routes_are_sealed.py` prints every write route on
   * this file that no census names, rather than passing over it in silence.
   *
   * A VERIFIED DOCUMENT MAY STILL BE RESTATED, unlike a line edit
   * (`PATCH :id/lines/:lineId` refuses anything past review). The two are not
   * the same act: an edit changes what the paper is claimed to SAY, and a
   * verified document is the transcription somebody stood behind; this changes
   * what its figures are DENOMINATED IN, which is a fact about the vendor that
   * a verification never asserted. The status at the time is written to the log
   * so a restatement after verification is legible as one.
   */
  /**
   * Begin the hold on a restatement. Returns a one-time seal, once.
   *
   * EVERYTHING THAT WOULD REFUSE THE WRITE REFUSES THE SEAL FIRST — the currency
   * has to be a real ISO 4217 code and the caller has to be a manager or an
   * owner here, checked in the same words as below. A manager handed a seal that
   * is going to be refused a second and a half later learns that the seal is
   * decoration.
   */
  @Post(":id/currency-seal-challenge")
  @ApiOperation({
    summary: "Mint the one-time seal a currency restatement has to carry back",
    description:
      "`challenge` (returned once, never stored in the clear), `expiresAt` and `act` — the act is `currency_restate`. Bound to this actor, this document, the code being written AND the code the document carries now, so a seal minted to move a held invoice to EUR cannot be spent after somebody else filed it in USD. Refused with the same sentences the write gives: a code that is not a currency is a 400, a caller who is not a manager or an owner is a 403.",
  })
  async mintCurrencySeal(
    @Param("id") id: string,
    @Body() body: { currency?: string },
    @CurrentUser() user: AuthedUser,
  ): Promise<{ challenge: string; expiresAt: string; act: string }> {
    const next = String(body?.currency ?? "")
      .trim()
      .toUpperCase();
    if (!isIso4217(next))
      throw new HttpException(
        `${notACurrencyBecause(body?.currency)} Nothing was sealed and nothing was changed: a seal names the act it approves, and there is no act here to approve.`,
        HttpStatus.BAD_REQUEST,
      );
    await this.assertMayRestateCurrency(user);
    return this.mintSeal(
      user,
      id,
      "currency_restate",
      await this.readCurrencySealArgs(id, user.restaurantId, next),
    );
  }

  /**
   * MAY THIS PERSON RESTATE A CURRENCY HERE — asked twice, in one place.
   *
   * The role is asserted when the seal is ISSUED and again when the write
   * arrives, so a manager demoted between the two cannot spend a token they were
   * legitimately given (the rule `payment-methods.controller.ts` states for the
   * same reason). The sentence is this route's own, because
   * `assertCanManageRestaurant`'s does not say what the caller IS, that nothing
   * was written, or what to do next.
   */
  private async assertMayRestateCurrency(user: AuthedUser): Promise<string | null> {
    // WHO THIS PERSON IS HERE. `null` means "not proven to hold any role" —
    // a read that failed and a person with no row are indistinguishable at this
    // layer, and neither may pass (`order-approval-gate.ts`'s header).
    const role = await this.organizations.resolveRestaurantRole(
      user.userId,
      user.restaurantId,
    );
    try {
      await this.organizations.assertCanManageRestaurant(
        user.userId,
        user.restaurantId,
        "restate an invoice's currency",
      );
    } catch {
      throw new HttpException(
        `Restating an invoice's currency re-files its money, so it is a manager's or an owner's decision. ` +
          `${role ? `You are signed in as ${role} at this house` : "This session could not be shown to hold any role at this house"}, so nothing was changed. Ask a manager or an owner to restate it.`,
        HttpStatus.FORBIDDEN,
      );
    }
    return role;
  }

  @Patch(":id/currency")
  @ApiOperation({
    summary:
      "Restate what currency this invoice's money is in, behind a redeemed seal",
    description:
      "The house's deliberate change (founder, 2026-09-06). Managers and owners only; staff are refused in words. Takes a one-time seal in `X-Seal-Challenge`, minted by `POST :id/currency-seal-challenge` when the hold begins and redeemed exactly once here. Writes an append-only row naming who, when and the previous value, then re-files the document's money — including money rules 1 and 2 withheld — under the currency named, and returns a sentence saying what moved. Without a rate nothing is converted and only the denomination changes. With `fromCurrency`, `rate` and `rateDate` (all three) every line and charge is converted, to the cent, and the rate is kept on the audit row.",
  })
  async restateCurrency(
    @Param("id") id: string,
    @Body()
    body: {
      currency?: string;
      reason?: string;
      fromCurrency?: string;
      rate?: number;
      rateDate?: string;
    },
    @CurrentUser() user: AuthedUser,
    @Headers("x-seal-challenge") challenge?: string,
  ) {
    /*
     * MEMBERSHIP, NOT SHAPE. This route used to ask `/^[A-Z]{3}$/`, so
     * `PATCH :id/currency` with `"ZZZ"` re-filed a whole invoice's money under
     * a denomination that does not exist — and wrote an append-only audit row
     * saying a manager had decided it. `common/iso-4217.ts` holds the list and
     * is mirrored against the web's own picker by a spec.
     */
    const next = String(body?.currency ?? "").trim().toUpperCase();
    if (!isIso4217(next))
      throw new HttpException(
        `${notACurrencyBecause(body?.currency)} Nothing was changed: this route re-files an invoice's money under the code it is given, and money cannot be denominated in something that is not a currency.`,
        HttpStatus.BAD_REQUEST,
      );

    // A conversion carries three answers, all or none (r104 g1); a missing rate is never read as 1.
    const asked =
      body?.fromCurrency != null || body?.rate != null || body?.rateDate != null;
    let fx: { rate: number; from: string; rateDate: string } | null = null;
    if (asked) {
      const from = String(body?.fromCurrency ?? "").trim().toUpperCase();
      // Said as what it is: a rate or a day without the paper's own currency is
      // a half-stated conversion, not "no currency was sent" when one was.
      if (body?.fromCurrency == null || String(body.fromCurrency).trim() === "")
        throw new HttpException(
          "A conversion has to say which currency the paper's own figures are in (fromCurrency), together with the rate and the day it is from. Nothing was changed.",
          HttpStatus.BAD_REQUEST,
        );
      if (!isIso4217(from))
        throw new HttpException(
          `${notACurrencyBecause(body?.fromCurrency)} Nothing was changed: a conversion has to say which currency the paper's own figures are in.`,
          HttpStatus.BAD_REQUEST,
        );
      if (from === next)
        throw new HttpException(
          `The paper's currency and the currency it is being filed in are both ${next}, so there is nothing to convert. Nothing was changed.`,
          HttpStatus.BAD_REQUEST,
        );
      const rate = typeof body?.rate === "string" ? Number(body.rate) : body?.rate;
      const bad = rateProblem(rate);
      if (bad)
        throw new HttpException(`${bad} Nothing was changed.`, HttpStatus.BAD_REQUEST);
      const rateDate = String(body?.rateDate ?? "").trim();
      const day = /^\d{4}-\d{2}-\d{2}$/.test(rateDate)
        ? new Date(`${rateDate}T00:00:00Z`)
        : null;
      if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== rateDate)
        throw new HttpException(
          "The day the exchange rate is from has to be a real date, written YYYY-MM-DD. Nothing was changed.",
          HttpStatus.BAD_REQUEST,
        );
      if (day.getTime() > Date.now() + 24 * 3600 * 1000)
        throw new HttpException(
          "The exchange rate cannot be from a day that has not come yet. Nothing was changed.",
          HttpStatus.BAD_REQUEST,
        );
      // The money a paper is costed in is the house's own. The screen only
      // offers that target; the gateway holds it too (r105).
      const { data: houseRow, error: houseError } = await this.db
        .getClient()
        .from("restaurants")
        .select("currency")
        .eq("id", user.restaurantId)
        .maybeSingle();
      if (houseError)
        throw new HttpException(
          `The house's own currency could not be read, so nothing was converted and nothing was changed: ${houseError.message}`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      const houseCode = String(
        (houseRow as { currency?: string | null } | null)?.currency ?? "",
      )
        .trim()
        .toUpperCase();
      if (houseCode && houseCode !== next)
        throw new HttpException(
          `A paper is costed in the house's own money, ${houseCode}, and ${next} is not that. Nothing was converted and nothing was changed.`,
          HttpStatus.BAD_REQUEST,
        );
      fx = { rate: roundRate(rate as number), from, rateDate };
    }

    /*
     * ROLE FIRST, THEN THE SEAL.
     *
     * `assertMayRestateCurrency` is ONE implementation of "may this person
     * manage this house" (`assertCanManageRestaurant`, the same helper
     * `settings.controller.ts` and `mcp-connections` call) with this route's own
     * sentence around it, and it is the same call the MINT makes — so the role
     * is asserted when the seal is issued and again here, and a manager demoted
     * in between cannot spend a token they were legitimately given.
     *
     * `role` comes back for the AUDIT ROW, which records what the actor was.
     * `null` means "not proven to hold any role" — a read that failed and a
     * person with no row are indistinguishable at this layer, and neither may
     * pass (`order-approval-gate.ts`'s header).
     *
     * The order matters: a person who may not restate anything is told so,
     * rather than being told their seal is wrong.
     */
    const role = await this.assertMayRestateCurrency(user);

    // THE SEAL, before the log and before the write. A restatement is a
    // manager's own act on the record a vendor dispute leans on, and a role
    // check answers "may this role" and cannot answer "did a person".
    await this.assertSealed(user, id, "currency_restate", challenge, () =>
      this.readCurrencySealArgs(id, user.restaurantId, next),
    );

    const { data: doc, error: readError } = await this.db
      .getClient()
      .from("procurement_documents")
      .select("id, restaurant_id, currency, status, extracted, total")
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .maybeSingle();
    // A FAILED READ IS NEVER AN EMPTY ONE (ADR 0067): supabase-js resolves
    // `{ data, error }` and never throws, so without this the outage and the
    // missing document both become "Not found".
    if (readError)
      throw new HttpException(
        `This document could not be read, so nothing was changed: ${readError.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    if (!doc) throw new HttpException("Not found", HttpStatus.NOT_FOUND);

    const previous = (doc as { currency?: string | null }).currency ?? null;

    /*
     * RESTATE, OR CONFIRM. The founder added the second one on 2026-09-06 (batch
     * 64): *"let them approve if otherwise"*.
     *
     * Until then `previous === next` was a 409 — right for a page with a sticky
     * button, wrong for the act the receiving refusal now depends on. Item A
     * refuses a keyed-in unit price for a document whose money is not filed, and
     * the act that clears it is a manager saying which currency is right,
     * INCLUDING when the right one is the one the document already carries. A
     * manager who reads a held invoice, sees the model misread a glyph and says
     * "no, USD is correct" has made a decision; under the old rule that decision
     * was an error message, and the only way out was to name a currency they did
     * not believe in.
     *
     * The distinction is RECORDED rather than inferred. `change_kind` is written
     * on the audit row and the database refuses the two lies it could tell — a
     * confirmation whose codes differ, and a restatement that restates nothing
     * (`20260906180000`).
     *
     * A no-op is still refused where it is genuinely a no-op: a document whose
     * currency is NOT RECORDED cannot be "confirmed" as anything, because there
     * is nothing there to agree with — that is a restatement from nothing, and
     * it is what the `previous === null` branch below produces.
     */
    /*
     * ONE CONVERSION PER PAPER (r105). A conversion rewrites every figure, so a
     * paper that already holds a rate row is in the house's money; converting it
     * again converts money that is already converted, and the card would say
     * "costed at 1 TRY = 0.0310 USD" over a 9.30 that should be 310. Refused in
     * words before anything is written. A failed read says it failed.
     */
    if (fx) {
      const { data: prior, error: priorError } = await this.db
        .getClient()
        .from("procurement_document_currency_changes")
        .select("paper_currency, new_currency, exchange_rate, rate_date")
        .eq("document_id", id)
        .eq("restaurant_id", user.restaurantId)
        .not("exchange_rate", "is", null)
        .limit(1);
      if (priorError)
        throw new HttpException(
          `Whether this paper was already converted could not be read, so nothing was changed: ${priorError.message}`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      const was = ((prior ?? []) as {
        paper_currency: string | null;
        new_currency: string;
        exchange_rate: number | string;
        rate_date: string | null;
      }[])[0];
      if (was)
        throw new HttpException(
          `This paper was already converted${
            was.paper_currency && was.rate_date
              ? ` (${filedAtSentence(was.paper_currency, was.new_currency, Number(was.exchange_rate), was.rate_date)})`
              : ""
          }. Converting it again would convert money that is already converted. Nothing was changed.`,
          HttpStatus.CONFLICT,
        );
    }

    const kind: "restated" | "confirmed" =
      previous !== null && previous === next && !fx ? "confirmed" : "restated";
    // `pdcc_kind_matches_the_codes` refuses a 'restated' row with equal codes.
    if (fx && previous !== null && previous === next)
      throw new HttpException(
        `This paper is already filed in ${next}. If its figures are really in ${fx.from} and were never converted, restate it as ${fx.from} first (no rate), then convert. Nothing was changed.`,
        HttpStatus.CONFLICT,
      );
    // A CONVERSION MULTIPLIES WHATEVER FIGURES STAND ON THE ROWS (r104 reviewer).
    // Naming a "from" other than the currency the paper is filed in would
    // multiply figures that are not in that currency.
    if (fx && previous !== null && fx.from !== previous)
      throw new HttpException(
        `This paper is filed in ${previous}, so it cannot be converted from ${fx.from}. Nothing was changed.`,
        HttpStatus.CONFLICT,
      );
    // ... AND AFTER ONE CONVERSION THE ROWS HOLD CONVERTED FIGURES. Relabelling
    // them back, or converting them again, would file USD figures under a TRY
    // label and multiply them a second time (120.00 -> 3.60 -> 0.11). So a
    // paper whose latest change is a conversion is not changed again here.
    // A failed read says so (ADR 0020): it is never "no earlier conversion".
    if (kind === "restated") {
      const { data: lastChange, error: lastError } = await this.db
        .getClient()
        .from("procurement_document_currency_changes")
        .select("paper_currency, exchange_rate, rate_date, new_currency")
        .eq("document_id", id)
        .eq("restaurant_id", user.restaurantId)
        .order("changed_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lastError)
        throw new HttpException(
          `This paper's earlier currency changes could not be read, so nothing was changed: ${lastError.message}`,
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      const last = lastChange as {
        paper_currency?: string | null;
        exchange_rate?: number | string | null;
        rate_date?: string | null;
        new_currency?: string | null;
      } | null;
      if (last && last.exchange_rate != null)
        throw new HttpException(
          `This paper's figures were already converted from ${last.paper_currency ?? "another currency"} to ${last.new_currency ?? previous ?? "its current currency"} at ${last.exchange_rate}${last.rate_date ? ` (rate of ${last.rate_date})` : ""}. Changing its currency again would treat converted figures as if they were the paper's own. Nothing was changed.`,
          HttpStatus.CONFLICT,
        );
    }

    /*
     * WHAT THE RE-FILING WILL MOVE, computed but NOT written here.
     *
     * The WRITE of `computed_lines_total`, `tie_out_delta` and `ties_out`
     * belongs to `DocumentIntakeService` — they are the machine's own proposal
     * about this document and ADR 0059's rule is that a proposal is written by
     * the thing that proposed it, with a human's answer appended rather than
     * substituted. `scripts/check_proposal_preservation.py` names that file as
     * their declared writer and FAILED this route when it wrote them itself.
     *
     * `planRefileForCurrency` is READ-ONLY and lives on the intake service for
     * the same reason: it reads the document's CURRENT lines and decides which
     * reading a re-filing will use, and a second copy of that decision here is
     * how the log comes to describe a re-filing different from the one that
     * happens. The log is written BEFORE the change lands, so it has to be
     * asked first.
     *
     * IT NAMES ITS SOURCE, and that is BLOCKER 2's other half. Until 2026-09-06
     * this preview read `procurement_documents.extracted` — the parse as it was
     * at intake, which `editLine` never updates — so a hand-corrected line was
     * reverted by a restatement and the audit row recorded the reverted figures
     * as though they were the document's. `source` on the row now says whether
     * the figures came from the document as it stands or from the reading a
     * hold had withheld.
     */
    let preview: Awaited<
      ReturnType<DocumentIntakeService["planRefileForCurrency"]>
    >["plan"];
    let previousTotal: number | null;
    try {
      const planned = await this.intake.planRefileForCurrency(
        id,
        user.restaurantId,
        fx,
      );
      preview = planned.plan;
      previousTotal = planned.previousTotal;
    } catch (err: any) {
      // A FAILED READ IS NEVER AN EMPTY ONE. Without this the outage would be
      // logged as "this document has nothing to re-file" and the currency would
      // change anyway, on a row saying no money moved.
      throw new HttpException(
        `This document's figures could not be read, so nothing was changed: ${String(
          err?.message ?? "unknown error",
        ).replace(/^REFILE_READ_FAILED:/, "")}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    const pricedLines = preview
      ? preview.lines.filter((l) => l.unit_price != null || l.line_total != null)
          .length
      : 0;

    // THE LOG FIRST. A restatement nobody recorded is the thing this rule
    // exists to prevent, so a log that cannot be written stops the change
    // rather than riding along behind it.
    const { error: logError } = await this.db
      .getClient()
      .from("procurement_document_currency_changes")
      .insert({
        document_id: id,
        restaurant_id: user.restaurantId,
        previous_currency: previous,
        new_currency: next,
        // Which of the two acts this row is. An EXPLICIT key, never a
        // conditional spread — `check_order_capture_contract.py` reads this
        // literal without executing it.
        change_kind: kind,
        // `public.users.user_id`, which is the id the JWT carries. NOT an
        // `auth.users` id: the two tables are disjoint in this database.
        changed_by: user.userId,
        // The name AS IT IS NOW, stored rather than joined. `name` is the field
        // the session actually has; `fullName` is set nowhere in this gateway,
        // and falling back to the email address while calling it a name is the
        // defect fixed on `uploadedByName` in this same file.
        changed_by_label:
          user.name?.trim() || user.email?.trim() || "an unnamed session",
        changed_by_role: role as string,
        document_status: (doc as { status?: string | null }).status ?? null,
        money_refiled: {
          previous_currency: previous,
          new_currency: next,
          previous_total: previousTotal,
          refiled_document: preview?.document ?? null,
          refiled_line_count: preview?.lines.length ?? 0,
          priced_lines: pricedLines,
          snapshot_readable: preview != null,
          // WHICH READING THESE FIGURES CAME FROM. `current_rows` means the
          // document as it stands, corrections included; `withheld_snapshot`
          // means the reading a hold had stripped and kept. A row that does
          // not say cannot be used afterwards to tell a re-filing from a
          // revert, which is exactly what went wrong here.
          source: preview?.source ?? null,
          source_said: preview?.sourceSaid ?? null,
        },
        reason: body?.reason?.trim() || null,
        // The conversion's rate, kept so it can be re-checked; NULL on a relabel.
        paper_currency: fx ? fx.from : null,
        exchange_rate: fx ? fx.rate : null,
        rate_date: fx ? fx.rateDate : null,
      });
    if (logError)
      throw new HttpException(
        `The currency was NOT changed: the change could not be recorded (${logError.message}), and a restatement nobody can see afterwards is worse than one that never happened.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

    /*
     * THE CURRENCY IS THE PERSON'S ANSWER, so this route writes it. One key,
     * one inline literal — `check_order_capture_contract.py` can only read a
     * write whose column names are literal.
     *
     * It moves on its own, ahead of the figures, so that a document whose
     * stored reading cannot be parsed is still re-LABELLED without having the
     * money it already carries erased by a null fallback.
     */
    const { error: writeError } = await this.db
      .getClient()
      .from("procurement_documents")
      .update({ currency: next })
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId);
    if (writeError)
      throw new HttpException(
        `The change was logged but the document could not be written (${writeError.message}), so its currency is UNCHANGED and the log now names a restatement that did not land. Try again.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );

    /*
     * THE FIGURES ARE THE MACHINE'S, so the machine's own writer writes them.
     * `DocumentIntakeService` is the declared writer of `computed_lines_total`,
     * `tie_out_delta` and `ties_out` (ADR 0059,
     * `scripts/check_proposal_preservation.py`), and it re-derives the tie-out
     * through the same `applyTieOut` intake and `editLine` run — so a restated
     * document's arithmetic cannot disagree with an extracted one's.
     */
    let refile: Awaited<
      ReturnType<DocumentIntakeService["refileMoneyForCurrency"]>
    >;
    try {
      refile = await this.intake.refileMoneyForCurrency(
        id,
        user.restaurantId,
        next,
        fx,
      );
    } catch (err: any) {
      const msg: string = err?.message ?? "unknown error";
      throw new HttpException(
        `The currency is now ${next} and the change is logged, but the figures could not be re-filed (${msg.replace(/^REFILE_(READ|WRITE)_FAILED:/, "")}). The document is labelled and its money is unchanged — restate it again once the write works.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    return {
      id,
      currency: next,
      previousCurrency: previous,
      changedByRole: role,
      /** `restated` or `confirmed` — the row says which, and so does this. */
      kind,
      sentence:
        kind === "confirmed"
          ? `Currency CONFIRMED as ${next}: it did not change, and a manager has now said it is right. That is what ends a hold — the receiving screen will accept a price on this document from here. ${refile.sentence}`
          : `Currency restated ${previous ? `from ${previous}` : "from NOT RECORDED (its money was withheld)"} to ${next}. ${refile.sentence}`,
      moneyRefiled: refile.snapshotReadable,
      linesRefiled: refile.linesRefiled,
      lineFailures: refile.lineFailures,
      filedAt: fx
        ? {
            from: fx.from,
            to: next,
            rate: fx.rate,
            rateDate: fx.rateDate,
            sentence: filedAtSentence(fx.from, next, fx.rate, fx.rateDate),
          }
        : null,
    };
  }

  /**
   * Begin the hold on a verification. Returns a one-time seal, once.
   *
   * The seal is taken over the WHOLE TRANSCRIPTION — every line as well as the
   * document's own figures — because that is what a verification asserts and
   * because there is no un-verify. A token minted while the reviewer was reading
   * the lines cannot be spent after one of them was corrected: the person's name
   * would otherwise stand behind a figure they never saw, on the record a vendor
   * dispute leans on. See `document-seal.ts`.
   */
  @Post(":id/verify-seal-challenge")
  @ApiOperation({
    summary: "Mint the one-time seal a verification has to carry back",
    description:
      "`challenge` (returned once, never stored in the clear), `expiresAt` and `act` — the act is `verify`, so this token cannot be spent on a line correction or a currency restatement. Bound to this actor, this document and the transcription AS IT STANDS: a line corrected between the hold and the write refuses it with 'This document changed after the seal was issued'. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async mintVerifySeal(
    @Param("id") id: string,
    @CurrentUser() user: AuthedUser,
  ): Promise<{ challenge: string; expiresAt: string; act: string }> {
    assertHoldsHouseMoney(user, "verify");
    return this.mintSeal(
      user,
      id,
      "verify",
      await this.readVerifySealArgs(id, user.restaurantId),
    );
  }

  @Post(":id/verify")
  @ApiOperation({
    summary:
      "Confirm the extraction is faithful to the paper document, behind a redeemed seal",
    description:
      "Records who checked it and when. This asserts only that the transcription is right — it does not accept the charges, apply anything to stock, or settle a discrepancy. Takes a one-time seal in `X-Seal-Challenge`, minted by `POST :id/verify-seal-challenge` when the gesture begins and redeemed exactly once here: the transcription somebody is standing behind has to be the one they read. Owners and managers only (`document-money-gate.ts`): anyone else is refused in words before any seal is minted, redeemed or read.",
  })
  async verify(
    @Param("id") id: string,
    @CurrentUser() user: AuthedUser,
    @Headers("x-seal-challenge") challenge?: string,
  ) {
    assertHoldsHouseMoney(user, "verify");
    await this.assertSealed(user, id, "verify", challenge, () =>
      this.readVerifySealArgs(id, user.restaurantId),
    );

    const { data, error } = await this.db
      .getClient()
      .from("procurement_documents")
      .update({
        status: "verified",
        // Taken from the token. A reviewer the caller names for itself is not a
        // reviewer, and this record is what a vendor dispute leans on.
        verified_by: user.userId,
        verified_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("restaurant_id", user.restaurantId)
      .select("id, status, verified_at")
      .maybeSingle();

    if (error)
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    if (!data) throw new HttpException("Not found", HttpStatus.NOT_FOUND);
    return data;
  }
}
