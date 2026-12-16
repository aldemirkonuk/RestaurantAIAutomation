import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { Public } from "../../auth/decorators/public.decorator";
import { OrchestratorService } from "./orchestrator.service";
import { InboundAddressService } from "./inbound-address.service";
import { htmlToText } from "../../communications/gmail-mime";
import { decodeEncodedWords } from "../../communications/inbound-headers";
import { canonicalMessageId } from "../../communications/rfc822-message-id";

/** Constant-time equality over SHA-256 digests, so length never leaks either. */
function secretsMatch(provided: string, configured: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(configured).digest();
  return timingSafeEqual(a, b);
}

interface NormalizedInbound {
  from: string;
  subject: string;
  body: string;
  recipients: string[];
  attachments: Array<{ filename: string; mime_type: string; data: string }>;
  messageId: string;
  inReplyTo: string;
  references: string;
  headers: Record<string, string>;
}

/** Verdict headers a receiving server prepends; the first copy is its own. */
const TRACE_HEADERS = new Set([
  "authentication-results",
  "arc-authentication-results",
  "received-spf",
  "x-spam-tests",
  "x-spam-status",
]);

/**
 * InboundEmailController — Phase 1/2 provider-agnostic inbound-email webhook for the
 * dedicated inbound domain (see .planning/PROSPECTS_ATTRIBUTION_ARCHITECTURE.md).
 *
 * An inbound-parse provider (Postmark / SES / Mailgun / Cloudflare) POSTs a parsed message
 * here. We resolve the recipient address -> restaurant_id (transport-derived attribution) and
 * publish the SAME `email.inbound.received` event the Gmail path uses — now stamped with
 * restaurant_id — so the existing bridge/prospects/responder pipeline handles it unchanged.
 * Runs ALONGSIDE the Gmail ingest (dual-run); nothing here disables the legacy path.
 *
 * Security: gated by a shared secret (`INBOUND_WEBHOOK_SECRET`, sent as `x-inbound-secret`
 * header or `?secret=` query). With no secret configured the endpoint refuses, so it can never
 * act as an open relay.
 */

@Controller("webhooks")
export class InboundEmailController {
  private readonly logger = new Logger(InboundEmailController.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly orchestrator: OrchestratorService,
    private readonly inboundAddress: InboundAddressService,
  ) {}

  @Public()
  @Post("inbound-email")
  @HttpCode(HttpStatus.OK)
  async inbound(
    @Body() body: any,
    @Headers("x-inbound-secret") headerSecret?: string,
    @Query("secret") querySecret?: string,
  ): Promise<{ status: string; restaurant_id?: string | null; test?: true }> {
    const configured = (
      this.configService.get<string>("INBOUND_WEBHOOK_SECRET") || ""
    ).trim();
    // Both refusals are a plain 401: a 200 with a status word told a prober
    // whether a secret was configured at all (AI-13). The log tells them apart.
    if (!configured) {
      this.logger.warn(
        "inbound-email webhook hit but INBOUND_WEBHOOK_SECRET is not set — refusing.",
      );
      throw new UnauthorizedException();
    }
    // The header is the supported form. `?secret=` stays only because the
    // recommended inbound-parse providers (Postmark, Mailgun) cannot attach a
    // custom header to a webhook; it puts the secret in access logs, so using
    // it is logged and the header always wins when both are present.
    const viaQuery = !headerSecret && !!querySecret;
    const provided = (headerSecret || querySecret || "").trim();
    if (!secretsMatch(provided, configured)) {
      this.logger.warn(
        "inbound-email webhook: bad or missing secret — rejected.",
      );
      throw new UnauthorizedException();
    }
    if (viaQuery) {
      this.logger.warn(
        "inbound-email webhook authenticated via ?secret= (lands in access logs); move the provider to the x-inbound-secret header when it can send one.",
      );
    }

    try {
      const norm = this.normalizePayload(body || {});
      if (!norm.from) {
        this.logger.warn(
          "inbound-email webhook: payload had no sender — ignored.",
        );
        return { status: "ignored" };
      }
      const restaurantId = await this.inboundAddress.resolveRestaurantId(
        norm.recipients,
      );

      // The house's own test letter (founder /goal 2026-11-07, the session's
      // call): it proves the address works and is NOT a vendor's letter, so it
      // is marked arrived and kept out of the vendor pipeline. Rejected:
      // publishing it as well — it would only land in triage as noise. A
      // letter whose code matches no open check of this house goes on below.
      if (restaurantId) {
        let isTest: boolean;
        try {
          isTest = await this.inboundAddress.noteTestLetter(
            restaurantId,
            norm.subject,
            norm.from,
          );
        } catch (e: any) {
          this.logger.error(
            `inbound-email: a test letter for ${restaurantId} could not be marked arrived: ${e?.message}`,
          );
          // 503, not 200: the provider retries, rather than the owner being
          // told "not arrived yet" about a letter that did arrive.
          throw new ServiceUnavailableException(
            "The test letter could not be recorded; send it again.",
          );
        }
        if (isTest) {
          this.logger.log(
            `inbound-email: test letter arrived for restaurant=${restaurantId}`,
          );
          return { status: "ok", restaurant_id: restaurantId, test: true };
        }
      }

      // Publish the exact event shape the Gmail path publishes, plus restaurant_id + source.
      await this.orchestrator.publishEvent(
        "email.events",
        "email.inbound.received",
        {
          restaurant_id: restaurantId, // may be null -> the bridge routes it to triage
          from: norm.from,
          subject: norm.subject,
          body: norm.body,
          attachments: norm.attachments,
          message_id_header: norm.messageId,
          gmail_message_id: null,
          gmail_thread_id: null,
          in_reply_to: norm.inReplyTo,
          references: norm.references,
          received_at: new Date().toISOString(),
          headers: norm.headers,
          source: "inbound-domain",
        },
      );

      this.logger.log(
        `inbound-email: from=${norm.from} to=${norm.recipients[0] ?? "?"} restaurant=${restaurantId ?? "TRIAGE"}`,
      );
      return { status: "ok", restaurant_id: restaurantId };
    } catch (e: any) {
      if (e instanceof ServiceUnavailableException) throw e;
      this.logger.error(`inbound-email webhook failed: ${e?.message}`);
      return { status: "error" };
    }
  }

  /**
   * Normalize a Postmark inbound JSON payload OR a generic normalized shape into our internal
   * `email.inbound.received` fields. Kept provider-agnostic so switching providers is a config
   * change, not a code change.
   */
  private normalizePayload(b: any): NormalizedInbound {
    // Null prototype: header names come from the inbound email, so a message
    // with a header literally named `constructor` or `toString` would
    // otherwise make `headerMap[name]` read an inherited function for a header
    // we never received. Reads below (`headerMap["from"]` etc.) then treat
    // that as a present value.
    // Collected in a Map (header names are sender-written; a Map never
    // writes a sender-chosen property name onto an object), then copied onto
    // the null-prototype record the reads below and the event payload use.
    const received = new Map<string, string>();
    // Trace headers keep their FIRST occurrence (onboarding-r110-g1). The
    // receiving server prepends its own verdict (Postmark: Received-SPF,
    // X-Spam-Tests), so a later copy is one the sender wrote, and letting it
    // win would let anyone claim a pass for a forged From.
    // A trace header is also dropped when it appears twice (the receiving
    // server writes one of each, so a second is the sender's and which one is
    // ours is unknown) or below the second Received line (past our own hop).
    const ambiguous = new Set<string>();
    const set = (name: string, value: string) => {
      if (TRACE_HEADERS.has(name)) {
        if (ambiguous.has(name)) return;
        if (received.has(name)) {
          received.delete(name);
          ambiguous.add(name);
          return;
        }
      }
      received.set(name, value);
    };
    // Every From in the Headers array, not the last one (QA round 22, N-1):
    // two From headers become a two-mailbox list that names nobody.
    const fromHeaders: string[] = [];
    if (Array.isArray(b.Headers)) {
      let hops = 0;
      for (const h of b.Headers) {
        if (!h?.Name) continue;
        const name = String(h.Name).toLowerCase();
        if (name === "from") fromHeaders.push(String(h.Value ?? ""));
        if (name === "received") hops++;
        else if (TRACE_HEADERS.has(name) && hops >= 2) continue;
        set(name, String(h.Value ?? ""));
      }
    }
    if (
      b.headers &&
      typeof b.headers === "object" &&
      !Array.isArray(b.headers)
    ) {
      for (const [k, v] of Object.entries(b.headers))
        set(k.toLowerCase(), String(v ?? ""));
    }
    const headerMap: Record<string, string> = Object.assign(
      Object.create(null),
      Object.fromEntries(received),
    );

    const from: string =
      b.FromFull?.Email ||
      b.From ||
      b.from ||
      (fromHeaders.length > 1 ? fromHeaders.join(", ") : headerMap["from"]) ||
      "";
    // RFC 2047 words decoded (QA round 6 N-2) — Postmark's `Subject` arrives
    // decoded, a raw `headers.subject` does not; decoding plain text is a no-op.
    const subject: string = decodeEncodedWords(
      b.Subject ?? b.subject ?? headerMap["subject"] ?? "",
    );
    // [Audit of PR #435 at a229848f3, 2026-09-26: this used to fall back to
    // raw HTML (`b.HtmlBody || b.html`) with no text conversion at all, one
    // flattening step worse than gmail-mime.ts's own bug (see that file's
    // `htmlToText` docstring). A provider that sends no plain-text part
    // (Postmark, SES, Mailgun, Cloudflare all support HTML-only inbound)
    // would push raw markup — no newlines a quoted-thread cut could match —
    // into the same `email.inbound.received` event the Gmail path feeds, so
    // it hits the same downstream Jev egress unprotected. Convert with the
    // SAME function so a message from either ingest path gets the same
    // newline-delimited shape `vendor-tone/tone-scale.ts` `latestPart()`
    // already knows how to cut.]
    const htmlBody: string = b.HtmlBody || b.html || "";
    const body: string =
      b.TextBody ||
      b.text ||
      b.StrippedTextReply ||
      (htmlBody ? htmlToText(htmlBody) : "") ||
      b.body ||
      "";

    // Recipient candidates — the address the vendor emailed is our attribution key.
    const recipients: string[] = [];
    const push = (v: any) => {
      if (typeof v === "string" && v.trim()) recipients.push(v);
    };
    push(b.OriginalRecipient);
    if (Array.isArray(b.ToFull)) for (const t of b.ToFull) push(t?.Email);
    if (Array.isArray(b.to))
      for (const t of b.to) push(typeof t === "string" ? t : t?.email);
    else push(b.to);
    push(b.To);
    push(headerMap["delivered-to"]);
    push(headerMap["x-original-to"]);
    push(headerMap["to"]);

    const rawAtt: any[] = Array.isArray(b.Attachments)
      ? b.Attachments
      : Array.isArray(b.attachments)
        ? b.attachments
        : [];
    const attachments = rawAtt
      .map((a) => ({
        filename: a?.Name || a?.filename || a?.name || "attachment",
        mime_type:
          a?.ContentType ||
          a?.contentType ||
          a?.mime_type ||
          "application/octet-stream",
        data: a?.Content || a?.content || a?.data || "",
      }))
      .filter((a) => a.data);

    // The letter's own Message-ID header first. Postmark's top-level
    // `MessageID` is Postmark's id for the delivery (a bare UUID), not the
    // RFC 5322 id: stored as the letter's id it never matched the same letter
    // through the Gmail door, and a reply could not name it in In-Reply-To.
    // It stays the last resort, so a webhook retry for a letter that carries
    // no Message-ID header still has one key.
    const messageId: string =
      canonicalMessageId(headerMap["message-id"] || b.messageId || b.MessageID) ||
      "";
    const inReplyTo: string = headerMap["in-reply-to"] || b.inReplyTo || "";
    const references: string = headerMap["references"] || b.references || "";

    return {
      from,
      subject,
      body,
      recipients,
      attachments,
      messageId,
      inReplyTo,
      references,
      headers: headerMap,
    };
  }
}
