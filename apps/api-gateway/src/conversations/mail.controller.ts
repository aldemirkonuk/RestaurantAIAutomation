import {
  Body,
  Controller,
  ServiceUnavailableException,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Optional,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { MailService } from "./mail.service";
import { isDecider, MailHoldersService } from "./mail-holders.service";
import { MailThreadDraftService, type MailThreadDraft } from "./mail.thread-draft";
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import type { RefileResult } from "./mail.refile";
import type { MailWritersAnswer } from "./mail.writing";
import type {
  MailPeopleNoReplyAnswer,
  MailPeopleUndoAnswer,
} from "./mail.people-no-reply";
import type {
  MailAttachmentLink,
  MailPersonFiles,
  MailNoReplyAnswer,
  MailNotNowAnswer,
  MailReminder,
  MailPeoplePage,
  MailPersonCard,
  MailSeenAnswer,
  MailSummary,
  MailThreadNote,
  MailThreadPage,
  MailThreadsPage,
} from "./mail.types";

type AuthUser = { userId: string; restaurantId: string };

/**
 * The caller's house, from the verified token and nowhere else. A
 * `restaurantId` query parameter is never read. A session that names no house
 * has no mail to read and is refused, never handed an unfiltered list.
 */
function houseOf(user: AuthUser | undefined): string {
  if (!user?.restaurantId) {
    throw new ForbiddenException("This session names no restaurant.");
  }
  return user.restaurantId;
}

/**
 * GET /mail/* — the read model behind the /communications Mail tab (founder
 * /goal 2026-11-07). Its writes are the "needs no reply" mark on a letter
 * (r28 mail gap 4) and "Not now" on a thread (r110), which only an owner or
 * manager may set (enforced in MailService, for the reason below), each
 * reader's own "seen" mark on a thread (r36 mail gap 6), which any member
 * keeps for themselves, and the house's notes on a thread (r110 mail-gap g5):
 * owners and managers write, the writer alone deletes, every reader of the
 * thread reads them.
 *
 * Signed-in only, and deliberately no role decorator anywhere in this file:
 * every member of the house may read its vendor mail (draft ADR 0357 answer 3, PR #747, staff
 * read-only), and what a role changes — whether undecided or discarded
 * credit-claim letters exist at all — is decided in MailService from the role
 * the token names in this house (ADR 0162, ADR 0167). Keeping it out of a
 * decorator also keeps these routes out of route-access.expected.json, which
 * open PRs own.
 */
/** POST /mail/thread/hold (r111 mail-gap g2). */
export class MailHoldDto {
  @IsString()
  @MaxLength(500)
  key!: string;

  @IsString()
  @MaxLength(330)
  with!: string;

  /** An owner or a manager of this house to give it to; the caller when absent. */
  @IsOptional()
  @IsUUID()
  to?: string;

  /** Take it from whoever has it now. */
  @IsOptional()
  @IsBoolean()
  takeOver?: boolean;

  /** The holder the caller was shown (heldBy.by); a take-over moves it only from them. */
  @IsOptional()
  @IsUUID()
  expect?: string;
}

@ApiTags("Mail")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("mail")
export class MailController {
  constructor(
    private readonly mail: MailService,
    // @Optional for the specs that build this controller with MailService
    // alone: the reads then carry no heldBy, and a take or a release is 503.
    // ConversationsModule always supplies it.
    @Optional() private readonly holders?: MailHoldersService,
    // @Optional for the same reason: without it, a draft is 503 in words.
    @Optional() private readonly drafts?: MailThreadDraftService,
  ) {}

  private get holding(): MailHoldersService {
    if (!this.holders) {
      throw new ServiceUnavailableException("Who has a thread is not wired in. Nothing was changed.");
    }
    return this.holders;
  }

  @Get("people")
  @ApiOperation({
    summary: "The people this house has mail with, newest letter first",
  })
  @ApiQuery({
    name: "waiting",
    required: false,
    description: "1 = only people waiting on the house",
  })
  @ApiQuery({
    name: "awaiting",
    required: false,
    description:
      "1 = only people the house wrote to who have not answered in 72 hours (none for staff)",
  })
  @ApiQuery({
    name: "after",
    required: false,
    description: "The `next` cursor of the previous page",
  })
  @ApiQuery({
    name: "limit",
    required: false,
    description: "1..100, default 50",
  })
  @ApiQuery({
    name: "q",
    required: false,
    description:
      "Only the people whose name, a thread subject or order number, or a letter the caller may read holds this (accents folded, at most 100 characters)",
  })
  @ApiQuery({
    name: "kind",
    required: false,
    description: "Only this kind of person: vendor, team or guest",
  })
  @ApiQuery({
    name: "mine",
    required: false,
    description: "1 = only the people one of whose threads the caller has (owner or manager; staff 403)",
  })
  people(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("waiting") waiting?: string,
    @Query("after") after?: string,
    @Query("limit") limit?: string,
    @Query("q") q?: unknown,
    @Query("kind") kind?: unknown,
    @Query("awaiting") awaiting?: string,
    @Query("mine") mine?: string,
  ): Promise<MailPeoplePage> {
    const houseId = houseOf(user);
    // "Mine" (r112 mail-fix): the people one of whose threads the caller has.
    // Only an owner or a manager can have a thread, so staff are refused, not
    // shown an empty list that reads as "nothing is yours".
    const heldBy = mine === "1" || mine === "true" ? this.mineOf(user, role) : null;
    return this.mail
      .listPeople(houseId, role, {
        heldBy,
        waitingOnly: waiting === "1" || waiting === "true",
        awaiting: awaiting === "1" || awaiting === "true",
        after,
        limit,
        query: q,
        userId: user?.userId ?? null,
        kind,
      })
      .then((page) => (this.holders ? this.holders.onPeople(houseId, user?.userId, page, heldBy !== null) : page));
  }

  private mineOf(user: AuthUser, role: string | null): string {
    if (!user?.userId) throw new ForbiddenException("This session names no person.");
    if (!isDecider(role)) throw new ForbiddenException("Only an owner or a manager has threads of their own.");
    return user.userId;
  }

  @Get("threads")
  @ApiOperation({ summary: "One person's threads, newest first" })
  @ApiQuery({
    name: "with",
    required: true,
    description: "vendor:<provider uuid>",
  })
  @ApiQuery({ name: "after", required: false })
  @ApiQuery({ name: "limit", required: false })
  @ApiQuery({ name: "q", required: false, description: "The people search: rows say `hit`, the page names every hit thread" })
  threads(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("with") withKey?: string,
    @Query("after") after?: string,
    @Query("limit") limit?: string,
    @Query("q") q?: string,
  ): Promise<MailThreadsPage> {
    const houseId = houseOf(user);
    return this.mail
      .listThreads(houseId, role, {
        with: withKey,
        after,
        limit,
        q,
        userId: user?.userId ?? null,
      })
      .then((page) => (this.holders ? this.holders.onThreads(houseId, user?.userId, page) : page));
  }

  @Get("person")
  @ApiOperation({
    summary:
      "Who one person is (r113 mail-gap g1): the addresses they write from and to, and for a vendor the book contacts and open orders",
  })
  @ApiQuery({
    name: "with",
    required: true,
    description:
      "vendor:<provider uuid>, or team:/guest:<address> (owner or manager only). Any person this caller may not read, or this house has no mail with, is 404 in the same words.",
  })
  person(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("with") withKey?: string,
  ): Promise<MailPersonCard> {
    return this.mail.personCard(houseOf(user), role, withKey);
  }

  @Get("thread")
  @ApiOperation({ summary: "One thread, 50 letters a page, oldest to newest" })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({
    name: "with",
    required: false,
    description:
      "vendor:<provider uuid> — the thread row's person. One key can be two threads (one Gmail thread to two vendors); name the person to read only theirs.",
  })
  @ApiQuery({
    name: "before",
    required: false,
    description: "The `before` cursor of the newer page",
  })
  thread(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
    @Query("before") before?: string,
  ): Promise<MailThreadPage> {
    const houseId = houseOf(user);
    return this.mail
      .getThread(houseId, role, {
        key,
        with: withKey,
        before,
        userId: user?.userId ?? null,
      })
      .then((page) => (this.holders ? this.holders.onThread(houseId, user?.userId, page) : page));
  }

  // "Mia is writing a reply" (r114 mail-gap g3). A warning, never a lock.
  @Post("thread/writing")
  @HttpCode(200)
  @ApiOperation({ summary: "The reply composer is open on this thread: beat every 20 s (owner or manager)" })
  writingBeat(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Body() body?: { key?: unknown; with?: unknown },
  ) {
    return this.mail.writingBeat(houseOf(user), role, user?.userId, body?.key, body?.with, false);
  }

  @Delete("thread/writing")
  @ApiOperation({ summary: "The reply composer on this thread closed or sent" })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true, description: "The thread's person, as GET /mail/thread takes it" })
  writingStop(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
  ) {
    return this.mail.writingBeat(houseOf(user), role, user?.userId, key, withKey, true);
  }

  @Get("thread/writing")
  @ApiOperation({ summary: "Who else is writing a reply on this thread now (a beat under 45 s old)" })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true, description: "The thread's person, as GET /mail/thread takes it" })
  writers(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
  ): Promise<MailWritersAnswer> {
    return this.mail.writers(houseOf(user), role, user?.userId, key, withKey);
  }

  @Post("thread/hold")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Take a thread, or give it to an owner or a manager of this house (r111 mail-gap g2). Owner or manager only; 409 HELD_BY_OTHER {name, at, by} when someone else has it; takeOver needs `expect`, the holder the caller was shown.",
  })
  hold(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Body() dto: MailHoldDto,
  ) {
    return this.holding.hold(houseOf(user), user?.userId, role, dto);
  }

  // Draft a reply (r113 mail, DD-r112-19): owner or manager; prefills only.
  @Post("thread/draft")
  @HttpCode(200)
  @ApiOperation({
    summary: "A reply written for the composer; nothing is queued, sent or stored",
  })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: false, description: "vendor:<provider uuid>, team:<address> or guest:<address>" })
  draftReply(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
  ): Promise<MailThreadDraft> {
    if (!this.drafts) {
      throw new ServiceUnavailableException("Drafting is not wired in. Nothing was written.");
    }
    return this.drafts.draft(houseOf(user), user?.userId, role, { key, with: withKey });
  }

  @Get("thread/hold/people")
  @ApiOperation({
    summary:
      "The owners and managers of this house a thread can be given to, as [{userId, name}] (r112 mail-fix). Owner or manager only; staff 403.",
  })
  holdPeople(@CurrentUser() user: AuthUser, @CurrentUser("role") role: string | null) {
    return this.holding.people(houseOf(user), user?.userId, role);
  }

  @Delete("thread/hold")
  @ApiOperation({ summary: "Nobody has this thread now (r111 mail-gap g2). Owner or manager only." })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true })
  @ApiQuery({ name: "expect", required: false, description: "The holder the caller was shown; the caller when absent" })
  release(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
    @Query("expect") expect?: string,
  ) {
    return this.holding.release(houseOf(user), user?.userId, role, { key, with: withKey, expect });
  }

  @Post("thread/notes")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Leave the house a note on a thread (r110 mail-gap g5): never sent, owners and managers only",
  })
  @ApiQuery({ name: "key", required: true, description: "The thread key; a query, as a mid: key can hold a slash" })
  @ApiQuery({ name: "with", required: true, description: "The thread's person: vendor:<provider uuid>, team:<address> or guest:<address>" })
  addNote(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
    @Body() body?: { body?: unknown },
  ): Promise<MailThreadNote> {
    return this.mail.addNote(houseOf(user), role, user?.userId, {
      key,
      with: withKey,
      body: body?.body,
    });
  }

  @Delete("thread/notes/:id")
  @ApiOperation({ summary: "Delete a note on a thread: the writer's own only" })
  deleteNote(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ): Promise<{ id: string; deleted: true }> {
    return this.mail.deleteNote(houseOf(user), user?.userId, id);
  }

  @Post("people/refile")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "They are a vendor (r112 mail-gap g6): file one guest's letters and notes in this house under a vendor whose book holds their address; owners and managers only",
  })
  refileGuest(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Body() body?: { address?: unknown; providerId?: unknown },
  ): Promise<RefileResult> {
    return this.mail.refileGuest(houseOf(user), role, body ?? {});
  }

  // Clear many waiting people at once (r114 mail-gap g4).
  @Post("people/no-reply-needed")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Say up to 50 chosen people need no reply: every waiting thread of each stops waiting; answers the letter ids marked, for Undo",
  })
  markPeopleNoReply(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Body() body?: { keys?: unknown },
  ): Promise<MailPeopleNoReplyAnswer> {
    return this.mail.markPeopleNoReply(houseOf(user), role, user?.userId, body ?? {});
  }

  @Delete("people/no-reply-needed")
  @ApiOperation({ summary: "Undo: take back the \"needs no reply\" marks named by id (this house's only)" })
  unmarkPeopleNoReply(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Body() body?: { ids?: unknown },
  ): Promise<MailPeopleUndoAnswer> {
    return this.mail.unmarkPeopleNoReply(houseOf(user), role, body ?? {});
  }

  @Post("thread/seen")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Keep this thread as read by the caller, through the newest letter the screen showed (r36 mail gap 6)",
  })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true, description: "vendor:<provider uuid>, team:<address> or guest:<address>" })
  @ApiQuery({
    name: "through",
    required: true,
    description: "The newest letter's time, exactly as GET /mail/thread gave it",
  })
  markSeen(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
    @Query("through") through?: string,
  ): Promise<MailSeenAnswer> {
    return this.mail.markSeen(houseOf(user), user?.userId, {
      key,
      with: withKey,
      through,
    }, role);
  }

  @Get("summary")
  @ApiOperation({
    summary: "The Mail tab header: who is waiting, today's letters, each door",
  })
  summary(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
  ): Promise<MailSummary> {
    return this.mail.summary(houseOf(user), role);
  }

  @Get("attachments/:id/link")
  @ApiOperation({
    summary:
      "A five-minute address for one file a letter carried, when the caller may read that letter",
  })
  attachmentLink(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Param("id") id: string,
  ): Promise<MailAttachmentLink> {
    return this.mail.attachmentLink(houseOf(user), role, id);
  }

  @Get("person/files")
  @ApiOperation({
    summary:
      "Every file one person's letters carried in this house, newest first, 50 a page (r113 mail-gap g2)",
  })
  @ApiQuery({
    name: "with",
    required: true,
    description:
      "vendor:<provider uuid>, or team:/guest:<address> (owner or manager only). Any person this caller may not read, or this house has no mail with, is 404 in the same words.",
  })
  @ApiQuery({
    name: "before",
    required: false,
    description: "The `next` link of the page before: the files older than its last one.",
  })
  personFiles(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("with") withKey?: string,
    @Query("before") before?: string,
  ): Promise<MailPersonFiles> {
    return this.mail.personFiles(houseOf(user), role, withKey, before);
  }

  @Post("thread/unseen")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Mark this thread as new again for the caller only: their mark goes to just before the thread's newest inbound letter (r111 mail-gap g5)",
  })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true, description: "vendor:<provider uuid>, team:<address> or guest:<address>" })
  markUnseen(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
  ): Promise<MailSeenAnswer> {
    return this.mail.markUnseen(houseOf(user), user?.userId, { key, with: withKey }, role);
  }

  @Post("letters/:id/no-reply-needed")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Say a letter the house received needs no reply: it and the thread's earlier letters stop waiting",
  })
  markNoReply(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Param("id") id: string,
  ): Promise<MailNoReplyAnswer> {
    return this.mail.setNoReply(houseOf(user), role, user?.userId, id, true);
  }

  @Delete("letters/:id/no-reply-needed")
  @ApiOperation({ summary: "Take back a letter's \"needs no reply\" mark" })
  unmarkNoReply(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Param("id") id: string,
  ): Promise<MailNoReplyAnswer> {
    return this.mail.setNoReply(houseOf(user), role, user?.userId, id, false);
  }

  // "Not now" (r110 mail, DD-r109-13). The thread is named the way GET
  // /mail/thread names it, by query: a `mid:` key can hold a slash.
  @Post("thread/not-now")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Put a vendor thread off until a time on the house's clock: it stops waiting until then, or until the vendor writes again",
  })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true, description: "vendor:<provider uuid>" })
  putOff(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
    @Body() body?: { choice?: unknown },
  ): Promise<MailNotNowAnswer> {
    return this.mail.setNotNow(
      houseOf(user),
      role,
      user?.userId,
      { key, with: withKey, choice: body?.choice },
      true,
    );
  }

  @Delete("thread/not-now")
  @ApiOperation({ summary: "Take back a thread's \"Not now\"" })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true, description: "vendor:<provider uuid>" })
  takeBackPutOff(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
  ): Promise<MailNotNowAnswer> {
    return this.mail.setNotNow(
      houseOf(user),
      role,
      user?.userId,
      { key, with: withKey },
      false,
    );
  }

  // Remind me if silent (r112 mail-gap g3): set when a letter is queued.
  @Get("reminders")
  @ApiOperation({
    summary: "The caller's own \"Remind me if silent\" letters that have had no answer yet, oldest due first",
  })
  reminders(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
  ): Promise<MailReminder[]> {
    return this.mail.reminders(houseOf(user), role, user?.userId);
  }

  @Delete("reminders/:id")
  @ApiOperation({ summary: "Drop one of the caller's own reminders; the letter is untouched" })
  dropReminder(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Param("id") id: string,
  ): Promise<{ letterId: string; dropped: true }> {
    return this.mail.dropReminder(houseOf(user), role, user?.userId, id);
  }
}
