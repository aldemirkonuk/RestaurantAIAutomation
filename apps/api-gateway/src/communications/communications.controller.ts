import {
  Controller,
  Post,
  Get,
  Body,
  Logger,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  Query,
  Headers,
  BadRequestException,
  UnauthorizedException,
  NotFoundException,
  UseGuards,
  Optional,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiHeader } from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import { CommunicationsService } from "./communications.service";
import { GmailService } from "./gmail.service";
import { SmsService } from "./sms.service";
import type { gmail_v1 } from "googleapis";
import { GmailWatchService } from "./gmail-watch.service";
import { GmailPushAuthService } from "./gmail-push-auth.service";
// The one Gmail MIME walk, shared with the house-inbox reader. See gmail-mime.ts.
import {
  extractEmailContent as extractGmailContent,
  fromHeader,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_B64_LEN,
  inboundHeaderMap,
} from "./gmail-mime";
import { OrchestratorService } from "../common/orchestrator/orchestrator.service";
import { receivingHouse } from "./shared-mailbox-house";
import { DatabaseService } from "../database/database.service";
import {
  LowStockAlertDto,
  DailySummaryDto,
  SendTemplateTestDto,
  MultiChannelResultDto,
  CommunicationResultDto,
  CommunicationStatusDto,
} from "./dto/communication.dto";
import { Public } from "../auth/decorators/public.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { NonProductionGuard } from "./guards/non-production.guard";
import { ingressAuthenticationResults } from "./sender-authentication";
import { PlatformOperatorGuard } from "../common/orchestrator/platform-operator.service";
import { ForceGmailFetchDto } from "./dto/force-gmail-fetch.dto";
import { assertInventoryBelongsToRestaurant } from "../common/tenant/assert-inventory-belongs-to-restaurant";
import { houseFromName } from "./house-from-name";
import {
  HouseSenderService,
  type HouseSenderIdentity,
} from "./letters/house-sender.service";
import { HouseInboxPushService, PUSH_OFF } from "./inbox/gmail-house-push.service";

/**
 * `perHouse` for one house, from its resolved sender (batch review of #1050):
 * true only when a letter written in Communications may actually leave from a
 * line of the house's own. The order-mail clause is the same on every branch.
 */
export function perHouseSender(
  identity: Pick<HouseSenderIdentity, "kind" | "sendable" | "address"> | null,
): { supported: boolean; reason: string } {
  const orders =
    "Order letters leave from this shared address either way, so the vendor's reply comes back to a mailbox Mudavym always reads.";
  if (!identity || identity.kind === "unknown") {
    return {
      supported: false,
      reason: `Whether this house has a mailbox of its own that letters may leave from could not be read just now. ${orders}`,
    };
  }
  if (identity.sendable && identity.kind === "mudavym_subdomain") {
    return {
      supported: true,
      reason: `Letters this house writes in Communications leave from ${identity.address}, the house's own line on Mudavym's sending domain. ${orders}`,
    };
  }
  if (identity.sendable) {
    return {
      supported: true,
      reason: `Letters this house writes in Communications leave from ${identity.address ?? "a mailbox a member of this house connected (its address was not recorded)"}, the house's own connected mailbox chosen on the mail setup page. ${orders}`,
    };
  }
  return {
    supported: false,
    reason: `This house has no connected mailbox that may send, so a letter written in Communications cannot leave yet: connect one on the mail setup page. ${orders}`,
  };
}

@ApiTags("Communications")
/**
 * OD-20 — guarded at class level 2026-08-25.
 *
 * This controller had no guard and no @Public(). It was not protected by
 * TenantGuard either: that guard fails OPEN by design —
 * "If no authenticated user, allow through — JwtAuthGuard should enforce where
 * required" (tenant.guard.ts) — and nothing here required it.
 *
 * Verified live before the fix: GET /api/v1/dashboard/stats/<uuid> returned 200
 * with JSON to an unauthenticated caller.
 *
 * Routes that are genuinely public must now say so with @Public(), so intent is
 * recorded rather than inferred from an absent decorator.
 *
 * ADR 0019 D2/D3 — 2026-08-25. Two follow-ups on top of OD-20:
 *  - D2: every `test/*` and `test/e2e/step*` route now carries
 *    @UseGuards(NonProductionGuard) and no longer carries @Public(). They are
 *    scaffolding that writes real rows, approves real orders and sends real
 *    vendor email; in production they 404. See non-production.guard.ts.
 *  - D3: POST /webhooks/gmail stays @Public() but is now authenticated by a
 *    Google-signed Pub/Sub OIDC token (GmailPushAuthService). It is genuinely
 *    fail-closed only as of ADR 0094 (2026-09-02): until then this line, the
 *    service's own docstring and the Swagger description below all said
 *    "fail-closed" while the unset-config branch returned true and admitted
 *    the push. Missing config now refuses, and GMAIL_PUBSUB_REQUIRE_AUTH is
 *    deleted.
 *    /webhooks/gmail/force-fetch is an operator action, not a push, so it lost
 *    @Public() and falls under the class-level JwtAuthGuard.
 */
@UseGuards(JwtAuthGuard)
@Controller("communications")
export class CommunicationsController {
  private readonly logger = new Logger(CommunicationsController.name);
  private readonly managerEmails: string[];

  constructor(
    private readonly communicationsService: CommunicationsService,
    private readonly gmailService: GmailService,
    private readonly smsService: SmsService,
    private readonly gmailWatchService: GmailWatchService,
    private readonly orchestratorService: OrchestratorService,
    private readonly configService: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly gmailPushAuthService: GmailPushAuthService,
    // Optional only for the specs that build the controller by hand; Nest
    // always provides it (CommunicationsModule). It answers `perHouse`.
    @Optional() private readonly houseSender?: HouseSenderService,
    // DD-r115-11: the house-mailbox push. Optional for the hand-built specs.
    @Optional() private readonly housePush?: HouseInboxPushService,
  ) {
    // Parse comma-separated emails from MANAGER_EMAIL
    const emailConfig = this.configService.get<string>("MANAGER_EMAIL") || "";
    this.managerEmails = emailConfig
      .split(",")
      .map((e) => e.trim())
      .filter((e) => e);
    this.logger.log(
      `Configured manager emails: ${this.managerEmails.join(", ")}`,
    );
  }

  /**
   * The address this house's letters leave from — `/connections` Register I.
   *
   * WHY THIS ROUTE EXISTS (2026-09-03)
   * ---------------------------------
   * Every vendor letter this deployment sends leaves from ONE mailbox that
   * every restaurant on it shares (`gmail.service.ts:78-80`,
   * `GMAIL_SENDER_EMAIL` falling back to `notifications@mudavym.com`). The
   * sign-off inside the letter carries the house's name; the envelope does not.
   * DESIGN-FOUNDATION §6b measured that as the largest gap on the connections
   * surface, and a page cannot state it without being able to READ it — so
   * before this route the row would have been page prose about a value only the
   * server knew.
   *
   * It returns the address and its SOURCE, never a credential. `scope:
   * "deployment"` is the honest word for what this is: not the house's, not
   * nobody's, but one setting shared by every house here.
   *
   * The founder settled the direction on 2026-09-03 — a house gets its own
   * mailbox, or a Mudavym subdomain. The own-mailbox half is built: a letter
   * written in /communications leaves from the mailbox chosen on the mail
   * setup page (`HouseSenderService`, `GET communications/mail-setup`). Until
   * 2026-11-11 this route still said `perHouse.supported: false`, "no
   * per-restaurant sender exists" (gap G12) — false since that shipped. It
   * now reads the asking house's own sender (`perHouseSender`): `supported`
   * is true only when a letter may really leave from a line of the house's
   * own, and a house with no sending mailbox, or one whose grants could not
   * be read, is told so rather than told it has one.
   *
   * What stays on the shared address is ORDER mail (the procurement sender):
   * it leaves from here, with the house's name in From (gap G3), because its
   * replies must come back to a mailbox Mudavym always reads. `orderMail`
   * says that, with the exact name a vendor sees, so a page never implies
   * every letter leaves from the house's own mailbox.
   */
  @Get("sender-identity")
  @ApiOperation({
    summary: "Which address this house's outbound mail actually leaves from",
  })
  @ApiResponse({
    status: 200,
    description:
      "`scope: \"deployment\"` means one mailbox shared by every restaurant on this deployment. No credential is returned in any shape.",
  })
  async senderIdentity(
    @CurrentUser() user?: { restaurantId?: string; userId?: string },
  ): Promise<{
    address: string | null;
    scope: "deployment" | "house";
    configuredBy: string;
    resolvedFromProfile: boolean;
    perHouse: { supported: boolean; reason: string };
    orderMail: { address: string; fromName: string; words: string };
  }> {
    // The RESOLVED address where one exists (Gmail reports the profile's own
    // address at init), falling back to the variable, falling back to the
    // hardcoded default the service itself uses. Three steps, because a page
    // that showed the variable while the service used the profile would be
    // describing a different mailbox from the one that sends.
    const resolved = this.gmailService.getSenderEmail();
    const configured =
      this.configService.get<string>("GMAIL_SENDER_EMAIL") ?? null;
    const address = resolved || configured || "notifications@mudavym.com";
    // The name in an order letter's From. A failed or missing read is the
    // service's own default, said as such, never a guess.
    const houseName = user?.restaurantId
      ? await houseFromName(this.databaseService.supabase, user.restaurantId)
      : undefined;
    const fromName = houseName ?? "Mudavym";
    // Whether THIS house has a line of its own (gap G12, batch review of
    // #1050): read from its grants, never asserted. A failed read is said as
    // unknown, not as "supported".
    let identity: HouseSenderIdentity | null = null;
    if (this.houseSender && user?.restaurantId) {
      identity = await this.houseSender
        .resolve(user.restaurantId, user.userId ?? "")
        .catch((err: any) => {
          this.logger.warn(
            `sender-identity: the house sender could not be resolved (${err?.message ?? err})`,
          );
          return null;
        });
    }
    return {
      address,
      scope: "deployment",
      configuredBy: "GMAIL_SENDER_EMAIL",
      resolvedFromProfile: Boolean(resolved),
      perHouse: perHouseSender(identity),
      orderMail: {
        address,
        fromName,
        words: houseName
          ? `Order letters leave from ${address}, shared by every restaurant here, and a vendor sees them as from "${houseName}".`
          : `Order letters leave from ${address}, shared by every restaurant here, and a vendor sees them as from "Mudavym": this house's name could not be read.`,
      },
    };
  }

  /**
   * Get communication service status
   */
  @Get("status")
  @ApiOperation({ summary: "Get communication services status" })
  @ApiResponse({ status: 200, type: CommunicationStatusDto })
  getStatus(): CommunicationStatusDto {
    return this.communicationsService.getStatus();
  }

  // POST /communications/email MOVED 2026-09-17 to
  // `relay/relay-email.controller.ts` (ADR 0149 #19 — "Two doors, both locked").
  //
  // History, kept because every earlier record cites this spot: ADR 0084
  // (2026-09-02) wrote the route down as an open relay — body only, no tenant,
  // no destination check, no record. ADR 0099 (same day) put the orchestrator's
  // `X-Admin-Key` in front of it and nothing else, so a key holder could still
  // send any HTML to any address for no house and leave no trace. It now has two
  // doors: the service key, naming the house, the vendor and the conversation or
  // order, with every recipient checked against that vendor's addresses in the
  // house's book; and a person's JWT, owner or manager of the session's house,
  // to its members and its vendors' contacts — which, after those checks,
  // refuses 409, because a person's mail may not leave from the deployment's
  // shared mailbox (ADR 0118 D1/D2) and no other sender is decided for it.
  // [SUPERSEDED 2026-09-17: the founder answered which mailbox; the person
  // door sends through the house's own connected gmail_send grant, naming
  // the acting person as author, and refuses with house_mailbox_not_connected
  // only when the house has none.]
  // Every send writes `system_audit_log` rows before and after the provider is
  // called.
  // Moved rather than grown in place so the doors can be proved over HTTP
  // against a controller whose only dependency is the relay itself.

  // POST /communications/sms was DELETED 2026-09-02 (ADR 0084).
  //
  // It took `@Body()` and nothing else — no `@CurrentUser()`, no tenant, no
  // ownership check on the destination number — and it wrote no record. Any
  // authenticated user of any tenant could send arbitrary text to any phone
  // number on earth from the platform's own Plivo sender, leaving no trace.
  // `SendSmsDto` validated that `to` was a string and `message` was a string;
  // that is the whole of what stood between a session token and the carrier.
  //
  // Deleted rather than guarded because it had no caller. Verified across the
  // whole tree before deletion: `apps/web`, `apps/mobile`, `packages`,
  // `scripts`, every `*.spec.ts`, and the Python orchestrator (which sends SMS
  // through `services/plivo_client.py` directly and has never used this
  // route). Every SMS the product actually sends goes through `SmsService`
  // from a typed method — low-stock, daily summary, delivery, approval —
  // each of which knows what it is sending and to whom.
  //
  // The sibling raw-email route is NOT deleted: it has a live caller. See the
  // note on `sendEmail` above.

  /**
   * Send a low stock alert via all channels
   */
  // No caller sends here, and the body names both the address and the words, so
  // in production this was a relay open to any signed-in user (ADR 0084).
  @UseGuards(NonProductionGuard)
  @Post("alerts/low-stock")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Send low stock alert via email, SMS, and websocket",
  })
  @ApiResponse({ status: 200, type: MultiChannelResultDto })
  async sendLowStockAlert(
    @Body() dto: LowStockAlertDto,
    @CurrentUser() user: { userId: string; restaurantId?: string },
  ): Promise<MultiChannelResultDto> {
    this.logger.log(`Sending low stock alert for: ${dto.wineName}`);

    const recipients = {
      emails: [dto.recipientEmail],
      phones: dto.recipientPhone ? [dto.recipientPhone] : undefined,
    };

    return this.communicationsService.sendLowStockAlert(
      {
        wineName: dto.wineName,
        wineId: dto.wineId,
        currentStock: dto.currentStock,
        threshold: dto.threshold,
        avgDailySales: dto.avgDailySales,
        recommendedQty: dto.recommendedQty,
        preferredSupplier: dto.preferredSupplier,
        estimatedDelivery: dto.estimatedDelivery,
        // ADR 0084. The tenant is DERIVED, never accepted.
        //
        // `payload.restaurantId` is the room this alert is broadcast into
        // (`communications.service.ts` emits `notification:new` to
        // `restaurant:${restaurantId}`), so a body-supplied value is a
        // body-supplied broadcast target: pick another tenant's id and your
        // chosen title and body appear in their live UI.
        //
        // `assertTenantMatch`, which `JwtAuthGuard` runs on every request to
        // this controller, already refuses a top-level `restaurantId` that
        // disagrees with the JWT — verified, not assumed
        // (`common/tenant/assert-tenant-match.ts`, reached from
        // `auth/guards/jwt-auth.guard.ts`). So this is not the only lock on
        // the door. It is the one that does not depend on a decorator staying
        // where it is: derive the room from the token and the body cannot name
        // it at all, whatever happens to the guard chain above.
        restaurantId: this.resolveAlertTenant(dto.restaurantId, user),
      },
      recipients,
    );
  }

  /**
   * The tenant an alert may be broadcast into: the caller's own, always.
   *
   * A body value is permitted only when it agrees with the token — kept so a
   * disagreement is REFUSED rather than silently rewritten, which would hide
   * a caller that thinks it is addressing someone else.
   */
  private resolveAlertTenant(
    fromBody: string | undefined,
    user: { restaurantId?: string } | undefined,
  ): string | undefined {
    const fromToken = user?.restaurantId;
    if (fromBody && fromBody !== fromToken) {
      throw new BadRequestException(
        "restaurantId does not match the authenticated tenant",
      );
    }
    return fromToken;
  }

  /**
   * Send a daily summary SMS
   */
  // No caller sends here, and the body names both the address and the words, so
  // in production this was a relay open to any signed-in user (ADR 0084).
  @UseGuards(NonProductionGuard)
  @Post("alerts/daily-summary")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Send daily summary SMS to manager" })
  @ApiResponse({ status: 200, type: CommunicationResultDto })
  async sendDailySummary(
    @Body() dto: DailySummaryDto,
  ): Promise<CommunicationResultDto> {
    this.logger.log(`Sending daily summary to: ${dto.recipientPhone}`);

    return this.communicationsService.sendDailySummary({
      recipientPhone: dto.recipientPhone,
      restaurantName: dto.restaurantName,
      lowStockCount: dto.lowStockCount,
      pendingOrders: dto.pendingOrders,
    });
  }

  /**
   * TEST ENDPOINT: Simulate low stock alert scenario — sends to MANAGER_EMAIL recipients only.
   */
  @UseGuards(NonProductionGuard) // D2: sends real email + SMS. Dev/demo only.
  @Post("test/low-stock-alert")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "TEST: Simulate low stock alert to configured manager emails",
    description:
      "This endpoint simulates a wine reaching its threshold level and triggers an email alert to all MANAGER_EMAIL recipients.",
  })
  @ApiResponse({ status: 200, type: MultiChannelResultDto })
  async testLowStockAlert(): Promise<MultiChannelResultDto> {
    if (this.managerEmails.length === 0) {
      throw new BadRequestException(
        "MANAGER_EMAIL is not set — configure it to receive test alerts, or use POST /communications/email with explicit recipients.",
      );
    }
    this.logger.log("=".repeat(60));
    this.logger.log("TEST SCENARIO: Low Stock Alert");
    this.logger.log("=".repeat(60));
    this.logger.log("Wine: Chateau Margaux 2015");
    this.logger.log("Current Stock: 2 bottles");
    this.logger.log("Threshold: 12 bottles");
    this.logger.log(`Recipients: ${this.managerEmails.join(", ")}`);
    this.logger.log("=".repeat(60));

    const testPayload: LowStockAlertDto = {
      recipientEmail: this.managerEmails[0], // Primary for DTO (actual send uses all emails)
      wineName: "Chateau Margaux 2015",
      currentStock: 2,
      threshold: 12,
      avgDailySales: 1.5,
      recommendedQty: 24,
      preferredSupplier: "Premium Wine Distributors",
      estimatedDelivery: "2-3 business days",
      wineId: "test-wine-001",
      restaurantId: "test-restaurant-001",
    };

    // Send to ALL configured manager emails via the full alert system
    const result = await this.communicationsService.sendLowStockAlert(
      {
        wineName: testPayload.wineName,
        wineId: testPayload.wineId,
        currentStock: testPayload.currentStock,
        threshold: testPayload.threshold,
        avgDailySales: testPayload.avgDailySales,
        recommendedQty: testPayload.recommendedQty,
        preferredSupplier: testPayload.preferredSupplier,
        estimatedDelivery: testPayload.estimatedDelivery,
        restaurantId: testPayload.restaurantId,
      },
      {
        emails: this.managerEmails,
      },
    );

    this.logger.log("=".repeat(60));
    this.logger.log(
      `Test completed. Email sent to: ${this.managerEmails.join(", ")}`,
    );
    if (result.email?.messageId) {
      this.logger.log(`Email Message ID: ${result.email.messageId}`);
    }
    this.logger.log("=".repeat(60));

    return result;
  }

  /**
   * TEST ENDPOINT: Send a simple test email
   */
  @UseGuards(NonProductionGuard) // D2: sends a real email. Dev/demo only.
  @Post("test/email")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "TEST: Send a simple test email to all configured recipients",
  })
  @ApiResponse({ status: 200, type: CommunicationResultDto })
  async testEmail(): Promise<CommunicationResultDto> {
    this.logger.log(`Sending test email to: ${this.managerEmails.join(", ")}`);

    const result = await this.gmailService.sendEmail({
      to: this.managerEmails,
      subject: "🍷 Mudavym Test Email - Connection Successful!",
      html: `
<!DOCTYPE html>
<html>
<head><title>Test Email</title></head>
<body style="font-family: Arial, sans-serif; padding: 20px;">
  <h1 style="color: #7c2d12;">Mudavym - Test Email</h1>
  <p>Congratulations! Your Gmail API integration is working correctly.</p>
  <p><strong>Recipients:</strong> ${this.managerEmails.join(", ")}</p>
  <p><strong>Timestamp:</strong> ${new Date().toISOString()}</p>
  <hr>
  <p style="color: #666;">This is an automated test from Mudavym.</p>
</body>
</html>
      `,
    });

    return {
      success: result.success,
      messageId: result.messageId,
      error: result.error,
      channel: "email",
    };
  }

  /**
   * TEST ENDPOINT: Send a template email to specified recipients
   * Uses ready-made templates: "test" (simple Mudavym test) or "low-stock" (low stock alert with sample data)
   */
  // D2: @Public() removed — this sent a real Gmail message to ANY address an
  // anonymous caller named, i.e. an open relay on our verified sender domain.
  @UseGuards(NonProductionGuard)
  @Post("test/send-template")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "TEST: Send template email to specified recipients",
    description:
      'Send an email using a ready template ("test" or "low-stock") to the given addresses.',
  })
  @ApiResponse({ status: 200, type: CommunicationResultDto })
  async sendTemplateEmail(
    @Body() dto: SendTemplateTestDto,
  ): Promise<CommunicationResultDto> {
    this.logger.log(
      `Sending ${dto.template} template email to: ${dto.to.join(", ")}`,
    );

    if (dto.template === "test") {
      const result = await this.gmailService.sendEmail({
        to: dto.to,
        subject: "🍷 Mudavym - Test Email",
        html: `
<!DOCTYPE html>
<html>
<head><title>Test Email</title></head>
<body style="font-family: Arial, sans-serif; padding: 20px;">
  <h1 style="color: #7c2d12;">Mudavym - Test Email</h1>
  <p>This email was sent using the Mudavym ready-made test template.</p>
  <p><strong>Recipients:</strong> ${dto.to.join(", ")}</p>
  <p><strong>Timestamp:</strong> ${new Date().toISOString()}</p>
  <hr>
  <p style="color: #666;">This is an automated message from Mudavym.</p>
</body>
</html>
        `,
      });
      return {
        success: result.success,
        messageId: result.messageId,
        error: result.error,
        channel: "email",
      };
    }

    if (dto.template === "low-stock") {
      const result = await this.gmailService.sendLowStockAlert({
        to: dto.to,
        wineName: "Chateau Margaux 2015",
        currentStock: 2,
        threshold: 12,
        avgDailySales: 1.5,
        recommendedQty: 24,
        preferredSupplier: "Premium Wine Distributors",
        estimatedDelivery: "2-3 business days",
      });
      return {
        success: result.success,
        messageId: result.messageId,
        error: result.error,
        channel: "email",
      };
    }

    return {
      success: false,
      error: `Unknown template: ${dto.template}`,
      channel: "email",
    };
  }

  /**
   * TEST ENDPOINT: Full messaging scenario between Manager and Vendor.
   *
   * Flow:
   * 1. Manager sends order inquiry email to vendor
   * 2. Stores outbound message in procurement_conversations
   * 3. Returns the scenario state for monitoring the inbound reply flow
   */
  @UseGuards(NonProductionGuard) // D2: sends real email + writes procurement_conversations.
  @Post("test/scenario")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "TEST: Execute full messaging scenario (Manager <-> Vendor)",
    description:
      "Simulates order inquiry → vendor response → AI summarization. Pass managerEmail or set MANAGER_EMAIL.",
  })
  async testMessagingScenario(
    @Body()
    body?: {
      managerEmail?: string;
      vendorEmail?: string;
      restaurantId?: string;
      wineName?: string;
      quantity?: number;
      targetPrice?: number;
    },
  ) {
    const managerEmail = body?.managerEmail ?? this.managerEmails[0];
    if (!managerEmail) {
      throw new BadRequestException(
        "Pass managerEmail in the body or set MANAGER_EMAIL for the default manager address.",
      );
    }
    const vendorEmail = body?.vendorEmail || "konukald@msu.edu";
    const restaurantId =
      body?.restaurantId ||
      this.configService.get<string>(
        "DEFAULT_RESTAURANT_ID",
        "00000000-0000-0000-0000-000000000001",
      );
    const wineName = body?.wineName || "Opus One 2019";
    const quantity = body?.quantity || 12;
    const targetPrice = body?.targetPrice || 350;

    this.logger.log("=".repeat(60));
    this.logger.log("TEST SCENARIO: Full Messaging Flow");
    this.logger.log(`Manager: ${managerEmail}`);
    this.logger.log(`Vendor: ${vendorEmail}`);
    this.logger.log(`Wine: ${wineName} x${quantity} @ $${targetPrice}/bottle`);
    this.logger.log("=".repeat(60));

    const steps: any[] = [];

    try {
      // Step 1: Find or create relevant provider and order
      const { data: provider } =
        await this.communicationsService.findProviderByEmail(
          vendorEmail,
          restaurantId,
        );

      // Step 2: Generate order inquiry email using template
      const { orderInquiryTemplate } = await import("./email-templates");
      const orderNumber = `ORD-${new Date().getFullYear()}-TEST${Math.floor(Math.random() * 10000)}`;

      const emailHtml = orderInquiryTemplate({
        orderNumber,
        wineName,
        quantity,
        targetPrice,
        managerName: "Restaurant Manager",
        restaurantName: "Meyhouse Palo Alto",
        providerName: provider?.name || "Wine Distributor",
        notes: "This is a test scenario order inquiry.",
      });

      // Step 3: Send email to vendor
      const emailResult = await this.gmailService.sendEmail({
        to: [vendorEmail],
        subject: `Wine Order Inquiry: ${wineName} x${quantity} - ${orderNumber}`,
        html: emailHtml,
        replyTo: managerEmail,
      });

      steps.push({
        step: 1,
        action: "email_sent",
        to: vendorEmail,
        subject: `Wine Order Inquiry: ${wineName} x${quantity} - ${orderNumber}`,
        success: emailResult.success,
        messageId: emailResult.messageId,
      });

      // Step 4: Store outbound conversation record
      const {
        stored: convoStored,
        data: convoData,
        error: convoError,
      } = await this.communicationsService.storeOutboundConversation({
        restaurantId,
        providerId: provider?.id,
        orderId: null,
        direction: "outbound",
        channel: "email",
        senderEmail: managerEmail,
        recipientEmail: vendorEmail,
        subject: `Wine Order Inquiry: ${wineName} x${quantity} - ${orderNumber}`,
        body: emailHtml,
        detected_intent: "order_inquiry",
        detected_sentiment: "professional",
        status: "sent",
      });

      steps.push({
        step: 2,
        action: "conversation_stored",
        conversationId: convoData?.id,
        success: convoStored,
        error: convoError?.message,
      });

      // Step 5: Publish event for tracking
      try {
        await this.orchestratorService.publishEvent(
          "procurement.events",
          "procurement.order.created",
          {
            restaurant_id: restaurantId,
            order_number: orderNumber,
            wine_name: wineName,
            quantity,
            target_price: targetPrice,
            vendor_email: vendorEmail,
            manager_email: managerEmail,
            status: "INQUIRY_SENT",
          },
        );
        steps.push({
          step: 3,
          action: "event_published",
          routing_key: "procurement.order.created",
          success: true,
        });
      } catch (pubErr: any) {
        steps.push({
          step: 3,
          action: "event_published",
          success: false,
          error: pubErr?.message,
        });
      }

      // ADR 0065. This block used to log "completed successfully" and return
      // `scenario_executed` unconditionally, while step 2 — the only DB write
      // in the scenario — had failed on every run since the endpoint was
      // written. The summary now reports what the steps actually say.
      const failedSteps = steps.filter((s) => s.success === false);
      this.logger.log("=".repeat(60));
      if (failedSteps.length > 0) {
        this.logger.error(
          `Messaging scenario completed with ${failedSteps.length} failed step(s): ` +
            failedSteps
              .map((s) => `${s.action} (${s.error ?? "no reason given"})`)
              .join("; "),
        );
      } else {
        this.logger.log("Messaging scenario completed successfully");
      }
      this.logger.log(
        `Next: Vendor (${vendorEmail}) should reply to the email.`,
      );
      this.logger.log(
        "The EmailParsingAgent will process the reply, thread it, and generate a summary.",
      );
      this.logger.log("=".repeat(60));

      return {
        status:
          failedSteps.length > 0
            ? "scenario_executed_with_failures"
            : "scenario_executed",
        failedSteps: failedSteps.map((s) => ({
          step: s.step,
          action: s.action,
          error: s.error ?? null,
        })),
        manager: managerEmail,
        vendor: vendorEmail,
        orderNumber,
        wine: wineName,
        quantity,
        targetPrice,
        steps,
        nextAction: `Vendor (${vendorEmail}) should reply to the email. The system will auto-process the response via Gmail webhook → EmailParsingAgent → conversation summary.`,
      };
    } catch (error: any) {
      this.logger.error(`Messaging scenario failed: ${error?.message}`);
      return {
        status: "error",
        error: error?.message,
        steps,
      };
    }
  }

  // ══════════════════════════════════════════════════════════════════
  // E2E TEST SCENARIO: Manual Override → Threshold → Notification
  //   → Approve → Vendor Email → Vendor Reply → Order Confirmed
  // ══════════════════════════════════════════════════════════════════

  /**
   * STEP 1: Trigger a manual stock override that breaches the threshold.
   * This simulates a manager adjusting stock in the inventory page.
   */
  // D2: @Public() removed — writes the stock ledger via apply_stock_movement and
  // rewrites threshold_min on a live inventory row.
  @UseGuards(NonProductionGuard)
  @Post("test/e2e/step1-trigger-threshold")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "E2E Step 1: Manual override that triggers low-stock threshold",
    description:
      "Overrides a wine stock below threshold, publishes stock.manual_override to RabbitMQ. Expects push + email notification at configured manager email.",
  })
  async e2eStep1TriggerThreshold(
    @Body()
    body?: {
      restaurantId?: string;
      wineId?: string;
      wineName?: string;
      newStock?: number;
      threshold?: number;
    },
  ) {
    const restaurantId: string =
      body?.restaurantId ||
      this.configService.get<string>(
        "DEFAULT_RESTAURANT_ID",
        "00000000-0000-0000-0000-000000000001",
      );
    const wineName = body?.wineName || "Opus One 2019";
    const newStock = body?.newStock ?? 2;
    const threshold = body?.threshold ?? 12;

    this.logger.log("═".repeat(60));
    this.logger.log("E2E STEP 1: Trigger Manual Override → Threshold Breach");
    this.logger.log(
      `Wine: ${wineName}, New Stock: ${newStock}, Threshold: ${threshold}`,
    );
    this.logger.log("═".repeat(60));

    let inventoryId = body?.wineId;

    // Find or create test inventory item
    if (!inventoryId) {
      const { data: existing } = await this.databaseService.supabase
        .from("restaurant_inventory")
        .select("id")
        .eq("restaurant_id", restaurantId)
        .ilike("wine_name", `%${wineName}%`)
        .limit(1);

      if (existing?.length) {
        inventoryId = existing[0].id;
      }
    }

    // Update stock via the ledger RPC — restaurant_inventory.stock_live is a
    // projection of inventory_lots (owned by project_stock_from_lots) and is
    // never written directly (SimPOS testbed plan, decision A8).
    if (inventoryId) {
      // TENANCY (ADR 0141). `body.wineId` is supplied by the caller and, unlike
      // the lookup above it, is never scoped to `restaurantId` — so this route
      // would move stock on any item in the database whose id someone knew.
      // `NonProductionGuard` keeps it off production; it does not make a
      // cross-tenant write acceptable on a staging database full of real
      // tenants' data, and a guard is not a reason to skip the check.
      await assertInventoryBelongsToRestaurant(
        this.databaseService.supabase,
        restaurantId,
        inventoryId,
        "e2eStep1TriggerThreshold",
        this.logger,
      );

      const { data: current } = await this.databaseService.supabase
        .from("restaurant_inventory")
        .select("stock_live")
        .eq("id", inventoryId)
        .maybeSingle();
      const delta = newStock - Number(current?.stock_live ?? 0);
      if (delta !== 0) {
        await this.databaseService.supabase.rpc("apply_stock_movement", {
          p_inventory_id: inventoryId,
          p_stock_state: "live",
          p_delta: delta,
          p_transaction_type: "adjustment",
          p_source: "system",
          p_reason: "E2E test — manual spillage scenario",
          p_idempotency_key: `e2e-step1:${inventoryId}:${Date.now()}`,
          // ADR 0141 — the house this scenario is running for.
          p_restaurant_id: restaurantId,
        });
      }
      await this.databaseService.supabase
        .from("restaurant_inventory")
        .update({ threshold_min: threshold })
        .eq("id", inventoryId);
    }

    // Publish stock.manual_override event to RabbitMQ
    try {
      await this.orchestratorService.publishEvent(
        "stock.events",
        "stock.manual_override",
        {
          restaurant_id: restaurantId,
          inventory_id: inventoryId || "test-inv-001",
          wine_id: inventoryId || "test-inv-001",
          wine_name: wineName,
          old_stock_live: 15,
          new_stock_live: newStock,
          threshold_min: threshold,
          override_reason: "E2E test — manual spillage scenario",
        },
      );
    } catch (err: any) {
      return { status: "error", error: err?.message, step: 1 };
    }

    return {
      status: "step1_complete",
      step: 1,
      inventoryId,
      wineName,
      newStock,
      threshold,
      nextAction: `Manager should receive push notification + email at ${this.managerEmails.join(", ")}. Use the notification to approve the reorder, then call step2.`,
    };
  }

  /**
   * STEP 2: Approve the reorder (simulates manager clicking "Approve" on an order).
   * Triggers AI to draft a vendor email.
   */
  // D2: @Public() removed — approves a real procurement order (status APPROVED,
  // approved_by "e2e-test-manager") for any order id supplied by the caller.
  @UseGuards(NonProductionGuard)
  @Post("test/e2e/step2-approve-reorder")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "E2E Step 2: Approve order → triggers AI vendor email draft",
    description:
      "Approves a pending procurement order, publishes conversation intent so AI drafts an email to the vendor.",
  })
  async e2eStep2ApproveReorder(
    @Body() body: { orderId: string; restaurantId?: string },
  ) {
    const restaurantId =
      body.restaurantId ||
      this.configService.get(
        "DEFAULT_RESTAURANT_ID",
        "00000000-0000-0000-0000-000000000001",
      );

    this.logger.log("═".repeat(60));
    this.logger.log(`E2E STEP 2: Approve Order ${body.orderId}`);
    this.logger.log("═".repeat(60));

    // Update order status to APPROVED
    const { data, error } = await this.databaseService.supabase
      .from("procurement_orders")
      .update({
        status: "APPROVED",
        approved_at: new Date().toISOString(),
        approved_by: "e2e-test-manager",
      })
      .eq("id", body.orderId)
      .select("*")
      .single();

    if (error) {
      return { status: "error", error: error.message, step: 2 };
    }

    // Publish conversation intent for AI to draft vendor email
    try {
      await this.orchestratorService.publishEvent(
        "procurement.events",
        "procurement.conversation_request",
        {
          intent_type: "order_inquiry",
          order_id: body.orderId,
          provider_id: data.provider_id,
          restaurant_id: restaurantId,
          wine_name: data.wine_name || "",
          quantity: data.quantity,
          target_price:
            data.negotiated_price_per_bottle ||
            data.target_price_per_bottle ||
            0,
          max_acceptable_price:
            (data.negotiated_price_per_bottle ||
              data.target_price_per_bottle ||
              0) * 1.1,
          urgency: data.is_emergency ? "high" : "normal",
          channel_preference: "email",
        },
      );
    } catch (err: any) {
      return { status: "error", error: err?.message, step: 2 };
    }

    return {
      status: "step2_complete",
      step: 2,
      orderId: body.orderId,
      orderStatus: "APPROVED",
      providerId: data.provider_id,
      nextAction:
        "AI will draft a vendor email and send a push notification for approval. Check notifications, then call step3 with the conversationId.",
    };
  }

  /**
   * STEP 3: Approve the AI-drafted email and send it to the vendor.
   */
  // D2: @Public() removed — publishes conversation.approved, which sends a real
  // email to a real vendor, with attacker-supplied body via modifiedMessage.
  @UseGuards(NonProductionGuard)
  @Post("test/e2e/step3-send-vendor-email")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "E2E Step 3: Approve AI draft → send email to vendor",
    description:
      "Approves the AI-drafted conversation and sends the email to the vendor (konukald@msu.edu by default).",
  })
  async e2eStep3SendVendorEmail(
    @Body() body: { conversationId: string; modifiedMessage?: string },
  ) {
    this.logger.log("═".repeat(60));
    this.logger.log(
      `E2E STEP 3: Send Vendor Email (conversation: ${body.conversationId})`,
    );
    this.logger.log("═".repeat(60));

    const routingKey = body.modifiedMessage
      ? "conversation.modified"
      : "conversation.approved";

    const payload: any = { conversation_id: body.conversationId };
    if (body.modifiedMessage) {
      payload.modified_message = body.modifiedMessage;
    }

    try {
      await this.orchestratorService.publishEvent(
        "conversation.events",
        routingKey,
        payload,
      );
    } catch (err: any) {
      return { status: "error", error: err?.message, step: 3 };
    }

    return {
      status: "step3_complete",
      step: 3,
      conversationId: body.conversationId,
      action: body.modifiedMessage ? "modified_and_sent" : "approved_and_sent",
      nextAction:
        "Vendor should receive the email. Reply from konukald@msu.edu, then call step4 to check the inbound.",
    };
  }

  /**
   * STEP 4: Check inbound emails and thread summary.
   */
  // D2: read-only, but NOT harmless — it dumps procurement_conversations
  // (vendor email bodies, prices, headers) with no tenant filter at all, so an
  // anonymous caller read every restaurant's vendor correspondence. Guarded and
  // removed from production rather than merely authenticated, because even an
  // authenticated single-tenant user must not read across tenants.
  @UseGuards(NonProductionGuard)
  @Get("test/e2e/step4-check-inbound")
  @ApiOperation({
    summary: "E2E Step 4: Check inbound vendor replies",
    description:
      "Lists recent inbound emails from the vendor, shows thread summary and detected intent.",
  })
  async e2eStep4CheckInbound(
    @Query("orderId") orderId?: string,
    @Query("providerId") providerId?: string,
  ) {
    this.logger.log("═".repeat(60));
    this.logger.log("E2E STEP 4: Check Inbound Vendor Replies");
    this.logger.log("═".repeat(60));

    let query = this.databaseService.supabase
      .from("procurement_conversations")
      .select(
        "id, order_id, provider_id, direction, channel, message_text, detected_intent, detected_sentiment, conversation_summary, confidence_score, created_at, delivery_status, email_headers, manager_approval_status",
      )
      .eq("direction", "inbound")
      .order("created_at", { ascending: false })
      .limit(10);

    if (orderId) query = query.eq("order_id", orderId);
    if (providerId) query = query.eq("provider_id", providerId);

    const { data, error } = await query;

    if (error) {
      return { status: "error", error: error.message, step: 4 };
    }

    return {
      status: "step4_complete",
      step: 4,
      inboundMessages: (data || []).map((m: any) => ({
        id: m.id,
        orderId: m.order_id,
        intent: m.detected_intent,
        sentiment: m.detected_sentiment,
        summary: m.conversation_summary,
        confidence: m.confidence_score,
        preview: (m.message_text || "").substring(0, 200),
        createdAt: m.created_at,
      })),
      count: data?.length || 0,
      nextAction:
        "If vendor replied, you should see their message above. Call step5 to approve the order confirmation.",
    };
  }

  /**
   * STEP 5: Approve order confirmation → AI sends "confirmed, send invoice" email.
   */
  // D2: @Public() removed — publishes procurement.conversation_request, so the
  // AI drafts and sends a real order-confirmation email to a real vendor.
  @UseGuards(NonProductionGuard)
  @Post("test/e2e/step5-approve-confirmation")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "E2E Step 5: Approve order confirmation to vendor",
    description:
      "Manager confirms the order. AI sends a confirmation + invoice request email to the vendor.",
  })
  async e2eStep5ApproveConfirmation(
    @Body()
    body: {
      orderId: string;
      providerId: string;
      restaurantId?: string;
    },
  ) {
    const restaurantId =
      body.restaurantId ||
      this.configService.get(
        "DEFAULT_RESTAURANT_ID",
        "00000000-0000-0000-0000-000000000001",
      );

    this.logger.log("═".repeat(60));
    this.logger.log(`E2E STEP 5: Approve Order Confirmation (${body.orderId})`);
    this.logger.log("═".repeat(60));

    // Publish conversation request with order_confirmation intent
    try {
      const { data: order } = await this.databaseService.supabase
        .from("procurement_orders")
        .select("wine_name, quantity, negotiated_price_per_bottle")
        .eq("id", body.orderId)
        .single();

      await this.orchestratorService.publishEvent(
        "procurement.events",
        "procurement.conversation_request",
        {
          intent_type: "order_confirmation",
          order_id: body.orderId,
          provider_id: body.providerId,
          restaurant_id: restaurantId,
          wine_name: order?.wine_name || "",
          quantity: order?.quantity || 0,
          target_price: order?.negotiated_price_per_bottle || 0,
          channel_preference: "email",
        },
      );
    } catch (err: any) {
      return { status: "error", error: err?.message, step: 5 };
    }

    return {
      status: "step5_complete",
      step: 5,
      orderId: body.orderId,
      nextAction:
        "AI will draft a confirmation + invoice request email. Approve it via notifications or call step3 again with the new conversationId. When vendor confirms, order auto-transitions to ORDERED.",
    };
  }

  /**
   * STEP 6: Check final order status.
   */
  // D2: read-only, but reads any procurement_orders row by id — order numbers,
  // negotiated prices and the full conversation trail — with no tenant check.
  @UseGuards(NonProductionGuard)
  @Get("test/e2e/step6-check-status")
  @ApiOperation({
    summary: "E2E Step 6: Check order status (should be CONFIRMED/ORDERED)",
    description:
      "Returns the current status of the order and its conversation history.",
  })
  async e2eStep6CheckStatus(@Query("orderId") orderId: string) {
    this.logger.log("═".repeat(60));
    this.logger.log(`E2E STEP 6: Check Order Status (${orderId})`);
    this.logger.log("═".repeat(60));

    const { data: order, error: orderErr } = await this.databaseService.supabase
      .from("procurement_orders")
      .select(
        "id, order_number, wine_name, quantity, status, negotiated_price_per_bottle, target_price_per_bottle, approved_at, created_at, updated_at, provider_id",
      )
      .eq("id", orderId)
      .single();

    if (orderErr) {
      return { status: "error", error: orderErr.message, step: 6 };
    }

    const { data: conversations } = await this.databaseService.supabase
      .from("procurement_conversations")
      .select(
        "id, direction, detected_intent, conversation_summary, delivery_status, created_at",
      )
      .eq("order_id", orderId)
      .order("created_at", { ascending: true });

    return {
      status: "step6_complete",
      step: 6,
      order: {
        id: order?.id,
        orderNumber: order?.order_number,
        wineName: order?.wine_name,
        quantity: order?.quantity,
        currentStatus: order?.status,
        negotiatedPrice: order?.negotiated_price_per_bottle,
        approvedAt: order?.approved_at,
        updatedAt: order?.updated_at,
      },
      conversationCount: conversations?.length || 0,
      conversations: (conversations || []).map((c: any) => ({
        id: c.id,
        direction: c.direction,
        intent: c.detected_intent,
        summary: c.conversation_summary,
        deliveryStatus: c.delivery_status,
        createdAt: c.created_at,
      })),
      scenarioComplete:
        order?.status === "CONFIRMED" || order?.status === "ORDERED",
    };
  }

  // ── Gmail Inbound Webhook ─────────────────────────────────────────

  /**
   * Receive Gmail push notifications from Google Pub/Sub.
   * Called when new emails arrive in the monitored inbox.
   * Fetches new messages and publishes them to RabbitMQ for the EmailParsingAgent.
   */
  @Public() // D3: authenticated by a Google-signed OIDC token, not by JWT.
  @Post("/webhooks/gmail")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Gmail Pub/Sub push notification webhook",
    description:
      "Receives push notifications from Google Pub/Sub when new emails arrive. Fetches new messages and routes them to the email parsing agent. Requires the Pub/Sub push subscription's Google-signed OIDC token in Authorization; the token's aud must match GMAIL_PUBSUB_AUDIENCE and its email claim must match GMAIL_PUBSUB_SERVICE_ACCOUNT. Fails closed when either is unset: every push is refused with 401 and inbound email stops until both are set.",
  })
  @ApiHeader({
    name: "Authorization",
    description: "Bearer <Google-signed Pub/Sub OIDC token>",
    required: true,
  })
  async handleGmailWebhook(
    @Body() body: any,
    @Headers("authorization") authorization?: string,
  ): Promise<{ status: string }> {
    // D3: verify BEFORE any work — an unverified caller must not be able to
    // make us fetch the inbox and republish it onto email.events.
    const verified =
      await this.gmailPushAuthService.verifyPushRequest(authorization);
    if (!verified) {
      throw new UnauthorizedException("Gmail push verification failed");
    }

    this.logger.log("Received Gmail push notification");

    if (!this.gmailWatchService.isReady()) {
      this.logger.warn(
        "Gmail Watch not configured — ignoring push notification",
      );
      return { status: "ignored" };
    }

    try {
      // Decode Pub/Sub message
      const message = body?.message;
      if (!message?.data) {
        this.logger.warn("No message data in push notification");
        return { status: "no_data" };
      }

      const decoded = JSON.parse(
        Buffer.from(message.data, "base64").toString("utf-8"),
      );
      const emailAddress = decoded.emailAddress;
      const newHistoryId = decoded.historyId?.toString();

      this.logger.log(
        `Gmail push: email=${emailAddress}, historyId=${newHistoryId}`,
      );

      // Get the last known historyId
      const lastHistoryId = await this.gmailWatchService.getLastHistoryId();
      if (!lastHistoryId) {
        this.logger.warn("No stored historyId — updating and skipping");
        if (newHistoryId) {
          await this.gmailWatchService.updateHistoryId(newHistoryId);
        }
        return { status: "initialized" };
      }

      // Fetch new messages since last historyId
      const newMessages =
        await this.gmailWatchService.fetchNewMessages(lastHistoryId);

      this.logger.log(`Fetched ${newMessages.length} new messages`);

      // Filter for inbound messages (not sent by us).
      // Use the resolved Gmail sender (set from profile on init) so this works
      // regardless of what GMAIL_SENDER_EMAIL is set to in env vars.
      const senderEmail =
        this.gmailService.getSenderEmail() ||
        this.configService.get<string>("GMAIL_SENDER_EMAIL") ||
        "wineops.ai@gmail.com";

      let failed = 0;
      for (const msg of newMessages) {
        const relayed = await this.relayInboundGmail(msg, senderEmail, "push");
        if (relayed === "failed") failed++;
      }
      if (failed > 0) {
        // The fetch already moved the cursor past these letters. Put it back so
        // the next push reads them again; the bridge drops the ones it stored.
        await this.gmailWatchService.updateHistoryId(lastHistoryId);
        this.logger.error(
          `${failed} inbound letter(s) not handed on; the cursor was put back so the next push retries`,
        );
      }

      return { status: "processed", messages: newMessages.length } as any;
    } catch (error) {
      this.logger.error(`Error processing Gmail webhook: ${error}`);
      return { status: "error" };
    }
  }

  /**
   * Gmail push for a HOUSE mailbox (DD-r115-11). Every rule is in gmail-house-push.service.ts.
   */
  @Public() // Authenticated by the house subscription's Google-signed OIDC token, not by JWT.
  @Post("/webhooks/gmail-house")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Gmail Pub/Sub push for a house mailbox (dark unless GMAIL_HOUSE_PUSH=true)",
    description:
      "Requires a Google-signed OIDC token: aud GMAIL_HOUSE_PUSH_AUDIENCE, email GMAIL_HOUSE_PUSH_SERVICE_ACCOUNT; either unset refuses every push with 401. Only a verified push for a mailbox a house watches triggers a read; an unknown mailbox or a malformed push is answered 200 and never read.",
  })
  @ApiHeader({ name: "Authorization", description: "Bearer <Google-signed Pub/Sub OIDC token>", required: true })
  async handleGmailHousePush(@Body() body: any, @Headers("authorization") authorization?: string) {
    if (!this.housePush) throw new NotFoundException(PUSH_OFF);
    const { answer, reads } = await this.housePush.handle(authorization, body);
    // The read runs after the answer, so Pub/Sub is not kept waiting on Gmail.
    void reads.catch((err) => this.logger.error(`house push read failed: ${err instanceof Error ? err.message : String(err)}`));
    return answer;
  }

  /**
   * Gmail Watch status endpoint
   */
  @Get("/webhooks/gmail/status")
  @ApiOperation({ summary: "Get Gmail Watch subscription status" })
  getGmailWatchStatus() {
    return {
      configured: this.gmailWatchService.isReady(),
      service: "gmail-watch",
    };
  }

  /**
   * Force-fetch recent Gmail messages and route them through the inbound pipeline.
   * Bypasses Pub/Sub — directly lists INBOX messages from the last N minutes.
   * Use this to recover missed replies (e.g. after a redeploy reset the historyId).
   */
  // D3: @Public() removed. This is an operator recovery action, not a Pub/Sub
  // push, so it has no OIDC token to present — it falls under the class-level
  // JwtAuthGuard. The web UI (useForceFetchReplies) already sends a Bearer JWT.
  // Left reachable in production on purpose: recovering missed vendor replies
  // after a redeploy resets the historyId is a real production need. It acts on
  // the PLATFORM's shared inbox, so it is for platform operators, not any member
  // of any house (P-11); no web UI calls it.
  @UseGuards(PlatformOperatorGuard)
  @Post("webhooks/gmail/force-fetch")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Force-fetch recent inbound Gmail messages",
    description:
      "Directly queries Gmail INBOX for messages in the last N minutes and routes them through the email parsing pipeline. Use after missed pushes.",
  })
  async forceGmailFetch(@Body() body?: ForceGmailFetchDto): Promise<any> {
    if (!this.gmailWatchService.isReady()) {
      return { status: "error", error: "Gmail Watch not configured" };
    }

    const minutesBack = body?.minutesBack ?? 60;
    const afterEpoch = Math.floor(
      (Date.now() - minutesBack * 60 * 1000) / 1000,
    );

    this.logger.log(
      `Force-fetching Gmail messages from last ${minutesBack} minutes`,
    );

    try {
      const messages = await (
        this.gmailWatchService as any
      ).gmail?.users.messages.list({
        userId: "me",
        labelIds: ["INBOX"],
        q: `after:${afterEpoch}`,
        maxResults: 20,
      });

      const ids: string[] = (messages?.data?.messages || []).map(
        (m: any) => m.id,
      );
      if (!ids.length) {
        return { status: "ok", fetched: 0, processed: 0 };
      }

      const senderEmail =
        this.gmailService.getSenderEmail() ||
        this.configService.get<string>("GMAIL_SENDER_EMAIL") ||
        "";

      let processed = 0;
      for (const id of ids) {
        const fullMsg = await this.gmailWatchService.getMessage(id);
        if (!fullMsg) continue;
        const relayed = await this.relayInboundGmail(
          fullMsg,
          senderEmail,
          "force-fetch",
        );
        if (relayed === "published") processed++;
      }

      // Renew the subscription; the push cursor stays where it was.
      await this.gmailWatchService.startWatch();

      return { status: "ok", fetched: ids.length, processed };
    } catch (err: any) {
      this.logger.error(`Force-fetch failed: ${err?.message}`);
      return { status: "error", error: err?.message };
    }
  }

  /**
   * Relay one message fetched from the shared Gmail inbox to the parsing agent,
   * unless it is our own outbound letter. One body for the Pub/Sub push and the
   * operator force-fetch (they were two copies of these 80 lines until
   * 2026-12-06).
   *
   * Why a method (CodeQL js/user-controlled-bypass on B5, 2026-12-06, the
   * session's call): the alert read the push handler's `if (!message?.data)`
   * as a check that guards `ingressAuthenticationResults`. It is not a check:
   * the push is admitted by `gmailPushAuthService.verifyPushRequest` (a
   * Google-signed OIDC token, audience and service account checked server
   * side, refused when either is unset) before the body is read, and the
   * headers whose verdict is read here come from Gmail's API, not from the
   * request. Rejected: renaming or aliasing the verdict reader to slip the
   * query's name heuristic (hides the signal and fixes nothing), and leaving
   * the copies (the skip test had already drifted between them).
   */
  private async relayInboundGmail(
    msg: gmail_v1.Schema$Message,
    senderEmail: string,
    via: "push" | "force-fetch",
  ): Promise<"skipped" | "published" | "failed"> {
    // One try around the whole letter: one that cannot be read is "failed" like
    // one that cannot be published, so the caller keeps it and goes on.
    try {
      const headers = msg.payload?.headers || [];
      // Every From header, not the first (QA round 22, N-1).
      const from = fromHeader(headers);
      const subject =
        headers.find((h) => h.name?.toLowerCase() === "subject")?.value || "";
      const messageId =
        headers.find((h) => h.name?.toLowerCase() === "message-id")?.value || "";
      const inReplyTo =
        headers.find((h) => h.name?.toLowerCase() === "in-reply-to")?.value || "";
      const references =
        headers.find((h) => h.name?.toLowerCase() === "references")?.value || "";

      // Skip our own outbound letters. An empty sender skips nothing (an empty
      // string is in every From).
      if (senderEmail && from.includes(senderEmail)) return "skipped";

      this.logger.log(
        `Inbound email (${via}): from=${from}, subject=${subject}, gmailId=${msg.id}`,
      );

      // Extract body (recursively — the text nests under multipart when an
      // attachment is present) plus any image/PDF attachments (e.g. a receipt).
      const { text: extractedText, attachmentRefs } = this.extractEmailContent(
        msg.payload,
      );
      let bodyText = extractedText;
      if (!bodyText && msg.payload?.body?.data) {
        bodyText = Buffer.from(msg.payload.body.data, "base64url").toString(
          "utf-8",
        );
      }
      const attachments = attachmentRefs.length
        ? await this.collectAttachments(msg.id!, attachmentRefs)
        : [];
      if (attachments.length) {
        bodyText =
          `${bodyText}\n\n[Attachments: ${attachments.map((a) => a.filename).join(", ")}]`.trim();
      }

      // The house this letter was written to (QA round 25): the shared mailbox
      // belongs to no house, so the event carries the one `receivingHouse`
      // finds, or null, and a consumer that gets null attributes nothing. The
      // force-fetch caller's own house is not used: whoever recovers the shared
      // mailbox recovers every house's letters.
      const house = await receivingHouse(this.databaseService.supabase, {
        from,
        gmailThreadId: msg.threadId,
      });

      await this.orchestratorService.publishEvent(
        "email.events",
        "email.inbound.received",
        {
          restaurant_id: house.restaurantId,
          house_resolution: house.how,
          gmail_message_id: msg.id,
          gmail_thread_id: msg.threadId,
          from,
          subject,
          body: bodyText,
          attachments,
          message_id_header: messageId,
          in_reply_to: inReplyTo,
          references,
          received_at: new Date().toISOString(),
          headers: inboundHeaderMap(headers),
          // Gmail's own verdict with its authserv-id checked (#996); the map
          // above keeps the first Authentication-Results line (#2288).
          ingress_authentication_results: ingressAuthenticationResults(headers),
        },
      );
      return "published";
    } catch (err) {
      this.logger.error(
        `Inbound email ${msg.id} (${via}) was not handed on: ${err}`,
      );
      return "failed";
    }
  }

  /**
   * The Gmail MIME walk moved to `gmail-mime.ts` on 2026-09-04 and is imported
   * rather than reimplemented: the house-inbox reader parses messages fetched
   * through a HOUSE's own grant, and two walkers would eventually give the same
   * vendor reply two different bodies depending on which mailbox it arrived on.
   * Kept as a thin method so the two call sites below read unchanged.
   */
  private extractEmailContent(payload: any): {
    text: string;
    attachmentRefs: Array<{
      filename: string;
      mimeType: string;
      attachmentId: string;
    }>;
  } {
    return extractGmailContent(payload);
  }

  /**
   * Fetch bytes for image/PDF attachments and return them base64-encoded for the
   * vision model. Caps count and per-file size to keep the RabbitMQ event lean.
   */
  private async collectAttachments(
    messageId: string,
    refs: Array<{ filename: string; mimeType: string; attachmentId: string }>,
  ): Promise<Array<{ filename: string; mime_type: string; data: string }>> {
    // The caps are shared with the house-inbox reader (`gmail-mime.ts`) so the
    // same vendor receipt is admitted or dropped identically whichever mailbox
    // it arrived on.
    const MAX_ATTACHMENTS = MAX_ATTACHMENTS_PER_MESSAGE;
    const MAX_B64_LEN = MAX_ATTACHMENT_B64_LEN;
    const out: Array<{ filename: string; mime_type: string; data: string }> =
      [];
    for (const ref of refs.slice(0, MAX_ATTACHMENTS)) {
      const b64url = await this.gmailWatchService.getAttachment(
        messageId,
        ref.attachmentId,
      );
      if (!b64url) continue;
      if (b64url.length > MAX_B64_LEN) {
        this.logger.warn(
          `Skipping oversized attachment ${ref.filename} (${b64url.length} b64 chars)`,
        );
        continue;
      }
      // Gmail returns base64url; the Anthropic API expects standard base64.
      const data = b64url.replace(/-/g, "+").replace(/_/g, "/");
      out.push({ filename: ref.filename, mime_type: ref.mimeType, data });
    }
    return out;
  }
}
