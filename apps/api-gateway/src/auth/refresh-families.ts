import {
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import * as crypto from "crypto";
import { SESSION_ENDED } from "./session-version";

/**
 * Refresh families (ADR 0406; AC-01 and its red-team note, 2026-12-04).
 *
 * One row of `auth_refresh_families` is one signed-in session. Every pair
 * `generateTokens` signs names its row (`fid`, in both tokens) and the refresh
 * token carries a one-time id (`jti`). The row knows the one id that may be
 * used next (`current_jti`):
 *
 *   - presenting it moves the row on to a new id (rotation);
 *   - presenting the id the row moved past less than
 *     `REFRESH_REUSE_GRACE_SECONDS` ago answers with the current id, without
 *     moving the row: two tabs (or the mobile client's unshared 401 handlers)
 *     racing on one token, not a theft;
 *   - presenting any other id is a reuse: the session is revoked, because two
 *     parties now hold it, and neither can tell the server which one is the
 *     person;
 *   - no amount of refreshing carries a session past `auth_time` +
 *     `SESSION_MAX_AGE_SECONDS`, and no token is signed to outlive that.
 *
 * Until this existed a refresh token was a bare signed JWT: logout could not
 * end it, and every refresh minted a fresh seven-day one while the old one
 * stayed good, so one stolen token kept a session alive with no end.
 */

export const REFRESH_FAMILIES = "auth_refresh_families";

/** NIST SP 800-63B AAL1's re-authentication bound; ADR 0406. */
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
/** How long a just-rotated refresh token still answers (ADR 0406). */
export const REFRESH_REUSE_GRACE_SECONDS = 30;
export const REFRESH_TOKEN_SECONDS = 7 * 24 * 60 * 60;
export const ACCESS_TOKEN_SECONDS = 15 * 60;

const SIGNED_OUT = "This session was signed out. Sign in again.";
const LIMIT_REACHED =
  "This session reached its 30-day limit. Sign in again to keep going.";
const UNAVAILABLE =
  "Could not check your session right now. Nothing was done; try again.";

export interface FamilyBinding {
  familyId: string;
  /** The `jti` the refresh token is signed with. */
  jti: string;
  /** The session's end, in seconds since the epoch. */
  absoluteExpiresAt: number;
}

export type RevokeReason = "logout" | "reuse" | "password" | "expired";

export function sessionEnded(message = SIGNED_OUT): UnauthorizedException {
  return new UnauthorizedException({ message, code: SESSION_ENDED });
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function toSeconds(value: unknown): number {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

/**
 * The lifetimes a pair is signed with, in seconds: the usual 15 minutes and
 * 7 days, never past the session's end. A session already past it mints
 * nothing.
 */
export function tokenLifetimes(absoluteExpiresAt: number): {
  access: number;
  refresh: number;
} {
  const left = absoluteExpiresAt - nowSeconds();
  if (!(left > 0)) throw sessionEnded(LIMIT_REACHED);
  return {
    access: Math.min(ACCESS_TOKEN_SECONDS, left),
    refresh: Math.min(REFRESH_TOKEN_SECONDS, left),
  };
}

/** The `fid` a decoded token names, or null (a token signed before ADR 0406). */
export function familyIdOf(decoded: unknown): string | null {
  const fid = (decoded as { fid?: unknown } | null)?.fid;
  return typeof fid === "string" && fid.length > 0 ? fid : null;
}

export class RefreshFamilies {
  constructor(
    private readonly db: any,
    private readonly logger: Logger,
  ) {}

  /** A new session, from a sign-in or any other first mint. */
  async start(
    userId: string,
    authTime: number | null,
    legacySha256: string | null = null,
  ): Promise<FamilyBinding> {
    const { binding, error } = await this.insert(
      userId,
      authTime,
      legacySha256,
    );
    if (error) {
      this.logger.error(
        `refresh family for ${userId} could not be started: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not start your session. Nothing was done; try again.",
      );
    }
    return binding!;
  }

  /** Use up `presentedJti` and move the session on to a new one. */
  async rotate(
    userId: string,
    familyId: string,
    presentedJti: string,
  ): Promise<FamilyBinding> {
    const now = nowSeconds();
    const next = crypto.randomUUID();
    // Compare-and-set on the id presented: of two requests racing on one
    // token, exactly one moves the row.
    const { data, error } = await this.db
      .from(REFRESH_FAMILIES)
      .update({
        current_jti: next,
        previous_jti: presentedJti,
        rotated_at: iso(now),
        last_used_at: iso(now),
      })
      .eq("family_id", familyId)
      .eq("user_id", userId)
      .eq("current_jti", presentedJti)
      .is("revoked_at", null)
      .gt("absolute_expires_at", iso(now))
      .select("*");
    if (error) throw this.unavailable(`rotate ${familyId}`, error);
    if (Array.isArray(data) && data.length === 1) {
      return this.binding(data[0], next);
    }

    const row = await this.read(userId, familyId);
    await this.refuseEnded(userId, row, now);
    if (
      row.previous_jti === presentedJti &&
      toSeconds(row.rotated_at) > now - REFRESH_REUSE_GRACE_SECONDS
    ) {
      return this.binding(row, row.current_jti);
    }
    await this.revokeReused(userId, familyId);
    throw sessionEnded();
  }

  /**
   * The session's current id, unmoved: a house switch re-signs the pair for
   * another house without ending the refresh token the device holds.
   */
  async current(userId: string, familyId: string): Promise<FamilyBinding> {
    const row = await this.read(userId, familyId);
    await this.refuseEnded(userId, row, nowSeconds());
    return this.binding(row, row.current_jti);
  }

  /**
   * Whether the session is still live: its row exists, is the person's, is
   * not revoked and is inside its 30-day limit. Throws when the row cannot be
   * read, so a caller that refuses on a throw fails closed. The websocket
   * handshake asks this for an access token that names a family, so a
   * logged-out token opens no socket whether or not the Redis blacklist is
   * there (ADR 0406).
   */
  async isLive(userId: string, familyId: string): Promise<boolean> {
    const row = await this.read(userId, familyId);
    return (
      !!row &&
      row.user_id === userId &&
      !row.revoked_at &&
      toSeconds(row.absolute_expires_at) > nowSeconds()
    );
  }

  /**
   * A refresh token signed before ADR 0406 names no family. It is adopted
   * into a new one keyed by its SHA-256, at most once: presenting it again is
   * a reuse, except inside the grace window right after the adoption.
   */
  async adoptLegacy(
    userId: string,
    refreshToken: string,
    authTime: number | null,
  ): Promise<FamilyBinding> {
    const sha = crypto.createHash("sha256").update(refreshToken).digest("hex");
    const seen = await this.readLegacy(sha);
    if (seen) return this.legacySeenAgain(userId, seen);
    const { binding, error } = await this.insert(userId, authTime, sha);
    if (!error) return binding!;
    if (error.code === "23505") {
      // Another request adopted the same token between the read and here.
      const raced = await this.readLegacy(sha);
      if (raced) return this.legacySeenAgain(userId, raced);
    }
    throw this.unavailable(`adopt a legacy refresh token of ${userId}`, error);
  }

  /** Revoke one session (logout). Throws 503 when the write fails. */
  async revoke(
    userId: string,
    familyId: string,
    reason: RevokeReason,
  ): Promise<void> {
    const now = nowSeconds();
    const { error } = await this.db
      .from(REFRESH_FAMILIES)
      .update({ revoked_at: iso(now), revoked_reason: reason })
      .eq("family_id", familyId)
      .eq("user_id", userId)
      .is("revoked_at", null);
    if (error) {
      this.logger.error(
        `refresh family ${familyId} of ${userId} could not be revoked (${reason}): ${error.message}`,
      );
      throw new ServiceUnavailableException(
        "Could not sign this session out right now. Try again.",
      );
    }
  }

  /**
   * Revoke every live session of the person (a password write). Never
   * throws: the session version the same write moved already refuses their
   * tokens (ADR 0225); this keeps the table truthful.
   */
  async revokeAll(userId: string, reason: RevokeReason): Promise<boolean> {
    let error: { message?: string } | null = null;
    try {
      ({ error } = await this.db
        .from(REFRESH_FAMILIES)
        .update({ revoked_at: iso(nowSeconds()), revoked_reason: reason })
        .eq("user_id", userId)
        .is("revoked_at", null));
    } catch (e) {
      error = { message: (e as Error)?.message };
    }
    if (error) {
      this.logger.error(
        `refresh families of ${userId} could not be revoked (${reason}): ${error.message}`,
      );
      return false;
    }
    return true;
  }

  private async insert(
    userId: string,
    authTime: number | null,
    legacySha256: string | null,
  ): Promise<{ binding?: FamilyBinding; error?: any }> {
    const now = nowSeconds();
    const since = authTime ?? now;
    const end = since + SESSION_MAX_AGE_SECONDS;
    // A carried auth_time already past the limit starts nothing.
    if (end <= now) throw sessionEnded(LIMIT_REACHED);
    const row = {
      family_id: crypto.randomUUID(),
      user_id: userId,
      current_jti: crypto.randomUUID(),
      auth_time: iso(since),
      absolute_expires_at: iso(end),
      created_at: iso(now),
      ...(legacySha256 ? { legacy_token_sha256: legacySha256 } : {}),
    };
    const { error } = await this.db.from(REFRESH_FAMILIES).insert(row);
    if (error) return { error };
    return { binding: this.binding(row, row.current_jti) };
  }

  private async read(userId: string, familyId: string): Promise<any> {
    const { data, error } = await this.db
      .from(REFRESH_FAMILIES)
      .select("*")
      .eq("family_id", familyId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw this.unavailable(`read ${familyId}`, error);
    return data ?? null;
  }

  private async readLegacy(sha: string): Promise<any> {
    const { data, error } = await this.db
      .from(REFRESH_FAMILIES)
      .select("*")
      .eq("legacy_token_sha256", sha)
      .maybeSingle();
    if (error) throw this.unavailable("read a legacy refresh token", error);
    return data ?? null;
  }

  private async legacySeenAgain(
    userId: string,
    row: any,
  ): Promise<FamilyBinding> {
    const now = nowSeconds();
    await this.refuseEnded(userId, row, now);
    if (
      row.rotated_at == null &&
      toSeconds(row.created_at) > now - REFRESH_REUSE_GRACE_SECONDS
    ) {
      return this.binding(row, row.current_jti);
    }
    await this.revokeReused(userId, row.family_id);
    throw sessionEnded();
  }

  /** Missing, someone else's, revoked or past its end: signed out. */
  private async refuseEnded(
    userId: string,
    row: any,
    now: number,
  ): Promise<void> {
    if (!row || row.user_id !== userId || row.revoked_at) {
      throw sessionEnded();
    }
    if (!(toSeconds(row.absolute_expires_at) > now)) {
      // Recorded, best effort; the refusal does not depend on it.
      await this.revokeQuietly(userId, row.family_id, "expired");
      throw sessionEnded(LIMIT_REACHED);
    }
  }

  private async revokeReused(userId: string, familyId: string): Promise<void> {
    this.logger.warn(
      `refresh token reuse: session ${familyId} of ${userId} revoked`,
    );
    await this.revokeQuietly(userId, familyId, "reuse");
  }

  private async revokeQuietly(
    userId: string,
    familyId: string,
    reason: RevokeReason,
  ): Promise<void> {
    try {
      await this.revoke(userId, familyId, reason);
    } catch {
      // Logged by `revoke`; the caller refuses either way.
    }
  }

  private binding(row: any, jti: string): FamilyBinding {
    return {
      familyId: row.family_id,
      jti,
      absoluteExpiresAt: toSeconds(row.absolute_expires_at),
    };
  }

  private unavailable(what: string, error: any): ServiceUnavailableException {
    this.logger.error(`refresh family: could not ${what}: ${error?.message}`);
    return new ServiceUnavailableException(UNAVAILABLE);
  }
}
