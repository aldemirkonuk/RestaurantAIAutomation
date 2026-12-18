/**
 * The house's own letters — queued, cancellable, dispatched, and never claimed
 * until they have actually left (ADR 0118, ADR 0083, ADR 0020).
 *
 * WHAT THIS IS NOT
 * ----------------
 * It is not the vendor-reply AI. That path drafts, guards and (only when a
 * literal stored `true` says so) auto-sends, and nothing here changes any of
 * it. This is a manager writing a letter by hand, and every step is a human's.
 *
 * It is not `POST /communications/email` either. That route is `@Public()`
 * behind a `ServiceKeyGuard`, carries no tenant and writes no conversation row
 * (communications.controller.ts:207-228, and its own header says so). A browser
 * must never reach it.
 *
 * THE REFUSALS, IN THIS ORDER
 * ---------------------------
 * The order is load-bearing, not incidental: each refusal must be reachable on
 * its own, so a caller can be told the one true reason rather than the first
 * reason that happens to be checkable.
 *
 *   0. the letter names no writer              → 401, before anything is read
 *      (`email_headers.written_by` is how the dispatcher finds the writer's
 *      own mailbox; a row without it names nobody)
 *   1. the recipient is not in the book        → 422
 *   2. the draft trips a guardrail             → 422, with the sentence
 *   3. this house has no sending identity      → 409
 *   4. the house has cut itself off from the
 *      grant that identity rests on (ADR 0114) → 403, from the token path
 *
 * (1) and (2) come before (3) deliberately. When this was written no house
 * could have a sending identity at all, so checking (3) first would have made
 * (1) and (2) unreachable and untestable — the shape of a system that reports
 * absence as health. As of 2026-09-04 a house CAN have one (the `gmail_send`
 * integration; ADR 0118), and the order still stands for the same reason: most
 * houses will not have consented yet, and the ones that have deserve to be told
 * their letter is off-book or trips a guardrail rather than being handed the
 * one refusal that happens to be checkable first.
 *
 * WHAT IS RECORDED
 * ----------------
 * One `procurement_conversations` row per letter: `ai_generated: false`,
 * `outbound_email_type: 'HOUSE_LETTER'` (the value migration
 * 20260904150000 adds), the subject and recipient in `email_headers`, and —
 * new — `inserted_insights`, the rule key and computed-at of every engine
 * sentence the letter carried. That row is in the same table the AI path reads,
 * so a letter written by hand against an ORDER is counted by that path's
 * `max_rounds` guardrail (`inbound-responder.service.ts:248` counts outbound
 * rows for `order_id`) instead of being invisible to it. A letter with no order
 * is not counted there, because there is no thread for it to be a round of.
 */

import {
  ALSO_TO_NEEDS_ANSWER,
  ALSO_TO_NOT_THEIRS,
  ALSO_TO_ROLE,
  alsoToCandidates,
  alsoToList,
  houseOwnAddresses,
  notAllowed,
  sameAddress,
} from "./also-to";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DatabaseService } from "../../database/database.service";
import { SealChallengeService } from "../../common/seal/seal-challenge.service";
import {
  VendorSendAuthorityService,
  type SendOrAsk,
} from "../../organizations/vendor-send-authority.service";
import {
  VendorSendRequestsService,
  type VendorSendRequestView,
} from "../../organizations/vendor-send-requests.service";
import { assertNamedActor } from "./house-letters.actor";
import { composerGuardrails, type GuardrailHit } from "./composer-guardrails";
import { IntegrationsOauthService } from "../../integrations/integrations-oauth.service";
import type { IntegrationId } from "../../integrations/integrations-oauth.constants";
import { HouseSenderService, type HouseSenderIdentity } from "./house-sender.service";
import { composeCreditLetter } from "./credit-letter";
import {
  composeInvoiceRequestLetter,
  type InvoiceRequestFacts,
} from "./invoice-request-letter";
import {
  base64Body,
  buildLetterHeaders,
  MimeHeaderError,
} from "../mime-headers";
import { checkedFromSeal, plainLetterWithFiles, type CheckedAttachments, type OutboundAttachment } from "../mime-attachments";
import { HouseLetterFilesService, type SealedFile } from "./house-letter-files.service";
import { readHouseZone } from "../../common/house-day";
import { forwardedBody, houseMembers, memberAt, readForwarded, type ForwardedLetter } from "./forward-letter";
import { houseClockSendAt, sendAtOutOfBounds, SEND_AT_NO_ZONE, type SendAtChosen } from "./send-at";
import { houseClockRemind, REMIND_NO_ZONE, REMIND_ROLE, type RemindIfSilent } from "./remind-if-silent";
import type {
  InsertedInsightDto,
  QueueLetterDto,
  UpsertLetterTemplateDto,
} from "./house-letters.dto";

/**
 * The act a composer letter is sealed as (ADR 0175 D9; 2026-09-21). Its own
 * act, over its own subject kind (`house_letter`, keyed on the VENDOR it is
 * written to — there is no letter row until the seal is redeemed), so a seal
 * minted for any other send can never queue a composer letter.
 */
export const HOUSE_LETTER_ACT = "queue_house_letter";

/**
 * Why a reply leaves from the address it does (r111 mail-gap g1). Null on a
 * fresh letter, a released request, or a reply to the house's own letter.
 *   their_letter   — the mailbox their letter came to
 *   same_person    — the sending mailbox of the person whose mailbox it came to
 *                    (only when the house has chosen no other sender)
 *   unproven       — the house's own choice stands: nothing proves the person's
 *                    sending mailbox is the one the letter came to
 *   asked          — the writer chose the house's address instead
 *   shared_mailbox — their letter came through the shared address
 *   mailbox_gone   — the mailbox it came to can no longer send for this house
 *   ambiguous      — which of that person's mailboxes it came to is unknown
 *   unreadable     — the mailboxes could not be read
 */
export type ReplyFromReason =
  | "their_letter"
  | "same_person"
  | "unproven"
  | "asked"
  | "shared_mailbox"
  | "mailbox_gone"
  | "ambiguous"
  | "unreadable";
export interface ReplyFrom {
  reason: ReplyFromReason;
  /** The address the reply leaves from, when one is recorded. */
  address: string | null;
  /** The address their letter came to, when the reading mailbox recorded it. */
  cameTo: string | null;
}

/**
 * The From a reply's hold is over (r111 mail-gap g1): the address when one is
 * recorded, else the grant it leaves through, so a hold made over one mailbox
 * never releases through another even when neither address is known.
 */
export function sealFrom(identity: HouseSenderIdentity): string {
  return identity.address ?? (identity.grant ? `grant:${identity.grant.connectionId}` : "");
}

/**
 * What the hold was over: the recipient, the vendor, the subject and the words,
 * and (g6b, DD-r107-11) each attached file's id, sha-256 and size, read from
 * the house's own rows. A letter with no files hashes exactly as before.
 */
export function houseLetterSealArgs(
  dto: {
    providerId?: string | null;
    to: string;
    subject: string;
    body: string;
    orderId?: string | null;
    answers?: string | null;
    alsoTo?: readonly string[] | null;
    forwardOf?: string | null;
  },
  files?: readonly SealedFile[],
  /**
   * The address a reply leaves from (r111 mail-gap g1): passed only for a
   * reply to a letter that came in, so the hold is over the From line too and
   * a fresh letter or a released request hashes exactly as before.
   */
  from?: string | null,
): Record<string, unknown> {
  // The people copied (r112 g1) are held by the seal; a letter copying no one hashes as before.
  const cc = alsoToList(dto.alsoTo).map((a) => a.toLowerCase()).sort();
  return {
    ...(cc.length ? { cc } : {}),
    ...(files?.length ? { files: files.map((f) => ({ id: f.id, sha256: f.sha256, size: f.size })) } : {}),
    // A forward (r112 g5): the hold is over WHICH letter goes on, so a seal
    // over the words cannot carry another stored letter. Absent otherwise, so
    // every other letter's seal is the hash it always was.
    ...(dto.forwardOf ? { forwardOf: dto.forwardOf } : {}),
    ...(from !== undefined ? { from: (from ?? "").trim().toLowerCase() } : {}),
    providerId: dto.providerId ?? null,
    // A reply to a team or guest letter has no vendor: the hold is over the
    // letter it answers too (r104 mail-gap g1).
    ...(dto.providerId ? {} : { answers: dto.answers ?? null }),
    to: (dto.to ?? "").trim().toLowerCase(),
    subject: (dto.subject ?? "").replace(/\s+/g, " ").trim(),
    body: (dto.body ?? "").replace(/\s+/g, " ").trim(),
    orderId: dto.orderId ?? null,
  };
}

/** The lifecycle words this path owns. Chosen so no other cron can claim them. */
export const LETTER_STATUS = {
  /**
   * Written by Mudavym, decided by nobody yet (ADR 0230). A credit claim moved
   * to `requested` leaves one of these; it becomes QUEUED only when a person
   * sends it from the composer. No cron selects this word — the dispatcher
   * reads QUEUED alone — so a draft cannot leave on its own.
   */
  DRAFT: "HOUSE_DRAFT",
  QUEUED: "HOUSE_QUEUED",
  CANCELLED: "HOUSE_CANCELLED",
  FAILED: "HOUSE_FAILED",
  SENT: "SENT",
} as const;

const OWNER_MANAGER_ROLES = new Set(["owner", "manager"]);

/** An outbound letter that counts as the house having answered (r110 g2). */
const NEWER_OUTBOUND = new Set<string>([LETTER_STATUS.QUEUED, "SENDING", LETTER_STATUS.SENT, "SEND_UNCONFIRMED"]);

/**
 * Automatic mail (auto-submitted, or from a mailer-daemon or postmaster), in
 * the same sense the Mail list's SQL flags it (ADR 0396). Nobody to answer.
 */
function isAutomaticLetter(r: Record<string, any>): boolean {
  const fromHeader = String(r.email_headers?.from ?? "");
  return (
    r.email_headers?.transport?.autoSubmitted === true ||
    r.email_headers?.transport?.autoSubmitted === "true" ||
    /(^|[<\s"'])(mailer-daemon|postmaster)@/i.test(fromHeader) ||
    /^(mailer-daemon|postmaster)@/i.test(String(r.from_address ?? ""))
  );
}

/** A forward is an owner's or a manager's act (r112 g5), like every file it may carry. */
const FORWARD_OWNER_MANAGER = (what: "queued" | "asked") =>
  `Only the house's owner or a manager can forward a letter. Nothing was ${what} and nothing was sent.`;

/** The role ADR 0167 already admits to a credit claim's own figures. */
function isOwnerOrManager(role: string | null | undefined): boolean {
  return (
    typeof role === "string" && OWNER_MANAGER_ROLES.has(role.toLowerCase())
  );
}

/**
 * `processScheduledAutoSends` in `procurement.service.ts` selects on the literal
 * `status = 'AUTO_SEND_SCHEDULED'`. A house letter must never wear that word, or
 * the AI's cron would dispatch a human's letter through the deployment mailbox —
 * precisely what this build exists to stop.
 *
 * CITED BY STRING, NOT BY LINE (corrected 2026-09-04). The header used to name
 * `procurement.service.ts:3739,3755,3951`; on this tree the string is at 269,
 * 4221, 4237, 4433, 4544 and 5006, and it moved again while this note was being
 * written. `grep -n "AUTO_SEND_SCHEDULED" apps/api-gateway/src/procurement/
 * procurement.service.ts` is the citation, because a line number in a file two
 * other builders are editing is a claim with a shelf life of hours.
 */
export const AI_ONLY_STATUS = "AUTO_SEND_SCHEDULED";

/** The five vendor purposes. A staff broadcast is deliberately not one. */
export const LETTER_CATEGORIES = [
  "order_confirmation",
  "price_query",
  "delivery_dispute",
  "invoice_mismatch",
  "promotion_reply",
] as const;

export type LetterCategory = (typeof LETTER_CATEGORIES)[number];

/** `type` on `communication_templates`, so a letter template never collides
 *  with the legacy email/sms workshop rows or with `sender_identity`
 *  (procurement.service.ts:2697-2703 filters on that last one). */
export const LETTER_TEMPLATE_TYPE = "letter";

/** A sending address's signature (r110 g3): `name` is the lower-cased address. */
export const MAIL_SIGNATURE_TYPE = "mail_signature";
export const MAIL_SIGNATURE_MAX = 600;

export type { GuardrailHit } from "./composer-guardrails";

/** A claim's letter, as the credits lane shows it (ADR 0230). */
export interface CreditLetterRef {
  id: string;
  status: string;
  to: string | null;
  sentAt: string | null;
  createdAt: string | null;
}

/** What asking a vendor for a credit did to the letter book (ADR 0230). */
export interface CreditLetter {
  state: "drafted" | "drafted_no_address" | "no_vendor" | "existing" | "failed";
  id: string | null;
  to: string | null;
  says: string;
}

export interface BookEntry {
  providerId: string;
  providerName: string;
  contactName: string | null;
  email: string;
  source: "provider" | "contact";
}

@Injectable()
export class HouseLettersService {
  private readonly logger = new Logger(HouseLettersService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly sender: HouseSenderService,
    private readonly oauth: IntegrationsOauthService,
    // The composer's two gates (ADR 0175 D9/D10, 2026-09-21). Last and
    // @Optional for the positional specs; CommunicationsModule supplies both,
    // and `queue` REFUSES when either is missing.
    @Optional() private readonly authority?: VendorSendAuthorityService,
    @Optional() private readonly seal?: SealChallengeService,
    // Staff ask a manager to send a letter (founder answer 3, 2026-09-21).
    // Supplied by VendorSendAuthorityModule; the ask route refuses without it.
    @Optional() private readonly requests?: VendorSendRequestsService,
    // A letter's files (g6b, r109). Absent: a letter naming files is refused.
    @Optional() private readonly files?: HouseLetterFilesService,
  ) {}

  /**
   * The files a letter names, for an owner or a manager only, read by id AND
   * house (house-letter-files.service.ts). No `fileIds` is no files and no read.
   */
  private async lettersFiles(
    restaurantId: string,
    role: string | null | undefined,
    fileIds: readonly string[] | undefined,
  ): Promise<SealedFile[]> {
    if (!fileIds?.length) return [];
    if (!isOwnerOrManager(role)) {
      throw new ForbiddenException(
        "Only an owner or a manager can attach files to a letter. Nothing was queued and nothing was sent.",
      );
    }
    if (!this.files) {
      throw new InternalServerErrorException(
        "The letter's files could not be checked (not wired into the composer), so nothing was queued and nothing was sent.",
      );
    }
    return this.files.sealedFiles(restaurantId, fileIds);
  }

  private requireGates(): { authority: VendorSendAuthorityService; seal: SealChallengeService } {
    if (!this.authority || !this.seal) {
      throw new InternalServerErrorException(
        "Who may send, or the seal, could not be checked (not wired into the composer), so nothing was queued and nothing was sent. This is a gateway fault, not a decision about this letter.",
      );
    }
    return { authority: this.authority, seal: this.seal };
  }

  /**
   * Whether this person's hold on the composer sends — the readout the sheet
   * shows BEFORE the click. Since the founder's answer (3) of 2026-09-21 a
   * staff member may ASK a manager to send a composer letter, so "ask" says
   * the letter will be kept and a manager asked (`ask`, below).
   */
  async sendOrAsk(userId: string, restaurantId: string): Promise<SendOrAsk> {
    if (!this.authority) {
      return {
        readable: false,
        maySend: false,
        mode: null,
        basis: null,
        grant: null,
        sentence: "Whether your hold sends could not be read (not wired into the composer). Nothing will be sent until it can.",
      };
    }
    return this.authority.readout(userId, restaurantId, { canAsk: true });
  }

  /**
   * A staff member asks a manager to send this letter (founder answer 3,
   * 2026-09-21: *"the same request flow as drafted replies (request state,
   * exact text/terms saved, manager releases with one hold)"*).
   *
   * The letter is checked the way a send would check it — the recipient must
   * be in the book and no guardrail may block — so a manager is never asked to
   * release a letter the queue would refuse. Nothing is queued and nothing is
   * sent: the exact letter is saved (`vendor_send_requests`), the owners and
   * managers are told on the bell, and the release is the ordinary sealed
   * queue with this request's id (`queue`, `dto.requestId`), which keeps the
   * composer's undo window.
   */
  async ask(params: {
    restaurantId: string;
    userId: string;
    dto: QueueLetterDto;
  }): Promise<{ requestId: string; requestedAt: string; told: number; says: string; notices: GuardrailHit[] }> {
    const { restaurantId, dto } = params;
    const userId = assertNamedActor(params.userId, "asked and nothing was sent");
    if (dto.sendAt) {
      throw new BadRequestException(
        "A request asks a manager to send the letter; when it leaves is theirs to choose. Nothing was asked and nothing was sent.",
      );
    }
    if (dto.fileIds?.length) {
      throw new UnprocessableEntityException(
        "A request carries the words only: an owner or a manager attaches files when they write the letter. Nothing was asked and nothing was sent.",
      );
    }
    if (dto.forwardOf) throw new ForbiddenException(FORWARD_OWNER_MANAGER("asked"));
    if (!dto.providerId) {
      throw new UnprocessableEntityException(
        "Only the house's owner or a manager can write to a team member or a guest, so there is nothing to ask a manager about. Nothing was asked and nothing was sent.",
      );
    }
    if (!this.requests) {
      throw new InternalServerErrorException(
        "Requests could not be recorded (not wired into the composer), so nothing was asked and nothing was sent.",
      );
    }
    if (dto.requestId) {
      throw new BadRequestException("A request cannot name another request. Nothing was asked.");
    }
    const { match, hits } = await this.checkLetter(restaurantId, dto);
    const letter = {
      providerId: dto.providerId,
      to: match.email,
      subject: dto.subject,
      body: dto.body,
      orderId: dto.orderId ?? null,
      templateId: dto.templateId ?? null,
    };
    const row = await this.requests.ask({
      userId,
      restaurantId,
      kind: "house_letter",
      orderId: dto.orderId ?? null,
      providerId: dto.providerId,
      payload: letter,
      sealArgs: houseLetterSealArgs({ ...dto, to: match.email }),
      act: "send this letter",
    });
    const told = await this.requests.tellManagers({
      restaurantId,
      requesterId: userId,
      kind: "house_letter",
      vendorName: match.providerName,
      requestId: row.id,
      orderId: dto.orderId ?? null,
    });
    return {
      requestId: row.id,
      requestedAt: row.requested_at,
      told,
      notices: hits.filter((h) => !h.blocking),
      says:
        told > 0
          ? `Asked. Your letter is saved exactly as you wrote it, and ${told} ${told === 1 ? "owner or manager was" : "owners and managers were"} told. Nothing has been sent; you will see who sends it.`
          : "Asked. Your letter is saved exactly as you wrote it, but no owner or manager could be told; tell one yourself. Nothing has been sent.",
    };
  }

  /**
   * The letters waiting for a manager. An owner or a manager sees every one
   * waiting in the house (they release them); anyone else sees only their own.
   */
  async requestsFor(
    userId: string,
    restaurantId: string,
  ): Promise<{
    requests: VendorSendRequestView[];
    /** Who is reading: an owner or a manager may decline; anyone may withdraw their own (founder, 2026-09-21). */
    viewer: { userId: string; mayDecline: boolean };
  }> {
    if (!this.requests || !this.authority) {
      throw new InternalServerErrorException("The waiting letters could not be read (not wired into the composer).");
    }
    const reading = await this.authority.standing(userId, restaurantId);
    const role = (reading.role ?? "").trim().toLowerCase();
    const releaser = role === "owner" || role === "manager";
    return {
      requests: await this.requests.waiting(restaurantId, "house_letter", releaser ? {} : { requestedBy: userId }),
      viewer: { userId, mayDecline: releaser },
    };
  }

  /**
   * An owner or a manager declines a waiting letter request, saying why; the
   * person who asked is told (founder, 2026-09-21: *"Decline/withdraw; undo
   * re-waits"*). Nothing is sent.
   */
  async declineRequest(params: {
    restaurantId: string;
    userId: string;
    requestId: string;
    reason: string;
  }): Promise<{ id: string; state: string; says: string }> {
    const userId = assertNamedActor(params.userId, "declined");
    if (!this.requests) {
      throw new InternalServerErrorException("Requests could not be changed (not wired into the composer). Nothing was changed.");
    }
    const row = await this.requests.decline({
      restaurantId: params.restaurantId,
      requestId: params.requestId,
      kind: "house_letter",
      userId,
      reason: params.reason,
    });
    return {
      id: row.id,
      state: row.state,
      says: "Declined. The person who asked was told why, and nothing was sent.",
    };
  }

  /** The person who asked withdraws their own waiting letter request; the owners and managers are told. */
  async withdrawRequest(params: {
    restaurantId: string;
    userId: string;
    requestId: string;
  }): Promise<{ id: string; state: string; says: string }> {
    const userId = assertNamedActor(params.userId, "withdrawn");
    if (!this.requests) {
      throw new InternalServerErrorException("Requests could not be changed (not wired into the composer). Nothing was changed.");
    }
    const row = await this.requests.withdraw({
      restaurantId: params.restaurantId,
      requestId: params.requestId,
      kind: "house_letter",
      userId,
    });
    return {
      id: row.id,
      state: row.state,
      says: "Withdrawn. It no longer waits for a manager, and nothing was sent.",
    };
  }

  /**
   * The two checks a letter must pass before anyone holds on it: its
   * recipient is in the book for its vendor, and no guardrail blocks it.
   * Shared by the send and the ask, so the two cannot disagree.
   */
  private async checkLetter(
    restaurantId: string,
    dto: QueueLetterDto,
  ): Promise<{ match: Pick<BookEntry, "email" | "providerName">; hits: GuardrailHit[]; priorOutbound: number | null }> {
    const book = await this.book(restaurantId).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      throw new BadRequestException(
        `${message} Nothing was queued and nothing was sent — a recipient cannot be checked against a book that could not be read.`,
      );
    });
    const forProvider = book.filter((e) => e.providerId === dto.providerId);
    if (forProvider.length === 0) {
      throw new UnprocessableEntityException(
        `That vendor has no address in this house's book, so there is nowhere to send. Add the contact to the vendor first (POST /providers/${dto.providerId}/contacts) — an address typed into a letter is not a vendor record, and the guardrails, the round count and Mail all key on the record.`,
      );
    }
    const match = forProvider.find((e) => sameAddress(e.email, dto.to));
    if (!match) {
      throw new UnprocessableEntityException(
        `${dto.to} is not in this house's book for that vendor. The addresses on record are: ${forProvider.map((e) => e.email).join(", ")}. Add it to the book first — Mudavym does not write to an address it has no record of.`,
      );
    }
    return { match, ...(await this.checkWords(dto)) };
  }

  /**
   * A forward's first checks (r112 g5), shared by queue and preview: an owner
   * or a manager; it answers no letter and carries no draft, request, order or
   * inserted figure; the stored letter is this house's (404 otherwise, the
   * same as none) and has arrived or left.
   */
  private async readForward(
    restaurantId: string,
    dto: QueueLetterDto,
    role: string | null | undefined,
  ): Promise<ForwardedLetter> {
    if (!isOwnerOrManager(role)) throw new ForbiddenException(FORWARD_OWNER_MANAGER("queued"));
    if (dto.answers || dto.draftId || dto.requestId || dto.orderId || (dto.insights?.length ?? 0) > 0) {
      throw new UnprocessableEntityException(
        "A forward sends a stored letter on under your words: it answers no letter and carries no draft, request, order or inserted figure. Nothing was queued and nothing was sent.",
      );
    }
    return readForwarded(this.db, restaurantId, dto.forwardOf as string);
  }

  /**
   * A forward with no vendor goes to a member of this house, by the account
   * address they sign in with (ADR 0396 note, r112 g5), and to nobody else.
   */
  private async checkMemberLetter(
    restaurantId: string,
    dto: QueueLetterDto,
  ): Promise<Awaited<ReturnType<HouseLettersService["checkLetter"]>>> {
    const member = await memberAt(this.db, restaurantId, dto.to);
    return { match: { email: member.email, providerName: member.name ?? "" }, ...(await this.checkWords(dto)) };
  }

  /** Who a forward may go to besides the book (r112 g5): live members' account addresses. */
  async forwardMembers(restaurantId: string): Promise<Array<{ name: string | null; email: string }>> {
    try {
      return (await houseMembers(this.db, restaurantId)).map((m) => ({ name: m.name, email: m.email }));
    } catch (err) {
      throw new ServiceUnavailableException(
        `Who works in this house could not be read (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
  }

  /** The guardrails over the letter's own words and order; blocking ones refuse it. */
  private async checkWords(
    dto: QueueLetterDto,
  ): Promise<{ hits: GuardrailHit[]; priorOutbound: number | null }> {
    const priorOutbound = dto.orderId ? await this.countOutboundOnOrder(dto.orderId) : null;
    const hits = this.guardrails({
      body: dto.body,
      subject: dto.subject,
      priorOutboundOnOrder: priorOutbound,
    });
    const blocking = hits.filter((h) => h.blocking);
    if (blocking.length > 0) {
      throw new UnprocessableEntityException({
        message: blocking.map((h) => h.says).join(" "),
        guardrails: blocking,
      });
    }
    return { hits, priorOutbound };
  }

  /**
   * Mint the seal a composer letter must carry back (the house composer door,
   * sealed 2026-09-21 on the judge's finding that every composer recipient is
   * a vendor in the book). WHO first; then a seal over the letter as it stands.
   */
  async issueQueueSeal(params: {
    restaurantId: string;
    userId: string;
    dto: QueueLetterDto;
    /** The caller's role: files are owner/manager only (g6b). */
    role?: string | null;
  }): Promise<{ challenge: string; expiresAt: string; act: string }> {
    const userId = assertNamedActor(params.userId, "sealed and nothing was sent");
    const { authority, seal } = this.requireGates();
    await authority.assertMaySend(userId, params.restaurantId, "send this letter", { canAsk: true });
    const files = await this.lettersFiles(params.restaurantId, params.role, params.dto.fileIds);
    // A reply's hold is over the address it leaves from too (r111 mail-gap g1).
    const dto = params.dto;
    const answered =
      dto.answers && !dto.requestId
        ? await this.readAnswered(
            params.restaurantId,
            dto.providerId ? dto.providerId : null,
            dto.answers,
            dto.providerId ? undefined : dto.to,
          )
        : null;
    const reply = this.replyOf(dto, answered);
    const from = reply
      ? sealFrom((await this.pickSender(params.restaurantId, userId, reply)).identity)
      : undefined;
    const issued = await seal.issue({
      restaurantId: params.restaurantId,
      actorUserId: userId,
      subjectKind: "house_letter",
      subjectId: params.dto.providerId ?? params.dto.answers ?? params.dto.forwardOf ?? "",
      action: HOUSE_LETTER_ACT,
      args: houseLetterSealArgs(params.dto, files, from),
    });
    return { challenge: issued.challenge, expiresAt: issued.expiresAt, act: issued.action };
  }

  // ==========================================================================
  // The book
  // ==========================================================================

  /**
   * Every address this house may write to, and who it belongs to.
   *
   * A failed read THROWS rather than returning an empty book: an empty book and
   * an unreadable one look identical to a composer, and the second one silently
   * refuses every address the house actually has.
   */
  async book(restaurantId: string): Promise<BookEntry[]> {
    const { data: providers, error } = await this.db.client
      .from("providers")
      .select("id, name, contact_email, primary_contact")
      .eq("restaurant_id", restaurantId)
      .is("deleted_at", null);

    if (error) {
      throw new BadRequestException(
        // ONE clause. Each surface adds its own consequence — a message that
        // carries the page's sentence too gets printed twice, nested, which is
        // exactly what the first browser capture of this sheet showed.
        `The vendor book could not be read (${error.message}).`,
      );
    }

    const rows = (providers ?? []) as unknown as Record<string, unknown>[];
    const ids = rows.map((r) => String(r.id));
    const out: BookEntry[] = [];

    for (const r of rows) {
      const name = String(r.name ?? "");
      const direct = (r.contact_email as string | null) ?? null;
      const primary = r.primary_contact as Record<string, unknown> | null;
      const primaryEmail =
        primary && typeof primary.email === "string" ? primary.email : null;
      for (const email of [direct, primaryEmail]) {
        if (!email) continue;
        if (
          out.some(
            (e) => e.providerId === String(r.id) && sameAddress(e.email, email),
          )
        )
          continue;
        out.push({
          providerId: String(r.id),
          providerName: name,
          contactName:
            primary && typeof primary.name === "string" ? primary.name : null,
          email,
          source: "provider",
        });
      }
    }

    if (ids.length > 0) {
      const { data: contacts, error: contactError } = await this.db.client
        .from("provider_contacts")
        .select("provider_id, name, email")
        .in("provider_id", ids);
      if (contactError) {
        throw new BadRequestException(
          `The vendor book's contact list could not be read (${contactError.message}).`,
        );
      }
      for (const c of (contacts ?? []) as unknown as Record<
        string,
        unknown
      >[]) {
        const email = (c.email as string | null) ?? null;
        if (!email) continue;
        const providerId = String(c.provider_id);
        if (
          out.some(
            (e) => e.providerId === providerId && sameAddress(e.email, email),
          )
        )
          continue;
        out.push({
          providerId,
          providerName:
            rows.find((r) => String(r.id) === providerId)?.name?.toString() ??
            "",
          contactName: (c.name as string | null) ?? null,
          email,
          source: "contact",
        });
      }
    }

    return out;
  }

  // ==========================================================================
  // Guardrails, over a HUMAN draft
  // ==========================================================================

  /**
   * The AI path runs five guardrails (`inbound-responder.service.ts:871-930`).
   * Exactly two of them mean anything over a human's own words, and pretending
   * otherwise would be theatre:
   *
   *   commitment_language  TRANSFERS, and blocks. It is a pure text test over
   *                        the body, and the reason it exists — a sentence that
   *                        could form a binding purchase commitment must never
   *                        leave without a person's deliberate act — is exactly
   *                        as true when the person typed it. Blocking rather
   *                        than warning is the difference: the AI's version
   *                        routes to a human, and here the human IS the author,
   *                        so the only remaining move is to make them rewrite
   *                        it or take it to a purchase order.
   *   max_rounds           TRANSFERS AS A FACT, not a block. It counts outbound
   *                        rows on the order; a manager writing a fourth letter
   *                        is doing something they are entitled to do, and the
   *                        composer says how many have gone rather than
   *                        refusing.
   *   price_above_target   DOES NOT TRANSFER. They read `analysis.vendor_offers`
   *   qty_or_budget_change — a structured extraction of what the VENDOR offered.
   *                        A blank letter has no offers to compare.
   *   sender_unverified    DOES NOT TRANSFER. It is about the DKIM/DMARC status
   *                        of an inbound message. There is no inbound message.
   *
   * One guardrail is added that the AI path does not need: an unresolved merge
   * token. The AI writes prose; the composer merges. A letter that ships
   * `{{last_price}}` has substituted a plausible-looking blank for a figure it
   * did not have, which is this repo's named cardinal fault written into
   * something a vendor keeps.
   */
  guardrails(params: {
    body: string;
    subject: string;
    priorOutboundOnOrder: number | null;
  }): GuardrailHit[] {
    return composerGuardrails(params);
  }

  // ==========================================================================
  // Queue
  // ==========================================================================

  /**
   * "See it as it leaves" (r109 mail-gap g6): the letter the composer holds, shown as the header
   * block and body the send would write. The same steps as `queue` up to the mailbox (WHO may send,
   * the person gate, the letter it answers, the book, the guardrails, the sending identity) and the
   * same builder (`buildLetterHeaders`) for the header lines. It queues nothing, redeems no seal,
   * claims no request and writes no row: it reads, and it says. A header the builder refuses gets
   * the sentence the send would.
   */
  async preview(params: {
    restaurantId: string;
    userId: string;
    dto: QueueLetterDto;
    role?: string | null;
  }): Promise<{
    from: { name: string | null; address: string | null };
    to: string;
    /** The people the writer chose to copy (r112 g1); empty when none. */
    cc: string[];
    replyTo: string | null;
    subject: string;
    inReplyTo: string | null;
    answersAt: string | null;
    body: string;
  }> {
    const { restaurantId, dto } = params;
    const userId = assertNamedActor(params.userId, "previewed and nothing was sent");
    const gates = this.requireGates();
    await gates.authority.assertMaySend(userId, restaurantId, "send this letter", { canAsk: true });
    const forward = dto.forwardOf ? await this.readForward(restaurantId, dto, params.role) : null;
    const person = !dto.providerId && !forward;
    if (person) {
      if (!isOwnerOrManager(params.role)) {
        throw new ForbiddenException(
          "Only the house's owner or a manager can write to a team member or a guest. Nothing was queued and nothing was sent.",
        );
      }
      if (!dto.answers) {
        throw new UnprocessableEntityException(
          "A letter with no vendor can only answer a letter the house received. Nothing was queued and nothing was sent.",
        );
      }
    }
    let answered: Awaited<ReturnType<HouseLettersService["readAnswered"]>> | null = null;
    let to: string;
    if (forward && !dto.providerId) {
      to = (await this.checkMemberLetter(restaurantId, dto)).match.email;
    } else if (person) {
      answered = await this.readAnswered(restaurantId, null, dto.answers as string, dto.to);
      await this.checkWords(dto);
      to = answered.address ?? dto.to;
    } else {
      const checked = await this.checkLetter(restaurantId, dto);
      to = checked.match.email;
      answered = dto.answers
        ? await this.readAnswered(restaurantId, dto.providerId as string, dto.answers)
        : null;
    }
    const { identity } = await this.pickSender(restaurantId, userId, this.replyOf(dto, answered));
    if (!identity.sendable) {
      throw new ConflictException(`${identity.words} Nothing was queued and nothing was sent.`);
    }
    const address = identity.address ?? identity.grant?.accountEmail ?? "";
    const cc = await this.checkAlsoTo(restaurantId, dto, params.role, answered, to, address);
    let lines: string[];
    try {
      lines = buildLetterHeaders({
        from: address,
        to,
        ...(cc.length ? { cc } : {}),
        subject: dto.subject,
        ...(answered?.inReplyTo ? { inReplyTo: answered.inReplyTo } : {}),
        ...(answered?.references ? { references: answered.references } : {}),
      });
    } catch (err) {
      if (err instanceof MimeHeaderError) {
        throw new UnprocessableEntityException(`${err.message} Nothing was queued and nothing was sent.`);
      }
      throw err;
    }
    const valueOf = (name: string): string | null => {
      const line = lines.find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
      return line ? line.slice(name.length + 1).trim() : null;
    };
    return {
      from: { name: null, address: address || null },
      to: valueOf("To") ?? to,
      cc,
      replyTo: valueOf("Reply-To"),
      subject: dto.subject,
      inReplyTo: valueOf("In-Reply-To"),
      answersAt: answered?.at ?? null,
      body: forward ? forwardedBody(dto.body, forward) : dto.body,
    };
  }

  async queue(params: {
    restaurantId: string;
    userId: string;
    dto: QueueLetterDto;
    /** The seal minted by `issueQueueSeal` at the start of the hold. */
    challenge?: string | null;
    /** The caller's role in this house (ADR 0162). See the R1b check below. */
    role?: string | null;
  }): Promise<{
    id: string;
    status: string;
    dispatchAt: string;
    undoMs: number | null;
    sender: string | null;
    says: string;
    notices: GuardrailHit[];
    insightsRecorded: number;
    sendAtChosen: SendAtChosen | null;
    remindIfSilent: RemindIfSilent | null;
  }> {
    const { restaurantId, dto } = params;
    const userId = assertNamedActor(
      params.userId,
      "queued and nothing was sent",
    );

    // ── 0. WHO (ADR 0175 D10, 2026-09-21) ────────────────────────────────────
    // An owner, a manager or a grantee. First, so a person whose hold cannot
    // send is told so before the book, the guardrails or the mailbox are read.
    const gates = this.requireGates();
    // canAsk: a staff member is told to hold (click) again to ASK a manager
    // instead (founder answer 3, 2026-09-21; `ask`).
    const standing = await gates.authority.assertMaySend(userId, restaurantId, "send this letter", {
      canAsk: true,
    });

    // ── 0e. a time on the house's clock (r110 mail-gap g1) ──────────────────
    // An owner's or a manager's own letter only: a release sends what was
    // asked for, when it was asked for. Read in the house's zone, never UTC.
    const chosenAt = dto.sendAt ? await this.chooseSendAt(restaurantId, dto, params.role) : null;
    // Remind me if silent (r112 g3): refused before anything is read or taken.
    const remindZone = dto.remindIfSilent ? await this.remindZone(restaurantId, params.role) : null;

    // ── 0c. a reply to a team member or a guest (r104 mail-gap g1) ──────────
    // No vendor, so no book: the only address is the one that wrote, on the
    // letter it wrote, for an owner or a manager. Nothing is free-typed.
    // A forward (r112 g5) has its own rule: its stored letter, read here, and
    // a recipient in the book or a member of the house (step 1).
    const forward = dto.forwardOf ? await this.readForward(restaurantId, dto, params.role) : null;
    const person = !dto.providerId && !forward;
    if (person) {
      if (!isOwnerOrManager(params.role)) {
        throw new ForbiddenException(
          "Only the house's owner or a manager can write to a team member or a guest. Nothing was queued and nothing was sent.",
        );
      }
      if (!dto.answers || dto.draftId || dto.requestId || dto.orderId || (dto.insights?.length ?? 0) > 0) {
        throw new UnprocessableEntityException(
          "A letter with no vendor can only answer a letter the house received: it carries no draft, request, order or inserted figure. Nothing was queued and nothing was sent.",
        );
      }
    }

    // ── 0d. its files (g6b): owner or manager, this house's, unused, in caps ─
    // A release of a staff request carries the words the request holds; files
    // go on a letter its writer attaches them to.
    if (dto.fileIds?.length && dto.requestId) {
      throw new UnprocessableEntityException(
        "A released request sends the letter that was asked for, with no files. Attach files to a new letter. Nothing was queued and nothing was sent.",
      );
    }
    const files = await this.lettersFiles(restaurantId, params.role, dto.fileIds);

    // ── 0a. a letter sent FROM a draft must still be that house's draft ────
    // Sending a draft is the approval (ADR 0230). It is refused when the row is
    // not a draft any more (already sent, discarded, or another tab sent it),
    // so one draft can never leave twice.
    const draft = dto.draftId
      ? await this.readDraft(restaurantId, dto.draftId)
      : null;

    // ── 0b. a credit claim's draft is owner/manager territory ──────────────
    // ADR 0167 already refuses staff `POST /procurement/credits/:id/transition`
    // — the move that drafts this letter in the first place — the same
    // claimed dollar amount, reason and invoice/order numbers this draft's
    // body carries. Completing that same claim by sending its letter through
    // THIS route is the same act with a different door, and must answer the
    // same way (PR #476 audit round 2, R1b: staff could read a manager's
    // draft id via the ungated `/conversations` routes, then `queue()` it
    // under their own subject/body to hijack and send a credit letter as the
    // house). A letter with no `draftId`, or one that answers no claim, is
    // unaffected — "writing and sending a letter by hand" stays open to every
    // role, exactly as ADR 0230's reconciliation with ADR 0167 intended.
    // [#436 merging main ef8ecdf30, 2026-09-27: on #436 "every role" reads
    // "everyone step 0 admits" — an owner, a manager or a grantee (ADR 0175
    // D10); a staff member without a grant asks instead. This check runs after
    // WHO, so a grant to send never opens a credit claim's letter to staff.]
    if (draft?.creditId && !isOwnerOrManager(params.role)) {
      throw new ForbiddenException(
        "This draft answers a credit claim. Only an owner or manager may send it, the same rule the claim's own ledger already enforces. Nothing was queued and nothing was sent.",
      );
    }
    if (draft && draft.providerId !== dto.providerId) {
      throw new UnprocessableEntityException(
        "That draft was written to a different vendor. Nothing was queued and nothing was sent.",
      );
    }

    // A release of a staff member's request names it (founder answer 3). The
    // request must be this house's, waiting, and to the same vendor: a
    // manager may change the words (a new version under their own seal) but
    // not write to someone else under the staffer's request.
    if (dto.requestId) {
      if (!this.requests) {
        throw new InternalServerErrorException(
          "The request could not be checked (not wired into the composer), so nothing was queued and nothing was sent.",
        );
      }
      const request = await this.requests.one(restaurantId, dto.requestId, "house_letter");
      if (request.state !== "waiting") {
        throw new ConflictException(
          request.state === "released"
            ? "That letter was already released by someone else. Nothing more was sent."
            : "That request was closed. Nothing was sent.",
        );
      }
      if (request.provider_id !== dto.providerId) {
        throw new UnprocessableEntityException(
          "That request is a letter to a different vendor. A release sends the letter that was asked for; write a new letter to write to someone else. Nothing was sent.",
        );
      }
    }

    // ── 1. the recipient must be in the book; 2. the guardrails ─────────────
    // (`checkLetter`, shared with `ask` so the two cannot disagree.)
    // A person's reply reads the letter it answers first: its address is the
    // only one the letter may go to.
    let answered: Awaited<ReturnType<HouseLettersService["readAnswered"]>> | null = null;
    let checked: Awaited<ReturnType<HouseLettersService["checkLetter"]>>;
    const toMember = Boolean(forward && !dto.providerId);
    if (toMember) {
      checked = await this.checkMemberLetter(restaurantId, dto);
    } else if (person) {
      answered = await this.readAnswered(restaurantId, null, dto.answers as string, dto.to);
      checked = { match: { email: answered.address ?? dto.to, providerName: "" }, ...(await this.checkWords(dto)) };
    } else {
      checked = await this.checkLetter(restaurantId, dto);
      // ── 2b. a reply names the letter it answers (r28 mail audit, gap 3) ───
      answered = dto.answers
        ? await this.readAnswered(restaurantId, dto.providerId as string, dto.answers)
        : null;
    }
    // ── 2c. nothing newer in the thread than the writer saw (r110 g2) ───────
    // Two managers never send two blind replies: a warning with a way past
    // it, never a lock. Before the seal, so a 409 spends nothing.
    if (answered?.threadKey && dto.seenThrough) {
      await this.assertNothingNewer(
        restaurantId,
        userId,
        answered.threadKey,
        { providerId: person ? null : (dto.providerId as string), address: answered.address },
        dto.seenThrough,
        dto.acknowledged ?? [],
      );
    }
    const { match, hits, priorOutbound } = checked;

    // ── 3. the house must have a sending identity ───────────────────────────
    // A reply to a letter that came in leaves from the mailbox it came to,
    // when that mailbox may still send (r111 mail-gap g1).
    const reply = this.replyOf(dto, answered);
    const { identity, replyFrom } = await this.pickSender(restaurantId, userId, reply);
    if (!identity.sendable) {
      throw new ConflictException(
        `${identity.words} Nothing was queued and nothing was sent.`,
      );
    }
    // ── 3b. the others on their letter (r112 g1): before the seal ───────────
    const cc = await this.checkAlsoTo(restaurantId, dto, params.role, answered, match.email, identity.address);

    // ── 4. the house must still be using the grant that identity rests on ───
    // ADR 0114: a manager may cut the house off from a member's grant without
    // touching the member's own credential. `getAccessToken` is the one door
    // feature code uses and it is where that row becomes a refusal
    // (integrations-oauth.service.ts:926-938). Calling it HERE, at queue time,
    // is deliberate: a letter that queues and then cannot be sent is worse than
    // one that is refused while its author is still looking at it.
    if (identity.grant) {
      try {
        await this.oauth.getAccessToken(
          identity.grant.personUserId,
          restaurantId,
          identity.grant.integrationId as IntegrationId,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof ForbiddenException) throw err;
        throw new ConflictException(
          `The mailbox this house sends from could not be used: ${message} Nothing was queued and nothing was sent.`,
        );
      }
    }

    // ── the insertions are re-read, never trusted ───────────────────────────
    const verified = await this.verifyInsertions(
      restaurantId,
      dto.insights ?? [],
    );

    // ── THE SEAL (ADR 0175 D9, 2026-09-21) ──────────────────────────────────
    // Redeemed over exactly what is about to be written — the vendor, the
    // address, the subject and the words — immediately before the row exists.
    // A refused seal means nothing was queued; an edit after the hold is
    // refused by the args hash, so an edited letter needs a new hold.
    await gates.seal.redeem({
      restaurantId,
      actorUserId: userId,
      subjectKind: "house_letter",
      subjectId: dto.providerId ?? dto.answers ?? dto.forwardOf ?? "",
      action: HOUSE_LETTER_ACT,
      args: houseLetterSealArgs(dto, files, reply ? sealFrom(identity) : undefined),
      challenge: params.challenge,
    });
    // A letter queued under a grant is on the security ledger before the row
    // exists (ADR 0112 F12; founder answer 4, 2026-09-21).
    await gates.authority.witnessGrantUse(standing.basis === "grant" ? standing.grant.id : null, {
      userId,
      restaurantId,
      act: HOUSE_LETTER_ACT,
      subject: `house_letter:${dto.providerId ?? dto.answers ?? dto.forwardOf}`,
    });

    // The release takes the request ONCE (two managers releasing together:
    // the loser sends nothing). After the seal, so a refused seal never takes
    // a request; given back if the letter then fails to queue.
    const claimed =
      dto.requestId && this.requests
        ? await this.requests.claim({
            restaurantId,
            requestId: dto.requestId,
            kind: "house_letter",
            releasedBy: userId,
            releaseSealArgs: houseLetterSealArgs({ ...dto, to: match.email }),
          })
        : null;

    const now = Date.now();
    if (chosenAt) {
      const outOfBounds = sendAtOutOfBounds(chosenAt.atMs, now, identity.undoMs);
      // (A release never gets here: 0e refuses a release with a time.)
      if (outOfBounds) throw new BadRequestException(outOfBounds);
    }
    const dispatchAt = new Date(chosenAt ? chosenAt.atMs : now + (identity.undoMs ?? 0)).toISOString();

    const remind =
      dto.remindIfSilent && remindZone
        ? { ...houseClockRemind(dto.remindIfSilent, Date.parse(dispatchAt), remindZone), set_by: userId }
        : null;
    const letter = {
      order_id: dto.orderId ?? draft?.orderId ?? null,
      restaurant_id: restaurantId,
      provider_id: dto.providerId ?? null,
      // A reply to a team member or a guest is filed under that person, the
      // way their letters are, so the thread shows it without Gmail's sent label.
      ...(person && answered ? { kind: answered.kind, from_address: answered.address } : {}),
      // A forward to a member is filed under that member, as their own letters are.
      ...(toMember ? { kind: "team", from_address: match.email } : {}),
      direction: "outbound",
      channel: "email",
      // A forward's body is built from the stored row, never from the client.
      content: forward ? forwardedBody(dto.body, forward) : dto.body,
      message_text: forward ? forwardedBody(dto.body, forward) : dto.body,
      ai_generated: false,
      status: LETTER_STATUS.QUEUED,
      scheduled_send_at: dispatchAt,
      outbound_email_type: "HOUSE_LETTER",
      round_count: (priorOutbound ?? 0) + 1,
      inserted_insights: verified.length > 0 ? verified : null,
      // Who released it, and under which grant (ADR 0175 D9/D10).
      sent_by_user_id: userId,
      sent_under_grant_id: standing.basis === "grant" ? standing.grant.id : null,
      // To and Cc, as an inbound letter keeps them, so the thread shows who it went to (r112 g1).
      ...(cc.length ? { to_addresses: [match.email, ...cc] } : {}),
      email_headers: {
        subject: dto.subject,
        to: match.email,
        ...(cc.length ? { cc } : {}),
        sender_address: identity.address,
        sender_kind: identity.kind,
        // The grant this letter leaves through, pinned now (QA round 26,
        // #973): the cron sends through THIS grant or refuses, so a mailbox
        // chosen during the undo window never changes the From line the
        // writer approved.
        sender_connection_id: identity.grant?.connectionId ?? null,
        // Why this reply leaves from that address (r111 mail-gap g1).
        ...(replyFrom ? { reply_from: replyFrom.reason } : {}),
        written_by: userId,
        // A time on the house's clock (r110 g1): dispatch re-checks the writer.
        ...(chosenAt ? { send_at_chosen: chosenAt.chosen } : {}),
        // Remind me if silent (r112 g3): due from the day it leaves; the setter's alone.
        ...(remind ? { remind_if_silent: remind } : {}),
        // The files the seal held (g6b): release compares the bytes to these.
        ...(files.length ? { files } : {}),
        template_id: dto.templateId ?? null,
        ...(forward ? { forward_of: forward.id } : {}),
        // The staff request this release took, by its id, on the letter
        // itself: a pull-back finds the request from here even when the
        // best-effort `linkConversation` below did not land (founder,
        // 2026-09-21: "undo re-waits"). [Last call, 2026-09-21: that request
        // was found only through the link, so a failed link left it
        // released, silently, after its letter was pulled back.]
        request_id: claimed && dto.requestId ? dto.requestId : null,
        // The claim this letter asks about stays on the row once it is sent,
        // so the credit can still name its letter (ADR 0230).
        ...(draft?.creditId ? { credit_id: draft.creditId } : {}),
        ...(draft ? { drafted_by: draft.draftedBy } : {}),
        // A reply: the letter it answers, and the threading the vendor's
        // mail program reads (sent by `dispatchDue`).
        ...(answered
          ? {
              answers: answered.id,
              in_reply_to: answered.inReplyTo,
              references: answered.references,
            }
          : {}),
      },
      // A reply joins the thread of the letter it answers, now, whatever the
      // vendor's mail program does with the headers (the trigger keeps a key
      // the writer sets).
      ...(answered?.threadKey ? { thread_key: answered.threadKey } : {}),
    };

    // The files of a letter sent from a draft are tied to the draft's own row
    // BEFORE it becomes the letter, so a bind that fails leaves the draft a
    // draft: converting first and failing the row after would destroy the
    // Mudavym-written draft (and the credit claim it answers) with no copy to
    // write again from.
    const tiedToDraft = Boolean(draft && files.length && this.files);
    const untieDraft = async () => {
      if (!draft || !this.files) return;
      try {
        await this.files.unbind(restaurantId, draft.id, files);
      } catch (err) {
        this.logger.error(
          `Draft ${draft.id}: its files could not be freed after the send stopped (${err instanceof Error ? err.message : String(err)}).`,
        );
      }
    };
    if (draft && tiedToDraft && this.files) {
      try {
        await this.files.bind(restaurantId, draft.id, files);
      } catch (err) {
        await untieDraft();
        if (claimed && dto.requestId && this.requests) {
          await this.requests.unclaim(restaurantId, dto.requestId, userId);
        }
        throw new ConflictException(
          `The files could not be tied to this letter (${err instanceof Error ? err.message : String(err)}), so it was stopped before it left. The draft is still a draft. Nothing was sent.`,
        );
      }
    }

    // From a draft, the draft row BECOMES the letter — conditional on it still
    // being a draft, so a second send of the same draft finds nothing to claim.
    const { data, error } = draft
      ? await this.db.client
          .from("procurement_conversations")
          .update(letter)
          .eq("id", draft.id)
          .eq("restaurant_id", restaurantId)
          .eq("status", LETTER_STATUS.DRAFT)
          .select("id")
          .maybeSingle()
      : await this.db.client
          .from("procurement_conversations")
          .insert(letter)
          .select("id")
          .single();

    if (tiedToDraft && (error || !data)) await untieDraft();
    if (draft && !error && !data) {
      // A release that took a staff request gives it back here too: no letter
      // was queued, so the request is still asking (#436 merging main, 2026-09-27).
      if (claimed && dto.requestId && this.requests) {
        await this.requests.unclaim(restaurantId, dto.requestId, userId);
      }
      throw new ConflictException(
        "That draft is no longer a draft — it was sent or discarded while this letter was open. Nothing was queued and nothing was sent.",
      );
    }
    if (error || !data) {
      if (claimed && dto.requestId && this.requests) {
        await this.requests.unclaim(restaurantId, dto.requestId, userId);
      }
      throw new BadRequestException(
        `The letter was NOT queued and NOT sent — it could not be saved (${error?.message ?? "no row returned"}).`,
      );
    }

    // The files are tied to the letter now that it exists. A file that could
    // not be tied stops the letter before it leaves: release would refuse it
    // anyway, and the writer is still looking (DD-r107-11, never a partial letter).
    if (files.length && this.files && !tiedToDraft) {
      const letterId = String((data as Record<string, unknown>).id);
      try {
        await this.files.bind(restaurantId, letterId, files);
      } catch (err) {
        await this.db.client
          .from("procurement_conversations")
          .update({ status: LETTER_STATUS.FAILED })
          .eq("id", letterId)
          .eq("restaurant_id", restaurantId)
          .eq("status", LETTER_STATUS.QUEUED);
        throw new ConflictException(
          `The files could not be tied to this letter (${err instanceof Error ? err.message : String(err)}), so it was stopped before it left. Nothing was sent; write it again.`,
        );
      }
    }

    if (claimed && dto.requestId && this.requests) {
      const conversationId = String((data as Record<string, unknown>).id);
      await this.requests.linkConversation(restaurantId, dto.requestId, conversationId);
      await this.requests.tellRequester({
        restaurantId,
        row: claimed.row,
        releasedBy: userId,
        asWritten: claimed.asWritten,
        vendorName: match.providerName,
      });
    }

    if (dto.templateId)
      await this.stampTemplateUse(restaurantId, dto.templateId);

    return {
      id: String((data as Record<string, unknown>).id),
      status: LETTER_STATUS.QUEUED,
      dispatchAt,
      undoMs: identity.undoMs,
      sender: identity.address,
      says: (chosenAt
        ? `Queued to leave from ${identity.address} at ${chosenAt.chosen.local} on the house's clock (${chosenAt.chosen.zone}). It has not been sent. Until then it can be pulled back, and Mail in Communications shows it as queued, never as sent.`
        : identity.ceremony === "undo"
          ? `Queued to leave from ${identity.address} at ${dispatchAt}. It has not been sent. Until then it can be pulled back, and Mail in Communications shows it as queued, never as sent.`
          : `Queued to leave from ${identity.address}. It has not been sent yet; Mail in Communications will say so when it has.`) +
        (remind ? ` If they have not written back by ${remind.local} (${remind.zone}), Mail will remind you.` : ""),
      notices: hits.filter((h) => !h.blocking),
      insightsRecorded: verified.length,
      sendAtChosen: chosenAt?.chosen ?? null,
      remindIfSilent: remind,
    };
  }

  /**
   * A choice of time read on the house's clock (r110 mail-gap g1). 400 for a
   * staff member (a grant to send is not a say over when) and for a release;
   * a house with no zone is refused in words, never read as UTC.
   */
  private async chooseSendAt(
    restaurantId: string,
    dto: QueueLetterDto,
    role: string | null | undefined,
  ): Promise<{ atMs: number; chosen: SendAtChosen }> {
    if (!isOwnerOrManager(role)) {
      throw new BadRequestException(
        "Only the house's owner or a manager can set a letter to leave later. Send it now instead. Nothing was queued and nothing was sent.",
      );
    }
    if (dto.requestId) {
      throw new BadRequestException(
        "A released request leaves now, as it was asked for; it cannot be set to leave later. Nothing was queued and nothing was sent.",
      );
    }
    let zone: string | null;
    try {
      zone = (await readHouseZone(this.db.client, restaurantId)).zone;
    } catch (err) {
      throw new ConflictException(
        `${err instanceof Error ? err.message : String(err)} So no time on the house's clock could be set. Nothing was queued and nothing was sent.`,
      );
    }
    if (!zone) throw new ConflictException(SEND_AT_NO_ZONE);
    return houseClockSendAt(dto.sendAt as NonNullable<QueueLetterDto["sendAt"]>, Date.now(), zone);
  }

  /** The house's zone for a reminder, or the refusal: owner or manager only, never UTC by default. */
  private async remindZone(restaurantId: string, role: string | null | undefined): Promise<string> {
    if (!isOwnerOrManager(role)) throw new BadRequestException(REMIND_ROLE);
    let zone: string | null;
    try {
      zone = (await readHouseZone(this.db.client, restaurantId)).zone;
    } catch (err) {
      throw new ConflictException(
        `${err instanceof Error ? err.message : String(err)} So no reminder could be set. Nothing was queued and nothing was sent.`,
      );
    }
    if (!zone) throw new ConflictException(REMIND_NO_ZONE);
    return zone;
  }

  /**
   * Pull a queued letter back before it leaves.
   *
   * Only a row that is still QUEUED and still inside its window may be
   * cancelled; a row past its window is refused rather than marked cancelled,
   * because the dispatcher may already hold it and "cancelled" would then be a
   * claim about a letter that went.
   *
   * Author-only (founder, 2026-09-18, ADR 0149 row 43 — "only author is the
   * best option"; answers this ADR's own open question 4, "should a queued
   * letter be visible to the whole house, or only its author?"): the row's
   * own `email_headers.written_by` is who queued it, and only that person may
   * pull it back. A pooled inbox other owners could also cancel from was
   * raised in the same answer and recorded as a direction, not built — see
   * `.planning/06-pages/communications.md`'s relay section.
   */
  async cancel(params: {
    restaurantId: string;
    /** Who pulled it back — named on the staff request it re-opens, if any. */
    userId: string;
    id: string;
    /** The caller's role in this house (ADR 0162). See the R1b check below. */
    role?: string | null;
  }): Promise<{ id: string; status: string; says: string; requestWaitsAgain?: boolean }> {
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select("id, status, scheduled_send_at, restaurant_id, provider_id, email_headers")
      .eq("id", params.id)
      .eq("restaurant_id", params.restaurantId)
      .maybeSingle();

    if (error) {
      throw new BadRequestException(
        `The letter could not be read (${error.message}), so it was NOT cancelled. Open the letter in Mail in Communications before assuming it was stopped.`,
      );
    }
    if (!data) throw new NotFoundException("No such letter in this house.");

    const row = data as unknown as Record<string, unknown>;
    const headers = (row.email_headers ?? {}) as Record<string, unknown>;

    // Same ADR 0167 reconciliation as `queue()` above: a queued letter that
    // answers a credit claim (`email_headers.credit_id`) is owner/manager
    // territory, pulling it back included. A letter with no claim behind it
    // is unaffected (PR #476 audit round 2, R1b).
    if (headers.credit_id && !isOwnerOrManager(params.role)) {
      throw new ForbiddenException(
        "This letter answers a credit claim. Only an owner or manager may pull it back, the same rule the claim's own ledger already enforces. It is still queued.",
      );
    }
    const writtenBy = (headers.written_by as string | null) ?? null;
    if (writtenBy !== params.userId) {
      throw new ForbiddenException(
        "Only the person who wrote this letter can pull it back. Ask them to cancel it, or let it go and follow up once it has left.",
      );
    }
    if (String(row.status) !== LETTER_STATUS.QUEUED) {
      throw new ConflictException(
        `That letter is "${String(row.status)}", not queued, so it was not cancelled. Only a letter still inside its window can be pulled back.`,
      );
    }
    const due = row.scheduled_send_at
      ? new Date(String(row.scheduled_send_at)).getTime()
      : 0;
    if (due <= Date.now()) {
      throw new ConflictException(
        "That letter's window has closed and the dispatcher may already hold it, so it was NOT cancelled. Mail in Communications will say what happened to it.",
      );
    }

    // `.select("id")` so a letter `dispatchDue` claimed between the read
    // above and this update — QUEUED -> SENDING, the same race
    // `RelayEmailService.cancelQueued` guards against on its own queue — is
    // not silently reported as pulled back. Zero rows means the guard
    // (`status = QUEUED`) matched nothing, which the read above cannot rule
    // out: it is a snapshot, not a lock. (Wave5 confirmer residual: this
    // mirrors relay's own B1 fix one-for-one.)
    const { data: cancelled, error: updateError } = await this.db.client
      .from("procurement_conversations")
      .update({ status: LETTER_STATUS.CANCELLED, scheduled_send_at: null })
      .eq("id", params.id)
      .eq("restaurant_id", params.restaurantId)
      .eq("status", LETTER_STATUS.QUEUED)
      .select("id");

    if (updateError) {
      throw new BadRequestException(
        `The letter was NOT cancelled (${updateError.message}). It is still queued.`,
      );
    }
    // Conditional on QUEUED: when the dispatcher took the row between the read
    // above and this write, nothing matched and nothing was cancelled. Saying
    // "pulled back" then would be a claim about a letter that may have gone.
    if (!Array.isArray(cancelled) || cancelled.length === 0) {
      throw new ConflictException(
        "That letter was claimed by the dispatcher the instant before this reached it, so it was NOT cancelled. Mail in Communications will say what happened to it.",
      );
    }

    // Pulled back, the letter leaves its files free: bind ties a file to a
    // letter for good, and a file still tied would be refused ("already on
    // another letter") when the writer sends again. Said when it cannot be done.
    let filesNote = "";
    if (this.files) {
      try {
        await this.files.unbind(params.restaurantId, params.id);
      } catch (err) {
        this.logger.error(
          `Letter ${params.id} was pulled back, but its files could not be freed: ${err instanceof Error ? err.message : String(err)}`,
        );
        filesNote = " Its files could not be freed; attach them again.";
      }
    }

    // UNDO RE-WAITS (founder, 2026-09-21, verbatim: "Decline/withdraw; undo
    // re-waits"). A letter a manager released from a staff member's request
    // and then pulled back inside the undo window puts that request back to
    // waiting, and the person who asked is told. After the cancel, never
    // before: a request re-opened while its letter could still leave could be
    // released twice. The letter is cancelled whatever happens here; a
    // failure is said in the answer, not swallowed.
    let requestWaitsAgain = false;
    let requestNote = "";
    // The request this letter's release took, as the letter records it (null
    // for a letter queued before the id was stamped, or one no request asked for);
    // `headers` is the row's, read above for the credit-claim check.
    const stampedRequestId =
      typeof headers.request_id === "string" && headers.request_id.trim() ? headers.request_id.trim() : null;
    if (this.requests) {
      try {
        const vendorName = await this.vendorNameOf(params.restaurantId, (row.provider_id as string | null) ?? null);
        const rewaited = await this.requests.rewaitAfterUndo({
          restaurantId: params.restaurantId,
          conversationId: params.id,
          requestId: stampedRequestId,
          undoneBy: params.userId ?? null,
          vendorName,
        });
        if (rewaited) {
          requestWaitsAgain = true;
          requestNote = " The staff request it released is waiting for an owner or a manager again, and the person who asked was told.";
        } else if (stampedRequestId) {
          // The letter says a request released it, and that request no longer
          // reads as released by this letter: said, never a quiet "pulled back".
          this.logger.error(
            `Letter ${params.id} was pulled back, but its staff request ${stampedRequestId} no longer reads as released by it, so it was not put back to waiting.`,
          );
          requestNote =
            " The staff request it released could not be put back to waiting (it no longer reads as released by this letter); ask the person who asked to send it again.";
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`Letter ${params.id} was pulled back, but its staff request was not put back to waiting: ${message}`);
        requestNote = ` If this letter came from a staff member's request, that request could not be put back to waiting (${message}); ask them to send it again.`;
      }
    }

    return {
      id: params.id,
      status: LETTER_STATUS.CANCELLED,
      says: `Pulled back. It was never sent, and the book records it as cancelled rather than deleting it.${requestNote}${filesNote}`,
      requestWaitsAgain,
    };
  }

  /**
   * "Also write to" (r112 g1, ADR 0396 note): an owner's or a manager's reply may
   * copy the people the answered letter, and the newest letter a person wrote on
   * that thread, went to, and no one else. The house's own addresses (every live
   * grant's mailbox, the sending address, the relay domains) and the writer
   * already in To are never among them. Returns the list to seal, store and send.
   */
  private async checkAlsoTo(
    restaurantId: string,
    dto: QueueLetterDto,
    role: string | null | undefined,
    answered: { stored: unknown[] } | null,
    to: string,
    sendingAddress: string | null | undefined,
  ): Promise<string[]> {
    const asked = alsoToList(dto.alsoTo);
    if (!asked.length) return [];
    if (!isOwnerOrManager(role)) throw new ForbiddenException(ALSO_TO_ROLE);
    if (!dto.answers || !answered || dto.requestId) throw new UnprocessableEntityException(ALSO_TO_NEEDS_ANSWER);
    let house: Set<string>;
    try {
      house = await houseOwnAddresses(this.db.client, restaurantId);
    } catch (err) {
      throw new BadRequestException(
        `${err instanceof Error ? err.message : String(err)} Nothing was queued and nothing was sent.`,
      );
    }
    if (sendingAddress) house.add(sendingAddress.trim().toLowerCase());
    const allowed = alsoToCandidates(answered.stored, [to], house);
    if (notAllowed(asked, allowed).length) throw new UnprocessableEntityException(ALSO_TO_NOT_THEIRS);
    return asked;
  }

  /** A vendor's name for a notice; null (never a guess) when it cannot be read. */
  /**
   * The letter a reply answers (r28 mail audit, gap 3): this house's, from or
   * to the same vendor, and one that arrived or left (a draft or a queued
   * letter has nothing to answer). Its thread key, and the threading headers
   * the reply carries: In-Reply-To is its Message-ID; References is its own
   * References and then its Message-ID, the last ten. A letter stored with no
   * Message-ID gives no headers, and the reply still joins its thread.
   */
  private async readAnswered(
    restaurantId: string,
    providerId: string | null,
    id: string,
    personTo?: string,
  ): Promise<{
    kind: "team" | "guest" | null;
    address: string | null;
    id: string;
    threadKey: string | null;
    inReplyTo: string | null;
    references: string | null;
    at: string | null;
    /** The To and Cc stored on the answered letter and on the newest letter a person wrote (r112 g1). */
    stored: unknown[];
    /** True when the answered letter came in (a reply to it may leave from where it came). */
    inbound: boolean;
    /** The house mailbox grant that read it in, or null (r111 mail-gap g1). */
    mailboxGrantId: string | null;
  }> {
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select(
        "id, restaurant_id, provider_id, kind, from_address, to_addresses, direction, channel, sent_at, received_at, message_id, thread_key, email_headers, mirrored_by_grant_id",
      )
      .eq("id", id)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      throw new BadRequestException(
        `The letter this answers could not be read (${error.message}). Nothing was queued and nothing was sent.`,
      );
    }
    const row = data as Record<string, any> | null;
    if (!row || row.restaurant_id !== restaurantId) {
      throw new UnprocessableEntityException(
        "The letter this answers is not one of this house's letters. Nothing was queued and nothing was sent.",
      );
    }
    let person: { kind: "team" | "guest"; address: string } | null = null;
    const stored: unknown[] = [row.to_addresses];
    if (providerId === null) {
      // A reply to a team member or a guest: that letter's own address, nothing else.
      if (
        row.provider_id ||
        (row.kind !== "team" && row.kind !== "guest") ||
        typeof row.from_address !== "string" ||
        !row.from_address
      ) {
        throw new UnprocessableEntityException(
          "That letter is a vendor's, not a team member's or a guest's, so it is answered to its vendor. Nothing was queued and nothing was sent.",
        );
      }
      if (!personTo || !sameAddress(row.from_address, personTo)) {
        throw new UnprocessableEntityException(
          "A reply goes to the address that wrote the letter it answers, and to no other. Write to someone else from the vendor book. Nothing was queued and nothing was sent.",
        );
      }
      // The recipient is the stored sender of this thread's newest inbound letter
      // that a person wrote (ADR 0396), not whichever letter happened to be
      // answered: a bounce or auto-reply is no one to write back to, and a
      // thread that has only those has no one at all.
      const writer = await this.newestPersonWriter(restaurantId, row);
      if (!writer) {
        throw new UnprocessableEntityException(
          "That thread has no letter a person wrote, only automatic mail, so there is no one to answer. Nothing was queued and nothing was sent.",
        );
      }
      if (!sameAddress(writer.address, personTo)) {
        throw new UnprocessableEntityException(
          "A reply goes to the address that wrote the newest letter a person sent on that thread, and to no other. Nothing was queued and nothing was sent.",
        );
      }
      person = writer;
      stored.push(writer.toAddresses);
    } else if (row.provider_id !== providerId) {
      throw new UnprocessableEntityException(
        "The letter this answers is from a different vendor. A reply goes to the vendor of that letter; write a new letter to write to someone else. Nothing was queued and nothing was sent.",
      );
    }
    // A letter that came another way (WhatsApp) has no mail thread to join.
    // A row with no channel is from before the column, and those are mail.
    if (row.channel && String(row.channel).toLowerCase() !== "email") {
      throw new UnprocessableEntityException(
        "The letter this answers did not come by mail, so a mail reply cannot answer it. Nothing was queued and nothing was sent.",
      );
    }
    if (String(row.direction).toLowerCase() !== "inbound" && !row.sent_at) {
      throw new UnprocessableEntityException(
        "The letter this answers has not left the house, so there is nothing to answer yet. Nothing was queued and nothing was sent.",
      );
    }
    const bracketed = (v: unknown): string[] =>
      typeof v === "string" ? (v.match(/<[^<>\s]+>/g) ?? []) : [];
    const own = bracketed(row.message_id)[0] ??
      (typeof row.message_id === "string" && /^[^<>\s]+$/.test(row.message_id.trim())
        ? `<${row.message_id.trim()}>`
        : null);
    const chain = [
      ...bracketed(row.email_headers?.references).filter((r) => r !== own),
      ...(own ? [own] : []),
    ].slice(-10);
    return {
      kind: person?.kind ?? null,
      address: person?.address ?? null,
      id: String(row.id),
      threadKey:
        typeof row.thread_key === "string" && row.thread_key.trim()
          ? row.thread_key
          : null,
      inReplyTo: own,
      references: chain.length ? chain.join(" ") : null,
      stored,
      at:
        typeof (row.received_at ?? row.sent_at) === "string"
          ? String(row.received_at ?? row.sent_at)
          : null,
      inbound: String(row.direction).toLowerCase() === "inbound",
      mailboxGrantId:
        typeof row.mirrored_by_grant_id === "string" && row.mirrored_by_grant_id
          ? row.mirrored_by_grant_id
          : null,
    };
  }

  /**
   * 409 NEWER_IN_THREAD when the thread, in this house, holds a letter newer
   * than the one the writer saw (r110 g2): another member's outbound letter
   * that is queued, leaving or left, or an inbound letter a person wrote.
   * A letter the writer was shown and sent past (`acknowledged`) is not asked
   * about again. Names come from this house's members only.
   *
   * A thread is (vendor, key), as everywhere in Mail: one group price request
   * to two vendors shares one mid:/gm: key, so another vendor's letters, and a
   * team member's or a guest's filed under the key, are not on this thread. A
   * reply to a team member or a guest is asked about that address only.
   */
  private async assertNothingNewer(
    restaurantId: string,
    userId: string,
    threadKey: string,
    scope: { providerId: string | null; address: string | null },
    seen: { id: string; createdAt: string },
    acknowledged: readonly string[],
  ): Promise<void> {
    const base = this.db.client
      .from("procurement_conversations")
      .select("id, restaurant_id, provider_id, direction, status, created_at, received_at, sent_at, message_text, from_address, sent_by_user_id, email_headers")
      .eq("restaurant_id", restaurantId)
      .eq("thread_key", threadKey);
    const { data, error } = await (scope.providerId ? base.eq("provider_id", scope.providerId) : base.is("provider_id", null))
      .gt("created_at", seen.createdAt)
      .order("created_at", { ascending: true })
      .limit(20);
    if (error) {
      throw new BadRequestException(
        `Whether someone wrote on this thread since it was opened could not be read (${error.message}). Nothing was queued and nothing was sent.`,
      );
    }
    const skip = new Set([seen.id, ...acknowledged]);
    const seenAt = Date.parse(seen.createdAt);
    const writerOf = (r: Record<string, any>): string | null =>
      (typeof r.email_headers?.written_by === "string" && r.email_headers.written_by) || r.sent_by_user_id || null;
    const newer = ((data as Record<string, any>[] | null) ?? []).filter((r) => {
      if (r.restaurant_id !== restaurantId || skip.has(String(r.id))) return false;
      if ((r.provider_id ?? null) !== scope.providerId) return false;
      if (!(Date.parse(String(r.created_at)) > seenAt)) return false;
      const direction = String(r.direction).toLowerCase();
      if (direction === "inbound") {
        if (scope.providerId === null && scope.address && !sameAddress(String(r.from_address ?? ""), scope.address)) return false;
        return !isAutomaticLetter(r);
      }
      return direction === "outbound" && NEWER_OUTBOUND.has(String(r.status)) && writerOf(r) !== userId;
    });
    if (newer.length === 0) return;
    const names = await this.houseMemberNames(restaurantId, newer.map(writerOf));
    const firstLine = (t: unknown) =>
      (String(t ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "").slice(0, 120);
    const items = newer.map((r) => {
      const inbound = String(r.direction).toLowerCase() === "inbound";
      const writer = writerOf(r);
      return {
        id: String(r.id),
        who: inbound ? null : (writer && names.get(writer)) || null,
        at: String((inbound ? r.received_at : r.sent_at) ?? r.created_at),
        direction: inbound ? "inbound" : "outbound",
        status: String(r.status ?? ""),
        firstLine: firstLine(r.message_text),
      };
    });
    throw new ConflictException({
      code: "NEWER_IN_THREAD",
      message:
        "Someone wrote on this thread after you opened it. Read it first, or send yours as well. Nothing was queued and nothing was sent.",
      items,
    });
  }

  /** Names of these people who are this house's members; anyone else is left out. */
  private async houseMemberNames(restaurantId: string, ids: Array<string | null>): Promise<Map<string, string>> {
    const want = [...new Set(ids.filter((i): i is string => !!i))];
    const out = new Map<string, string>();
    if (want.length === 0) return out;
    const [access, users] = await Promise.all([
      this.db.client.from("user_restaurant_access").select("user_id, restaurant_id").eq("restaurant_id", restaurantId).in("user_id", want),
      this.db.client.from("users").select("user_id, name, restaurant_id").in("user_id", want),
    ]);
    if (access.error || users.error) {
      // The warning still stands; the sheet says "someone in the house" instead.
      this.logger.warn(`Who answered could not be named (${(access.error ?? users.error)?.message}).`);
      return out;
    }
    const members = new Set<string>(
      ((access.data ?? []) as Record<string, any>[])
        .filter((a) => a.restaurant_id === restaurantId)
        .map((a) => String(a.user_id)),
    );
    for (const u of (users.data ?? []) as Record<string, any>[]) {
      if (u.restaurant_id === restaurantId) members.add(String(u.user_id));
    }
    for (const u of (users.data ?? []) as Record<string, any>[]) {
      if (members.has(String(u.user_id)) && typeof u.name === "string" && u.name.trim()) out.set(String(u.user_id), u.name.trim());
    }
    return out;
  }

  /**
   * Which mailbox a letter leaves from (r111 mail-gap g1). A reply to a letter
   * that came in leaves from the mailbox it came to, when that mailbox may
   * still send for this house; otherwise, and for a fresh letter or a released
   * staff request, the house's own choice (`resolve`), with the reason said.
   */
  private async pickSender(
    restaurantId: string,
    userId: string,
    reply: { mailboxGrantId: string | null; fromHouseChoice: boolean } | null,
    viewer?: { role?: string | null },
  ): Promise<{ identity: HouseSenderIdentity; replyFrom: ReplyFrom | null }> {
    const house = async (reason: ReplyFromReason | null, cameTo: string | null) => {
      // The viewer's role only words the sentence (the composer's GET passes it).
      const identity = viewer
        ? await this.sender.resolve(restaurantId, userId, viewer)
        : await this.sender.resolve(restaurantId, userId);
      return { identity, replyFrom: reason ? { reason, address: identity.address, cameTo } : null };
    };
    if (!reply) return house(null, null);
    if (!reply.mailboxGrantId) return house("shared_mailbox", null);
    const pinned = await this.sender.forGrant(restaurantId, userId, reply.mailboxGrantId);
    // The house's Mudavym line is its one sender; there is nothing to choose.
    if (pinned.reason === "subdomain") return house(null, null);
    if (reply.fromHouseChoice) return house("asked", pinned.cameTo);
    if (pinned.identity) {
      return {
        identity: pinned.identity,
        replyFrom: { reason: pinned.reason, address: pinned.identity.address, cameTo: pinned.cameTo },
      };
    }
    return house(pinned.reason, pinned.cameTo);
  }

  /** The reply half of `pickSender`'s input for a letter about to be held or queued. */
  private replyOf(
    dto: QueueLetterDto,
    answered: { inbound: boolean; mailboxGrantId: string | null } | null,
  ): { mailboxGrantId: string | null; fromHouseChoice: boolean } | null {
    // A released staff request sends the letter that was asked for, from the
    // house's address, exactly as before.
    if (!answered || !answered.inbound || dto.requestId) return null;
    return { mailboxGrantId: answered.mailboxGrantId, fromHouseChoice: dto.fromHouseChoice === true };
  }

  /**
   * GET /communications/letters/sender?answers= (r111 mail-gap g1): the From
   * line the composer shows for a reply before anything is held. Reads only
   * the answered row's direction and reading mailbox, in this house; the
   * queue re-checks everything else.
   */
  async replySender(
    restaurantId: string,
    userId: string,
    answers: string,
    fromHouseChoice: boolean,
    viewer?: { role?: string | null },
  ): Promise<{ identity: HouseSenderIdentity; replyFrom: ReplyFrom | null }> {
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select("id, direction, mirrored_by_grant_id")
      .eq("id", answers)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    // A failed read is not "no letter" (ADR 0051): saying the house's address
    // here while the queue's own read pins the reading person's grant would
    // send from a mailbox the writer was never shown. The composer's sender
    // read fails instead, and Send waits for it.
    if (error) {
      throw new ServiceUnavailableException(`The letter this answers could not be read (${error.message}).`);
    }
    const row = data as Record<string, unknown> | null;
    if (!row || String(row.direction).toLowerCase() !== "inbound") {
      return this.pickSender(restaurantId, userId, null, viewer);
    }
    const grant = typeof row.mirrored_by_grant_id === "string" ? row.mirrored_by_grant_id : null;
    return this.pickSender(restaurantId, userId, { mailboxGrantId: grant || null, fromHouseChoice }, viewer);
  }

  /**
   * The stored sender of the newest inbound letter on a team or guest thread
   * that a person wrote (ADR 0396): automatic mail (auto-submitted, or from a
   * mailer-daemon or postmaster) never counts, in the same sense the Mail
   * list's SQL flags it. A thread with no thread key is the one letter. Null
   * when no such letter exists, or the newest one is not a team or guest's.
   */
  private async newestPersonWriter(
    restaurantId: string,
    answered: Record<string, any>,
  ): Promise<{ kind: "team" | "guest"; address: string; toAddresses: unknown } | null> {
    let rows: Record<string, any>[] = [answered];
    if (typeof answered.thread_key === "string" && answered.thread_key.trim()) {
      const { data, error } = await this.db.client
        .from("procurement_conversations")
        .select("id, restaurant_id, provider_id, kind, from_address, to_addresses, direction, email_headers")
        .eq("restaurant_id", restaurantId)
        .eq("thread_key", answered.thread_key)
        .eq("direction", "inbound")
        .order("received_at", { ascending: false })
        .limit(50);
      if (error) {
        throw new BadRequestException(
          `The thread this answers could not be read (${error.message}). Nothing was queued and nothing was sent.`,
        );
      }
      rows = ((data as Record<string, any>[] | null) ?? []).filter(
        (r) => r.restaurant_id === restaurantId,
      );
    }
    const newest = rows.find(
      (r) => String(r.direction).toLowerCase() === "inbound" && !isAutomaticLetter(r),
    );
    if (
      !newest ||
      newest.provider_id ||
      (newest.kind !== "team" && newest.kind !== "guest") ||
      typeof newest.from_address !== "string" ||
      !newest.from_address
    ) {
      return null;
    }
    return { kind: newest.kind, address: newest.from_address, toAddresses: newest.to_addresses ?? null };
  }

  private async vendorNameOf(restaurantId: string, providerId: string | null): Promise<string | null> {
    if (!providerId) return null;
    const { data, error } = await this.db.client
      .from("providers")
      .select("name")
      .eq("restaurant_id", restaurantId)
      .eq("id", providerId)
      .maybeSingle();
    if (error) {
      // Words only: the notice says "the vendor" instead. Logged, not hidden.
      this.logger.warn(`The vendor's name for a notice could not be read (${error.message}).`);
      return null;
    }
    return ((data as Record<string, unknown> | null)?.name as string | null) ?? null;
  }

  /** What is still inside its undo window for this house, newest first. */
  async queued(restaurantId: string) {
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select("id, provider_id, scheduled_send_at, email_headers, created_at")
      .eq("restaurant_id", restaurantId)
      .eq("status", LETTER_STATUS.QUEUED)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) {
      throw new BadRequestException(
        `What is queued could not be read (${error.message}).`,
      );
    }
    return (data ?? []).map((r) => {
      const row = r as unknown as Record<string, unknown>;
      const headers = (row.email_headers ?? {}) as Record<string, unknown>;
      return {
        id: String(row.id),
        providerId: String(row.provider_id),
        subject: (headers.subject as string | null) ?? null,
        to: (headers.to as string | null) ?? null,
        dispatchAt: (row.scheduled_send_at as string | null) ?? null,
        // A time on the house's clock (r110 g1), so the row can say "Leaves Mon 08:00".
        sendAtChosen: (headers.send_at_chosen as SendAtChosen | undefined) ?? null,
      };
    });
  }

  // ==========================================================================
  // Drafts — letters Mudavym wrote and nobody has sent (ADR 0230)
  // ==========================================================================

  /** One draft of this house, or a refusal that says why it is not one. */
  private async readDraft(
    restaurantId: string,
    id: string,
  ): Promise<{
    id: string;
    providerId: string;
    orderId: string | null;
    creditId: string | null;
    draftedBy: string | null;
  }> {
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select("id, status, provider_id, order_id, email_headers")
      .eq("id", id)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      throw new BadRequestException(
        `The draft could not be read (${error.message}). Nothing was queued and nothing was sent.`,
      );
    }
    if (!data) throw new NotFoundException("No such draft in this house.");
    const row = data as unknown as Record<string, unknown>;
    if (String(row.status) !== LETTER_STATUS.DRAFT) {
      throw new ConflictException(
        `That letter is "${String(row.status)}", not a draft, so it was not sent again. Nothing was queued.`,
      );
    }
    const headers = (row.email_headers ?? {}) as Record<string, unknown>;
    return {
      id: String(row.id),
      providerId: String(row.provider_id),
      orderId: (row.order_id as string | null) ?? null,
      creditId: (headers.credit_id as string | null) ?? null,
      draftedBy: (headers.drafted_by as string | null) ?? null,
    };
  }

  /** Every unsent draft of this house, newest first. */
  async drafts(restaurantId: string) {
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select(
        "id, provider_id, order_id, email_headers, message_text, created_at, providers!left(name)",
      )
      .eq("restaurant_id", restaurantId)
      .eq("status", LETTER_STATUS.DRAFT)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) {
      throw new BadRequestException(
        `The drafts could not be read (${error.message}).`,
      );
    }
    return (data ?? []).map((r) => {
      const row = r as unknown as Record<string, unknown>;
      const headers = (row.email_headers ?? {}) as Record<string, unknown>;
      const provider = row.providers as { name?: string } | null;
      return {
        id: String(row.id),
        providerId: String(row.provider_id),
        providerName: provider?.name ?? null,
        orderId: (row.order_id as string | null) ?? null,
        subject: (headers.subject as string | null) ?? null,
        to: (headers.to as string | null) ?? null,
        category: (headers.category as string | null) ?? null,
        creditId: (headers.credit_id as string | null) ?? null,
        body: String(row.message_text ?? ""),
        createdAt: (row.created_at as string | null) ?? null,
      };
    });
  }

  /**
   * Throw a draft away. The row stays, as HOUSE_CANCELLED — "we drafted this
   * and killed it" is part of the record with a vendor, the same as a queued
   * letter pulled back.
   */
  async discardDraft(params: {
    restaurantId: string;
    id: string;
  }): Promise<{ id: string; status: string; says: string }> {
    await this.readDraft(params.restaurantId, params.id);
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .update({ status: LETTER_STATUS.CANCELLED })
      .eq("id", params.id)
      .eq("restaurant_id", params.restaurantId)
      .eq("status", LETTER_STATUS.DRAFT)
      .select("id")
      .maybeSingle();
    if (error) {
      throw new BadRequestException(
        `The draft was NOT discarded (${error.message}). It is still a draft.`,
      );
    }
    if (!data) {
      throw new ConflictException(
        "That draft stopped being a draft before it could be discarded — it may have been sent. Mail in Communications says what happened to it.",
      );
    }
    return {
      id: params.id,
      status: LETTER_STATUS.CANCELLED,
      says: "Discarded. It was never sent, and the book keeps it as cancelled rather than deleting it.",
    };
  }

  /**
   * Draft the letter that asks a vendor for a delivery's invoice (r111 g2).
   * The caller has already checked the role (owner or manager) and that the
   * order is this house's and on the door's list; the facts come from that
   * list, never from the browser.
   *
   * It DRAFTS, like `draftForCredit`: the row is HOUSE_DRAFT, which no cron
   * reads, and it leaves only when a person sends it from Communications. An
   * unsent draft for the same order is returned instead of a second one.
   * Two calls racing past that check can both draft; neither is ever sent
   * on its own, and the second is visible in the drafts list to discard.
   */
  async draftInvoiceRequest(params: {
    restaurantId: string;
    userId: string;
    orderId: string;
    providerId: string | null;
    facts: InvoiceRequestFacts;
  }): Promise<CreditLetter> {
    const { restaurantId, orderId, providerId } = params;
    const userId = assertNamedActor(params.userId, "drafted");
    if (!providerId)
      return {
        state: "no_vendor",
        id: null,
        to: null,
        says: "This order names no vendor, so there is nobody to write to and no letter was drafted.",
      };

    const { data: drafts, error: draftsError } = await this.db.client
      .from("procurement_conversations")
      .select("id, email_headers")
      .eq("restaurant_id", restaurantId)
      .eq("order_id", orderId)
      .eq("status", LETTER_STATUS.DRAFT)
      .limit(1000);
    if (draftsError)
      throw new BadRequestException(
        `The drafts for this order could not be read (${draftsError.message}), so no letter was drafted.`,
      );
    const open = ((drafts ?? []) as Array<{ id: string; email_headers: Record<string, unknown> | null }>).find(
      (d) => d.email_headers?.invoice_request_order_id === orderId,
    );
    if (open)
      return {
        state: "existing",
        id: String(open.id),
        to: (open.email_headers?.to as string | null) ?? null,
        says: "This order already has a drafted invoice request that has not been sent. That draft is the one to open; no second one was made.",
      };

    let to: string | null = null;
    let bookRead = true;
    try {
      const book = await this.book(restaurantId);
      to = book.find((e) => e.providerId === providerId)?.email ?? null;
    } catch {
      bookRead = false;
    }

    const letter = composeInvoiceRequestLetter(params.facts);
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .insert({
        order_id: orderId,
        restaurant_id: restaurantId,
        provider_id: providerId,
        direction: "outbound",
        channel: "email",
        content: letter.body,
        message_text: letter.body,
        ai_generated: false,
        status: LETTER_STATUS.DRAFT,
        scheduled_send_at: null,
        outbound_email_type: "HOUSE_LETTER",
        email_headers: {
          subject: letter.subject,
          to,
          category: letter.category,
          invoice_request_order_id: orderId,
          drafted_by: userId,
        },
      })
      .select("id")
      .single();
    if (error || !data)
      throw new BadRequestException(
        `The letter was NOT drafted — it could not be saved (${error?.message ?? "no row returned"}).`,
      );
    const id = String((data as Record<string, unknown>).id);
    if (!to)
      return {
        state: "drafted_no_address",
        id,
        to: null,
        says: bookRead
          ? "Drafted, not sent. This vendor has no address in the house's book, so the letter cannot go until one is added to the vendor."
          : "Drafted, not sent. The vendor book could not be read, so the letter has no recipient yet; open it in Communications to choose one.",
      };
    return {
      state: "drafted",
      id,
      to,
      says: `Drafted to ${to}, not sent. It waits in Communications until someone here sends it.`,
    };
  }

  /**
   * Draft the letter that asks a vendor for a credit (founder, 2026-09-25,
   * round 5; ADR 0230). Called when a claim moves to `requested`.
   *
   * It DRAFTS. It never queues and never sends: the row is HOUSE_DRAFT, which
   * no cron reads, and it leaves only when a person sends it from the composer
   * through `queue()` — every refusal there (book, guardrails, sender, grant,
   * undo window) applies to it exactly as to a letter typed by hand.
   *
   * The honest outcomes, each its own state rather than one "failed":
   *   drafted             — a draft addressed to the vendor's booked address
   *   drafted_no_address  — a draft kept, but the vendor has no address in the
   *                         book (or the book could not be read), so it cannot
   *                         go until one is added
   *   no_vendor           — the claim names no vendor; there is nobody to write
   *                         to, and no row is written
   *   existing            — this claim already has an unsent draft; that one is
   *                         returned, so asking twice never makes two
   */
  async draftForCredit(params: {
    restaurantId: string;
    userId: string;
    creditId: string;
  }): Promise<CreditLetter> {
    const { restaurantId, creditId } = params;
    const userId = assertNamedActor(params.userId, "drafted");

    const { data: credit, error: creditError } = await this.db.client
      .from("procurement_credits")
      .select(
        "id, provider_id, order_id, document_id, reason, summary, claimed_amount, claimed_qty, currency, opened_at",
      )
      .eq("id", creditId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (creditError) {
      throw new BadRequestException(
        `The claim could not be read (${creditError.message}), so no letter was drafted.`,
      );
    }
    if (!credit) throw new NotFoundException("No such claim in this house.");
    const c = credit as unknown as Record<string, unknown>;

    const providerId = (c.provider_id as string | null) ?? null;
    if (!providerId) {
      return {
        state: "no_vendor",
        id: null,
        to: null,
        says: "This claim names no vendor, so there is nobody to write to and no letter was drafted. Ask the vendor yourself; the claim still records that it was asked for.",
      };
    }

    const existing = await this.lettersForCredits(restaurantId, [creditId]);
    const open = existing.byCredit[creditId]?.find(
      (l) => l.status === LETTER_STATUS.DRAFT,
    );
    if (open) {
      return {
        state: "existing",
        id: open.id,
        to: open.to,
        says: "This claim already has a drafted letter that has not been sent. That draft is the one to open — no second one was made.",
      };
    }

    const [vendor, order, invoice] = await Promise.all([
      this.db.client
        .from("providers")
        .select("name")
        .eq("id", providerId)
        .eq("restaurant_id", restaurantId)
        .maybeSingle(),
      c.order_id
        ? this.db.client
            .from("procurement_orders")
            .select("order_number")
            .eq("id", String(c.order_id))
            .eq("restaurant_id", restaurantId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      c.document_id
        ? this.db.client
            .from("procurement_documents")
            .select("doc_number")
            .eq("id", String(c.document_id))
            .eq("restaurant_id", restaurantId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    let to: string | null = null;
    let bookRead = true;
    try {
      const book = await this.book(restaurantId);
      to = book.find((e) => e.providerId === providerId)?.email ?? null;
    } catch {
      bookRead = false;
    }

    const letter = composeCreditLetter({
      reason: (c.reason as string | null) ?? null,
      summary: (c.summary as string | null) ?? null,
      claimedAmount: Number(c.claimed_amount ?? 0),
      currency: (c.currency as string | null) ?? null,
      claimedQty: c.claimed_qty == null ? null : Number(c.claimed_qty),
      openedAt: (c.opened_at as string | null) ?? null,
      vendorName:
        ((vendor.data as Record<string, unknown> | null)?.name as
          | string
          | null) ?? null,
      orderNumber:
        ((order.data as Record<string, unknown> | null)?.order_number as
          | string
          | null) ?? null,
      invoiceNumber:
        ((invoice.data as Record<string, unknown> | null)?.doc_number as
          | string
          | null) ?? null,
    });

    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .insert({
        order_id: (c.order_id as string | null) ?? null,
        restaurant_id: restaurantId,
        provider_id: providerId,
        direction: "outbound",
        channel: "email",
        content: letter.body,
        message_text: letter.body,
        ai_generated: false,
        status: LETTER_STATUS.DRAFT,
        scheduled_send_at: null,
        outbound_email_type: "HOUSE_LETTER",
        email_headers: {
          subject: letter.subject,
          to,
          category: letter.category,
          credit_id: creditId,
          drafted_by: userId,
        },
      })
      .select("id")
      .single();
    if (error || !data) {
      throw new BadRequestException(
        `The letter was NOT drafted — it could not be saved (${error?.message ?? "no row returned"}). The claim still records that it was asked for.`,
      );
    }
    const id = String((data as Record<string, unknown>).id);

    // ── close the TOCTOU race, after the fact (audit round 1, R5, low severity) ──
    // The "no open draft" check above and this insert are two round trips, so
    // two concurrent `→ requested` (or `request-letter`) calls on the same
    // claim can both pass the check and both insert — there is no unique
    // constraint on (restaurant, credit_id, DRAFT) to stop it. Rather than add
    // one (a migration, on a table many lanes touch, for a low-severity race),
    // this re-reads every open draft for the claim right after inserting and
    // keeps exactly one: the OLDEST by created_at (ties broken by id, so the
    // order is total and every racer agrees on the same winner without
    // coordinating). Every other one — including this call's own row, if it
    // lost — is cancelled immediately, before it is ever shown to anyone.
    // Double-SEND is a separate, already-closed door: `queue()`'s
    // status-guarded UPDATE only ever promotes one draft, whichever survives
    // here.
    const afterInsert = await this.lettersForCredits(restaurantId, [creditId]);
    const openAfterInsert = (afterInsert.byCredit[creditId] ?? []).filter(
      (l) => l.status === LETTER_STATUS.DRAFT,
    );
    if (openAfterInsert.length > 1) {
      const [canonical] = [...openAfterInsert].sort(
        (a, b) =>
          (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
          a.id.localeCompare(b.id),
      );
      for (const dup of openAfterInsert) {
        if (dup.id === canonical.id) continue;
        await this.db.client
          .from("procurement_conversations")
          .update({ status: LETTER_STATUS.CANCELLED })
          .eq("id", dup.id)
          .eq("restaurant_id", restaurantId)
          .eq("status", LETTER_STATUS.DRAFT);
      }
      if (canonical.id !== id) {
        return {
          state: "existing",
          id: canonical.id,
          to: canonical.to,
          says: "This claim already has a drafted letter that has not been sent (a concurrent request drafted it first). That draft is the one to open — no second one was kept.",
        };
      }
    }

    if (!to) {
      return {
        state: "drafted_no_address",
        id,
        to: null,
        says: bookRead
          ? "Drafted, not sent. This vendor has no address in the house's book, so the letter cannot go until one is added to the vendor."
          : "Drafted, not sent. The vendor book could not be read, so the letter has no recipient yet — open it in Communications to choose one.",
      };
    }
    return {
      state: "drafted",
      id,
      to,
      says: `Drafted to ${to}, not sent. It waits in Communications until someone here sends it.`,
    };
  }

  /**
   * The house letters that belong to each claim, newest first — the credit's
   * link to its draft, and what became of it after. A failed read throws: a
   * claim shown with no letter because the read failed would say "nothing was
   * drafted" about a draft that exists.
   *
   * `capped` (PR #476 audit round 1, R4): the read stops at 500 rows across
   * the WHOLE batch of `creditIds`, not per claim, and the window is not
   * registered anywhere else. Once a house's letters for these claims exceed
   * it, the oldest ones fall out of `data`, and a claim whose only letter fell
   * out would otherwise get `[]` here — indistinguishable from a claim that
   * was never asked for. The caller (`credits.controller.ts`) reads `capped`
   * and renders a claim ABSENT from `byCredit` as unknown, never as none,
   * whenever this is true; a claim present in `byCredit` is unaffected — its
   * letter survived the window, so it is known regardless. Registered as
   * `RECEIPTS_SERVER_WINDOWS.CREDIT_LETTERS` in `useReceiptsNextData.ts`, so
   * `scripts/check_windowed_figures.py` proves the 500 below still matches.
   */
  async lettersForCredits(
    restaurantId: string,
    creditIds: string[],
  ): Promise<{ byCredit: Record<string, CreditLetterRef[]>; capped: boolean }> {
    const byCredit: Record<string, CreditLetterRef[]> = {};
    if (creditIds.length === 0) return { byCredit, capped: false };
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select("id, status, email_headers, sent_at, created_at")
      .eq("restaurant_id", restaurantId)
      .eq("outbound_email_type", "HOUSE_LETTER")
      .in("email_headers->>credit_id", creditIds)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      throw new BadRequestException(
        `The claims' letters could not be read (${error.message}).`,
      );
    }
    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    for (const r of rows) {
      const headers = (r.email_headers ?? {}) as Record<string, unknown>;
      const creditId = headers.credit_id as string | undefined;
      if (!creditId) continue;
      (byCredit[creditId] ??= []).push({
        id: String(r.id),
        status: String(r.status ?? ""),
        to: (headers.to as string | null) ?? null,
        sentAt: (r.sent_at as string | null) ?? null,
        createdAt: (r.created_at as string | null) ?? null,
      });
    }
    return { byCredit, capped: rows.length >= 500 };
  }

  // ==========================================================================
  // Templates — house-owned, per vendor purpose
  // ==========================================================================

  async listTemplates(restaurantId: string) {
    const { data, error } = await this.db.client
      .from("communication_templates")
      .select(
        "id, name, subject, body, category, merge_fields, updated_by, last_used_at, updated_at, is_active",
      )
      .eq("restaurant_id", restaurantId)
      .eq("type", LETTER_TEMPLATE_TYPE)
      .order("updated_at", { ascending: false });

    if (error) {
      throw new BadRequestException(
        `The house's letter templates could not be read (${error.message}).`,
      );
    }

    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    const editorIds = Array.from(
      new Set(
        rows
          .map((r) => r.updated_by)
          .filter(Boolean)
          .map(String),
      ),
    );
    const names = new Map<string, string>();
    // A failed lookup here is NOT "these templates have no author": the rows
    // carry `updated_by`, and rendering them as unauthored would state that the
    // column was null when it was the join that failed. supabase-js resolves
    // with { data, error } rather than throwing, so a discarded `error` makes
    // the two indistinguishable. Logged and left as an empty map — every id
    // then renders through the same "unknown" path the pre-migration rows use.
    if (editorIds.length > 0) {
      const { data: people, error: peopleError } = await this.db.client
        .from("users")
        .select("user_id, name")
        .in("user_id", editorIds);
      if (peopleError) {
        this.logger.error(
          `letter templates: who last edited them could not be read (${peopleError.message}); every author renders as unknown.`,
        );
      }
      for (const p of (people ?? []) as unknown as Record<string, unknown>[]) {
        if (p.name) names.set(String(p.user_id), String(p.name));
      }
    }

    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ""),
      subject: (r.subject as string | null) ?? null,
      body: String(r.body ?? ""),
      category: (r.category as string | null) ?? null,
      mergeFields: (r.merge_fields as unknown[] | null) ?? null,
      // NULL is unknown, never "nobody": rows written before migration
      // 20260904150000 have no author recorded and never will.
      lastEditedBy: r.updated_by
        ? (names.get(String(r.updated_by)) ?? null)
        : null,
      lastEditedAt: (r.updated_at as string | null) ?? null,
      lastUsedAt: (r.last_used_at as string | null) ?? null,
    }));
  }

  async upsertTemplate(params: {
    restaurantId: string;
    userId: string;
    dto: UpsertLetterTemplateDto;
  }) {
    const { restaurantId, dto } = params;
    // An absent key is not written at all, so an edit naming no editor would
    // leave the PREVIOUS editor's name on the template, not a blank.
    const userId = assertNamedActor(params.userId, "saved");
    if (!(LETTER_CATEGORIES as readonly string[]).includes(dto.category)) {
      throw new UnprocessableEntityException(
        `"${dto.category}" is not one of the house's letter purposes (${LETTER_CATEGORIES.join(", ")}). A staff broadcast is deliberately not one of them: the composer writes to the vendor book, and crew messages stay on /team.`,
      );
    }

    const payload = {
      restaurant_id: restaurantId,
      name: dto.name,
      subject: dto.subject ?? null,
      body: dto.body,
      type: LETTER_TEMPLATE_TYPE,
      category: dto.category,
      merge_fields: mergeFieldsIn(dto.body, dto.subject ?? ""),
      updated_by: userId,
      updated_at: new Date().toISOString(),
    };

    const query = dto.id
      ? this.db.client
          .from("communication_templates")
          .update(payload)
          .eq("id", dto.id)
          .eq("restaurant_id", restaurantId)
          .select("id")
          .maybeSingle()
      : this.db.client
          .from("communication_templates")
          .insert(payload)
          .select("id")
          .single();

    const { data, error } = await query;
    if (error || !data) {
      throw new BadRequestException(
        `The template was NOT saved (${error?.message ?? "no row returned"}). Nothing was stored.`,
      );
    }
    return { id: String((data as Record<string, unknown>).id), saved: true };
  }

  // ==========================================================================
  // A signature per sending address (r110 g3)
  // ==========================================================================

  /** The address, lower case, when this house sends from it; else 404 in words. */
  private async ownSendingAddress(restaurantId: string, userId: string, address: string): Promise<string> {
    const want = (address ?? "").trim().toLowerCase();
    let ours: Set<string>;
    try {
      ours = await this.sender.sendsFrom(restaurantId, userId);
    } catch (err) {
      throw new BadRequestException(`${err instanceof Error ? err.message : String(err)} Nothing was read or saved.`);
    }
    if (!want || !ours.has(want)) {
      throw new NotFoundException(`This house does not send from ${want || "that address"}, so it has no signature there.`);
    }
    return want;
  }

  private async readSignatureRow(restaurantId: string, name: string) {
    const { data, error } = await this.db.client
      .from("communication_templates")
      .select("id, body, updated_at")
      .eq("restaurant_id", restaurantId)
      .eq("type", MAIL_SIGNATURE_TYPE)
      .eq("name", name)
      .maybeSingle();
    if (error) throw new BadRequestException(`The signature could not be read (${error.message}).`);
    return data as { id: string; body: string; updated_at: string | null } | null;
  }

  /** GET /communications/letters/signature?address= (owner or manager). */
  async signature(restaurantId: string, userId: string, address: string) {
    const name = await this.ownSendingAddress(restaurantId, userId, address);
    const row = await this.readSignatureRow(restaurantId, name);
    return { address: name, body: row?.body ?? null, updatedAt: row?.updated_at ?? null };
  }

  /**
   * PUT /communications/letters/signature (owner or manager). One row per
   * house and address: read, then update or insert; an insert that loses a
   * race to the unique index updates the winner. An empty body clears it.
   * Answers with the row as stored, read back.
   */
  async saveSignature(params: { restaurantId: string; userId: string; address: string; body: string }) {
    const { restaurantId } = params;
    const userId = assertNamedActor(params.userId, "saved");
    const name = await this.ownSendingAddress(restaurantId, userId, params.address);
    // trimEnd strips exactly `\s`; `/\s+$/` retried from every space of a run
    // and took time quadratic in the body (CodeQL js/polynomial-redos, B5).
    const body = (params.body ?? "").trimEnd();
    if (body.length > MAIL_SIGNATURE_MAX) {
      throw new BadRequestException(`A signature is at most ${MAIL_SIGNATURE_MAX} characters. Nothing was saved.`);
    }
    const table = () => this.db.client.from("communication_templates");
    let row = await this.readSignatureRow(restaurantId, name);
    if (!body) {
      if (row) {
        const { error } = await table().delete().eq("id", row.id).eq("restaurant_id", restaurantId);
        if (error) throw new BadRequestException(`The signature was NOT cleared (${error.message}).`);
      }
      return { address: name, body: null, updatedAt: null, saved: true };
    }
    const payload = { body, updated_by: userId, updated_at: new Date().toISOString() };
    if (!row) {
      const { error } = await table().insert({ restaurant_id: restaurantId, type: MAIL_SIGNATURE_TYPE, name, subject: null, ...payload });
      if (error && error.code !== "23505") throw new BadRequestException(`The signature was NOT saved (${error.message}).`);
      if (error) row = await this.readSignatureRow(restaurantId, name);
    }
    if (row) {
      const { error } = await table().update(payload).eq("id", row.id).eq("restaurant_id", restaurantId);
      if (error) throw new BadRequestException(`The signature was NOT saved (${error.message}).`);
    }
    const stored = await this.readSignatureRow(restaurantId, name);
    return { address: name, body: stored?.body ?? null, updatedAt: stored?.updated_at ?? null, saved: true };
  }

  private async stampTemplateUse(restaurantId: string, templateId: string) {
    const { error } = await this.db.client
      .from("communication_templates")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", templateId)
      .eq("restaurant_id", restaurantId);
    // Not fatal, and not silent: the letter is queued either way, and the
    // library will say "unknown" rather than a wrong date.
    if (error) {
      this.logger.warn(
        `letter queued but template ${templateId} last-used not stamped: ${error.message}`,
      );
    }
  }

  // ==========================================================================
  // Dispatch
  // ==========================================================================

  /**
   * Send everything whose window has closed.
   *
   * Called by the letters cron. It sends through the HOUSE's grant, never
   * through `GmailService` — that service holds the deployment's own refresh
   * token and one shared sender address, which is the thing this build retires.
   *
   * A send that fails is recorded as failed, in words. It is never left as
   * QUEUED (the next run would try again forever and the page would show a
   * letter perpetually about to leave) and never marked SENT.
   *
   * A queue that cannot be READ throws. It does not return the zero-shape:
   * `{ considered: 0, sent: 0, ... }` is what a quiet minute looks like, and a
   * database outage that reported it would read as "nothing was due" for as
   * long as the outage lasted, on the one surface (`lastRun`) that exists to
   * say whether letters can still leave. ADR 0161.
   */
  async dispatchDue(nowMs = Date.now()): Promise<{
    considered: number;
    sent: number;
    failed: number;
    skipped: number;
    /** Staff requests put back to waiting because their letter was not sent. */
    rewaited: number;
  }> {
    // A re-wait that did not land on an earlier run is retried first, so
    // `released` never stands on an unsent letter for longer than one run
    // (founder, 2026-09-22: "Back to waiting").
    let rewaited = await this.rewaitRequestsOfFailedLetters();

    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select(
        "id, restaurant_id, provider_id, email_headers, message_text, scheduled_send_at",
      )
      .eq("status", LETTER_STATUS.QUEUED)
      .lte("scheduled_send_at", new Date(nowMs).toISOString())
      .limit(50);

    if (error) {
      // The cron logs this and records it as `lastRun().error`.
      throw new Error(
        `letter dispatch could not read the queue: ${error.message}`,
      );
    }

    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    let sent = 0;
    let failed = 0;
    let skipped = 0;

    for (const row of rows) {
      const id = String(row.id);
      const restaurantId = String(row.restaurant_id);
      const headers = (row.email_headers ?? {}) as Record<string, unknown>;
      const to = (headers.to as string | null) ?? null;
      const subject = (headers.subject as string | null) ?? "";
      const writer = (headers.written_by as string | null) ?? "";

      // Claim the row first. Two dispatchers must never both send it.
      const { data: claimed, error: claimError } = await this.db.client
        .from("procurement_conversations")
        .update({ status: "SENDING" })
        .eq("id", id)
        .eq("status", LETTER_STATUS.QUEUED)
        .select("id");
      if (claimError || !claimed || (claimed as unknown[]).length === 0) {
        skipped += 1;
        continue;
      }

      // Set the moment the provider accepted the letter. After that, nothing
      // here may call it failed or put its request back to waiting: that would
      // let a manager release the same letter again.
      let leftTheHouse = false;
      try {
        // A letter set for a time on the house's clock (r110 g1) can wait
        // days: the writer may have left the house since. Their standing is
        // read again now, and a writer who can no longer send sends nothing.
        if (headers.send_at_chosen) await this.writerMayStillSend(restaurantId, writer);
        // A letter pinned at queue time leaves through that grant or not at
        // all (QA round 26, #973). Only a letter queued before pins existed
        // still follows the house's rule as it stands now.
        const pin =
          typeof headers.sender_connection_id === "string" && headers.sender_connection_id
            ? headers.sender_connection_id
            : null;
        const identity = pin
          ? {
              sendable: true,
              words: "",
              ...(await this.sender.pinned(
                restaurantId,
                pin,
                typeof headers.sender_address === "string" ? headers.sender_address : null,
              )),
            }
          : await this.sender.resolve(restaurantId, writer);
        // Each failure in its own words: the reason is now shown to the
        // manager and to the person who asked (founder, 2026-09-22).
        if (!identity.sendable) throw new Error(identity.words || "the house's mailbox cannot send");
        if (!identity.grant) throw new Error("the house's mailbox holds no grant to send with");
        if (!to) throw new Error("the queued letter has no recipient recorded");
        // g6b step 2 (DD-r107-11): the files are re-read and re-hashed here,
        // after the claim and before the token; any difference refuses the
        // whole letter (the catch below records it as failed, in words).
        // Unwired (unit wiring only; CommunicationsModule always provides it),
        // a letter that sealed files is refused rather than sent without them.
        if (!this.files && headers.files !== undefined) {
          throw new Error("its files could not be checked (not wired into the dispatcher), so nothing of it was sent");
        }
        const attachments = this.files ? await this.files.releaseFiles(restaurantId, id, headers.files) : checkedFromSeal([]);
        const token = await this.oauth.getAccessToken(
          identity.grant.personUserId,
          restaurantId,
          identity.grant.integrationId as IntegrationId,
        );
        // Our own Message-ID, stored on the row, so a delivery notice about
        // this letter finds it (r109 mail-gap g1), as order letters do
        // (procurement.service.ts mintRfc822MessageId).
        const rfc822MessageId = `<mudavym-${randomUUID()}@wineops.ai>`;
        const messageId = await sendThroughGrant({
          token,
          messageId: rfc822MessageId,
          from: identity.address ?? identity.grant.accountEmail ?? "",
          to,
          // The people the writer copied, as the seal held them (r112 g1).
          ...(ccOf(headers.cc).length ? { cc: ccOf(headers.cc) } : {}),
          subject,
          text: String(row.message_text ?? ""),
          // A reply from Mail carries the letter it answers (queue, step 2b).
          ...(typeof headers.in_reply_to === "string" && headers.in_reply_to
            ? { inReplyTo: headers.in_reply_to }
            : {}),
          ...(typeof headers.references === "string" && headers.references
            ? { references: headers.references }
            : {}),
          ...(attachments.length ? { attachments } : {}),
        });
        leftTheHouse = true;
        const { error: sentWriteError } = await this.db.client
          .from("procurement_conversations")
          .update({
            status: LETTER_STATUS.SENT,
            sent_at: new Date().toISOString(),
            delivery_status: "sent",
            gmail_message_id: messageId,
            message_id: rfc822MessageId,
            scheduled_send_at: null,
          })
          .eq("id", id);
        if (sentWriteError) {
          this.logger.error(`house letter ${id} was SENT, but the book could not record it (${sentWriteError.message}).`);
        }
        sent += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (leftTheHouse) {
          // The provider took it: the letter is sent, whatever failed after.
          this.logger.error(`house letter ${id} was sent, but recording it failed: ${message}`);
          sent += 1;
          continue;
        }
        const { error: failWriteError } = await this.db.client
          .from("procurement_conversations")
          .update({
            status: LETTER_STATUS.FAILED,
            delivery_status: "failed",
            scheduled_send_at: null,
            constraint_flags: { house_letter_failure: message },
          })
          .eq("id", id);
        if (failWriteError) {
          this.logger.error(`house letter ${id} was not sent, and the book could not record the failure (${failWriteError.message}).`);
        }
        this.logger.error(`house letter ${id} was not sent: ${message}`);
        failed += 1;
        // BACK TO WAITING (founder, 2026-09-22, verbatim pick: "Back to
        // waiting (Recommended)"): the staff request this letter was
        // released from goes back to the managers' queue, with the reason
        // shown to the manager and the person who asked.
        if (await this.rewaitAfterFailedSend(restaurantId, id, headers, (row.provider_id as string | null) ?? null, message)) {
          rewaited += 1;
        }
      }
    }

    return { considered: rows.length, sent, failed, skipped, rewaited };
  }

  /** Throws, in words, when the writer of a letter set for later can no longer send. */
  private async writerMayStillSend(restaurantId: string, writer: string): Promise<void> {
    if (!this.authority) {
      throw new Error(
        "the writer's standing could not be checked (not wired into the dispatcher), so a letter set for a chosen time did not leave; nothing was sent",
      );
    }
    try {
      await this.authority.assertMaySend(writer, restaurantId, "send this letter", { canAsk: false });
    } catch (err) {
      if (err instanceof ForbiddenException) {
        throw new Error(
          "the person who wrote it can no longer send for this house, so it did not leave at the time chosen; nothing was sent",
        );
      }
      throw new Error(
        `the writer's standing could not be read (${err instanceof Error ? err.message : String(err)}), so it did not leave at the time chosen; nothing was sent`,
      );
    }
  }

  /**
   * Put the staff request a failed letter was released from back to waiting.
   * Found by the request id the letter carries (stamped at release) or by the
   * letter's own id. Never throws: the letter is already recorded as failed;
   * a re-wait that could not land is logged, and the next run retries it
   * (`rewaitRequestsOfFailedLetters`).
   */
  private async rewaitAfterFailedSend(
    restaurantId: string,
    letterId: string,
    headers: Record<string, unknown>,
    providerId: string | null,
    reason: string,
  ): Promise<boolean> {
    if (!this.requests) return false;
    const stampedRequestId =
      typeof headers.request_id === "string" && headers.request_id.trim() ? headers.request_id.trim() : null;
    try {
      const vendorName = await this.vendorNameOf(restaurantId, providerId);
      const back = await this.requests.rewaitAfterFailedSend({
        restaurantId,
        conversationId: letterId,
        requestId: stampedRequestId,
        reason,
        vendorName,
      });
      if (!back && stampedRequestId) {
        this.logger.error(
          `house letter ${letterId} was not sent, and its staff request ${stampedRequestId} no longer reads as released by it, so it was not put back to waiting.`,
        );
      }
      return back != null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`house letter ${letterId} was not sent, and its staff request was not put back to waiting: ${message}`);
      return false;
    }
  }

  /**
   * The retry: released requests whose linked letter reads FAILED go back to
   * waiting. Never throws; a failed read is logged and retried next run.
   */
  private async rewaitRequestsOfFailedLetters(): Promise<number> {
    if (!this.requests) return 0;
    let stuck: Array<{ row: { id: string; restaurant_id: string; conversation_id: string | null; provider_id: string | null }; reason: string }>;
    try {
      stuck = await this.requests.releasedOnFailedLetters();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`letter dispatch could not read which released requests have a failed letter: ${message}`);
      return 0;
    }
    let n = 0;
    for (const { row, reason } of stuck) {
      if (!row.conversation_id) continue;
      if (
        await this.rewaitAfterFailedSend(
          row.restaurant_id,
          row.conversation_id,
          { request_id: row.id },
          row.provider_id,
          reason,
        )
      ) {
        n += 1;
      }
    }
    return n;
  }

  // ==========================================================================
  // helpers
  // ==========================================================================

  /**
   * How many outbound messages this order has already had — the round count
   * the composer's guardrail and `round_count` read.
   *
   * A `HOUSE_DRAFT` nobody has decided has not reached the vendor, and a
   * `HOUSE_CANCELLED` one never will (PR #476 audit round 1, R2): before this
   * fix, discarding a draft still left it counted, so the composer told a
   * human "this is message 4 on this order" about a conversation that had
   * only had three. Both statuses are excluded here; every other status this
   * table holds — `HOUSE_QUEUED`, `SENT`, `HOUSE_FAILED`, and every AI-path
   * value outside the `LETTER_STATUS` enum — is a round that did, or at least
   * tried to, leave, and still counts.
   */
  private async countOutboundOnOrder(orderId: string): Promise<number> {
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select("id, status")
      .eq("order_id", orderId)
      .eq("direction", "outbound");
    if (error) return 0;
    return (data ?? []).filter((r) => {
      const status = String((r as Record<string, unknown>).status ?? "");
      return (
        status !== LETTER_STATUS.DRAFT && status !== LETTER_STATUS.CANCELLED
      );
    }).length;
  }

  /**
   * Re-read every sentence the client says it inserted.
   *
   * The provenance chip is only worth the row it is written from. A sentence
   * the client made up, or one whose row has since been retracted (the
   * generator-version rule, `getStored()` in `insight-generator.service.ts`), is
   * dropped here rather than recorded as if the engine had said it — and the
   * caller is told how many survived.
   */
  private async verifyInsertions(
    restaurantId: string,
    claimed: InsertedInsightDto[],
  ): Promise<Record<string, unknown>[]> {
    if (claimed.length === 0) return [];
    const keys = Array.from(new Set(claimed.map((c) => c.candidateKey)));
    const { data, error } = await this.db.client
      .from("analytics_insights")
      .select(
        "candidate_key, category, sentence, period_start, period_end, computed_at",
      )
      .eq("restaurant_id", restaurantId)
      .in("candidate_key", keys);

    if (error) {
      this.logger.warn(
        `insight provenance could not be re-read (${error.message}) — the letter is queued with NO recorded provenance rather than with an unverified one.`,
      );
      return [];
    }

    const byKey = new Map<string, Record<string, unknown>>();
    for (const r of (data ?? []) as unknown as Record<string, unknown>[]) {
      byKey.set(String(r.candidate_key), r);
    }

    const out: Record<string, unknown>[] = [];
    for (const c of claimed) {
      const row = byKey.get(c.candidateKey);
      if (!row) continue;
      if (String(row.sentence ?? "").trim() !== c.sentence.trim()) continue;
      out.push({
        candidate_key: c.candidateKey,
        category: row.category ?? null,
        sentence: row.sentence,
        period_start: row.period_start ?? null,
        period_end: row.period_end ?? null,
        computed_at: row.computed_at ?? null,
      });
    }
    return out;
  }
}

// Case- and whitespace-insensitive address comparison; one rule with "also write to" (r112 g1).
export { sameAddress };

/** A queued letter's stored Cc (r112 g1): strings only, anything else is no one. */
function ccOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((a): a is string => typeof a === "string" && a.trim() !== "") : [];
}

/** The merge fields a template body actually declares, in order of appearance. */
export function mergeFieldsIn(
  body: string,
  subject: string,
): { key: string }[] {
  const seen = new Set<string>();
  const out: { key: string }[] = [];
  // Linear for the same reason as UNRESOLVED_TOKEN_RE; the surrounding
  // whitespace the old pattern stripped is stripped below instead.
  const re = /\{\{([^{}]+)\}\}/g;
  for (const source of [subject, body]) {
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(source)) !== null) {
      const key = m[1].trim();
      if (!key) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key });
    }
  }
  return out;
}

/**
 * Send one letter through the granting account's own Gmail mailbox.
 *
 * Deliberately NOT `GmailService`: that service is built on the deployment's
 * `GMAIL_CLIENT_ID`/`GMAIL_REFRESH_TOKEN` and one shared `senderEmail`
 * (gmail.service.ts:74-80), so every letter it sends leaves from the address
 * shared with every other house. A bearer token from the house's own grant is
 * the whole point.
 *
 * `to` stays a single string for the composer's own caller (`dispatchDue`,
 * above); `cc`/`bcc`/`replyTo`/`threadId`/`inReplyTo`/`references` are new
 * (ADR 0149 #19's person door, relay-email.service.ts) and all optional, so
 * the composer's call is unchanged.
 *
 * NO HEADER VALUE CAN START A NEW HEADER. This function has no DTO in front
 * of it the way `GmailService.createMimeMessage` has (`SINGLE_HEADER_LINE`,
 * communication.dto.ts): a letter's `subject` comes from
 * `email_headers.subject` on a queued row, and `to`/`cc`/`bcc`/`replyTo`/
 * `inReplyTo`/`references` reach it from the relay's person door. A subject
 * of `"hi\r\nBcc: someone@elsewhere"` once added a header nothing here checked
 * (found 2026-09-17, adversarial review of the relay lane). Every header now
 * goes through mime-headers.ts (ADR 0172), the same encoder GmailService
 * uses: free text collapses CR/LF and is RFC 2047 encoded, an address with a
 * control character inside it is REFUSED (throws `MimeHeaderError` before any
 * fetch, so nothing is sent), and the threading values are rebuilt from their
 * `<msg-id>` tokens. The relay lane's own CR/LF stripper was retired for it
 * when main's encoder landed (2026-09-21), so there is one rule, not two.
 *
 * Exported so the spec can prove the request shape without a network.
 */
export async function sendThroughGrant(params: {
  token: string;
  from: string;
  to: string | string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  replyTo?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  /** Our own Message-ID (r109 g1), so a delivery notice can name the letter. */
  messageId?: string;
  /** g6a: files that passed `assertMayAttach` (role, at most 3, 5 MB together). */
  attachments?: CheckedAttachments;
  fetchImpl?: typeof fetch;
}): Promise<string | null> {
  // `From` is emitted only when we actually know the address. The `gmail_send`
  // grant asks for the send scope and nothing else, so it carries no
  // `openid`/`email` and no address was ever read for it — and `From: ` with
  // nothing after it is a malformed header, which Gmail either rejects or
  // silently repairs. Omitting it lets Gmail stamp the authenticated mailbox,
  // which is the true answer and the one we could not have written ourselves.
  //
  // Headers go through mime-headers.ts (ADR 0172): a Turkish subject is RFC
  // 2047 encoded rather than sent as raw bytes, a line break in the subject
  // cannot start a new header, and the body is base64 under its UTF-8 charset.
  // The person door's cc/bcc/reply-to and threading go through the same
  // encoder (see the doc comment above); a threading value with no usable
  // <msg-id> writes no header, and the reply is still sent.
  const letter = params.attachments?.length
    ? plainLetterWithFiles(params.text, params.attachments)
    : null;
  // The header block is built by the one builder "See it as it leaves" also calls (r109 mail-gap g6).
  const mime = [
    ...buildLetterHeaders(params),
    "MIME-Version: 1.0",
    ...(letter
      ? [letter.contentTypeHeader, "", letter.body]
      : [
          'Content-Type: text/plain; charset="UTF-8"',
          "Content-Transfer-Encoding: base64",
          "",
          base64Body(params.text),
        ]),
  ].join("\r\n");

  const doFetch = params.fetchImpl ?? fetch;
  const response = await doFetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        raw: Buffer.from(mime).toString("base64url"),
        ...(params.threadId ? { threadId: params.threadId } : {}),
      }),
    },
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    // The one failure worth naming precisely: the grant exists but does not
    // permit sending. Widening the scope silently is the thing ADR 0118 refuses.
    if (response.status === 403) {
      throw new Error(
        `Google refused the send (403). The connected account's grant does not include ${"https://www.googleapis.com/auth/gmail.send"}; that consent has to be asked for by name, not added behind the account holder's back. ${detail.slice(0, 300)}`,
      );
    }
    throw new Error(
      `Google refused the send (${response.status}). ${detail.slice(0, 300)}`,
    );
  }

  const payload = (await response.json().catch(() => null)) as {
    id?: string;
  } | null;
  return payload?.id ?? null;
}
