/**
 * RabbitMQ → WebSocket Bridge Service
 * ====================================
 * Consumes key events from RabbitMQ (published by Python agents)
 * and re-emits them to connected frontend clients via WebSocket.
 *
 * This is the CRITICAL missing piece that bridges the agent world
 * (Python/FastAPI + RabbitMQ) to the frontend world (React + Socket.IO).
 */

import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as amqplib from "amqplib";
import { WebsocketGateway } from "../../websocket/websocket.gateway";
import { DatabaseService } from "../../database/database.service";
import { InboundResponderService } from "./inbound-responder.service";
import {
  deriveTransportSignals,
  looksPromotional,
  senderAuthOf,
  type SenderAuth,
} from "./email-triage";
import {
  decodeEncodedWords,
  displayLabel,
  likeExactly,
  parseSender,
} from "../../communications/inbound-headers";
import { addressesInHeader } from "../../communications/gmail-mime";
import { senderUnconfirmed } from "../../communications/sender-authentication";
import { createHash, randomUUID } from "crypto";
import { PromotionExtractorService } from "./promotion-extractor.service";
import { ProspectsService } from "./prospects.service";
import { OWNER_AND_MANAGER, isLiveMembership } from "../tenant/live-membership";
import {
  MemberForwardSink,
  exactLikePattern,
  senderAuthenticated,
} from "./inbound-member-forward";
import { canonicalMessageId } from "../../communications/rfc822-message-id";

/** Mapping of RabbitMQ routing keys to handler methods */
interface RouteHandler {
  exchange: string;
  routingKey: string;
  /**
   * `deliveredKey` is the key the message was PUBLISHED with
   * (`msg.fields.routingKey`), not the binding pattern: under
   * `notification.#` it is `notification.promo_alert`, and so on.
   */
  handler: (msg: any, deliveredKey?: string) => void;
}

/**
 * Who may see a `notification.*` event the orchestrator publishes, keyed by
 * its routing key (fix/websocket-role-gate, 2026-09-28).
 *
 * "house" goes to `restaurant:<id>`, which every member joins, as every key did
 * before this table. "owner_manager" goes only to the house's owners and
 * managers, after a role read at send time (`emitRoleNotification`). The
 * gateway decides this, not the publisher: one table, reviewed in one place.
 *
 * Every `notification.*` routing-key literal in services/agent-orchestrator
 * must be listed here. CLAIMS `SEC-2026-09-28-WEBSOCKET-ROLE-GATE` fails the
 * build otherwise, so a new publisher has to be classified before it ships.
 * An unlisted key falls back to "house", because defaulting to owner_manager
 * would silently drop the low-stock and inventory notices staff rely on.
 *
 * Only `promo_alert` is owner/manager today. It carries a vendor's promotion
 * from `provider_promotions`, the rows GET /promotions refuses staff (ADR
 * 0124:357-362). The negotiation keys (counter offer, order approval,
 * rejection, voice negotiation, rfq winner) stay "house" until the founder
 * answers OD-180 fork 1, because the HTTP reads they mirror are open to staff
 * today.
 */
export const NOTIFICATION_AUDIENCE_BY_KEY: Readonly<
  Record<string, "house" | "owner_manager">
> = {
  "notification.promo_alert": "owner_manager",

  "notification.alert": "house",
  "notification.approval_request": "house",
  "notification.email_received": "house",
  "notification.info": "house",
  "notification.inventory_discrepancy": "house",
  "notification.inventory_surplus": "house",
  "notification.invariant_violation": "house",
  "notification.low_stock_one_tap": "house",
  "notification.order_approval": "house",
  "notification.order_confirmed": "house",
  "notification.procurement_counter_offer": "house",
  "notification.procurement_oos": "house",
  "notification.procurement_rejected": "house",
  "notification.procurement_reorder_proposed": "house",
  "notification.provider_contradiction": "house",
  "notification.push.sent": "house",
  "notification.relationship_health_alert": "house",
  "notification.review_required": "house",
  "notification.rfq_solicitation_proposed": "house",
  "notification.rfq_winner": "house",
  "notification.scarcity_auto_hold": "house",
  "notification.send": "house",
  "notification.vintage_conflict": "house",
  "notification.vintage_mismatch": "house",
  "notification.voice_negotiation_complete": "house",
  "notification.voice_review_needed": "house",
  "notification.weekly_report": "house",
  "notification.wine_type_mismatch": "house",
};

export function notificationAudience(
  deliveredKey: string | undefined,
): "house" | "owner_manager" {
  return (
    (deliveredKey && NOTIFICATION_AUDIENCE_BY_KEY[deliveredKey]) || "house"
  );
}

/** Bare, lower-cased, de-duplicated recipient addresses from an event payload. */
function toAddressList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((v) => String(v ?? "").trim().toLowerCase())
        .filter((v) => v.includes("@")),
    ),
  );
}

@Injectable()
export class RabbitMqBridgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RabbitMqBridgeService.name);
  private connection: amqplib.Connection | null = null;
  private channel: amqplib.Channel | null = null;
  private isConnected = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private readonly RECONNECT_DELAY_MS = 5000;
  /**
   * Where a house member's forwarded invoice goes (onboarding-r110-g1). Set by
   * procurement's `MemberForwardIntakeService`, never injected here: see
   * `inbound-member-forward.ts` for why. Null means today's path for all mail.
   */
  private memberForwardSink: MemberForwardSink | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly websocketGateway: WebsocketGateway,
    private readonly databaseService: DatabaseService,
    private readonly inboundResponder: InboundResponderService,
    private readonly promotionExtractor: PromotionExtractorService,
    private readonly prospects: ProspectsService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Non-blocking: attempt connection but don't crash the server if RabbitMQ is unavailable
    this.connectWithRetry();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    await this.disconnect();
  }

  // ===========================================================================
  // CONNECTION MANAGEMENT
  // ===========================================================================

  private async connectWithRetry(): Promise<void> {
    try {
      await this.connect();
    } catch (err) {
      this.logger.warn(
        `RabbitMQ bridge connection failed, retrying in ${this.RECONNECT_DELAY_MS}ms: ${err?.message || err}`,
      );
      this.scheduleReconnect();
    }
  }

  private async connect(): Promise<void> {
    const rabbitUrl = this.configService.get<string>(
      "RABBITMQ_URL",
      "amqp://localhost:5672",
    );

    this.logger.log("Connecting RabbitMQ bridge to consume agent events...");

    this.connection = await amqplib.connect(rabbitUrl);
    this.channel = await this.connection.createChannel();
    await this.channel.prefetch(50);

    // Handle connection errors for auto-reconnect
    this.connection.on("error", (err) => {
      this.logger.error(`RabbitMQ bridge connection error: ${err?.message}`);
      this.isConnected = false;
      this.scheduleReconnect();
    });

    this.connection.on("close", () => {
      if (this.isConnected) {
        this.logger.warn("RabbitMQ bridge connection closed unexpectedly");
        this.isConnected = false;
        this.scheduleReconnect();
      }
    });

    // Setup all subscriptions
    await this.setupSubscriptions();

    this.isConnected = true;
    this.logger.log(
      "RabbitMQ bridge connected - agent events will now propagate to frontend",
    );
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      await this.connectWithRetry();
    }, this.RECONNECT_DELAY_MS);
  }

  private async disconnect(): Promise<void> {
    this.isConnected = false;
    try {
      if (this.channel) await this.channel.close().catch(() => {});
      if (this.connection) await this.connection.close().catch(() => {});
    } catch {
      // Ignore cleanup errors
    }
    this.logger.log("RabbitMQ bridge disconnected");
  }

  // ===========================================================================
  // SUBSCRIPTION SETUP
  // ===========================================================================

  private async setupSubscriptions(): Promise<void> {
    const routes: RouteHandler[] = [
      // --- Stock events ---
      {
        exchange: "stock.events",
        routingKey: "stock.state.changed",
        handler: (msg) => this.handleStockStateChanged(msg),
      },
      {
        exchange: "stock.events",
        routingKey: "stock.threshold.breached",
        handler: (msg) => this.handleStockThresholdBreached(msg),
      },
      {
        exchange: "stock.events",
        routingKey: "stock.increased",
        handler: (msg) => this.handleStockIncreased(msg),
      },
      {
        exchange: "stock.events",
        routingKey: "stock.manually_corrected",
        handler: (msg) => this.handleStockManuallyCorrected(msg),
      },
      {
        exchange: "stock.events",
        routingKey: "stock.evaluated",
        handler: (msg) => this.handleStockEvaluated(msg),
      },

      // --- Procurement events ---
      {
        exchange: "procurement.events",
        routingKey: "procurement.order.created",
        handler: (msg) => this.handleOrderCreated(msg),
      },
      {
        exchange: "procurement.events",
        routingKey: "procurement.order.delivered",
        handler: (msg) => this.handleOrderDelivered(msg),
      },
      {
        exchange: "procurement.events",
        routingKey: "procurement.order.approved",
        handler: (msg) => this.handleOrderStatusChanged(msg, "APPROVED"),
      },

      // --- Notification events ---
      {
        exchange: "notification.events",
        routingKey: "notification.#",
        handler: (msg, deliveredKey) =>
          this.handleNotificationEvent(msg, deliveredKey),
      },

      // --- Report events ---
      {
        exchange: "report.events",
        routingKey: "report.generated",
        handler: (msg) => this.handleReportGenerated(msg),
      },

      // --- Menu events ---
      {
        exchange: "menu.events",
        routingKey: "menu.scan_complete",
        handler: (msg) => this.handleMenuScanComplete(msg),
      },

      // --- Verification events ---
      {
        exchange: "notification.events",
        routingKey: "notification.invariant_violation",
        handler: (msg) => this.handleInvariantViolation(msg),
      },

      // --- Additional procurement lifecycle events ---
      {
        exchange: "procurement.events",
        routingKey: "procurement.order.confirmed",
        handler: (msg) => this.handleOrderStatusChanged(msg, "CONFIRMED"),
      },
      {
        exchange: "procurement.events",
        routingKey: "procurement.order.completed",
        handler: (msg) => this.handleOrderStatusChanged(msg, "COMPLETED"),
      },

      // --- Inbound email events ---
      {
        exchange: "email.events",
        routingKey: "email.inbound.received",
        handler: (msg) => this.handleInboundEmail(msg),
      },

      // --- Vendor / conversation events ---
      {
        exchange: "procurement.events",
        routingKey: "procurement.vendor_response",
        handler: (msg) => this.handleConversationUpdated(msg),
      },
      {
        exchange: "conversation.events",
        routingKey: "conversation.summary.updated",
        handler: (msg) => this.handleConversationSummaryUpdated(msg),
      },

      // --- Recurring order events ---
      {
        exchange: "recurring.events",
        routingKey: "recurring.order.reminder",
        handler: (msg) => this.handleRecurringOrderReminder(msg),
      },
      {
        exchange: "recurring.events",
        routingKey: "recurring.order.executed",
        handler: (msg) => this.handleOrderCreated(msg),
      },

      // --- Calendar events ---
      {
        exchange: "calendar.events",
        routingKey: "calendar.event.created",
        handler: (msg) => this.handleCalendarEventCreated(msg),
      },
      {
        exchange: "calendar.events",
        routingKey: "calendar.event.updated",
        handler: (msg) => this.handleCalendarEventUpdated(msg),
      },

      // --- Invoice events ---
      {
        exchange: "invoice.events",
        routingKey: "invoice.processed",
        handler: (msg, deliveredKey) =>
          this.handleNotificationEvent(msg, deliveredKey),
      },
    ];

    for (const route of routes) {
      try {
        // Assert exchange exists (topic type, durable)
        await this.channel.assertExchange(route.exchange, "topic", {
          durable: true,
        });

        // Create a unique queue for this bridge consumer
        const queueName = `bridge.nestjs.${route.exchange}.${route.routingKey.replace(/[.#*]/g, "_")}`;
        const { queue } = await this.channel.assertQueue(queueName, {
          durable: true,
          arguments: {
            "x-message-ttl": 300000, // 5 min TTL - bridge events are ephemeral
            "x-max-length": 1000, // Cap queue size
          },
        });

        await this.channel.bindQueue(queue, route.exchange, route.routingKey);

        // Start consuming
        await this.channel.consume(
          queue,
          (msg) => {
            if (!msg) return;
            try {
              const body = JSON.parse(msg.content.toString());
              route.handler(body, msg.fields?.routingKey);
              this.channel?.ack(msg);
            } catch (err) {
              this.logger.warn(
                `Failed to process bridge message from ${route.exchange}/${route.routingKey}: ${err?.message}`,
              );
              this.channel?.ack(msg); // Ack even on error - bridge messages are ephemeral
            }
          },
          { noAck: false },
        );

        this.logger.debug(
          `Bridge subscription: ${route.exchange}/${route.routingKey} -> ${queueName}`,
        );
      } catch (err) {
        this.logger.warn(
          `Failed to setup bridge subscription ${route.exchange}/${route.routingKey}: ${err?.message}`,
        );
      }
    }
  }

  // ===========================================================================
  // EVENT HANDLERS -> WebSocket Emissions
  // ===========================================================================

  private handleStockStateChanged(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitStockUpdate(restaurantId, {
      inventory_id: payload.inventory_id,
      restaurant_id: restaurantId,
      wine_name: payload.wine_name || "Unknown",
      stock_before: payload.stock_before ?? payload.previous_stock ?? 0,
      stock_after: payload.stock_after ?? payload.current_stock ?? 0,
    });

    // Also emit as a generic event:new so RealtimeContext picks it up
    this.emitGenericEvent(restaurantId, "inventory_change", payload);
  }

  private handleStockThresholdBreached(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitLowStockAlert(restaurantId, {
      inventory_id: payload.inventory_id,
      restaurant_id: restaurantId,
      wine_name: payload.wine_name || "Unknown",
      stock_after: payload.stock_after ?? 0,
      threshold: payload.threshold ?? 3,
      urgency: payload.urgency || "medium",
      estimated_stockout_days: payload.estimated_stockout_days ?? 999,
    });

    this.emitGenericEvent(restaurantId, "inventory_change", payload);
  }

  private handleStockIncreased(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitStockUpdate(restaurantId, {
      inventory_id: payload.inventory_id,
      restaurant_id: restaurantId,
      wine_name: payload.wine_name || "Unknown",
      stock_before: payload.stock_before ?? 0,
      stock_after: payload.stock_after ?? 0,
    });

    this.emitGenericEvent(restaurantId, "inventory_change", payload);
  }

  private handleStockManuallyCorrected(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitStockUpdate(restaurantId, {
      inventory_id: payload.inventory_id,
      restaurant_id: restaurantId,
      wine_name: payload.wine_name || "Unknown",
      stock_before: payload.stock_before ?? 0,
      stock_after: payload.corrected_stock ?? payload.stock_after ?? 0,
    });

    this.emitGenericEvent(restaurantId, "inventory_change", payload);
  }

  private handleStockEvaluated(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitStockUpdate(restaurantId, {
      inventory_id: payload.inventory_id,
      restaurant_id: restaurantId,
      wine_name: payload.wine_name || "Unknown",
      stock_before: payload.stock_before ?? 0,
      stock_after: payload.stock_after ?? 0,
    });

    this.emitGenericEvent(restaurantId, "inventory_change", payload);
  }

  private handleOrderCreated(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitOrderCreated(restaurantId, {
      order_id: payload.order_id,
      wine_name: payload.wine_name,
      quantity: payload.quantity,
      provider_name: payload.provider_name,
      target_price: payload.target_price,
      status: "NEGOTIATING",
    });

    this.emitGenericEvent(restaurantId, "order_change", payload);
  }

  private handleOrderDelivered(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitOrderStatusChanged(restaurantId, {
      order_id: payload.order_id,
      wine_name: payload.wine_name,
      quantity: payload.quantity_delivered,
      status: "DELIVERED",
      previous_status: "IN_TRANSIT",
    });

    this.emitGenericEvent(restaurantId, "order_change", payload);
  }

  private handleOrderStatusChanged(msg: any, newStatus: string): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitOrderStatusChanged(restaurantId, {
      order_id: payload.order_id,
      wine_name: payload.wine_name,
      status: newStatus,
      previous_status: payload.previous_status,
    });

    this.emitGenericEvent(restaurantId, "order_change", payload);
  }

  private handleNotificationEvent(msg: any, deliveredKey?: string): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    const notification = {
      id: payload.notification_id || payload.event_id || "",
      title: payload.title || payload.event_type || "Notification",
      message: payload.message || payload.body || "",
      type: this.mapNotificationType(payload.urgency || payload.type),
      action_url: payload.action_url,
    };
    // The audience comes from the routing key, via the gateway's own table,
    // never from the body the publisher wrote (NOTIFICATION_AUDIENCE_BY_KEY).
    if (notificationAudience(deliveredKey) === "owner_manager") {
      void this.websocketGateway.emitRoleNotification(
        restaurantId,
        OWNER_AND_MANAGER,
        notification,
      );
    } else {
      this.websocketGateway.emitRestaurantNotification(
        restaurantId,
        notification,
      );
    }

    // For inbound vendor emails, also push a conversation:updated event so the
    // CommsThreadDrawer refetches the thread without requiring a manual refresh.
    if (
      payload.type === "vendor_email" &&
      (payload.order_id || payload.provider_id)
    ) {
      this.websocketGateway.emitConversationUpdated(restaurantId, {
        order_id: payload.order_id,
        provider_id: payload.provider_id,
        direction: "inbound",
        channel: "email",
      });
    }
  }

  private handleReportGenerated(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitReportReady(restaurantId, {
      report_id: payload.report_id,
      report_type: payload.report_type,
      download_url: payload.download_url || "",
    });

    this.emitGenericEvent(restaurantId, "report_event", payload);
  }

  private handleMenuScanComplete(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    this.emitGenericEvent(restaurantId, "wine_update", msg?.payload || msg);
  }

  private handleInvariantViolation(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitRestaurantNotification(restaurantId, {
      id: payload.event_id || "",
      title: "System Invariant Violation",
      message:
        payload.message ||
        payload.violation_type ||
        "Data integrity issue detected",
      type: "error",
    });
  }

  // ===========================================================================
  // INBOUND EMAIL HANDLER (NestJS fallback — stores to DB without Python agent)
  // ===========================================================================

  /** Procurement registers where a member's forwarded documents go. */
  registerMemberForwardSink(sink: MemberForwardSink): void {
    this.memberForwardSink = sink;
  }

  /**
   * Is `senderEmail` the verified address of a live owner or manager of
   * `restaurantId`? Fails closed: any read error is "no", which keeps the
   * mail on today's path.
   */
  private async isHouseLead(
    restaurantId: string,
    senderEmail: string,
  ): Promise<boolean> {
    const db = this.databaseService.supabase;
    const { data: users, error } = await db
      .from("users")
      .select("user_id, email, email_verified")
      .ilike("email", exactLikePattern(senderEmail));
    if (error) return false;
    const ids = (users ?? [])
      .filter(
        (u: any) =>
          u?.email_verified === true &&
          String(u?.email ?? "").trim().toLowerCase() === senderEmail,
      )
      .map((u: any) => u.user_id);
    if (ids.length === 0) return false;
    const { data: access, error: accessError } = await db
      .from("user_restaurant_access")
      .select("user_id, role, is_active, valid_from, valid_until")
      .eq("restaurant_id", restaurantId)
      .in("user_id", ids);
    if (accessError) return false;
    return (access ?? []).some(
      (row: any) =>
        (OWNER_AND_MANAGER as readonly string[]).includes(
          String(row?.role ?? "").toLowerCase(),
        ) && isLiveMembership(row),
    );
  }

  /**
   * File a team or guest message the wider reader mirrored. Refuses (and says
   * so in the log) anything that does not name a house AND the grant that
   * mirrored it: such a row could not be found by a revocation.
   */
  private async fileNonVendorMail(p: {
    kind: "team" | "guest";
    restaurantId: string | null;
    mirroredByGrantId: string | null;
    senderEmail: string;
    from: string;
    subject: string;
    body: string;
    gmailThreadId: string;
    gmailMessageId: string;
    messageIdHeader: string;
    inReplyTo: string;
    references: string;
    receivedAt: string;
    toAddresses: unknown;
    cc: string[] | undefined;
    transport: unknown;
    auth: SenderAuth | null;
  }): Promise<void> {
    if (!p.restaurantId || !p.mirroredByGrantId) {
      this.logger.warn(
        `handleInboundEmail: a ${p.kind} message arrived with no house or no grant, so it was not filed`,
      );
      return;
    }
    try {
      if (p.gmailMessageId) {
        const { data: existing, error: existingError } = await this.databaseService.supabase
          .from("procurement_conversations")
          .select("id")
          .eq("restaurant_id", p.restaurantId)
          .eq("gmail_message_id", p.gmailMessageId)
          .limit(1);
        // A failed duplicate check is not "not stored yet": it is said, and the
        // letter is still filed, because the bridge acks every message and a
        // letter kept twice can be seen and folded where a dropped one cannot.
        if (existingError) {
          this.logger.error(
            `handleInboundEmail: ${p.kind} duplicate check failed, filing it anyway — ${existingError.message}`,
          );
        }
        if (existing?.length) return;
      }
      const { error } = await this.databaseService.supabase
        .from("procurement_conversations")
        .insert({
          order_id: null,
          restaurant_id: p.restaurantId,
          provider_id: null,
          direction: "inbound",
          channel: "email",
          message_text: `Subject: ${p.subject}\n\n${p.body}`,
          ai_generated: false,
          received_at: p.receivedAt,
          delivery_status: "delivered",
          gmail_thread_id: p.gmailThreadId || null,
          gmail_message_id: p.gmailMessageId || null,
          message_id: p.messageIdHeader || null,
          email_headers: {
            from: p.from,
            subject: p.subject,
            message_id: p.messageIdHeader,
            in_reply_to: p.inReplyTo,
            references: p.references,
            gmail_thread_id: p.gmailThreadId,
            // The same stored shape a vendor row has (autoSubmitted is a boolean), so
            // "automatic mail never counts" can see a team or guest auto-reply.
            transport: p.transport,
            auth: p.auth,
            ...(p.cc ? { cc: p.cc } : {}),
          },
          mirrored_by_grant_id: p.mirroredByGrantId,
          kind: p.kind,
          from_address: p.senderEmail,
          to_addresses: toAddressList(p.toAddresses),
        });
      if (error) {
        this.logger.error(
          `handleInboundEmail: ${p.kind} insert failed — ${error.message}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `handleInboundEmail: ${p.kind} insert threw — ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async handleInboundEmail(msg: any): Promise<void> {
    const payload = msg?.payload || msg;
    // The Python email agents put correlation_id on the message envelope
    // (base_agent.py:660-662) and it was being dropped here — the ONLY flow
    // where a gateway NF/decision_log row can truthfully join the Python
    // decision_log chain. Mint one if absent, matching base_agent.py:549-550
    // (`message.get("correlation_id") or uuid4()`).
    const correlationId: string =
      msg?.correlation_id || payload.correlation_id || randomUUID();
    const from: string = payload.from || "";
    // RFC 2047 (QA round 6 N-2): `=?UTF-8?B?…?=` / Q / windows-1254 subjects
    // were stored and notified verbatim. Decoded here, the one choke point every
    // ingest path (shared mailbox, house inbox, webhook) publishes through.
    const subject: string = decodeEncodedWords(payload.subject || "");
    const body: string = payload.body || "";
    const attachments: Array<{
      filename: string;
      mime_type: string;
      data: string;
    }> = Array.isArray(payload.attachments) ? payload.attachments : [];
    const gmailThreadId: string = payload.gmail_thread_id || "";
    const gmailMessageId: string = payload.gmail_message_id || "";
    // One stored shape whatever door published it (rfc822-message-id.ts): the
    // row's message_id, its email_headers copy and the responder's In-Reply-To.
    const messageIdHeader: string =
      canonicalMessageId(payload.message_id_header) || "";
    const inReplyTo: string = payload.in_reply_to || "";
    const references: string = payload.references || "";
    const receivedAt: string = payload.received_at || new Date().toISOString();
    // Transport/auth signals (bulk, list, auto-submitted, SPF/DKIM/DMARC) derived from the
    // full header map the ingestion path already publishes on payload.headers. Captured now
    // for triage classification + sender verification — nothing gates on them yet (shadow phase).
    const rawHeaders =
      payload.headers && typeof payload.headers === "object"
        ? payload.headers
        : {};
    const transportSignals = deriveTransportSignals(rawHeaders, from);
    // The sender check, kept so a letter's Details can say whether it was signed (r108 mail-gap g8).
    // Only Gmail's own verdict is believed: the address webhook carries no
    // receiving-server stamp of ours, so its topmost header may be the sender's.
    const senderAuth =
      payload.source === "inbound-domain" ? null : senderAuthOf(rawHeaders, from);
    // Who was copied (r114 mail-r113-8): to_addresses keeps To and Cc as one
    // list, so the Cc line is kept apart here. Only from Gmail's own full
    // header map; the address webhook's map leaves To and Cc out, and its
    // silence is not "nobody was copied".
    const ccKept = ccOf(payload.source, rawHeaders);

    // The sender is the addr-spec a real RFC 5322 parser finds, never "the
    // first <...>" (QA round 6 N-1): `"Sales <sales@bigdist.com>"
    // <attacker@evil.example>` is attacker@evil.example, and a From that names
    // no single unambiguous mailbox is attributed to nobody
    // (`inbound-headers.ts`, which records the rule).
    const sender = parseSender(from);
    const senderEmail = sender?.address;

    // The house the letter was written to, stamped by every publisher: the
    // house inbox (the grant's house), the dedicated-domain webhook (the
    // recipient address) and the shared mailbox (`shared-mailbox-house.ts`).
    // Every read below is scoped to it. An event without one is refused
    // attribution (QA round 25): looking the sender up across every house and
    // taking the first row filed a letter to house A under house B's vendor
    // and order when both houses list the same vendor address. The letter is
    // kept for the operator, unattributed, never dropped and never guessed.
    const restaurantIdFromEvent: string | null =
      typeof payload.restaurant_id === "string" && payload.restaurant_id.trim()
        ? payload.restaurant_id.trim()
        : null;
    // ADR 0118 (retention) — which reading grant mirrored this message out of a
    // person's private mailbox, or null for the shared mailbox and the
    // dedicated-domain webhook, neither of which any personal grant covers.
    // Carried onto the row so a revocation can delete exactly the mail that
    // grant produced and nothing else. Published by
    // `HouseInboxService.readOneGrant`.
    const mirroredByGrantId: string | null =
      payload.mirrored_by_grant_id || null;

    // A From that names nobody (QA round 24, item 3) is not attributed to
    // anyone, and it is not dropped either: the letter is held in the
    // receiving house's "Who is writing" list, or for the operator when no
    // house is known, as one whose sender could not be read. The raw From
    // goes with it as the label, so a person can tell who it might be.
    if (!senderEmail) {
      this.logger.warn(
        "handleInboundEmail: From names no single unambiguous address; held, not attributed",
      );
      await this.holdLetter({
        restaurantId: restaurantIdFromEvent,
        heldReason: "sender_unreadable",
        senderEmail: null,
        senderName: rawFromLabel(from),
        subject,
        body,
        attachments,
        gmailMessageId,
        gmailThreadId,
      });
      return;
    }

    if (!restaurantIdFromEvent) {
      await this.holdUnattributed({
        senderEmail,
        senderName: displayLabel(sender),
        subject,
        body,
        attachments,
        gmailMessageId,
        gmailThreadId,
        why: payload.house_resolution || "no_house",
      });
      return;
    }
    const restaurantId: string = restaurantIdFromEvent;

    // THE WIDER READING'S NON-VENDOR MAIL (`gmail_read_all`, founder delegation
    // 2026-11-19). The reader decided `team` or `guest` from the grant's own
    // house; a message it called a vendor goes the ordinary way below. A team or
    // guest message is a plain conversation row: no provider, no order, no
    // prospect, no promotion scan, no responder, no notification. It is only
    // ever filed under a grant in a named house, so revoking that grant can find
    // it and delete it.
    const houseMailKind: string | null =
      typeof payload.house_mail_kind === "string"
        ? payload.house_mail_kind
        : null;
    if (houseMailKind === "team" || houseMailKind === "guest") {
      await this.fileNonVendorMail({
        kind: houseMailKind,
        restaurantId: restaurantIdFromEvent,
        mirroredByGrantId,
        senderEmail,
        from,
        subject,
        body,
        gmailThreadId,
        gmailMessageId,
        messageIdHeader,
        inReplyTo,
        references,
        receivedAt,
        toAddresses: payload.to_addresses,
        cc: ccKept,
        transport: transportSignals,
        auth: senderAuth,
      });
      return;
    }

    try {
      // 1. Find provider by email, in the receiving house only.
      const { data: providers, error: providersError } = await this.databaseService.supabase
        .from("providers")
        .select("id, restaurant_id, name")
        .eq("restaurant_id", restaurantId)
        // Exact, never a pattern: a From of `%@%` must not reach a vendor.
        .ilike("contact_email", likeExactly(senderEmail))
        .limit(1);
      // A failed vendor read is not "no such vendor" (ADR 0067): the path below
      // would capture the house's own vendor as a stranger's prospect and ring
      // the house about it. The bridge acks every message, so returning here
      // would lose the letter for good; it is held for the operator instead,
      // unattributed and naming the house, like a letter with no house.
      if (providersError) {
        this.logger.error(
          `handleInboundEmail: the vendor read for house ${restaurantId} failed; the letter from ${senderEmail} is held for the operator, not filed — ${providersError.message}`,
        );
        await this.holdUnattributed({
          senderEmail,
          senderName: displayLabel(sender),
          subject,
          body,
          attachments,
          gmailMessageId,
          gmailThreadId,
          why: `vendor_read_failed:${restaurantId}`,
        });
        return;
      }
      const provider = providers?.[0];
      if (!provider) {
        // onboarding-r110-g1 — the house's own owner or manager forwarded a
        // paper to the house's address. Its documents go to Receipts; it is
        // never captured as a prospect and never answered. Anyone else
        // (staff, a stranger, another house's member, an unauthenticated
        // sender) falls through to today's path below.
        if (
          payload.source === "inbound-domain" &&
          restaurantIdFromEvent &&
          this.memberForwardSink &&
          senderAuthenticated(rawHeaders, senderEmail) &&
          (await this.isHouseLead(restaurantIdFromEvent, senderEmail))
        ) {
          const result = await this.memberForwardSink({
            restaurantId: restaurantIdFromEvent,
            messageId: messageIdHeader || gmailMessageId || correlationId,
            senderEmail,
            attachments,
          });
          this.logger.log(
            `handleInboundEmail: a house lead forwarded ${result.taken} document(s) to Receipts (${result.skipped} left out)`,
          );
          return;
        }
        // D1 — cold email from an unknown sender. Capture GENUINE vendor outreach (a personal
        // intro / catalogue / wine offer, usually with an attachment) as a digest-only Prospect;
        // drop mass marketing blasts (bulk/list transport) so this never becomes a spam magnet.
        const isBulkBlast =
          transportSignals.bulk ||
          transportSignals.listMail ||
          transportSignals.autoSubmitted;
        const promotional = looksPromotional(subject, body);
        const looksOutreach = attachments.length > 0 || promotional;
        if (looksOutreach && !isBulkBlast) {
          // A display name carrying an address other than the sender's own
          // never becomes the prospect's label (QA round 6 N-1).
          const senderName = displayLabel(sender);
          // Provenance the manager can see: WHY this was captured.
          const captureReason =
            [
              attachments.length > 0 ? "attachment" : null,
              promotional ? "promotional" : null,
            ]
              .filter(Boolean)
              .join("+") || null;
          // Make the attachment chip real: persist bytes + keep refs on the prospect row.
          const persistedRefs = await this.persistProspectAttachments(
            this.prospects.domainOf(senderEmail),
            attachments,
          );
          const result = await this.prospects.captureFromColdEmail({
            senderEmail,
            senderName,
            subject,
            body,
            hasAttachments: attachments.length > 0,
            captureReason,
            attachments: persistedRefs,
            gmailMessageId: gmailMessageId || null,
            gmailThreadId: gmailThreadId || null,
            bodyPreview: body,
            // The receiving house, always set here (an event without one
            // was held above), so captureFromColdEmail never guesses one.
            restaurantId,
          });
          // Digest/notify parity with promotions — only for a NEW, attributed prospect. Triage
          // rows belong to no tenant, so there is no one to notify (they are logged instead).
          if (
            result.captured &&
            result.isNew &&
            !result.isTriage &&
            result.restaurantId
          ) {
            const label = senderName || this.prospects.domainOf(senderEmail);
            // Prospects (the "Strangers" of sketch 113) moved to
            // /communications under "Who is writing", and /promotions holds
            // offers only (ADR 0160, Open item 3, answered 2026-09-18 and
            // built 2026-09-19). The old link, /promotions?tab=prospects, pointed
            // at a tab that no longer exists, on a page staff are refused.
            // The audience is unchanged: GET /prospects is open to any member
            // (prospects.controller.ts).
            const message = `${label} reached out${attachments.length ? " with an attachment" : ""}. Review it in Communications, under Who is writing.`;
            this.websocketGateway.emitRestaurantNotification(
              result.restaurantId,
              {
                id: `prospect-${result.restaurantId}-${Date.now()}`,
                title: `New vendor prospect: ${label}`,
                message,
                type: "info",
                action_url: "/communications",
              },
            );
            void this.inboundResponder.persistManagerNotification(
              result.restaurantId,
              {
                type: "prospect",
                title: `New vendor prospect: ${label}`,
                message,
                priority: "low",
                actionUrl: "/communications",
                metadata: { kind: "prospect", domain: result.domain },
              },
            );
          }
        } else {
          this.logger.warn(
            `handleInboundEmail: no provider found for ${senderEmail} (not leaded)`,
          );
        }
        return;
      }

      // 1b. The receiving server said this letter did not come from the
      //     vendor's domain (QA round 24, item 2). It is held in this house,
      //     never filed as the vendor's: a forged invoice must not reach the
      //     order it names. Verdict: `sender-authentication.ts`.
      if (
        senderUnconfirmed(payload.ingress_authentication_results, senderEmail)
      ) {
        this.logger.warn(
          `handleInboundEmail: the receiving server could not confirm ${senderEmail} sent this; held in house ${restaurantId}, not filed under vendor ${provider.id}`,
        );
        await this.holdLetter({
          restaurantId,
          heldReason: "sender_unconfirmed",
          senderEmail,
          senderName: displayLabel(sender),
          subject,
          body,
          attachments,
          gmailMessageId,
          gmailThreadId,
        });
        return;
      }

      // 2. Match order via the reply's gmail_thread_id, read from the thread's
      //    EARLIEST stored row (its origin).
      //
      // `orderId` takes the origin's order, so the reply's text joins the
      // order the thread is stored under; when that is none, 2b below guesses.
      //
      // `threadOrderId` is the order the thread NAMES, and only the attachment
      // refs take it. A thread names an order only when its origin is an
      // outbound row with no `email_headers.in_reply_to`: a row the house sent
      // first, not a reply. Two kinds of row can be that:
      // - a staged row (an order letter, or a staff letter held for release),
      //   stored before it is sent and given its gmail_thread_id only at send
      //   (procurement.service.ts approveDraft and the auto-send sweep);
      // - a manual reply or deal confirmation sent when its order has no
      //   inbound message to answer, stored after the send with the id
      //   already set. Its order is the one the staff sent on. Nothing makes
      //   the store land before a vendor reply into the new thread does; in
      //   practice the round trip orders them.
      // In a thread the vendor opened, the origin is the vendor's own inbound
      // row, whose order may be the 2b guess. Every row that later copies that
      // order into the thread (a responder draft, scheduled, approved or
      // auto-sent; a staff reply; a deal confirmation) is stored after it and
      // so cannot be the origin. A reply that opens a NEW Gmail thread is that
      // thread's origin, and its in_reply_to refuses it. A reply row stored
      // with no in_reply_to (a deal confirmation written before confirmDeal
      // recorded it, or any reply, a deal confirmation included, to an inbound
      // message that had no Message-ID) that opens a new thread still names
      // its order there. Rows written in one transaction share created_at; a
      // tie then breaks on id, a random UUID: arbitrary, but the same on every
      // read. Direction is compared lower-cased (stage_order_letter takes any).
      let orderId: string | null = null;
      let threadOrderId: string | null = null;
      let threadId: string | null = null;
      // A FAILED thread read is not "no thread" (ADR 0067). supabase-js
      // resolves a failed read with { data: null, error }, and reading that as
      // an empty thread would hand the reply to 2b, which guesses the vendor's
      // newest open order: the reply, the notice and the responder (which can
      // stage an AUTO_SEND_SCHEDULED reply on the order it is handed) would
      // all follow the guess, even when the thread names another order. So 2b
      // does not run, and the reply is stored with no order and marked
      // `email_headers.order_match: "thread_read_failed"`, so the row says the
      // match could not be read rather than that nothing matched. It is still
      // stored: the consumer acks before this handler settles and the
      // producers advance their cursors once the publish resolves, so a
      // return here would lose the mail. The row still joins its thread in
      // the house's view, which groups on thread_key ("gm:" + gmail_thread_id,
      // set by the insert trigger), not on thread_id.
      let threadReadFailed = false;

      if (gmailThreadId) {
        const { data: thread, error: threadError } =
          await this.databaseService.supabase
            .from("procurement_conversations")
            .select(
              "id, order_id, thread_id, restaurant_id, direction, email_headers",
            )
            .eq("gmail_thread_id", gmailThreadId)
            .eq("restaurant_id", restaurantId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(1);
        if (threadError) {
          threadReadFailed = true;
          this.logger.error(
            `handleInboundEmail: thread read failed for gmail_thread_id=${gmailThreadId} — ${threadError.message}; storing the reply with no order and not guessing one`,
          );
        }
        const origin = thread?.[0];
        if (origin) {
          orderId = origin.order_id;
          threadOrderId =
            String(origin.direction).toLowerCase() === "outbound" &&
            !origin.email_headers?.in_reply_to
              ? origin.order_id
              : null;
          threadId = origin.thread_id;
        }
      }

      // 2b. Fallback — vendors often reply in a fresh thread/subject rather than
      // hitting "reply", so the exact gmail_thread_id match above can miss even
      // though this is clearly a continuation of an active negotiation. Without
      // this, the reply's price update has no order to attach to, and the only
      // way forward looks like creating a brand-new order — producing a
      // duplicate for what is really the same negotiation. Fall back to the
      // most recent still-open order for this vendor+restaurant. Never after a
      // failed thread read (above): a failed read must not become a guess.
      if (!orderId && !threadReadFailed) {
        const TERMINAL_ORDER_STATUSES = [
          "CONFIRMED",
          "IN_TRANSIT",
          "DELIVERED",
          "COMPLETED",
          "CANCELLED",
          "REJECTED",
          "FAILED",
        ];
        const { data: openOrders } = await this.databaseService.supabase
          .from("procurement_orders")
          .select("id, restaurant_id")
          .eq("provider_id", provider.id)
          .eq("restaurant_id", restaurantId)
          .not("status", "in", `(${TERMINAL_ORDER_STATUSES.join(",")})`)
          .order("requested_at", { ascending: false })
          .limit(1);
        if (openOrders?.[0]) {
          orderId = openOrders[0].id;
          this.logger.log(
            `handleInboundEmail: fallback-matched order ${orderId} for provider ${provider.id} (no gmail_thread_id hit)`,
          );
        }
      }

      // 3. Deduplicate — skip if same gmail_message_id already stored
      if (gmailMessageId) {
        const { data: existing } = await this.databaseService.supabase
          .from("procurement_conversations")
          .select("id")
          .eq("gmail_message_id", gmailMessageId)
          .limit(1);
        if (existing?.length) {
          this.logger.log(
            `handleInboundEmail: already stored gmail_message_id=${gmailMessageId}, skipping`,
          );
          return;
        }
      }

      // 4. Store inbound row
      const { data: inserted, error } = await this.databaseService.supabase
        .from("procurement_conversations")
        .insert({
          order_id: orderId,
          restaurant_id: restaurantId,
          provider_id: provider.id,
          direction: "inbound",
          channel: "email",
          message_text: `Subject: ${subject}\n\n${body}`,
          ai_generated: false,
          received_at: receivedAt,
          delivery_status: "delivered",
          thread_id: threadId,
          gmail_thread_id: gmailThreadId || null,
          gmail_message_id: gmailMessageId || null,
          message_id: messageIdHeader || null,
          email_headers: {
            from,
            subject,
            message_id: messageIdHeader,
            in_reply_to: inReplyTo,
            references,
            auth: senderAuth,
            // Who was copied (r114 mail-r113-8). Above the thread-read mark,
            // which FIX-2026-10-08-A-FAILED-THREAD-READ-DOES-NOT-BECOME-A-GUESS
            // pins as the last entries of this object.
            ...(ccKept ? { cc: ccKept } : {}),
            gmail_thread_id: gmailThreadId,
            transport: transportSignals,
            ...(threadReadFailed ? { order_match: "thread_read_failed" } : {}),
          },
          confidence_score: orderId ? 1.0 : null,
          mirrored_by_grant_id: mirroredByGrantId,
          kind: "vendor",
          from_address: senderEmail,
          to_addresses: toAddressList(payload.to_addresses),
        })
        .select("id")
        .single();

      if (error) {
        this.logger.error(
          `handleInboundEmail: DB insert failed — ${error.message}`,
        );
        return;
      }

      this.logger.log(
        `handleInboundEmail: stored inbound row ${inserted.id} (order=${orderId}, thread=${gmailThreadId})`,
      );

      // Persist attachment bytes to Storage + refs (D2) — best-effort, fire-and-forget.
      //
      // The attachment row takes `threadOrderId`, the order step 2 found this
      // reply's Gmail thread names, and never `orderId`. `orderId` may be the
      // 2b fallback's guess (this vendor's newest order whose status is not
      // terminal), or that guess read back from the inbound row an earlier
      // message in the same thread stored. `DocumentIntakeService
      // .sweepUningestedAttachments` hands `conversation_attachments.order_id`
      // to `ingest`, and `linkAndMatch` files a document that arrives with an
      // order as link_method "manual", confidence 1, and skips the PO-number
      // check, so a guess here would file an invoice against an order it may
      // not bill. With no order on the row, intake runs `autoLink`, which
      // links only when the PO number the document cites equals one of this
      // house's order numbers. The reply's text still carries `orderId` (the
      // row above, the notice and the responder below).
      void this.persistAttachments(
        inserted.id,
        threadOrderId,
        restaurantId,
        provider.id,
        attachments,
      );

      // Promotions lane (D3) — deterministic extract → provider_promotions + notify. Runs
      // for every provider-matched inbound; self-gates cheaply via the promo pre-filter.
      void this.promotionExtractor.extractAndStore({
        conversationId: inserted.id,
        restaurantId,
        providerId: provider.id,
        providerName: (provider as any).name ?? null,
        subject,
        body,
        transport: transportSignals,
      });

      // 5. Notify frontend
      this.websocketGateway.emitRestaurantNotification(restaurantId, {
        id: inserted.id,
        title: `New vendor email: ${subject.substring(0, 60)}`,
        message: `Reply received from ${senderEmail}`,
        type: "info",
        action_url: orderId ? `/orders?order=${orderId}` : undefined,
      });

      if (orderId) {
        this.websocketGateway.emitConversationUpdated(restaurantId, {
          conversation_id: inserted.id,
          order_id: orderId,
          provider_id: provider.id,
          direction: "inbound",
          channel: "email",
        });

        // 6. Hand off to the autonomous responder: understand the reply, decide
        //    the next move, and stage a one-tap-approve draft. Fire-and-forget —
        //    the responder swallows its own errors so inbound storage is never
        //    blocked by LLM latency or failures.
        void this.inboundResponder.analyzeAndDraftReply({
          inboundConversationId: inserted.id,
          orderId,
          restaurantId,
          providerId: provider.id,
          gmailThreadId: gmailThreadId || null,
          inboundRfc822MessageId: messageIdHeader || null,
          inboundReferences: references || null,
          inboundSubject: subject || null,
          inboundAttachments: attachments,
          transportSignals,
          correlationId,
        });
      }
    } catch (err: any) {
      this.logger.error(
        `handleInboundEmail: unexpected error — ${err?.message}`,
      );
    }
  }

  /**
   * D2 — persist inbound image/PDF attachments to the private `vendor-attachments`
   * Storage bucket and record refs in `conversation_attachments`. The vision flow still
   * uses the in-event base64; this runs alongside it so the manager can view what the AI
   * read and we keep a durable, deduped copy. Best-effort — never throws, never blocks.
   */
  private async persistAttachments(
    conversationId: string,
    orderId: string | null,
    restaurantId: string,
    providerId: string | null,
    attachments: Array<{ filename: string; mime_type: string; data: string }>,
  ): Promise<void> {
    if (!Array.isArray(attachments) || !attachments.length) return;
    for (const a of attachments) {
      try {
        if (!a?.data) continue;
        const buffer = Buffer.from(a.data, "base64");
        if (!buffer.length) continue;
        const sha256 = createHash("sha256").update(buffer).digest("hex");
        const safeName = (a.filename || "attachment")
          .replace(/[^\w.-]+/g, "_")
          .slice(0, 120);
        const path = `${restaurantId}/${conversationId}/${sha256.slice(0, 16)}-${safeName}`;
        const { error: upErr } = await this.databaseService.supabase.storage
          .from("vendor-attachments")
          .upload(path, buffer, {
            contentType: a.mime_type || "application/octet-stream",
            upsert: true,
          });
        if (upErr) {
          this.logger.warn(
            `persistAttachments: upload failed for ${safeName} — ${upErr.message}`,
          );
          continue;
        }
        await this.databaseService.supabase
          .from("conversation_attachments")
          .insert({
            conversation_id: conversationId,
            order_id: orderId,
            restaurant_id: restaurantId,
            provider_id: providerId,
            filename: a.filename || safeName,
            mime_type: a.mime_type || null,
            size_bytes: buffer.length,
            storage_path: path,
            sha256,
          });
      } catch (e: any) {
        this.logger.warn(
          `persistAttachments: failed for ${a?.filename} — ${e?.message}`,
        );
      }
    }
  }

  /**
   * A letter whose event names no receiving house (QA round 25): kept for
   * the operator in the unattributed bucket (email_prospects with no house,
   * listed by ProspectsService.listUnattributed for platform operators only),
   * whoever wrote it. No vendor, order, notice or responder: nothing is
   * filed against any house on its strength. Not gated on "looks like
   * outreach": a vendor's real letter must not vanish because it was plain.
   */
  private async holdUnattributed(letter: {
    senderEmail: string;
    senderName: string | null;
    subject: string;
    body: string;
    attachments: Array<{ filename: string; mime_type: string; data: string }>;
    gmailMessageId: string;
    gmailThreadId: string;
    why: string;
  }): Promise<void> {
    try {
      const refs = await this.persistProspectAttachments(
        this.prospects.domainOf(letter.senderEmail),
        letter.attachments,
      );
      const held = await this.prospects.holdUnattributed({
        senderEmail: letter.senderEmail,
        senderName: letter.senderName,
        subject: letter.subject,
        body: letter.body,
        hasAttachments: letter.attachments.length > 0,
        attachments: refs,
        gmailMessageId: letter.gmailMessageId || null,
        gmailThreadId: letter.gmailThreadId || null,
        why: letter.why,
      });
      this.logger.warn(
        `handleInboundEmail: no receiving house (${letter.why}); ${held.captured || held.duplicate ? "held unattributed for the operator" : "NOT held, see the prospects log"}, not filed under any house`,
      );
    } catch (err: any) {
      this.logger.error(
        `handleInboundEmail: no receiving house (${letter.why}) and holding the letter failed — ${err?.message}`,
      );
    }
  }

  /**
   * A letter kept for a person and filed under no vendor (QA round 24): its
   * sender could not be read, or the receiving server could not confirm it.
   * One row per letter in the house's "Who is writing" list (or the
   * operator's, with no house), with a notice to the house. Never an order,
   * a thread, an attachment for the books or a responder.
   */
  private async holdLetter(letter: {
    restaurantId: string | null;
    heldReason: "sender_unreadable" | "sender_unconfirmed";
    senderEmail: string | null;
    senderName: string | null;
    subject: string;
    body: string;
    attachments: Array<{ filename: string; mime_type: string; data: string }>;
    gmailMessageId: string;
    gmailThreadId: string;
  }): Promise<void> {
    try {
      const domain = letter.senderEmail
        ? this.prospects.domainOf(letter.senderEmail)
        : "";
      const refs = await this.persistProspectAttachments(
        domain,
        letter.attachments,
      );
      const held = await this.prospects.holdLetter({
        restaurantId: letter.restaurantId,
        heldReason: letter.heldReason,
        senderEmail: letter.senderEmail,
        senderName: letter.senderName,
        subject: letter.subject,
        body: letter.body,
        attachments: refs,
        gmailMessageId: letter.gmailMessageId || null,
        gmailThreadId: letter.gmailThreadId || null,
      });
      if (!held.captured || !held.isNew || !letter.restaurantId) return;
      const title =
        letter.heldReason === "sender_unconfirmed"
          ? `Could not confirm a letter came from ${letter.senderEmail}`
          : "A letter whose sender could not be read";
      const message =
        letter.heldReason === "sender_unconfirmed"
          ? `The receiving mail server could not confirm ${letter.senderEmail} sent "${letter.subject.slice(0, 80)}". It was not filed with that vendor. Review it in Communications, under Who is writing.`
          : `"${letter.subject.slice(0, 80)}" arrived with a From that names no single address. It was not filed with any vendor. Review it in Communications, under Who is writing.`;
      this.websocketGateway.emitRestaurantNotification(letter.restaurantId, {
        id: `held-${letter.restaurantId}-${Date.now()}`,
        title,
        message,
        type: "warning",
        action_url: "/communications",
      });
      void this.inboundResponder.persistManagerNotification(
        letter.restaurantId,
        {
          type: "prospect",
          title,
          message,
          priority:
            letter.heldReason === "sender_unconfirmed" ? "high" : "low",
          actionUrl: "/communications",
          metadata: { kind: "held_letter", held_reason: letter.heldReason },
        },
      );
    } catch (err: any) {
      this.logger.error(
        `handleInboundEmail: holding a letter (${letter.heldReason}) failed — ${err?.message}`,
      );
    }
  }

  /**
   * Persist cold-email (prospect) attachments to the private vendor-attachments bucket and
   * return refs to store on the prospect row. No conversation exists yet, so these live under a
   * `prospects/<domain>/` prefix, deduped by content hash. Best-effort — never throws.
   */
  private async persistProspectAttachments(
    domain: string,
    attachments: Array<{ filename: string; mime_type: string; data: string }>,
  ): Promise<
    Array<{
      filename: string;
      mime_type: string | null;
      size_bytes: number;
      storage_path: string;
      sha256: string;
    }>
  > {
    const out: Array<{
      filename: string;
      mime_type: string | null;
      size_bytes: number;
      storage_path: string;
      sha256: string;
    }> = [];
    if (!Array.isArray(attachments) || !attachments.length) return out;
    const safeDomain = (domain || "unknown")
      .replace(/[^\w.-]+/g, "_")
      .slice(0, 80);
    for (const a of attachments) {
      try {
        if (!a?.data) continue;
        const buffer = Buffer.from(a.data, "base64");
        if (!buffer.length) continue;
        const sha256 = createHash("sha256").update(buffer).digest("hex");
        const safeName = (a.filename || "attachment")
          .replace(/[^\w.-]+/g, "_")
          .slice(0, 120);
        const path = `prospects/${safeDomain}/${sha256.slice(0, 16)}-${safeName}`;
        const { error: upErr } = await this.databaseService.supabase.storage
          .from("vendor-attachments")
          .upload(path, buffer, {
            contentType: a.mime_type || "application/octet-stream",
            upsert: true,
          });
        if (upErr) {
          this.logger.warn(
            `persistProspectAttachments: upload failed for ${safeName} — ${upErr.message}`,
          );
          continue;
        }
        out.push({
          filename: a.filename || safeName,
          mime_type: a.mime_type || null,
          size_bytes: buffer.length,
          storage_path: path,
          sha256,
        });
      } catch (e: any) {
        this.logger.warn(
          `persistProspectAttachments: failed for ${a?.filename} — ${e?.message}`,
        );
      }
    }
    return out;
  }

  // ===========================================================================
  // CONVERSATION & CALENDAR HANDLERS
  // ===========================================================================

  private handleConversationUpdated(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitConversationUpdated(restaurantId, {
      conversation_id: payload.conversation_id || payload.id,
      order_id: payload.order_id,
      provider_id: payload.provider_id,
      direction: payload.direction || "inbound",
      channel: payload.channel || "email",
    });

    this.emitGenericEvent(restaurantId, "conversation_update", payload);
  }

  private handleConversationSummaryUpdated(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitConversationSummaryUpdated(restaurantId, {
      thread_id: payload.thread_id || payload.order_id,
      summary: payload.summary,
      message_count: payload.message_count,
    });

    this.emitGenericEvent(restaurantId, "conversation_update", payload);
  }

  private handleRecurringOrderReminder(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitRestaurantNotification(restaurantId, {
      id: payload.event_id || `recurring-${Date.now()}`,
      title: "Recurring Order Reminder",
      message:
        payload.message ||
        `Recurring order due in ${payload.days_until || 2} days`,
      type: "info",
      action_url: payload.action_url || "/orders?filter=recurring",
    });

    this.emitGenericEvent(restaurantId, "order_change", payload);
  }

  private handleCalendarEventCreated(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitCalendarEventCreated(restaurantId, {
      event_id: payload.event_id || payload.id,
      title: payload.title,
      event_type: payload.event_type,
      event_date: payload.event_date,
      order_id: payload.order_id,
      provider_id: payload.provider_id,
    });

    this.emitGenericEvent(restaurantId, "calendar_change", payload);
  }

  private handleCalendarEventUpdated(msg: any): void {
    const restaurantId = msg?.restaurant_id || msg?.payload?.restaurant_id;
    if (!restaurantId) return;

    const payload = msg?.payload || msg;
    this.websocketGateway.emitCalendarEventUpdated(restaurantId, {
      event_id: payload.event_id || payload.id,
      title: payload.title,
      event_type: payload.event_type,
      event_date: payload.event_date,
      status: payload.status,
    });

    this.emitGenericEvent(restaurantId, "calendar_change", payload);
  }

  // ===========================================================================
  // HELPERS
  // ===========================================================================

  /**
   * Emit a generic event:new that the RealtimeContext in React will pick up.
   * This uses the same shape the frontend expects from POST /events.
   */
  private emitGenericEvent(
    restaurantId: string,
    eventType: string,
    payload: any,
  ): void {
    const room = `restaurant:${restaurantId}`;
    this.websocketGateway.server?.to(room).emit("event:new", {
      id: payload?.event_id || `bridge-${Date.now()}`,
      eventType,
      sourcePage: "agent",
      restaurantId,
      payload,
      createdAt: new Date().toISOString(),
    });
  }

  private mapNotificationType(
    urgency: string,
  ): "info" | "success" | "warning" | "error" {
    switch (urgency?.toLowerCase()) {
      case "critical":
      case "error":
        return "error";
      case "high":
      case "warning":
        return "warning";
      case "success":
        return "success";
      default:
        return "info";
    }
  }

  // ===========================================================================
  // HEALTH CHECK
  // ===========================================================================

  getHealth(): { connected: boolean; subscriptions: number } {
    return {
      connected: this.isConnected,
      subscriptions: this.isConnected ? 21 : 0, // number of route handlers
    };
  }
}

/**
 * A From that names nobody, as a label a person can read: control characters
 * out, whitespace folded, at most 200 characters. Shown only beside "could
 * not read who sent it", never as a sender.
 */
function rawFromLabel(from: string): string | null {
  const s = (from || "")
    // Control characters are what this strips.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s ? s.slice(0, 200) : null;
}

/**
 * The Cc line of an inbound letter as a list (r114 mail-r113-8), or undefined
 * when it cannot be known: the address webhook's header map leaves To and Cc
 * out, and a map with no From is not a full Gmail header set. An empty list
 * means the letter copied nobody.
 */
export function ccOf(source: unknown, headers: Record<string, unknown>): string[] | undefined {
  if (source === "inbound-domain") return undefined;
  if (typeof headers.from !== "string") return undefined;
  return addressesInHeader(typeof headers.cc === "string" ? headers.cc : "");
}
