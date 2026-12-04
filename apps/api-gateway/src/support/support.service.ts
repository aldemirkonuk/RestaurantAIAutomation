import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DatabaseService } from "../database/database.service";
import { GmailService } from "../communications/gmail.service";
import type { SetupQuestionDto } from "./setup-question.dto";

/** Who asks: the session's own claims, never the body's. */
export interface Asker {
  userId: string;
  email: string;
  emailVerified: boolean;
  role?: string | null;
  restaurantId?: string | null;
}

/** Three questions an hour per person (r111 onboarding-g4). */
export const SETUP_QUESTION_LIMIT = { count: 3, windowMs: 60 * 60 * 1000 } as const;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );

/**
 * "Stuck? Ask a person" (r111 onboarding-g4): a setup question is mailed to a
 * human at SUPPORT_INBOX through the existing transport, with where the person
 * is in setup. With no inbox configured the route answers 404, which the web
 * reads as "hide the line".
 *
 * The limit is held in this process. A second gateway instance has its own
 * window, so the bound is 3 an hour per instance; it exists to stop a stuck
 * loop or a bored hand, not an attacker with a valid account (the JWT already
 * names who they are).
 */
@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);
  private readonly asked = new Map<string, number[]>();
  /** The clock the limit reads; a spec moves it. */
  now: () => number = () => Date.now();

  constructor(
    private readonly config: ConfigService,
    private readonly gmail: GmailService,
    private readonly db: DatabaseService,
  ) {}

  /** The configured inbox, or null when there is none to write to. */
  inbox(): string | null {
    const raw = (this.config.get<string>("SUPPORT_INBOX") ?? "").trim();
    return /^[^\s@]+@[^\s@]+$/.test(raw) ? raw : null;
  }

  /**
   * Whether a setup question can reach a person. The probe answers this as a
   * plain yes or no (200), not a 404: the line is absent wherever no inbox is
   * set, and a 404 on every onboarding page load is a console error a new
   * owner's browser logs for nothing (merge train B3 walk, 2026-12-04).
   */
  isAvailable(): boolean {
    return this.inbox() !== null;
  }

  async ask(asker: Asker, dto: SetupQuestionDto): Promise<{ sentTo: string }> {
    const inbox = this.inbox();
    if (!inbox) throw new NotFoundException();
    const text = dto.text.trim();
    if (!text) {
      throw new UnprocessableEntityException({
        reason: "empty",
        message: "Write your question first.",
      });
    }

    const t = this.now();
    const recent = (this.asked.get(asker.userId) ?? []).filter(
      (at) => t - at < SETUP_QUESTION_LIMIT.windowMs,
    );
    if (recent.length >= SETUP_QUESTION_LIMIT.count) {
      throw new HttpException(
        {
          reason: "too_many",
          message:
            "You have asked three times this hour. We have your questions and write back soon.",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(t);
    this.asked.set(asker.userId, recent);

    const flags = await this.readSetupFlags(asker.userId, asker.restaurantId ?? null);
    const lines = [
      `Step: ${dto.step}`,
      `House: ${asker.restaurantId || "none yet"}`,
      `Person: ${asker.userId} (${asker.role || "no role"})`,
      `Email: ${asker.email} (${asker.emailVerified ? "verified" : "not verified"})`,
      `Setup: ${flags}`,
      "",
      text,
    ];
    // The hour is held while the send is under way (so a burst cannot slip
    // past the count) and given back when the mail did not leave: a question
    // that never reached the inbox must not use up one of the three.
    const giveBack = () => {
      const kept = this.asked.get(asker.userId) ?? [];
      const at = kept.lastIndexOf(t);
      if (at >= 0) kept.splice(at, 1);
      this.asked.set(asker.userId, kept);
    };
    let result: { success?: boolean; error?: string } | undefined;
    try {
      result = await this.gmail.sendEmail({
        to: [inbox],
        subject: `Setup question (${dto.step})`,
        text: lines.join("\n"),
        html: `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(lines.join("\n"))}</pre>`,
        replyTo: asker.email,
      });
    } catch (e) {
      giveBack();
      throw e;
    }
    if (!result?.success) {
      giveBack();
      this.logger.error(
        `[setup-question] not sent for user ${asker.userId}: ${result?.error ?? "unknown"}`,
      );
      throw new ServiceUnavailableException({
        reason: "not_sent",
        message: "Your question did not leave. Try Send again.",
      });
    }
    return { sentTo: asker.email };
  }

  /** The person's setup ticks, in one line. A failed read says so; it never blocks the question. */
  private async readSetupFlags(userId: string, houseId: string | null): Promise<string> {
    if (!houseId) return "no house yet";
    try {
      const { data, error } = await this.db.supabase
        .from("user_onboarding_progress")
        .select("*")
        .eq("user_id", userId)
        .eq("restaurant_id", houseId)
        .limit(1)
        .maybeSingle();
      if (error) return "not read";
      if (!data) return "no progress row";
      const ticks = Object.entries(data as Record<string, unknown>)
        .filter(([, v]) => typeof v === "boolean")
        .map(([k, v]) => `${k}=${v ? "yes" : "no"}`);
      return ticks.length ? ticks.join(", ") : "no ticks";
    } catch {
      return "not read";
    }
  }
}
