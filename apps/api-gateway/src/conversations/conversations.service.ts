import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { readWholeWindow } from "../common/read-whole-window";
import axios from "axios";
import { SealChallengeService } from "../common/seal/seal-challenge.service";
import { VendorSendAuthorityService } from "../organizations/vendor-send-authority.service";
import { draftSealArgs } from "../procurement/order-seal";

/**
 * The act `POST /conversations/:id/approve` is sealed as (ADR 0175 D9,
 * 2026-09-21). Its own act, so a seal minted to send a drafted reply on the
 * same order can never be spent here, and the reverse.
 */
export const CONVERSATION_APPROVE_ACT = "approve_conversation";

/** What the hold was over: the message the agent will send, its recipient, this row. */
export function conversationApproveSealArgs(input: {
  conversationId: string;
  message: string;
  to: string | null | undefined;
}): Record<string, unknown> {
  return {
    ...draftSealArgs({ body: input.message, to: input.to, cc: [] }),
    conversationId: input.conversationId,
  };
}

const AGENT_ORCHESTRATOR_URL =
  process.env.AGENT_ORCHESTRATOR_URL || "http://localhost:8000";

interface ApprovalOptions {
  modifiedMessage?: string;
  managerNotes?: string;
  approvalChannel: string;
}

interface ListConversationsOptions {
  /** The caller's house. Required: a list without one is refused, never unfiltered. */
  restaurantId: string;
  providerId?: string;
  orderId?: string;
  orderNumber?: string;
  threadKey?: string;
  channel?: string;
  direction?: string;
  sentiment?: string;
  dateFrom?: string;
  dateTo?: string;
  quarter?: string;
  year?: string;
  month?: string;
  search?: string;
  status?: string;
  /**
   * The role the caller's token names in THIS house (ADR 0162). A caller who
   * omits it is treated as the LEAST trusted role, never the most — see
   * `isOwnerOrManager` below.
   */
  callerRole?: string | null;
  page: number;
  limit: number;
  sortBy: string;
  sortOrder: "asc" | "desc";
}

const ALLOWED_SENTIMENTS = new Set([
  "positive",
  "neutral",
  "negative",
  "unclassified",
]);
const ALLOWED_DIRECTIONS = new Set(["inbound", "outbound"]);

const OWNER_MANAGER_ROLES = new Set(["owner", "manager"]);

/** The role ADR 0167 / ADR 0230 admit to a credit-claim letter's own figures. */
function isOwnerOrManager(role: string | null | undefined): boolean {
  return (
    typeof role === "string" && OWNER_MANAGER_ROLES.has(role.toLowerCase())
  );
}

/**
 * `HOUSE_DRAFT` and `HOUSE_CANCELLED` (`communications/letters/house-letters.service.ts`
 * `LETTER_STATUS`) are an undecided or discarded credit-claim letter, carrying
 * the same claimed dollar amount, reason and invoice/order numbers ADR 0167
 * already refuses staff on the credit ledger itself (`GET /procurement/credits`).
 * This table is a general house/vendor conversation log every role may read;
 * only these two statuses are ever withheld, and only from a caller who is not
 * owner or manager (PR #476 audit round 2, R1b — `GET /conversations` and its
 * siblings carried no role gate at all, so a staff member could read a
 * manager's credit draft by this door and, chained with the letter route,
 * hijack and send it).
 *
 * Applied as two separate `.or()` calls, ANDed by PostgREST, rather than one
 * `.not("status", "in", ...)`: `status` is nullable (every AI-path row and
 * every legacy conversation carries no status at all), and `neq` against a
 * NULL evaluates to NULL — i.e. EXCLUDED — which would silently drop most of
 * this table's rows for every non-owner/manager caller. Same idiom as
 * `procurement.service.ts`'s `getConversationHistory`.
 */
const WITHHOLD_HOUSE_DRAFT = "status.is.null,status.neq.HOUSE_DRAFT";
const WITHHOLD_HOUSE_CANCELLED = "status.is.null,status.neq.HOUSE_CANCELLED";

/**
 * Team and guest mail (`gmail_read_all`) is read by a person's mailbox and not
 * by the house's own act, so it is shown to the owner and managers only. Every
 * row written before the wider reading is `kind = 'vendor'` (the column's
 * default, and `is.null` is the same idiom as the status filters above), so
 * this withholds nothing from anyone who has no wider grant.
 * The thread list does the same inside the RPC (migration 20290406102900).
 */
const WITHHOLD_NON_VENDOR = "kind.is.null,kind.eq.vendor";

/**
 * The four `LETTER_STATUS` words only a house letter carries
 * (`communications/letters/house-letters.service.ts`). Its fifth, `SENT`, is
 * shared with AI-path rows and so is not here — `approveConversation` catches
 * a sent house letter by `outbound_email_type` instead. Copied, not imported,
 * so this module does not load the letters service; the spec pins the two
 * lists together.
 */
export const HOUSE_LETTER_STATUSES: ReadonlySet<string> = new Set([
  "HOUSE_DRAFT",
  "HOUSE_QUEUED",
  "HOUSE_CANCELLED",
  "HOUSE_FAILED",
]);

/**
 * A draft that was closed without being sent: `DISCARDED` (replaced by a newer
 * draft for its order, or thrown away by a regenerate) and `CANCELLED` (its
 * order was cancelled, `procurement.service.ts` cancelOrder's cascade). Neither
 * may be approved: the order holds at most one waiting draft (ADR 0266, F-106),
 * and approving a closed one would send the letter the house replaced. A
 * deny-list, not "PENDING_APPROVAL only", because a conversation with no status
 * at all is this route's ordinary case. The agent refuses the same two words
 * when it claims a send (provider_conversation_agent.py
 * `_CLOSED_DRAFT_STATUSES`); the spec pins the two lists together.
 */
export const CLOSED_DRAFT_STATUSES: ReadonlySet<string> = new Set([
  "DISCARDED",
  "CANCELLED",
]);

function houseLetterApproveRefusal(status: string | null | undefined): string {
  switch (status) {
    case "HOUSE_DRAFT":
      return "This is a drafted credit-claim letter, not a vendor reply — ask the vendor before there is anything to approve.";
    case "HOUSE_CANCELLED":
      return "This credit-claim letter was discarded and cannot be approved.";
    case "HOUSE_QUEUED":
      return "This letter is already queued to send from Communications — approving it here would send it twice.";
    default:
      return "This is a letter the house sends from Communications, not a vendor reply — there is nothing to approve here.";
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Collapse the quarter / month / year filters into one concrete created_at window,
 * combined with any explicit dateFrom / dateTo.
 */
function resolveDateWindow(options: {
  dateFrom?: string;
  dateTo?: string;
  quarter?: string;
  year?: string;
  month?: string;
}): { from: string | null; to: string | null } {
  let from = options.dateFrom || null;
  let to = options.dateTo || null;

  const widen = (start: Date, end: Date) => {
    from = from
      ? new Date(
          Math.max(new Date(from).getTime(), start.getTime()),
        ).toISOString()
      : start.toISOString();
    to = to
      ? new Date(Math.min(new Date(to).getTime(), end.getTime())).toISOString()
      : end.toISOString();
  };

  if (options.quarter && options.year) {
    const yr = parseInt(options.year, 10);
    const q = parseInt(options.quarter.replace("Q", ""), 10);
    const startMonth = (q - 1) * 3;
    widen(
      new Date(yr, startMonth, 1),
      new Date(yr, startMonth + 3, 0, 23, 59, 59),
    );
  } else if (options.year && options.month) {
    const yr = parseInt(options.year, 10);
    const mo = parseInt(options.month, 10) - 1;
    widen(new Date(yr, mo, 1), new Date(yr, mo + 1, 0, 23, 59, 59));
  } else if (options.year) {
    const yr = parseInt(options.year, 10);
    widen(new Date(yr, 0, 1), new Date(yr, 11, 31, 23, 59, 59));
  }

  return { from, to };
}

/**
 * Flatten nested inventory.wine_name onto procurement_orders.wine_name so the
 * frontend can keep a single wine_name field.
 */
function flattenWineName(rows: any[]): any[] {
  return rows.map((row: any) => {
    const order = row.procurement_orders;
    if (!order) return row;
    const wineName = order.inventory?.wine_name ?? order.wine_name ?? null;
    const { inventory: _inv, ...rest } = order;
    return { ...row, procurement_orders: { ...rest, wine_name: wineName } };
  });
}

@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    // Both last and @Optional so the positional specs keep compiling; both are
    // supplied by ConversationsModule, and approve REFUSES when either is
    // missing — a gate that opens when its dependency is absent is not a gate.
    @Optional() private readonly sealChallenges?: SealChallengeService,
    @Optional() private readonly vendorSendAuthority?: VendorSendAuthorityService,
  ) {}

  /**
   * The message an approval would release: the manager's edit when there is
   * one, else the edit already saved on the row (`editMessage`), which the
   * agent sends ahead of its own words, else the agent's own words. Read ONCE per call, from this
   * house's row, so the mint and the redemption hash the same words.
   */
  private approvalTarget(conversation: any, modifiedMessage?: string | null) {
    const message =
      (modifiedMessage && modifiedMessage.trim() ? modifiedMessage : null) ??
      (conversation?.manager_approved_message?.trim()
        ? conversation.manager_approved_message
        : null) ??
      conversation?.content ??
      conversation?.message_text ??
      "";
    const to = conversation?.providers?.contact_email ?? null;
    return { message, to };
  }

  private requireGate(): { seal: SealChallengeService; authority: VendorSendAuthorityService } {
    if (!this.sealChallenges || !this.vendorSendAuthority) {
      throw new InternalServerErrorException(
        "This approval cannot be checked (the seal or the authority service is not wired into conversations), so nothing was approved. This is a gateway fault, not a decision about the message.",
      );
    }
    return { seal: this.sealChallenges, authority: this.vendorSendAuthority };
  }

  /**
   * Mint the seal `POST /conversations/:id/approve` must carry back (ADR 0175
   * D9/D10, 2026-09-21): this house's row first (another house's is a 404,
   * ADR 0171), then WHO — an owner, a manager or a grantee (D10: "a grantee is
   * added there") — then a seal over the message, its recipient and the row.
   */
  async issueApproveSeal(
    conversationId: string,
    restaurantId: string,
    userId: string,
    modifiedMessage?: string | null,
  ): Promise<{ challenge: string; expiresAt: string; act: string }> {
    this.requireHouse(restaurantId);
    const conversation = await this.getConversation(conversationId, restaurantId);
    if (!conversation) throw this.notFound();
    const { seal, authority } = this.requireGate();
    await authority.assertMaySend(userId, restaurantId, "approve this message to the vendor", {
      canAsk: false,
    });
    const { message, to } = this.approvalTarget(conversation, modifiedMessage);
    if (!message.trim()) {
      throw new ForbiddenException("There is no message on this conversation to approve. Nothing was approved.");
    }
    const issued = await seal.issue({
      restaurantId,
      actorUserId: userId,
      subjectKind: "procurement_conversation",
      subjectId: conversationId,
      action: CONVERSATION_APPROVE_ACT,
      args: conversationApproveSealArgs({ conversationId, message, to }),
    });
    return { challenge: issued.challenge, expiresAt: issued.expiresAt, act: issued.action };
  }

  /**
   * Publish a domain event to the orchestrator's event bus.
   *
   * KNOWN BROKEN, deliberately left in place. The orchestrator has no
   * `/api/v1/events` router — it registers only
   * `/api/v1/{admin,analytics,collect,onboarding,pos,preview,procurement,
   * quality,research,scan,studio}`, `/api/templates` and the unprefixed health
   * routes (`services/agent-orchestrator/main.py:151-186`). So every call here
   * returns 404 today. It is NOT deleted, because unlike the Toast forward these
   * three call sites have no alternative consumer: whether to build the bus or
   * retire the `conversations.*` approve/reject/summarise endpoints is an open
   * founder decision, not one this method may make.
   *
   * What it must never do again is hide that. It **throws**, at `error` level,
   * with the full outbound call in the log line. Callers may not report a
   * success they did not achieve (ADR 0020 — no fabricated answers).
   */
  private async publishEvent(
    exchange: string,
    routingKey: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const url = `${AGENT_ORCHESTRATOR_URL}/api/v1/events/publish`;
    try {
      await axios.post(url, {
        exchange,
        routing_key: routingKey,
        payload,
      });
    } catch (error) {
      const status = error?.response?.status;
      const permanent = status === 404 || status === 405;
      this.logger.error(
        `Event publish FAILED — POST ${url} exchange=${exchange} ` +
          `routing_key=${routingKey} status=${status ?? "no-response"}` +
          `${permanent ? " (PERMANENT: the orchestrator does not serve this route)" : ""}: ` +
          `${error.message}`,
      );
      throw new Error(
        `event bus unavailable (POST /api/v1/events/publish → ` +
          `${status ?? "no response"}${permanent ? ", route not served" : ""})`,
      );
    }
  }

  /**
   * A conversation belongs to one house, and a caller may act only on their own
   * house's (ADR 0147: the token decides the restaurant). Every by-id method
   * below takes the caller's `restaurantId` as a REQUIRED argument and filters
   * on it, so forgetting the house is a compile error rather than an unfiltered
   * query. A row in another house answers exactly like a row that does not
   * exist — a 404, never a 403, so the answer cannot confirm an id.
   */
  private requireHouse(restaurantId: string | undefined | null): string {
    if (!restaurantId) {
      throw new Error("restaurantId is required to act on a conversation");
    }
    return restaurantId;
  }

  private notFound(): NotFoundException {
    return new NotFoundException("Conversation not found");
  }

  /**
   * Update one conversation, only if it is this house's. `.eq("id")` alone
   * matches nothing-or-anything without an error, so the affected row is read
   * back: zero rows is "not this house's" and never a quiet success.
   */
  private async updateOwned(
    conversationId: string,
    restaurantId: string,
    updates: Record<string, unknown>,
  ): Promise<{ error?: string }> {
    if (!UUID_RE.test(conversationId)) throw this.notFound();
    const { data, error } = await this.databaseService.supabase
      .from("procurement_conversations")
      .update(updates)
      .eq("id", conversationId)
      .eq("restaurant_id", restaurantId)
      .select("id");
    if (error) return { error: error.message || "update failed" };
    if (!data || data.length === 0) throw this.notFound();
    return {};
  }

  /**
   * The order named in a by-order read is this house's, or the read is a 404.
   * `procurement_orders.restaurant_id` is NOT NULL, so no order is shared. A
   * missing id and another house's id answer the same, so the answer cannot
   * confirm an id; a failed read throws, so it is a 500 and never an empty list
   * (ADR 0147; ADR 0171).
   */
  async assertOrderInHouse(orderId: string, restaurantId: string) {
    this.requireHouse(restaurantId);
    if (!UUID_RE.test(orderId)) throw new NotFoundException("Order not found");
    const { data, error } = await this.databaseService.supabase
      .from("procurement_orders")
      .select("id")
      .eq("id", orderId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      throw new Error(`could not read the order's house: ${error.message}`);
    }
    if (!data) throw new NotFoundException("Order not found");
  }

  /**
   * The vendor named in a by-provider read is this house's, or the read is a
   * 404 — the same check the provider-intelligence routes make (PR #416). A
   * vendor row with no house is not any house's (founder, 2026-09-25: each
   * house owns its vendor rows), so it is a 404 here too.
   */
  async assertProviderInHouse(providerId: string, restaurantId: string) {
    this.requireHouse(restaurantId);
    if (!UUID_RE.test(providerId)) {
      throw new NotFoundException("Vendor not found");
    }
    const { data, error } = await this.databaseService.supabase
      .from("providers")
      .select("id")
      .eq("id", providerId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      throw new Error(`could not read the vendor's house: ${error.message}`);
    }
    if (!data) throw new NotFoundException("Vendor not found");
  }

  // ── New: Listing & Filtering ──────────────────────────────────────

  /**
   * List this house's conversations with filtering and pagination. The house is
   * required and always applied: this used to filter `if (options.restaurantId)`,
   * so a caller that passed none (by-order, by-provider, a session naming no
   * house) read every house's vendor messages.
   */
  async listConversations(options: ListConversationsOptions) {
    const restaurantId = this.requireHouse(options.restaurantId);
    try {
      const { page, limit, sortBy, sortOrder } = options;
      const offset = (page - 1) * limit;

      // Always a LEFT join. An !inner join here silently drops every message that has
      // no order — which is most of them, since a negotiation precedes its order.
      // Order-number filtering runs off order_number_snapshot instead (see below).
      let query = this.databaseService.supabase
        .from("procurement_conversations")
        .select(
          `
          *,
          providers (id, name),
          procurement_orders (id, order_number, quantity, status, negotiated_price, final_price, inventory:inventory_id(wine_name))
        `,
          { count: "exact" },
        );

      // Apply filters. The house first, unconditionally, then the role —
      // also unconditionally, never behind an opt-in filter a caller could
      // omit (ADR 0167/0230; see `isOwnerOrManager` above).
      query = query.eq("restaurant_id", restaurantId);
      if (!isOwnerOrManager(options.callerRole)) {
        query = query.or(WITHHOLD_HOUSE_DRAFT).or(WITHHOLD_HOUSE_CANCELLED)
          .or(WITHHOLD_NON_VENDOR);
      }
      if (options.providerId) {
        query = query.eq("provider_id", options.providerId);
      }
      if (options.orderId) {
        query = query.eq("order_id", options.orderId);
      }
      if (options.orderNumber) {
        // Snapshot rather than the joined column: it is kept in sync by trigger and
        // survives deletion of the order, so history stays searchable either way.
        query = query.ilike(
          "order_number_snapshot",
          `%${options.orderNumber.trim()}%`,
        );
      }
      if (options.threadKey) {
        query = query.eq("thread_key", options.threadKey);
      }
      if (options.channel) {
        query = query.eq("channel", options.channel);
      }
      // Direction may be stored as OUTBOUND/INBOUND (legacy) or lowercase —
      // match case-insensitively via ilike exact pattern.
      if (options.direction) {
        const dir = options.direction.trim().toLowerCase();
        if (!ALLOWED_DIRECTIONS.has(dir)) {
          throw new Error(
            `Invalid direction "${options.direction}". Use inbound or outbound.`,
          );
        }
        query = query.ilike("direction", dir);
      }
      if (options.sentiment) {
        const sent = options.sentiment.trim().toLowerCase();
        if (!ALLOWED_SENTIMENTS.has(sent)) {
          throw new Error(
            `Invalid sentiment "${options.sentiment}". Use positive, neutral, negative, or unclassified.`,
          );
        }
        if (sent === "unclassified") {
          // Align with client normalizeSentiment: null OR empty string
          query = query.or("detected_sentiment.is.null,detected_sentiment.eq.");
        } else {
          query = query.ilike("detected_sentiment", sent);
        }
      }
      if (options.dateFrom) {
        query = query.gte("created_at", options.dateFrom);
      }
      if (options.dateTo) {
        query = query.lte("created_at", options.dateTo);
      }
      if (options.search) {
        query = query.ilike("message_text", `%${options.search}%`);
      }
      if (options.status) {
        query = query.eq("delivery_status", options.status);
      }

      // Quarter filter: convert Q1-Q4 + year to date range
      if (options.quarter && options.year) {
        const yr = parseInt(options.year, 10);
        const q = parseInt(options.quarter.replace("Q", ""), 10);
        const startMonth = (q - 1) * 3;
        const qStart = new Date(yr, startMonth, 1).toISOString();
        const qEnd = new Date(yr, startMonth + 3, 0, 23, 59, 59).toISOString();
        query = query.gte("created_at", qStart).lte("created_at", qEnd);
      } else if (options.year && options.month) {
        const yr = parseInt(options.year, 10);
        const mo = parseInt(options.month, 10) - 1;
        const mStart = new Date(yr, mo, 1).toISOString();
        const mEnd = new Date(yr, mo + 1, 0, 23, 59, 59).toISOString();
        query = query.gte("created_at", mStart).lte("created_at", mEnd);
      } else if (options.year) {
        const yr = parseInt(options.year, 10);
        query = query
          .gte("created_at", new Date(yr, 0, 1).toISOString())
          .lte("created_at", new Date(yr, 11, 31, 23, 59, 59).toISOString());
      }

      // Sorting
      const validSortFields = ["created_at", "sent_at", "received_at"];
      const sortField = validSortFields.includes(sortBy)
        ? sortBy
        : "created_at";
      const ascending = sortOrder === "asc";
      // `id` breaks ties, so letters stored at one instant cannot repeat on one
      // page and go missing from the next.
      query = query.order(sortField, { ascending }).order("id", { ascending });

      // Pagination
      query = query.range(offset, offset + limit - 1);

      const { data, error, count } = await query;

      if (error) {
        this.logger.error(`List conversations error: ${error.message}`);
        throw new Error(error.message);
      }

      return {
        conversations: flattenWineName(data || []),
        total: count || 0,
        page,
        limit,
        totalPages: Math.ceil((count || 0) / limit),
      };
    } catch (error) {
      this.logger.error(`Failed to list conversations: ${error.message}`);
      throw error;
    }
  }

  /**
   * List conversations paginated BY THREAD rather than by message.
   *
   * Message-level pagination splits a thread across the pager, so a 6-message
   * negotiation renders as 4 + 2 and looks broken. Here the page boundary always
   * falls between threads: the RPC selects a page of thread keys, then every message
   * belonging to those threads is fetched in one go.
   */
  async listConversationThreads(options: ListConversationsOptions) {
    const { page, limit } = options;

    if (!options.restaurantId) {
      throw new Error("restaurantId is required to list conversation threads");
    }

    const direction = options.direction?.trim().toLowerCase();
    if (direction && !ALLOWED_DIRECTIONS.has(direction)) {
      throw new Error(
        `Invalid direction "${options.direction}". Use inbound or outbound.`,
      );
    }
    const sentiment = options.sentiment?.trim().toLowerCase();
    if (sentiment && !ALLOWED_SENTIMENTS.has(sentiment)) {
      throw new Error(
        `Invalid sentiment "${options.sentiment}". Use positive, neutral, negative, or unclassified.`,
      );
    }

    const window = resolveDateWindow(options);

    const { data: threadRows, error: threadError } =
      await this.databaseService.supabase.rpc("list_conversation_threads", {
        p_restaurant_id: options.restaurantId,
        p_provider_id: options.providerId ?? null,
        p_channel: options.channel ?? null,
        p_direction: direction ?? null,
        p_sentiment: sentiment ?? null,
        p_status: options.status ?? null,
        p_search: options.search ?? null,
        p_order_number: options.orderNumber ?? null,
        p_thread_key: options.threadKey ?? null,
        p_date_from: window.from,
        p_date_to: window.to,
        p_limit: limit,
        p_offset: (page - 1) * limit,
        // ADR 0167/0230: withheld INSIDE the RPC (migration 20261016000000),
        // so the thread count, first/last times, search and paging never see
        // a HOUSE_DRAFT/HOUSE_CANCELLED letter a non-owner/manager may not.
        // Filtering the messages below alone would still let `search` find a
        // draft's amount and count draft-only threads (PR #476 audit, 9d04c0fb6).
        p_withhold_house_letters: !isOwnerOrManager(options.callerRole),
      });

    if (threadError) {
      this.logger.error(`List threads error: ${threadError.message}`);
      throw new Error(threadError.message);
    }

    const threads = (threadRows || []) as any[];
    const total = Number(threads[0]?.total_threads ?? 0);
    const keys = threads.map((t) => t.thread_key);

    if (keys.length === 0) {
      return {
        conversations: [],
        threads: [],
        total,
        page,
        limit,
        totalPages: 0,
      };
    }

    // Whole: a page of long threads passes the 1,000-row cap, and the rows it
    // dropped were each thread's oldest letters.
    const data = await readWholeWindow<any>("these threads' letters", () => {
      let messagesQuery = this.databaseService.supabase
        .from("procurement_conversations")
        .select(
          `
        *,
        providers (id, name),
        procurement_orders (id, order_number, quantity, status, negotiated_price, final_price, inventory:inventory_id(wine_name))
      `,
          { count: "exact" },
        )
        .eq("restaurant_id", options.restaurantId)
        .in("thread_key", keys);
      // A thread the RPC returned may still hold a withheld letter (a vendor
      // reply beside a draft): every message of the thread is fetched here, so
      // the same rule is applied again to the messages themselves.
      if (!isOwnerOrManager(options.callerRole)) {
        messagesQuery = messagesQuery
          .or(WITHHOLD_HOUSE_DRAFT)
          .or(WITHHOLD_HOUSE_CANCELLED)
          .or(WITHHOLD_NON_VENDOR);
      }
      return messagesQuery;
    });
    data.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

    return {
      conversations: flattenWineName(data),
      threads: threads.map((t) => ({
        key: t.thread_key,
        messageCount: Number(t.message_count),
        firstAt: t.first_at,
        lastAt: t.last_at,
        orderId: t.order_id,
        orderNumber: t.order_number,
        providerId: t.provider_id,
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Get a full conversation thread by threadId.
   *
   * `callerRole` is the role in THIS house (ADR 0162). A caller who is not
   * owner or manager never receives a `HOUSE_DRAFT`/`HOUSE_CANCELLED`
   * credit-claim letter's message (ADR 0167/0230; PR #476 audit, 9d04c0fb6);
   * omitting it is the least trusted case, never the most.
   */
  async getThread(
    threadId: string,
    restaurantId: string,
    callerRole?: string | null,
  ) {
    try {
      const select = `
          *,
          providers (id, name),
          procurement_orders (id, order_number, quantity, status, negotiated_price)
        `;

      // Tenant scope is mandatory: thread keys are derived from Gmail thread ids, so
      // without this any authenticated user could read another restaurant's entire
      // negotiation history by guessing or replaying a key.
      const withhold = !isOwnerOrManager(callerRole);
      const scoped = () => {
        const q = this.databaseService.supabase
          .from("procurement_conversations")
          .select(select)
          .eq("restaurant_id", restaurantId);
        return withhold
          ? q
              .or(WITHHOLD_HOUSE_DRAFT)
              .or(WITHHOLD_HOUSE_CANCELLED)
              .or(WITHHOLD_NON_VENDOR)
          : q;
      };

      // thread_key is the durable identity. Older callers (and saved links) may still
      // pass an order UUID, so fall back to order_id when the key matches nothing.
      let { data, error } = await scoped()
        .eq("thread_key", threadId)
        .order("created_at", { ascending: true });

      if (!error && (!data || data.length === 0) && UUID_RE.test(threadId)) {
        ({ data, error } = await scoped()
          .eq("order_id", threadId)
          .order("created_at", { ascending: true }));
      }

      if (error) {
        throw new Error(error.message);
      }

      const messages = data || [];
      const provider = messages[0]?.providers || null;
      const order = messages[0]?.procurement_orders || null;

      return {
        thread_id: threadId,
        message_count: messages.length,
        first_message_at: messages[0]?.created_at || null,
        last_message_at: messages[messages.length - 1]?.created_at || null,
        summary: null,
        summary_updated_at: null,
        provider,
        order,
        messages: messages.map((m) => ({
          id: m.id,
          direction: m.direction,
          channel: m.channel,
          message_text: m.message_text,
          ai_generated: m.ai_generated,
          detected_intent: m.detected_intent,
          detected_sentiment: m.detected_sentiment,
          sent_at: m.sent_at,
          received_at: m.received_at,
          created_at: m.created_at,
        })),
      };
    } catch (error) {
      this.logger.error(`Failed to get thread: ${error.message}`);
      throw error;
    }
  }

  /**
   * Regenerate summary for a conversation's thread.
   *
   * A caller who is not owner or manager is answered "not found" for a
   * `HOUSE_DRAFT`/`HOUSE_CANCELLED` credit-claim letter, exactly as
   * `getConversation` answers (ADR 0167/0230; PR #476 audit, 9d04c0fb6).
   */
  async regenerateSummary(
    conversationId: string,
    restaurantId: string,
    callerRole?: string | null,
  ) {
    this.requireHouse(restaurantId);
    try {
      // Get the thread_id for this conversation — this house's only.
      if (!UUID_RE.test(conversationId)) throw this.notFound();
      let convQuery = this.databaseService.supabase
        .from("procurement_conversations")
        .select("id, order_id")
        .eq("id", conversationId)
        .eq("restaurant_id", restaurantId);
      if (!isOwnerOrManager(callerRole)) {
        convQuery = convQuery
          .or(WITHHOLD_HOUSE_DRAFT)
          .or(WITHHOLD_HOUSE_CANCELLED)
          .or(WITHHOLD_NON_VENDOR);
      }
      const { data: conv, error } = await convQuery.maybeSingle();

      if (error) throw new Error(error.message);
      if (!conv) throw this.notFound();

      // Publish event to trigger summarization in the EmailParsingAgent.
      // If this does not land, nothing was requested of anything — saying
      // "Summary regeneration requested" anyway is a fabricated success.
      try {
        await this.publishEvent("email.events", "email.summarize.requested", {
          order_id: conv.order_id,
          conversation_id: conversationId,
          requested_at: new Date().toISOString(),
        });
      } catch (e) {
        return {
          success: false,
          order_id: conv.order_id,
          error: `Summary regeneration could not be requested — ${e.message}. Nothing was queued.`,
        };
      }

      return {
        success: true,
        order_id: conv.order_id,
        message: "Summary regeneration requested",
      };
    } catch (error) {
      this.logger.error(`Failed to regenerate summary: ${error.message}`);
      throw error;
    }
  }

  /**
   * Get aggregated conversation statistics
   */
  async getStats(restaurantId: string) {
    // Required, like every other read here: `if (restaurantId)` counted every
    // house's messages for a session that named none.
    this.requireHouse(restaurantId);
    try {
      const conversations = await readWholeWindow<any>("this house's letters", () => {
        return this.databaseService.supabase
          .from("procurement_conversations")
          .select(
            "id, channel, direction, provider_id, detected_sentiment, created_at",
            { count: "exact" },
          )
          // These are the vendor negotiation's numbers; a team or guest message
          // (`gmail_read_all`) is not part of them and is not counted.
          .or(WITHHOLD_NON_VENDOR)
          // The house filter closes the chain, so ADR-0171's claim reads it as
          // the statement's last call; the filters AND either way.
          .eq("restaurant_id", restaurantId);
      });

      // Aggregate stats
      const byChannel: Record<string, number> = {};
      const byDirection: Record<string, number> = {};
      const byProvider: Record<string, number> = {};
      const bySentiment: Record<string, number> = {};
      const byMonth: Record<string, number> = {};

      for (const c of conversations) {
        // By channel
        byChannel[c.channel] = (byChannel[c.channel] || 0) + 1;
        // By direction (normalize casing)
        const dir = String(c.direction || "")
          .trim()
          .toLowerCase();
        if (dir) byDirection[dir] = (byDirection[dir] || 0) + 1;
        // By provider
        if (c.provider_id) {
          byProvider[c.provider_id] = (byProvider[c.provider_id] || 0) + 1;
        }
        // By sentiment (normalize; null → unclassified)
        const sent = String(c.detected_sentiment || "")
          .trim()
          .toLowerCase();
        const sentKey = sent || "unclassified";
        bySentiment[sentKey] = (bySentiment[sentKey] || 0) + 1;
        // By month
        if (c.created_at) {
          const monthKey = c.created_at.substring(0, 7); // YYYY-MM
          byMonth[monthKey] = (byMonth[monthKey] || 0) + 1;
        }
      }

      return {
        total: conversations.length,
        byChannel,
        byDirection,
        byProvider,
        bySentiment,
        byMonth,
      };
    } catch (error) {
      this.logger.error(`Failed to get stats: ${error.message}`);
      throw error;
    }
  }

  /**
   * Get conversation by ID, if it is this house's. Null is "not found" — the
   * same answer for a missing id and another house's, and now also for a
   * `HOUSE_DRAFT`/`HOUSE_CANCELLED` credit-claim letter when `callerRole` is
   * not owner or manager (ADR 0167/0230; PR #476 audit round 2, R1b) — a
   * failed read throws instead.
   */
  async getConversation(
    conversationId: string,
    restaurantId: string,
    callerRole?: string | null,
  ): Promise<any | null> {
    this.requireHouse(restaurantId);
    if (!UUID_RE.test(conversationId)) return null;
    try {
      let query = this.databaseService.supabase
        .from("procurement_conversations")
        .select(
          `
          *,
          providers (
            id,
            name,
            contact_email,
            contact_phone
          ),
          procurement_orders (
            id,
            order_number,
            quantity,
            status,
            negotiated_price,
            final_price
          )
        `,
        )
        .eq("id", conversationId)
        .eq("restaurant_id", restaurantId);
      if (!isOwnerOrManager(callerRole)) {
        query = query.or(WITHHOLD_HOUSE_DRAFT).or(WITHHOLD_HOUSE_CANCELLED)
          .or(WITHHOLD_NON_VENDOR);
      }
      const { data, error } = await query.maybeSingle();

      if (error) {
        this.logger.error(`Supabase error: ${error.message}`);
        throw new Error(error.message);
      }

      return data ?? null;
    } catch (error) {
      this.logger.error(`Failed to get conversation: ${error.message}`);
      throw error;
    }
  }

  /**
   * Get this house's pending conversations. The house is required: the filter
   * used to apply only `if (restaurantId)`, so omitting it listed every house's.
   */
  async getPendingConversations(restaurantId: string): Promise<any[]> {
    this.requireHouse(restaurantId);
    try {
      const query = this.databaseService.supabase
        .from("procurement_conversations")
        .select(
          `
          *,
          providers (name),
          procurement_orders (id, order_number, quantity, status, negotiated_price)
        `,
        )
        .eq("delivery_status", "pending")
        .eq("restaurant_id", restaurantId)
        .order("created_at", { ascending: true });

      const { data, error } = await query;

      if (error) {
        this.logger.error(`Supabase error: ${error.message}`);
        throw new Error(error.message);
      }

      return data || [];
    } catch (error) {
      // A failed read is not an empty queue. This used to `return []` here,
      // so `GET /conversations/pending/list` answered `{ count: 0 }` — "no
      // vendor is waiting on you" — over a read that never happened, and the
      // house counter (sketch 119 D) would have printed that zero as an
      // answer. The controller turns the throw into its own 500; the mobile
      // feed keeps its own catch (mobile.service.ts), which is its call.
      this.logger.error(
        `Failed to get pending conversations: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not read the replies waiting on this house",
      );
    }
  }

  /**
   * Approve conversation
   * Updates database and publishes conversation.approved event
   */
  async approveConversation(
    conversationId: string,
    restaurantId: string,
    options: ApprovalOptions,
    actor: { userId: string; challenge: string | null | undefined },
    callerRole?: string | null,
  ): Promise<{ success: boolean; messageSent: boolean; error?: string }> {
    this.requireHouse(restaurantId);
    // ── THE GATE, BEFORE ANYTHING IS WRITTEN (ADR 0175 D9/D10, 2026-09-21) ──
    // Outside the try below on purpose: that block turns every error into
    // `{ success: false }`, and a refused seal is a 403, not a failed approval.
    // Order: this house's row (404 otherwise — ADR 0171), then WHO (owner,
    // manager or grantee), then the seal over the exact words that would be
    // released — so an edited message needs its own seal.
    // The caller's role is passed (#436 merging main, 2026-09-27): a staff
    // caller, grantee or not, is answered 404 on a HOUSE_DRAFT/HOUSE_CANCELLED
    // letter exactly as the by-id read answers them (ADR 0167/0230), and an
    // owner or manager reaches the house-letter refusal below.
    const target = await this.getConversation(conversationId, restaurantId, callerRole);
    if (!target) throw this.notFound();
    const { seal, authority } = this.requireGate();
    const standing = await authority.assertMaySend(actor?.userId ?? "", restaurantId, "approve this message to the vendor", {
      canAsk: false,
    });
    const { message, to } = this.approvalTarget(target, options.modifiedMessage);
    await seal.redeem({
      restaurantId,
      actorUserId: actor.userId,
      subjectKind: "procurement_conversation",
      subjectId: conversationId,
      action: CONVERSATION_APPROVE_ACT,
      args: conversationApproveSealArgs({ conversationId, message, to }),
      challenge: actor.challenge,
    });
    // A release under a grant is on the security ledger before anything is
    // written or sent (ADR 0112 F12; founder answer 4, 2026-09-21).
    await authority.witnessGrantUse(standing.basis === "grant" ? standing.grant.id : null, {
      userId: actor.userId,
      restaurantId,
      act: CONVERSATION_APPROVE_ACT,
      subject: `procurement_conversation:${conversationId}`,
    });
    try {
      // 1. Update conversation in database
      const updates: any = {
        manager_approval_status: options.modifiedMessage
          ? "modified"
          : "approved",
        approval_channel: options.approvalChannel,
        resumed_at: new Date().toISOString(),
      };

      if (options.modifiedMessage) {
        updates.manager_approved_message = options.modifiedMessage;
      }

      if (options.managerNotes) {
        updates.manager_notes = options.managerNotes;
      }

      // Calculate time to approval. The controller route this serves is
      // already `@Roles("owner","manager")`-gated, so `callerRole` is passed
      // through rather than left to default: the read withholds nothing
      // because the caller is verified, not because it forgot to ask. A house
      // letter it returns is refused just below. [#436 merging main,
      // 2026-09-27: on #436 the route carries no @Roles — WHO is the gate
      // above (owner, manager or grantee, ADR 0175 D10) — so a staff grantee's
      // role withholds the two letter statuses here as on every read.]
      const conversation = await this.getConversation(
        conversationId,
        restaurantId,
        callerRole,
      );
      if (!conversation) throw this.notFound();

      // PR #476 audit (Train 5 BLOCK, tightened in round 6): "approve" here
      // means "publish conversation.approved", which resumes the procurement
      // agent and has it send the vendor message itself. A house letter
      // (`outbound_email_type: "HOUSE_LETTER"`, ADR 0118 composer / ADR 0230
      // credit-claim draft) is never sent that way: it leaves only through
      // house-letters' own dispatcher, which reads HOUSE_QUEUED after the
      // undo window. So no house letter, in any status, is a vendor reply
      // waiting on this decision:
      //   - HOUSE_DRAFT: nobody has asked to send it yet;
      //   - HOUSE_QUEUED: already scheduled — approving it would send it a
      //     second time, around the undo window;
      //   - HOUSE_CANCELLED: discarded;
      //   - HOUSE_FAILED / SENT: the dispatcher already tried or delivered.
      // Refused on either signal — the type column, or any of the four
      // HOUSE_* words in LETTER_STATUS (house-letters.service.ts) — so a row
      // carrying one without the other is still caught. SENT is not in the
      // status set because AI-path rows use it too; a SENT house letter is
      // caught by its type. The agent refuses the same four words when it
      // claims a send (provider_conversation_agent.py
      // `_HOUSE_LETTER_STATUSES`), so a conversation.approved that reaches it
      // by any other publisher cannot send a house letter either.
      if (
        conversation.outbound_email_type === "HOUSE_LETTER" ||
        HOUSE_LETTER_STATUSES.has(conversation.status)
      ) {
        return {
          success: false,
          messageSent: false,
          error: houseLetterApproveRefusal(conversation.status),
        };
      }

      // A closed draft is not waiting on anyone (ADR 0266, F-106). Read from
      // this second fetch, not `target`, so a draft replaced between the two
      // reads is still caught.
      if (CLOSED_DRAFT_STATUSES.has(conversation.status)) {
        return {
          success: false,
          messageSent: false,
          error:
            conversation.status === "CANCELLED"
              ? "This draft was closed when its order was cancelled and cannot be approved."
              : "This draft was replaced or discarded and cannot be approved. Open the order's waiting draft instead.",
        };
      }

      if (conversation.paused_at) {
        const pausedAt = new Date(conversation.paused_at);
        const now = new Date();
        const diffSeconds = Math.floor(
          (now.getTime() - pausedAt.getTime()) / 1000,
        );
        updates.time_to_approval_seconds = diffSeconds;
      }

      const { error: updateError } = await this.updateOwned(
        conversationId,
        restaurantId,
        updates,
      );

      if (updateError) {
        this.logger.error(`Failed to update conversation: ${updateError}`);
        return {
          success: false,
          messageSent: false,
          error: updateError,
        };
      }

      // 2. Publish conversation.approved so the procurement agent resumes and
      //    sends the vendor message.
      //
      //    NOTHING IN THIS METHOD SENDS A MESSAGE. Until 2026-09-01 this
      //    returned `messageSent: true` unconditionally — including after the
      //    publish above had 404'd and been swallowed — so the endpoint
      //    reported a vendor message that was never sent. That is a fabricated
      //    success under ADR 0020, and it is now impossible: `messageSent` is
      //    only ever true where the gateway holds evidence of a send, and the
      //    gateway never holds that evidence.
      try {
        await this.publishEvent(
          "conversation.events",
          "conversation.approved",
          {
            conversation_id: conversationId,
            approval_channel: options.approvalChannel,
            modified: !!options.modifiedMessage,
          },
        );

        this.logger.log(
          `Published conversation.approved event for ${conversationId}`,
        );
      } catch (eventError) {
        return {
          success: false,
          messageSent: false,
          error:
            `The approval was recorded, but it could not be dispatched — ${eventError.message}. ` +
            `No message has been sent to the vendor.`,
        };
      }

      // The event was accepted. That is a dispatch, not a send — the agent may
      // still fail downstream — so we do not claim the message went out.
      return { success: true, messageSent: false };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error(`Failed to approve conversation: ${error.message}`);
      return { success: false, messageSent: false, error: error.message };
    }
  }

  /**
   * Edit message (without approving yet)
   */
  async editMessage(
    conversationId: string,
    restaurantId: string,
    newMessage: string,
    managerNotes?: string,
  ): Promise<{ success: boolean; error?: string }> {
    this.requireHouse(restaurantId);
    try {
      const updates: any = {
        manager_approved_message: newMessage,
      };

      if (managerNotes) {
        updates.manager_notes = managerNotes;
      }

      const { error } = await this.updateOwned(
        conversationId,
        restaurantId,
        updates,
      );

      if (error) {
        this.logger.error(`Failed to edit message: ${error}`);
        return { success: false, error };
      }

      return { success: true };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error(`Failed to edit message: ${error.message}`);
      return { success: false, error: error.message };
    }
  }

  /**
   * Reject conversation
   * Updates database and publishes conversation.rejected event
   */
  async rejectConversation(
    conversationId: string,
    restaurantId: string,
    reason?: string,
    managerNotes?: string,
  ): Promise<{ success: boolean; error?: string }> {
    this.requireHouse(restaurantId);
    try {
      // 1. Update conversation in database
      const updates: any = {
        manager_approval_status: "rejected",
        resumed_at: new Date().toISOString(),
      };

      if (reason) {
        updates.manager_notes = managerNotes
          ? `${reason} - ${managerNotes}`
          : reason;
      } else if (managerNotes) {
        updates.manager_notes = managerNotes;
      }

      const { error: updateError } = await this.updateOwned(
        conversationId,
        restaurantId,
        updates,
      );

      if (updateError) {
        this.logger.error(`Failed to update conversation: ${updateError}`);
        return { success: false, error: updateError };
      }

      // 2. Publish conversation.rejected so the procurement agent resumes.
      //    Same rule as approve: if the dispatch does not land, the action did
      //    not complete and must not report success.
      try {
        await this.publishEvent(
          "conversation.events",
          "conversation.rejected",
          {
            conversation_id: conversationId,
            reason,
          },
        );

        this.logger.log(
          `Published conversation.rejected event for ${conversationId}`,
        );
      } catch (eventError) {
        return {
          success: false,
          error:
            `The rejection was recorded, but it could not be dispatched — ${eventError.message}. ` +
            `The agent has not been told to stop.`,
        };
      }

      return { success: true };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error(`Failed to reject conversation: ${error.message}`);
      return { success: false, error: error.message };
    }
  }
}
