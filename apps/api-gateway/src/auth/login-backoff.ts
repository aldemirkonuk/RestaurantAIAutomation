import { bucketAddress } from "../common/rate-limit/client-address";
import { accountDigest, foldAccount } from "../common/rate-limit/sign-in-device";

/**
 * Progressive backoff on password sign-in, per ACCOUNT AND SOURCE (AC-02, P-04).
 *
 * WHAT HOLDS, exactly:
 *
 *  1. A run of wrong passwords for one account from one source is slowed:
 *     after `freeFailures` misses each further miss makes that source's NEXT
 *     attempt for that account wait `baseSeconds`, doubling, never more than
 *     `capSeconds`. An attempt made during the wait is refused BEFORE the
 *     password is looked at, so a guess sent during a wait is never evaluated.
 *     A refused attempt does not extend the wait.
 *  2. Nothing anyone does from one source puts a wait on another source. A
 *     source is the known-device id when the attempt carries a valid
 *     sign-in-device token (rate-limit/sign-in-device.ts), else the client
 *     address (IPv6 as its /64, `bucketAddress`). So a stranger guessing at a
 *     manager's email, at any pace, never makes the manager's own sign-in
 *     wait: the manager's device token, or their own address, has its own
 *     state. The first draft (PR #2975, 2026-12-04) keyed the wait on the
 *     account alone; one bad guess a minute then held the account on 429 for
 *     everyone, the owner's correct password included.
 *  3. The state for a source clears on that source's first correct password,
 *     and is forgotten after `forgetAfterMs` without a miss.
 *  4. An unknown email is treated exactly like a known one, so the wait does
 *     not say whether an account exists.
 *
 * WHAT DOES NOT HOLD, stated rather than discovered later:
 *
 *  - A guesser who changes source on every try (a fresh address each time)
 *    is not slowed by this; each source has `freeFailures` misses before any
 *    wait. What bounds that guesser is the per-account bucket on /auth/login
 *    (rate-limit.guard.ts `accountField`: 10 a minute for every attempt
 *    without a known-device token, shared) and the per-peer bucket
 *    (client-address.ts). This file slows the one-source guesser below that
 *    bucket; it does not replace it.
 *  - An owner with no device token who shares one address with a guesser
 *    (one office NAT) shares that guesser's wait, at most `capSeconds` at a
 *    time. Signing in once from that device gives it a token and its own state.
 *  - The state is in this process's memory: a restart forgets it and a second
 *    replica counts separately. The rate limiters in common/rate-limit have
 *    the same property. A shared store is the follow-up.
 *
 * WHY NOT "check the password during a wait, and let a correct one in": the
 * wait would then refuse only wrong passwords, which tells the guesser exactly
 * as much as a 401 does, at whatever rate the limiters allow; the wait would
 * slow nobody. Keying on the source is what lets the owner in without
 * handing the guesser a free answer.
 */
export interface LoginBackoffOptions {
  /** Misses allowed with no wait at all. */
  freeFailures?: number;
  /** The wait after the first miss past the free ones, in seconds. */
  baseSeconds?: number;
  /** The longest any wait ever gets, in seconds. */
  capSeconds?: number;
  /** A run of misses is forgotten after this long without one. */
  forgetAfterMs?: number;
  /** Upper bound on remembered (account, source) pairs. */
  maxKeys?: number;
  now?: () => number;
}

/** Where an attempt came from, as far as the backoff is concerned. */
export interface LoginSource {
  /** A device id from a valid sign-in-device token for this account. */
  deviceId?: string | null;
  /** The client address (`clientAddress(req)`). */
  ip?: string | null;
}

interface Entry {
  failures: number;
  lastFailureAt: number;
  blockedUntil: number;
}

/** No address is longer than an email may be (RFC 5321). */
const MAX_EMAIL = 320;

export class LoginBackoff {
  private readonly entries = new Map<string, Entry>();
  private readonly freeFailures: number;
  private readonly baseSeconds: number;
  private readonly capSeconds: number;
  private readonly forgetAfterMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(opts: LoginBackoffOptions = {}) {
    this.freeFailures = opts.freeFailures ?? 4;
    this.baseSeconds = opts.baseSeconds ?? 2;
    this.capSeconds = opts.capSeconds ?? 60;
    this.forgetAfterMs = opts.forgetAfterMs ?? 15 * 60 * 1000;
    this.maxKeys = opts.maxKeys ?? 10_000;
    this.now = opts.now ?? Date.now;
  }

  /**
   * The key for one (account, source) pair, or null when the email is not a
   * usable string. The account is folded the way the rate limiter folds it
   * (NFKC, zero-width stripped, trimmed, lower-cased) and kept only as a
   * digest, so no typed email sits in this map.
   */
  static key(email: unknown, source: LoginSource = {}): string | null {
    if (typeof email !== "string") return null;
    const folded = foldAccount(email);
    if (!folded || folded.length > MAX_EMAIL) return null;
    const from = source.deviceId
      ? `device:${source.deviceId}`
      : `addr:${bucketAddress(source.ip ?? null) ?? "unknown"}`;
    return `${accountDigest(folded)}|${from}`;
  }

  /** Seconds this pair must still wait; 0 means go ahead. */
  retryAfterSeconds(key: string): number {
    const e = this.entries.get(key);
    if (!e) return 0;
    const left = e.blockedUntil - this.now();
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }

  recordFailure(key: string): void {
    const now = this.now();
    const prior = this.entries.get(key);
    const failures =
      prior && now - prior.lastFailureAt <= this.forgetAfterMs
        ? prior.failures + 1
        : 1;
    const over = failures - this.freeFailures;
    const waitSeconds =
      over > 0 ? Math.min(this.capSeconds, this.baseSeconds * 2 ** (over - 1)) : 0;
    // Re-insert so Map order is least-recently-failed first.
    this.entries.delete(key);
    this.entries.set(key, {
      failures,
      lastFailureAt: now,
      blockedUntil: waitSeconds > 0 ? now + waitSeconds * 1000 : 0,
    });
    this.trim(now);
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  private trim(now: number): void {
    if (this.entries.size <= this.maxKeys) return;
    for (const [k, e] of this.entries) {
      if (now - e.lastFailureAt > this.forgetAfterMs) this.entries.delete(k);
    }
    while (this.entries.size > this.maxKeys) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
