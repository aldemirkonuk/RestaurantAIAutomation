import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomBytes } from "node:crypto";
import { google, gmail_v1 } from "googleapis";
import { OAuth2Client } from "google-auth-library";
import * as nodemailer from "nodemailer";
import { htmlToText } from "../common/html/html-to-text";
import {
  addressListHeader,
  base64Body,
  mailboxHeader,
  messageIdHeader,
  threadingHeader,
  unstructuredHeader,
} from "./mime-headers";
import {
  classifySendFailure,
  gmailErrorReasons,
  httpStatus as typedHttpStatus,
  type SendRefusal,
} from "./send-failure";
import {
  lowStockAlertTemplate,
  lowStockDigestTemplate,
  type LowStockDigestData,
  weeklyReportTemplate,
  dailySummaryTemplate,
  orderApprovalTemplate,
  deliveryNotificationTemplate,
  recurringOrderReminderTemplate,
  deliveryETATemplate,
  paymentDueTemplate,
  inventoryAuditTemplate,
  eventPrepTemplate,
  customReminderTemplate,
  onboardingEmailTemplate,
  studioInviteEmailTemplate,
  type LowStockAlertData,
  type WeeklyReportData,
  type DailySummaryData,
  type OrderApprovalData,
  type DeliveryNotificationData,
  type RecurringOrderReminderData,
  type DeliveryETAData,
  type PaymentDueData,
  type InventoryAuditData,
  type EventPrepData,
  type CustomReminderData,
  getSeverityLabel,
} from "./email-templates";

import { mixedBody, type CheckedAttachments } from "./mime-attachments";

export interface EmailOptions {
  to: string[];
  subject: string;
  html: string;
  text?: string;
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  messageIdHeader?: string;
  /**
   * Display name on the From line. Absent means "Mudavym", the name every
   * existing caller sends since the one-pass rename (ADR 0149, round 11). Only
   * the recommendations digest passes one today ("Mudavym"). CR, LF, quotes and angle brackets are
   * stripped, so a name cannot open a second header.
   */
  fromName?: string;
  /**
   * RFC 2369 `List-Unsubscribe`, plus RFC 8058 `List-Unsubscribe-Post` when
   * `oneClick` is set. Only an http(s) URL with no whitespace or angle brackets
   * is emitted; anything else is dropped rather than half-written.
   */
  listUnsubscribe?: { url: string; oneClick?: boolean };
  /**
   * Files the person uploaded (g6a, r106): at most 3, 5 MB together, bytes only.
   * Present means the message is multipart/mixed with the text/html alternative
   * as its first part; absent keeps the multipart/alternative every caller had.
   * The type is the role gate: only `assertMayAttach(role, files)` in
   * mime-attachments.ts returns a CheckedAttachments, and the builder refuses
   * any other value at run time. The limits are asked again here.
   */
  attachments?: CheckedAttachments;
}

/** The display name, made safe to sit inside a quoted From header. */
export function safeFromName(name: string | undefined): string {
  const cleaned = (name ?? "").replace(/[\r\n"<>\\]+/g, " ").trim();
  return cleaned || "Mudavym";
}

/**
 * The display name as it may be written RAW into a MIME From header (the Gmail
 * API path builds its own header block; nodemailer does this for the SMTP path).
 *
 *  - Plain atext and spaces ("Mudavym", "Meyhouse Palo Alto") are written bare,
 *    so every existing caller's From line stays a plain name.
 *  - Any other ASCII (an RFC 5322 special such as `,` `:` `;` `@` `.` `(`) is
 *    quoted: bare, "Meyhouse, Palo Alto" would parse as two mailboxes.
 *    `safeFromName` has already removed `"` and `\`, so the quoted form needs no
 *    escaping.
 *  - Non-ASCII is an RFC 2047 encoded-word, which must not sit inside quotes.
 */
export function fromDisplayName(name: string | undefined): string {
  const safe = safeFromName(name);
  if (/^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]+$/.test(safe)) return safe;
  if (/^[\x20-\x7e]+$/.test(safe)) return `"${safe}"`;
  return `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`;
}

/** The List-Unsubscribe headers for `options`, or [] when none may be written. */
export function listUnsubscribeHeaders(
  spec: EmailOptions["listUnsubscribe"],
): Array<[string, string]> {
  if (!spec || typeof spec.url !== "string") return [];
  if (!/^https?:\/\/[^\s<>]+$/.test(spec.url)) return [];
  const headers: Array<[string, string]> = [
    ["List-Unsubscribe", `<${spec.url}>`],
  ];
  if (spec.oneClick) {
    headers.push(["List-Unsubscribe-Post", "List-Unsubscribe=One-Click"]);
  }
  return headers;
}

export interface EmailResult {
  success: boolean;
  messageId?: string;
  threadId?: string;
  rfc822MessageId?: string;
  error?: string;
  /**
   * Set only when the failure PROVES the recipient did not get the message
   * (send-failure.ts): kind "header" is mime-headers.ts refusing to build it
   * (ADR 0172 — Gmail never called; the cause is the data, never the Gmail
   * credentials). Absent means AMBIGUOUS: the message may have been accepted.
   * Read from typed error fields, never from `error` text.
   */
  refusal?: SendRefusal;
  /**
   * The Gmail API's own HTTP status for this failure, read from typed fields
   * (send-failure.ts `httpStatus`). Set ONLY on the Gmail API branch of
   * `sendEmail`, never on the SMTP fallback — so a reader can tell which
   * transport refused. The relay path closes a draft only on 403/404 here
   * (send-failure.ts `gmailRefusalClosesRelayDraft`, founder item 66).
   */
  gmailApiStatus?: number;
  /**
   * The Gmail API's machine-readable error reasons for this failure
   * (`errors[].reason`, or an AIP-193 ErrorInfo `reason`), read from typed
   * fields by send-failure.ts `gmailErrorReasons`, never from `error` text.
   * Set ONLY on the Gmail API branch, never on the SMTP fallback. The relay
   * parks rather than closes a 403 whose reason is a sending-mailbox fault
   * (send-failure.ts `gmailRefusalParksRelayDraft`, founder item 69).
   */
  gmailApiReasons?: string[];
}

@Injectable()
export class GmailService implements OnModuleInit {
  private readonly logger = new Logger(GmailService.name);
  private oauth2Client: OAuth2Client;
  private gmail: gmail_v1.Gmail;
  private senderEmail: string;
  private isConfigured = false;
  private gmailCredentials: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  } | null = null;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
    const clientId = this.configService.get<string>("GMAIL_CLIENT_ID");
    const clientSecret = this.configService.get<string>("GMAIL_CLIENT_SECRET");
    const refreshToken = this.configService.get<string>("GMAIL_REFRESH_TOKEN");
    this.senderEmail =
      this.configService.get<string>("GMAIL_SENDER_EMAIL") ||
      "notifications@mudavym.com";

    if (!clientId || !clientSecret || !refreshToken) {
      this.logger.warn(
        "Gmail credentials not configured. Email sending will be mocked.",
      );
      return;
    }

    // Defer googleapis loading to first sendEmail() — the 187MB package blocks the event loop for 60-90s
    this.gmailCredentials = { clientId, clientSecret, refreshToken };
    this.logger.log(
      "Gmail API deferred — will initialize on first send (fast startup).",
    );
  }

  private async ensureGmailReady(): Promise<boolean> {
    if (this.isConfigured) return true;
    if (!this.gmailCredentials) return false;
    try {
      const { clientId, clientSecret, refreshToken } = this.gmailCredentials;
      // Supply the short-lived access token alongside the refresh token so the
      // OAuth2 client uses it immediately (if not yet expired) and only hits
      // Google's token endpoint when the access token is stale.
      this.oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
      this.oauth2Client.setCredentials({ refresh_token: refreshToken });

      const tokenTimeout = new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("getAccessToken timed out after 10s")),
          10000,
        ),
      );
      const { token } = await Promise.race([
        this.oauth2Client.getAccessToken(),
        tokenTimeout,
      ]);
      if (!token) throw new Error("No access token returned from Google");

      this.gmail = google.gmail({ version: "v1", auth: this.oauth2Client });

      // Resolve the actual sender address from the Gmail profile so the From
      // header matches the OAuth2-authorized account. Using a mismatched From
      // (e.g. notifications@mudavym.com when the account is a @gmail.com address)
      // fails SPF/DKIM alignment and lands in spam.
      try {
        const profile = await this.gmail.users.getProfile({ userId: "me" });
        if (profile.data.emailAddress) {
          this.senderEmail = profile.data.emailAddress;
          this.logger.log(`Gmail sender resolved to: ${this.senderEmail}`);
        }
      } catch {
        this.logger.warn(
          `Could not resolve Gmail sender email — using configured value: ${this.senderEmail}`,
        );
      }

      this.isConfigured = true;
      this.logger.log("Gmail API initialized via OAuth2");
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const responseData = (error as any)?.response?.data;
      this.logger.error(
        `Gmail OAuth2 failed: ${msg}` +
          (responseData ? ` | Response: ${JSON.stringify(responseData)}` : ""),
      );
      this.gmailCredentials = null;
      return false;
    }
  }

  /**
   * Send an email via Gmail API
   */
  async sendEmail(options: EmailOptions): Promise<EmailResult> {
    this.logger.log(`Sending email to: ${options.to.join(", ")}`);
    this.logger.log(`Subject: ${options.subject}`);

    if (!(await this.ensureGmailReady())) {
      try {
        return await this.smtpSendEmail(options);
      } catch (smtpError) {
        const smtpMsg =
          smtpError instanceof Error ? smtpError.message : String(smtpError);
        this.logger.error(
          `SMTP fallback also failed: ${smtpMsg}. ` +
            "Fix GMAIL_REFRESH_TOKEN (run scripts/gmail-reauth.js) " +
            "or set a valid GMAIL_APP_PASSWORD (Google App Password).",
        );
        const refusal = classifySendFailure(smtpError);
        return {
          success: false,
          error: `Email delivery failed: ${smtpMsg}`,
          ...(refusal && { refusal }),
        };
      }
    }

    try {
      const message = this.createMimeMessage(options);
      // Node's native base64url encoding: identical output to the previous
      // base64-then-three-replaces chain (+ → -, / → _, strip padding), minus
      // the /=+$/ scan that CodeQL flagged as polynomial-redos.
      const encodedMessage = Buffer.from(message).toString("base64url");

      const requestBody: any = { raw: encodedMessage };
      if (options.threadId) {
        requestBody.threadId = options.threadId;
      }

      const result = await this.gmail.users.messages.send({
        userId: "me",
        requestBody,
      });

      this.logger.log(
        `Email sent successfully. Message ID: ${result.data.id}, Thread ID: ${result.data.threadId}`,
      );

      return {
        success: true,
        messageId: result.data.id || undefined,
        threadId: result.data.threadId || undefined,
        rfc822MessageId: options.messageIdHeader || undefined,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";
      const httpStatus = (error as any)?.status ?? (error as any)?.code;
      const responseData = (error as any)?.response?.data;
      this.logger.error(
        `Failed to send email via Gmail API: ${errorMessage}` +
          (httpStatus ? ` [HTTP ${httpStatus}]` : "") +
          (responseData ? ` | Response: ${JSON.stringify(responseData)}` : ""),
      );

      const refusal = classifySendFailure(error);
      const gmailApiStatus =
        error && typeof error === "object"
          ? typedHttpStatus(error as Record<string, any>)
          : undefined;
      const gmailApiReasons = gmailErrorReasons(error);
      return {
        success: false,
        error: errorMessage,
        ...(refusal && { refusal }),
        ...(gmailApiStatus !== undefined && { gmailApiStatus }),
        ...(gmailApiReasons.length > 0 && { gmailApiReasons }),
      };
    }
  }

  /**
   * Send a low stock alert email using the template system
   */
  async sendLowStockAlert(data: {
    to: string[];
    wineName: string;
    currentStock: number;
    threshold: number;
    avgDailySales?: number;
    recommendedQty?: number;
    preferredSupplier?: string;
    estimatedDelivery?: string;
  }): Promise<EmailResult> {
    const severity = getSeverityLabel(data.currentStock, data.threshold);

    // Use the new template system
    const html = lowStockAlertTemplate(data);

    const daysUntilStockout = data.avgDailySales
      ? Math.ceil(data.currentStock / data.avgDailySales)
      : null;

    const text = `
${severity} ALERT: ${data.wineName}

Current Stock: ${data.currentStock} bottles
Threshold: ${data.threshold} bottles
${daysUntilStockout ? `Days Until Stockout: ~${daysUntilStockout} days` : ""}

${data.recommendedQty ? `Recommended Action: Order ${data.recommendedQty} bottles from ${data.preferredSupplier || "preferred supplier"}` : ""}
${data.estimatedDelivery ? `Estimated Delivery: ${data.estimatedDelivery}` : ""}

This is an automated alert from Mudavym.
    `.trim();

    return this.sendEmail({
      to: data.to,
      subject: `${severity}: ${data.wineName} - Only ${data.currentStock} bottles remaining`,
      html,
      text,
    });
  }

  /**
   * Send a BATCHED low-stock digest — many wines in one email. Replaces the
   * per-wine loop so N low wines produce a single email instead of N.
   */
  async sendLowStockDigest(
    data: LowStockDigestData & { to: string[] },
  ): Promise<EmailResult> {
    const html = lowStockDigestTemplate(data);
    const total = data.wines.length;
    const criticalCount = data.wines.filter(
      (w) => w.severity === "critical",
    ).length;

    const subject =
      data.mode === "instant"
        ? `${criticalCount > 0 ? "🚨" : "⚠️"} ${total} wine${total === 1 ? "" : "s"} dropped below par`
        : `⚠️ Low-stock digest: ${total} wine${total === 1 ? "" : "s"} below par`;

    const text = [
      subject,
      "",
      ...data.wines.map(
        (w) =>
          `- ${w.wineName}: ${w.currentStock}/${w.threshold} bottles${
            w.severity === "critical" ? " (CRITICAL)" : ""
          }`,
      ),
      "",
      "This is an automated digest from Mudavym.",
    ].join("\n");

    return this.sendEmail({
      to: data.to,
      subject,
      html,
      text,
    });
  }

  /**
   * Send a weekly report email using the template system
   */
  async sendWeeklyReport(data: {
    to: string[];
    /** The money the amounts are in (record's, else the house's own books); absent prints them bare. */
    currency?: string | null;
    restaurantName: string;
    reportPeriod: { start: Date | string; end: Date | string };
    metrics: {
      totalBottles: number;
      lowStockCount: number;
      totalValue: number;
      ordersPlaced?: number;
      deliveriesReceived?: number;
    };
    topSellers: Array<{ name: string; sold: number; revenue: number }>;
    lowStockItems: Array<{ name: string; current: number; threshold: number }>;
  }): Promise<EmailResult> {
    const html = weeklyReportTemplate(data);

    return this.sendEmail({
      to: data.to,
      subject: `Weekly Inventory Report - ${data.restaurantName}`,
      html,
    });
  }

  /**
   * Send a daily summary email using the template system
   */
  async sendDailySummaryEmail(data: {
    to: string[];
    /** The money the amounts are in (record's, else the house's own books); absent prints them bare. */
    currency?: string | null;
    restaurantName: string;
    date: Date | string;
    metrics: {
      lowStockCount: number;
      pendingOrders: number;
      deliveriesToday: number;
      totalInventoryValue?: number;
    };
    alerts: Array<{
      type: "low_stock" | "delivery" | "order" | "expiring";
      title: string;
      message: string;
    }>;
    actionItems?: Array<{
      priority: "high" | "medium" | "low";
      description: string;
    }>;
  }): Promise<EmailResult> {
    const html = dailySummaryTemplate(data);

    return this.sendEmail({
      to: data.to,
      subject: `Daily Summary - ${data.restaurantName}`,
      html,
    });
  }

  /**
   * Send an order approval request email
   */
  async sendOrderApprovalEmail(data: {
    to: string[];
    /** The money the amounts are in (record's, else the house's own books); absent prints them bare. */
    currency?: string | null;
    orderId: string;
    providerName: string;
    items: Array<{ name: string; quantity: number; unitPrice: number }>;
    totalAmount: number;
    requestedBy: string;
    requestedAt: Date | string;
    urgency?: "normal" | "high" | "critical";
    notes?: string;
  }): Promise<EmailResult> {
    const html = orderApprovalTemplate(data);

    const urgencyPrefix =
      data.urgency === "critical"
        ? "URGENT: "
        : data.urgency === "high"
          ? "Action Required: "
          : "";

    return this.sendEmail({
      to: data.to,
      subject: `${urgencyPrefix}Order Approval Required - ${data.providerName}`,
      html,
    });
  }

  /**
   * Send a delivery notification email
   */
  async sendDeliveryNotificationEmail(data: {
    to: string[];
    orderId: string;
    providerName: string;
    deliveryDate: Date | string;
    items: Array<{ name: string; quantity: number; received?: number }>;
    status: "scheduled" | "in_transit" | "delivered" | "partial";
    trackingNumber?: string;
    notes?: string;
  }): Promise<EmailResult> {
    const html = deliveryNotificationTemplate(data);

    const statusLabels = {
      scheduled: "Delivery Scheduled",
      in_transit: "Delivery In Transit",
      delivered: "Delivery Complete",
      partial: "Partial Delivery",
    };

    return this.sendEmail({
      to: data.to,
      subject: `${statusLabels[data.status]} - Order #${data.orderId}`,
      html,
    });
  }

  /**
   * Send a recurring order reminder email
   */
  async sendRecurringOrderReminder(data: {
    to: string[];
    /** The money the amounts are in (record's, else the house's own books); absent prints them bare. */
    currency?: string | null;
    restaurantName: string;
    orderName: string;
    providerName: string;
    scheduledDate: Date | string;
    items: Array<{ name: string; quantity: number; unitPrice: number }>;
    totalAmount: number;
    frequency: string;
    lastOrderDate?: Date | string;
    notes?: string;
  }): Promise<EmailResult> {
    const html = recurringOrderReminderTemplate(data);

    return this.sendEmail({
      to: data.to,
      subject: `Recurring Order Reminder: ${data.providerName} - ${data.orderName}`,
      html,
    });
  }

  /**
   * Send a delivery ETA notification email
   */
  async sendDeliveryETANotification(data: {
    to: string[];
    restaurantName: string;
    orderId: string;
    /** The order's row id, for the link; orderId is the display number. */
    orderUuid?: string;
    providerName: string;
    expectedDate: Date | string;
    expectedTimeWindow?: string;
    items: Array<{ name: string; quantity: number }>;
    totalItems: number;
    trackingNumber?: string;
    driverName?: string;
    driverPhone?: string;
    specialInstructions?: string;
  }): Promise<EmailResult> {
    const html = deliveryETATemplate(data);

    return this.sendEmail({
      to: data.to,
      subject: `Delivery Arriving: Order #${data.orderId} from ${data.providerName}`,
      html,
    });
  }

  /**
   * Send a payment due reminder email
   */
  async sendPaymentDueReminder(data: {
    to: string[];
    /** The money the amounts are in (record's, else the house's own books); absent prints them bare. */
    currency?: string | null;
    restaurantName: string;
    invoiceNumber: string;
    providerName: string;
    dueDate: Date | string;
    amount: number;
    items?: Array<{ name: string; quantity: number; amount: number }>;
    paymentTerms?: string;
    daysUntilDue: number;
    paymentMethod?: string;
    notes?: string;
  }): Promise<EmailResult> {
    const html = paymentDueTemplate(data);
    const urgencyPrefix =
      data.daysUntilDue <= 1
        ? "URGENT: "
        : data.daysUntilDue <= 3
          ? "Reminder: "
          : "";

    return this.sendEmail({
      to: data.to,
      subject: `${urgencyPrefix}Payment Due - Invoice #${data.invoiceNumber} (${data.providerName})`,
      html,
    });
  }

  /**
   * Send an inventory audit reminder email
   */
  async sendInventoryAuditReminder(data: {
    to: string[];
    /** The money the amounts are in (record's, else the house's own books); absent prints them bare. */
    currency?: string | null;
    restaurantName: string;
    scheduledDate: Date | string;
    scheduledTime?: string;
    lastAuditDate?: Date | string;
    daysSinceLastAudit?: number;
    totalBottles: number;
    totalValue: number;
    discrepancyCount?: number;
    focusAreas?: Array<{ area: string; reason: string }>;
    assignedStaff?: string[];
    notes?: string;
  }): Promise<EmailResult> {
    const html = inventoryAuditTemplate(data);

    return this.sendEmail({
      to: data.to,
      subject: `Inventory Audit Reminder - ${data.restaurantName}`,
      html,
    });
  }

  /**
   * Send an event preparation reminder email
   */
  async sendEventPrepReminder(data: {
    to: string[];
    /** The money the amounts are in (record's, else the house's own books); absent prints them bare. */
    currency?: string | null;
    restaurantName: string;
    eventName: string;
    eventDate: Date | string;
    eventTime?: string;
    guestCount?: number;
    eventType?: string;
    wineRequirements?: Array<{
      name: string;
      quantityNeeded: number;
      currentStock: number;
      shortfall: number;
    }>;
    totalBottlesNeeded?: number;
    estimatedCost?: number;
    organizer?: string;
    specialRequests?: string;
    notes?: string;
  }): Promise<EmailResult> {
    const html = eventPrepTemplate(data);
    const hasShortfalls =
      data.wineRequirements?.some((w) => w.shortfall > 0) ?? false;

    return this.sendEmail({
      to: data.to,
      subject: `${hasShortfalls ? "ACTION NEEDED: " : ""}Event Prep - ${data.eventName}`,
      html,
    });
  }

  /**
   * Send a custom/ad-hoc reminder email
   */
  async sendCustomReminder(data: {
    to: string[];
    restaurantName: string;
    title: string;
    description: string;
    reminderType: string;
    scheduledDate?: Date | string;
    scheduledTime?: string;
    createdBy?: string;
    priority?: "low" | "medium" | "high" | "urgent";
    actionItems?: string[];
    relatedLinks?: Array<{ label: string; url: string }>;
    isRecurring?: boolean;
    recurrencePattern?: string;
    notes?: string;
  }): Promise<EmailResult> {
    const html = customReminderTemplate(data);
    const priorityPrefix =
      data.priority === "urgent"
        ? "URGENT: "
        : data.priority === "high"
          ? "Important: "
          : "";

    return this.sendEmail({
      to: data.to,
      subject: `${priorityPrefix}${data.title} - ${data.restaurantName}`,
      html,
    });
  }

  /**
   * Create a MIME message for Gmail API.
   *
   * NO BODY LINE CAN END A PART (ADR 0149 #19 review, 2026-09-17). Until that
   * day the boundary was `boundary_${Date.now()}` and both bodies went out raw,
   * with no transfer encoding. A body — the orchestrator's text, a manager's
   * approved draft, any caller's `bodyText` — that carried a line
   * `--boundary_<a guessed millisecond>` therefore CLOSED the part it was in and
   * opened its own: an injected `text/html` part or an attachment, with the
   * gateway's own HTML part pushed into the epilogue where no client renders it.
   * A 10-second guess window was 1.58 MB of text, well inside the 15 MB body
   * limit, and a stdlib RFC 2046 parser rendered the injected link.
   *
   * Closed twice, independently:
   *   - the boundary is 128 random bits, so it cannot be guessed;
   *   - both parts are `Content-Transfer-Encoding: base64`, so every body line
   *     is drawn from `[A-Za-z0-9+/=]` and can never begin with `--` — no body
   *     line can be a delimiter even if the boundary were known.
   * Proved by relay-email.doors.spec.ts, which parses the MIME this builds.
   */
  private createMimeMessage(options: EmailOptions): string {
    const boundary = `mudavym_alt_${randomBytes(16).toString("hex")}`;
    // The house's own name (ADR 0149 / PR #391) reaches the From header, and it
    // is handed to ADR 0172's encoder RAW: mailboxPieces already collapses
    // control characters and escapes `"` and `\` inside the quoted form, so a
    // house actually called `Ops "Night" Desk` keeps its quotes. safeFromName
    // would delete them; it stays for the nodemailer path, which builds its own
    // header block.
    const fromName = options.fromName?.trim() || "Mudavym";
    const generatedMessageId =
      options.messageIdHeader ||
      `<wineops-${Date.now()}-${Math.random().toString(36).slice(2)}@wineops.ai>`;

    // Every value goes through mime-headers.ts (ADR 0172): free text is RFC 2047
    // encoded with CR/LF collapsed, addresses and our own Message-ID are refused on a
    // control character; the vendor's In-Reply-To/References are rebuilt from
    // their <msg-id> tokens, never refused. A refusal throws inside sendEmail's try and comes back
    // as { success: false } — nothing is sent with a half-built header block.
    const headers = [
      mailboxHeader("From", fromName, this.senderEmail),
      addressListHeader("To", options.to),
      options.cc?.length ? addressListHeader("Cc", options.cc) : "",
      options.bcc?.length ? addressListHeader("Bcc", options.bcc) : "",
      options.replyTo ? addressListHeader("Reply-To", [options.replyTo]) : "",
      messageIdHeader("Message-ID", generatedMessageId),
      threadingHeader("In-Reply-To", options.inReplyTo),
      threadingHeader("References", options.references),
      unstructuredHeader("Subject", options.subject),
      // List-Unsubscribe carries structured URIs, not free text: RFC 2047 must
      // NOT touch them. listUnsubscribeHeaders already refuses anything that is
      // not `https?://` with no whitespace or angle brackets, so no CR/LF can
      // reach the header block through this path.
      ...listUnsubscribeHeaders(options.listUnsubscribe).map(
        ([name, value]) => `${name}: ${value}`,
      ),
      "MIME-Version: 1.0",
      ...(options.attachments?.length
        ? []
        : [`Content-Type: multipart/alternative; boundary="${boundary}"`]),
    ]
      .filter(Boolean)
      .join("\r\n");

    const textPart = options.text || this.htmlToPlainText(options.html);

    // base64, not 8bit: the parts carry ₺, —, and Turkish letters, and 7bit is
    // the default when no Content-Transfer-Encoding is declared. The base64
    // alphabet has no "_", so no part can contain the `mudavym_alt_…` delimiter.
    // One encoder for every hand-built message: mime-headers.ts's base64Body
    // (ADR 0172), not a second copy here.
    const body = [
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      base64Body(textPart),
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      base64Body(options.html),
      `--${boundary}--`,
    ].join("\r\n");

    if (options.attachments?.length) {
      const mixed = mixedBody(
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
        body,
        options.attachments,
      );
      return `${headers}\r\n${mixed.contentTypeHeader}\r\n\r\n${mixed.body}`;
    }

    return `${headers}\r\n\r\n${body}`;
  }

  /**
   * Convert HTML to plain text (simple implementation)
   */
  private htmlToPlainText(html: string): string {
    // Delegated to the shared single-pass scanner. The previous regex chain
    // here produced six CodeQL findings (bad-tag-filter, double-escaping,
    // three incomplete-multi-character-sanitization, polynomial-redos) — all
    // one root cause, and all reachable, because this runs on outbound email
    // HTML that includes attacker-influenced vendor and AI-drafted content.
    return htmlToText(html);
  }

  /**
   * Real SMTP fallback via Nodemailer + GMAIL_APP_PASSWORD.
   * Used when the Gmail API OAuth2 flow fails (e.g. expired token).
   * Never returns a mock ID — throws if SMTP credentials are missing.
   */
  private async smtpSendEmail(options: EmailOptions): Promise<EmailResult> {
    // Fall back to process.env directly — ConfigService may not inherit it in all
    // NestJS test module contexts (same issue as GMAIL_ACCESS_TOKEN for OAuth2).
    const user =
      this.configService.get<string>("GMAIL_USER") || process.env.GMAIL_USER;
    const pass =
      this.configService.get<string>("GMAIL_APP_PASSWORD") ||
      process.env.GMAIL_APP_PASSWORD;

    if (!user || !pass) {
      this.logger.error(
        "Gmail OAuth2 failed and no SMTP fallback configured " +
          "(set GMAIL_USER + GMAIL_APP_PASSWORD). Email NOT sent.",
      );
      return {
        success: false,
        error:
          "No email delivery method available — OAuth failed and SMTP not configured",
        refusal: { kind: "no-transport" },
      };
    }

    this.logger.log(`Gmail OAuth2 unavailable — sending via SMTP (${user})`);

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 587,
      secure: false,
      auth: { user, pass },
    });

    const info = await transporter.sendMail({
      from: `"${safeFromName(options.fromName)}" <${this.senderEmail}>`,
      headers: Object.fromEntries(
        listUnsubscribeHeaders(options.listUnsubscribe),
      ),
      to: options.to.join(", "),
      cc: options.cc?.length ? options.cc.join(", ") : undefined,
      bcc: options.bcc?.length ? options.bcc.join(", ") : undefined,
      subject: options.subject,
      html: options.html,
      text: options.text || this.htmlToPlainText(options.html),
      // Honour a pre-minted Message-ID so a caller that recorded the id before
      // sending (see ProcurementService.approveDraft) is telling the truth on
      // this path too, not just on the Gmail API path.
      messageId: options.messageIdHeader || undefined,
      inReplyTo: options.inReplyTo || undefined,
      references: options.references || undefined,
    });

    this.logger.log(`Email delivered via SMTP. MessageId: ${info.messageId}`);
    return {
      success: true,
      messageId: info.messageId,
      rfc822MessageId: options.messageIdHeader || info.messageId || undefined,
    };
  }

  /**
   * Send a welcome / onboarding email immediately after first registration
   */
  async sendOnboardingEmail(data: {
    to: string;
    ownerName: string;
    restaurantName: string;
    restaurantCity?: string;
    frontendBaseUrl?: string;
  }): Promise<EmailResult> {
    // Fallback only -- the caller (auth.service.ts) already passes
    // `FRONTEND_URL`; this covers a call site that omits it. The pre-rebrand
    // Vercel URL this replaced is still LIVE (curl -> 200), so it never
    // errored, it just silently mailed out the wrong domain (ADR 0149 row 28).
    const base = data.frontendBaseUrl || "https://mudavym.com";
    const html = onboardingEmailTemplate({
      ownerName: data.ownerName,
      restaurantName: data.restaurantName,
      restaurantCity: data.restaurantCity || "",
      // `/dashboard` is not a route (App.tsx) -- the dashboard IS `/`.
      dashboardUrl: `${base}/`,
      settingsUrl: `${base}/settings`,
      inviteUrl: `${base}/settings?tab=team`,
    });

    return this.sendEmail({
      to: [data.to],
      subject: `Welcome to Mudavym — ${data.restaurantName} is ready 🍷`,
      html,
    });
  }

  /**
   * Send a studio invite (ADR 0020).
   *
   * The invite URL is assembled here and never returned to the inviting admin's browser,
   * so the token exists in exactly two places: the database and the invitee's inbox.
   */
  async sendStudioInviteEmail(data: {
    to: string;
    roleLabel: string;
    inviteUrl: string;
    expiresOn: string;
  }): Promise<EmailResult> {
    const html = studioInviteEmailTemplate({
      roleLabel: data.roleLabel,
      inviteUrl: data.inviteUrl,
      expiresOn: data.expiresOn,
      invitedEmail: data.to,
    });

    return this.sendEmail({
      to: [data.to],
      subject: `You've been invited to Mudavym Studio as ${data.roleLabel}`,
      html,
    });
  }

  /**
   * Check if Gmail is properly configured
   */
  isReady(): boolean {
    return this.isConfigured;
  }

  /**
   * The resolved sender email address (set from Gmail profile on first send)
   */
  getSenderEmail(): string {
    return this.senderEmail;
  }
}
