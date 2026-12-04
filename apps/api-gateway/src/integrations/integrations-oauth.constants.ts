export type IntegrationProvider = "google" | "microsoft";
export type IntegrationId =
  | "google_drive"
  | "excel"
  | "gmail_send"
  | "gmail_read"
  | "gmail_read_all";

export interface ScopeDisclosure {
  /** The raw scope string sent to the provider. */
  scope: string;
  /** Plain-language description shown on the authorization page. */
  label: string;
  /** Why the app needs it — users approve reasons, not scope URLs. */
  reason: string;
}

/**
 * What happens to what we fetch, in the four questions a person actually has.
 *
 * A scope list answers "what may this app touch?" and stops there. The founder's
 * rule for the read grant (2026-09-04) is that *everything valuable is welcome
 * but no person's privacy is touched by surprise*, and "by surprise" is decided
 * by the three questions a scope URL cannot answer: what we deliberately do NOT
 * fetch even though the scope would permit it, where what we do fetch is
 * written, and who can then read it.
 *
 * REQUIRED on every definition, not optional. An optional field would be
 * present on the one grant whose author thought about it and absent on the
 * others, and a reader cannot tell "this grant stores nothing" from "nobody
 * wrote the sentence" — which is this repo's named cardinal fault applied to a
 * consent screen. `gmail-read-asks-for-one-thing.spec.ts` fails the
 * build if any of the four is blank.
 */
export interface DataHandlingDisclosure {
  /** What is actually fetched, in words. Narrower than the scope, usually. */
  reads: string;
  /** What the scope would permit and we deliberately never ask for. */
  doesNotRead: string;
  /** Where what is fetched is written, named as a table or a store. */
  landsIn: string;
  /** Who can then read it, and who cannot. */
  visibleTo: string;
  /**
   * How long what is fetched is kept, and what a disconnect does to it
   * (ADR 0118, retention, decided 2026-09-05).
   *
   * The FIFTH question, and required like the other four. It is the one a scope
   * list is furthest from answering and the one every retention regime here
   * actually asks for in words: GDPR Art. 5(1)(e) wants the purpose the period
   * is tied to, and CCPA Cal. Civ. Code s.1798.100(a)(3) wants "the length of
   * time... or, if that is not possible, the criteria used to determine that
   * period". A grant that keeps nothing says so here; that is a real answer and
   * a different one from silence.
   *
   * The NUMBER is not here, because it is per-house and changes quarterly.
   * `GET /communications/retention/disclosure` serves the figure and its
   * derivation; this field is the rule the figure is an instance of.
   */
  keptFor: string;
  /**
   * The delivery notices a reading grant asks Gmail for (r109 mail-gap g1,
   * DD-r109-11 narrowed, r110 mail-fix item 4). A grant reads notices ONLY
   * when the words its person consented to carry this sentence: the reader
   * checks the grant's own consent receipt (`house-inbox-notice-terms.ts`),
   * so a grant consented to before this field existed is never widened.
   */
  notices?: string;
}

export interface IntegrationDefinition {
  id: IntegrationId;
  provider: IntegrationProvider;
  label: string;
  providerLabel: string;
  description: string;
  scopes: ScopeDisclosure[];
  /** What we never ask for, stated explicitly to make the grant legible. */
  notRequested: string[];
  /** What happens to what we fetch. Rendered under the scope list. */
  dataHandling: DataHandlingDisclosure;
}

/**
 * Single source of truth for integration scopes, shared by the consent screen
 * and the authorization redirect. The UI must never invent its own scope list:
 * if the disclosure and the request drift apart, the consent is meaningless.
 *
 * Scopes are deliberately the narrowest that can do the job — `drive.file` and
 * `Files.ReadWrite` limit us to files the app itself creates or the user picks,
 * rather than the user's whole Drive/OneDrive.
 */
export const INTEGRATION_DEFINITIONS: Record<
  IntegrationId,
  IntegrationDefinition
> = {
  google_drive: {
    id: "google_drive",
    provider: "google",
    label: "Google Drive",
    providerLabel: "Google",
    description:
      "Save exports, menu scans, and this restaurant's own archived copy of its vendor mail to a folder in your Drive.",
    scopes: [
      {
        scope: "https://www.googleapis.com/auth/drive.file",
        label: "Create and manage files Mudavym puts in your Drive",
        reason:
          "Lets us write inventory exports and scanned menus to Drive, and — if this restaurant turns it on — its own archived copy of the vendor mail it receives. Limited to files Mudavym creates: your existing documents stay invisible to us, and so does everything this app did not write.",
      },
      {
        scope: "openid",
        label: "Confirm which Google account you connected",
        reason:
          "So Settings can show the account name and you can spot a wrong-account connection.",
      },
      {
        scope: "email",
        label: "Read your Google account email address",
        reason: "Shown in Settings as the connected account.",
      },
    ],
    notRequested: [
      "Reading files you did not create with Mudavym",
      "Your Gmail messages",
      "Deleting your Drive folders",
    ],
    dataHandling: {
      reads:
        "Only files this app itself created in your Drive — the exports and menu scans it wrote — plus the email address of the Google account you connected, so the row can name it.",
      doesNotRead:
        "Anything else in your Drive. `drive.file` cannot see a document this app did not create, so there is no list, no search and no read of your own files.",
      landsIn:
        "Nothing from Drive is copied into Mudavym. The grant is used to WRITE exports out; the connected address is stored on `integration_oauth_connections.account_email`, and the tokens beside it are AES-256-GCM encrypted. If this restaurant chooses to keep its own copy of its vendor mail, THAT is written out through this same grant: every vendor reply mirrored into the restaurant's conversation book - the message body, its headers and any attachment - is written into a `Mudavym mail archive` folder in this Drive as one file per reply. It is off unless a manager or owner turns it on for the restaurant, and the restaurant's own /connections page names whose Drive it goes to.",
      visibleTo:
        "You, on /profile. A manager or owner of a restaurant this grant is recorded against sees that it exists and whose it is, and may stop the house using it — they can never read your Drive through it and can never revoke it for you.",
      keptFor:
        "Nothing from your Drive is kept, because nothing from it is copied here. What is kept is the grant row itself — the connected address and the encrypted tokens — and disconnecting drops the tokens on the spot and marks the row revoked. The files this app wrote into your Drive are yours and stay in your Drive; disconnecting does not delete them, and neither does anything else here. That is the point of the mail archive: the exported copies outlive the grant, outlive Mudavym's own retention window, and outlive this restaurant's account — Mudavym can write them and can never read, change or delete them afterwards.",
    },
  },
  /**
   * The sending mailbox (founder, 2026-09-04: "add the gmail send integration
   * now"; ADR 0118).
   *
   * ONE scope, and it is the narrowest Google publishes for this job.
   * `gmail.send` can create and send a message and can do nothing else: it
   * cannot open, list, search or label a single message in the mailbox — not
   * even the ones it sent itself. `google_drive` above lists "Your Gmail
   * messages" under `notRequested` and that stays exactly true, because reading
   * mail is not what this asks for either.
   *
   * Deliberately NOT folded into `google_drive`. Widening an existing grant's
   * scope list would send every Drive-connected person back through a consent
   * screen for a power they never agreed to, and would make "connected" mean
   * two different things depending on when you connected. A separate id gets a
   * separate row (`UNIQUE (user_id, integration_id)`, 20260826170000:144), a
   * separate consent screen, and a separate disconnect.
   *
   * NO `openid` / `email`. Those are what `google_drive` uses to learn the
   * connected address for its Settings row, and they are read scopes about the
   * person. The founder's line was the send scope and nothing else, so the
   * connected address is NOT recorded for this grant and the sender line names
   * the person who consented instead of asserting an address it never read
   * (`house-sender.service.ts`). The consequence is filed in the report as a
   * founder question rather than quietly solved by asking for one more scope.
   */
  gmail_send: {
    id: "gmail_send",
    provider: "google",
    label: "Gmail — sending only",
    providerLabel: "Google",
    description:
      "Lets this house's own letters leave from your Gmail mailbox, so the envelope matches the sign-off and the vendor's reply comes back to you.",
    scopes: [
      {
        scope: "https://www.googleapis.com/auth/gmail.send",
        label: "Send mail as you — and nothing else",
        reason:
          "A letter written on /communications is sent from your mailbox instead of the address every restaurant on this deployment shares. This scope permits sending only: it grants no ability to open, read, search or list any message in your mailbox, including the letters it sends itself.",
      },
    ],
    notRequested: [
      "Reading, searching or listing any message in your mailbox",
      "Reading even the letters sent through this connection",
      "Your drafts, labels, filters, settings or contacts",
      "Deleting or changing anything already in your mailbox",
      "Sending anything on its own — every letter is written and released by a person, and can be pulled back before it leaves",
    ],
    dataHandling: {
      reads:
        "Nothing. `gmail.send` is a one-way door: it can hand Gmail a message to send and cannot open, list or search anything, including the messages it sent itself.",
      doesNotRead:
        "Your mailbox, in every sense — inbox, sent, drafts, labels, filters, settings and contacts. Not even the address it sends from: Gmail stamps that itself, which is why the sender line names the person who consented rather than an address.",
      landsIn:
        "The letters this house writes, on `procurement_conversations`, alongside the vendor replies already there. The letter is written before it is sent and is readable in this house's conversation book from the moment it is queued.",
      visibleTo:
        "Everyone who works in this restaurant, because a letter to a vendor is the house's record and a second manager must be able to pull one back inside its two-minute window. Nobody outside this restaurant.",
      keptFor:
        "Nothing of yours is kept, because nothing of yours is read. A letter this house sent is the HOUSE's own record of what it told a vendor, and it stays on the order under this restaurant's bookkeeping retention — disconnecting the grant stops future letters leaving from your mailbox and does not erase the ones already sent, any more than closing an account unsends a letter.",
    },
  },
  /**
   * The receiving mailbox (founder, 2026-09-04: the send grant stays send-only
   * "on condition the house can also receive on its own mailbox and have the
   * whole comms there", and asked how — "a second grant, read-only,
   * house-declared and person-consented"; ADR 0118, receive half).
   *
   * ONE scope, and it is a SECOND grant rather than a second scope on
   * `gmail_send`, for the same reason `gmail_send` is not a second scope on
   * `google_drive`: `UNIQUE (user_id, integration_id)` (20260826170000:144)
   * makes an id a grant, so a separate id gets a separate consent screen, a
   * separate row and a separate disconnect. Somebody who agreed to let this
   * house's letters LEAVE from their mailbox has not thereby agreed to let it
   * READ their mailbox, and the two questions have to be asked one at a time.
   *
   * `gmail.readonly` is the narrowest scope Google publishes that can fetch a
   * message body. `gmail.metadata` is narrower still and is useless here — it
   * returns headers and labels and no body, so a vendor's price would never
   * reach the book. `gmail.modify` would let us label or archive what we read
   * and is refused: this reads and changes nothing.
   *
   * WHAT NARROWS IT BELOW THE SCOPE. `gmail.readonly` permits reading the whole
   * mailbox. The reader does not: every request it makes carries a `from:`
   * filter built from the addresses in THIS house's vendor book, and any
   * message whose From is not an exact book address is discarded before it is
   * looked at (`communications/inbox/house-inbox.service.ts`). Both bounds are
   * load-bearing — Gmail's `from:` matches display names and partial tokens, so
   * the query alone is not a guarantee. The `dataHandling` block below is what
   * the person reads before agreeing, and it says this in words.
   *
   * NO `openid` / `email`, for the same reason as the send grant: the founder's
   * line was the one scope. The house's inbox rows therefore name the person
   * who consented, never an address we never read.
   */
  gmail_read: {
    id: "gmail_read",
    provider: "google",
    label: "Gmail — reading vendor replies only",
    providerLabel: "Google",
    description:
      "Lets a vendor's reply to this house land in the house's own conversation book, instead of arriving in a mailbox only you can see.",
    scopes: [
      {
        scope: "https://www.googleapis.com/auth/gmail.readonly",
        label: "Read mail in your mailbox — used only for the vendors in this house's book",
        reason:
          "Google offers no scope that can read one sender and not another, so this is the narrowest one that can fetch a vendor's reply at all. What Mudavym actually asks Gmail for is narrower than what the scope permits: every request for vendor mail carries a from: filter built from the vendor addresses in this house's book, the one request for delivery notices carries from:(mailer-daemon OR postmaster), and a message from anyone else is discarded without being read. It can never send, label, archive or delete anything.",
      },
    ],
    notRequested: [
      "Mail from anyone who is not a vendor in this house's book — colleagues, family, your bank, everything else",
      "Anything that arrived before this house switched the reader on; it starts from the moment you consent and never looks backwards",
      "Sending mail as you, which is a separate connection you agree to separately",
      "Changing anything at all: no labelling, no archiving, no marking read, no deleting",
      "Your drafts, filters, settings, contacts or chat",
    ],
    dataHandling: {
      reads:
        "Mail from the vendor addresses in this restaurant's book, and the delivery notices below; nothing else. The book is `providers.contact_email`, `providers.primary_contact.email` and `provider_contacts.email` for this restaurant — the same list the composer may write to. An empty book means no request for vendor mail is made at all.",
      doesNotRead:
        "Every other message in your mailbox. Mail from an address that is not in the book is never fetched (the from: filter) and, if Gmail's fuzzy sender matching returns one anyway, it is discarded on arrival without its body being stored, logged or shown. Nothing that arrived before you consented is ever read: the cursor starts at the moment the grant is switched on.",
      landsIn:
        "This restaurant's conversation book — `procurement_conversations` — through the same path a reply to the shared mailbox already takes, so a house-mailbox reply and a shared-mailbox reply are the same kind of row. Attachments land in the private `vendor-attachments` store.",
      visibleTo:
        "Everyone who works in this restaurant, which is the point of the grant: a vendor reply stops being private to whoever's inbox it happened to reach. Nobody outside this restaurant, and no other restaurant on this deployment. You can disconnect at any time, and a manager can stop the house using the grant without touching it — either one stops the reading on the next run.",
      keptFor:
        "A reply is kept as two separate things. The MAIL ITSELF — the body, its headers and any attachment — is a copy of your mailbox and has a window: the longest dispute this restaurant has actually recorded, plus a margin, worked out again every quarter from this restaurant's own conversations. When it runs out, the body, headers and attachment bytes are deleted and the row says when and why. Disconnecting deletes that raw mail straight away, without waiting for the window. What the ORDER needs from the reply — a quoted price, a confirmed date, a commitment and the exact sentence it was stated in — is written onto this restaurant's own order record and stays there under the bookkeeping law of the country the restaurant is in, because that is the house's record and not a copy of your mailbox. The current figure, its derivation and the statute behind the floor are on this page.",
      notices:
        "When a letter this house sent did not arrive, Gmail writes back from mailer-daemon or postmaster. Mudavym asks Gmail for those notices too, by that sender alone, and keeps one only when Gmail checked who sent it and it names a letter this restaurant sent; then it marks that letter as did not arrive, or delayed. Any other notice is dropped unread: never stored, logged or counted. Connected before these words, a mailbox is not asked for notices until you connect it again.",
    },
  },
  /**
   * The wider receiving grant: every conversation in the mailbox, not only the
   * vendors'. A THIRD id beside `gmail_send` and `gmail_read`, for the reason
   * `gmail_read` is not a second scope on `gmail_send`: `UNIQUE (user_id,
   * integration_id)` makes an id a grant, so the wider reading gets its own
   * consent screen, its own row, its own cursor and its own disconnect.
   *
   * It asks Google for the same `gmail.readonly` scope; what differs is the
   * promise made to the person, and a grant counts by what its person read and
   * accepted. A person who agreed to `gmail_read` agreed to the vendor-only
   * words, so that grant is NEVER widened in place: the reader bounds it by the
   * vendor book exactly as before until the same person connects this one.
   * Founder delegation 2026-11-19, forks (a) and (b).
   */
  gmail_read_all: {
    id: "gmail_read_all",
    provider: "google",
    label: "Gmail — reading every conversation",
    providerLabel: "Google",
    description:
      "Lets this house's conversation book show every conversation in your mailbox from the moment you connect: vendors, team and guests.",
    scopes: [
      {
        scope: "https://www.googleapis.com/auth/gmail.readonly",
        label:
          "Reads every conversation in this mailbox: vendors, team and guests",
        reason:
          "Unlike the vendor-only connection, nothing narrows this one to the vendor book: every message that arrives after you connect, outside Gmail's Promotions, Social, Forums and Updates tabs, is filed in this house's conversation book (a vendor in the book is read wherever it lands), marked as a vendor, a team member or a guest. It can never send, label, archive or delete anything, and it never looks at mail that arrived before you connected.",
      },
    ],
    notRequested: [
      "Anything that arrived before you connected; it starts from the moment you consent and never looks backwards",
      "Spam and trash",
      "Gmail's Promotions, Social, Forums and Updates tabs, except for a vendor in the book, whose mail is read wherever it lands",
      "Sending mail as you, which is a separate connection you agree to separately",
      "Changing anything at all: no labelling, no archiving, no marking read, no deleting",
      "Your drafts, filters, settings, contacts or chat",
    ],
    dataHandling: {
      reads:
        "Every message that reaches this mailbox after you connect, whoever it is from, outside Gmail's Promotions, Social, Forums and Updates tabs; a vendor in the book is read wherever it lands. Each one is marked as a vendor (the sender is in this restaurant's vendor book), a team member (the sender is a member of this restaurant) or a guest (anyone else).",
      doesNotRead:
        "Anything older than the moment you connected, spam, trash, Gmail's Promotions, Social, Forums and Updates tabs (except a vendor in the book), your drafts, filters, settings, contacts and chat. Nothing is ever changed in your mailbox.",
      landsIn:
        "This restaurant's conversation book, `procurement_conversations`, with who it was from and who it was sent to. A vendor's reply takes the same path a shared-mailbox reply takes; a team or guest message is filed with no order and no vendor, and never starts an automatic reply.",
      visibleTo:
        "Vendor mail: everyone who works in this restaurant. Team and guest mail: the restaurant's owner and managers only. Nobody outside this restaurant, and no other restaurant on this deployment. You can disconnect at any time, and a manager can stop the house using the grant without touching it; either one stops the reading on the next run.",
      keptFor:
        "A vendor reply is kept as the vendor-only connection keeps it: the raw mail has a window and the order's own facts stay on the order. A team or guest message has no order, so it is deleted whole, with its attachments, when the window runs out. Disconnecting deletes every team and guest message this connection filed straight away, without waiting for the window, and so does every reply this house wrote to a letter that connection filed, even while another wide connection of this house is on. Vendor replies stay while this house still has the vendor-only connection switched on, because that connection would have stored them anyway; when all mail reading is disconnected, the vendor raw mail is deleted straight away too.",
      notices:
        "When a letter this house sent did not arrive, Gmail writes back from mailer-daemon or postmaster. Mudavym asks Gmail for those notices too, by that sender alone, and keeps one only when Gmail checked who sent it and it names a letter this restaurant sent; then it marks that letter as did not arrive, or delayed. Any other notice is dropped unread: never stored, logged or counted. Connected before these words, a mailbox is not asked for notices until you connect it again.",
    },
  },
  excel: {
    id: "excel",
    provider: "microsoft",
    label: "Microsoft Excel",
    providerLabel: "Microsoft",
    description: "Export inventory and reports to Excel on OneDrive.",
    scopes: [
      {
        scope: "Files.ReadWrite",
        label: "Create and edit workbooks in your OneDrive",
        reason:
          "Lets us write report workbooks and update them in place instead of making a new file every export.",
      },
      {
        scope: "User.Read",
        label: "Read your basic Microsoft profile",
        reason: "Shown in Settings as the connected account.",
      },
      {
        scope: "offline_access",
        label: "Keep the connection alive",
        reason:
          "Lets scheduled exports run without asking you to sign in to Microsoft every hour.",
      },
    ],
    notRequested: [
      "Reading your Outlook mail",
      "Access to your organisation's SharePoint sites",
      "Sending mail as you",
    ],
    dataHandling: {
      reads:
        "Workbooks this app writes to your OneDrive, and your basic Microsoft profile so the row can name the connected account.",
      doesNotRead:
        "Your Outlook mail, your calendar, your organisation's SharePoint sites. `Files.ReadWrite` is scoped to your own OneDrive and this app only opens the workbooks it wrote.",
      landsIn:
        "Nothing from OneDrive is copied into Mudavym. The grant is used to WRITE report workbooks out; the connected profile name is stored on `integration_oauth_connections.account_email` and the tokens beside it are AES-256-GCM encrypted.",
      visibleTo:
        "You, on /profile. A manager or owner of a restaurant this grant is recorded against sees that it exists and whose it is, and may stop the house using it — never read through it, never revoke it for you.",
      keptFor:
        "Nothing from OneDrive is kept, because nothing from it is copied here. What is kept is the grant row — the connected profile name and the encrypted tokens — and disconnecting drops the tokens on the spot and marks the row revoked. The workbooks this app wrote into your OneDrive are yours and stay there; disconnecting does not delete them.",
    },
  },
};

export const INTEGRATION_IDS = Object.keys(
  INTEGRATION_DEFINITIONS,
) as IntegrationId[];

/**
 * The grants that MIRROR a person's mail into this house's conversation book,
 * and are therefore the grants whose revocation deletes raw mail (ADR 0118,
 * retention, decided 2026-09-05).
 *
 * A LIST AND NOT A PREDICATE ON THE ID. `gmail_send` is a Gmail grant and
 * mirrors nothing — it hands Gmail a message and cannot read one back
 * (`dataHandling.reads` above says so). A rule like "any id starting with
 * gmail_" would delete on revoking the sending grant, which stores no raw mail
 * to delete and would make the consent screen's promise describe an act that
 * never happens. Adding a mirroring grant means adding it here; the retention
 * disclosure route serves this list as `appliesTo`, so the consent screen never
 * hard-codes it either.
 */
export const MIRRORING_INTEGRATION_IDS: IntegrationId[] = [
  "gmail_read",
  "gmail_read_all",
];

export function isIntegrationId(value: string): value is IntegrationId {
  return Object.prototype.hasOwnProperty.call(INTEGRATION_DEFINITIONS, value);
}

export function isIntegrationProvider(
  value: string,
): value is IntegrationProvider {
  return value === "google" || value === "microsoft";
}

/** Google needs offline_access expressed as access_type, not as a scope. */
export function scopeStringFor(definition: IntegrationDefinition): string {
  return definition.scopes.map((s) => s.scope).join(" ");
}
