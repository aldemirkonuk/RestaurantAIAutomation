/**
 * Per-account progressive backoff on password sign-in (AC-02, P-04, F-05).
 *
 * WHY NOT A LOCKOUT. The red team's verdict on all three findings is binding:
 * a hard lock after N failures hands any stranger a way to lock a known
 * manager's email out of their own restaurant, indefinitely, with a script. So
 * nothing here ever locks. After a few free misses each further miss makes the
 * NEXT attempt wait a little longer, doubling up to a short cap, and the clock
 * only ever runs for that cap: the owner is delayed by at most a minute at a
 * time, while a guesser is held to about one try a minute per account from the
 * tenth miss on (roughly 1,400 a day, against unbounded).
 *
 * Keyed on the NORMALISED email (trimmed, lower-cased), for unknown emails
 * exactly as for known ones, so the wait is not itself an enumeration oracle.
 * A wait is refused BEFORE the password is checked: a guess made during a wait
 * is never evaluated, which is what makes the wait a limit and not a courtesy.
 * Refused attempts do not extend the wait, so hammering a blocked account does
 * not push the owner further out.
 *
 * LIMITS, stated rather than discovered later: the state is in this process's
 * memory. A restart forgets it, and a second replica would count separately
 * (the audit measured one replica on 2026-12). The per-IP limiter in
 * common/rate-limit has the same property. A shared store is the follow-up.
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
  /** Upper bound on remembered accounts. */
  maxKeys?: number;
  now?: () => number;
}

interface Entry {
  failures: number;
  lastFailureAt: number;
  blockedUntil: number;
}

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

  /** The account key for an email, or null when it is not a usable string. */
  static key(email: unknown): string | null {
    if (typeof email !== "string") return null;
    const k = email.trim().toLowerCase();
    return k && k.length <= 320 ? k : null;
  }

  /** Seconds the caller must still wait for this account; 0 means go ahead. */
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
