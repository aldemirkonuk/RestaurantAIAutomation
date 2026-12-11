# 0406 — A refresh token is good once, and a session ends

- **Status:** Proposed (the session's call under the 2026-11-07 /goal; founder to lock)
- **Date:** 2026-12-04
- **Decider:** Aldemir (founder) — decisions are locked by the founder, never by an agent
- **Keywords:** refresh token, rotation, reuse detection, refresh family, jti, logout, absolute session lifetime, auth_time, websocket blacklist, AC-01
- **Links:** [[0225-a-password-change-ends-every-other-session-by-a-session-version]], [[0229-a-passkey-or-an-emailed-code-signs-you-in-and-a-recent-sign-in-guards-enrolment]], [[0164-sessions-follow-membership-and-several-houses-choose]] (membership on refresh), migration `a_refresh_token_belongs_to_one_session`, security audit AC-01 and its red-team verification (2026-12-04, sec-audit lane `access-control`)

## Context

At `origin/main` c459b0a12 a refresh token was a bare signed JWT. `refreshAccessToken`
(`apps/api-gateway/src/auth/auth.service.ts:724-733`) checked its signature, the session
version (ADR 0225) and the lapse rule, and nothing else; `logout` (`:817-828`) blacklisted
only the access token, in Redis, which no-ops when `REDIS_URL` is unset
(`common/cache/cache.service.ts:73-80`). Every refresh minted a fresh seven-day refresh
token (`:797-803`, signed at `:1309-1312`) while the old one stayed good, and although
`auth_time` was carried forward (`:802`) nothing compared its age. So one stolen refresh
token — localStorage on web (`apps/web/src/contexts/AuthContext.tsx:317`) — kept a session
alive with no end, through the victim's logout, until a password change. The red team
added a second hole: `WebsocketGateway.handleConnection`
(`websocket/websocket.gateway.ts:246-345`) never consulted the blacklist, so a logged-out
access token still opened a socket for the rest of its 15 minutes.

The red team's fix critique is binding here: a DB-backed refresh family with rotation and
reuse detection; an absolute lifetime keyed on `auth_time`; logout revokes the family, not
a session-version bump (that signs out every device); and do **not** make the Redis
blacklist fail-closed (a Redis outage would become a fleet-wide sign-out).

## Options considered

Each fork, with the rejected branches.

**F1 — Where revocation state lives.**
1. *Redis blacklist made fail-closed, extended to refresh tokens.* Rejected by the red team:
   turns a Redis outage into everyone signed out; and with `REDIS_URL` unset it is nothing.
2. *Bump `users.session_version` on logout.* Rejected: ends every device of the person.
3. **A table, one row per session (`auth_refresh_families`).** Chosen. Postgres is already
   the source of truth for `session_version`; the row is the session.

**F2 — Row shape.**
1. *One row per issued refresh token* (parent links; reuse = presenting a used row). Grows by
   one row per device per 15 minutes; the race needs a sibling-fork rule. Rejected.
2. **One row per session with `current_jti`, `previous_jti`, `rotated_at`.** Chosen: fixed
   size, and the race rule is one comparison.

**F3 — Atomicity: SQL function vs TypeScript compare-and-set.**
1. *`plpgsql` RPC with `FOR UPDATE`.* Atomic, but every gateway spec stub (`team/testing/supabase-stub.ts`,
   the passkey harness, a dozen hand-rolled fixtures) has no `rpc`, and the semantics would
   live in SQL that CI never executes (`supabase/tests` is not run). Rejected.
2. **A compare-and-set `UPDATE ... WHERE current_jti = presented AND revoked_at IS NULL AND
   absolute_expires_at > now`.** Chosen: exactly one of two racing requests moves the row;
   the loser re-reads and takes the grace or reuse branch. The residual race (three
   rotations inside one read) reads as reuse — fails closed.

**F4 — Two tabs / two requests racing on one token.** The web client dedupes only within a
tab (`apps/web/src/lib/sessionRefresh.ts`); `services/api/client.ts` has its own refresh;
mobile's 401 handler is not deduped (`apps/mobile/src/api/client.ts:97`).
1. *No grace* — the loser of every race signs the person out. Rejected.
2. *Grace that rotates again* — the first tab's fresh token becomes stale; with shared
   localStorage a 50% chance of a later false reuse. Rejected.
3. **Grace that answers with the current id, unmoved, for 30 s after a rotation.** Chosen:
   both racers converge on one id. Cost: a thief presenting the just-used token inside those
   30 s gets the current id too — and the next refresh by either party then trips reuse.

**F5 — Absolute lifetime.**
1. *None* (status quo). Rejected by the brief.
2. *7 days, re-sign-in weekly.* Too hard on restaurant tablets for no stated threat model.
3. **30 days from `auth_time`** (NIST SP 800-63B AAL1 re-authentication bound). Chosen, stored
   on the row (`absolute_expires_at`) so the cap does not depend on a claim, and no token is
   signed with an `exp` past it. `SESSION_MAX_AGE_SECONDS` in `auth/refresh-families.ts`
   is the one knob.

**F6 — Refresh tokens already in the wild (no `fid`/`jti`).**
1. *Refuse them* — everyone signed out within 15 minutes of deploy, mid-service. Rejected.
2. *Adopt each presentation into a new family* — a stolen legacy token spawns families
   (each living 30 days) for the rest of its 7-day life. Rejected.
3. **Adopt once, keyed by the token's SHA-256 (unique index); a second presentation outside
   the grace window is reuse.** Chosen. The hole closes by itself 7 days after deploy, when
   the last legacy token expires; then `legacy_token_sha256` is droppable.

**F7 — House switch.** It mints a new pair from a 15-minute access token.
1. *New family per switch* — forks a second live session out of an access token. Rejected.
2. *Rotate on switch* — the device's held refresh token becomes `previous`, a later false reuse.
3. **Re-sign with the session's current id, unmoved.** Chosen.

## Decision

Every pair `generateTokens` signs belongs to one row of `auth_refresh_families`: both tokens
carry `fid`, the refresh token a one-use `jti`. Refresh rotates by compare-and-set; an id the
row moved past more than 30 s ago revokes the session (`reuse`); a session never outlives
`auth_time` + 30 days; logout revokes the row its access token names; a password write
revokes every row of the person (the session version already refuses their tokens — this
keeps the table truthful); a pre-0406 refresh token is adopted once. The websocket handshake
refuses an access token whose `fid` row is revoked, past its limit, missing or unreadable
(`RefreshFamilies.isLive`) -- Postgres is the source of truth there, so this holds with no
Redis -- and also checks the logout blacklist exactly as `JwtAuthGuard` does, refusing when
that check throws. The Redis blacklist stays as it is: fail-open when unconfigured, by the red
team's ruling.

## Consequences

- Logout means it, per device; a stolen refresh token dies at the victim's next refresh
  (reuse) or logout, and no chain outlives 30 days.
- **At deploy:** a session whose sign-in (`auth_time`) is more than 30 days old is signed out
  at its next refresh. That is the cap working, but people will see it once.
- Every sign-in now writes one row; if the table is missing (code deployed before the
  migration) every sign-in answers 503. The migration must apply first.
- A refresh write that fails is a 503 and uses nothing up. A response lost *after* the row
  moved, retried more than 30 s later, reads as reuse and signs that device out.
- **The limit that remains (Redis-less deployments).** With `REDIS_URL` unset or Redis down,
  the blacklist holds nothing, so after logout the *access* token keeps answering **HTTP**
  requests for the rest of its 15 minutes (`JwtAuthGuard` reads only the blacklist), and a
  socket opened with a pre-0406 access token (no `fid`) is not refused. A socket opened with
  any token signed since 0406 is refused from the family row either way, and the refresh
  token is dead at once. Checking the family row on every HTTP request would close the first
  gap at one Postgres read per request; not done here (scope, and the cost wants a decision).
  The second gap closes by itself 15 minutes after deploy, when the last pre-0406 access
  token expires.
- **Not covered:** mobile logout is best-effort with a possibly expired access token
  (`apps/mobile/src/state/session.ts:330`), so it may not reach the server — clients should
  send the refresh token to a logout route (client work, not in this lane). Other
  access-token minters (`createFirstHouse`, `verifyEmail`) still start a new row instead of
  continuing the caller's, leaving the old row live until it is used or expires. Rows are
  never pruned; a sweep of rows past `absolute_expires_at` is owed. The dead
  `apps/web/src/stores/authStore.ts:207` `refreshAccessToken` keeps the OLD refresh token
  after a refresh and would now sign the person out — it has no callers today.
- Revisit if: reuse revocations appear in logs for people who were not attacked (the grace
  window is too short for a real client), or the founder wants a different cap.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-04 | — | Created (sec-audit lane gw-sessions, branch `fix/sec-refresh-token-families`, unpushed) |
| 2026-12-11 | — | Rebased on main; migration renumbered to `20290601140000`; the websocket handshake now reads the family row (Postgres), closing the audit note that its revocation check failed open without Redis; the limit that remains on HTTP is stated above. ADR-0164 and ADR-0229 CLAIMS rows re-pinned to the changed `refreshAccessToken`/`switchRestaurant` text, invariants unchanged. |
