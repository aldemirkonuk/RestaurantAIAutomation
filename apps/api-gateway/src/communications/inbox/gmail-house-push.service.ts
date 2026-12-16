/**
 * Gmail push for the house inbox (DD-r114-11 / DD-r115-11, mail-r115-7 2/3).
 *
 * The 5-minute poll (house-inbox.cron.ts) stays the floor; push only makes a
 * read happen sooner. Gmail's users.watch publishes {emailAddress, historyId}
 * to a Pub/Sub topic, whose push subscription POSTs it here.
 *
 * What a push may do, in order:
 *  1. GMAIL_HOUSE_PUSH is not "true" (the default): 404, nothing verified or read.
 *  2. The bearer token is not a Google-signed OIDC token for THIS subscription
 *     (GMAIL_HOUSE_PUSH_AUDIENCE + GMAIL_HOUSE_PUSH_SERVICE_ACCOUNT; unset =
 *     refuse): 401.
 *  3. The envelope names no mailbox or no historyId: 200 "malformed".
 *  4. house_inbox_push_seen names no live grant watching that mailbox: 200
 *     "unknown_mailbox". It is never read and never matched loosely.
 *     Neither can succeed later and Pub/Sub resends all but a 2xx, so both are
 *     acknowledged, and logged without their contents.
 *  5. Every named grant has seen this historyId or a newer one: 200
 *     "replay", nothing read.
 *  6. Otherwise each fresh grant is read by the poll's own rules and lease
 *     (HouseInboxService.readPushed), so a push and a poll never read one
 *     mailbox at once. The read runs after the answer; a failure is kept in
 *     words on the watch row.
 */
import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DatabaseService } from "../../database/database.service";
import { GmailPushAuthService } from "../gmail-push-auth.service";
import { HouseInboxService } from "./house-inbox.service";

export const GMAIL_HOUSE_PUSH_FLAG = "GMAIL_HOUSE_PUSH";
export const PUSH_OFF = "Gmail push for house mailboxes is not switched on here, so nothing was read.";
export const PUSH_UNVERIFIED = "The push could not be verified, so nothing was read.";
export const PUSH_NO_MAILBOX = "The push named no mailbox or no history point, so nothing was read.";
export const PUSH_UNKNOWN_MAILBOX = "No house here watches that mailbox, so nothing was read.";
export const PUSH_NOT_RECORDED =
  "The push could not be recorded, so nothing was read now. The 5-minute read still runs.";

export interface HousePushAnswer {
  outcome: "reading" | "replay" | "malformed" | "unknown_mailbox";
  grants: number;
  says: string;
}

type Fresh = { connectionId: string; restaurantId: string };

/**
 * What the mailbox door says about push (mail-r115-7 3/3). `off`: the
 * deployment has push off, and the page makes no claim. Every other state but
 * `on` keeps the 5-minute read as the cadence and says why in words.
 */
export interface HousePushStatus {
  state: "off" | "not_watched" | "on" | "lapsed" | "failing" | "unknown";
  lastPushAt: string | null;
  says: string | null;
}

@Injectable()
export class HouseInboxPushService {
  private readonly logger = new Logger(HouseInboxPushService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly auth: GmailPushAuthService,
    private readonly db: DatabaseService,
    private readonly inbox: HouseInboxService,
  ) {}

  enabled(): boolean {
    return String(this.config.get<string>(GMAIL_HOUSE_PUSH_FLAG) ?? "").trim() === "true";
  }

  /**
   * The weakest watched mailbox of this house speaks: a failing one, then a
   * lapsed one. Only an account still connected to this house counts: a
   * disconnected one's watch says nothing about the mail that is read now.
   */
  async statusFor(restaurantId: string, nowMs = Date.now()): Promise<HousePushStatus> {
    if (!this.enabled()) return { state: "off", lastPushAt: null, says: null };
    const { data, error } = await this.db.client
      .from("house_inbox_watches")
      .select("connection_id, watch_expires_at, last_push_at, push_error, integration_oauth_connections!inner(restaurant_id, revoked_at)")
      .eq("restaurant_id", restaurantId);
    if (error) {
      return {
        state: "unknown",
        lastPushAt: null,
        says: "Whether new letters reach the house as they arrive could not be read. The mailbox is still read every 5 minutes.",
      };
    }
    const rows = ((data ?? []) as Record<string, unknown>[]).filter((r) => {
      const grant = r.integration_oauth_connections as { restaurant_id?: unknown; revoked_at?: unknown } | null | undefined;
      return !!grant && grant.revoked_at === null && grant.restaurant_id === restaurantId;
    });
    if (rows.length === 0) {
      return { state: "not_watched", lastPushAt: null, says: "This mailbox is not watched for new letters yet, so it is read every 5 minutes." };
    }
    const pushes = rows.map((r) => (typeof r.last_push_at === "string" ? r.last_push_at : null)).filter((x): x is string => x !== null);
    const lastPushAt = pushes.length ? pushes.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)) : null;
    const failing = rows.find((r) => typeof r.push_error === "string" && r.push_error.trim());
    if (failing) return { state: "failing", lastPushAt, says: String(failing.push_error) };
    if (rows.some((r) => !(Date.parse(String(r.watch_expires_at ?? "")) > nowMs))) {
      return { state: "lapsed", lastPushAt, says: "The watch on this mailbox has lapsed, so it is read every 5 minutes until the watch is renewed." };
    }
    return { state: "on", lastPushAt, says: null };
  }

  /** The answer for Pub/Sub, and the reads it started (the route never awaits them). */
  async handle(authorization: string | undefined, body: unknown): Promise<{ answer: HousePushAnswer; reads: Promise<void> }> {
    if (!this.enabled()) throw new NotFoundException(PUSH_OFF);
    if (!(await this.auth.verifyHousePushRequest(authorization))) throw new UnauthorizedException(PUSH_UNVERIFIED);
    const named = parseEnvelope(body);
    if (!named) return this.notRead("malformed", PUSH_NO_MAILBOX);
    const { data, error } = await this.db.client.rpc("house_inbox_push_seen", {
      p_account_email: named.email,
      p_history_id: named.historyId,
    });
    if (error) {
      this.logger.error(`house push not recorded: ${error.message}`);
      throw new ServiceUnavailableException(PUSH_NOT_RECORDED);
    }
    const rows = ((data ?? []) as Record<string, unknown>[]).filter(
      (r) => typeof r.connection_id === "string" && typeof r.restaurant_id === "string",
    );
    if (rows.length === 0) return this.notRead("unknown_mailbox", PUSH_UNKNOWN_MAILBOX);
    const fresh: Fresh[] = rows
      .filter((r) => r.fresh === true)
      .map((r) => ({ connectionId: String(r.connection_id), restaurantId: String(r.restaurant_id) }));
    if (fresh.length === 0) {
      return { answer: { outcome: "replay", grants: 0, says: "This push was seen before, so nothing was read again." }, reads: Promise.resolve() };
    }
    return {
      answer: {
        outcome: "reading",
        grants: fresh.length,
        says: `Reading ${fresh.length === 1 ? "the mailbox" : `${fresh.length} grants on the mailbox`} now.`,
      },
      reads: this.readAll(fresh),
    };
  }

  private notRead(outcome: "malformed" | "unknown_mailbox", says: string) {
    this.logger.warn(`house push acknowledged, not read: ${outcome}`);
    return { answer: { outcome, grants: 0, says }, reads: Promise.resolve() };
  }

  private async readAll(fresh: Fresh[]): Promise<void> {
    for (const f of fresh) {
      let error: string | null = null;
      try {
        const outcomes = await this.inbox.readPushed(f.connectionId, f.restaurantId);
        const bad = outcomes.find((o) => o.outcome === "error" || o.outcome === "house_revoked");
        if (outcomes.length === 0) error = "The pushed grant is no longer a live reading grant of this house, so it was not read.";
        else if (bad) error = bad.says;
      } catch (err) {
        error = `The pushed read failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      await this.recordError(f.connectionId, error);
    }
  }

  async recordError(connectionId: string, says: string | null): Promise<void> {
    const { error } = await this.db.client
      .from("house_inbox_watches")
      .update({ push_error: says, updated_at: new Date().toISOString() })
      .eq("connection_id", connectionId);
    if (error) this.logger.error(`house push: could not keep the read's outcome for ${connectionId}: ${error.message}`);
  }
}

/** The Pub/Sub envelope: message.data is base64 JSON {emailAddress, historyId}. Null when it names neither. */
export function parseEnvelope(body: unknown): { email: string; historyId: string } | null {
  const data = (body as { message?: { data?: unknown } } | null)?.message?.data;
  if (typeof data !== "string" || !data || data.length > 4096) return null;
  let decoded: { emailAddress?: unknown; historyId?: unknown };
  try {
    decoded = JSON.parse(Buffer.from(data, "base64").toString("utf-8"));
  } catch {
    return null;
  }
  const email = typeof decoded?.emailAddress === "string" ? decoded.emailAddress.trim().toLowerCase() : "";
  const historyId = String(decoded?.historyId ?? "");
  if (!email || email.length > 320 || email.indexOf("@") < 1 || !/^\d{1,18}$/.test(historyId)) {
    return null;
  }
  return { email, historyId };
}
