import {
  Injectable,
  Logger,
  HttpException,
  HttpStatus,
  Optional,
  Inject,
  forwardRef,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as crypto from "crypto";
import axios, { AxiosInstance } from "axios";
import { isSafePathSegment } from "../common/http/safe-path";
import { CacheService } from "../common/cache/cache.service";
import { DatabaseService } from "../database/database.service";
import { LowStockAlertsService } from "../notifications/low-stock-alerts.service";
import { ToastMenuDto, ToastMenuListResponseDto } from "./dto/toast-menu.dto";
import {
  CreateToastOrderDto,
  ToastOrderResponseDto,
  ToastSalesResponseDto,
  ToastSalesDataDto,
  ToastOrderStatus,
} from "./dto/toast-order.dto";
import {
  ToastWebhookDto,
  ToastWebhookResponseDto,
  ToastWebhookEventType,
} from "./dto/toast-webhook.dto";
import { ToastUpstream, TOAST_UPSTREAM_ROUTES } from "./toast-upstream";

/**
 * Whether a failed stock call may succeed if tried again: no answer at all
 * (no code), a lost connection, a deadlock, a timeout, an overloaded server.
 * A refusal ("no stock to pour", "no sale booked") will refuse again.
 */
function mayPassNextTime(error: { code?: string }): boolean {
  return !error.code || /^(08|40|53|57|55P03|PGRST00)/.test(error.code);
}

/**
 * Toast API Service
 *
 * Provides proxy endpoints for Toast POS API:
 * - Handles OAuth token management
 * - Proxies requests to FastAPI agent-orchestrator
 * - Provides mock data fallback
 * - Implements retry logic and error handling
 */
@Injectable()
export class ToastService {
  private readonly logger = new Logger(ToastService.name);
  private readonly agentOrchestratorUrl: string;
  private readonly httpClient: AxiosInstance;
  private readonly cacheTtlSeconds: number;
  private readonly webhookSecret: string | null;

  /**
   * Derives the refusal for every failed `/api/v1/toast/*` call — 501 when the
   * orchestrator has no such route, 503 when it has one but could not serve it.
   * See `toast-upstream.ts` for why this is derived rather than written out at
   * each of the six call sites.
   */
  private readonly upstream: ToastUpstream;

  // Mock mode flag
  private readonly mockMode: boolean;

  // Webhook metrics
  private webhookMetrics = {
    received: 0,
    processed: 0,
    errors: 0,
    byType: {} as Record<string, number>,
  };

  constructor(
    private readonly configService: ConfigService,
    private readonly cacheService: CacheService,
    private readonly databaseService: DatabaseService,
    @Optional()
    @Inject(forwardRef(() => LowStockAlertsService))
    private readonly lowStockAlerts?: LowStockAlertsService,
  ) {
    this.agentOrchestratorUrl = this.configService.get<string>(
      "AGENT_ORCHESTRATOR_URL",
      "http://localhost:8000",
    );

    this.mockMode = this.configService.get<boolean>("TOAST_MOCK_MODE", true);
    this.cacheTtlSeconds = this.configService.get<number>(
      "TOAST_CACHE_TTL_SECONDS",
      300,
    );
    // `string | null`, because the default IS null — the secret is genuinely
    // optional and `verifyWebhookSignature` already branches on its absence.
    // Typing it `string` while defaulting to null is how "the secret is set"
    // became unfalsifiable at the type level.
    this.webhookSecret = this.configService.get<string | null>(
      "TOAST_WEBHOOK_SECRET",
      null,
    );

    this.httpClient = axios.create({
      baseURL: this.agentOrchestratorUrl,
      timeout: 30000,
    });

    // The single place a failure status for /api/v1/toast/* is decided. Reads
    // `this.httpClient` through a closure rather than capturing it, because the
    // existing specs swap the instance after construction.
    this.upstream = new ToastUpstream(
      { get: (url, config) => this.httpClient.get(url, config) },
      {
        warn: (message) => this.logger.warn(message),
        error: (message) => this.logger.error(message),
      },
    );

    this.logger.log(`Toast service initialized (mock mode: ${this.mockMode})`);

    if (!this.webhookSecret) {
      this.logger.warn(
        "TOAST_WEBHOOK_SECRET not configured - webhook signature verification disabled",
      );
    }
  }

  // ==================== Webhook Methods ====================

  /**
   * Verify Toast webhook signature
   * Toast uses HMAC-SHA256 to sign webhook payloads
   *
   * @param payload Raw request body
   * @param signature Signature from Toast-Signature header
   * @param timestamp Timestamp from Toast-Timestamp header
   * @returns true if signature is valid
   */
  /**
   * Whether an UNSIGNED webhook must be rejected.
   *
   * Mock mode may accept unsigned webhooks in dev/test only. In production the
   * escape is closed unconditionally: TOAST_MOCK_MODE defaults to TRUE
   * (constructor above), so any deploy that never set the variable would
   * otherwise accept unsigned stock mutations from anyone on the internet —
   * found 2026-08-25 by the external-connections verification. Same posture as
   * pos-hub, which has no mock escape at all.
   */
  private enforceSignature(): boolean {
    return !this.mockMode || process.env.NODE_ENV === "production";
  }

  /**
   * Whether FABRICATED Toast data may be served.
   *
   * The reasoning above was applied to webhook signatures on 2026-08-25 and
   * never to the data paths, so five endpoints kept returning invented menus,
   * orders and sales figures gated on `this.mockMode` alone — and
   * TOAST_MOCK_MODE is not set in the production Railway environment, so the
   * TRUE default was live. `POST /toast/orders` was reporting an order placed
   * at a vendor that was never placed: a false success on an acting path,
   * which ADR 0020 (no fabricated answers, LOCKED) forbids outright.
   *
   * Closed the same way, and deliberately NOT by flipping the default to
   * false: the default only governs the unset case, whereas someone setting
   * TOAST_MOCK_MODE=true on the production service to debug would reopen the
   * exact hole. This close cannot be reopened by a variable at all, and
   * `apps/api-gateway/Dockerfile:42` bakes ENV NODE_ENV=production into the
   * deployed image, so it engages regardless of Railway's variable list.
   *
   * NODE_ENV is read per call rather than cached at construction, matching
   * `enforceSignature` above and `communications/guards/non-production.guard.ts:29`.
   */
  private mockDataAllowed(): boolean {
    return this.mockMode && process.env.NODE_ENV !== "production";
  }

  /**
   * The refusal served when mock data is suppressed. ADR 0020: a surface with
   * no data says so, and an error must never render as emptiness — so this is
   * a spoken 503, never an empty list and never a zero.
   */
  private toastNotConnected(detail: string): HttpException {
    this.logger.error(
      `Toast data requested in production with TOAST_MOCK_MODE on — refusing to fabricate (${detail})`,
    );
    return new HttpException(
      `Toast is not connected for this restaurant, so ${detail}. ` +
        `Mudavym does not show simulated POS data in production. ` +
        `Connect Toast to see real figures.`,
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  verifyWebhookSignature(
    payload: string,
    signature: string,
    timestamp: string,
  ): boolean {
    if (!this.webhookSecret) {
      // SimPOS testbed plan (decision B16): fail closed. A missing
      // TOAST_WEBHOOK_SECRET must reject every signed request, not wave
      // everything through — mock mode (this.mockMode, checked by callers)
      // is the intended way to run without a real secret.
      this.logger.error(
        "Webhook signature verification failed - no secret configured (fail closed)",
      );
      return false;
    }

    try {
      // Toast signature format: v1=<signature>
      const signatureParts = signature.split("=");
      if (signatureParts.length !== 2 || signatureParts[0] !== "v1") {
        this.logger.error("Invalid signature format");
        return false;
      }

      const receivedSignature = signatureParts[1];

      // Build the signed payload: timestamp.payload
      const signedPayload = `${timestamp}.${payload}`;

      // Compute expected signature
      const expectedSignature = crypto
        .createHmac("sha256", this.webhookSecret)
        .update(signedPayload)
        .digest("hex");

      // Constant-time comparison to prevent timing attacks
      const isValid = crypto.timingSafeEqual(
        Buffer.from(receivedSignature, "hex"),
        Buffer.from(expectedSignature, "hex"),
      );

      if (!isValid) {
        this.logger.error({
          message: "Webhook signature verification failed",
          timestamp,
        });
      }

      return isValid;
    } catch (error) {
      this.logger.error({
        message: "Webhook signature verification error",
        error: error.message,
      });
      return false;
    }
  }

  /**
   * Process incoming Toast webhook
   * Routes to appropriate handler based on event type
   */
  async processWebhook(
    webhookDto: ToastWebhookDto,
    rawBody: string,
    signature: string | null,
    timestamp: string | null,
  ): Promise<ToastWebhookResponseDto> {
    const startTime = Date.now();
    this.webhookMetrics.received++;
    this.webhookMetrics.byType[webhookDto.eventType] =
      (this.webhookMetrics.byType[webhookDto.eventType] || 0) + 1;

    this.logger.log({
      message: "Toast webhook received",
      eventId: webhookDto.eventId,
      eventType: webhookDto.eventType,
      restaurantGuid: webhookDto.restaurantGuid,
      timestamp: webhookDto.timestamp,
    });

    try {
      // Verify signature if provided
      if (signature && timestamp) {
        const isValid = this.verifyWebhookSignature(
          rawBody,
          signature,
          timestamp,
        );
        if (!isValid) {
          this.webhookMetrics.errors++;
          throw new HttpException(
            "Invalid webhook signature",
            HttpStatus.UNAUTHORIZED,
          );
        }
      } else if (!this.webhookSecret && this.enforceSignature()) {
        // Secret not configured: previously this fell through and accepted an
        // unsigned webhook silently. Refuse instead — a POS ingress route
        // that mutates stock must never accept unverifiable input.
        this.webhookMetrics.errors++;
        throw new HttpException(
          "Toast webhook rejected: TOAST_WEBHOOK_SECRET is not configured",
          HttpStatus.UNAUTHORIZED,
        );
      } else if (this.webhookSecret && this.enforceSignature()) {
        // Secret configured but caller sent no signature — already fail-closed.
        this.webhookMetrics.errors++;
        throw new HttpException(
          "Missing webhook signature",
          HttpStatus.UNAUTHORIZED,
        );
      }

      // Toast's check that this address answers. It is about no house, so it
      // passes before any house is linked.
      if (webhookDto.eventType === ToastWebhookEventType.WEBHOOK_VERIFICATION) {
        this.logger.log("Toast webhook verification received");
        this.webhookMetrics.processed++;
        return {
          status: "processed",
          eventId: webhookDto.eventId,
          processedAt: new Date().toISOString(),
        };
      }

      // Find internal restaurant ID from Toast GUID
      const restaurantId = await this.resolveRestaurantId(
        webhookDto.restaurantGuid,
      );
      if (!restaurantId) {
        // Answered 200: sending it again cannot help until a person links the
        // restaurant, and there is no house whose stock or feed it could move.
        return {
          status: "ignored",
          eventId: webhookDto.eventId,
          message: "This Toast restaurant is not linked to a house.",
          processedAt: new Date().toISOString(),
        };
      }

      // Route to appropriate handler
      let internalEventId: string | undefined;

      switch (webhookDto.eventType) {
        case ToastWebhookEventType.ORDER_CREATED:
        case ToastWebhookEventType.ORDER_UPDATED:
        case ToastWebhookEventType.ORDER_CLOSED:
        case ToastWebhookEventType.ORDER_PAID:
        case ToastWebhookEventType.ORDER_VOIDED:
          internalEventId = await this.handleOrderWebhook(
            restaurantId,
            webhookDto,
          );
          break;

        case ToastWebhookEventType.STOCK_UPDATED:
        case ToastWebhookEventType.STOCK_OUT:
        case ToastWebhookEventType.STOCK_LOW:
          internalEventId = await this.handleStockWebhook(
            restaurantId,
            webhookDto,
          );
          break;

        case ToastWebhookEventType.MENU_UPDATED:
        case ToastWebhookEventType.MENU_ITEM_CREATED:
        case ToastWebhookEventType.MENU_ITEM_UPDATED:
        case ToastWebhookEventType.MENU_ITEM_DELETED:
          internalEventId = await this.handleMenuWebhook(
            restaurantId,
            webhookDto,
          );
          break;

        default:
          this.logger.warn({
            message: "Unknown webhook event type",
            eventType: webhookDto.eventType,
            eventId: webhookDto.eventId,
          });
      }

      this.webhookMetrics.processed++;

      const response: ToastWebhookResponseDto = {
        status: "processed",
        eventId: webhookDto.eventId,
        internalEventId,
        processedAt: new Date().toISOString(),
      };

      this.logger.log({
        message: "Toast webhook processed",
        eventId: webhookDto.eventId,
        eventType: webhookDto.eventType,
        internalEventId,
        durationMs: Date.now() - startTime,
      });

      return response;
    } catch (error) {
      this.webhookMetrics.errors++;

      this.logger.error({
        message: "Toast webhook processing failed",
        eventId: webhookDto.eventId,
        eventType: webhookDto.eventType,
        error: error.message,
        durationMs: Date.now() - startTime,
      });

      if (error instanceof HttpException) {
        throw error;
      }

      return {
        status: "error",
        eventId: webhookDto.eventId,
        message: error.message,
        processedAt: new Date().toISOString(),
      };
    }
  }

  /**
   * Resolve internal restaurant ID from Toast restaurant GUID, or null when no
   * house is linked to it (restaurants.toast_restaurant_guid, set by hand).
   */
  private async resolveRestaurantId(toastGuid: string): Promise<string | null> {
    // Try to find restaurant by toast_restaurant_guid
    const { data, error } = await this.databaseService.supabase
      .from("restaurants")
      .select("id")
      .eq("toast_restaurant_guid", toastGuid)
      .single();

    // PGRST116 is .single()'s "no row"; any other error is a read that failed,
    // and Toast must send the event again rather than have it dropped.
    if (error && error.code !== "PGRST116") {
      this.logger.error(
        `Toast restaurant lookup failed for ${toastGuid}: ${error.message}`,
      );
      throw new HttpException(
        "The restaurant for this event could not be read. Send it again.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!data) {
      this.logger.warn({
        message: "Restaurant not found for Toast GUID",
        toastGuid,
      });
      return null;
    }

    return data.id;
  }

  /**
   * Handle order-related webhooks
   * Creates an event in the events table for real-time propagation
   */
  private async handleOrderWebhook(
    restaurantId: string,
    webhookDto: ToastWebhookDto,
  ): Promise<string | undefined> {
    if (!webhookDto.order) {
      this.logger.warn("Order webhook missing order payload");
      return undefined;
    }

    // Map Toast event type to internal event type
    const eventTypeMap: Record<string, string> = {
      [ToastWebhookEventType.ORDER_CREATED]: "pos_order_created",
      [ToastWebhookEventType.ORDER_UPDATED]: "pos_order_updated",
      [ToastWebhookEventType.ORDER_CLOSED]: "pos_order_closed",
      [ToastWebhookEventType.ORDER_PAID]: "pos_order_paid",
      [ToastWebhookEventType.ORDER_VOIDED]: "pos_order_voided",
    };

    const eventPayload = {
      toast_event_id: webhookDto.eventId,
      toast_order_guid: webhookDto.order.guid,
      order_number: webhookDto.order.orderNumber,
      table_name: webhookDto.order.tableName,
      server_name: webhookDto.order.serverName,
      items: webhookDto.order.items?.map((item) => ({
        toast_item_guid: item.guid,
        name: item.name,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        sku: item.sku,
        category: item.category,
      })),
      subtotal: webhookDto.order.subtotal,
      tax: webhookDto.order.tax,
      total: webhookDto.order.total,
      status: webhookDto.order.status,
      toast_created_at: webhookDto.order.createdAt,
      toast_closed_at: webhookDto.order.closedAt,
    };

    // Insert into events table for cross-page sync
    const { data, error } = await this.databaseService.supabase
      .from("events")
      .insert({
        restaurant_id: restaurantId,
        event_type: eventTypeMap[webhookDto.eventType] || "pos_event",
        source_page: "toast_webhook",
        payload: eventPayload,
        schema_version: 1,
        idempotency_key: `toast_${webhookDto.eventId}`,
        trace_id: webhookDto.eventId,
      })
      .select("id")
      .single();

    if (error) {
      // Check for duplicate (idempotency)
      if (error.code === "23505") {
        this.logger.log({
          message: "Duplicate webhook event (idempotent)",
          eventId: webhookDto.eventId,
        });
        // The event row is written before the stock moves, so a first delivery
        // that failed in between left a sale that never drew. Each movement
        // has its own key: running them again draws only what is missing.
        await this.applyOrderSaleEffects(restaurantId, webhookDto);
        return undefined;
      }
      // No stock has moved yet, so an order answered 200 here is a sale that
      // never draws.
      if (mayPassNextTime(error)) {
        throw new HttpException(
          "This order could not be stored. Send it again.",
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      throw error;
    }

    // Phase 2 POS→pour: a completed sale decrements inventory (glass → pour, bottle → movement).
    await this.applyOrderSaleEffects(restaurantId, webhookDto);

    // NO forward to the orchestrator. Removed 2026-09-01 — see the block comment
    // above `getWebhookMetrics` for the evidence. Short version: the POST went to
    // `/api/v1/toast/webhooks/{type}`, a route the orchestrator has never
    // registered, and the 404 was swallowed by a `logger.warn`.

    return data?.id;
  }

  /**
   * Phase 2 POS→pour: turn a completed Toast order into inventory movements.
   * order.paid / order.closed → decrement (glass sale = record_glass_pour, bottle sale =
   * apply_stock_movement). order.voided → reverse. Idempotent per (order, menu item), so
   * retries and closed-then-paid both apply exactly once.
   */
  private async applyOrderSaleEffects(
    restaurantId: string,
    webhookDto: ToastWebhookDto,
  ): Promise<void> {
    const et = webhookDto.eventType;
    const isSale =
      et === ToastWebhookEventType.ORDER_PAID ||
      et === ToastWebhookEventType.ORDER_CLOSED;
    const isVoid = et === ToastWebhookEventType.ORDER_VOIDED;
    if (!isSale && !isVoid) return; // created/updated aren't final — skip
    const order = webhookDto.order;
    const items = order?.items ?? [];
    if (!order || items.length === 0) return;

    const db = this.databaseService.supabase;
    const affectedInventoryIds = new Set<string>();

    const unread: string[] = [];

    // A sale resent after its void: the void found nothing booked to give
    // back, so what it took off this order must not be drawn now. A sale that
    // was booked before its void is a replay of its own key either way.
    const voided = isSale
      ? await this.readVoidedQuantities(restaurantId, order.guid)
      : new Map<string, number>();

    // One movement per menu item: the key below is per (order, item), so a
    // second line of the same item would be taken for a replay and never draw.
    const lines = new Map<string, (typeof items)[number]>();
    for (const line of items) {
      if (!line.guid) continue;
      const seen = lines.get(line.guid);
      lines.set(
        line.guid,
        seen
          ? { ...seen, quantity: (seen.quantity ?? 0) + (line.quantity ?? 0) }
          : line,
      );
    }

    for (const line of lines.values()) {
      const menuGuid = line.guid;
      const qty = Math.max(
        0,
        Math.round(line.quantity ?? 0) - (voided.get(menuGuid) ?? 0),
      );
      if (qty <= 0) continue;

      // Mapping-table-first resolution (decision B21/B22): pos_item_mappings
      // is the provider-agnostic table (source='toast', external_item_id=
      // Toast's item guid). toast_item_mappings is retired — its extra
      // columns (sale_unit, sales rollups) were migrated onto
      // pos_item_mappings in the SimPOS testbed spine repair.
      const { data: mappings, error: mappingError } = await db
        .from("pos_item_mappings")
        .select("source, inventory_id, sale_unit, item_name")
        .eq("restaurant_id", restaurantId)
        .in("source", ["toast", "*"])
        .eq("external_item_id", menuGuid);
      if (mappingError) {
        // Not unmapped: unknown. Nothing is queued or moved for this line.
        unread.push(`${line.name}: ${mappingError.message}`);
        continue;
      }
      // An item may have a Toast row and a "*" row; the Toast one decides.
      const mapping =
        (mappings ?? []).find((m) => m.source === "toast") ?? mappings?.[0];

      let inventoryId = mapping?.inventory_id as string | undefined;
      // B36: sale unit comes from the mapping row only — never inferred
      // from the item name. A wrong glass/bottle unit is a silent cost
      // error, so an unmapped sale unit falls back to "bottle" rather than
      // guessing from a name-regex.
      const saleUnit =
        (mapping?.sale_unit as "glass" | "bottle" | null) ?? null;

      // Fallback: single-guid mapping on restaurant_inventory.toast_item_guid
      // (pre-dates pos_item_mappings; still honoured for older data, sale
      // unit still resolved through the mapping table only).
      if (!inventoryId) {
        const { data: inv, error: invError } = await db
          .from("restaurant_inventory")
          .select("id")
          .eq("restaurant_id", restaurantId)
          .eq("toast_item_guid", menuGuid)
          .maybeSingle();
        if (invError) {
          unread.push(`${line.name}: ${invError.message}`);
          continue;
        }
        inventoryId = inv?.id as string | undefined;
      }

      if (!inventoryId) {
        // B20: an unmapped POS line is queued for review, never silently
        // dropped. supabase-js resolves { error } rather than throwing on
        // the partial unique index, so a 23505 here just means it's
        // already queued and open.
        const { error: queueError } = await db
          .from("pos_unresolved_lines")
          .insert({
            restaurant_id: restaurantId,
            source: "toast",
            external_check_id: order.guid,
            external_item_id: menuGuid,
            item_name: line.name ?? mapping?.item_name ?? "unknown",
            qty,
            price: line.unitPrice ?? null,
            raw: line,
          });
        if (queueError && queueError.code !== "23505") {
          this.logger.warn(
            `Failed to queue unresolved Toast line ${line.name}: ${queueError.message}`,
          );
        }
        continue;
      }

      // ADR 0141, second correction 2026-09-12. A mapping row read for this
      // restaurant does not make the item it names this restaurant's:
      // `pos_item_mappings.inventory_id` is a plain FK with no tenant
      // constraint, and `record_glass_pour` below takes no restaurant, so a
      // mapping stored wrongly poured another house's shelf on every glass.
      // Only an id that a read SCOPED TO THIS HOUSE returns may move stock. A
      // foreign id is queued for review, never poured; a FAILED read cannot
      // say yes either, so it moves nothing and says why.
      const { data: ownedItem, error: ownedError } = await db
        .from("restaurant_inventory")
        .select("id")
        .eq("restaurant_id", restaurantId)
        .eq("id", inventoryId)
        .maybeSingle();
      if (ownedError) {
        this.logger.error(
          `Toast line ${line.name}: could not confirm that item ${inventoryId} ` +
            `belongs to restaurant ${restaurantId}, so no stock was moved: ${ownedError.message}`,
        );
        unread.push(`${line.name}: ${ownedError.message}`);
        continue;
      }
      if (!ownedItem) {
        this.logger.warn(
          `Toast line ${line.name}: its mapping names item ${inventoryId}, which ` +
            `is not this restaurant's -- queued for review, not poured`,
        );
        const { error: foreignQueueError } = await db
          .from("pos_unresolved_lines")
          .insert({
            restaurant_id: restaurantId,
            source: "toast",
            external_check_id: order.guid,
            external_item_id: menuGuid,
            item_name: line.name ?? mapping?.item_name ?? "unknown",
            qty,
            price: line.unitPrice ?? null,
            raw: {
              ...line,
              unresolved_detail: `the mapping names inventory item ${inventoryId}, which does not belong to this restaurant, so no stock was moved`,
            },
          });
        if (foreignQueueError && foreignQueueError.code !== "23505") {
          this.logger.warn(
            `Failed to queue foreign-item Toast line ${line.name}: ${foreignQueueError.message}`,
          );
        }
        continue;
      }
      inventoryId = ownedItem.id as string;

      const unit: "glass" | "bottle" = saleUnit ?? "bottle";
      // B15-equivalent idempotency key for the Toast door specifically.
      const idem = `toast_${isVoid ? "void" : "sale"}_${order.guid}_${menuGuid}`;

      // supabase-js resolves RPC failures as { error } rather than
      // throwing — checked explicitly so a failed depletion never reports
      // success silently (the same class of bug the receiving-door fix
      // addressed).
      let rpcError: { code?: string; message?: string } | null = null;
      try {
        if (isVoid) {
          // A void gives back what its sale BOOKED, in the unit it was booked
          // in (ml of a glass sale, bottles of a bottle sale), whatever the
          // mapping says now, at most once per sale; no booked sale is an
          // error (B19 superseded, ADR 0011 amendment 2026-11-07; QA 8c).
          ({ error: rpcError } = await db.rpc("return_glass_pour", {
            p_inventory_id: inventoryId,
            p_sale_key: `toast_sale_${order.guid}_${menuGuid}`,
            p_pours: qty,
            p_idempotency_key: idem,
            // ADR 0141 — the house this POS line is for. `inventoryId` is
            // resolved from `pos_item_mappings` (or the legacy
            // `toast_item_guid` column) read with
            // `.eq("restaurant_id", restaurantId)`; the mapping ROW belongs
            // here, and its `inventory_id` column carries no tenant
            // constraint, so a stale or mis-seeded mapping could point at
            // another house's shelf. It now refuses instead of moving it.
            p_restaurant_id: restaurantId,
          }));
        } else if (unit === "glass") {
          ({ error: rpcError } = await db.rpc("record_glass_pour", {
            p_inventory_id: inventoryId,
            p_pours: qty,
            p_pour_ml: null,
            p_location_id: null,
            p_source: "pos",
            p_reason: `POS sale: ${line.name}`,
            p_idempotency_key: idem,
          }));
        } else {
          ({ error: rpcError } = await db.rpc("apply_stock_movement", {
            p_inventory_id: inventoryId,
            p_stock_state: "live",
            p_delta: -qty,
            p_transaction_type: "sale",
            p_source: "pos",
            p_reason: `POS sale: ${line.name}`,
            p_idempotency_key: idem,
            // ADR 0141 — same mapping-derived id, same refusal.
            p_restaurant_id: restaurantId,
          }));
        }
        if (rpcError) {
          this.logger.warn(
            `POS sale effect failed for ${line.name} (${unit}): ${rpcError.message}`,
          );
          if (mayPassNextTime(rpcError))
            unread.push(`${line.name}: ${rpcError.message}`);
        } else {
          affectedInventoryIds.add(inventoryId);
        }
      } catch (err: any) {
        this.logger.warn(
          `POS sale effect threw for ${line.name} (${unit}): ${err?.message}`,
        );
        unread.push(`${line.name}: ${err?.message}`);
      }
    }

    // Real-time low-stock edge check for every wine this order touched — one
    // grouped alert if any just crossed par. Fire-and-forget so POS ingestion
    // is never slowed or blocked by alerting.
    if (this.lowStockAlerts && affectedInventoryIds.size > 0) {
      void this.lowStockAlerts
        .evaluateInventoryItems(restaurantId, [...affectedInventoryIds])
        .catch(() => undefined);
    }

    // Answered 503 so Toast sends the event again; the lines that did move
    // carry their keys and will not move twice.
    if (unread.length > 0) {
      this.logger.error(
        `Toast order ${order.guid}: ${unread.length} item(s) could not be read or moved, asking for a resend: ${unread.join("; ")}`,
      );
      throw new HttpException(
        `${unread.length} item(s) of this order could not be read or moved, so their stock did not move. Send it again.`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  /** How many of each item the voids received for this order took off it. */
  private async readVoidedQuantities(
    restaurantId: string,
    orderGuid: string,
  ): Promise<Map<string, number>> {
    const { data, error } = await this.databaseService.supabase
      .from("events")
      .select("payload")
      .eq("restaurant_id", restaurantId)
      .eq("event_type", "pos_order_voided")
      .eq("payload->>toast_order_guid", orderGuid);
    if (error) {
      this.logger.error(
        `Toast order ${orderGuid}: its voids could not be read, asking for a resend: ${error.message}`,
      );
      throw new HttpException(
        "Whether this order was voided could not be read, so no stock moved. Send it again.",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const voided = new Map<string, number>();
    for (const row of data ?? []) {
      const inEvent = new Map<string, number>();
      for (const item of (row.payload as any)?.items ?? []) {
        const guid = item?.toast_item_guid;
        if (!guid) continue;
        const qty = Math.max(0, Math.round(Number(item.quantity) || 0));
        inEvent.set(guid, (inEvent.get(guid) ?? 0) + qty);
      }
      // The largest, not the sum: a sale is given back at most once.
      for (const [guid, qty] of inEvent)
        voided.set(guid, Math.max(voided.get(guid) ?? 0, qty));
    }
    return voided;
  }

  /**
   * Handle stock/inventory webhooks
   */
  private async handleStockWebhook(
    restaurantId: string,
    webhookDto: ToastWebhookDto,
  ): Promise<string | undefined> {
    if (!webhookDto.stock) {
      this.logger.warn("Stock webhook missing stock payload");
      return undefined;
    }

    const eventPayload = {
      toast_event_id: webhookDto.eventId,
      toast_item_guid: webhookDto.stock.itemGuid,
      item_name: webhookDto.stock.itemName,
      quantity: webhookDto.stock.quantity,
      previous_quantity: webhookDto.stock.previousQuantity,
      reason: webhookDto.stock.reason,
      status: webhookDto.stock.status,
    };

    // Insert into events table
    const { data, error } = await this.databaseService.supabase
      .from("events")
      .insert({
        restaurant_id: restaurantId,
        event_type: `pos_stock_${webhookDto.eventType.split(".")[1]}`,
        source_page: "toast_webhook",
        payload: eventPayload,
        schema_version: 1,
        idempotency_key: `toast_${webhookDto.eventId}`,
        trace_id: webhookDto.eventId,
      })
      .select("id")
      .single();

    if (error && error.code !== "23505") {
      throw error;
    }

    // Invalidate menu cache since stock changed
    await this.cacheService.invalidateByPattern("toast:menu*");

    // NO forward to the orchestrator — same dead route as the order path above.

    return data?.id;
  }

  /**
   * Handle menu-related webhooks
   */
  private async handleMenuWebhook(
    restaurantId: string,
    webhookDto: ToastWebhookDto,
  ): Promise<string | undefined> {
    // Invalidate menu cache immediately
    if (webhookDto.menu?.menuGuid) {
      await this.cacheService.del(
        this.getMenuCacheKey(webhookDto.menu.menuGuid),
      );
    }
    await this.cacheService.invalidateByPattern("toast:menus:*");

    const eventPayload = {
      toast_event_id: webhookDto.eventId,
      menu_guid: webhookDto.menu?.menuGuid,
      menu_name: webhookDto.menu?.menuName,
      changed_items: webhookDto.menu?.changedItems,
    };

    // Insert into events table
    const { data, error } = await this.databaseService.supabase
      .from("events")
      .insert({
        restaurant_id: restaurantId,
        event_type: webhookDto.eventType.replace(".", "_"),
        source_page: "toast_webhook",
        payload: eventPayload,
        schema_version: 1,
        idempotency_key: `toast_${webhookDto.eventId}`,
        trace_id: webhookDto.eventId,
      })
      .select("id")
      .single();

    if (error && error.code !== "23505") {
      throw error;
    }

    return data?.id;
  }

  /*
   * REMOVED 2026-09-01 — `forwardToOrchestrator()`.
   *
   * It did:
   *     POST {AGENT_ORCHESTRATOR_URL}/api/v1/toast/webhooks/{order|stock|menu}
   *     catch → this.logger.warn("Failed to forward webhook to orchestrator")
   *
   * That route has never existed. The orchestrator registers exactly these
   * prefixes (`services/agent-orchestrator/main.py:151-186` + the `APIRouter`
   * declarations in `services/agent-orchestrator/api/`):
   *   /api/v1/{admin,analytics,collect,onboarding,pos,preview,procurement,
   *            quality,research,scan,studio}, /api/templates, and the
   *   unprefixed health/metrics routes.
   * There is no `/api/v1/toast` router, so every one of these POSTs returned
   * 404 and the catch turned a permanent misconfiguration into a warn line.
   *
   * DELETED rather than repointed. The obvious repoint target is
   * `POST /api/v1/pos/webhook/toast` (`api/pos_routes.py:35`), and it is wrong
   * on four independent counts:
   *   1. Signature — that route calls `ToastAdapter.verify_webhook(raw, sig)`
   *      (`adapters/toast_adapter.py:24-45`), which fails closed with no
   *      `Toast-Signature` header. This forward sends none → 401, always.
   *   2. Shape — `normalize_event` reads `eventType` and
   *      `order.checks[].selections` (`toast_adapter.py:47-89`); this forward
   *      sends a reshaped `{event_id, event_type, restaurant_guid, timestamp,
   *      payload}` envelope, so `items` would always come out empty.
   *   3. Semantics — the agent's handler map keys are `OrderCompleted`,
   *      `OrderItemVoided`, `OrderRefunded`, `MenuItemModified`
   *      (`agents/pos_integration_agent.py:268-273`). None of this gateway's
   *      event types (`order.paid`, `stock.updated`, …) match, so every event
   *      would return `{"status": "ignored"}`.
   *   4. Duplication — `/api/v1/pos/webhook/toast` is a *parallel ingress* that
   *      Toast calls directly, not a downstream of this handler. This method
   *      has already persisted the `events` row and applied the inventory
   *      effects by the time the forward ran; feeding the same order in again
   *      would risk double-counting the sale.
   *
   * So there is no consumer to fail loudly towards, and nothing is lost: the
   * event is persisted and the inventory effects are applied above. If a real
   * orchestrator-side consumer is ever built, wire it here and let it throw.
   */

  /**
   * Get webhook processing metrics
   */
  getWebhookMetrics() {
    return { ...this.webhookMetrics };
  }

  /**
   * Get all menus
   */
  async getMenus(restaurantId: string): Promise<ToastMenuListResponseDto> {
    this.logger.log(`Fetching menus for restaurant: ${restaurantId}`);

    if (this.mockMode) {
      if (!this.mockDataAllowed()) {
        throw this.toastNotConnected("its menus are unavailable");
      }
      return this.getMockMenus();
    }

    const cacheKey = this.getMenusCacheKey(restaurantId);
    const cached =
      await this.cacheService.get<ToastMenuListResponseDto>(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      const response = await this.httpClient.get("/api/v1/toast/menus", {
        params: { restaurant_id: restaurantId },
      });
      await this.cacheService.set(
        cacheKey,
        response.data,
        this.cacheTtlSeconds,
      );
      return response.data;
    } catch (error) {
      this.logger.error(`Failed to fetch menus: ${error.message}`);
      // ADR 0020: a failed fetch says it failed. This previously fell back to
      // getMockMenus(), which fabricated menus even when mock mode was
      // correctly OFF — a real Toast integration plus one network blip served
      // invented data with no marker. Mirrors getMenu's catch below.
      //
      // The STATUS is derived, not written here: 501 while the orchestrator has
      // no `/api/v1/toast` router, 503 or the upstream's own code once it does.
      throw await this.upstream.describe({
        route: TOAST_UPSTREAM_ROUTES.menus,
        summary: "Failed to fetch menus from Toast",
        error,
      });
    }
  }

  /**
   * Get a single menu by ID
   */
  async getMenu(menuId: string): Promise<ToastMenuDto> {
    // CodeQL js/request-forgery (open since 2026-07-08). menuId comes from
    // @Param("menuId") and is interpolated into the outbound URL below; Express decodes
    // params, so `%2f` becomes a real slash and `..%2f..%2f…` escapes the /toast/ prefix
    // into the internal orchestrator. Validated before it can reach the template — and
    // before the cache key, so a hostile id cannot poison the cache either.
    if (!isSafePathSegment(menuId)) {
      this.logger.warn(
        `Rejected menu lookup for unsafe id: ${JSON.stringify(menuId).slice(0, 200)}`,
      );
      throw new HttpException("Invalid menu id", HttpStatus.BAD_REQUEST);
    }
    this.logger.log(`Fetching menu: ${menuId}`);

    if (this.mockMode) {
      if (!this.mockDataAllowed()) {
        throw this.toastNotConnected("this menu is unavailable");
      }
      const menus = this.getMockMenus();
      const menu = menus.menus.find((m) => m.guid === menuId);
      if (!menu) {
        throw new HttpException("Menu not found", HttpStatus.NOT_FOUND);
      }
      return menu;
    }

    const cacheKey = this.getMenuCacheKey(menuId);
    const cached = await this.cacheService.get<ToastMenuDto>(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      const response = await this.httpClient.get(
        `/api/v1/toast/menus/${menuId}`,
      );
      await this.cacheService.set(
        cacheKey,
        response.data,
        this.cacheTtlSeconds,
      );
      return response.data;
    } catch (error) {
      this.logger.error(`Failed to fetch menu: ${error.message}`);
      // Id-addressed, so a bare 404 is ambiguous — "no such router" and "no such
      // menu" are different answers and used to collapse into the same one.
      // `describe` confirms which before it will say 501.
      throw await this.upstream.describe({
        route: TOAST_UPSTREAM_ROUTES.menu,
        summary: "Failed to fetch menu",
        error,
      });
    }
  }

  async refreshMenuCache(
    restaurantId?: string,
    menuId?: string,
  ): Promise<number> {
    if (menuId) {
      await this.cacheService.del(this.getMenuCacheKey(menuId));
      return 1;
    }

    if (restaurantId) {
      await this.cacheService.del(this.getMenusCacheKey(restaurantId));
      return 1;
    }

    return this.cacheService.invalidateByPattern("toast:menus:*");
  }

  private getMenusCacheKey(restaurantId: string): string {
    return `toast:menus:${restaurantId}`;
  }

  private getMenuCacheKey(menuId: string): string {
    return `toast:menu:${menuId}`;
  }

  /**
   * Create a new order
   */
  async createOrder(
    restaurantId: string,
    dto: CreateToastOrderDto,
  ): Promise<ToastOrderResponseDto> {
    this.logger.log(`Creating order for restaurant: ${restaurantId}`);

    if (this.mockMode) {
      if (!this.mockDataAllowed()) {
        // The worst of the five: this returned a fabricated order with a
        // real-looking guid and an OPEN status, reporting an order placed at a
        // vendor that was never placed. ADR 0020: an action that cannot
        // complete refuses out loud. The refusal must say NOTHING WAS PLACED,
        // because the caller's next question is whether to retry.
        this.logger.error(
          "Order creation attempted in production with TOAST_MOCK_MODE on — refusing to fabricate a placed order",
        );
        throw new HttpException(
          "Toast is not connected, so this order was NOT sent and nothing was placed. " +
            "Connect Toast before ordering through it.",
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      return this.createMockOrder(dto);
    }

    try {
      const response = await this.httpClient.post("/api/v1/toast/orders", {
        restaurant_id: restaurantId,
        ...dto,
      });
      return response.data;
    } catch (error) {
      this.logger.error(`Failed to create order: ${error.message}`);
      // The acting path. Whatever the derived status turns out to be, the
      // message has to answer the caller's actual next question — was anything
      // placed? — the same way the mock-mode refusal above does.
      throw await this.upstream.describe({
        route: TOAST_UPSTREAM_ROUTES.createOrder,
        summary:
          "Failed to create order — it was NOT sent and nothing was placed",
        error,
      });
    }
  }

  /**
   * Get order by ID
   */
  async getOrder(orderId: string): Promise<ToastOrderResponseDto> {
    // Same defect and same reasoning as getMenu above (CodeQL js/request-forgery).
    if (!isSafePathSegment(orderId)) {
      this.logger.warn(
        `Rejected order lookup for unsafe id: ${JSON.stringify(orderId).slice(0, 200)}`,
      );
      throw new HttpException("Invalid order id", HttpStatus.BAD_REQUEST);
    }
    this.logger.log(`Fetching order: ${orderId}`);

    if (this.mockMode) {
      if (!this.mockDataAllowed()) {
        throw this.toastNotConnected("this order cannot be looked up");
      }
      return this.getMockOrder(orderId);
    }

    try {
      const response = await this.httpClient.get(
        `/api/v1/toast/orders/${orderId}`,
      );
      return response.data;
    } catch (error) {
      this.logger.error(`Failed to fetch order: ${error.message}`);
      // Id-addressed — same ambiguity as getMenu above.
      throw await this.upstream.describe({
        route: TOAST_UPSTREAM_ROUTES.order,
        summary: "Failed to fetch order",
        error,
      });
    }
  }

  /**
   * Get sales data for a time range
   */
  async getSalesData(
    restaurantId: string,
    startTime: Date,
    endTime: Date,
  ): Promise<ToastSalesResponseDto> {
    this.logger.log(`Fetching sales data for restaurant: ${restaurantId}`);

    if (this.mockMode) {
      if (!this.mockDataAllowed()) {
        throw this.toastNotConnected("sales figures are unavailable");
      }
      return this.getMockSalesData(startTime, endTime);
    }

    try {
      const response = await this.httpClient.get("/api/v1/toast/sales", {
        params: {
          restaurant_id: restaurantId,
          start_time: startTime.toISOString(),
          end_time: endTime.toISOString(),
        },
      });
      return response.data;
    } catch (error) {
      this.logger.error(`Failed to fetch sales data: ${error.message}`);
      // ADR 0020, and the sharpest case of it: analytics consumes sales. This
      // previously fell back to getMockSalesData() even with mock mode OFF, so
      // a transient orchestrator failure fed invented revenue into the engine
      // indistinguishably from real takings.
      throw await this.upstream.describe({
        route: TOAST_UPSTREAM_ROUTES.sales,
        summary: "Failed to fetch sales data from Toast",
        error,
      });
    }
  }

  /**
   * Get Toast API statistics.
   *
   * This calls `GET {AGENT_ORCHESTRATOR_URL}/api/v1/toast/statistics`, and that
   * route has never existed. The orchestrator registers exactly these prefixes
   * (`main.py:151-186` plus the `APIRouter(prefix=…)` declarations under
   * `services/agent-orchestrator/api/`):
   *   /api/v1/{admin,analytics,collect,onboarding,pos,preview,procurement,
   *            quality,research,scan,studio}, /api/templates, and the
   *   unprefixed health/metrics routes.
   * `git log --all -S"/api/v1/toast"` returns no orchestrator commit at all —
   * the router was not removed or renamed, it was never written. These calls
   * arrived in `91b75dd1` (2026-04-13), by which point the orchestrator already
   * shipped eight route modules, none of them Toast.
   *
   * Of the six dead calls this is the sharpest, because it is the only one with
   * no mock branch: it goes to the orchestrator in EVERY configuration, mock
   * mode on or off, dev or prod. It has therefore never once succeeded.
   *
   * What it used to do was half-right. The catch returned HTTP 200 with
   * `{mode, status: "unknown", error}` — honest about the VALUE, in that it
   * refused to invent a statistic, which satisfies the first half of ADR 0020
   * (no fabricated answers, LOCKED). But it was not honest about the SURFACE.
   * ADR 0020's other half is that an action which cannot complete refuses out
   * loud, and a 200 is not a refusal: every health-style caller read this
   * endpoint as reachable, every time, for as long as it has existed.
   *
   * 501, deliberately, and not the 503 used for the other five. "Toast is not
   * connected" is a condition the owner can change — connect Toast and those
   * calls work, so 503 and its retry-later meaning are true there. Neither is
   * true here: connecting Toast would not help, because the missing piece is an
   * orchestrator router nobody has written. A 503 would promise a future in
   * which this succeeds — a quieter version of the same fabrication — and would
   * invite a monitor to retry a route that cannot ever answer.
   *
   * That reasoning stands; what changed is that the 501 is no longer WRITTEN
   * here. A constant is true only while its condition holds, and the sibling
   * service change building `/api/v1/toast` will end this one — at which point a
   * hardcoded 501 becomes the fabrication it was added to prevent, and the fix
   * depends on somebody remembering six catch blocks. The status is now derived
   * from what the orchestrator actually answers (`toast-upstream.ts`), so this
   * call answers 501 for exactly as long as the route is missing and not one
   * deploy longer.
   *
   * Whether this endpoint should exist at all is a live question and NOT
   * settled here; see the PR that added this comment. Nothing in the product
   * renders it, but `apps/web/src/services/api/toast.ts:110` exports a client
   * for it and it is published in the OpenAPI spec, so retiring it is the
   * founder's call, not this change's.
   */
  async getStatistics(): Promise<any> {
    try {
      const response = await this.httpClient.get("/api/v1/toast/statistics");
      return response.data;
    } catch (error) {
      this.logger.error(
        `Toast statistics request failed upstream: ${error.message}`,
      );
      throw await this.upstream.describe({
        route: TOAST_UPSTREAM_ROUTES.statistics,
        summary: "Toast API statistics are unavailable",
        error,
      });
    }
  }

  // ==================== Mock Data Methods ====================

  private getMockMenus(): ToastMenuListResponseDto {
    const menus: ToastMenuDto[] = [
      {
        guid: "menu-wine-001",
        name: "Wine List",
        description: "Our curated selection of fine wines",
        isActive: true,
        groups: [
          {
            guid: "group-red-001",
            name: "Red Wines",
            description: "Full-bodied red wines",
            items: [
              {
                guid: "item-001",
                name: "Opus One 2019",
                description: "Napa Valley Bordeaux blend",
                price: 4500,
                category: "Red",
                isAvailable: true,
              },
              {
                guid: "item-002",
                name: "Caymus Cabernet 2020",
                description: "Napa Valley Cabernet Sauvignon",
                price: 2400,
                category: "Red",
                isAvailable: true,
              },
              {
                guid: "item-003",
                name: "Silver Oak Cabernet",
                description: "Alexander Valley Cabernet",
                price: 3800,
                category: "Red",
                isAvailable: true,
              },
            ],
          },
          {
            guid: "group-white-001",
            name: "White Wines",
            description: "Crisp and refreshing whites",
            items: [
              {
                guid: "item-004",
                name: "Cloudy Bay Sauvignon Blanc",
                description: "New Zealand Sauvignon Blanc",
                price: 1800,
                category: "White",
                isAvailable: true,
              },
              {
                guid: "item-005",
                name: "Rombauer Chardonnay",
                description: "Carneros Chardonnay",
                price: 2800,
                category: "White",
                isAvailable: true,
              },
            ],
          },
          {
            guid: "group-sparkling-001",
            name: "Sparkling",
            description: "Champagne and sparkling wines",
            items: [
              {
                guid: "item-006",
                name: "Dom Pérignon 2012",
                description: "Vintage Champagne",
                price: 8500,
                category: "Sparkling",
                isAvailable: true,
              },
              {
                guid: "item-007",
                name: "Veuve Clicquot Brut",
                description: "Yellow Label Champagne",
                price: 5500,
                category: "Sparkling",
                isAvailable: true,
              },
            ],
          },
        ],
      },
    ];

    return {
      menus,
      total: menus.length,
    };
  }

  private createMockOrder(dto: CreateToastOrderDto): ToastOrderResponseDto {
    const subtotal = dto.items.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0,
    );
    const tax = Math.round(subtotal * 0.0875); // 8.75% tax
    const total = subtotal + tax;

    return {
      guid: `mock-order-${Date.now()}`,
      orderNumber: `ORD-${Math.floor(Math.random() * 10000)}`,
      status: ToastOrderStatus.OPEN,
      tableName: dto.tableName,
      serverName: dto.serverName,
      items: dto.items,
      subtotal,
      tax,
      total,
      createdAt: new Date().toISOString(),
    };
  }

  private getMockOrder(orderId: string): ToastOrderResponseDto {
    return {
      guid: orderId,
      orderNumber: `ORD-${Math.floor(Math.random() * 10000)}`,
      status: ToastOrderStatus.CLOSED,
      tableName: "Table 5",
      serverName: "Alex",
      items: [
        {
          itemGuid: "item-001",
          name: "Opus One 2019",
          quantity: 1,
          unitPrice: 4500,
        },
      ],
      subtotal: 4500,
      tax: 394,
      total: 4894,
      createdAt: new Date(Date.now() - 3600000).toISOString(),
      closedAt: new Date().toISOString(),
    };
  }

  private getMockSalesData(
    startTime: Date,
    endTime: Date,
  ): ToastSalesResponseDto {
    const mockWines = [
      { name: "Opus One 2019", type: "red", price: 45.0 },
      { name: "Caymus Cabernet 2020", type: "red", price: 24.0 },
      { name: "Whispering Angel Rosé", type: "rosé", price: 16.0 },
      { name: "Cloudy Bay Sauvignon Blanc", type: "white", price: 18.0 },
      { name: "Dom Pérignon 2012", type: "sparkling", price: 85.0 },
    ];

    const sales: ToastSalesDataDto[] = [];
    const hours = Math.ceil(
      (endTime.getTime() - startTime.getTime()) / 3600000,
    );

    // Generate ~2-5 sales per hour
    for (let h = 0; h < hours; h++) {
      const numSales = Math.floor(Math.random() * 4) + 2;

      for (let i = 0; i < numSales; i++) {
        const wine = mockWines[Math.floor(Math.random() * mockWines.length)];
        const quantity = Math.random() > 0.7 ? 2 : 1;
        const saleTime = new Date(
          startTime.getTime() + h * 3600000 + Math.random() * 3600000,
        );

        sales.push({
          id: `sale-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          orderGuid: `order-${Math.random().toString(36).substr(2, 9)}`,
          itemName: wine.name,
          wineType: wine.type,
          quantity,
          unitPrice: wine.price,
          totalPrice: wine.price * quantity,
          timestamp: saleTime.toISOString(),
          serverName: ["Alex", "Jordan", "Sam", "Taylor"][
            Math.floor(Math.random() * 4)
          ],
          tableName: `Table ${Math.floor(Math.random() * 20) + 1}`,
          source: "mock",
        });
      }
    }

    const totalRevenue = sales.reduce((sum, sale) => sum + sale.totalPrice, 0);

    return {
      sales,
      total: sales.length,
      totalRevenue,
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
    };
  }
}
