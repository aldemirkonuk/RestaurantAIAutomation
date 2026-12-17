import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DatabaseService } from "../database/database.service";
import { signerSpeaksFor } from "../common/orchestrator/email-triage";
import { readHouseZone, type HouseZone } from "../common/house-day";
import type {
  MailAttachment,
  MailAttachmentLink,
  MailPersonFiles,
  MailFileFate,
  MailFiledFromHeld,
  MailDelivery,
  MailMessage,
  MailNoReplyAnswer,
  MailNotNow,
  MailNotNowAnswer,
  MailOrderRef,
  MailPeoplePage,
  MailPersonCard,
  MailPersonKind,
  MailPersonRef,
  MailPersonRow,
  MailSeenAnswer,
  MailSummary,
  MailThreadNote,
  MailThreadPage,
  MailSeenBy,
  MailThreadRow,
  MailThreadsPage,
} from "./mail.types";
import { MAIL_FILE_STATES } from "./mail.types";
import { isNotNowChoice, needsHouseClock, notNowUntil } from "./mail.not-now";
import { readPersonFiles } from "./mail.person-files";
import { alsoToCandidates, houseOwnAddresses } from "../communications/letters/also-to";
import { houseMembersInRoles, OWNER_AND_MANAGER } from "../common/tenant/live-membership";
import {
  dropReminder,
  myReminders,
  REMIND_NOT_YOURS,
  REMIND_READ_FAILED,
  type SilentReminder,
} from "./mail.reminders";

/**
 * The server read model behind the /communications Mail tab (founder /goal
 * 2026-11-07). Every read is the caller's house only, and every figure is
 * counted in SQL (migration the_mail_list_is_read_by_person): nothing here
 * aggregates a capped read in JS.
 *
 * Role: the controller carries no @Roles — every signed-in member of the house
 * may read the vendor mail list (draft ADR 0357 answer 3, PR #747: staff read vendor threads,
 * read-only). What differs by role is enforced HERE: anyone who is not the
 * house's owner or manager — including a token with no role at all — gets the
 * withheld view, in which HOUSE_DRAFT / HOUSE_CANCELLED credit-claim letters do
 * not exist (ADR 0167, ADR 0230; the same rule as ConversationsService).
 *
 * Failure: a failed read is a 503 in words, never an empty 200 — an empty mail
 * list must only ever mean there is no mail (ADR 0020, ADR 0051).
 */

import {
  BAD_CURSOR,
  MAIL_THREAD_PAGE,
  PERSON_KEY_RE,
  READ_FAILED,
  UUID_RE,
  WITHHOLD_HOUSE_CANCELLED,
  WITHHOLD_HOUSE_DRAFT,
  clampMailLimit,
  decodeMailCursor,
  encodeMailCursor,
  mailChannelsOf,
  mailDirectionOf as direction,
  mailDoorOf,
  mailKindFilterOf,
  mailKindOf,
  mailSearchOf,
  mailSeenThroughOf,
  newToYou,
  seenKeyOf,
  otherPersonOf,
  fromDisplayName,
  otherPersonRef,
  personRef,
  stripSubjectLine,
  withholdsHouseLetters,
} from "./mail.read-rules";
import {
  NOTE_NOT_YOURS_TO_WRITE,
  deleteThreadNote,
  notePersonKeyOf,
  readThreadNotes,
  vendorName,
  writeThreadNote,
} from "./mail.thread-notes";
import { refileGuestAsVendor, type RefileResult } from "./mail.refile";
import { readPersonCard } from "./mail.person";
import {
  markPeopleNoReply,
  unmarkPeopleNoReply,
  type MailPeopleNoReplyAnswer,
  type MailPeopleUndoAnswer,
} from "./mail.people-no-reply";
import { beatWriting, writersNow, type MailWritersAnswer } from "./mail.writing";

function emptyThread(key: string): MailThreadPage {
  return {
    key,
    subject: null,
    person: null,
    order: null,
    messages: [],
    before: null,
    waiting: false,
    attachmentsRead: true,
    heldMarksRead: true,
    notNow: null,
    notes: [],
    notesRead: true,
  };
}

/** A thread row's "Not now" words: put off until, or back and still waiting. */
function notNowOfRow(z: MailNotNow | undefined, waiting: boolean) {
  return {
    notNowUntil: z?.state === "on" ? z.until : null,
    backFromNotNow: z?.state === "back" && waiting,
  };
}

/** The private bucket the bridge stores a letter's files in (persistAttachments). */
const ATTACHMENT_BUCKET = "vendor-attachments";
/** A link to a file works this long: enough to open it, too short to pass around. */
export const ATTACHMENT_LINK_SECONDS = 300;
export const ATTACHMENT_NOT_FOUND = "That file is not in this house's mail.";
export const ATTACHMENT_LINK_FAILED =
  "The file could not be opened just now. Nothing was changed; try again in a moment.";

/** Said to anyone who is not the house's owner or manager. */
export const NO_REPLY_NOT_YOURS =
  "Only the house's owner or a manager can say a letter needs no reply.";
export const NO_REPLY_NOT_FOUND = "That letter is not in this house's mail.";
/** "Not now" (r110 mail): said in the house's words. */
export const NOT_NOW_NOT_YOURS =
  "Only the house's owner or a manager can put a letter off with Not now.";
export const NOT_NOW_NOT_FOUND = "That thread is not in this house's mail.";
export const NOT_NOW_BAD_CHOICE =
  "Choose when it comes back: in 3 hours, tomorrow at 09:00 or Monday at 09:00.";
export const NOT_NOW_NO_CLOCK =
  "This house's time zone isn't set, so 09:00 has no house clock to come back on. Choose \"In 3 hours\", or an owner or manager can set the zone in Settings, under Time zone.";
export const NOT_NOW_FAILED =
  "Not now could not be saved just now, so nothing changed. Try again.";
export const NO_REPLY_NOT_RECEIVED =
  "Only a letter the house received can be marked as needing no reply.";
export const NO_REPLY_FAILED =
  "The mark could not be saved just now, so nothing changed. Try again.";

export const SEEN_NOT_FOUND = "That thread is not in this house's mail.";
export const SEEN_NO_PERSON = "This session names no person, so nothing can be kept as seen.";
export const SEEN_FAILED =
  "What you have read could not be kept just now. The letters are unchanged.";
export const UNSEEN_NOT_FOUND =
  "That thread has no letter from them in this house's mail to mark as new.";
export const UNSEEN_FAILED =
  "That thread could not be marked as new just now. Nothing was changed.";

const CONNECTED_MAILBOX = "a connected mailbox";

/**
 * A letter's Details (r108 mail-gap g8): which mailbox it came into, and the
 * sender check it was stored with. `email_headers.auth` is written by the
 * bridge from the receiving server's Authentication-Results; a letter stored
 * before then has none and is null, never "failed".
 */
/**
 * What a checked delivery notice wrote on a letter the house sent (r109
 * mail-gap g1, house-inbox.dsn.ts). Only an outbound letter carries one, and
 * only a mark of the written shape is passed on: anything else is none.
 */
export function deliveryOf(
  m: { direction?: string | null },
  raw: unknown,
  answeredSince = false,
): MailDelivery | null {
  if (direction(m.direction) !== "outbound" || !raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  if (d.state !== "did_not_arrive" && d.state !== "delayed") return null;
  // A delay is never cleared by Gmail (a delivered letter sends no success
  // notice), so the thread itself is the evidence: once someone has written back
  // after the letter, "delayed" is a stale claim and is not passed on. A failure
  // stays: a later reply does not make the letter arrive.
  if (d.state === "delayed" && answeredSince) return null;
  if (typeof d.at !== "string" || typeof d.recipient !== "string" || typeof d.status !== "string") return null;
  if (!/^[245]\.\d{1,3}\.\d{1,3}$/.test(d.status)) return null;
  return {
    state: d.state,
    at: d.at,
    recipient: d.recipient,
    status: d.status,
    said: typeof d.said === "string" ? d.said.slice(0, 300) : null,
  };
}

/**
 * Who a stored letter copied (r114 mail-r113-8). The bridge keeps an inbound
 * letter's Cc as `email_headers.cc`; the composer keeps a house letter's the
 * same way, and only when it copied someone, so a letter the composer wrote
 * (`written_by`) with no list copied nobody. Anything else is not known.
 */
export function storedCcOf(r: { direction?: unknown; cc?: unknown; written_by?: unknown }): string[] | null {
  if (Array.isArray(r.cc)) {
    return r.cc.filter((a): a is string => typeof a === "string" && a.includes("@")).map((a) => a.trim().toLowerCase());
  }
  if (r.cc == null && direction(r.direction) === "outbound" && typeof r.written_by === "string") return [];
  return null;
}

export function letterDetailsOf(
  m: { direction?: string | null; channel?: string | null; mirrored_by_grant_id?: string | null },
  who: { grant: string | null; auth: unknown; from?: string | null } | undefined,
  mailboxes: Map<string, string>,
): Pick<MailMessage, "mailbox" | "senderCheck" | "signedBy"> {
  const none = { mailbox: null, senderCheck: null, signedBy: null };
  if (direction(m.direction) !== "inbound") return none;
  const grant = who?.grant ?? m.mirrored_by_grant_id ?? null;
  const mailbox = grant
    ? (mailboxes.get(grant) ?? CONNECTED_MAILBOX)
    : null;
  const auth = who?.auth;
  if (
    (m.channel ?? "").toLowerCase() === "whatsapp" ||
    !auth ||
    typeof auth !== "object"
  ) {
    return { ...none, mailbox };
  }
  const a = auth as Record<string, unknown>;
  // Gmail's own DMARC fail stands: a signature by some other domain does not
  // rescue it. DKIM alone counts only when its signer speaks for the From domain.
  const by = typeof a.signedBy === "string" ? a.signedBy.trim() : "";
  const aligned = signerSpeaksFor(by, who?.from);
  if (a.dmarc === false) return { mailbox, senderCheck: "failed", signedBy: null };
  if (a.dmarc === true || (a.dkim === true && aligned)) {
    return { mailbox, senderCheck: "passed", signedBy: aligned ? by : null };
  }
  return { mailbox, senderCheck: "failed", signedBy: null };
}

/** What a stored intake outcome says of one inbound file; null for a state this page does not know. */
function fileFateOf(r: any, papers: ReadonlySet<string> | null): MailFileFate | null {
  const state = MAIL_FILE_STATES.find((s) => s === r.ingest_state);
  if (!state) return null;
  const paper = typeof r.ingested_document_id === "string" ? r.ingested_document_id : null;
  const reason = typeof r.last_ingest_reason === "string" ? r.last_ingest_reason.trim() : "";
  return {
    state,
    documentId: paper && papers?.has(paper) ? paper : null,
    documentRead: !paper || papers !== null,
    reason: state === "failed" && reason ? reason : null,
  };
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly configService: ConfigService,
  ) {}

  private get db() {
    return this.databaseService.supabase;
  }

  private failed(
    what: string,
    error: { message?: string } | null | undefined,
  ): never {
    this.logger.error(
      `mail ${what} read failed: ${error?.message ?? "unknown"}`,
    );
    throw new ServiceUnavailableException(READ_FAILED);
  }

  async listPeople(
    houseId: string,
    callerRole: string | null | undefined,
    opts: {
      waitingOnly?: boolean;
      /** r108 mail-gap g7: only the people the house wrote to who have not answered in 72 h. */
      awaiting?: boolean;
      after?: string;
      limit?: string | number;
      /** r28 mail gap 16: a name, subject, order number or a letter's words. */
      query?: unknown;
      /**
       * The reader (public.users.id from the token), for "new to you" (r36
       * mail gap 6). Without one, every row's newToYou is null.
       */
      userId?: string | null;
      /** r103 mail-1: only this kind of person (vendor, team, guest). */
      kind?: unknown;
      /** The caller does not read storedKinds (the counter's list): skip its two probe reads. */
      skipStoredKinds?: boolean;
      /** r112 "Mine": only the people one of whose threads this person has, in this house. */
      heldBy?: string | null;
    },
  ): Promise<MailPeoplePage> {
    const limit = clampMailLimit(opts.limit);
    const after = opts.after ? decodeMailCursor(opts.after) : null;
    const query = mailSearchOf(opts.query);
    const kind = mailKindFilterOf(opts.kind);
    const { data, error } = await this.db.rpc("list_mail_people", {
      p_restaurant_id: houseId,
      p_withhold_house_letters: withholdsHouseLetters(callerRole),
      p_waiting_only: opts.waitingOnly === true,
      p_after_at: after?.at ?? null,
      p_after_key: after?.key ?? null,
      // One extra row says whether another page exists.
      p_limit: limit + 1,
      // Named only when there is a search, so a list with none is the same
      // call as before the search existed.
      ...(query ? { p_query: query } : {}),
      // Asked for in SQL, so a page holds that kind and the next page is
      // the next of that kind, never "none" for a kind on a later page.
      ...(kind ? { p_kind: kind } : {}),
      // Named only when asked, as the search is.
      ...(opts.awaiting === true ? { p_awaiting: true } : {}),
      // Inside the SQL page, before its LIMIT, so paging holds (r112 "Mine").
      ...(opts.heldBy ? { p_held_by: opts.heldBy } : {}),
    });
    if (error) this.failed("people", error);
    let rows = (data ?? []) as any[];
    // A search also finds a team member or a guest by the name the row shows
    // (r105 mail-4). SQL matches an address or a letter's words; the names are
    // read here, so a name that matches is found by its address in one more
    // read each. Only a caller who may read team and guest people ever asks.
    if (
      query &&
      opts.waitingOnly !== true &&
      kind !== "vendor" &&
      !withholdsHouseLetters(callerRole)
    ) {
      const named = await this.peopleNamed(houseId, query, kind);
      const found = await Promise.all(
        named.map(async (n) => {
          const res = await this.db.rpc("list_mail_people", {
            p_restaurant_id: houseId,
            p_withhold_house_letters: false,
            p_waiting_only: false,
            p_after_at: after?.at ?? null,
            p_after_key: after?.key ?? null,
            p_limit: 1,
            p_query: n.address,
            p_kind: n.kind,
            ...(opts.awaiting === true ? { p_awaiting: true } : {}),
            // A name found by search is still only "mine" when it is.
            ...(opts.heldBy ? { p_held_by: opts.heldBy } : {}),
          });
          if (res.error) this.failed("people", res.error);
          const want = `${n.kind}:${n.address}`;
          // This read searched for the ADDRESS, so its snippet is not of the words the reader typed.
          return ((res.data ?? []) as any[])
            .filter((r) => String(r.key).toLowerCase() === want)
            .map((r) => ({ ...r, hit_line: null }));
        }),
      );
      const seen = new Set(rows.map((r) => String(r.key).toLowerCase()));
      for (const r of found.flat()) {
        if (seen.has(String(r.key).toLowerCase())) continue;
        seen.add(String(r.key).toLowerCase());
        rows.push(r);
      }
      // The list's own order: newest first, the key breaking a tie.
      rows = rows
        .sort(
          (a, b) =>
            Date.parse(b.last_at) - Date.parse(a.last_at) ||
            (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
        )
        .slice(0, limit + 1);
    }
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    // Keyed by the row's own person key (r111 mail-gap g4): a team or guest row
    // has no provider_id, and String(null) in the uuid[] once failed the whole
    // read, so every row on the page lost its New mark.
    const seen = await this.seenByPerson(
      houseId,
      opts.userId,
      page
        .filter((r) => direction(r.last_direction) === "inbound")
        .map((r) => seenKeyOf(r.key))
        .filter((k): k is string => k !== null),
    );
    const snoozes = await this.snoozesOf(
      houseId,
      page.filter((r) => r.waiting === true && r.provider_id).map((r) => r.provider_id),
    );
    const backFor = new Set(
      [...snoozes.entries()]
        .filter(([, z]) => z.state === "back")
        .map(([k]) => k.split("|")[0]),
    );
    // Staff read vendors only, so no roster or guest header is read for them.
    const names = await this.namesOf(
      houseId,
      withholdsHouseLetters(callerRole)
        ? []
        : page
            .filter((r) => r.kind === "team" || r.kind === "guest")
            .map((r) => ({
              kind: r.kind as "team" | "guest",
              address: String(r.key).slice(String(r.kind).length + 1),
            })),
    );
    return {
      people: page.map(
        (r): MailPersonRow => ({
          key: r.key,
          kind: mailKindOf(r.kind),
          providerId: r.provider_id ?? null,
          name: names.get(String(r.key).toLowerCase()) ?? r.name ?? null,
          lastAt: r.last_at,
          lastLine: r.last_line ?? null,
          lastDirection: direction(r.last_direction),
          waiting: r.waiting === true,
          waitingSince: r.waiting_since ?? null,
          openThreads: Number(r.open_threads ?? 0),
          channels: mailChannelsOf(r.channels),
          newestOpenOrderId: r.newest_open_order_id ?? null,
          newestOpenOrderNumber: r.newest_open_order_number ?? null,
          newToYou: newToYou(
            direction(r.last_direction),
            r.last_at,
            seen.through.get(seenKeyOf(r.key) ?? ""),
            seen.known,
          ),
          unsentStatus:
            typeof r.unsent_status === "string" ? r.unsent_status : null,
          awaitingSince:
            typeof r.awaiting_since === "string" ? r.awaiting_since : null,
          // Only a search has words to show; a list with none names no snippet.
          hitLine:
            query && typeof r.hit_line === "string" && r.hit_line !== ""
              ? r.hit_line
              : null,
          backFromNotNow: r.waiting === true && backFor.has(String(r.provider_id)),
        }),
      ),
      next:
        rows.length > limit && last
          ? encodeMailCursor(last.last_at, last.key)
          : null,
      storedKinds: opts.skipStoredKinds
        ? ["vendor"]
        : await this.storedKinds(houseId, withholdsHouseLetters(callerRole)),
    };
  }

  /**
   * Names for team and guest people (r104 mail-gap g3), display only; the key
   * stays kind:address. A team address is named from the house's staff roster
   * (name and role), a guest from the newest From display name it wrote with.
   * An address with no name is shown by the address. A failed read is a 503.
   */
  private async namesOf(
    houseId: string,
    others: Array<{ kind: "team" | "guest"; address: string }>,
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const team = [
      ...new Set(
        others
          .filter((o) => o.kind === "team")
          .map((o) => o.address.toLowerCase()),
      ),
    ];
    const guests = [
      ...new Set(
        others
          .filter((o) => o.kind === "guest")
          .map((o) => o.address.toLowerCase()),
      ),
    ];
    if (team.length) {
      for (const [email, display] of await this.rosterDisplay(houseId)) {
        if (team.includes(email)) names.set(`team:${email}`, display);
      }
    }
    // Newest From name per address. The read is shared, so a busy guest's rows (and the house's
    // replies, which carry no From name) must not use up its limit: only rows that carry a From
    // header are read, and an address the pass never reached is asked for again, without the
    // addresses already seen, up to three passes.
    let pending = guests;
    for (let pass = 0; pass < 3 && pending.length; pass += 1) {
      const res = await this.db
        .from("procurement_conversations")
        .select("from_address, from_header:email_headers->>from")
        .eq("restaurant_id", houseId)
        .eq("kind", "guest")
        .in("from_address", pending)
        .not("email_headers->>from", "is", null)
        .order("created_at", { ascending: false })
        .limit(Math.min(pending.length * 5, 250));
      if (res.error) this.failed("names", res.error);
      const seen = new Set<string>();
      for (const r of (res.data ?? []) as any[]) {
        const address =
          typeof r.from_address === "string"
            ? r.from_address.toLowerCase()
            : "";
        const key = `guest:${address}`;
        if (address) seen.add(address);
        if (!address || names.has(key)) continue;
        const name = fromDisplayName(r.from_header, address);
        if (name) names.set(key, name);
      }
      pending = pending.filter((a) => !seen.has(a));
    }
    return names;
  }

  /**
   * This house's staff by lower-cased email, as the row shows them ("Name
   * (role)"): the access rows' role first, then the account's. Read for this
   * house only; a failed read is a 503.
   */
  private async rosterDisplay(houseId: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const access = await this.db
      .from("user_restaurant_access")
      .select("user_id, role")
      .eq("restaurant_id", houseId)
      .eq("is_active", true);
    if (access.error) this.failed("staff", access.error);
    const accessRole = new Map<string, string>();
    for (const a of (access.data ?? []) as any[]) {
      if (a.user_id && a.role) accessRole.set(a.user_id, String(a.role));
    }
    const ids = [...accessRole.keys()];
    // The legacy roster (users.restaurant_id) and the people this house's
    // access rows name: both are this house's, neither reads another's.
    const [legacy, granted] = await Promise.all([
      this.db
        .from("users")
        .select("user_id, email, name, role")
        .eq("restaurant_id", houseId),
      ids.length
        ? this.db
            .from("users")
            .select("user_id, email, name, role")
            .in("user_id", ids)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (legacy.error) this.failed("staff", legacy.error);
    if (granted.error) this.failed("staff", granted.error);
    const staff = {
      data: [
        ...((legacy.data ?? []) as any[]),
        ...((granted.data ?? []) as any[]),
      ],
    };
    for (const u of (staff.data ?? []) as any[]) {
      const email =
        typeof u.email === "string" ? u.email.trim().toLowerCase() : "";
      const name = typeof u.name === "string" ? u.name.trim() : "";
      if (!email || !name) continue;
      const role = (accessRole.get(u.user_id) ?? u.role ?? "")
        .toString()
        .trim()
        .toLowerCase();
      out.set(email, role ? `${name} (${role})` : name);
    }
    return out;
  }

  /**
   * The team members and guests a search names (r105 mail-4): the roster's
   * "Name (role)" and a guest's From display name, matched case- and
   * accent-blind. At most five, so one search is a bounded number of reads.
   * Never called for a caller who may not read these people.
   */
  private async peopleNamed(
    houseId: string,
    query: string,
    kind: MailPersonKind | null,
  ): Promise<Array<{ kind: "team" | "guest"; address: string }>> {
    const fold = (v: string) =>
      v
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/ı/g, "i")
        .toLowerCase();
    const want = fold(query);
    const out: Array<{ kind: "team" | "guest"; address: string }> = [];
    if (kind === null || kind === "team") {
      for (const [email, display] of await this.rosterDisplay(houseId)) {
        if (fold(display).includes(want)) out.push({ kind: "team", address: email });
      }
    }
    if (kind === null || kind === "guest") {
      // No ILIKE prefilter: Postgres ILIKE ignores case, not accents, so
      // "sukru" would never reach a header written "Şükrü". The newest guest
      // letters of this house are read (bounded) and folded here.
      const res = await this.db
        .from("procurement_conversations")
        .select("from_address, from_header:email_headers->>from")
        .eq("restaurant_id", houseId)
        .eq("kind", "guest")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (res.error) this.failed("names", res.error);
      for (const r of (res.data ?? []) as any[]) {
        const address =
          typeof r.from_address === "string" ? r.from_address.toLowerCase() : "";
        const name = address ? fromDisplayName(r.from_header, address) : null;
        if (name && fold(name).includes(want) && !out.some((o) => o.kind === "guest" && o.address === address)) {
          out.push({ kind: "guest", address });
        }
      }
    }
    return out.slice(0, 5);
  }

  /** Vendors always; team and guest only when stored and the caller may read them. */
  private async storedKinds(
    houseId: string,
    withhold: boolean,
  ): Promise<MailPersonKind[]> {
    const kinds: MailPersonKind[] = ["vendor"];
    if (withhold) return kinds;
    const others = ["team", "guest"] as const;
    const reads = await Promise.all(
      others.map((kind) =>
        this.db
          .from("procurement_conversations")
          .select("id")
          .eq("restaurant_id", houseId)
          .eq("kind", kind)
          .limit(1),
      ),
    );
    reads.forEach((res, i) => {
      if (res.error) this.failed("kinds", res.error);
      if (((res.data ?? []) as unknown[]).length) kinds.push(others[i]);
    });
    return kinds;
  }

  async listThreads(
    houseId: string,
    callerRole: string | null | undefined,
    opts: {
      with?: string;
      after?: string;
      limit?: string | number;
      /** The reader, for "new to you" (r36 mail gap 6). */
      userId?: string | null;
      /** r114 mail-gap g1: the people search, to say which threads hold its words. */
      q?: unknown;
    },
  ): Promise<MailThreadsPage> {
    const limit = clampMailLimit(opts.limit);
    const query = mailSearchOf(opts.q);
    const after = opts.after ? decodeMailCursor(opts.after) : null;
    const providerId = PERSON_KEY_RE.exec(
      (opts.with ?? "").trim(),
    )?.[1]?.toLowerCase();
    const other = otherPersonOf(opts.with);
    const withhold = withholdsHouseLetters(callerRole);
    // F11: a bad key, another house's vendor, or a team or guest person to a
    // caller who may not read them is an empty answer, never theirs.
    if (
      (other && withhold) ||
      (!other && (!providerId || !UUID_RE.test(providerId)))
    ) {
      return { person: null, threads: [], next: null };
    }

    let personQuery = this.db
      .from("procurement_conversations")
      .select("provider_id, providers (id, name)")
      .eq("restaurant_id", houseId)
      .eq(
        other ? "from_address" : "provider_id",
        other?.address ?? providerId!,
      );
    if (other) personQuery = personQuery.eq("kind", other.kind);
    if (withhold) {
      personQuery = personQuery
        .or(WITHHOLD_HOUSE_DRAFT)
        .or(WITHHOLD_HOUSE_CANCELLED);
    }
    const threadArgs = {
      p_restaurant_id: houseId,
      p_withhold_house_letters: withhold,
      p_after_at: after?.at ?? null,
      p_after_key: after?.key ?? null,
      p_limit: limit + 1,
    };
    // Each function named as a literal, so the schema guard checks both
    // (scripts/check_queried_tables_exist.py).
    const [personRes, threadsRes, hitsRes] = await Promise.all([
      personQuery.limit(1),
      other
        ? this.db.rpc("list_mail_threads_other", {
            ...threadArgs,
            p_kind: other.kind,
            p_address: other.address,
          })
        : this.db.rpc("list_mail_threads", {
            ...threadArgs,
            p_provider_id: providerId,
          }),
      // Every thread of the person holding the search, through the list's own
      // doors and withholding (a_mail_search_names_the_threads_that_hold_the_words).
      query
        ? this.db.rpc("mail_thread_hit_keys", {
            p_restaurant_id: houseId,
            p_withhold_house_letters: withhold,
            p_provider_id: other ? null : providerId,
            p_kind: other?.kind ?? null,
            p_address: other?.address ?? null,
            p_query: query,
          })
        : Promise.resolve(null),
    ]);
    if (personRes.error) this.failed("person", personRes.error);
    if (threadsRes.error) this.failed("threads", threadsRes.error);
    // A failed hit read is "not known" (null), never "no thread has the words".
    const hits: string[] | null | undefined = !query
      ? undefined
      : hitsRes && !hitsRes.error && Array.isArray(hitsRes.data)
        ? (hitsRes.data as unknown[]).filter((k): k is string => typeof k === "string")
        : null;
    if (hitsRes?.error) this.logger.error(`mail thread hits failed: ${hitsRes.error.message}`);
    const hitSet = hits ? new Set(hits) : null;

    const first = ((personRes.data ?? []) as any[])[0];
    if (!first) return { person: null, threads: [], next: null };
    const provider = Array.isArray(first.providers)
      ? first.providers[0]
      : first.providers;

    const rows = (threadsRes.data ?? []) as any[];
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    // The seen marks are kept per person key (r111 mail-gap g4), so a team or
    // guest person's threads say what is new as a vendor's do.
    const seen = await this.seenByThread(
      houseId,
      opts.userId,
      other ? `${other.kind}:${other.address}` : `vendor:${providerId}`,
      page
        .filter((t) => direction(t.last_direction) === "inbound")
        .map((t) => String(t.thread_key)),
    );
    const snoozes = other
      ? new Map<string, MailNotNow>()
      : await this.snoozesOf(houseId, page.length ? [providerId!] : []);
    return {
      person: other
        ? otherPersonRef(
            other,
            (await this.namesOf(houseId, [other])).get(
              `${other.kind}:${other.address}`,
            ),
          )
        : personRef(providerId!, provider?.name),
      // A note-only thread (r114 mail-r113-3) is the house's own words: the
      // SQL never lists one for a withheld caller, and neither does this.
      threads: page.filter((t) => !(withhold && t.notes_only === true)).map(
        (t): MailThreadRow => ({
          key: t.thread_key,
          subject: t.subject ?? null,
          firstWords:
            typeof t.first_words === "string" && t.first_words.trim()
              ? t.first_words
              : null,
          notesOnly: t.notes_only === true,
          messageCount: Number(t.message_count ?? 0),
          // A database without letter_count (older than gap 14) falls back to
          // the old count rather than claiming a thread has no letters.
          letterCount: Number(t.letter_count ?? t.message_count ?? 0),
          lastAt: t.last_at,
          lastDirection: direction(t.last_direction),
          waiting: t.waiting === true,
          orderId: t.order_id ?? null,
          orderNumber: t.order_number ?? null,
          newToYou: newToYou(
            direction(t.last_direction),
            t.last_at,
            seen.through.get(String(t.thread_key)),
            seen.known,
          ),
          ...notNowOfRow(snoozes.get(`${providerId}|${t.thread_key}`), t.waiting === true),
          ...(hitSet ? { hit: hitSet.has(String(t.thread_key)) } : {}),
        }),
      ),
      ...(hits === undefined ? {} : { hits }),
      next:
        rows.length > limit && last
          ? encodeMailCursor(last.last_at, last.thread_key)
          : null,
    };
  }

  /** "Who they are" on a person page (r113 mail-gap g1); see mail.person.ts. */
  personCard(
    houseId: string,
    callerRole: string | null | undefined,
    withKey: unknown,
  ): Promise<MailPersonCard> {
    return readPersonCard(this.db, houseId, callerRole, withKey);
  }

  async getThread(
    houseId: string,
    callerRole: string | null | undefined,
    opts: {
      key?: unknown;
      with?: unknown;
      before?: unknown;
      /** The caller (public.users.user_id), to say which notes are theirs. */
      userId?: string | null;
    },
  ): Promise<MailThreadPage> {
    // A repeated query parameter (`?with=a&with=b`) arrives as an array; it
    // names no one thread or person, so it is read as a bad request in words.
    const key = typeof opts.key === "string" ? opts.key.trim() : "";
    if (!key || key.length > 500) {
      throw new BadRequestException("Name the thread to open.");
    }
    if (opts.before !== undefined && typeof opts.before !== "string") {
      throw new BadRequestException(BAD_CURSOR);
    }
    const before = opts.before ? decodeMailCursor(opts.before) : null;
    if (before && !UUID_RE.test(before.key)) {
      throw new BadRequestException(BAD_CURSOR);
    }
    // A thread is the pair (provider_id, thread_key) — one Gmail thread sent
    // to two vendors (a `gm:` key) or one group mail (a `mid:` key) is two
    // threads. `with` names the person; without it, mail_thread_letters gives
    // the page to the vendor of the thread's first letter, so an old link with
    // the key alone still opens one person's letters and never two (QA round
    // 18, #895 T1.0). A `with` that names no stored person is an empty page,
    // the same as /mail/threads (F11).
    if (opts.with !== undefined && typeof opts.with !== "string") {
      return emptyThread(key);
    }
    const withRaw = (opts.with ?? "").trim();
    let other = otherPersonOf(withRaw);
    const providerId = withRaw
      ? PERSON_KEY_RE.exec(withRaw)?.[1]?.toLowerCase()
      : undefined;
    if (withRaw && !providerId && !other) return emptyThread(key);
    // A team or guest person's letters are for the owner and managers alone.
    const withhold = withholdsHouseLetters(callerRole);
    if (other && withhold) return emptyThread(key);

    // One read: the page, newest first by each letter's own time (received
    // for inbound, sent for outbound), keyset-paged on (at, id). The function
    // returns explicit columns: never email_headers, Gmail ids or message_id.
    const letterArgs = {
      p_restaurant_id: houseId,
      p_thread_key: key,
      p_withhold_house_letters: withhold,
      p_before_at: before?.at ?? null,
      p_before_id: before?.key ?? null,
      p_limit: MAIL_THREAD_PAGE + 1,
    };
    // Each function named as a literal, so the schema guard checks both
    // (scripts/check_queried_tables_exist.py).
    const readLetters = (who: typeof other) =>
      who
        ? this.db.rpc("mail_thread_letters_other", {
            ...letterArgs,
            p_kind: who.kind,
            p_address: who.address,
          })
        : this.db.rpc("mail_thread_letters", {
            ...letterArgs,
            p_provider_id: providerId ?? null,
          });
    let { data, error } = await readLetters(other);
    if (error) this.failed("thread", error);
    // A KEY ALONE OPENS EVERY KIND THE CALLER MAY READ. A deep link, a
    // notification or a search hit carries the thread key and no person, and a
    // team or guest letter has no vendor to fall back to: with no vendor
    // letters under the key, the thread is the house's first team or guest
    // letter under it, the same "first letter's person" the vendor read uses.
    // Tenant-scoped, and never asked for a caller who may not read them
    // (withheld stays withheld, above).
    if (!withRaw && !withhold && !((data ?? []) as unknown[]).length) {
      const { data: first, error: firstError } = await this.db
        .from("procurement_conversations")
        .select("kind, from_address")
        .eq("restaurant_id", houseId)
        .eq("thread_key", key)
        .in("kind", ["team", "guest"])
        .not("from_address", "is", null)
        .order("created_at", { ascending: true })
        .limit(1);
      if (firstError) this.failed("thread person", firstError);
      const hit = ((first ?? []) as any[])[0];
      const found = otherPersonOf(
        hit && typeof hit.from_address === "string"
          ? `${hit.kind}:${hit.from_address}`
          : null,
      );
      if (found) {
        other = found;
        ({ data, error } = await readLetters(other));
        if (error) this.failed("thread", error);
      }
    }
    const rows = (data ?? []) as any[];
    const head = rows[0];
    if (!head) {
      // No letters, but the house may have notes on the thread: a note is the
      // house's, not the letters', so retention or a revoked grant removing
      // every letter leaves them, shown under the person (r110 mail-gap g5).
      // Another house's key, or one that names nothing: empty, never theirs (F11).
      return this.notesOnlyThread(houseId, key, withRaw, withhold, before?.at ?? null, opts.userId);
    }
    const order: MailOrderRef | null = head.order_id
      ? {
          id: head.order_id,
          number: head.order_number ?? null,
          status: head.order_status ?? null,
        }
      : null;

    const otherName = other
      ? (await this.namesOf(houseId, [other])).get(
          `${other.kind}:${other.address}`,
        )
      : null;
    const kept = rows.slice(0, MAIL_THREAD_PAGE);
    const oldest = kept[kept.length - 1];
    // "Not now" is read by the same SQL rule the list and the badge use, so
    // the thread never waits here while the list says it does not. A thread
    // the house answered waits for nothing and has nothing to put off.
    const notNow =
      !other && head.provider_id && head.thread_waiting === true
        ? ((await this.snoozesOf(houseId, [head.provider_id])).get(
            `${head.provider_id}|${key}`,
          ) ?? null)
        : null;
    // One read of the page's letters says who sent them and who vouched for a
    // filed one; only the vouchers' names are a second, soft read.
    const [files, who] = await Promise.all([
      this.readAttachments(
        houseId,
        kept.map((m) => m.id),
        new Set(kept.filter((m) => direction(m.direction) === "inbound").map((m) => m.id)),
      ),
      this.readWho(
        houseId,
        kept.map((m) => m.id),
      ),
    ]);
    const vouched = await this.readFiledFromHeld(
      kept.filter((m) => direction(m.direction) === "inbound").map((m) => m.id),
      who,
    );
    const mailboxes = await this.readMailboxes(
      houseId,
      withhold,
      [...who.values()].map((w) => w.grant),
    );
    // `kept` is newest first, so a letter with an inbound one at a lower index
    // has been answered since.
    const answered = new Set<string>();
    let sawInbound = false;
    for (const m of kept) {
      if (direction(m.direction) === "inbound") sawInbound = true;
      else if (sawInbound) answered.add(m.id);
    }
    const person = other
      ? otherPersonRef(other, otherName)
      : head.provider_id
        ? personRef(head.provider_id, head.provider_name)
        : null;
    // The notes between this page's letters: from its oldest letter (or the
    // thread's start on the oldest page) up to the newer page's oldest.
    const notePerson = notePersonKeyOf(person?.key);
    const alsoTo = withhold || before ? [] : await this.alsoToOf(houseId, kept, who, other?.address ?? null);
    // The house's notes are not for staff (DD-r114-10): the list hides note-only
    // rows from them, so the thread read must not serve the notes either.
    const notes = notePerson && !withhold
      ? await readThreadNotes(
          this.db,
          houseId,
          notePerson,
          key,
          {
            from: rows.length > MAIL_THREAD_PAGE && oldest ? String(oldest.at) : null,
            before: before?.at ?? null,
          },
          opts.userId,
        )
      : [];
    // r112 g2: who else in the house (owners and managers) has seen this thread, newest page only.
    const seenBy = withhold
      ? []
      : before
        ? undefined
        : await this.seenByOthers(houseId, person?.key ?? null, key, opts.userId, kept);
    return {
      key,
      subject:
        typeof head.thread_subject === "string" && head.thread_subject.trim()
          ? head.thread_subject.trim()
          : null,
      person,
      order,
      messages: kept
        .slice()
        .reverse()
        .map(
          (m): MailMessage => ({
            id: m.id,
            direction: direction(m.direction) ?? "outbound",
            channel: m.channel,
            text: stripSubjectLine(m.message_text),
            aiGenerated: m.ai_generated === true,
            status: m.status ?? null,
            sentAt: m.sent_at ?? null,
            receivedAt: m.received_at ?? null,
            createdAt: m.created_at,
            rawDeletedAt: m.raw_deleted_at ?? null,
            door: mailDoorOf(m),
            kind: who.get(m.id)?.kind ?? "vendor",
            fromAddress: who.get(m.id)?.from ?? null,
            toAddresses: who.get(m.id)?.to ?? [],
            ccAddresses: withhold ? null : (who.get(m.id)?.cc ?? null),
            automatic: m.automatic === true,
            noReplyMarkedAt:
              typeof m.no_reply_marked_at === "string"
                ? m.no_reply_marked_at
                : null,
            attachments: files?.get(m.id) ?? [],
            filedFromHeld: vouched?.get(m.id) ?? null,
            ...letterDetailsOf(m, who.get(m.id), mailboxes),
            delivery: deliveryOf(m, who.get(m.id)?.delivery, answered.has(m.id)),
          }),
        ),
      before:
        rows.length > MAIL_THREAD_PAGE && oldest
          ? encodeMailCursor(oldest.at, oldest.id)
          : null,
      // Every row carries the same thread-wide answer; the newest is read.
      waiting: head.thread_waiting === true && notNow?.state !== "on",
      attachmentsRead: files !== null,
      heldMarksRead: vouched !== null,
      notNow,
      notes: notes ?? [],
      notesRead: notes !== null,
      alsoTo,
      ...(seenBy === undefined ? {} : { seenBy }),
    };
  }

  /**
   * "Also write to the others on their letter" (r112 g1): the people the letter
   * a reply would answer went to, as stored, minus the house's own addresses and
   * the person already in To. The letter is the one the composer picks: on a team
   * or guest thread the newest one a person wrote in; on a vendor thread the
   * newest mail letter that arrived or left. The queue checks the same rule
   * again; a failed read offers no one rather than guessing.
   */
  private async alsoToOf(
    houseId: string,
    newestFirst: any[],
    who: Map<string, { from: string | null; to: string[] }>,
    personAddress: string | null,
  ): Promise<string[]> {
    const mail = (m: any) => !m.channel || String(m.channel).toLowerCase() === "email";
    const pick = newestFirst.find((m) =>
      personAddress
        ? mail(m) && direction(m.direction) === "inbound" && m.automatic !== true
        : mail(m) && (direction(m.direction) === "inbound" || Boolean(m.sent_at)),
    );
    const stored = pick ? who.get(pick.id)?.to ?? [] : [];
    if (!stored.length) return [];
    try {
      const house = await houseOwnAddresses(this.db, houseId);
      return alsoToCandidates([stored], [personAddress, who.get(pick.id)?.from ?? null], house);
    } catch (e) {
      this.logger.error(`mail also-to read failed: ${(e as Error)?.message}`);
      return [];
    }
  }

  /**
   * Who else in the house has seen this thread (r112 mail-gap g2, mail_thread_seen_by): the house's
   * CURRENT owners and managers only (live membership, read now), never the viewer, never staff.
   * `current` says their mark reaches the thread's newest letter a person wrote in. Null when the
   * marks or the members could not be read: the page says so, never "no one".
   */
  private async seenByOthers(
    houseId: string,
    personKey: string | null,
    threadKey: string,
    viewer: string | null | undefined,
    newestFirst: any[],
  ): Promise<MailSeenBy[] | null> {
    if (!personKey) return [];
    try {
      const { data, error } = await this.db.rpc("mail_thread_seen_by", {
        p_restaurant_id: houseId,
        p_person_key: personKey,
        p_thread_key: threadKey,
      });
      if (error) throw new Error(error.message);
      const managers = new Set(await houseMembersInRoles(this.db, houseId, OWNER_AND_MANAGER));
      const marks = ((data ?? []) as any[]).filter(
        (r) => typeof r.user_id === "string" && managers.has(r.user_id) && r.user_id !== viewer && typeof r.seen_through === "string",
      );
      if (!marks.length) return [];
      const { data: people, error: peopleError } = await this.db
        .from("users")
        .select("user_id, name, email")
        .in("user_id", marks.map((r) => r.user_id));
      if (peopleError) throw new Error(peopleError.message);
      const named = new Map<string, string>();
      for (const u of (people ?? []) as any[]) {
        const n = typeof u.name === "string" && u.name.trim() ? u.name.trim() : typeof u.email === "string" ? u.email : "";
        if (n) named.set(String(u.user_id), n);
      }
      const newest = newestFirst.find((m) => direction(m.direction) === "inbound" && m.automatic !== true);
      const newestAt = newest ? Date.parse(String(newest.received_at ?? newest.at)) : NaN;
      return marks.map((r) => ({
        name: named.get(r.user_id) ?? "Someone in the house",
        // When they saw it; seen_through is only the letter it reached (B5 post-sync walk).
        at: typeof r.seen_at === "string" ? r.seen_at : null,
        current: Number.isNaN(newestAt) || Date.parse(r.seen_through) >= newestAt,
      }));
    } catch (e) {
      this.logger.error(`mail seen-by read failed: ${(e as Error)?.message}`);
      return null;
    }
  }

  /**
   * A thread with no letters the caller may read: its notes, when the house
   * kept any, under the person `with` names. A key alone names no person once
   * the letters are gone, so it stays an empty page. A caller who may not read
   * team or guest mail never reaches here for one (getThread returns first).
   */
  private async notesOnlyThread(
    houseId: string,
    key: string,
    withRaw: string,
    withhold: boolean,
    before: string | null,
    userId: string | null | undefined,
  ): Promise<MailThreadPage> {
    const personKey = notePersonKeyOf(withRaw);
    // Staff never read the house's notes, a vendor's thread included.
    if (!personKey || withhold) {
      return emptyThread(key);
    }
    const notes = await readThreadNotes(
      this.db,
      houseId,
      personKey,
      key,
      { from: null, before },
      userId,
    );
    if (notes !== null && notes.length === 0) return emptyThread(key);
    const other = otherPersonOf(personKey);
    let person: MailPersonRef | null = null;
    if (other) {
      const name = await this.namesOf(houseId, [other]).then(
        (n) => n.get(personKey) ?? null,
        () => null,
      );
      person = otherPersonRef(other, name);
    } else {
      const providerId = personKey.slice("vendor:".length);
      person = personRef(providerId, await vendorName(this.db, houseId, providerId));
    }
    return {
      ...emptyThread(key),
      person,
      notes: notes ?? [],
      notesRead: notes !== null,
    };
  }

  /** A note on a thread (r110 mail-gap g5): owners and managers only. */
  async addNote(
    houseId: string,
    callerRole: string | null | undefined,
    userId: string | null | undefined,
    opts: { key?: unknown; with?: unknown; body?: unknown },
  ): Promise<MailThreadNote> {
    if (withholdsHouseLetters(callerRole)) {
      throw new ForbiddenException(NOTE_NOT_YOURS_TO_WRITE);
    }
    return writeThreadNote(this.db, houseId, userId, opts);
  }

  /** "No reply needed" for many chosen people at once (r114 mail-gap g4). */
  markPeopleNoReply(
    houseId: string,
    callerRole: string | null | undefined,
    userId: string | null | undefined,
    body: { keys?: unknown },
  ): Promise<MailPeopleNoReplyAnswer> {
    return markPeopleNoReply(this.db, houseId, callerRole, userId, body);
  }

  /** Undo of the above: takes back exactly the marks named, this house's only. */
  unmarkPeopleNoReply(
    houseId: string,
    callerRole: string | null | undefined,
    body: { ids?: unknown },
  ): Promise<MailPeopleUndoAnswer> {
    return unmarkPeopleNoReply(this.db, houseId, callerRole, body);
  }

  /** "Is writing a reply" (r114 mail-gap g3): the composer's heartbeat, or its end. */
  writingBeat(
    houseId: string,
    role: string | null | undefined,
    userId: unknown,
    key: unknown,
    withKey: unknown,
    stop: boolean,
  ): Promise<{ key: string; since: string | null }> {
    return beatWriting(this.db, houseId, role, userId, key, withKey, stop);
  }

  /** The others writing a reply on a thread now, named; null when not known. */
  writers(
    houseId: string,
    role: string | null | undefined,
    userId: unknown,
    key: unknown,
    withKey: unknown,
  ): Promise<MailWritersAnswer> {
    return writersNow(this.db, houseId, role, userId, key, withKey);
  }

  /**
   * "They are a vendor..." (r112 mail-gap g6): file one guest's letters in this
   * house under a vendor whose book now holds their address. Owners and
   * managers only (mail.refile.ts).
   */
  refileGuest(
    houseId: string,
    callerRole: string | null | undefined,
    body: { address?: unknown; providerId?: unknown },
  ): Promise<RefileResult> {
    return refileGuestAsVendor(this.db, houseId, callerRole, body);
  }

  /** Delete a note: the writer's own only, whatever their role now. */
  deleteNote(
    houseId: string,
    userId: string | null | undefined,
    noteId: unknown,
  ): Promise<{ id: string; deleted: true }> {
    return deleteThreadNote(this.db, houseId, userId, noteId);
  }

  /** Each letter's kind, sender and recipients. A failed read fails the page, never "no sender". */
  private async readWho(houseId: string, letterIds: string[]) {
    const out = new Map<
      string,
      {
        kind: MailPersonKind;
        from: string | null;
        to: string[];
        grant: string | null;
        auth: unknown;
        delivery: unknown;
        filed: unknown;
        cc: string[] | null;
      }
    >();
    if (!letterIds.length) return out;
    const { data, error } = await this.db
      .from("procurement_conversations")
      .select(
        "id, kind, direction, from_address, to_addresses, mirrored_by_grant_id, auth:email_headers->auth, delivery:email_headers->delivery, filed:email_headers->filed_from_held, cc:email_headers->cc, written_by:email_headers->written_by",
      )
      .eq("restaurant_id", houseId)
      .in("id", letterIds);
    if (error) this.failed("letter addresses", error);
    for (const r of (data ?? []) as any[]) {
      out.set(r.id, {
        kind: mailKindOf(r.kind),
        from: typeof r.from_address === "string" ? r.from_address : null,
        to: Array.isArray(r.to_addresses) ? r.to_addresses : [],
        grant:
          typeof r.mirrored_by_grant_id === "string"
            ? r.mirrored_by_grant_id
            : null,
        auth: r.auth ?? null,
        delivery: r.delivery ?? null,
        filed: r.filed ?? null,
        cc: storedCcOf(r),
      });
    }
    return out;
  }

  /**
   * Which of a page's received letters a person filed from Who is writing
   * after they were held (r37 walk w3 M-F2), and who. The marks come with the
   * page's one read of its letters (readWho, `filed`), so a failed read of
   * the letters fails the page; only the vouchers' names are read here, and a
   * failure of that read is null: the page says so rather than show a vouched
   * letter as plain mail.
   */
  private async readFiledFromHeld(
    letterIds: string[],
    who: Map<string, { filed: unknown }>,
  ): Promise<Map<string, MailFiledFromHeld> | null> {
    const out = new Map<string, MailFiledFromHeld>();
    if (!letterIds.length) return out;
    try {
      const marks = new Map<string, Record<string, unknown>>();
      for (const id of letterIds) {
        const f = who.get(id)?.filed;
        if (f && typeof f === "object") marks.set(id, f as Record<string, unknown>);
      }
      if (!marks.size) return out;
      const ids = [
        ...new Set(
          [...marks.values()]
            .map((f) => f.by_user_id)
            .filter((v): v is string => typeof v === "string" && v.length > 0),
        ),
      ];
      const names = new Map<string, string>();
      if (ids.length) {
        const people = await this.db
          .from("users")
          .select("user_id, name")
          .in("user_id", ids);
        if (people.error) throw new Error(people.error.message);
        for (const u of (people.data ?? []) as any[])
          if (typeof u.name === "string" && u.name.trim())
            names.set(String(u.user_id), u.name.trim());
      }
      for (const [id, f] of marks) {
        const by = typeof f.by_user_id === "string" ? f.by_user_id : null;
        out.set(id, {
          heldReason: typeof f.held_reason === "string" ? f.held_reason : null,
          byName: by ? (names.get(by) ?? null) : null,
          byRecorded: by !== null,
          at: typeof f.at === "string" ? f.at : null,
        });
      }
      return out;
    } catch (e) {
      this.logger.error(
        `mail filed-from-held read failed: ${(e as Error)?.message ?? "unknown"}`,
      );
      return null;
    }
  }

  /**
   * The address of each house mailbox that mirrored a letter on the page
   * (r108 mail-gap g8), by grant id: this house's grants only, and never read
   * for a caller whose house letters are withheld, who is told "a connected
   * mailbox". A failed read is not the page's failure: the letter then says
   * "a connected mailbox", which is still true.
   */
  private async readMailboxes(
    houseId: string,
    withhold: boolean,
    grants: Array<string | null>,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const ids = [...new Set(grants.filter((g): g is string => Boolean(g)))];
    if (withhold || !ids.length) return out;
    const { data, error } = await this.db
      .from("integration_oauth_connections")
      .select("id, account_email")
      .eq("restaurant_id", houseId)
      .in("id", ids);
    if (error) {
      this.logger.warn(`mail mailbox addresses read failed: ${error.message}`);
      return out;
    }
    for (const r of (data ?? []) as any[]) {
      if (typeof r.account_email === "string" && r.account_email.trim()) {
        out.set(r.id, r.account_email.trim());
      }
    }
    return out;
  }

  /**
   * The files each letter of a page carried (r28 mail gap 13), by letter id.
   * Read by the letters' own ids, which mail_thread_letters has already
   * proven are this house's and readable by this caller; a file belongs to
   * its letter (ON DELETE CASCADE). Null when the read failed: the page then
   * says the files could not be read, and still shows the letters.
   *
   * A file on an inbound letter also says what Receipts did with it (r115
   * mail-gap g5). The house's own sent and forwarded files live in this table
   * too, as `pending` rows nobody promised to read, so they say nothing.
   */
  private async readAttachments(
    houseId: string,
    letterIds: string[],
    inbound: ReadonlySet<string>,
  ): Promise<Map<string, MailAttachment[]> | null> {
    const out = new Map<string, MailAttachment[]>();
    if (!letterIds.length) return out;
    let data: unknown;
    try {
      const res = await this.db
        .from("conversation_attachments")
        .select(
          "id, conversation_id, filename, mime_type, size_bytes, bytes_deleted_at, created_at, ingest_state, ingested_document_id, last_ingest_reason",
        )
        .in("conversation_id", letterIds)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      if (res.error) throw new Error(res.error.message);
      data = res.data;
    } catch (e) {
      this.logger.error(
        `mail attachments read failed: ${(e as Error)?.message ?? "unknown"}`,
      );
      return null;
    }
    const papers = await this.readHousePapers(
      houseId,
      ((data ?? []) as any[])
        .filter((r) => inbound.has(r.conversation_id))
        .map((r) => r.ingested_document_id),
    );
    for (const r of (data ?? []) as any[]) {
      const list = out.get(r.conversation_id) ?? [];
      list.push({
        id: r.id,
        filename:
          typeof r.filename === "string" && r.filename.trim()
            ? r.filename
            : "A file with no name",
        mimeType: typeof r.mime_type === "string" ? r.mime_type : null,
        sizeBytes:
          r.size_bytes === null || r.size_bytes === undefined
            ? null
            : Number(r.size_bytes),
        removedAt:
          typeof r.bytes_deleted_at === "string" ? r.bytes_deleted_at : null,
        fate: inbound.has(r.conversation_id) ? fileFateOf(r, papers) : null,
      });
      out.set(r.conversation_id, list);
    }
    return out;
  }

  /** Which of these papers are this house's; null when the read failed. */
  private async readHousePapers(houseId: string, ids: unknown[]): Promise<ReadonlySet<string> | null> {
    const wanted = [...new Set(ids.filter((id): id is string => typeof id === "string" && id !== ""))];
    if (!wanted.length) return new Set();
    try {
      const { data, error } = await this.db
        .from("procurement_documents")
        .select("id")
        .eq("restaurant_id", houseId)
        .in("id", wanted);
      if (error) throw new Error(error.message);
      return new Set(((data ?? []) as any[]).map((d) => d.id as string));
    } catch (e) {
      this.logger.error(`mail attachments' papers read failed: ${(e as Error)?.message ?? "unknown"}`);
      return null;
    }
  }

  /**
   * A short-lived address for one file a letter carried (r28 mail gap 13).
   * The file must belong to a letter of the caller's house that the caller
   * may read: staff never reach a withheld letter's file, and another house's
   * file is "not in this house's mail", the same answer as a file that does
   * not exist. A file removed under the retention rule is 410, in words.
   */
  async attachmentLink(
    houseId: string,
    callerRole: string | null | undefined,
    attachmentId: unknown,
  ): Promise<MailAttachmentLink> {
    const id =
      typeof attachmentId === "string" ? attachmentId.trim().toLowerCase() : "";
    if (!UUID_RE.test(id)) throw new NotFoundException(ATTACHMENT_NOT_FOUND);

    const fileRes = await this.db
      .from("conversation_attachments")
      .select(
        "id, conversation_id, filename, mime_type, storage_path, bytes_deleted_at",
      )
      .eq("id", id)
      .limit(1);
    if (fileRes.error) this.failed("attachment", fileRes.error);
    const file = ((fileRes.data ?? []) as any[])[0];
    if (!file) throw new NotFoundException(ATTACHMENT_NOT_FOUND);

    let letterQuery = this.db
      .from("procurement_conversations")
      .select("id")
      .eq("id", file.conversation_id)
      .eq("restaurant_id", houseId);
    if (withholdsHouseLetters(callerRole)) {
      // r114 mail-r113-6: the same letters mail_thread_letters shows this
      // caller, so a vendor letter only. A team or guest letter's file is
      // "not in this house's mail" to staff, as its thread is.
      letterQuery = letterQuery
        .eq("kind", "vendor")
        .or(WITHHOLD_HOUSE_DRAFT)
        .or(WITHHOLD_HOUSE_CANCELLED);
    }
    const letterRes = await letterQuery.limit(1);
    if (letterRes.error) this.failed("attachment letter", letterRes.error);
    if (!((letterRes.data ?? []) as any[])[0]) {
      throw new NotFoundException(ATTACHMENT_NOT_FOUND);
    }

    if (typeof file.bytes_deleted_at === "string") {
      throw new GoneException(
        "This file was removed under the house's mail retention rule. Its name is kept with the letter.",
      );
    }
    if (typeof file.storage_path !== "string" || !file.storage_path) {
      throw new NotFoundException(ATTACHMENT_NOT_FOUND);
    }
    let url: string | null = null;
    try {
      const { data, error } = await this.db.storage
        .from(ATTACHMENT_BUCKET)
        .createSignedUrl(file.storage_path, ATTACHMENT_LINK_SECONDS);
      if (error) throw error;
      url = typeof data?.signedUrl === "string" ? data.signedUrl : null;
    } catch (e) {
      this.logger.error(
        `mail attachment link failed: ${(e as Error)?.message ?? "unknown"}`,
      );
    }
    if (!url) throw new ServiceUnavailableException(ATTACHMENT_LINK_FAILED);
    return {
      id: file.id,
      filename:
        typeof file.filename === "string" && file.filename.trim()
          ? file.filename
          : "A file with no name",
      mimeType: typeof file.mime_type === "string" ? file.mime_type : null,
      url,
      expiresInSeconds: ATTACHMENT_LINK_SECONDS,
    };
  }

  /** GET /mail/person/files: one page of the files a person's letters carried (r113 g2). */
  async personFiles(
    houseId: string,
    callerRole: string | null | undefined,
    withRaw: unknown,
    beforeRaw: unknown,
  ): Promise<MailPersonFiles> {
    return readPersonFiles(this.db, houseId, callerRole, withRaw, beforeRaw);
  }

  /**
   * Per person, the newest letter this reader was shown over that person's
   * threads (r36 mail gap 6), for the people whose newest letter came in:
   * only those can be new. Keyed by the list's person key (vendor, team or
   * guest; r111 mail-gap g4). One row per person, so a page never reads more
   * than a page. A failed read is logged and leaves `known` false, so the
   * page still answers and says nothing about what is new; the list matters
   * more than the mark.
   */
  private async seenByPerson(
    houseId: string,
    userId: string | null | undefined,
    personKeys: string[],
  ): Promise<{ known: boolean; through: Map<string, string> }> {
    const through = new Map<string, string>();
    if (typeof userId !== "string" || !UUID_RE.test(userId)) {
      return { known: false, through };
    }
    if (personKeys.length === 0) return { known: true, through };
    const { data, error } = await this.db.rpc("mail_seen_through_by_person", {
      p_restaurant_id: houseId,
      p_user_id: userId,
      p_person_keys: [...new Set(personKeys)],
    });
    if (error) {
      this.logger.error(`mail seen read failed: ${error.message}`);
      return { known: false, through };
    }
    for (const r of (data ?? []) as any[]) {
      if (typeof r.seen_through === "string") {
        through.set(String(r.person_key), r.seen_through);
      }
    }
    return { known: true, through };
  }

  /** The same, per thread of one person: one row per thread key on the page. */
  private async seenByThread(
    houseId: string,
    userId: string | null | undefined,
    personKey: string,
    threadKeys: string[],
  ): Promise<{ known: boolean; through: Map<string, string> }> {
    const through = new Map<string, string>();
    if (typeof userId !== "string" || !UUID_RE.test(userId)) {
      return { known: false, through };
    }
    if (threadKeys.length === 0) return { known: true, through };
    const { data, error } = await this.db
      .from("mail_thread_seen")
      .select("thread_key, seen_through")
      .eq("restaurant_id", houseId)
      .eq("user_id", userId)
      .eq("person_key", personKey)
      .in("thread_key", [...new Set(threadKeys)]);
    if (error) {
      this.logger.error(`mail seen read failed: ${error.message}`);
      return { known: false, through };
    }
    for (const r of (data ?? []) as any[]) {
      if (typeof r.seen_through === "string") {
        through.set(String(r.thread_key), r.seen_through);
      }
    }
    return { known: true, through };
  }

  /**
   * POST /mail/thread/seen (r36 mail gap 6): this person was shown this
   * thread through the letter at `through`. The SQL keeps the smaller of that
   * and the thread's real newest letter, and never moves a kept time back, so
   * a letter that came in after the screen was drawn stays new. Any member of
   * the house may keep their own marks; the person and the house are the
   * token's, never the request's.
   */
  async markSeen(
    houseId: string,
    userId: string | null | undefined,
    opts: { key?: unknown; with?: unknown; through?: unknown },
    callerRole?: string | null,
  ): Promise<MailSeenAnswer> {
    const key = typeof opts.key === "string" ? opts.key.trim() : "";
    if (!key || key.length > 500) {
      throw new BadRequestException("Name the thread to open.");
    }
    // A vendor, team or guest person (r111 mail-gap g4): the key the list drew.
    const personKey = seenKeyOf(opts.with);
    if (!personKey) {
      throw new BadRequestException("Name the thread's person.");
    }
    const through = mailSeenThroughOf(opts.through);
    if (typeof userId !== "string" || !UUID_RE.test(userId)) {
      throw new ForbiddenException(SEEN_NO_PERSON);
    }
    // A caller who reads vendors only is told a team or guest thread is not
    // there, exactly as GET /mail/threads answers them, and nothing is kept.
    if (!personKey.startsWith("vendor:") && withholdsHouseLetters(callerRole)) {
      throw new NotFoundException(SEEN_NOT_FOUND);
    }
    const { data, error } = await this.db.rpc("mail_thread_mark_seen", {
      p_restaurant_id: houseId,
      p_user_id: userId,
      p_person_key: personKey,
      p_thread_key: key,
      p_through: through,
    });
    if (error) {
      this.logger.error(`mail seen mark failed: ${error.message}`);
      throw new ServiceUnavailableException(SEEN_FAILED);
    }
    const kept = Array.isArray(data) ? data[0] : data;
    if (typeof kept !== "string") {
      throw new NotFoundException(SEEN_NOT_FOUND);
    }
    return { key, with: personKey, seenThrough: kept };
  }

  /**
   * POST /mail/thread/unseen (r111 mail-gap g5): this reader keeps this thread
   * as new again, "Mark as unread". The mark is personal, so every reader may
   * make it for the people they may read (staff, vendors only); it writes the
   * token's own row and no one else's. The SQL puts the mark just before the
   * thread's newest inbound letter; a thread with none, or not this house's,
   * is a 404 and nothing is written. The house and the reader are the token's.
   */
  async markUnseen(
    houseId: string,
    userId: string | null | undefined,
    opts: { key?: unknown; with?: unknown },
    callerRole?: string | null,
  ): Promise<MailSeenAnswer> {
    const key = typeof opts.key === "string" ? opts.key.trim() : "";
    if (!key || key.length > 500) {
      throw new BadRequestException("Name the thread to open.");
    }
    const personKey = seenKeyOf(opts.with);
    if (!personKey) {
      throw new BadRequestException("Name the thread's person.");
    }
    if (typeof userId !== "string" || !UUID_RE.test(userId)) {
      throw new ForbiddenException(SEEN_NO_PERSON);
    }
    if (!personKey.startsWith("vendor:") && withholdsHouseLetters(callerRole)) {
      throw new NotFoundException(SEEN_NOT_FOUND);
    }
    const { data, error } = await this.db.rpc("mail_thread_mark_unseen", {
      p_restaurant_id: houseId,
      p_user_id: userId,
      p_person_key: personKey,
      p_thread_key: key,
    });
    if (error) {
      this.logger.error(`mail unseen mark failed: ${error.message}`);
      throw new ServiceUnavailableException(UNSEEN_FAILED);
    }
    const kept = Array.isArray(data) ? data[0] : data;
    if (typeof kept !== "string") {
      throw new NotFoundException(UNSEEN_NOT_FOUND);
    }
    return { key, with: personKey, seenThrough: kept };
  }

  /**
   * "This letter needs no reply" (r28 mail gap 4), or taking that back. Only
   * the house's owner or manager may: the same line as the reply acts. The SQL
   * decides what may be marked (a letter of THIS house that it received) and
   * the house is the token's, never the request's. A mark settles the letter
   * and every earlier one of its thread; a later letter waits again.
   */
  async setNoReply(
    houseId: string,
    callerRole: string | null | undefined,
    userId: string | null | undefined,
    letterId: unknown,
    marked: boolean,
  ): Promise<MailNoReplyAnswer> {
    if (withholdsHouseLetters(callerRole)) {
      throw new ForbiddenException(NO_REPLY_NOT_YOURS);
    }
    const id = typeof letterId === "string" ? letterId.trim().toLowerCase() : "";
    if (!UUID_RE.test(id)) {
      throw new BadRequestException(NO_REPLY_NOT_FOUND);
    }
    const { data, error } = marked
      ? await this.db.rpc("mail_letter_mark_no_reply", {
          p_restaurant_id: houseId,
          p_conversation_id: id,
          p_marked_by:
            typeof userId === "string" && UUID_RE.test(userId) ? userId : null,
        })
      : await this.db.rpc("mail_letter_unmark_no_reply", {
          p_restaurant_id: houseId,
          p_conversation_id: id,
        });
    if (error) {
      this.logger.error(`mail no-reply mark failed: ${error.message}`);
      throw new ServiceUnavailableException(NO_REPLY_FAILED);
    }
    const outcome = Array.isArray(data) ? data[0] : data;
    switch (outcome) {
      case "marked":
        return { id, marked: true };
      case "unmarked":
      case "not_marked":
        return { id, marked: false };
      case "not_found":
        throw new NotFoundException(NO_REPLY_NOT_FOUND);
      case "not_received":
        throw new ConflictException(NO_REPLY_NOT_RECEIVED);
      default:
        // An answer this code does not know is not a success.
        this.logger.error(`mail no-reply mark: unknown outcome ${String(outcome)}`);
        throw new ServiceUnavailableException(NO_REPLY_FAILED);
    }
  }

  /**
   * The vendors waiting on the house, for the dashboard counter's "Vendor
   * replies waiting" register (r36 mail gap 7).
   *
   * That register counted `procurement_conversations.delivery_status =
   * 'pending'`, a value no writer sets, so it read 0 while Mail said "3
   * vendors are waiting on you". It now reads the two things Mail itself
   * reads: the count is `mail_inbox_summary.waiting_people` (the Mail header
   * and the tab badge), and the rows are the first `rows` people of
   * `list_mail_people` with `p_waiting_only`. Both come from
   * `mail_thread_states`, so "waiting" means one thing everywhere, "No reply
   * needed" marks included.
   *
   * No zone is passed: the waiting count does not depend on the house's day,
   * and a house with no zone must still be counted. Either read failing fails
   * the whole answer; the counter shows that register as not read, never 0.
   */
  async waitingVendors(
    houseId: string,
    callerRole: string | null | undefined,
    rows: number,
  ): Promise<{ count: number; people: MailPersonRow[] }> {
    const [sumRes, page] = await Promise.all([
      this.db.rpc("mail_inbox_summary", {
        p_restaurant_id: houseId,
        p_withhold_house_letters: withholdsHouseLetters(callerRole),
        p_zone: null,
      }),
      this.listPeople(houseId, callerRole, { waitingOnly: true, limit: rows, skipStoredKinds: true }),
    ]);
    if (sumRes.error) this.failed("waiting count", sumRes.error);
    const s = (
      Array.isArray(sumRes.data) ? sumRes.data[0] : sumRes.data
    ) as any;
    if (!s) this.failed("waiting count", { message: "no summary row" });
    const count = Number(s.waiting_people ?? 0);
    // The two reads are not one snapshot. A vendor who wrote between them is
    // in the rows but not the count; the count is never fewer than the rows.
    return { count: Math.max(count, page.people.length), people: page.people };
  }

  /**
   * The house's "Not now" snoozes of these vendors that are on or came back,
   * keyed `provider|thread_key`. A failed read fails the page, never "none".
   */
  private async snoozesOf(
    houseId: string,
    providerIds: string[],
  ): Promise<Map<string, MailNotNow>> {
    const out = new Map<string, MailNotNow>();
    const ids = [...new Set(providerIds.filter((p) => UUID_RE.test(String(p))))];
    if (!ids.length) return out;
    const { data, error } = await this.db.rpc("mail_thread_snooze_rows", {
      p_restaurant_id: houseId,
      p_provider_ids: ids,
    });
    if (error) this.failed("not now", error);
    for (const z of Array.isArray(data) ? (data as any[]) : []) {
      if ((z.state === "on" || z.state === "back") && typeof z.until === "string") {
        out.set(`${z.provider_id}|${z.thread_key}`, { until: z.until, state: z.state });
      }
    }
    return out;
  }

  /**
   * GET /mail/reminders (r112 g3): the caller's own "Remind me if silent"
   * letters that are still unanswered, oldest due first. A staff member sets
   * none, so has none; a failed read is a 503, never "no reminders".
   */
  async reminders(
    houseId: string,
    callerRole: string | null | undefined,
    userId: string | null | undefined,
    nowMs: number = Date.now(),
  ): Promise<SilentReminder[]> {
    if (withholdsHouseLetters(callerRole) || !userId) return [];
    try {
      return await myReminders(this.db, houseId, userId, nowMs);
    } catch (err) {
      this.logger.error(`mail reminders read failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new ServiceUnavailableException(REMIND_READ_FAILED);
    }
  }

  /** DELETE /mail/reminders/:id (r112 g3): drop one of the caller's own reminders. */
  async dropReminder(
    houseId: string,
    callerRole: string | null | undefined,
    userId: string | null | undefined,
    letterId: string,
  ): Promise<{ letterId: string; dropped: true }> {
    if (withholdsHouseLetters(callerRole) || !userId || !UUID_RE.test(letterId ?? "")) {
      throw new NotFoundException(REMIND_NOT_YOURS);
    }
    let ok: boolean;
    try {
      ok = await dropReminder(this.db, houseId, userId, letterId);
    } catch (err) {
      this.logger.error(`mail reminder drop failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new ServiceUnavailableException(REMIND_READ_FAILED);
    }
    if (!ok) throw new NotFoundException(REMIND_NOT_YOURS);
    return { letterId, dropped: true };
  }

  /**
   * POST / DELETE /mail/thread/not-now (r110 mail, DD-r109-13): put a vendor
   * thread off until a time on the house's clock, or take that back. Owner and
   * manager only; the thread must be this house's and this vendor's (SQL
   * refuses any other with P0002, said here as not found).
   */
  async setNotNow(
    houseId: string,
    callerRole: string | null | undefined,
    userId: string | null | undefined,
    opts: { key?: unknown; with?: unknown; choice?: unknown },
    on: boolean,
    nowMs: number = Date.now(),
  ): Promise<MailNotNowAnswer> {
    if (withholdsHouseLetters(callerRole)) {
      throw new ForbiddenException(NOT_NOW_NOT_YOURS);
    }
    const key = typeof opts.key === "string" ? opts.key.trim() : "";
    const withKey = typeof opts.with === "string" ? opts.with.trim() : "";
    const providerId = PERSON_KEY_RE.exec(withKey)?.[1]?.toLowerCase();
    if (!key || key.length > 500 || !providerId || !UUID_RE.test(providerId)) {
      throw new NotFoundException(NOT_NOW_NOT_FOUND);
    }
    const thread = { p_restaurant_id: houseId, p_provider_id: providerId, p_thread_key: key };
    if (!on) {
      const { error } = await this.db.rpc("clear_mail_thread_snooze", thread);
      if (error) {
        this.logger.error(`mail not now clear failed: ${error.message}`);
        throw new ServiceUnavailableException(NOT_NOW_FAILED);
      }
      return { key, with: `vendor:${providerId}`, until: null };
    }
    if (!isNotNowChoice(opts.choice)) {
      throw new BadRequestException(NOT_NOW_BAD_CHOICE);
    }
    let zone: string | null = null;
    if (needsHouseClock(opts.choice)) {
      try {
        zone = (await readHouseZone(this.db, houseId)).zone;
      } catch (e) {
        this.logger.error(`mail not now zone failed: ${(e as Error)?.message}`);
        throw new ServiceUnavailableException(NOT_NOW_FAILED);
      }
    }
    const until = notNowUntil(opts.choice, nowMs, zone);
    if (!until) throw new ConflictException(NOT_NOW_NO_CLOCK);
    const { error } = await this.db.rpc("set_mail_thread_snooze", {
      ...thread,
      p_until: until,
      p_set_by: typeof userId === "string" && UUID_RE.test(userId) ? userId : null,
    });
    if (error) {
      if ((error as { code?: string }).code === "P0002") {
        throw new NotFoundException(NOT_NOW_NOT_FOUND);
      }
      this.logger.error(`mail not now set failed: ${error.message}`);
      throw new ServiceUnavailableException(NOT_NOW_FAILED);
    }
    return { key, with: `vendor:${providerId}`, until };
  }

  async summary(
    houseId: string,
    callerRole: string | null | undefined,
  ): Promise<MailSummary> {
    const domain = (
      this.configService.get<string>("INBOUND_EMAIL_DOMAIN") || ""
    ).trim();
    // The house's day is read by the one rule every house-day reader uses
    // (common/house-day.ts): its own zone, else its country's only zone, else
    // none — never UTC (D7). A failed read of the house row is a failed
    // summary, never "no zone": that would make a database fault read as a
    // settings gap.
    let zone: HouseZone;
    try {
      zone = await readHouseZone(this.db, houseId);
    } catch (e) {
      this.failed("zone", { message: (e as Error)?.message });
    }
    const [sumRes, addrRes] = await Promise.all([
      this.db.rpc("mail_inbox_summary", {
        p_restaurant_id: houseId,
        p_withhold_house_letters: withholdsHouseLetters(callerRole),
        p_zone: zone.zone,
      }),
      // A plain read of the address that exists. It must never provision one:
      // InboundAddressService.addressFor inserts on read (QA M-12), so it is
      // deliberately not used here.
      domain
        ? this.db
            .from("restaurant_inbound_addresses")
            .select("address")
            .eq("restaurant_id", houseId)
            .eq("is_active", true)
            .order("created_at", { ascending: true })
            .limit(1)
        : Promise.resolve({ data: [] as any[], error: null }),
    ]);
    if (sumRes.error) this.failed("summary", sumRes.error);
    if (addrRes.error) this.failed("address", addrRes.error);
    const s = (
      Array.isArray(sumRes.data) ? sumRes.data[0] : sumRes.data
    ) as any;
    if (!s) this.failed("summary", { message: "no summary row" });
    const addr = ((addrRes.data ?? []) as any[])[0];
    return {
      waitingPeople: Number(s.waiting_people ?? 0),
      oldestWaitAt: s.oldest_wait_at ?? null,
      // Null only when the house has no zone: the SQL withholds the count
      // then, and so does this (a 0 would read as a quiet day).
      inToday: zone.zone === null || s.in_today == null ? null : Number(s.in_today),
      outToday: zone.zone === null || s.out_today == null ? null : Number(s.out_today),
      zone: { zone: zone.zone, source: zone.source },
      inLast30: Number(s.in_30d ?? 0),
      heldAtDoor: null,
      doors: {
        houseMailbox: { lastStoredAt: s.house_mailbox_last_at ?? null },
        whatsapp: { lastStoredAt: s.whatsapp_last_at ?? null },
        mudavymMail: { lastStoredAt: s.mudavym_mail_last_at ?? null },
      },
      address: {
        configured: Boolean(domain),
        address: typeof addr?.address === "string" ? addr.address : null,
      },
    };
  }
}
