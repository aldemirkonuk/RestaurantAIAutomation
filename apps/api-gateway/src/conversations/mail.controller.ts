import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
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
import type {
  MailAttachmentLink,
  MailNoReplyAnswer,
  MailNotNowAnswer,
  MailReminder,
  MailPeoplePage,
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
@ApiTags("Mail")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("mail")
export class MailController {
  constructor(private readonly mail: MailService) {}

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
  people(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("waiting") waiting?: string,
    @Query("after") after?: string,
    @Query("limit") limit?: string,
    @Query("q") q?: unknown,
    @Query("kind") kind?: unknown,
    @Query("awaiting") awaiting?: string,
  ): Promise<MailPeoplePage> {
    return this.mail.listPeople(houseOf(user), role, {
      waitingOnly: waiting === "1" || waiting === "true",
      awaiting: awaiting === "1" || awaiting === "true",
      after,
      limit,
      query: q,
      userId: user?.userId ?? null,
      kind,
    });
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
  threads(
    @CurrentUser() user: AuthUser,
    @CurrentUser("role") role: string | null,
    @Query("with") withKey?: string,
    @Query("after") after?: string,
    @Query("limit") limit?: string,
  ): Promise<MailThreadsPage> {
    return this.mail.listThreads(houseOf(user), role, {
      with: withKey,
      after,
      limit,
      userId: user?.userId ?? null,
    });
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
    return this.mail.getThread(houseOf(user), role, {
      key,
      with: withKey,
      before,
      userId: user?.userId ?? null,
    });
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

  @Post("thread/seen")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Keep this thread as read by the caller, through the newest letter the screen showed (r36 mail gap 6)",
  })
  @ApiQuery({ name: "key", required: true })
  @ApiQuery({ name: "with", required: true, description: "vendor:<provider uuid>" })
  @ApiQuery({
    name: "through",
    required: true,
    description: "The newest letter's time, exactly as GET /mail/thread gave it",
  })
  markSeen(
    @CurrentUser() user: AuthUser,
    @Query("key") key?: string,
    @Query("with") withKey?: string,
    @Query("through") through?: string,
  ): Promise<MailSeenAnswer> {
    return this.mail.markSeen(houseOf(user), user?.userId, {
      key,
      with: withKey,
      through,
    });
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
