/**
 * The daily watch for a pushed house mailbox (DD-r115-11, mail-r115-7 2b/3).
 *
 * Gmail's users.watch lapses after 7 days. Once a day this registers or renews
 * the watch of each live reading grant whose watch is missing or lapses within
 * 48 h. It does this only for houses whose reading switch is on, only when
 * GMAIL_HOUSE_PUSH=true, and only when GMAIL_HOUSE_PUSH_TOPIC names the
 * founder-made topic. It uses the token the person already granted
 * (gmail.readonly covers users.getProfile and users.watch), so it asks for no
 * new scope. A read grant stores no mailbox address, and a push names only
 * that, so the address users.getProfile gives is kept, lower-cased, on the
 * watch row. A failed watch is said in words. The 5-minute read still runs.
 */
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron } from "@nestjs/schedule";
import { DatabaseService } from "../../database/database.service";
import { IntegrationsOauthService } from "../../integrations/integrations-oauth.service";
import { HouseInboxPushService, PUSH_OFF } from "./gmail-house-push.service";
import { GMAIL_READ_ALL_INTEGRATION_ID, GMAIL_READ_INTEGRATION_ID, READING_INTEGRATION_IDS } from "./house-inbox-flag";
import { HouseInboxService } from "./house-inbox.service";

/** Renew a watch this long before Gmail lets it lapse (Gmail: 7 days). */
export const WATCH_RENEW_BEFORE_MS = 48 * 3600_000;
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_TIMEOUT_MS = 20_000;

export interface WatchRenewRun {
  skipped: string | null;
  renewed: number;
  failed: { connectionId: string; says: string }[];
}

@Injectable()
export class HouseInboxWatchService {
  private readonly logger = new Logger(HouseInboxWatchService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly db: DatabaseService,
    private readonly inbox: HouseInboxService,
    private readonly oauth: IntegrationsOauthService,
    private readonly push: HouseInboxPushService,
  ) {}

  /** Daily: register or renew the watch of each read grant whose house reads, before it lapses. */
  @Cron("23 4 * * *", { name: "house-inbox-watch-renew" })
  async renewDaily(): Promise<void> {
    try {
      const run = await this.renewWatches();
      if (run.skipped) return;
      for (const f of run.failed) this.logger.error(`house watch ${f.connectionId}: ${f.says}`);
    } catch (err) {
      this.logger.error(`house watch renewal failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async renewWatches(nowMs = Date.now()): Promise<WatchRenewRun> {
    const topic = String(this.config.get<string>("GMAIL_HOUSE_PUSH_TOPIC") ?? "").trim();
    if (!this.push.enabled()) return { skipped: PUSH_OFF, renewed: 0, failed: [] };
    if (!/^projects\/[^/]+\/topics\/[^/]+$/.test(topic)) {
      return { skipped: "GMAIL_HOUSE_PUSH_TOPIC names no Pub/Sub topic, so no watch was made.", renewed: 0, failed: [] };
    }
    const { data, error } = await this.db.client
      .from("integration_oauth_connections")
      .select("id, user_id, restaurant_id, integration_id")
      .in("integration_id", [...READING_INTEGRATION_IDS])
      .is("revoked_at", null);
    if (error) throw new Error(`the reading grants could not be read (${error.message})`);
    const grants = ((data ?? []) as Record<string, unknown>[]).filter((g) => typeof g.restaurant_id === "string");
    const { data: watchData, error: watchError } = await this.db.client
      .from("house_inbox_watches")
      .select("connection_id, watch_expires_at")
      .in("connection_id", grants.map((g) => String(g.id)));
    if (watchError) throw new Error(`the watches could not be read (${watchError.message})`);
    const lapses = new Map<string, number>();
    for (const w of (watchData ?? []) as Record<string, unknown>[]) {
      lapses.set(String(w.connection_id), Date.parse(String(w.watch_expires_at ?? "")));
    }
    const run: WatchRenewRun = { skipped: null, renewed: 0, failed: [] };
    for (const g of grants) {
      const id = String(g.id);
      const house = String(g.restaurant_id);
      const lapse = lapses.get(id);
      if (lapse !== undefined && Number.isFinite(lapse) && lapse - nowMs > WATCH_RENEW_BEFORE_MS) continue;
      if (!(await this.inbox.isEnabled(house))) continue;
      try {
        const integration = g.integration_id === GMAIL_READ_ALL_INTEGRATION_ID ? GMAIL_READ_ALL_INTEGRATION_ID : GMAIL_READ_INTEGRATION_ID;
        const token = await this.oauth.getAccessToken(String(g.user_id), house, integration);
        const profile = await gmailCall<{ emailAddress?: string }>(token, "GET", "/profile");
        const email = String(profile.emailAddress ?? "").trim().toLowerCase();
        if (!email.includes("@")) throw new Error("Gmail gave no address for this mailbox");
        const watch = await gmailCall<{ historyId?: string; expiration?: string }>(token, "POST", "/watch", {
          topicName: topic,
          labelIds: ["INBOX"],
          labelFilterBehavior: "include",
        });
        const expires = Number(watch.expiration);
        const { error: upsertError } = await this.db.client.from("house_inbox_watches").upsert(
          {
            connection_id: id,
            restaurant_id: house,
            account_email: email,
            watch_history_id: /^\d{1,18}$/.test(String(watch.historyId ?? "")) ? String(watch.historyId) : null,
            watch_expires_at: Number.isFinite(expires) ? new Date(expires).toISOString() : null,
            push_error: null,
            updated_at: new Date(nowMs).toISOString(),
          },
          { onConflict: "connection_id" },
        );
        if (upsertError) throw new Error(`the watch was made but could not be kept (${upsertError.message})`);
        run.renewed++;
      } catch (err) {
        const says = `The mailbox could not be watched: ${err instanceof Error ? err.message : String(err)}. The 5-minute read still runs.`;
        run.failed.push({ connectionId: id, says });
        if (lapse !== undefined) await this.push.recordError(id, says);
      }
    }
    return run;
  }
}

async function gmailCall<T>(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${GMAIL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Gmail answered ${res.status} to ${path}`);
  return (await res.json()) as T;
}
