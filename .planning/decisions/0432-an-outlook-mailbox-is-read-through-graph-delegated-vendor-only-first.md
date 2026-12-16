# 0432 — An Outlook mailbox is read through Graph, delegated, vendor-only first

- **Status:** Proposed. This is the session's call under the founder's 2026-11-07 /goal (forks delegated). A lock is the founder's. **No code ships until this ADR is approved.**
- **Date:** 2026-12-12
- **Decider:** Aldemir (founder). A session never locks a decision.
- **Keywords:** outlook, microsoft 365, graph, Mail.Read, entra, publisher verification, house inbox, consent, revoke, tenant isolation, outlook_read
- **Links:** [[0118-the-house-writes-its-own-mail]] (the house has two Gmail grants, read and send; revoking a read grant deletes the mail it mirrored), DD-r114-16, DD-r115-12, sw-walk `r114/GAP-mail-gap-r114.md` g2, `r114/BUILD-mail-gap-r114.md:43,46`

## Context

A house on Gmail can let Mudavym read its own inbox (`gmail_read`, `gmail_read_all`, ADR 0118). A house on Outlook or Microsoft 365 cannot. Its only route is to forward mail to the Mudavym address (`apps/web/src/pages/communications/next/MailArrival.tsx`). So the vendor mail that arrives at the house's own address never reaches the book unless someone forwards it by hand, and the book shows the Mudavym address instead of the house's own.

The OAuth path for Microsoft already exists:
- `IntegrationProvider = "google" | "microsoft"` (`apps/api-gateway/src/integrations/integrations-oauth.constants.ts:1`).
- The `excel` grant already goes through `login.microsoftonline.com/${MICROSOFT_TENANT_ID ?? "common"}` (`integrations-oauth.service.ts:441,805`).
- Every mail grant today is Google.

The constants file makes every grant answer five questions in words, and a spec fails the build if one is blank (`DataHandlingDisclosure`, constants:35-69). This ADR answers them for Outlook before any code is written.

## The forks and the session's call on each

### F1. How Mudavym reaches the mailbox

1. **Microsoft Graph, delegated, `/me` only (CHOSEN).** The person signs in and consents for their own mailbox. Mudavym reads `/me/mailFolders/inbox/messages` and nothing else.
2. **Graph app-only (client credentials, the `Mail.Read` application permission). Rejected.**
   - It reads every mailbox in the whole tenant. A tenant admin must consent.
   - Narrowing it takes an Exchange `ApplicationAccessPolicy` set in PowerShell, which a restaurant's IT cannot be expected to run.
   - It does not work for personal outlook.com accounts.
   - One manager's click would hand Mudavym every colleague's mail. The ADR 0118 rule that a person consents for their own mailbox would be gone.
3. **IMAP with OAuth (`IMAP.AccessAsUser.All`). Rejected.**
   - That scope is read and write: IMAP can move, flag and delete. No scope makes IMAP read-only at Microsoft.
   - It needs a long-lived socket per mailbox, and many tenants turn IMAP off.
4. **An Outlook forwarding rule to the Mudavym address. Rejected as the connect path; it stays as today's fallback.**
   - Exchange Online blocks automatic external forwarding by default (the outbound spam policy).
   - For Mudavym to create the rule it would need `MailboxSettings.ReadWrite`, a write scope.
   - Forwarded letters lose the house's own address, which is the very gap this ADR closes.
5. **EWS. Rejected.** Microsoft has announced that EWS is being retired in Exchange Online.

### F2. What scope is asked for

- **Asked:** `Mail.Read`, `User.Read` (to name the connected account, as `excel` does), and `offline_access` (so the reader runs without a sign-in every hour).
- **`Mail.ReadBasic` rejected.** It has no body and no attachments, so a vendor's invoice or price list would arrive empty.
- **`Mail.Read.Shared` (shared mailboxes) rejected for now.** It is a later item with its own words: it reads a mailbox that is not the consenting person's own.
- **`Mail.Send` is out of scope.** Sending is a separate grant with separate consent, as `gmail_send` is (ADR 0118).
- `Mail.Read` lets an app read every folder. Microsoft has no narrower scope. Narrowing to the Inbox is Mudavym's promise, and the consent words say so plainly, exactly as `gmail.readonly` is narrowed in words today.

### F3. Which grant comes first

1. **`outlook_read`, vendor-only, the analogue of `gmail_read` (CHOSEN, first).** It reads only mail from addresses in this house's vendor book.
2. **`outlook_read_all`, the analogue of `gmail_read_all`. Deferred**, with its own amendment to this ADR. Trigger: one live tenant reading cleanly through `outlook_read` for 14 days.
   - The deferral is not caution for its own sake. The wide grant needs one fork this session cannot settle on documents alone: what stands in for Gmail's Promotions, Social, Forums and Updates bound.
   - **Focused/Other (`inferenceClassification`) is rejected as that stand-in** (r114 brief).
     - Other is Microsoft's per-person ranking, not a category of bulk mail, so real guest bookings land there.
     - Focused Inbox can be off for a person or a whole tenant.
     - Treating Other as Promotions would drop real guests while seeming to work.

### F4. How the vendor-only reader reads (this departs from DD-r114-16, which said "Graph delta")

1. **A filtered list (CHOSEN).**
   - The request is `GET /me/mailFolders/inbox/messages?$filter=receivedDateTime ge {cursor} and (from/emailAddress/address eq 'a@x' or ...)&$orderby=receivedDateTime asc`.
   - The addresses come from this house's vendor book, chunked as the Gmail reader chunks them (`house-inbox.service.ts:156-172`).
   - Every result is then checked exactly against the book before its body is published, logged or stored. This is the same two-bound design as `house-inbox.service.ts:56-67`.
   - An empty book sends no request.
2. **Graph delta (`/inbox/messages/delta`). Rejected for this grant.** This was checked against learn.microsoft.com/graph/delta-query-messages on 2026-12-12:
   - Delta's only `$filter` is `receivedDateTime ge|gt`.
   - It has no `$search`.
   - A filtered delta returns at most 5,000 messages.
   - An unfiltered first round lists the whole folder.
   - So a vendor-only grant built on delta would list the sender of every message in the inbox. The consent sentence "mail from anyone else is never fetched" would be false at the query, and the post-check would be the only bound.
   - Delta stays the right tool for `outlook_read_all`, which reads everything anyway.
3. **Graph change notifications (webhooks). Rejected for v1.**
   - Message subscriptions lapse within days and need a public renewal job.
   - Gmail push for the house inbox is being built only now (DD-r115-11). Outlook push follows that pattern once it is proven.
   - v1 polls at the Gmail reader's cadence.

Read details the build must keep:
- Every request sends `Prefer: IdType="ImmutableId"`, so a letter moved between folders keeps one id. The published message id is that immutable id, so the shared inbound path's dedupe holds.
- `receivedDateTime` has one-second precision, so the cursor uses `ge`, and the boundary second is de-duplicated by id.
- The first tick for a grant SEEDS the cursor at `now` and reads nothing. Nothing from before consent is ever read (parity with `house_inbox_cursors.started_at`).
- Publishing is `email.inbound.received` stamped with the grant's `restaurant_id` and `source: "house-outlook"`. It takes the same `handleInboundEmail` path as Gmail. No second write path.

### F5. Where the cursor lives

1. **A new table, `house_outlook_cursors` (CHOSEN).**
   - Columns: `connection_id` (PK, FK to `integration_oauth_connections` ON DELETE CASCADE), `restaurant_id` NOT NULL, `last_received_at timestamptz`, `last_message_id text`, `started_at`, `ms_user_id text` (Graph `/me.id`, which names the mailbox exactly), `last_read_at`, `last_error`, and last-run counts.
   - RLS on, `service_role` only, `anon`/`authenticated` revoked. It enters the grants guard.
   - It holds no subject, no sender and no body.
2. **Reusing `house_inbox_cursors`. Rejected.**
   - Its operative column is Gmail's `last_internal_date BIGINT NOT NULL`, and its comments say Gmail.
   - Sharing the table would let the Gmail reader pick up an Outlook row.

## The five questions, answered: the consent words

These strings are the `outlook_read` entry the grant PR copies verbatim into `INTEGRATION_DEFINITIONS`. The consent receipt hashes them (`integration-consent.service.ts`, `digest: hashCallArgs(snapshot)`). Changing a word later makes a consented person hold again.

- **label:** "Outlook — vendor replies to this house"
- **description:** "Lets this house's conversation book show the replies your vendors send to your own Outlook or Microsoft 365 address."
- **scopes:**
  - `Mail.Read`: "Read mail in your mailbox". Reason: "Microsoft has no narrower permission. Mudavym only ever asks for mail in your Inbox from an address in this restaurant's vendor book, and only mail that arrives after you connect. It can never send, move, flag or delete anything."
  - `User.Read`: "Read your basic Microsoft profile". Reason: "So this page can name the connected account."
  - `offline_access`: "Keep the connection alive". Reason: "So replies keep arriving without you signing in to Microsoft every hour."
- **notRequested:**
  - "Anything that arrived before you connected"
  - "Mail from anyone who is not in this restaurant's vendor book"
  - "Any folder but your Inbox: no Sent Items, no Junk, no archive"
  - "Your calendar, contacts, files or Teams"
  - "Sending mail as you"
  - "Changing anything in your mailbox"
- **reads:** "Mail that reaches your Inbox after you connect from an address in this restaurant's vendor book: the letter, its headers and its attachments. Mudavym asks Microsoft only for those senders, so mail from anyone else is never fetched."
- **doesNotRead:** "Anything older than the moment you connected, any other sender, any other folder, and your calendar, contacts and files. Nothing in your mailbox is ever changed."
- **landsIn:** "This restaurant's conversation book, `procurement_conversations`, on the vendor's thread, exactly as a reply to the Mudavym address lands. The tokens are kept on `integration_oauth_connections`, AES-256-GCM encrypted."
- **visibleTo:** "Everyone who works in this restaurant sees the vendor's letter, as they see every vendor letter. Nobody outside this restaurant, and no other restaurant on this deployment. You can disconnect at any time. A manager can stop the house using the grant without touching it."
- **keptFor:** "A vendor letter is kept as a reply to the Mudavym address is kept: the raw mail for this house's window, and the order's own facts stay on the order. Disconnecting stops the reading at once and deletes the raw mail this connection filed, unless another mail-reading connection of this house would have filed it anyway. Microsoft keeps listing Mudavym on your account until you remove it there. For a work or school account that is myapplications.microsoft.com; for a personal account it is account.live.com/consent/Manage."
- **Before the redirect, while publisher verification is pending:** "Microsoft will show Mudavym as an unverified app until our verification with Microsoft is finished. If your organisation lets only verified apps in, Microsoft will ask for your IT admin's approval."

## Token storage and revoke

- **Storage.** Tokens go where `excel`'s go: `integration_oauth_connections.access_token_encrypted` and `.refresh_token_encrypted`, through `TokenCryptoService` (`integrations-oauth.service.ts:903-905`).
  - Microsoft rotates the refresh token on use. `getAccessToken` already stores the rotated one (`refresh_token_encrypted: refreshed.refresh_token ? encrypt(...) : old`).
  - The reader gets tokens only through `getAccessToken`, the single door.
- **Revoke from Mudavym.** Microsoft has no per-token revoke for delegated grants. `revokeAtProvider` calls Google only, and its comment says so (`integrations-oauth.service.ts:1348-1360`). The CLAIMS fragment pins this.
  - Disconnect therefore: drops both tokens and sets `revoked_at` (the stop is real, because Mudavym can no longer mint a token); then deletes the mirrored mail through `sweepForRevokedGrant`. For that, `outlook_read` is added to `MIRRORING_INTEGRATION_IDS` (constants:388), the list the retention route serves as `appliesTo`.
  - The words above tell the person where to remove the app at Microsoft.
- **Revoke at Microsoft.** A person can remove consent, or an admin can remove the enterprise app. The next refresh then returns `invalid_grant`.
  - The reader stops and the row says: "Microsoft no longer lets Mudavym read this mailbox. Connect it again, or disconnect it to delete what it filed."
  - **Automatic deletion on `invalid_grant` is rejected.** A Conditional Access block or a password reset produces the same error, and deleting the book on a transient policy would destroy real records. The deletion stays tied to the person's own disconnect, which is what the consent words promise.

## Tenant isolation

- **Between restaurants on Mudavym:**
  - Only an owner or manager of the house can declare the grant (`assertCanManageRestaurant`, `integrations-oauth.controller.ts:128`).
  - The grant row, the cursor row and every published event carry that `restaurant_id`.
  - The address filter is built from that house's book only.
  - Disconnecting from another house is refused before anything is revoked (`integrations-oauth.service.ts:1252-1290`).
  - The reader spec must prove "another house never": house B's vendor letter in A's mailbox is not filed in B, and A's grant is never read for B.
- **Between Microsoft tenants:**
  - The authority stays `common`, so both Microsoft 365 work accounts and personal outlook.com accounts can connect. Restaurants use both.
  - `ms_user_id` (Graph `/me.id`) is stored at seed, so the row names the exact mailbox even if its address is renamed.
  - Mudavym never calls `/users/{id}`. Only `/me`.

## The founder step no session can do

- **Register the app.** Register (or extend) the Microsoft Entra app as multi-tenant, with personal accounts allowed. Redirect URI = `MICROSOFT_INTEGRATION_CALLBACK_URL`. Add the delegated permissions `Mail.Read`, `User.Read` and `offline_access`.
- **Complete publisher verification.** It needs a verified Microsoft partner (Cloud Partner Program) ID tied to the app's publisher domain, done in the founder's Microsoft account.
- **Until verification is done:**
  - Microsoft's consent screen shows Mudavym as **unverified**.
  - Tenants whose user-consent policy admits only verified publishers will route the person to admin approval.
  - Mudavym says so in its own words before the redirect (above). It never hides or fakes the state.
- **Flag.** The grant ships behind a default-off flag, `enable_house_outlook_read`. It is separate from `enable_house_inbox_read`, so turning on Gmail reading never starts Outlook reading. No live tenant until the founder has registered the app.

## Build order, only after approval

All PRs are DRAFTs, each 30K or less, stacked.
1. **Migration:** `house_outlook_cursors` (F5), with a pgtest proving RLS on and no client grants.
2. **Grant:** the `outlook_read` entry with the words above. Add it to `MIRRORING_INTEGRATION_IDS` and the flag registry. The Connections row names Outlook. Specs: `gmail-read-asks-for-one-thing`-style blank-field guard; the revoke sweep extended in `revoking-deletes-the-mirrored-mail.spec.ts`.
3. **Reader:** `house-outlook-inbox.service.ts` (F4). Spec `house-outlook-inbox.spec.ts`: seed reads nothing; the filter carries only book addresses; the exact post-check discards a non-book sender; the boundary second is de-duplicated; the cursor moves only after publish; `invalid_grant` stops without deleting; another house never.

## Kill attempt on this decision

- **"Forwarding already brings vendor mail in, so this is not needed."** It does not show the house's own address, and tenants block external forwarding by default. The decision survives.
- **"The brief said delta, so follow the brief."** Delta cannot filter by sender (F4). The brief's own consent sentence would be false at the query. The departure is deliberate and stated here.
- **"Vendor-only is too narrow to be worth a founder step."** Vendors write first to the house's known address all the time: invoices, price lists, confirmations. That is the gap g2 named. The wide grant follows once one tenant proves the path.
- **"`$filter` on `from` with OR chains may be refused by Exchange as inefficient."** This is unproven both ways, because this session made no live Graph call. The reader PR must chunk small (the Gmail reader's size or less), treat a 400 `InefficientFilter` as "halve the chunk and retry", and say so in its spec. **This is the one risk left open by evidence**, and it is named so the reader PR measures it.

## Consequences

- **Easier:** an Outlook house gets its vendor replies at its own address. The consent words, the revoke and the retention reuse the Gmail machinery, with no second write path.
- **Harder or given up:**
  - Shared mailboxes, team and guest mail, Sent Items and Outlook push all wait for later items.
  - The founder carries a Microsoft verification step.
  - Until it is done, some tenants need their admin's approval.
- **Revisit when:**
  - `InefficientFilter` errors show up on the first live tenant (then consider delta plus post-check, with reworded consent).
  - 14 clean days pass on one tenant (then amend for `outlook_read_all`).
  - Microsoft ships a per-token revoke endpoint (then call it on disconnect).

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-12 | — | Created (r115 mail-fix, DD-r115-12), Proposed; nothing built |
