/**
 * `/communications/letters` — the one route a browser may use to send a letter
 * from this house (ADR 0118).
 *
 * Every route here is JWT-guarded at the class level and tenant-scoped from the
 * SIGNED token (`@CurrentUser()`, read through `houseActor` in
 * house-letters.actor.ts), never from a body field or a path parameter.
 * That is the difference between this and `POST /communications/email`, which is
 * a service-key route carrying no tenant at all and writing no conversation row
 * (communications.controller.ts:207-228).
 *
 * There is no auto-send anywhere in this controller and no route that sends
 * immediately: `POST /letters` queues, the dispatcher sends, and
 * `POST /letters/:id/cancel` stops it in between. A draft (ADR 0230) leaves
 * only through `POST /letters` with its `draftId` — the same refusals, the same
 * undo window.
 */

import { HouseInboxPushService } from "../inbox/gmail-house-push.service";
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../../auth/guards/roles.guard";
import { Roles } from "../../auth/decorators/roles.decorator";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import {
  HouseLettersService,
  LETTER_CATEGORIES,
} from "./house-letters.service";
import { HouseSenderService } from "./house-sender.service";
import { HouseLettersCron } from "./house-letters.cron";
import { HouseInboxCron } from "../inbox/house-inbox.cron";
import { HouseInboxService } from "../inbox/house-inbox.service";
import {
  DeclineLetterRequestDto,
  QueueLetterDto,
  SaveSignatureDto,
  SignatureQueryDto,
  UploadLetterFilesDto,
  ForwardFilesDto,
  UpsertLetterTemplateDto,
} from "./house-letters.dto";
import { HouseLetterFilesService } from "./house-letter-files.service";
import { houseActor, type TokenUser } from "./house-letters.actor";

const UUID_ANSWERS = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@ApiTags("Communications")
@UseGuards(JwtAuthGuard)
@Controller("communications/letters")
export class HouseLettersController {
  constructor(
    private readonly letters: HouseLettersService,
    private readonly sender: HouseSenderService,
    private readonly cron: HouseLettersCron,
    private readonly inboxCron: HouseInboxCron,
    private readonly inbox: HouseInboxService,
    @Optional() private readonly files?: HouseLetterFilesService,
    // mail-r115-7 3/3: whether the mailbox is pushed, for the door's cadence line.
    @Optional() private readonly housePush?: HouseInboxPushService,
  ) {}

  @Get("sender")
  @ApiOperation({
    summary:
      "Where this house's conversation with a vendor lives — which address letters leave from, and whether replies come back to the same mailbox",
  })
  @ApiResponse({
    status: 200,
    description:
      "`kind: none` means no letter may be sent and says why; `kind: unknown` means the read failed and is NOT the same answer. `conversation.where` states the whole thing in four words: `whole_conversation_here`, `letters_leave_only`, `replies_arrive_only`, `shared_mailbox` (plus `unknown` for a failed read), and `conversation.words` says it in a sentence.",
  })
  async senderIdentity(
    @CurrentUser() user: TokenUser & { role?: string | null },
    @Query("answers") answers?: string,
    @Query("fromHouseChoice") fromHouseChoice?: string,
  ) {
    // `userId`, never `id`: JwtStrategy.validate has no `id`, and reading one
    // made `mine` false for every caller, so nobody's own grant was preferred.
    const { userId, restaurantId } = houseActor(user);
    // The role IN THIS HOUSE (jwt.strategy.ts: house_role, never users.role),
    // so the sentence says to an owner that the reading switch is theirs.
    const viewer = { role: user?.role ?? null };
    // A reply names the letter it answers, and leaves from the mailbox that
    // letter came to (r111 mail-gap g1). A key that is not a letter id is
    // read as no reply, so this route never refuses.
    const { identity, replyFrom } =
      typeof answers === "string" && UUID_ANSWERS.test(answers)
        ? await this.letters.replySender(restaurantId, userId, answers, fromHouseChoice === "true", viewer)
        : { identity: await this.sender.resolve(restaurantId, userId, viewer), replyFrom: null };
    return {
      ...identity,
      replyFrom,
      // Whether THIS person's hold sends (ADR 0175 D10; 2026-09-21) — read
      // before the hold so the sheet never discovers it as a refusal after.
      sendOrAsk: await this.letters.sendOrAsk(userId, restaurantId),
      dispatcher: this.cron.lastRun(),
      // The receive half's own report. `dispatcher` says whether letters can
      // still leave; this says whether replies are still arriving, and from
      // when. Both are null until their cron has run once — never a fabricated
      // "nothing to do".
      reader: {
        lastRun: this.inboxCron.lastRun(),
        ...(await this.inbox.statusFor(restaurantId)),
        push: this.housePush ? await this.housePush.statusFor(restaurantId) : null,
      },
      categories: LETTER_CATEGORIES,
    };
  }

  @Post("reader/check")
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "'Check now': read this house's connected mailbox once, sooner than the 5-minute run (DD-r106-9)",
    description:
      "Owner or manager only. At most once a minute per grant, held in house_inbox_cursors, never in process memory; a read already in progress is left alone, so a press that overlaps the 5-minute run files each message once. Same grants, same scope and the same vendor-book bound as the run. 429, with retryAfterSeconds in the body, when pressed inside the minute.",
  })
  async readNow(@CurrentUser() user: TokenUser) {
    const { restaurantId } = houseActor(user);
    const result = await this.inbox.readNow(restaurantId);
    if (result.outcome === "too_soon") {
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: result.says, retryAfterSeconds: result.retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // The per-grant outcomes stay on the server: they name connection ids.
    return { outcome: result.outcome, mirrored: result.mirrored, says: result.says };
  }

  @Get("book")
  @ApiOperation({
    summary: "Every address this house may write to, and whose it is",
  })
  async book(@CurrentUser() user: TokenUser) {
    const { restaurantId } = houseActor(user);
    return { entries: await this.letters.book(restaurantId) };
  }

  @Get("queued")
  @ApiOperation({ summary: "Letters still inside their undo window" })
  async queued(@CurrentUser() user: TokenUser) {
    const { restaurantId } = houseActor(user);
    return { queued: await this.letters.queued(restaurantId) };
  }

  @Get("drafts")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary:
      "Letters Mudavym drafted that nobody has sent (ADR 0230) — a credit claim asked for leaves one here",
    description:
      "Owner or manager only (ADR 0167, extended here: a credit draft's body carries the same claimed dollar amount, reason and invoice/order numbers ADR 0167 already refuses staff on the ledger; a route that returned them unguarded would let staff read them by another door). Fixed in the PR #476 audit's first round; ADR 0230 records the reconciliation.",
  })
  async drafts(@CurrentUser() user: TokenUser) {
    const { restaurantId } = houseActor(user);
    return { drafts: await this.letters.drafts(restaurantId) };
  }

  @Post(":id/discard")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Throw a draft away. It was never sent.",
    description:
      "Owner or manager only (ADR 0167, extended here): discarding a claim's letter is the same write staff are refused on the ledger's own transition route, and a staff caller must not be able to kill a manager's draft through this door either.",
  })
  async discard(
    @CurrentUser() user: TokenUser,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    const { restaurantId } = houseActor(user);
    return this.letters.discardDraft({ restaurantId, id });
  }

  @Get("signature")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "The signature for one address this house sends from (r110 g3); 404 for any other address",
  })
  async signature(@CurrentUser() user: TokenUser, @Query() q: SignatureQueryDto) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.signature(restaurantId, userId, q.address);
  }

  @Put("signature")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({
    summary: "Save the signature for one address this house sends from (r110 g3); an empty body clears it",
  })
  async saveSignature(@CurrentUser() user: TokenUser, @Body() dto: SaveSignatureDto) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.saveSignature({ restaurantId, userId, address: dto.address, body: dto.body });
  }

  @Get("templates")
  @ApiOperation({ summary: "The house's letter templates" })
  async templates(@CurrentUser() user: TokenUser) {
    const { restaurantId } = houseActor(user);
    return {
      categories: LETTER_CATEGORIES,
      templates: await this.letters.listTemplates(restaurantId),
    };
  }

  @Post("templates")
  @ApiOperation({ summary: "Create or edit a house letter template" })
  async upsertTemplate(
    @CurrentUser() user: TokenUser,
    @Body() dto: UpsertLetterTemplateDto,
  ) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.upsertTemplate({ restaurantId, userId, dto });
  }

  /**
   * Begin the hold on a composer letter: a one-time seal over the vendor, the
   * address, the subject and the words (ADR 0175 D9; sealed 2026-09-21).
   */
  @Post("seal-challenge")
  @ApiOperation({ summary: "Mint the one-time seal a composer letter's queue has to carry back" })
  @ApiResponse({ status: 403, description: "The caller is not an owner, a manager or a grantee" })
  async issueQueueSeal(
    @CurrentUser() user: TokenUser,
    @Body() dto: QueueLetterDto,
    // Last, like queue's: files are owner/manager only (g6b).
    @CurrentUser("role") role?: string | null,
  ) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.issueQueueSeal({ restaurantId, userId, dto, role });
  }

  /**
   * Who a forward may go to besides the book (r112 g5, ADR 0396 note): the
   * account address of each person who works in this house now. Owner or
   * manager, the only people who may forward.
   */
  @Get("forward-members")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "The members a letter may be forwarded to; owner or manager only" })
  async forwardMembers(@CurrentUser() user: TokenUser) {
    return { members: await this.letters.forwardMembers(houseActor(user).restaurantId) };
  }

  /**
   * A forward's files (r112 g5): the stored files of this house's letter,
   * copied into the letter-files bucket so they travel as `fileIds`. Owner or
   * manager. 422 names the files over 3 or 5 MB; `removed` names files the
   * retention rule took.
   */
  @Post("forward-files")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Copy a stored letter's files for a forward; owner or manager only" })
  @ApiResponse({ status: 403, description: "The caller is not an owner or a manager" })
  @ApiResponse({ status: 404, description: "No such letter in this house" })
  @ApiResponse({ status: 422, description: "The files are over 3 or 5 MB; doNotFit names them" })
  async forwardFiles(
    @CurrentUser() user: TokenUser,
    @Body() dto: ForwardFilesDto,
    @CurrentUser("role") role?: string | null,
  ) {
    const { userId, restaurantId } = houseActor(user);
    if (!this.files) {
      throw new ServiceUnavailableException("Files could not be copied (not wired into the composer). Nothing was copied.");
    }
    return this.files.forwardFiles({ restaurantId, userId, role, letterId: dto.letterId });
  }

  /**
   * Files for a letter not yet written (g6b, DD-r107-11). Owner or manager;
   * bytes only. The server computes each file's sha-256 and size and stores it
   * at `<restaurant_id>/<uuid>` in the private bucket; the ids go back in
   * `fileIds` on the seal and the queue.
   */
  @Post("files")
  @UseGuards(RolesGuard)
  @Roles("owner", "manager")
  @ApiOperation({ summary: "Upload up to 3 files (5 MB in all) for a letter; owner or manager only" })
  @ApiResponse({ status: 403, description: "The caller is not an owner or a manager" })
  @ApiResponse({ status: 422, description: "Over 3 files or 5 MB, or an empty file" })
  async uploadFiles(
    @CurrentUser() user: TokenUser,
    @Body() dto: UploadLetterFilesDto,
    @CurrentUser("role") role?: string | null,
  ) {
    const { userId, restaurantId } = houseActor(user);
    if (!this.files) {
      throw new ServiceUnavailableException("Files could not be stored (not wired into the composer). Nothing was uploaded.");
    }
    return { files: await this.files.upload({ restaurantId, userId, role, files: dto.files }) };
  }

  /**
   * A staff member asks an owner or a manager to send this letter (founder
   * answer 3, 2026-09-21). The exact letter is saved; nothing is queued.
   */
  @Post("requests")
  @ApiOperation({ summary: "Ask an owner or a manager to send this letter; it is kept exactly and nothing is sent" })
  @ApiResponse({ status: 409, description: "The caller may send it themself" })
  async ask(@CurrentUser() user: TokenUser, @Body() dto: QueueLetterDto) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.ask({ restaurantId, userId, dto });
  }

  @Get("requests")
  @ApiOperation({
    summary: "Letters waiting for a manager: every one for an owner or a manager, the caller's own for anyone else",
  })
  async requests(@CurrentUser() user: TokenUser) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.requestsFor(userId, restaurantId);
  }

  /**
   * An owner or a manager declines a waiting letter request, with a reason; the
   * person who asked is told (founder, 2026-09-21: "Decline/withdraw; undo
   * re-waits"). The role is read from the signed token's person, strictly.
   */
  @Post("requests/:id/decline")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Decline a waiting letter request, saying why; nothing is sent" })
  @ApiResponse({ status: 403, description: "The caller is not an owner or a manager" })
  @ApiResponse({ status: 409, description: "The request was already released or closed" })
  async declineRequest(
    @CurrentUser() user: TokenUser,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body() dto: DeclineLetterRequestDto,
  ) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.declineRequest({ restaurantId, userId, requestId: id, reason: dto.reason });
  }

  /** The person who asked withdraws their own waiting letter request; the owners and managers are told. */
  @Post("requests/:id/withdraw")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Withdraw your own waiting letter request; nothing is sent" })
  @ApiResponse({ status: 403, description: "The caller did not ask for it" })
  @ApiResponse({ status: 409, description: "The request was already released or closed" })
  async withdrawRequest(
    @CurrentUser() user: TokenUser,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.withdrawRequest({ restaurantId, userId, requestId: id });
  }

  /**
   * "See it as it leaves": the header block and body the send would write, for the letter the
   * composer holds. Same guards as `queue`; queues nothing and writes nothing (r109 mail-gap g6).
   */
  @Post("preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Show the letter as it would leave: headers and body. Queues nothing, writes nothing." })
  @ApiResponse({ status: 200, description: "The header block and the body, as the send would write them." })
  @ApiResponse({ status: 422, description: "A header the send would refuse, or a guardrail: the body carries the sentence." })
  async preview(
    @CurrentUser() user: TokenUser,
    @Body() dto: QueueLetterDto,
    @CurrentUser("role") role?: string | null,
  ) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.preview({ restaurantId, userId, dto, role });
  }

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: "Queue one letter from this house, behind a redeemed seal. Never sends immediately.",
  })
  @ApiResponse({
    status: 202,
    description: "Queued. 202, not 200 — nothing has been sent yet.",
  })
  @ApiResponse({
    status: 422,
    description:
      "The recipient is not in the book, or the draft trips a guardrail. The body carries the sentence.",
  })
  @ApiResponse({
    status: 409,
    description: "This house has no sending identity, so nothing was queued.",
  })
  @ApiResponse({
    status: 403,
    description:
      "The house has stopped using the grant this identity rests on (ADR 0114); or the seal was absent, spent or over different words; or the caller is not an owner, a manager or a grantee (ADR 0175 D10); or the draft answers a credit claim and the caller is not owner or manager (ADR 0167).",
  })
  async queue(
    @CurrentUser() user: TokenUser,
    @Body() dto: QueueLetterDto,
    @Headers("x-seal-challenge") challenge?: string,
    // Last, not between `user` and `dto`: a direct (non-HTTP) call passes
    // positional args, and `house-letters-actor.spec.ts` calls `queue(user,
    // dto)` without a role — appending it here keeps that call's `dto`
    // where it always was, `undefined` role failing safe exactly as it did
    // before this param existed. [#436 merging main, 2026-09-27: after the
    // seal header, which #436 had already appended in the same place.]
    @CurrentUser("role") role?: string | null,
  ) {
    const { userId, restaurantId } = houseActor(user);
    return this.letters.queue({ restaurantId, userId, dto, challenge, role });
  }

  @Post(":id/cancel")
  @ApiOperation({
    summary:
      "Pull a queued letter back before it leaves — the author's alone (founder, 2026-09-18)",
  })
  @ApiResponse({
    status: 403,
    description:
      "This queued letter is another member's, not yours (founder, 2026-09-18: cancel is the author's alone).",
  })
  async cancel(
    @CurrentUser() user: TokenUser,
    @Param("id", new ParseUUIDPipe()) id: string,
    @CurrentUser("role") role?: string | null,
  ) {
    const { userId, restaurantId } = houseActor(user);
    // Who pulled it back is named on a staff request it re-opens (founder,
    // 2026-09-21: "undo re-waits").
    return this.letters.cancel({ restaurantId, id, userId, role });
  }
}
