---
type: audit-register
division: intelligence
department: security
status: open
updated: 2026-12-04
audited-commit: c459b0a12
---

# Security audit 2026-12-04: findings register

Seven audit lanes, each followed by an independent red-team pass, at `c459b0a12` (production reported the same commit on `/api/v1/health/ready`). This register lists only what survived the red team; severities are the red team's final ratings, not the auditors' first ones. The raw lane reports and the red-team notes live outside the repo at `/Users/aldemirkonuk/Projects/p4-scratch/sec-audit/out/<lane>.md` and `<lane>.verify.md`, with the machine summary in `_summary.json` beside them.

**Context that moves several ratings:** the GitHub repository is PUBLIC (`gh repo view` reports `PUBLIC`; an anonymous fetch of the repo returns 200). Route names, DTOs and guards are already public, so reconnaissance findings are worth less, and anything in git history is already published.

**This file contains no secret values.** For leaked credentials it names the file path and commit only.

**How to read the columns.** *Fix lane* is the lane or branch that owns the change (`web-headers`, `gw-perimeter`, `gw-auth-small`, `gw-sessions`, `orchestrator`, `db-grants`, `supply-chain`) or `founder action` when the step is a dashboard change or a decision. *Local state* names the draft fix PR that carries the change, read from that PR's title, body and file list on 2026-12-11: #2952 perimeter (`gw-perimeter`), #2953 web headers (`web-headers`), #2975 sign-in (`gw-auth-small`), #2976 sessions (`gw-sessions`), #2977 orchestrator (`orchestrator`), #2978 database grants (`db-grants`), #2979 CI and supply chain (`supply-chain`). A PR number means the PR diff carries a change for that finding; it was not re-proved here and no PR is merged. "Open (no PR)" means none of the seven PRs touches it. Nothing here is fixed on `main` until its lane merges.

**Out of scope:** the three `techdebt-*` audit lanes (debt-register truth, not vulnerabilities) belong to the `techdebt-register` lane and are not repeated here.

## Counts

| Lane | Findings listed | Refuted | Highest final severity |
|---|---|---|---|
| supply-chain-secrets | 10 + 1 missed (NEW-01) | 0 | critical (SC-01) |
| access-control | 15 | 0 | medium |
| ai-surface | 15 (+4 missed) | 1 (AI-14) | low (M-1 medium) |
| perimeter | 15 | 0 | medium |
| browser-client | 15 | 0 | medium |
| database-rls | 9 | 0 | medium |
| traffic-ops | 9 listed (11 audited) | 2 (F-04, F-11) | medium |

## Lane 1: supply-chain-secrets

| id | final | statement | evidence | fix lane | local state |
|---|---|---|---|---|---|
| SC-01 | critical | A production Supabase `service_role` JWT (sha256 prefix 7076baf6, `exp` 2083482034) is committed in public history and the signing secret was never rotated; legacy keys are still enabled. The fix "disable legacy keys" alone leaves a bypass (see Founder actions 1). | `git show 47187bb68:md_files/05-guides-setup/CREDENTIALS_CHECKLIST.md`; same commit `md_files/01-getting-started/SETUP_GUIDE.md:34-35`; also in 3bdaf6ad5, 31d1ae185, 1ee8824df; `git merge-base --is-ancestor 47187bb68 HEAD` | founder action | n/a (config + rotation) |
| NEW-01 (missed by auditor) | high | Production Toast POS credentials (client secret, client id, restaurant guid) and a Gmail credential sit in public history. | `git show 47187bb68:md_files/01-getting-started/SETUP_GUIDE.md` lines 53, 56-60; Toast secret also in `md/04-updates-builds/POS_INTEGRATION_COMPLETE.md` and in commit 1ee8824df | founder action | n/a |
| SC-02 | high | A Serper key (probably already dead) and a Google/Gemini API key are committed in a debug doc, at HEAD and in history. | `.planning/debug/resolved/serper-403-forbidden.md:27-28` at `c459b0a12`; first added `dcd1625fb`, also `47187bb68`, `1ee8824df`, `3bdaf6ad5` | founder action (rotate); doc retired by this change | doc deleted by this PR (#2980); keys remain in history |
| SC-04 | medium | npm lockfile carries 508 open Dependabot alerts (28 critical, 247 high) and 25 unmerged Dependabot PRs. Most named packages are unreachable (multer, proxy-addr, dompurify, lodash); reachable ones are DoS class (body-parser, nodemailer, socket.io/ws, node-forge via passport-azure-ad). | `pnpm-lock.yaml`; `gh api repos/<owner>/<repo>/dependabot/alerts?state=open`; `.trivyignore` (107 entries) | supply-chain | PR #2979 (reachable gateway advisories, pnpm overrides) |
| SC-05 | medium | Python prod pins have known advisories (aiohttp, urllib3, starlette/fastapi, python-multipart, pillow, orjson); Pillow and multipart paths are dead in the prod image. | `services/agent-orchestrator/requirements.prod.txt` | orchestrator | PR #2977 (aiohttp, starlette, fastapi, pydantic, multipart bumped); pillow not bumped (a recorded claim pins it); urllib3 and orjson not named by the PR body, re-check |
| SC-06 | medium | GitHub secret scanning, push protection, validity checks and non-provider patterns are all disabled on the public repo, so SC-01 and SC-02 went unflagged for eight months. | `gh api repos/<owner>/<repo> --jq .security_and_analysis` | founder action (toggle); supply-chain (diff-scoped CI scan) | PR #2979 (secret-scan job on new commits); the GitHub toggle is a founder step |
| SC-07 | medium | Containers on end-of-life Node 20, run as root, no `.dockerignore`, tag-only base images; gateway runner ships devDependencies. | `apps/api-gateway/Dockerfile:7,29`; `services/agent-orchestrator/Dockerfile`; `.github/workflows/ci.yml:33` | supply-chain | PR #2979 |
| SC-03 | low | The Google Maps key in the web bundle is injected from `VITE_GOOGLE_MAPS_API_KEY`, not hardcoded (the auditor's "hardcoded" and its fix are wrong). The only real item is the GCP restriction check. | `apps/web/src/lib/googleMaps.ts:14`; `apps/web/src/components/ui/PlacesAutocomplete.tsx:65` | founder action | n/a |
| SC-08 | low | Actions hardening gaps: no SHA pinning, script injection via the rollback input, e2e URL overrides receive secrets, no GitHub Environments. | `.github/workflows/deploy.yml:632`; `.github/workflows/e2e-prod.yml:136-165`; `.github/workflows/ci.yml` (no `permissions` block) | supply-chain; founder action (Environments) | PR #2979 (pins, permissions, rollback input); Environments is a founder step |
| SC-09 | low | Compose files publish Postgres, RabbitMQ, Redis and pgadmin on all interfaces with committed default credentials. Dev only. | `docker-compose.yml:12,33,49`; `docker-compose.override.yml:21`; `docker/label-studio/docker-compose.yml:26,32,46` | supply-chain | PR #2979 |
| SC-10 | low | No pnpm install-script allowlist; pnpm 9 runs dependency postinstall scripts by default. | `package.json:12,72`; no `.npmrc`, no `onlyBuiltDependencies` | supply-chain | PR #2979 |

## Lane 2: access-control

| id | final | statement | evidence | fix lane | local state |
|---|---|---|---|---|---|
| AC-01 | medium | The refresh token is not revocable or rotated, and chains without limit: each refresh mints a new 7-day token and `auth_time` is never age-checked. Logout blacklists only the access token; the blacklist silently no-ops without Redis. | `apps/api-gateway/src/auth/auth.service.ts:724-733,795-803,817-828,1309`; `cache.service.ts:73-80`; `jwt-auth.guard.ts:44` | gw-sessions | PR #2976 |
| AC-02 | medium | No per-account login throttle. The limiter buckets by the leftmost X-Forwarded-For, which behind Vercel is the Vercel egress IP, so users share buckets (login-lockout DoS) and per-client limiting does not exist on the main domain. The original "multiple replicas" diagnosis was wrong (one replica). | `auth.service.ts:388-462`; `common/rate-limit/rate-limit.guard.ts:67-120`; live `X-RateLimit-Remaining` sequences on the origin (99..92) versus via mudavym.com (non-monotonic) | gw-auth-small | PR #2975 (per-account backoff, client-address derivation) |
| AC-05 | low | One static `ADMIN_API_KEY` guards every service/admin surface, including send-email for any house; no scoping or per-key audit identity. Guard itself is sound (timing-safe, fails closed). Blast-radius concern, not a leak path. | `apps/api-gateway/src/auth/guards/service-key.guard.ts`; 11 files via `grep -rln ServiceKeyGuard`; `services/agent-orchestrator/main.py` | founder action | n/a (key model is a decision) |
| AC-07 | low | Staff-level members can create/delete vendors and run POS import and catalog-match approvals; no `@Roles`. Same-house only; ADR 0281:297-298 recorded that any member may import. | `providers.controller.ts:98-99` (routes 325/347/361/532); `pos-hub.controller.ts:53` (routes 129/162/305/328) | founder action | n/a |
| AC-03 | low | Rate limiter keys on the client-supplied leftmost X-Forwarded-For with no `trust proxy`. Not exploitable today because the edges overwrite the header (live-tested). | `common/rate-limit/rate-limit.guard.ts:303-310`; `main.ts` (no `trust proxy`) | gw-auth-small | PR #2975 |
| AC-04 | low | Swagger UI and the full OpenAPI JSON (536,975 bytes, 677 paths) are public in production, on the app's own origin with `persistAuthorization: true`. | `apps/api-gateway/src/main.ts:99,158,167`; live `GET https://mudavym.com/api/docs` and `/api/docs-json` -> 200 | gw-perimeter | PR #2952 |
| AC-06 | low | Password-reset tokens are stored in clear and the consume step is not atomic (used_at written after the password). | `auth.service.ts:4061-4110`; `public.password_resets.token` uuid default | gw-auth-small | PR #2975 |
| AC-08 | low | The tenant assertion inspects only top-level `restaurantId`/`restaurant_id`; the global TenantGuard is a no-op because it runs before JwtAuthGuard. Isolation rests on JwtAuthGuard calling `assertTenantMatch` and per-service scoping (~25 of ~790 routes sampled). | `common/tenant/assert-tenant-match.ts`; `jwt-auth.guard.ts:74`; `app.module.ts:187` | gw-auth-small | open (no PR) |
| AC-10 | low | Inbound-email webhook secret compared with `!==`, accepted in `?secret=`, and a refusal returns 200 with `status: "unauthorized"`. Check the provider config before removing the query form. | `common/orchestrator/inbound-email.controller.ts:58-76` | gw-perimeter | PR #2952 |
| AC-14 | low | Account enumeration through `check-email`, `sign-in-methods`, distinct login errors and bcrypt timing; email logged in clear at login. Part of this is deliberate (ADR 0024). | `auth.controller.ts:65,687-710`; `auth.service.ts:395-457` | gw-auth-small; founder action (ADR 0024 conflict) | PR #2975 in part (same hash compare for unknown email, no clear email in logs); uniform responses open, need a decision |
| AC-09 | info | Contacts module reads/writes by id without tenant scope, but is mounted nowhere (live `GET /api/v1/contacts` -> 404). | `contacts/contacts.controller.ts:47-125`; `contacts/contacts.service.ts:72,125-150` | gw-perimeter | open (no PR) |
| AC-11 | info | Toast webhook has no timestamp window; replays are already blocked by `idempotency_key toast_<eventId>`. | `toast/toast.service.ts:141-143,186-235,472-483` | gw-perimeter | open (no PR) |
| AC-12 | info | JWT algorithms not pinned; refresh secret falls back to `JWT_SECRET + "-refresh"`. Not exploitable with jsonwebtoken 9 and a string secret. | `auth/strategies/jwt.strategy.ts`; `auth.service.ts:370-372,728`; `websocket.gateway.ts:929` | gw-sessions | open (no PR) |
| AC-13 | info | CORS (HTTP and websocket) allows every `*.vercel.app` origin and RFC1918 origins with credentials; no cookies exist, so no read today. | `cors-origins.ts:30-32`; `main.ts:20-23`; `websocket/websocket.gateway.ts:176-187` | gw-perimeter | PR #2952 for HTTP (P-07); websocket origin list open |
| AC-15 | info | Public `/events/metrics`, container runs as root, unencoded id_token in the tokeninfo URL. | `events/events.controller.ts:108`; `apps/api-gateway/Dockerfile:29-66`; `auth.service.ts:1325` | gw-perimeter (metrics); supply-chain (root); gw-perimeter (tokeninfo, as P-12) | PR #2952 (tokeninfo URL), PR #2979 (root image); public metrics open |

## Lane 3: ai-surface

| id | final | statement | evidence | fix lane | local state |
|---|---|---|---|---|---|
| M-1 (missed) | medium | `senderVerified` can be forged: the triage regex-reads `dkim=pass`/`dmarc=pass` from `authentication-results` and ARC headers with no authserv-id check and no DKIM d=/From alignment; header maps are last-wins, so a sender-added header overrides the MTA's. This bypasses the `sender_unverified` guardrail. | `apps/api-gateway/src/.../email-triage.ts:155-164`; `house-inbox.service.ts:502-506`; `inbound-email.controller.ts:128-140`; `inbound-responder.service.ts:977-981` | gw-perimeter | open (no PR) |
| AI-01 | low | Python inbound-email path: a global, wildcard-able provider lookup ignores the payload restaurant. Unreachable in prod today (context match selects columns that do not exist). Gate on `senderVerified` only after M-1 is fixed. | `services/agent-orchestrator/agents/email_parsing_agent.py:124,650-692` | orchestrator | open (no PR) |
| AI-02 | low | Keyword intent tests confirm before refusal, so "cannot confirm" confirms the order. Price is not taken from free text on this path. Put negation first and keep a human step. | `services/agent-orchestrator/agents/procurement_agent.py:996-1011` | orchestrator | PR #2977 |
| AI-03 | low | Gateway negotiation prompt delimiter is escapable; 0 of 15 houses have autonomous send on, so every draft is human-approved. Use a per-request random boundary and run the URL/IBAN scan on all drafts. | `apps/api-gateway/src/common/orchestrator/inbound-responder.service.ts:711-713,1417-1433` | gw-perimeter | open (no PR) |
| AI-04 | low | Blind SSRF via model-chosen `source_url` with redirect following in the research job. | `services/agent-orchestrator/jobs/research_tasks.py:157-195,392-436,471-481` | orchestrator | PR #2977 |
| AI-05 | low | Other unguarded outbound fetches: redirects followed in `image_collector`, `ssl.CERT_NONE` in `web_crawler`, Playwright `page.goto(pdf_url)` also needs guarding. | `services/image_collector.py:168-169`; `services/web_crawler.py:878,890-891` | orchestrator | PR #2977 |
| AI-06 | low | Procurement trigger-draft auth fails open if `ADMIN_API_KEY` is unset (latent: the key is set); three verifiers use non-constant-time compare. | `api/procurement_routes.py:25-33`; `api/research_routes.py:42`; `api/synth_routes.py:27` | orchestrator | PR #2977 |
| AI-07 | low | The orchestrator host is public and the single static `ADMIN_API_KEY` is the whole gateway/orchestrator boundary; studio JWT does not check session version. Fix is Railway private networking. | `services/agent-orchestrator/main.py`; `services/override_service.py:35-68`; live `/health` 200, `/api/v1/metrics` 401 | founder action (Railway private networking) | open (no PR) |
| AI-08 | low | Vendor-send authority is an unauthenticated RabbitMQ event; DB approval status is not re-checked. The audit's fix is wrong: `manager_approval_status` does not exist in prod; use `send_requested_by` / `send_requested_at` / `send_requested_sha256`. | `services/agent-orchestrator/agents/provider_conversation_agent.py:2993,3121-3160,3235-3345` | orchestrator | open (no PR) |
| AI-09 | low | Vendor-message extraction prompt is unfenced and its output feeds persistent twin/memory used in later prompts (dormant: `provider_knowledge` has 0 rows). | `provider_conversation_agent.py:1261-1266,2250-2271` | orchestrator | open (no PR) |
| AI-10 | low | Onboarding extraction spend cap is check-then-spend with no page/body size limits; synchronous Anthropic client in async code. | `api/onboarding_routes.py:210-216,226-300`; `jobs/research_tasks.py:495-497` | orchestrator | open (no PR) |
| AI-11 | low | `services/self-evolution` has no auth, binds 0.0.0.0, and uses the service-role key. Deployment not proven. | `services/self-evolution/main.py:23,95-110,561` | orchestrator | PR #2977 |
| AI-12 | low | Orchestrator pins with known advisories (starlette 0.35.1, fastapi 0.109.0, python-multipart 0.0.6). The only File/Form route is unmounted. | `services/agent-orchestrator/requirements.prod.txt` | orchestrator | PR #2977 |
| AI-13 | low | Same defect as AC-10 (inbound-email secret). Duplicate of AC-10 and P-08. | `inbound-email.controller.ts:59,70-71` | gw-perimeter | PR #2952 |
| AI-15 | low | Consultant LLM toggle and runs need no role: any staff account can enable the paid layer. Cost bounded by spend tiers. | `apps/api-gateway/src/analytics/analytics.controller.ts:1078-1112` | gw-auth-small | open (no PR) |
| AI-16 | info | Invoice/menu extraction prompts lack an untrusted-document directive; outputs are proposals only. | `procurement/documents/document-extractor.service.ts`; `menus/parsers/scan-parser.service.ts` | gw-perimeter | open (no PR) |
| M-2 (missed) | low | The LLM-returned `order_id` is matched by substring (`order_id in o["id"]`), so `-` or one hex digit matches any order; prompt unfenced. Dead today for the missing columns. | `email_parsing_agent.py:430-445,465-472` | orchestrator | open (no PR) |
| M-3 (missed) | functional | Code writes columns that do not exist in prod: gateway approve writes `manager_approval_status` and four sibling columns (so approve always fails); every agent send is parked `SEND_UNCONFIRMED`; the email context match selects missing columns. Unmatched inbound mail is silently dropped. | `conversations.service.ts:1038-1050`; `provider_conversation_agent.py:3429-3434`; `procurement_agent.py` | founder action (add columns by migration, or change the code) | open (no PR) |
| M-4 (missed) | unverified | `override_service.py` says gateway `JWT_SECRET` must equal `SUPABASE_JWT_SECRET`. If so, gateway tokens are Supabase-signed and SC-01 plus open signup (DB-06) matter more. | `services/agent-orchestrator/services/override_service.py:40-44` | founder action (read Railway env) | n/a |

## Lane 4: perimeter

| id | final | statement | evidence | fix lane | local state |
|---|---|---|---|---|---|
| P-13 | medium | `spatial_ref_sys` has RLS off and `anon`/`authenticated` hold INSERT/UPDATE/DELETE/TRUNCATE; the anon key is public and a live GET returned 200. The audit's migration (REVOKE, ENABLE RLS, ALTER DEFAULT PRIVILEGES) fails as `postgres`; the leaked-password toggle is a no-op for this product. | `get_advisors(security)`; live `GET /rest/v1/spatial_ref_sys` with the bundled anon key -> 200 | db-grants; founder action (Supabase support for the REVOKE) | PR #2978 (trigger guard, DB-01) |
| P-01 | medium | SSRF guard bypass via the hex IPv4-mapped IPv6 literal (`[::ffff:a9fe:a9fe]`); also 64:ff9b::/96, 2002::/16, `::7f00:1`. | `apps/api-gateway/src/common/net/ssrf-guard.ts:66-80`; reachable via `POST /vendor-intel/scrape` | gw-perimeter | PR #2952 |
| P-02 | medium | No CSP on the web app while JWTs live in localStorage. Duplicate of BC-01 and F-09. | `curl -sI https://mudavym.com/`; `apps/web/vercel.json`; `AuthContext.tsx:814` | web-headers | PR #2953 |
| P-03 | medium | The Google Maps key in the bundle has no HTTP-referrer restriction (Geocoding returned OK with no Referer and with a foreign Referer). | live Geocoding probe; `apps/web/src/lib/googleMaps.ts:14` | founder action | n/a |
| P-04 | medium | Login throttled per IP only, in memory, no per-account lockout. Use backoff, not hard lockout. Duplicate of AC-02 and F-05. | `common/rate-limit/rate-limit.guard.ts:29,70`; `auth.service.ts:388-462` | gw-auth-small | PR #2975 |
| P-05 | low | Toast/POS webhooks have no timestamp window; replay is blocked by `idempotency_key` plus `uq_events_idempotency`. Window must match real Toast retry semantics. | `toast/toast.service.ts:200-240`; `pos-hub/pos-hub.service.ts:860-930` | gw-perimeter | open (no PR) |
| P-07 | low | CORS trusts all `*.vercel.app`, RFC1918 http and localhost with credentials in prod (live OPTIONS reflected a foreign `vercel.app` origin). Dropping it stops previews hitting the prod API. | `apps/api-gateway/src/cors-origins.ts:25-40` | gw-perimeter | PR #2952 |
| P-08 | low | Same defect as AC-10. | `inbound-email.controller.ts:57-75` | gw-perimeter | PR #2952 |
| P-09 | low | The API host has no security headers (no helmet, `x-powered-by: Express`). Helmet default CORP breaks cross-site loads from the SPA; set `crossOriginResourcePolicy: cross-origin` and disable helmet CSP. | live `curl -I https://<railway-gateway-host>/api/v1/health/live`; `main.ts` | gw-perimeter | PR #2952 |
| P-10 | low | DMARC `p=none`, SPF `~all`, no CAA records, no `security.txt`. | `dig` on `_dmarc`, SPF TXT, CAA; `curl -sI https://mudavym.com/.well-known/security.txt` -> 404 | founder action (DNS); web-headers (`security.txt`) | `security.txt` waits for the founder's monitored role address (held out of PR #2953's merge); DNS is a founder step |
| P-11 | low | Gmail force-fetch is callable by any authenticated member of any house, untyped body; republishes the last 20 platform-inbox messages and resets the Gmail watch. | `communications/communications.controller.ts:1345-1466`; `platform-operator.service.ts:43` | gw-perimeter | PR #2952 |
| P-12 | low | Google tokeninfo URL built without encoding or timeout (no bypass; hang risk). Better: verify locally with `google-auth-library`. | `auth/auth.service.ts:1326-1327` | gw-perimeter | PR #2952 |
| P-06 | info | Swagger UI and spec public. Duplicate of AC-04. | live 200, 536,975 bytes, 677 paths | gw-perimeter | PR #2952 (as AC-04) |
| P-14 | info | Unauthenticated disclosure of commit sha, boot time and event metrics. Public repo, so low value. | `health/readiness.controller.ts`; `events/events.controller.ts:107` | gw-perimeter | open (no PR) |
| P-15 | info | Rate limiter trusts first X-Forwarded-For; not exploitable live. Duplicate of AC-03. | `rate-limit.guard.ts:305` | gw-auth-small | PR #2975 (as AC-03) |
| M-P1 (missed) | low | No breached/common-password check in the gateway's own auth (`MinLength(8)` only); the Supabase HIBP toggle does not cover it. | `register-account.dto.ts:12`; `change-password.dto.ts:9` | gw-auth-small | open (no PR) |

## Lane 5: browser-client

| id | final | statement | evidence | fix lane | local state |
|---|---|---|---|---|---|
| BC-01 | medium | No Content-Security-Policy on any route. The proposed policy as written would break Maps Places sign-up (needs `*.gstatic.com`, `fonts.googleapis/gstatic`, `blob:`) and Stripe (`*.js.stripe.com`); a `/l/(.*)` block collides with the global header. | `apps/web/vercel.json:90-190`; `apps/web/index.html` inline hash | web-headers | PR #2953 |
| BC-02 | medium | Access and 7-day refresh tokens are in localStorage. The cookie fix fails as written because the SPA calls the gateway cross-site; see Founder actions 10. | `AuthContext.tsx:814-815`; `authStore.ts:94-95`; `client.ts:22,66`; `auth.service.ts:1305-1312` | founder action (decision); gw-sessions (prerequisite) | refresh families in PR #2976; storage change open |
| BC-03 | low | Three live injectors load Google Fonts at runtime (Ask, Admin, Help), contradicting the self-host rule; Recommendations is a no-op. | `pages/ask/next/ask-format.ts:40-47`; `pages/admin/next/fonts.ts:18-25`; `pages/help/next/hp-format.ts:19-26` | web-headers | PR #2953 |
| BC-05 | low | Unescaped HTML sinks in dead components (delete them). | `components/emails/QuickGmailModal.tsx:104-131,413`; `components/inventory/QRCodeGenerator.tsx:70-83` | web-headers | PR #2953 |
| BC-07 | low | No `security.txt`; must sit in `apps/web/public/.well-known` and be excluded from the SPA catch-all rewrite. | live 404 at `/.well-known/security.txt` | web-headers | Open: waits for the founder's monitored role address. The file is held out of the wave-one merge because its placeholder contact must not deploy |
| BC-08 | low | `/login?redirect=` goes unvalidated into `navigate()`. Reuse `sameSiteReturnPath`. | `pages/Login.tsx:122-124,153,188,235,656`; `pages/authorize-integration/consent-browser.ts:35-43` | web-headers | PR #2953 |
| BC-10 | low | Supabase signup open (`disable_signup:false`); dead anon-key table helpers in the client. | live `/auth/v1/settings`; `apps/web/src/lib/supabase.ts:130-300` | founder action (disable signup); web-headers (delete helpers) | open (no PR); helpers not removed |
| BC-11 | low | 64 `console.log` and 1 `console.info` ship in the main bundle with realtime payloads. Use esbuild `pure` for log/info/debug only (not `drop: ['console']`). | `apps/web/vite.config.ts`; `lib/websocket.tsx:550-757` | web-headers | PR #2953 |
| BC-12 | low | The browser calls the orchestrator host directly; the scan route is not mounted, so Cellar label and menu scans return 404 and CORS refuses `mudavym.com`. Route them through a gateway proxy, then drop the origin from `connect-src`. | `CameraCapture.tsx:14-15,97`; `PhotographLabel.tsx:278`; `wineDetection.ts:395-579`; `services/agent-orchestrator/main.py:70` | web-headers; orchestrator | open (PR #2953 cites it, the gateway proxy is not in any PR) |
| BC-04 | info | `href` from data without an http(s) check at one branch only reachable by the visitor's own localStorage opt-out. Hygiene. | `pages/VendorPortal.tsx:497`; guarded sibling at `:251` | web-headers | open (no PR) |
| BC-06 | info | `access-control-allow-origin: *` on static assets (Vercel default); no credentials. | live `curl -sI https://mudavym.com/` | web-headers | open (no PR) |
| BC-09 | info | Immutable 1-year cache applies to `/assets/*` 404s (shared Vercel 404 document). | `apps/web/vercel.json:90-98` | web-headers | open (no PR) |
| BC-13 | info | Service-worker nits: absolute-vs-relative URL compare never matches; push icon unvalidated. | `apps/web/public/sw.js:190,95-103` | web-headers | open (no PR) |
| BC-14 | info | Google Identity sign-in has no nonce (gateway checks `aud`, `email_verified`, `sub`). | `GoogleSignInButton.tsx:116-118`; `auth.service.ts:1324-1365` | gw-sessions | open (no PR) |
| BC-15 | info | Same item as P-03 and SC-03: Maps key referrer restriction unverified. | bundle only | founder action | n/a |
| M-B1 (missed) | low | `lib/websocket.tsx` sets `window.location.href` to a socket payload's `action_url` and calls `window.open(download_url)` with no scheme check (latent, server-fed). | `apps/web/src/lib/websocket.tsx:712,802` | web-headers | open (no PR) |

## Lane 6: database-rls

| id | final | statement | evidence | fix lane | local state |
|---|---|---|---|---|---|
| DB-01 | medium | `anon`/`authenticated` hold full DML on `spatial_ref_sys` (owner `supabase_admin`, RLS off). Run as `postgres`, REVOKE is a silent no-op, ENABLE RLS aborts, ALTER DEFAULT PRIVILEGES FOR supabase_admin is denied; the workable path is a BEFORE row/TRUNCATE trigger guard, with the true REVOKE needing Supabase support. | `relacl anon=arwdDxtm/supabase_admin`; `has_function_privilege`; live GET -> 200 `*/8500` | db-grants; founder action (support ticket) | PR #2978 (trigger guard) |
| DB-02 | low | Ten latent permissive or wrong-predicate RLS policies on role `public` (inert: no client grants). CI guard arm (b) already blocks future grants. | `pg_policies roles={public}` on `calendar_event_types`, `crawl_log`, `restaurant_directory`, `training_datasets`, `organization_invites`, `invite_tokens`, `master_wine_library` | db-grants | PR #2978 |
| DB-03 | low | 112 of 181 non-extension public functions are anon-executable (all SECURITY INVOKER; 99 with a mutable search_path). The default-privileges revoke must be global, not `IN SCHEMA`; `search_path = ''` would break unqualified names. | `has_function_privilege` per function; the definer-function CI guard | db-grants | PR #2978 |
| DB-05 | low | `sommelier_conversations` grants full DML incl. TRUNCATE to anon and authenticated; the consumer is deleted, so revoke all and remove the guard's DEBT entry. | `relacl`; `useSommelierQueries.ts:60,74,88` (zero callers) | db-grants | PR #2978 |
| DB-06 | info | Leaked-password protection off; public signup open. The product does not use Supabase Auth passwords, so the useful step is `disable_signup=true`. | live `/auth/v1/settings`; `supabase/config.toml:175` (local only) | founder action | n/a |
| DB-04 | info | PostGIS `st_estimatedextent` SECURITY DEFINER is executable by anon but not callable through PostgREST (404 PGRST202). Postgres cannot revoke `supabase_admin`'s grant. | live `POST /rest/v1/rpc/st_estimatedextent` -> 404 | db-grants | open (no PR); covered only to the extent the DB-03 revoke in PR #2978 reaches it |
| DB-07 | info | Four sequences granted rwU to anon/authenticated; no PostgREST path. Grantor is postgres so a REVOKE works. | `_migrations_id_seq`, `dead_letter_queue_id_seq`, `event_schema_registry_id_seq`, `outbox_id_seq` | db-grants | open (no PR) |
| DB-08 | info | Leftover `_bak` tables, non-invoker views, extensions in `public`; nothing exposed. Dropping the backup is the founder's call (OD-73 note). | 4 `_bak` tables; 5 views without `security_invoker` | founder action (drop backups); db-grants | open (no PR) |
| DB-09 | info | Realtime publishes 13 tenant tables (`realtime.messages` has RLS with 0 policies); 17 prod migration versions are future-dated (the audit said 8). | publication membership; `supabase_migrations` versions | db-grants | open (no PR) |
| M-D1 (missed) | low | Three more `USING (true)` policies not listed: `vendor_service_territories_read`, `vendor_locations_read`, `vendor_portfolio_facets_read`. Inert and probably intentional. | `pg_policies` | db-grants | open (no PR) |

## Lane 7: traffic-ops

| id | final | statement | evidence | fix lane | local state |
|---|---|---|---|---|---|
| F-05 | medium | Failed logins and refresh failures are not logged and there is no per-account lockout. Use backoff or step-up; log a hashed email, not the plaintext address. | `auth/auth.service.ts:397,466,731`; `sentry.interceptor.ts:28`; `auth.controller.ts:66` | gw-auth-small | PR #2975 |
| F-07 | medium | The audit log covers settings only: no auth, key-mint or export events; no rows since 2026-10-31. `service_role` can update/delete/truncate it. | prod `select action, count(*) from public.system_audit_log group by action`; `team/access-audit.ts`; `mcp-server/mcp-keys.controller.ts` | gw-auth-small (events); db-grants (revoke UPDATE/DELETE/TRUNCATE) | open (no PR) |
| F-09 | medium | No CSP on mudavym.com. Must edit `apps/web/vercel.json` (the root `vercel.json` is not the effective config). Duplicate of BC-01 and P-02. | `curl -sI https://mudavym.com/` | web-headers | PR #2953 |
| F-01 | low | No retained traffic logs: Vercel Hobby keeps 1 hour. A Vercel drain adds little because the SPA calls Railway directly; drain Railway gateway logs instead, after F-05 lands. | `get_runtime_logs` error on the Hobby plan | founder action | n/a |
| F-02 | low | Vercel firewall/WAF state unreadable (config 404); no rules in the repo. Browser API traffic goes direct to Railway, so a Vercel rule does not cover it. | `get_firewall_config` 404; `vercel firewall status --project <web-project>` | founder action | n/a |
| F-03 | low | Railway origin is directly reachable, which is the production architecture (the SPA calls it). A shared-secret header would 401 every browser request and the websocket. | `curl -I https://<railway-gateway-host>/api/v1/health/live` -> 200 | founder action | n/a |
| F-08 | low | No `SECURITY.md`, `security.txt`, incident runbook or security alerting. | repo search; live 404 | supply-chain (`SECURITY.md`); web-headers (`security.txt`); founder action (runbook, alerting) | `SECURITY.md` in PR #2979; `security.txt` waits for the founder's role address |
| F-10 | low | `GOOGLE_CLIENT_SECRET` (sensitive, preview and production) sits on the SPA Vercel project and is unused by the web build; Supabase/gateway/WS vars are single entries across preview and prod. | `filter_project_envs` (names only); `grep` of `apps/web`, `scripts`, `vercel.json`, `turbo.json` | founder action | n/a |
| F-06 | info | Login timing leaks account existence, but existence is disclosed by design elsewhere (ADR 0024); a dummy-hash compare alone closes no channel. | `auth.service.ts:397,455-464` | gw-auth-small | PR #2975 (as AC-14) |
| M-T1 (missed) | low | Plaintext email PII in gateway stdout on every login attempt and success. | `auth.controller.ts:66`; `auth.service.ts:483` | gw-auth-small | PR #2975 (its body states the email is never logged in clear) |
| M-T2 (missed) | low | The web production deploy (last-modified 2026-11-24) lags the gateway (`c459b0a12`); header and CSP fixes take effect only on an actual web prod deploy. | live `last-modified` | founder action | n/a |

## Founder actions

Everything below is a dashboard change, a decision, or something that cannot be proved from the repo. Order matters in item 1 and in item 2's relationship to item 5.

### 1. SC-01: rotate the Supabase JWT secret (critical). Do these in this exact order.

The red team's critique: disabling the legacy keys alone leaves a bypass. The project already publishes an ES256 signing key, so if the legacy HS256 secret is merely "previously used" rather than revoked, it is still trusted, and `apikey: <public sb_publishable key>` plus `Authorization: Bearer <leaked service_role JWT>` still works.

1. Point the web build's `VITE_SUPABASE_ANON_KEY` (read in `apps/web/src/lib/supabase.ts`) at the existing `sb_publishable_` key and redeploy the web app. Disabling the legacy anon key first breaks the live SPA (the bundle carries the legacy anon JWT today).
2. Create a new `sb_secret_` key and point the backends' `SUPABASE_SERVICE_ROLE_KEY` at it: gateway (`apps/api-gateway/src/database/database.service.ts`) and orchestrator (`services/agent-orchestrator/config/settings.py`); supabase-js is `^2.103.0`. Also update the GitHub Actions `SUPABASE_*` secrets that `e2e-prod.yml` uses, and any Railway/Vercel copies, including `services/self-evolution` if it is deployed.
3. In the Supabase dashboard, disable the legacy `anon` and `service_role` keys.
4. Revoke the legacy JWT secret. Without this step the hole stays open.

Plan for the side effects: storage signed URLs and any access token still signed with HS256 stop working. The gateway's own `JWT_SECRET` (`apps/api-gateway/src/auth/jwt-secret.ts`) is separate and unaffected, unless item 14 (M-4) shows the two are equal in production. A history purge is optional and does not undo the exposure. Not verified by the audit: whether the leaked token is still accepted (the red team did not use it).

### 2. SC-02 and NEW-01: rotate every leaked third-party credential

Rotate first, then deal with history. None of these was used by the audit.

- **Google / Gemini API key** (committed in a debug doc): delete the key in Google Cloud Console, Credentials, and issue a new one into the orchestrator's `GEMINI_API_KEY` (`services/agent-orchestrator/config/settings.py:60`). Revoke it; do not just add a restriction, because referrer restriction does not fit server use. Location: `.planning/debug/resolved/serper-403-forbidden.md` at `c459b0a12` (retired by this change), and older commits `dcd1625fb`, `47187bb68`, `1ee8824df`, `3bdaf6ad5`.
- **Serper key** (same doc): the doc's own resolution records a 403 when it was written, so it is probably dead; confirm in the Serper dashboard and delete it there regardless.
- **Toast POS client secret, client id and restaurant guid**: in the Toast developer portal rotate the client secret for the production integration and update the gateway's Toast env on Railway; confirm the restaurant guid is only an identifier. Locations: `md_files/01-getting-started/SETUP_GUIDE.md` lines 53 and 56-60 at `47187bb68`; `md/04-updates-builds/POS_INTEGRATION_COMPLETE.md`; commit `1ee8824df`.
- **Gmail credential** (14 characters, not app-password shaped, so likely the account password): change the Google account password, remove every app password under Security, and review recent sign-in activity. Location: `md_files/01-getting-started/SETUP_GUIDE.md:53` at `47187bb68`.
- A history rewrite is optional, destructive for every clone, and does not un-publish anything; rotation is the control.

### 3. Google Maps browser key restrictions (P-03, SC-03, BC-15)

In Google Cloud Console, Credentials, open the key that `VITE_GOOGLE_MAPS_API_KEY` uses: set Application restrictions to HTTP referrers (`https://mudavym.com/*`, `https://dev.mudavym.com/*`, plus `localhost` for development); set API restrictions to Maps JavaScript API and Places only (exclude Geocoding, which currently answers with no Referer); add a daily quota cap. The key is web-only, so no server component breaks.

### 4. Supabase auth settings (P-13, DB-06, BC-10) and `spatial_ref_sys`

- The product does not authenticate through Supabase Auth (the gateway uses `public.users.password_hash` and its own JWT), so the red team judged the leaked-password-protection toggle a no-op for this product. The useful setting is Authentication, sign-in settings, disable new user sign-ups (`disable_signup=true`); first confirm nothing calls `supabase.auth.signUp` (the web never calls `supabase.auth.*`). The advisor warning stays until it is enabled; that changes nothing for users of this product.
- `spatial_ref_sys`: the real REVOKE needs Supabase support (the table is owned by `supabase_admin`); open a ticket asking them to revoke `anon`/`authenticated` privileges on it and enable RLS. The `db-grants` lane ships a trigger guard in the meantime.

### 5. GitHub secret scanning and push protection (SC-06)

Repository Settings, Code security: enable Secret scanning, Push protection, Validity checks and Non-provider patterns (all four read `disabled` today). Equivalent CLI: `gh api -X PATCH repos/<owner>/<repo> -f 'security_and_analysis[secret_scanning][status]=enabled' -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled'`. Expect alerts on the history in items 1 and 2; close each as revoked only after the rotation is done. A gitleaks step over full history fails immediately, which is why the `supply-chain` lane scopes it to the PR diff.

### 6. Repository visibility

The repo is public, so every item in items 1 and 2 is already published, and Dependabot/secret scanning are free for public repos. Decision for the founder: stay public after rotation, or switch to private (Settings, Danger zone). Going private does not un-publish clones, forks or cached raw URLs; the rotation above is required either way, and GitHub's free scanning for public repos goes away if the repo goes private.

### 7. DMARC, SPF, CAA (P-10)

DNS for `mudavym.com`: (a) before tightening anything, confirm every sender is DKIM-aligned (the gateway references a SendGrid key and Google DKIM exists); (b) move `_dmarc` from `p=none` to `p=quarantine` after reviewing aggregate (`rua`) reports; (c) move SPF from `~all` to `-all` once the sender list is confirmed; (d) add CAA records for the certificate authority actually in use (a Let's Encrypt certificate valid to 2027-01-30 was observed). `security.txt` (BC-07) stays open until the founder names a monitored role address for its contact line; it ships only then, since the placeholder must not deploy.

### 8. Vercel firewall and log retention (F-01, F-02)

- Vercel: open the project's Firewall tab (or `vercel firewall status --project <web-project>`), enable Bot Protection and managed rules. This only covers static SPA hits; browser API and login traffic goes straight to Railway, so a rate rule on `mudavym.com/api/auth/*` is mis-targeted (the real path is `/api/v1/auth/*`). An edge WAF would have to sit in front of an API host such as `api.mudavym.com` (Cloudflare or similar).
- Logs: Hobby retains 1 hour. A Vercel drain adds little. Add a log drain for the Railway gateway service to a sink with 30 to 90 days retention, after F-05 (failed-login logging) lands so there is something worth retaining. Check Railway's own retention first; the audit could not.

### 9. Railway origin lock (F-03, AC-03, AI-07)

Do not add a "shared-secret header required" rule yet: the SPA calls the Railway host for every request including the websocket, so it would 401 the whole app, and `vercel.json` rewrites cannot inject request headers. Viable order: (1) decide whether the SPA moves to same-origin `/api` (`VITE_API_GATEWAY_URL=https://mudavym.com`); Vercel rewrites do not proxy WebSocket upgrades, so the socket needs its own path; or (2) put Cloudflare in front of `api.mudavym.com`, lock the Railway origin to it with a secret header read from env (never the repo). Separately, for AI-07: move the orchestrator onto Railway private networking so only the gateway can reach it.

### 10. Token storage (BC-02)

Decision, not a patch. A `SameSite=Strict` httpOnly cookie on the Railway host is third-party for a page on `mudavym.com` and is never sent; the refresh call must go through the same-origin `/api` rewrite (`vercel.json:21-24`). The websocket needs a token source other than localStorage, and the inline ground script in `index.html` (which decodes `sub` from `localStorage.accessToken`) needs a replacement. Do this after `gw-sessions` ships (refresh families, absolute session lifetime) so the cookie carries a revocable token. The CSP in `web-headers` limits the damage of an XSS meanwhile.

### 11. AC-05: service-key model

Decide: one `ADMIN_API_KEY` per purpose, or signed short-lived service JWTs. Either needs the Python orchestrator changed in the same release (`services/agent-orchestrator/main.py` shares the key), a rotation procedure, and an alert on failed `X-Admin-Key`. Until then the guard is sound (timing-safe, fails closed).

### 12. AC-07: confirm intent for staff-level vendor and POS mutations

ADR 0281:297-298 recorded the founder's answer that any house member may run an import. Confirm whether staff may also create/delete vendors (`providers.controller.ts` 325/347/361/532) and approve POS catalog matches (`pos-hub.controller.ts` 129/162/305/328). If not, `@Roles("owner","manager")` is a small change; it will break any staff workflow that uses those routes today.

### 13. Other config-only or decision items

- **AC-14 / F-06:** uniform sign-in responses conflict with ADR 0024 (`sign-in-methods` enumeration is deliberate); decide before changing sign-up UX.
- **GitHub Environments (SC-08, missed):** put production secrets (service role, admin key, Railway and Vercel tokens) behind Environments with required reviewers; SHA pins do not cover that.
- **F-10:** delete `GOOGLE_CLIENT_SECRET` from the SPA Vercel project (unused by the web build per grep). Separating preview from production backends is a larger infra decision.
- **F-11 (refuted as a risk):** removing the stale `dev.mudavym.com` branch domain is tidiness only.
- **DB-08:** whether to drop the four `_bak` tables is the founder's call (OD-73 note).
- **SC-04:** triage the 508 Dependabot alerts and 25 open PRs; reachable packages first; the `react-router` fix needs a v7 major and can wait.
- **Railway env to read (the audit could not):** `NODE_ENV`, `REDIS_URL`, `JWT_REFRESH_SECRET`, `INBOUND_WEBHOOK_SECRET`, `POS_HUB_WEBHOOK_SECRET`, plus whether `services/self-evolution` and the orchestrator's unmounted routers are deployed. Check how the inbound-email provider is configured before removing `?secret=` (AC-10), or inbound mail stops.
- **M-T2:** deploy the web app so header/CSP fixes reach production.

### 14. Items the auditors missed, with owner and steps

| id | statement | owner | steps |
|---|---|---|---|
| NEW-01 | Toast and Gmail credentials in public history | founder action | item 2 |
| SC-01 gap | the legacy JWT secret must be revoked, not only the legacy keys disabled | founder action | item 1 step 4 |
| M-SC1 | `passport-azure-ad@4.3.5` is deprecated and pulls `node-jose` and `node-forge` 1.3.3 (26 advisories); gateway runtime dependency (`package.json:57`, `auth.module.ts:64-71`) | supply-chain | replace or drop the Microsoft strategy; open (no PR) |
| M-SC2 | 508 open Dependabot alerts and 25 unmerged PRs: the update process has stalled | founder action | item 13 |
| M-SC3 | no GitHub Environments | founder action | item 13 |
| M-SC4 | runtime images: gateway runner ships devDependencies and global pnpm, orchestrator ships build-essential, Dependabot has no docker ecosystem | supply-chain | partly in PR #2979 (prod-only deps, non-root); the docker ecosystem in `.github/dependabot.yml` is not confirmed in that PR |
| M-SC5 | rate limits key on the spoofable leftmost X-Forwarded-For also in `password-reset-throttle.guard.ts:72` | gw-auth-small | confirm the key derivation in PR #2975 covers this guard |
| AC-M1 | limiter keyed on Vercel egress IPs; global RateLimitGuard runs before JwtAuthGuard so the user-key branch (`rate-limit.guard.ts:285-292`) is dead | gw-auth-small | PR #2975 (AC-02, AC-03) |
| AC-M2 | refresh tokens chain without limit; no absolute session lifetime | gw-sessions | PR #2976 |
| AC-M3 | websocket `handleConnection` (`websocket.gateway.ts:246-345`) skips the token blacklist | gw-sessions | PR #2976 |
| AC-M4 | legacy `POS_HUB_WEBHOOK_SECRET` signs only the raw body (`pos-hub.service.ts:913-916`): a signed body for house A verifies at `/pos-hub/webhook/<p>/<houseB>` (cross-tenant stock depletion); no timestamp on any rung | founder action (check whether the secret is set on Railway), then gw-perimeter | if set, unset it and use the per-tenant scoped secrets; code fix open (no PR) |
| AC-M5 | Swagger UI on the app origin with `persistAuthorization` | gw-perimeter | PR #2952 (AC-04) |
| AC-M6 | global TenantGuard is a no-op by guard order | gw-auth-small | open (no PR) (AC-08) |
| AC-M7 | repository is public | founder action | item 6 |
| M-1 | `senderVerified` forgeable | gw-perimeter | open (no PR) |
| M-2 | substring `order_id` match | orchestrator | open (no PR) |
| M-3 | code writes columns that do not exist in prod; approve always fails; sends parked `SEND_UNCONFIRMED` | founder action | decide: add the columns by migration, or change the code to `send_requested_*`; AI-08's fix depends on it |
| M-4 | gateway `JWT_SECRET` may equal `SUPABASE_JWT_SECRET` | founder action | compare the two in Railway env (read only); if equal, the SC-01 rotation also invalidates gateway-signed tokens, and open Supabase signup becomes a token-minting path until `disable_signup` is set |
| M-P1 | no breached-password check in gateway auth | gw-auth-small | open (no PR) |
| M-P2 | rate budgets split between direct Railway host and the `/api` proxy, and the Railway host bypasses Vercel firewall rules | founder action | item 9 |
| BC-M1 | Cellar label and menu scans call an unmounted orchestrator router (404 plus CORS refusal), unauthenticated, taking a client `restaurant_id` | web-headers; orchestrator | route through a gateway proxy like the studio does |
| BC-M2 | websocket `action_url` / `download_url` with no scheme check | web-headers | open (no PR) |
| BC-M3 | refresh tokens never revoked on logout | gw-sessions | PR #2976 |
| BC-M4 | proposed CSP incomplete for Maps Places and Stripe | web-headers | PR #2953 (corrected policy) |
| BC-M5 | `mudavym.css:66-72` claims `ensureFraunces` was removed, but three injectors remain | web-headers | PR #2953 (BC-03) |
| DB-M1 | DB-01 fix as written no-ops or aborts auto-apply; trigger guard is the workable path | db-grants | PR #2978 |
| DB-M2 | DB-03 default-privileges revoke must be global | db-grants | PR #2978 |
| DB-M3 | `sommelier_conversations` grant exception is stale | db-grants | PR #2978 (DB-05) |
| DB-M4 | three more `USING (true)` vendor directory policies | db-grants | open (no PR); probably intentional |
| DB-M5 | dead anon-client helpers and realtime subscriptions in `apps/web/src/lib/supabase.ts` | web-headers | open (no PR) (delete, so nobody "fixes" them with a GRANT) |
| DB-M6 | production `JWT_SECRET` vs Supabase JWT secret | founder action | same as M-4 |
| TO-M1 | CORS reflects `*.vercel.app` and RFC1918 origins | gw-perimeter | PR #2952 (P-07) |
| TO-M2 | limiter keys on Vercel egress IPs | gw-auth-small | PR #2975 |
| TO-M3 | public Swagger on the API host | gw-perimeter | built |
| TO-M4 | plaintext email PII in gateway stdout | gw-auth-small | not confirmed built |
| TO-M5 | `system_audit_log` mutable and truncatable by `service_role` | db-grants | open (no PR); revoking UPDATE/DELETE/TRUNCATE is safe per grep, retention then needs a SECURITY DEFINER purge |
| TO-M6 | web prod deploy lags the gateway | founder action | item 13 |

## Refuted

| id | why |
|---|---|
| AI-14 | Templates come only from bundled `defaultTemplates` constants; the single mount (`OneTapActionCenter.tsx:1714`) never passes `prefilledTemplate`, and `prefilledSubject` is not used in the HTML, so no staff-authored data reaches the `dangerouslySetInnerHTML` sink. The component is dead code and is covered by BC-05. |
| F-04 | Spoofed and rotating `X-Forwarded-For` and `X-Real-IP` against the Railway host stayed in the tester's own bucket (`X-RateLimit-Remaining` fell continuously), so the edge overwrites the header; the "in-memory per replica" half is wrong too (one replica). The residuals are real but are AC-02 and AC-03. |
| F-11 | `dev.mudavym.com` returns 302 to `vercel.com/sso-api` (SSO-protected); `all_except_custom_domains` exempts production custom domains only. Removing the stale branch domain is tidiness. The dead gateway Vercel project was not re-checked. |

Downgraded-but-kept, not refuted: SC-03 (the "hardcoded" claim is wrong; the key is injected from `VITE_GOOGLE_MAPS_API_KEY`), AC-11 (replay already blocked by idempotency keys), AC-12, AC-13, BC-04, BC-06, BC-09, BC-14, DB-04, DB-07, DB-08, F-06, P-05, P-06.

## Not covered

**supply-chain-secrets:** whether the leaked `service_role` JWT is still accepted (never used); whether the Google keys are live or referrer-restricted; `pip-audit`/OSV on unpinned `>=` Python dependencies and on the other requirements files; npm advisory reachability was judged by grep only; which npm packages run postinstall scripts; history was scanned by pattern pickaxe, not entropy (gitleaks and trufflehog not installed); GitHub Actions secrets, environment rules and branch protection were not enumerated; Vercel and Railway env and logs not inspected; orchestrator probed on `/health`, `/docs`, `/openapi.json`, `/metrics` only.

**access-control:** no authenticated live testing (no credentials, no account creation), so no live IDOR proof; ~790 routes sampled (~25), not proven; passkey/WebAuthn internals and the email-code flow only skimmed; `mcp-server` credential guard, vendor-portal data exposure, orchestrator proxy controllers and Supabase RPC/SECURITY DEFINER grants not reviewed in depth; Railway production env not inspectable.

**ai-surface:** whether the orchestrator's RabbitMQ agents consume events in production (AI-01, AI-02, AI-08 are code-proven only); Python agents not read line by line (notification, reporting, sommelier, drift, rfq, voice, menu_analyzer, unified_discovery, most of studio routes); gateway LLM services skimmed (ux-optimizer, sms, scan-parser, photo-count, vendor-page-extractor; model-client spend gate not verified end to end); unmounted routers (scan, collection, admin, templates) assessed only as unreachable via `main.py`; no authenticated probes of orchestrator routes; Railway env, private networking and AMQP permissions unchecked; full dependency trees not audited; Postmark Authentication-Results behaviour unknown.

**perimeter:** orchestrator endpoints behind `X-Admin-Key`; whether `POS_HUB_WEBHOOK_SECRET` or scoped secrets are set in production; Gmail Pub/Sub OIDC verifier internals; live login throttle enforcement (no brute force allowed); Vercel firewall config and other preview URLs; Twilio SMS inbound (no receiver found in the gateway, only Meta WhatsApp); mobile app and orchestrator ingress; DNS enumeration limited to a 12-name wordlist; `spatial_ref_sys` write impact (read-only rule); which inbound-email provider uses `?secret=`; Railway replica count; real Toast header semantics.

**browser-client:** authenticated app runtime (token lifetime and rotation checked from code only); Maps key referrer restriction; Supabase GoTrue signup behaviour (settings read, signup not called); gateway-side Google ID-token and refresh checks belong to the backend lane; the live deployment was 8 commits behind the audited main, so code-only findings were not re-proved on the live bundle; `GmailTemplateBuilder.tsx:1549` and `PlacesAutocomplete` rendering only skimmed; mobile app reviewed from source only (no `eas.json`); react-router redirect behaviour reasoned from library source, not executed.

**database-rls:** Auth MFA, OTP expiry and password-policy values in production; exhaustive set-diff of repo versus prod migration versions (counts, min/max, visual match only); `query_logs` and `pg_cron` not checked; no write probe on any table (DB-01 impact inferred from grants); performance advisors not run; whether the gateway auto-provisions tenants for self-signed-up Supabase users; anon JWT expiry and claims not decoded.

**traffic-ops:** Vercel firewall config, attack status and Security Review (F-12 was never red-teamed; the MCP returned 404); public edge abuse counts (Hobby keeps 1 hour; Railway logs inaccessible); Railway env and log retention; Supabase `auth_logs` not exposed; live rate-limit bypass not exercised (no load allowed); Maps key restrictions; web project runtime logs not queried; auth routes proven from code only (no POSTs sent).

## Retired document

Retire-to-write: `.planning/debug/resolved/serper-403-forbidden.md` is deleted by this change. It held two live-looking third-party API keys at HEAD (SC-02) and nothing links to it. Recovery commit: `566d46f27` (the last `origin/main` commit that touched it; first added in `dcd1625fb`). The keys are still readable at those commits and must be treated as exposed regardless (Founder actions 2).

## Executable claims

Nine statically checkable open claims for this register are in `.planning/decisions/claims.d/docs-sec-audit-2026-12-04.jsonl` (ADR 0240). Each states the fixed shape and was checked to fail on `main` and, where a fix PR exists, to hold on that PR's branch (SEC-AC12 has no PR yet); each fix PR must flip its row to `resolved` in the same change (`check_decision_claims.sh` fails an open claim that already holds).
