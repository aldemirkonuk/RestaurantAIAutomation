import { createHmac } from "crypto";
import type { Logger } from "@nestjs/common";

/**
 * One structured line per refused sign-in or refresh (F-05).
 *
 * Until now a failed sign-in left no line at all (only the plaintext email of
 * every ATTEMPT, from the controller), so slow guessing at one account was
 * invisible. This line names the route, why it was refused, where from, and a
 * fingerprint of the email. It never carries the email, the password, a token,
 * or any part of a request body.
 *
 * The fingerprint is an HMAC under a server secret, truncated: stable enough
 * to see "forty misses on one account" in the log search, and not reversible
 * to an address by anyone holding only the logs (a bare sha256 of an email is
 * reversible against a list of known emails).
 */
export type AuthFailureRoute = "login" | "refresh" | "reset-password";

export interface AuthFailure {
  route: AuthFailureRoute;
  reason: string;
  ip?: string | null;
  /** Raw email; fingerprinted here and never logged as given. */
  email?: unknown;
}

export function emailFingerprint(email: unknown, secret: string): string | null {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  if (!e) return null;
  return createHmac("sha256", secret).update(e).digest("hex").slice(0, 16);
}

export function logAuthFailure(
  logger: Pick<Logger, "warn">,
  failure: AuthFailure,
  secret: string,
): void {
  logger.warn(
    JSON.stringify({
      event: "auth_failed",
      route: failure.route,
      reason: failure.reason,
      ip: failure.ip ?? null,
      emailFp: emailFingerprint(failure.email, secret),
    }),
  );
}
