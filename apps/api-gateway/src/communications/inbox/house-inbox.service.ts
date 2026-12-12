/**
 * The house's own inbox reaches the book.
 *
 * THE DECISION THIS ENFORCES (founder, 2026-09-04; ADR 0118, receive half)
 * ----------------------------------------------------------------------
 * The send grant stays send-only, ON CONDITION that the house can also RECEIVE
 * on its own mailbox and have the whole conversation there. Asked how the
 * house's inbox should reach the book, the founder answered: **"A second grant,
 * read-only, house-declared and person-consented."** So there are two grants,
 * each asking for one thing — `gmail_send` (2026-09-04, commit 9efef112) and
 * `gmail_read` (this build) — and a person who agreed to let letters LEAVE from
 * their mailbox has not thereby agreed to let it be READ.
 *
 * WHAT A VENDOR REPLY DOES TODAY, MEASURED ON THIS BRANCH
 * ------------------------------------------------------
 * One mailbox, shared by every restaurant on the deployment. Google Pub/Sub
 * pushes to `POST /communications/webhooks/gmail`
 * (`communications.controller.ts:1222`), which verifies the OIDC token, pulls
 * new messages by `historyId` through `GmailWatchService` — built on the
 * deployment's own `GMAIL_CLIENT_ID` / `GMAIL_REFRESH_TOKEN` — drops anything
 * whose `From` contains the deployment sender, and publishes
 * `email.inbound.received` on the `email.events` exchange (`:1331`). The
 * dedicated inbound-domain webhook publishes the SAME event
 * (`common/orchestrator/inbound-email.controller.ts:90`). Both land on
 * `RabbitMqBridgeService.handleInboundEmail`
 * (`common/orchestrator/rabbitmq-bridge.service.ts:528`, subscribed at `:225`),
 * which resolves the provider by `contact_email`, matches an order by
 * `gmail_thread_id` (falling back to the vendor's most recent non-terminal
 * order), dedupes on `gmail_message_id`, INSERTS the `procurement_conversations`
 * row at `:743`, persists attachments, runs the promotions extractor, notifies
 * the browser, and hands the row to `InboundResponderService.analyzeAndDraftReply`
 * — the understand -> guardrails -> staged-draft path, with the shadow triage
 * classification written onto `conversation_context.classification`
 * (`inbound-responder.service.ts:326`).
 *
 * THE MIRROR IS THAT FUNCTION, NOT A COPY OF IT
 * ---------------------------------------------
 * This reader does not write a `procurement_conversations` row. It publishes
 * `email.inbound.received` onto `email.events`, exactly as the other two
 * producers do, stamped with the `restaurant_id` it already knows from the
 * grant. `handleInboundEmail` is then the same function, running the same
 * dedupe, the same order matching, the same attachment persistence and the same
 * handoff to triage — so a house-mailbox reply IS a shared-mailbox reply, and
 * there is no second write path to drift.
 *
 * One write is its own (r109 mail-gap g1): a delivery notice is never filed as
 * a letter. It marks the house letter it is about, `email_headers.delivery`,
 * and only when it passes the g8 sender check and names a letter this house
 * sent (`house-inbox.dsn.ts`, `readNotices`).
 *
 * A copy would have been easier and is the thing this build most needed to
 * avoid: two inserts that agree today, and a vendor reply that six months from
 * now is triaged on one mailbox and silently is not on the other.
 *
 * WHAT BOUNDS THE READ — TWO BOUNDS, AND BOTH ARE LOAD-BEARING
 * ------------------------------------------------------------
 *  1. **The query.** Every `users/me/messages` request carries
 *     `from:(a@x OR b@y ...)` built from THIS house's vendor book — the same
 *     `HouseLettersService.book()` the composer may write to. An empty book
 *     issues no request at all.
 *  2. **The post-check.** Gmail's `from:` operator matches display names and
 *     partial tokens, not just exact addresses, so the query alone is a filter
 *     and not a guarantee. Every message that comes back has its `From` parsed
 *     and compared to the book set exactly; anything else is DISCARDED before
 *     its body is published, logged or stored, and counted as discarded.
 *     `house-inbox.spec.ts` proves the discard against a message Gmail returned
 *     but the book does not hold.
 *
 * NOTHING FROM BEFORE CONSENT IS EVER READ. The first tick for a grant SEEDS
 * the cursor at `now` and reads nothing. Switching the reader on therefore does
 * not sweep a person's mail history into the house's book — it starts the
 * record from the moment they agreed. That is a privacy property first and a
 * quota property second, and it is why `started_at` is stored beside the cursor.
 *
 * THE CURSOR IS A ROW, NOT A CACHE KEY. `GmailWatchService` keeps the shared
 * mailbox's `historyId` in Redis under a 7-day TTL
 * (`gmail-watch.service.ts:29,179`); a lost key there means a re-sync of one
 * mailbox. A lost cursor here would mean re-reading a person's mail, so it is a
 * durable row per grant (`house_inbox_cursors`, migration 20260905020000).
 *
 * WHY `messages.list` AND NOT `history.list`. `history.list` costs 2 quota
 * units against `messages.list`'s 5 and is exactly incremental, which makes it
 * the obvious choice — and it is wrong here. `history.list` takes no `q`: it
 * returns every change in the mailbox, so deciding which ones concern a vendor
 * would mean fetching metadata for the person's whole mail flow and throwing
 * most of it away. That is precisely the read this grant promises not to make.
 * A bounded `q` at 5 units is cheaper in the only currency that matters.
 *
 * REVOCATION STOPS IT ON THE NEXT TICK. The token comes from
 * `IntegrationsOauthService.getAccessToken`, the one door ADR 0114's house
 * revocation is enforced at (`integrations-oauth.service.ts:926-938`). A manager
 * who stops the house using a grant makes the next tick throw `Forbidden`, which
 * is recorded in words and reads nothing. A person who disconnects sets
 * `revoked_at`, and the enumeration below never sees the row again.
 */

import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../../database/database.service";
import { grantNamesNotices } from "./house-inbox-notice-terms";
import { OrchestratorService } from "../../common/orchestrator/orchestrator.service";
import { IntegrationsOauthService } from "../../integrations/integrations-oauth.service";
import { HouseLettersService } from "../letters/house-letters.service";
import {
  GMAIL_READ_ALL_INTEGRATION_ID,
  GMAIL_READ_INTEGRATION_ID,
  GMAIL_READ_SCOPE,
  HOUSE_INBOX_FLAG,
  isHouseInboxReadEnabled,
  READING_INTEGRATION_IDS,
} from "./house-inbox-flag";
import { isLiveMembership } from "../../common/tenant/live-membership";
import {
  addressesInHeader,
  addressInFromHeader,
  extractEmailContent,
  fromHeader,
  headerValue,
  inboundHeaderMap,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_B64_LEN,
  type GmailPayloadPart,
} from "../gmail-mime";
import { decodeEncodedWords } from "../inbound-headers";
import { ingressAuthenticationResults } from "../sender-authentication";
import {
  deliveryMark,
  noticeQuery,
  noticeSenderChecked,
  parseNotice,
  replacesMark,
  type DeliveryMark,
  type NoticePart,
} from "./house-inbox.dsn";

/**
 * The scope, the integration id and the switch live in `house-inbox-flag.ts`,
 * which `HouseSenderService` also imports; re-exported here so the reader's
 * public surface is one import for its callers and its spec.
 */
export {
  GMAIL_READ_SCOPE,
  GMAIL_READ_INTEGRATION_ID,
  GMAIL_READ_ALL_INTEGRATION_ID,
  HOUSE_INBOX_FLAG,
} from "./house-inbox-flag";

/**
 * Once every five minutes, and the number is measured rather than picked.
 *
 * GMAIL'S PUBLISHED QUOTA (developers.google.com/workspace/gmail/api/reference/quota,
 * fetched 2026-09-04): **80,000,000 quota units per day per project** and
 * **6,000 quota units per minute per user per project**. Unit costs:
 * `messages.list` 5, `messages.get` 20, `messages.attachments.get` 20,
 * `history.list` 2, `messages.send` 100.
 *
 * ONE TICK for one grant costs `5 x (number of address chunks)` for the listing,
 * plus `20` for each message admitted, plus `20` for each attachment fetched.
 *
 *  - **Idle** (a house with up to 25 vendors and no new mail): 5 units.
 *    At 288 ticks a day that is **1,440 units per grant per day** — 0.0018% of
 *    the project's daily 80,000,000.
 *  - **Busy** (50 vendor replies in a day, 10 carrying an attachment):
 *    1,440 + 50x20 + 10x20 = **2,640 units per grant per day**.
 *  - **A large book** (500 vendors = 20 chunks): 20x5 = 100 units per tick,
 *    28,800 per day. Still nothing against 80,000,000, and 100 units in a
 *    minute is 1.7% of the 6,000-per-user-per-minute ceiling.
 *  - **The per-minute ceiling** is the one that actually binds, and it binds per
 *    user. The worst tick this code can produce is `MAX_MESSAGES_PER_TICK` (250)
 *    messages each with three attachments: 250x20 + 750x20 = 20,000 units, which
 *    EXCEEDS 6,000/minute. That tick cannot occur in normal operation — the
 *    cursor seeds at `now`, so there is no historical backlog to drain — but it
 *    is why `MAX_MESSAGES_PER_TICK` exists at all and why 429s are recorded in
 *    words instead of retried in a loop.
 *
 * WHY NOT ONE MINUTE. Five times the listing cost for a reply nobody acts on any
 * sooner: an inbound reply is analysed and a draft is STAGED for a human, and
 * even the autonomous path holds it for a two-minute window
 * (`AUTO_SEND_UNDO_MS`). Four extra minutes of latency buys nothing a person
 * would notice, and one minute would put an idle grant at 7,200 units a day for
 * the same zero messages.
 *
 * WHY NOT FIFTEEN. A vendor who replies and telephones ten minutes later would
 * find the house had not seen the mail, and the whole point of the grant is that
 * the house sees it rather than one person's inbox.
 */
export const HOUSE_INBOX_CRON = "*/5 * * * *";
export const HOUSE_INBOX_INTERVAL_MINUTES = 5;

/**
 * 'Check now' (DD-r106-9 / DD-r108-47): a person may ask for one read sooner,
 * at most once a minute per grant. The floor and the lease both live in
 * `house_inbox_cursors` (migration check_now_reads_the_house_mailbox_once_a_minute_at_most),
 * never in this process, because gateway instances do not share memory.
 */
export const READ_NOW_FLOOR_SECONDS = 60;
/**
 * How long one read holds its grant. Shorter than the 5-minute interval, so a
 * read that died costs at most one skipped run; far longer than a real read
 * (250 messages at a few hundred ms each).
 */
export const READ_LEASE_SECONDS = 270;
/**
 * A read that is still going pushes its lease out this often, so no read, however
 * slow Gmail is, outlives the lease it holds and overlaps the next one.
 */
export const READ_LEASE_RENEW_SECONDS = 60;
/** One Gmail request is given this long; a hung one fails the read rather than holding the lease. */
export const GMAIL_GET_TIMEOUT_MS = 20_000;

/** The lease was taken over by another read: this one stops and leaves the cursor to the new holder. */
class LeaseLostError extends Error {}

/**
 * Addresses per `from:(...)` clause. Gmail's `q` travels in the query string;
 * 25 addresses is roughly 600 characters, which keeps every request well inside
 * the practical URL length whatever a vendor's address looks like. More chunks
 * cost 5 units each and nothing else, so the bound is on length, not on money.
 */
export const BOOK_CHUNK_SIZE = 25;

/** Pages of 100 ids per chunk per tick, and messages fetched per grant per tick. */
export const MAX_PAGES_PER_CHUNK = 3;
export const MAX_MESSAGES_PER_TICK = 250;

/**
 * The wider reader lists ids across pages (100 per page, 5 quota units each)
 * until Gmail has no more, and refuses to guess past this many pages. See
 * `listSinceAll` for why it must see the whole listing.
 */
export const MAX_PAGES_ALL = 50;

/** The tabs the wide query leaves out; the vendor query beside it does not (r103 mail-2). */
export const WIDE_CATEGORY_BOUND =
  "-category:promotions -category:social -category:forums -category:updates";

/** Once a day: the stored guest rows the newsletter tabs left behind (r104 mail-2). */
export const CATEGORY_CLEAN_CRON = "40 3 * * *";

/** The four tabs `WIDE_CATEGORY_BOUND` leaves out, one per `category:` query. */
export const NEWSLETTER_CATEGORIES = [
  "promotions",
  "social",
  "updates",
  "forums",
] as const;

/** Stored rows read per request: the API's `max_rows` is 1000, so a longer read is cut silently. */
const STORED_PAGE = 1000;
/** Ids per delete filter: hundreds of UUIDs in one `in.()` is a URL tens of KB long. */
const DELETE_CHUNK = 200;
/** One Gmail listing covers this much time, so no listing grows with the age of the oldest row. */
const CLEAN_WINDOW_MS = 30 * 86_400_000;

/** What one wide grant's cleanup did, in words. A failed step says so; it is never a zero. */
export interface CategoryCleanOutcome {
  connectionId: string;
  restaurantId: string | null;
  /** Stored guest rows of this grant that were checked. */
  considered: number;
  deleted: number;
  error: string | null;
  says: string;
}

/** Who a message in a wider read is from, relative to THIS house. */
export type MailKind = "vendor" | "team" | "guest";

/**
 * A sender's kind. A book address is a vendor even if the same person is also
 * a member (the vendor's reply must reach the order it answers); a member who
 * is not in the book is team; everyone else is a guest.
 */
export function classifySender(
  sender: string,
  book: ReadonlySet<string>,
  team: ReadonlySet<string>,
): MailKind {
  if (book.has(sender)) return "vendor";
  if (team.has(sender)) return "team";
  return "guest";
}

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1";

export interface GrantReadOutcome {
  connectionId: string;
  restaurantId: string | null;
  /** What happened, in words. Never a bare boolean, never a silent skip. */
  outcome:
    | "seeded"
    | "read"
    | "flag_off"
    | "no_house"
    | "empty_book"
    | "superseded"
    | "house_revoked"
    | "busy"
    | "too_soon"
    /** A first run that lost the first-cursor insert to another press: that read happened a moment ago. */
    | "seeded_by_another"
    | "error";
  says: string;
  bookAddresses: number;
  listed: number;
  admitted: number;
  discarded: number;
  mirrored: number;
  cursorAdvancedTo: number | null;
  /** On `too_soon` and `seeded_by_another`: seconds until this grant takes a press again (0 for the run). */
  waitSeconds?: number;
}

export interface InboxReadRun {
  at: string;
  grants: number;
  mirrored: number;
  discarded: number;
  outcomes: GrantReadOutcome[];
  /** A run that could not enumerate grants at all. Not the same as zero grants. */
  error: string | null;
}

/** What a person's 'Check now' did, said plainly (POST communications/letters/reader/check). */
export interface ReadNowResult {
  /** `read`: at least one grant was read. `too_soon` / `busy`: refused, nothing read. */
  outcome: "read" | "too_soon" | "busy" | "no_grant" | "error";
  /** Seconds until a press would be taken, when refused for the floor. */
  retryAfterSeconds: number;
  mirrored: number;
  says: string;
  outcomes: GrantReadOutcome[];
}

/** The lease a read took on one grant's cursor row. */
type ReadLease =
  | { kind: "held"; token: string }
  | { kind: "no_cursor" }
  | { kind: "busy" }
  | { kind: "too_soon"; waitSeconds: number }
  | { kind: "error"; message: string };

interface GmailListed {
  id: string;
  threadId?: string;
}

@Injectable()
export class HouseInboxService {
  private readonly logger = new Logger(HouseInboxService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly orchestrator: OrchestratorService,
    private readonly oauth: IntegrationsOauthService,
    private readonly letters: HouseLettersService,
  ) {}

  // ==========================================================================
  // The switch
  // ==========================================================================

  /**
   * Read `enable_house_inbox_read`; default OFF unless explicitly enabled.
   * The one implementation, shared with the sender line (`house-inbox-flag.ts`).
   */
  async isEnabled(restaurantId: string): Promise<boolean> {
    return isHouseInboxReadEnabled(this.db.client, restaurantId);
  }

  // ==========================================================================
  // The tick
  // ==========================================================================

  /**
   * One pass over every live `gmail_read` grant on this deployment.
   *
   * Enumerated from the GRANTS rather than from the tenant list, because a grant
   * is the only thing that proves a person consented. A restaurant with the flag
   * on and no grant is read exactly as much as one with neither: not at all.
   */
  async readDue(nowMs = Date.now()): Promise<InboxReadRun> {
    const at = new Date(nowMs).toISOString();
    const { data, error } = await this.db.client
      .from("integration_oauth_connections")
      .select("id, user_id, restaurant_id, integration_id, scopes, revoked_at")
      .in("integration_id", [...READING_INTEGRATION_IDS])
      .is("revoked_at", null);

    if (error) {
      // Not "no grants". We could not find out.
      this.logger.error(
        `House inbox: the grant list could not be read — ${error.message}`,
      );
      return {
        at,
        grants: 0,
        mirrored: 0,
        discarded: 0,
        outcomes: [],
        error: `The list of reading grants could not be read (${error.message}), so no house was read this run. This is a failed read, not an absence of grants.`,
      };
    }

    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    const outcomes = await this.readGrants(rows, nowMs, 0);

    return {
      at,
      grants: rows.length,
      mirrored: outcomes.reduce((n, o) => n + o.mirrored, 0),
      discarded: outcomes.reduce((n, o) => n + o.discarded, 0),
      outcomes,
      error: null,
    };
  }

  /**
   * 'Check now': one read of THIS house's grants, sooner than the 5-minute run.
   * The same grants, the same scope rule, the same vendor-book bound and the
   * same lease as the run; the only difference is the 60 s floor, held in the
   * database. A press refused for the floor or for a read already in progress
   * reads nothing.
   */
  async readNow(restaurantId: string, nowMs = Date.now()): Promise<ReadNowResult> {
    const { data, error } = await this.db.client
      .from("integration_oauth_connections")
      .select("id, user_id, restaurant_id, integration_id, scopes, revoked_at")
      .eq("restaurant_id", restaurantId)
      .in("integration_id", [...READING_INTEGRATION_IDS])
      .is("revoked_at", null);
    if (error) {
      return {
        outcome: "error",
        retryAfterSeconds: 0,
        mirrored: 0,
        outcomes: [],
        says: `The house's reading grants could not be read (${error.message}), so nothing was read. This is a failed read, not an absence of grants.`,
      };
    }
    const rows = ((data ?? []) as unknown as Record<string, unknown>[]).filter(
      (r) => String(r.restaurant_id ?? "") === restaurantId,
    );
    if (rows.length === 0) {
      return {
        outcome: "no_grant",
        retryAfterSeconds: 0,
        mirrored: 0,
        outcomes: [],
        says: "Nobody in this house has connected a mailbox for reading, so there is nothing to check.",
      };
    }
    const outcomes = await this.readGrants(rows, nowMs, READ_NOW_FLOOR_SECONDS);
    const mirrored = outcomes.reduce((n, o) => n + o.mirrored, 0);
    if (outcomes.some((o) => o.outcome === "read" || o.outcome === "seeded")) {
      // A grant that was not read is said, never dropped from the sentence: a
      // failed read must not be worded as "nothing new". A first press on a
      // fresh grant reads nothing by design and says so.
      const read = outcomes.some((o) => o.outcome === "read");
      const notRead = outcomes
        .filter((o) => !["read", "seeded", "too_soon"].includes(o.outcome))
        .map((o) => ` But a mailbox could not be read: ${o.says}`)
        .join("");
      const head = !read
        ? "Reading this mailbox starts now. Nothing older than this moment is read, so there is nothing to show yet."
        : mirrored === 0
          ? "Checked. Nothing new has arrived."
          : `Checked. ${mirrored} new ${mirrored === 1 ? "letter was" : "letters were"} filed.`;
      return {
        outcome: "read",
        retryAfterSeconds: 0,
        mirrored,
        outcomes,
        says: head + notRead,
      };
    }
    // A first run another press seeded is a press inside the minute too, in its own words.
    const another = outcomes.find((o) => o.outcome === "seeded_by_another");
    const waits = (o: GrantReadOutcome) => o.outcome === "too_soon" || (o.outcome === "seeded_by_another" && (o.waitSeconds ?? 0) > 0);
    const wait = Math.max(0, ...outcomes.map((o) => (waits(o) ? (o.waitSeconds ?? 0) : 0)));
    if (outcomes.some(waits)) {
      return {
        outcome: "too_soon",
        retryAfterSeconds: Math.max(1, wait),
        mirrored: 0,
        outcomes,
        says: another
          ? `${another.says} Check again in ${Math.max(1, wait)} s.`
          : `The mailbox was read less than a minute ago. Check again in ${Math.max(1, wait)} s.`,
      };
    }
    if (outcomes.some((o) => o.outcome === "busy" || o.outcome === "seeded_by_another")) {
      return {
        outcome: "busy",
        retryAfterSeconds: 0,
        mirrored: 0,
        outcomes,
        says: another?.says ?? "The mailbox is being read right now. Its letters will show when that read ends.",
      };
    }
    // Switched off, an empty book, a revoked or failing grant: each says why.
    return {
      outcome: "error",
      retryAfterSeconds: 0,
      mirrored: 0,
      outcomes,
      says: outcomes[0]?.says ?? "Nothing was read.",
    };
  }

  /**
   * A verified Gmail push named this grant's mailbox (DD-r115-11): read THIS
   * grant now, by the 5-minute run's rules (same scope rule, same book bound,
   * same lease, no press floor). A grant revoked or switched to another house
   * since the push is not read; that is said, never skipped.
   */
  async readPushed(connectionId: string, restaurantId: string, nowMs = Date.now()): Promise<GrantReadOutcome[]> {
    const { data, error } = await this.db.client
      .from("integration_oauth_connections")
      .select("id, user_id, restaurant_id, integration_id, scopes, revoked_at")
      .eq("id", connectionId)
      .eq("restaurant_id", restaurantId)
      .in("integration_id", [...READING_INTEGRATION_IDS])
      .is("revoked_at", null);
    if (error) throw new Error(`the pushed grant could not be read (${error.message})`);
    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    return this.readGrants(rows, nowMs, 0);
  }

  /**
   * The rules every read applies to a list of grants, the run's and a press's.
   * `floorSeconds` 0 is the 5-minute run; above 0 is a person's press.
   */
  private async readGrants(
    rows: Record<string, unknown>[],
    nowMs: number,
    floorSeconds: number,
  ): Promise<GrantReadOutcome[]> {
    const outcomes: GrantReadOutcome[] = [];

    // A person who holds BOTH the vendor-only and the wider grant in one house
    // is read through the wider one only. Reading the same mailbox twice would
    // cost quota and, worse, let whichever grant ran first own the row that
    // revoking the other would not delete.
    const wideKeys = new Set(
      rows
        .filter((r) => r.integration_id === GMAIL_READ_ALL_INTEGRATION_ID)
        .map((r) => `${String(r.user_id)}|${String(r.restaurant_id ?? "")}`),
    );

    for (const row of rows) {
      if (
        row.integration_id === GMAIL_READ_INTEGRATION_ID &&
        wideKeys.has(`${String(row.user_id)}|${String(row.restaurant_id ?? "")}`)
      ) {
        outcomes.push(
          this.blank(row, "superseded", {
            says: `This person also holds ${GMAIL_READ_ALL_INTEGRATION_ID} for this house, which reads the same mailbox, so this vendor-only grant was not read separately.`,
          }),
        );
        continue;
      }
      // The stored scope decides, not the id. A row recorded under this
      // integration that does not carry the scope is not a reading grant, and
      // treating the id as the answer is the flag-instead-of-scope mistake ADR
      // 0118 D1 refuses on the sending side.
      const scopes = Array.isArray(row.scopes) ? (row.scopes as string[]) : [];
      if (!scopes.includes(GMAIL_READ_SCOPE)) {
        outcomes.push(
          this.blank(row, "error", {
            says: `This grant is recorded as ${String(row.integration_id)} but its stored scopes do not include ${GMAIL_READ_SCOPE}, so nothing was read against it. A grant counts by what the person consented to, never by what the row is called.`,
          }),
        );
        continue;
      }
      outcomes.push(await this.readOneGrantLeased(row, nowMs, floorSeconds));
    }
    return outcomes;
  }

  /**
   * One grant, under its lease. The lease is taken before anything else is
   * read and released when the read ends, whichever way it ends, so two reads
   * of one grant never overlap: the second finds it held and leaves it.
   */
  private async readOneGrantLeased(
    row: Record<string, unknown>,
    nowMs: number,
    floorSeconds: number,
  ): Promise<GrantReadOutcome> {
    const connectionId = String(row.id);
    const restaurantId = row.restaurant_id ? String(row.restaurant_id) : null;
    // A grant with no house is refused by readOneGrant before any read.
    if (!restaurantId) return this.readOneGrant(row, nowMs);

    const lease = await this.claimRead(connectionId, restaurantId, floorSeconds);
    if (lease.kind === "error") {
      return this.blank(row, "error", {
        says: `Whether another read holds this grant could not be checked (${lease.message}), so nothing was read: reading without the lease could file a letter twice.`,
      });
    }
    if (lease.kind === "busy") {
      return this.blank(row, "busy", {
        says: "Another read holds this grant right now, so this one left it alone. Nothing is filed twice.",
      });
    }
    if (lease.kind === "too_soon") {
      return this.blank(row, "too_soon", {
        says: `This mailbox was read less than ${floorSeconds} s ago, so it was not read again.`,
        waitSeconds: lease.waitSeconds,
      });
    }
    try {
      return await this.readOneGrant(row, nowMs, floorSeconds, lease.kind === "held" ? lease.token : undefined);
    } finally {
      if (lease.kind === "held") await this.releaseRead(connectionId, lease.token);
    }
  }

  /** The lease, from the one atomic claim in the database. */
  private async claimRead(
    connectionId: string,
    restaurantId: string,
    floorSeconds: number,
  ): Promise<ReadLease> {
    const { data, error } = await this.db.client.rpc("house_inbox_claim_read", {
      p_connection_id: connectionId,
      p_restaurant_id: restaurantId,
      p_floor_seconds: floorSeconds,
      p_lease_seconds: READ_LEASE_SECONDS,
    });
    if (error) return { kind: "error", message: error.message };
    const r = (data ?? {}) as Record<string, unknown>;
    if (r.claimed === true && typeof r.token === "string") {
      return { kind: "held", token: r.token };
    }
    if (r.claimed === false && r.exists === false) return { kind: "no_cursor" };
    if (r.claimed === false && r.busy === true) return { kind: "busy" };
    if (r.claimed === false && r.exists === true) {
      const w = Number(r.wait_seconds);
      return floorSeconds > 0
        ? { kind: "too_soon", waitSeconds: Number.isFinite(w) ? w : floorSeconds }
        : { kind: "busy" };
    }
    return { kind: "error", message: "the claim answered in a shape this reader does not know" };
  }

  /** Pushes the lease out, only if this read still holds it. False means another read has it now. */
  private async renewRead(connectionId: string, token: string): Promise<boolean> {
    const { data, error } = await this.db.client
      .from("house_inbox_cursors")
      .update({ reading_until: new Date(Date.now() + READ_LEASE_SECONDS * 1000).toISOString() })
      .eq("connection_id", connectionId)
      .eq("reading_token", token)
      .select("connection_id");
    if (error) throw new Error(`the read lease could not be renewed (${error.message})`);
    return Array.isArray(data) && data.length > 0;
  }

  /** Clears the lease, only if this read still holds it. */
  private async releaseRead(connectionId: string, token: string): Promise<void> {
    const { error } = await this.db.client
      .from("house_inbox_cursors")
      .update({ reading_until: null, reading_token: null })
      .eq("connection_id", connectionId)
      .eq("reading_token", token);
    if (error) {
      // The lease expires on its own; the next run is late, never doubled.
      this.logger.error(
        `House inbox: the read lease for ${connectionId} could not be released — ${error.message}`,
      );
    }
  }

  /**
   * DELETE THE GUEST ROWS THE NEWSLETTER TABS LEFT BEHIND (r104 mail-2,
   * DD-r102-2 stored-row cleanup). The bound on the wide query (r103 mail-2)
   * only stops NEW newsletters. Rows filed before it carry no category, so each
   * wide grant's stored guest rows are matched, by `gmail_message_id`, against
   * what Gmail lists under the four `category:` queries.
   *
   * Only a row stored as `guest` goes, and the delete itself filters on kind
   * again: a vendor row (a price list in Promotions) and a team row are never
   * selected, and are never deleted even if their id is listed. A listing that
   * cannot be read or cannot be proven whole deletes nothing for that grant.
   */
  async cleanCategoryGuestRows(): Promise<{
    outcomes: CategoryCleanOutcome[];
    error: string | null;
  }> {
    const { data, error } = await this.db.client
      .from("integration_oauth_connections")
      .select("id, user_id, restaurant_id")
      .eq("integration_id", GMAIL_READ_ALL_INTEGRATION_ID)
      .is("revoked_at", null);
    if (error) {
      return {
        outcomes: [],
        error: `The list of wider reading grants could not be read (${error.message}), so no stored mail was checked. This is a failed read, not an absence of grants.`,
      };
    }
    const outcomes: CategoryCleanOutcome[] = [];
    for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
      outcomes.push(await this.cleanOneGrant(row));
    }
    return { outcomes, error: null };
  }

  private async cleanOneGrant(
    row: Record<string, unknown>,
  ): Promise<CategoryCleanOutcome> {
    const connectionId = String(row.id);
    const restaurantId = row.restaurant_id ? String(row.restaurant_id) : null;
    const fail = (considered: number, why: string): CategoryCleanOutcome => ({
      connectionId,
      restaurantId,
      considered,
      deleted: 0,
      error: why,
      says: `${why} Nothing was deleted.`,
    });
    if (!restaurantId) {
      return fail(0, "This grant carries no restaurant, so its stored mail was not checked.");
    }
    if (!(await this.isEnabled(restaurantId))) {
      return {
        connectionId,
        restaurantId,
        considered: 0,
        deleted: 0,
        error: null,
        says: `${HOUSE_INBOX_FLAG} is not on for this restaurant, so Gmail was not asked and nothing was deleted.`,
      };
    }
    // Every stored guest row of the grant, a page at a time: the API returns at most
    // `max_rows` (1000) per read, and a grant that filed the newsletter flood holds more.
    // Ordered by id so the pages do not overlap; a short page is the last.
    const stored: Array<Record<string, unknown>> = [];
    for (let from = 0; ; from += STORED_PAGE) {
      const { data: page, error: storedError } = await this.db.client
        .from("procurement_conversations")
        .select("id, gmail_message_id, received_at")
        .eq("restaurant_id", restaurantId)
        .eq("mirrored_by_grant_id", connectionId)
        .eq("kind", "guest")
        .not("gmail_message_id", "is", null)
        .order("id", { ascending: true })
        .range(from, from + STORED_PAGE - 1);
      if (storedError) {
        return fail(
          stored.length,
          `The guest messages stored for this grant could not be read (${storedError.message}).`,
        );
      }
      const got = (page ?? []) as unknown as Array<Record<string, unknown>>;
      stored.push(...got);
      if (got.length < STORED_PAGE) break;
    }
    const guests = stored as unknown as Array<{
      id: string;
      gmail_message_id: string;
      received_at: string | null;
    }>;
    if (!guests.length) {
      return {
        connectionId,
        restaurantId,
        considered: 0,
        deleted: 0,
        error: null,
        says: "No guest message is stored for this grant, so there was nothing to check.",
      };
    }
    const stamps = guests
      .map((g) => Date.parse(String(g.received_at ?? "")))
      .filter((n) => Number.isFinite(n));
    // A row whose date cannot be read could be older than any query we ask, so
    // it is a failed read rather than a guess at where to start.
    if (stamps.length !== guests.length) {
      return fail(
        guests.length,
        "A stored guest message has no readable date, so the Gmail listing could not be bounded.",
      );
    }
    let token: string;
    try {
      token = await this.oauth.getAccessToken(
        String(row.user_id),
        restaurantId,
        GMAIL_READ_ALL_INTEGRATION_ID,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return fail(guests.length, `The grant's token could not be obtained (${message}).`);
    }

    // Each category is listed one 30-day window at a time, and only for windows that hold a
    // stored row, so one listing is bounded by a month of a category and not by everything
    // since the oldest row. One day of margin each side: Gmail's `after:`/`before:` are
    // second-granular and a stored date is the message's own.
    const windows = [...new Set(stamps.map((n) => Math.floor(n / CLEAN_WINDOW_MS)))].sort((x, y) => x - y);
    const listed = new Set<string>();
    try {
      for (const w of windows) {
        const after = Math.floor((w * CLEAN_WINDOW_MS) / 1000) - 86_400;
        const before = Math.floor(((w + 1) * CLEAN_WINDOW_MS) / 1000) + 86_400;
        for (const category of NEWSLETTER_CATEGORIES) {
          const ids = await this.listEveryPage(
            token,
            `category:${category} after:${after} before:${before} -in:sent -in:drafts`,
          );
          for (const m of ids) listed.add(m.id);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return fail(guests.length, `A category listing could not be read whole (${message}).`);
    }

    const doomed = guests
      .filter((g) => listed.has(g.gmail_message_id))
      .map((g) => g.id);
    if (!doomed.length) {
      return {
        connectionId,
        restaurantId,
        considered: guests.length,
        deleted: 0,
        error: null,
        says: `Checked ${guests.length} stored guest message${guests.length === 1 ? "" : "s"} against Promotions, Social, Updates and Forums; none was there.`,
      };
    }
    // Attachment rows go with the row (ON DELETE CASCADE); a guest's attachment
    // bytes were never fetched. The kind filter is repeated on the delete.
    // In chunks: one filter of hundreds of ids is a URL tens of KB long.
    let deleted = 0;
    for (let i = 0; i < doomed.length; i += DELETE_CHUNK) {
      const { data: gone, error: goneError } = await this.db.client
        .from("procurement_conversations")
        .delete()
        .in("id", doomed.slice(i, i + DELETE_CHUNK))
        .eq("kind", "guest")
        .select("id");
      if (goneError) {
        return fail(
          guests.length,
          `The guest messages from the newsletter tabs could not be deleted (${goneError.message}). ${deleted} deleted before it failed.`,
        );
      }
      deleted += (gone ?? []).length;
    }
    return {
      connectionId,
      restaurantId,
      considered: guests.length,
      deleted,
      error: null,
      says: `Checked ${guests.length} stored guest message${guests.length === 1 ? "" : "s"}; ${deleted} came from Promotions, Social, Updates or Forums and ${deleted === 1 ? "was" : "were"} deleted. Vendor and team mail was not touched.`,
    };
  }

  private blank(
    row: Record<string, unknown>,
    outcome: GrantReadOutcome["outcome"],
    over: Partial<GrantReadOutcome> & { says: string },
  ): GrantReadOutcome {
    return {
      connectionId: String(row.id),
      restaurantId: row.restaurant_id ? String(row.restaurant_id) : null,
      outcome,
      bookAddresses: 0,
      listed: 0,
      admitted: 0,
      discarded: 0,
      mirrored: 0,
      cursorAdvancedTo: null,
      ...over,
    };
  }

  private async readOneGrant(
    row: Record<string, unknown>,
    nowMs: number,
    floorSeconds = 0,
    leaseToken?: string,
  ): Promise<GrantReadOutcome> {
    const connectionId = String(row.id);
    const userId = String(row.user_id);
    const restaurantId = row.restaurant_id ? String(row.restaurant_id) : null;
    // WHICH PROMISE THE PERSON ACCEPTED decides how wide this grant reads: the
    // id it is recorded under, never the scope (both ask Google for the same
    // `gmail.readonly`). Only `gmail_read_all` reads past the vendor book.
    const wide = row.integration_id === GMAIL_READ_ALL_INTEGRATION_ID;
    const integrationId = wide
      ? GMAIL_READ_ALL_INTEGRATION_ID
      : GMAIL_READ_INTEGRATION_ID;

    // A grant with no recorded house has no book to bound against and no tenant
    // to write into. It is NOT dropped silently: G21's rule is that a null
    // restaurant means "never recorded", not "no house", and the surface has to
    // be able to say so.
    if (!restaurantId) {
      return this.blank(row, "no_house", {
        says: "This reading grant carries no restaurant, so there is no vendor book to bound it by and no house to file a reply in. It was not read. Reconnect it from inside a restaurant to record one.",
      });
    }

    if (!(await this.isEnabled(restaurantId))) {
      return this.blank(row, "flag_off", {
        says: `A person in this house has consented to reading, but ${HOUSE_INBOX_FLAG} is not on for this restaurant, so nothing was read. Consent and the switch are two different facts and both are required.`,
      });
    }

    // The book, first — and a failed book read is an error, never an empty
    // book. `book()` throws rather than returning [] for exactly this reason:
    // an unreadable book and an empty one look identical downstream, and the
    // second one would silently read NOTHING while reporting a clean run.
    let addresses: string[];
    try {
      const entries = await this.letters.book(restaurantId);
      addresses = Array.from(
        new Set(entries.map((e) => e.email.trim().toLowerCase())),
      ).filter((a) => a.includes("@"));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.blank(row, "error", {
        says: `The vendor book could not be read for this house (${message}), so no query was bounded and nothing was read. The reader refuses rather than falling back to an unbounded request.`,
      });
    }

    if (!wide && addresses.length === 0) {
      return this.blank(row, "empty_book", {
        says: "This house's vendor book holds no address, so there was nothing to filter a request by and no request was made. An unbounded read is not the fallback for an empty book.",
      });
    }

    // The people who work here, for the wider read's team/guest split. A failed
    // read is an error: an unreadable team list read as an empty one would file
    // a colleague as a guest, which is the wrong answer stated as a fact.
    let team = new Set<string>();
    if (wide) {
      try {
        team = await this.teamAddresses(restaurantId);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return this.blank(row, "error", {
          bookAddresses: addresses.length,
          says: `The people who work in this house could not be read (${message}), so nothing was filed: a message could not be told apart as a colleague's or a guest's. The cursor was left where it was.`,
        });
      }
    }
    const bookSet = new Set(addresses);

    // The cursor. Absent means this grant has never been read: seed it at NOW
    // and read nothing. Turning the reader on does not sweep the mailbox.
    const cursor = await this.loadCursor(connectionId);
    if (cursor === null) {
      const seed = await this.seedCursor(connectionId, restaurantId, nowMs);
      // Another press or run wrote the first cursor between this one's lease
      // check and its insert (the table's key refused the second). That read DID
      // happen, a moment ago, so this press is answered like any press inside
      // the minute, not as a failure that read nothing.
      if (seed === "exists") {
        // Read the cursor the other press wrote, so the answer says where reading starts.
        const from = await this.loadCursor(connectionId);
        const startsFrom = from === null ? "" : `; reading starts from ${new Date(from).toISOString()}`;
        return this.blank(row, "seeded_by_another", {
          bookAddresses: addresses.length,
          cursorAdvancedTo: from,
          waitSeconds: floorSeconds > 0 ? floorSeconds : undefined,
          says: `Someone in the house checked a moment ago${startsFrom}. Nothing is filed twice.`,
        });
      }
      const seeded = seed === "seeded";
      return this.blank(row, seeded ? "seeded" : "error", {
        bookAddresses: addresses.length,
        cursorAdvancedTo: seeded ? nowMs : null,
        says: seeded
          ? `First run for this grant. The cursor starts at ${new Date(nowMs).toISOString()} and nothing older was read: switching the reader on never reaches backwards into a person's mail. ${wide ? "Every conversation" : "Vendor replies"} that arrive from now on will be filed in this house's book.`
          : "First run for this grant, and the cursor could not be written. Nothing was read, because a reader with no durable cursor would re-read the same mail on every tick.",
      });
    }

    // The token. This is where ADR 0114's house revocation stops the read.
    let token: string;
    try {
      token = await this.oauth.getAccessToken(
        userId,
        restaurantId,
        integrationId,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const revoked = /stopped using|not connected|reconnected/i.test(message);
      await this.recordError(connectionId, message, nowMs);
      return this.blank(row, revoked ? "house_revoked" : "error", {
        bookAddresses: addresses.length,
        says: revoked
          ? `Nothing was read on this grant: ${message}`
          : `The reading grant's token could not be obtained (${message}), so nothing was read and the cursor was left where it was.`,
      });
    }

    let listed = 0;
    let admitted = 0;
    let discarded = 0;
    let mirrored = 0;
    let highWater = cursor;

    // Called before each Gmail fetch and each publish: a read that runs long
    // keeps its lease, and one that lost it stops before filing anything more.
    let renewedAt = Date.now();
    const keepLease = async () => {
      if (!leaseToken || Date.now() - renewedAt < READ_LEASE_RENEW_SECONDS * 1000) return;
      if (!(await this.renewRead(connectionId, leaseToken))) {
        throw new LeaseLostError("another read took over this grant's lease");
      }
      renewedAt = Date.now();
    };

    try {
      // Delivery notices first (r109 mail-gap g1): a notice that cannot be
      // recorded stops the run here, before any letter moves the cursor past it.
      // ...and only for a grant whose RECORDED consent names them (r110 item 4):
      // a grant sealed before the notices sentence reads the vendor book alone,
      // and an unreadable consent is "not named", never a wider read.
      const terms = await grantNamesNotices(this.db, { connectionId, userId, restaurantId, integrationId });
      if (terms.failed) this.logger.warn(`Delivery notices not asked for ${connectionId}: ${terms.failed}`);
      const notices = terms.named
        ? await this.readNotices(token, restaurantId, cursor)
        : { kept: 0, highest: cursor };

      // Each queue is oldest-first. The wider read has two (the wide query and the vendor query beside it); the
      // vendor-only read has one, in the order `listSince` gave it. ONE budget of MAX_MESSAGES_PER_TICK fetches
      // covers them all (r103 fixer): a vendor message is never fetched on top of the wide 250.
      const queues: GmailListed[][] = wide
        ? await this.listWide(token, cursor, addresses)
        : [await this.listSince(token, addresses, cursor)];
      listed = queues.reduce((n, q) => n + q.length, 0);
      type Fetched = { listedMessage: GmailListed; message: NonNullable<Awaited<ReturnType<HouseInboxService["getMessage"]>>> };
      /** The fetched, not yet filed, front of each queue. */
      const heads: Array<Fetched | null> = queues.map(() => null);
      let fetches = 0;
      /**
       * The oldest message left across the queues, fetched lazily and under the budget. Merging by arrival time
       * means the cursor can only pass what was read: whatever is not fetched when the budget ends is newer than
       * everything filed, in its own queue and in the other.
       */
      const takeOldest = async (): Promise<Fetched | null> => {
        for (let i = 0; i < queues.length; i += 1) {
          while (heads[i] === null && queues[i].length > 0 && fetches < MAX_MESSAGES_PER_TICK) {
            const listedMessage = queues[i].shift()!;
            fetches += 1;
            await keepLease();
            const message = await this.getMessage(token, listedMessage.id);
            if (message) heads[i] = { listedMessage, message };
          }
        }
        // A queue still holding ids but no fetched head means the budget ended before it was read: a head of
        // another queue may be newer than what that queue holds, so filing it would put the cursor over unread mail.
        if (queues.some((q, i) => q.length > 0 && heads[i] === null)) return null;
        let best = -1;
        for (let i = 0; i < heads.length; i += 1) {
          const h = heads[i];
          if (!h) continue;
          if (best === -1 || Number(h.message.internalDate ?? 0) < Number(heads[best]!.message.internalDate ?? 0)) best = i;
        }
        if (best === -1) return null;
        const out = heads[best];
        heads[best] = null;
        return out;
      };

      // Fetch, filter, THEN sort oldest-first before anything is published.
      //
      // Gmail lists newest-first and this run merges several chunk queries, so
      // the arrival order is neither. If a publish failed halfway through an
      // unsorted run the high-water mark could sit above messages that never
      // reached the book, and the next tick's `after:` would skip them — a hole
      // in the record that nothing reports. Sorting first makes the survivors a
      // contiguous prefix: everything below the cursor really did get there.
      const admissible: Array<{
        id: string;
        threadId: string | null;
        internalDate: number;
        kind: MailKind;
        sender: string;
        headers: Array<{ name?: string | null; value?: string | null }>;
        payload: GmailPayloadPart;
      }> = [];

      for (let next = await takeOldest(); next; next = await takeOldest()) {
        const { listedMessage, message } = next;

        const headers = (message.payload?.headers ?? []) as Array<{
          name?: string | null;
          value?: string | null;
        }>;
        const sender = addressInFromHeader(fromHeader(headers));

        // BOUND 2. Gmail's `from:` matches display names and partial tokens, so
        // a message from outside the book can come back from a query that only
        // named book addresses. It is dropped here, before its body is read out
        // of the payload, published, logged or counted as anything but a
        // discard, and its internalDate never touches the cursor — a discarded
        // message leaves no trace at all.
        //
        // The wider grant has no book to bound it by (that is what its person
        // accepted), so the only message it drops is one with no sender address
        // to file it under.
        if (!sender || (!wide && !addresses.includes(sender))) {
          discarded += 1;
          continue;
        }

        const internalDate = Number(message.internalDate ?? 0);
        if (!Number.isFinite(internalDate) || internalDate <= cursor) {
          // Gmail's `after:` is second-granular; the cursor is stored in
          // milliseconds, so the boundary second can come back twice. Skipping
          // it here is cheaper than relying on the downstream dedupe, and it
          // keeps `admitted` honest.
          continue;
        }

        admitted += 1;
        admissible.push({
          id: listedMessage.id,
          threadId: message.threadId ?? listedMessage.threadId ?? null,
          internalDate,
          kind: wide ? classifySender(sender, bookSet, team) : "vendor",
          sender,
          headers,
          payload: (message.payload ?? {}) as GmailPayloadPart,
        });
      }

      admissible.sort((a, b) => a.internalDate - b.internalDate);

      for (const message of admissible) {
        await keepLease();
        const { headers, internalDate } = message;
        const from = fromHeader(headers);
        const { text, attachmentRefs } = extractEmailContent(message.payload);
        let body = text;
        if (!body && message.payload.body?.data) {
          body = Buffer.from(message.payload.body.data, "base64url").toString(
            "utf-8",
          );
        }
        // A team or guest message is filed as text only: its attachment bytes
        // are never fetched, so there is nothing of a stranger's to store.
        const attachments =
          attachmentRefs.length && message.kind === "vendor"
            ? await this.fetchAttachments(token, message.id, attachmentRefs)
            : [];

        // THE MIRROR. Not an insert — the same event the shared mailbox
        // publishes, so `RabbitMqBridgeService.handleInboundEmail` does the
        // writing, the dedupe, the order match and the handoff to triage.
        await this.orchestrator.publishEvent(
          "email.events",
          "email.inbound.received",
          {
            restaurant_id: restaurantId,
            from,
            subject: decodeEncodedWords(headerValue(headers, "subject")),
            body,
            attachments,
            message_id_header: headerValue(headers, "message-id"),
            gmail_message_id: message.id,
            gmail_thread_id: message.threadId,
            in_reply_to: headerValue(headers, "in-reply-to"),
            references: headerValue(headers, "references"),
            received_at: new Date(internalDate).toISOString(),
            headers: inboundHeaderMap(headers),
            // Gmail's own verdict with its authserv-id checked (#996); the map
            // above keeps the first Authentication-Results line (#2288).
            ingress_authentication_results:
              ingressAuthenticationResults(headers),
            source: "house-inbox",
            // The wider reading's three-way split, decided here from the grant's
            // house and nothing the message says. The bridge files a team or
            // guest message as a plain conversation row and never hands it to
            // the order matcher or the autonomous responder.
            house_mail_kind: message.kind,
            from_address: message.sender,
            to_addresses: Array.from(
              new Set([
                ...addressesInHeader(headerValue(headers, "to")),
                ...addressesInHeader(headerValue(headers, "cc")),
              ]),
            ),
            // WHICH GRANT MIRRORED IT (ADR 0118, retention, 2026-09-05).
            // `source: "house-inbox"` says a personal mailbox was the origin
            // and nothing more, and the bridge never read it. Without the
            // connection id, a revocation could not find the rows it must
            // delete except by deleting every reply in the house — including
            // shared-mailbox replies that no personal grant covers. The bridge
            // writes this onto `procurement_conversations.mirrored_by_grant_id`.
            mirrored_by_grant_id: connectionId,
          },
        );

        // Advanced only AFTER the publish resolved. A publish that throws (no
        // RabbitMQ channel — `orchestrator.service.ts:78-88` does not swallow
        // it) leaves the cursor where it was, so the message is read again next
        // tick rather than lost with the run reporting success.
        mirrored += 1;
        if (internalDate > highWater) highWater = internalDate;
      }

      // Every letter listed reached the book, so the cursor may pass the
      // notices read too; a notice is read again only while this run fails.
      // NOT when the letter listing was cut at the tick cap: the letters past
      // the cut are unread, and a notice newer than them would carry the cursor
      // over them with nothing to report the gap. The notice is read again next
      // tick, and replacesMark keeps that from marking twice.
      if (listed < MAX_MESSAGES_PER_TICK && notices.highest > highWater) {
        highWater = notices.highest;
      }
      await this.saveCursor(connectionId, restaurantId, highWater, nowMs, {
        listed,
        admitted,
        discarded,
      });

      return {
        connectionId,
        restaurantId,
        outcome: "read",
        bookAddresses: addresses.length,
        listed,
        admitted,
        discarded,
        mirrored,
        cursorAdvancedTo: highWater,
        says: `Read ${listed} message${listed === 1 ? "" : "s"} matching ${addresses.length} book address${addresses.length === 1 ? "" : "es"}; ${admitted} were from an address in the book and were filed in this house's conversation book, ${discarded} came back from Gmail's own sender matching without being in the book and were discarded unread.`,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof LeaseLostError) {
        // The new holder owns the cursor; saving ours could move it backwards.
        this.logger.error(`House inbox read stopped for ${connectionId}: ${message}`);
        return {
          connectionId,
          restaurantId,
          outcome: "error",
          bookAddresses: addresses.length,
          listed,
          admitted,
          discarded,
          mirrored,
          cursorAdvancedTo: null,
          says: `The read stopped (${message}), so it filed nothing more and left the cursor to the read that has the grant now. ${mirrored} message${mirrored === 1 ? "" : "s"} reached the book first.`,
        };
      }
      // The cursor is saved at the high-water mark actually mirrored, so the
      // messages that DID reach the book are not read again and the ones that
      // did not are.
      await this.saveCursor(connectionId, restaurantId, highWater, nowMs, {
        listed,
        admitted,
        discarded,
        error: message,
      });
      this.logger.error(`House inbox read failed for ${connectionId}: ${message}`);
      return {
        connectionId,
        restaurantId,
        outcome: "error",
        bookAddresses: addresses.length,
        listed,
        admitted,
        discarded,
        mirrored,
        cursorAdvancedTo: highWater,
        says: `The read stopped partway (${message}). ${mirrored} message${mirrored === 1 ? "" : "s"} reached the book before it did, and the cursor stands at that point, so the rest are read again on the next run rather than lost.`,
      };
    }
  }

  // ==========================================================================
  // Gmail
  // ==========================================================================

  /**
   * The addresses of the people who work in this house: live memberships only,
   * by the one membership predicate, joined to their account address. THROWS on
   * a failed read.
   */
  async teamAddresses(restaurantId: string): Promise<Set<string>> {
    const { data, error } = await this.db.client
      .from("user_restaurant_access")
      .select("user_id, is_active, valid_from, valid_until")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true);
    if (error) throw new Error(`user_restaurant_access read failed: ${error.message}`);
    const now = Date.now();
    const userIds = (data ?? [])
      .filter((r: any) => isLiveMembership(r, now))
      .map((r: any) => String(r.user_id));
    if (userIds.length === 0) return new Set();
    const { data: users, error: usersError } = await this.db.client
      .from("users")
      .select("user_id, email")
      .in("user_id", userIds);
    if (usersError) throw new Error(`users read failed: ${usersError.message}`);
    return new Set(
      (users ?? [])
        .map((u: any) => String(u.email ?? "").trim().toLowerCase())
        .filter((e: string) => e.includes("@")),
    );
  }

  /**
   * The wider grant's query: everything that ARRIVED after the cursor. Mail the
   * person sent and their drafts are left out, so a letter this house sent
   * through `gmail_send` is not read back as an inbound message. Spam and trash
   * are out by Gmail's own default.
   *
   * Gmail's Promotions, Social, Forums and Updates tabs are out of THIS query
   * only (r103 mail-2, DD-r102-2): newsletters, receipts and notifications are
   * not conversations, and they would fill every tick's cap and be filed as
   * guests. A vendor's price list can sit in Promotions or Updates, so the
   * vendors are read by their own query, `buildQuery`, which has no category
   * bound and runs beside this one.
   */
  buildQueryAll(sinceMs: number): string {
    return `after:${Math.floor(sinceMs / 1000)} -in:sent -in:drafts ${WIDE_CATEGORY_BOUND}`;
  }

  /**
   * Every id of one query, ALL pages, newest first. A listing longer than
   * `MAX_PAGES_ALL` pages cannot be proven to hold the oldest, so it throws,
   * which the caller records as a failed read with the cursor untouched.
   */
  private async listEveryPage(token: string, q: string): Promise<GmailListed[]> {
    const all: GmailListed[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES_ALL; page += 1) {
      const url = new URL(`${GMAIL_API}/users/me/messages`);
      url.searchParams.set("q", q);
      url.searchParams.set("maxResults", "100");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const body = await this.gmailGet<{
        messages?: GmailListed[];
        nextPageToken?: string;
      }>(token, url.toString());
      for (const m of body.messages ?? []) {
        if (m?.id && !seen.has(m.id)) {
          seen.add(m.id);
          all.push(m);
        }
      }
      if (!body.nextPageToken) return all;
      pageToken = body.nextPageToken;
    }
    throw new Error(
      `the mailbox listed more than ${MAX_PAGES_ALL * 100} messages since the cursor, so the oldest could not be found without guessing`,
    );
  }

  /**
   * What the wider grant reads, as queues, each OLDEST-first: the wide query (every conversation, without the
   * newsletter tabs) and, beside it, the vendor query (the book's addresses, with no category bound) minus the ids
   * already held, one queue per address chunk, so each message is in one queue only.
   *
   * Gmail lists newest-first. Cutting a listing short at the cap would keep the NEWEST messages, advance the
   * cursor above them and silently skip every older one it never saw. So both listings are taken whole, and the
   * caller walks them oldest-first under ONE budget of `MAX_MESSAGES_PER_TICK` fetches, merged by arrival time.
   */
  private async listWide(
    token: string,
    sinceMs: number,
    addresses: string[],
  ): Promise<GmailListed[][]> {
    const wide = await this.listEveryPage(token, this.buildQueryAll(sinceMs));
    const seen = new Set(wide.map((m) => m.id));
    // One queue per address chunk: each chunk's listing is newest-first on its own, so merging them stays exact.
    const vendorQueues: GmailListed[][] = [];
    for (const q of this.buildQuery(addresses, sinceMs)) {
      const own: GmailListed[] = [];
      for (const m of await this.listEveryPage(token, q)) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        own.push(m);
      }
      vendorQueues.push(own.reverse());
    }
    return [wide.slice().reverse(), ...vendorQueues];
  }

  /**
   * The bounded query. `from:(...)` is the first bound; `after:` is the cursor.
   *
   * `includeSpamTrash` is left at its default of false, so spam and trash are
   * out. `in:inbox` is deliberately NOT added: a person who archives a vendor
   * reply before the tick would otherwise drop it out of the house's record
   * silently, which is the fault this whole build exists to close.
   */
  buildQuery(addresses: string[], sinceMs: number): string[] {
    const afterSeconds = Math.floor(sinceMs / 1000);
    const queries: string[] = [];
    for (let i = 0; i < addresses.length; i += BOOK_CHUNK_SIZE) {
      const chunk = addresses.slice(i, i + BOOK_CHUNK_SIZE);
      queries.push(`from:(${chunk.join(" OR ")}) after:${afterSeconds}`);
    }
    return queries;
  }

  private async listSince(
    token: string,
    addresses: string[],
    sinceMs: number,
  ): Promise<GmailListed[]> {
    const seen = new Map<string, GmailListed>();
    for (const q of this.buildQuery(addresses, sinceMs)) {
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_PAGES_PER_CHUNK; page += 1) {
        const url = new URL(`${GMAIL_API}/users/me/messages`);
        url.searchParams.set("q", q);
        url.searchParams.set("maxResults", "100");
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const body = await this.gmailGet<{
          messages?: GmailListed[];
          nextPageToken?: string;
        }>(token, url.toString());
        for (const m of body.messages ?? []) {
          if (m?.id && !seen.has(m.id)) seen.set(m.id, m);
        }
        if (seen.size >= MAX_MESSAGES_PER_TICK) return [...seen.values()];
        if (!body.nextPageToken) break;
        pageToken = body.nextPageToken;
      }
    }
    // Ids only. Chronology is settled by `internalDate` after the fetch, in
    // `readOneGrant`, because Gmail lists newest-first per query and this merges
    // several queries.
    return [...seen.values()];
  }

  /**
   * The second bounded query (r109 mail-gap g1): delivery notices only. Each is
   * kept only when it passes the g8 sender check and names a letter this house
   * sent (house-inbox.dsn.ts); anything else is dropped unrecorded, and its
   * body is never published, logged or stored. Returns the newest notice read,
   * which the cursor passes only once the run's letters are all filed. A
   * listing cut at the cap holds the NEWEST notices, so it never moves the cursor.
   */
  private async readNotices(
    token: string,
    restaurantId: string,
    cursor: number,
  ): Promise<{ kept: number; highest: number }> {
    const seen = new Map<string, GmailListed>();
    let pageToken: string | undefined;
    let cut = false;
    for (let page = 0; page < MAX_PAGES_PER_CHUNK; page += 1) {
      const url = new URL(`${GMAIL_API}/users/me/messages`);
      url.searchParams.set("q", noticeQuery(cursor));
      url.searchParams.set("maxResults", "100");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const body = await this.gmailGet<{ messages?: GmailListed[]; nextPageToken?: string }>(token, url.toString());
      for (const m of body.messages ?? []) if (m?.id && !seen.has(m.id)) seen.set(m.id, m);
      if (seen.size >= MAX_MESSAGES_PER_TICK) {
        cut = true;
        break;
      }
      if (!body.nextPageToken) break;
      pageToken = body.nextPageToken;
      if (page === MAX_PAGES_PER_CHUNK - 1) cut = true;
    }
    let kept = 0;
    let highest = cursor;
    for (const listed of seen.values()) {
      const message = await this.getMessage(token, listed.id);
      if (!message) continue;
      const at = Number(message.internalDate ?? 0);
      if (!Number.isFinite(at) || at <= cursor) continue;
      if (at > highest) highest = at;
      const headers = message.payload?.headers ?? [];
      // (b) before anything else of it is read.
      if (!noticeSenderChecked(headers)) continue;
      const notice = parseNotice(message.payload as NoticePart, headers);
      const mark = notice ? deliveryMark(notice, at) : null;
      if (notice && mark && (await this.markLetter(restaurantId, notice.originalIds, mark, at))) kept += 1;
    }
    return { kept, highest: cut ? cursor : highest };
  }

  /**
   * (c) Mark the house letter a notice is about: an outbound row of THIS
   * restaurant whose stored message_id is the notice's original Message-ID.
   * No row, no write. A failed read or write throws, so the run stops with the
   * cursor where it was and the notice is read again.
   */
  private async markLetter(
    restaurantId: string,
    originalIds: string[],
    mark: DeliveryMark,
    atMs: number,
  ): Promise<boolean> {
    if (!originalIds.length) return false;
    const forms = [...new Set(originalIds.flatMap((id) => [id, id.slice(1, -1)]))];
    const { data, error } = await this.db.client
      .from("procurement_conversations")
      .select("id, message_id, sent_at, email_headers")
      .eq("restaurant_id", restaurantId)
      .in("direction", ["outbound", "OUTBOUND"])
      .in("message_id", forms)
      .limit(10);
    if (error) throw new Error(`the letter a delivery notice is about could not be read (${error.message})`);
    const rows = (data ?? []) as Array<{ id: string; message_id: unknown; sent_at: unknown; email_headers: unknown }>;
    const bracket = (v: unknown) => {
      const t = String(v ?? "").trim();
      return t.startsWith("<") ? t : `<${t}>`;
    };
    const row = originalIds.map((id) => rows.find((r) => bracket(r.message_id) === id)).find(Boolean);
    if (!row) return false;
    // A notice cannot arrive before the letter it is about left.
    const sent = typeof row.sent_at === "string" ? Date.parse(row.sent_at) : NaN;
    if (Number.isFinite(sent) && atMs < sent) return false;
    const headers = row.email_headers && typeof row.email_headers === "object" ? (row.email_headers as Record<string, unknown>) : {};
    if (!replacesMark(headers.delivery, mark)) return true;
    const { error: writeError } = await this.db.client
      .from("procurement_conversations")
      .update({ email_headers: { ...headers, delivery: mark } })
      .eq("id", row.id)
      .eq("restaurant_id", restaurantId);
    if (writeError) throw new Error(`a delivery notice could not be written on its letter (${writeError.message})`);
    return true;
  }

  private async getMessage(
    token: string,
    id: string,
  ): Promise<{
    id?: string;
    threadId?: string;
    internalDate?: string;
    payload?: GmailPayloadPart & {
      headers?: Array<{ name?: string | null; value?: string | null }>;
    };
  } | null> {
    const url = `${GMAIL_API}/users/me/messages/${encodeURIComponent(id)}?format=full`;
    return this.gmailGet(token, url);
  }

  /**
   * Attachment bytes, through the HOUSE's grant and under the SAME caps the
   * shared-mailbox path uses (`gmail-mime.ts`). A different ceiling here would
   * mean the same vendor receipt reaching the AI on one mailbox and not on the
   * other, with nothing to say why.
   */
  private async fetchAttachments(
    token: string,
    messageId: string,
    refs: Array<{ filename: string; mimeType: string; attachmentId: string }>,
  ): Promise<Array<{ filename: string; mime_type: string; data: string }>> {
    const out: Array<{ filename: string; mime_type: string; data: string }> = [];
    for (const ref of refs.slice(0, MAX_ATTACHMENTS_PER_MESSAGE)) {
      try {
        const url = `${GMAIL_API}/users/me/messages/${encodeURIComponent(
          messageId,
        )}/attachments/${encodeURIComponent(ref.attachmentId)}`;
        const body = await this.gmailGet<{ data?: string }>(token, url);
        const b64url = body?.data;
        if (!b64url) continue;
        if (b64url.length > MAX_ATTACHMENT_B64_LEN) {
          this.logger.warn(
            `House inbox: skipping oversized attachment ${ref.filename} (${b64url.length} b64 chars)`,
          );
          continue;
        }
        out.push({
          filename: ref.filename,
          mime_type: ref.mimeType,
          // Gmail returns base64url; the Anthropic API expects standard base64.
          data: b64url.replace(/-/g, "+").replace(/_/g, "/"),
        });
      } catch (err) {
        // One unreadable attachment must not cost the letter its body.
        this.logger.warn(
          `House inbox: attachment ${ref.filename} on ${messageId} could not be fetched — ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return out;
  }

  /** Injected in the spec so the request shape is provable without a network. */
  fetchImpl: typeof fetch = fetch;

  private async gmailGet<T>(token: string, url: string): Promise<T> {
    const response = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(GMAIL_GET_TIMEOUT_MS),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      if (response.status === 403) {
        throw new Error(
          `Google refused the read (403). The connected account's grant does not include ${GMAIL_READ_SCOPE}; that consent has to be asked for by name, not added behind the account holder's back. ${detail.slice(0, 300)}`,
        );
      }
      if (response.status === 429) {
        throw new Error(
          `Google rate-limited the read (429). Gmail allows 6,000 quota units per minute per user; this run stopped rather than retrying in a loop. ${detail.slice(0, 200)}`,
        );
      }
      throw new Error(
        `Google refused the read (${response.status}). ${detail.slice(0, 300)}`,
      );
    }
    return (await response.json()) as T;
  }

  // ==========================================================================
  // The cursor
  // ==========================================================================

  /** The stored cursor in ms, or null when this grant has never been read. */
  private async loadCursor(connectionId: string): Promise<number | null> {
    const { data, error } = await this.db.client
      .from("house_inbox_cursors")
      .select("last_internal_date")
      .eq("connection_id", connectionId)
      .maybeSingle();
    if (error || !data) return null;
    const value = (data as Record<string, unknown>).last_internal_date;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  private async seedCursor(
    connectionId: string,
    restaurantId: string,
    nowMs: number,
  ): Promise<"seeded" | "exists" | "failed"> {
    const { error } = await this.db.client.from("house_inbox_cursors").insert({
      connection_id: connectionId,
      restaurant_id: restaurantId,
      last_internal_date: nowMs,
      started_at: new Date(nowMs).toISOString(),
      last_read_at: new Date(nowMs).toISOString(),
    });
    if (error) {
      // 23505: the cursor row is keyed on the connection, so a first run that
      // lost the race to another first run is refused here, and only here.
      if ((error as { code?: string }).code === "23505") return "exists";
      this.logger.error(
        `House inbox: cursor could not be seeded for ${connectionId} — ${error.message}`,
      );
      return "failed";
    }
    return "seeded";
  }

  private async saveCursor(
    connectionId: string,
    restaurantId: string,
    cursorMs: number,
    nowMs: number,
    counts: {
      listed: number;
      admitted: number;
      discarded: number;
      error?: string;
    },
  ): Promise<void> {
    const { error } = await this.db.client
      .from("house_inbox_cursors")
      .update({
        restaurant_id: restaurantId,
        last_internal_date: cursorMs,
        last_read_at: new Date(nowMs).toISOString(),
        last_error: counts.error ?? null,
        last_listed: counts.listed,
        last_admitted: counts.admitted,
        last_discarded: counts.discarded,
      })
      .eq("connection_id", connectionId);
    if (error) {
      this.logger.error(
        `House inbox: cursor could not be saved for ${connectionId} — ${error.message}`,
      );
    }
  }

  private async recordError(
    connectionId: string,
    message: string,
    nowMs: number,
  ): Promise<void> {
    await this.db.client
      .from("house_inbox_cursors")
      .update({
        last_error: message,
        last_read_at: new Date(nowMs).toISOString(),
      })
      .eq("connection_id", connectionId);
  }

  // ==========================================================================
  // What the surface asks
  // ==========================================================================

  /**
   * Whether THIS house is having its replies read, and what the cursor says.
   *
   * Used by the sender route so the composer's sender line can state where the
   * conversation actually lives. Returns `unknown` on a failed read rather than
   * `false`: "this house is not read" and "we could not find out" are different
   * sentences, and printing the second as the first is ADR 0051 clause 3.
   */
  async statusFor(restaurantId: string): Promise<{
    granted: boolean | "unknown";
    enabled: boolean;
    grantOwnerUserId: string | null;
    startedAt: string | null;
    lastReadAt: string | null;
    lastError: string | null;
    /**
     * The address of the mailbox this status is about, as its reading grant
     * recorded it; null when it recorded none or nothing is read (r36 mail
     * audit, gap 3). Absent from older gateways.
     */
    mailbox: string | null;
    /** How many live reading grants this house has; the status speaks for the weakest. */
    mailboxes: number;
  }> {
    const enabled = await this.isEnabled(restaurantId);
    const { data, error } = await this.db.client
      .from("integration_oauth_connections")
      .select("id, user_id, scopes, account_email, connected_at")
      .eq("restaurant_id", restaurantId)
      // Both reading grants speak for the house: the old vendor-only one and the wider one.
      .in("integration_id", [...READING_INTEGRATION_IDS])
      .is("revoked_at", null)
      // A fixed order (r36 mail audit, gap 3): two reads of the same house
      // must speak of the same mailbox, never whichever row came back first.
      .order("connected_at", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      return {
        granted: "unknown",
        enabled,
        grantOwnerUserId: null,
        startedAt: null,
        lastReadAt: null,
        lastError: `The reading grants could not be read (${error.message}).`,
        mailbox: null,
        mailboxes: 0,
      };
    }

    const rows = ((data ?? []) as unknown as Record<string, unknown>[]).filter((r) =>
      (Array.isArray(r.scopes) ? (r.scopes as string[]) : []).includes(
        GMAIL_READ_SCOPE,
      ),
    );
    const addressOf = (r: Record<string, unknown>): string | null =>
      typeof r.account_email === "string" && r.account_email.trim() ? r.account_email.trim() : null;
    if (rows.length === 0) {
      return {
        granted: false,
        enabled,
        grantOwnerUserId: null,
        startedAt: null,
        lastReadAt: null,
        lastError: null,
        mailbox: null,
        mailboxes: 0,
      };
    }

    const { data: cursorData, error: cursorError } = await this.db.client
      .from("house_inbox_cursors")
      .select("connection_id, started_at, last_read_at, last_error")
      .in(
        "connection_id",
        rows.map((r) => String(r.id)),
      );

    // supabase-js RESOLVES with { data, error }; a discarded error here would
    // make "this grant has never been read" and "the cursor table could not be
    // read" the same three nulls. `granted` stays true — the grant WAS read —
    // and the failure is stated on the line the surface prints.
    if (cursorError) {
      const first = rows[0];
      this.logger.error(
        `House inbox: the cursors could not be read for ${restaurantId} — ${cursorError.message}`,
      );
      return {
        granted: true,
        enabled,
        grantOwnerUserId: String(first.user_id),
        startedAt: null,
        lastReadAt: null,
        lastError: `Where this grant has been read to could not be read (${cursorError.message}), so "never read" below is unknown rather than an answer.`,
        mailbox: rows.length === 1 ? addressOf(first) : null,
        mailboxes: rows.length,
      };
    }

    // THE WEAKEST MAILBOX SPEAKS FOR THE HOUSE (r36 mail audit, gap 3). With
    // two reading grants, a working one must never hide a failing one: the
    // line is a health line, and the mailbox that needs a person is the one
    // it names. A failing read first, then one never read, then the one read
    // longest ago; the oldest grant breaks a tie.
    const cursors = new Map<string, Record<string, unknown>>();
    for (const c of (cursorData ?? []) as unknown as Record<string, unknown>[]) {
      cursors.set(String(c.connection_id), c);
    }
    const rank = (r: Record<string, unknown>): [number, number] => {
      const c = cursors.get(String(r.id));
      if (c && typeof c.last_error === "string" && c.last_error) return [0, 0];
      const read = c && typeof c.last_read_at === "string" ? Date.parse(c.last_read_at) : NaN;
      if (!Number.isFinite(read)) return [1, 0];
      return [2, read];
    };
    const weakest = rows
      .map((r, i) => ({ r, i, k: rank(r) }))
      .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i)[0].r;
    const c = cursors.get(String(weakest.id)) ?? {};

    return {
      granted: true,
      enabled,
      grantOwnerUserId: String(weakest.user_id),
      startedAt: (c.started_at as string | null) ?? null,
      lastReadAt: (c.last_read_at as string | null) ?? null,
      lastError: (c.last_error as string | null) ?? null,
      mailbox: addressOf(weakest),
      mailboxes: rows.length,
    };
  }
}
