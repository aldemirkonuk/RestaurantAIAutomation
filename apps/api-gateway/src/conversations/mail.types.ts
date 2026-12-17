/**
 * The response shapes of GET /mail/* — the server read model behind the
 * /communications Mail tab (founder /goal 2026-11-07; sw-walk mail proposal,
 * Phase B L8, narrowed to the store that exists today).
 *
 * These names are a contract with the web lane (feat/comms-mail-tab). Adding a
 * field is safe; renaming or removing one breaks that lane.
 *
 * Every time is the ISO string Postgres returned, untouched: a cursor built
 * from it keeps microseconds, which a JS Date would drop, so a page boundary
 * between two letters in the same millisecond still holds.
 */

/** As stored on procurement_conversations.kind; team and guest are for owners and managers only. */
export type MailPersonKind = "vendor" | "team" | "guest";

/**
 * Which door a letter came in by, or that the house sent it.
 * - house_mailbox: read from a person's own mailbox under their grant.
 * - whatsapp: the house's WhatsApp line.
 * - mudavym_mail: Mudavym's shared mailbox OR the house's Mudavym address —
 *   the stored row cannot tell those two apart until an intake record exists.
 * - from_house: an outbound letter.
 */
export type MailDoor =
  | "house_mailbox"
  | "whatsapp"
  | "mudavym_mail"
  | "from_house";

/**
 * Who of the house has a thread (r111 mail-gap g2): an active owner or
 * manager. Absent when it could not be read; null when nobody has it.
 */
export interface MailHeldBy {
  name: string | null;
  /** The caller has it. */
  mine: boolean;
  at: string;
  /** The holder's user id: what a take-over or a release names as the person the caller saw. */
  by: string;
}

export interface MailPersonRow {
  /** The newest hold among this person's threads (r111 mail-gap g2). */
  heldBy?: MailHeldBy | null;
  /** `vendor:<provider uuid>` — the `with=` value of GET /mail/threads. */
  key: string;
  kind: MailPersonKind;
  /** Null for a team or guest person. */
  providerId: string | null;
  name: string | null;
  /**
   * The newest letter that passed between the house and this person; for a
   * person whose only letter has not left, that letter's time.
   */
  lastAt: string;
  /** Its first ~160 characters, without its "Subject:" line. Never a draft. */
  lastLine: string | null;
  lastDirection: "inbound" | "outbound" | null;
  /** The house owes this person a reply on at least one thread. */
  waiting: boolean;
  /** Since when, on the oldest waiting thread. Null when not waiting. */
  waitingSince: string | null;
  /** Threads that are waiting or whose order is not closed. */
  openThreads: number;
  /** Under Mine only: how many of this person's threads the caller has (`openThreads` counts all). */
  heldThreads?: number;
  channels: string[];
  newestOpenOrderId: string | null;
  newestOpenOrderNumber: string | null;
  /**
   * The newest letter came from the vendor after the newest letter of it this
   * person was shown, or they never opened it (r36 mail gap 6). Per person,
   * not per house: a colleague reading it does not make it read for you.
   * Null when the marks could not be read; never false for "unknown".
   */
  newToYou: boolean | null;
  /**
   * The stored status of the house's newest letter to this person that has
   * NOT left (queued, sending, scheduled, failed, refused, pulled back), when
   * it is newer than the last letter that passed — or the only letter there
   * is. Null otherwise. A person is never dropped from the list for having
   * only such a letter, so it can still be pulled back (QA round 16, HARM 1).
   */
  unsentStatus: string | null;
  /**
   * When the house's newest letter to this person left, when it has had no
   * answer for 72 h or more (r108 mail-gap g7); null otherwise, and always
   * null for a caller whose house letters are withheld.
   */
  awaitingSince: string | null;
  /**
   * With a search: about 140 characters of the newest letter that holds the words, centred on the
   * first match (r109 mail-gap g5). Null with no search, or when the person was found by name,
   * subject or order number only; the row then keeps its lastLine.
   */
  hitLine: string | null;
  /**
   * A thread of this person the house put off with "Not now" came back (its
   * time came, the vendor has not written since) and still waits. Cleared
   * when an owner or manager opens it.
   */
  backFromNotNow: boolean;
}

export interface MailPeoplePage {
  people: MailPersonRow[];
  /** Pass as `after=` for the next page; null on the last page. */
  next: string | null;
  /**
   * The kinds stored in this house that this caller may read: vendor always,
   * team and guest only when stored and the caller is an owner or manager.
   */
  storedKinds: MailPersonKind[];
}

export interface MailPersonRef {
  key: string;
  kind: MailPersonKind;
  providerId: string | null;
  name: string | null;
}

/** One address on a person page's "Who they are" block (r113 mail-gap g1). */
export interface MailPersonAddress {
  /** Lower-cased. */
  address: string;
  /** Letters, counted in SQL over every letter (no 1000-row cap). */
  letters: number;
  /** The newest of those letters. */
  lastAt: string | null;
}

/** A contact in the vendor book, as /vendors shows it. */
export interface MailPersonContact {
  name: string;
  email: string | null;
  phone: string | null;
  role: string | null;
  primary: boolean;
}

/** The answer to GET /mail/person (r113 mail-gap g1). */
export interface MailPersonCard {
  /** The person key asked about, normalised. */
  key: string;
  /** The house's zone for the dates; null when it has none (dates then say so). */
  zone: string | null;
  /** The addresses their letters came from, most letters first, at most 10. */
  writesFrom: MailPersonAddress[];
  /** Their letters stored before sender addresses were kept: counted, never dropped. */
  lettersWithNoAddress: number;
  /**
   * The house's own addresses their letters went to, at most 10. Null for a
   * caller who is not an owner or a manager: the connected mailboxes are
   * owners' and managers' own addresses (as a letter's Details withholds them).
   */
  writesTo: MailPersonAddress[] | null;
  /** A vendor only: the book's contacts and the orders still open with them. */
  vendor: {
    providerId: string;
    contacts: MailPersonContact[];
    /** Orders with this vendor that are not closed (ORDER_CLOSED_STATUSES), counted in SQL. */
    openOrders: number;
  } | null;
}

export interface MailThreadRow {
  /** Who of the house has this thread (r111 mail-gap g2). */
  heldBy?: MailHeldBy | null;
  /** The `key=` value of GET /mail/thread. */
  key: string;
  subject: string | null;
  /**
   * With no subject, the first letter's words the caller may read, spaces
   * folded, at most 80 characters (r114 mail-r113-3). Null with a subject.
   */
  firstWords: string | null;
  /**
   * The house has notes on this thread key and no letter (r114 mail-r113-3):
   * no counts, no direction, timed by its newest note. Never for staff.
   */
  notesOnly: boolean;
  /** Every row on the thread that is not automatic mail, drafts included. */
  messageCount: number;
  /**
   * The letters that came or went: sent or received. A draft, a queued or a
   * refused letter is on the thread but is not one of its letters (r28 mail
   * gap 14).
   */
  letterCount: number;
  lastAt: string;
  lastDirection: "inbound" | "outbound" | null;
  waiting: boolean;
  orderId: string | null;
  orderNumber: string | null;
  /**
   * The thread's newest letter came from the vendor after the newest letter of it this
   * person was shown, or they never opened it (r36 mail gap 6). Per person,
   * not per house: a colleague reading it does not make it read for you.
   * Null when the marks could not be read; never false for "unknown".
   */
  newToYou: boolean | null;
  /** Put off with "Not now" until this instant; null when it is not put off. */
  notNowUntil: string | null;
  /** Its "Not now" time came, the vendor has not written since, and it waits. */
  backFromNotNow: boolean;
  /** r114 mail-gap g1: with `q=`, whether a letter of it holds the words; absent when unknown. */
  hit?: boolean;
}

export interface MailThreadsPage {
  /** Null when `with=` names nobody this house has mail with. */
  person: MailPersonRef | null;
  threads: MailThreadRow[];
  /**
   * r114 mail-gap g1: with `q=`, every thread key of the person whose letters hold the
   * words (all pages, as the reader may read them); null when that read failed.
   */
  hits?: string[] | null;
  next: string | null;
}

export interface MailMessage {
  id: string;
  direction: "inbound" | "outbound";
  channel: string;
  /** The letter's text without its leading "Subject:" line. */
  text: string;
  aiGenerated: boolean;
  status: string | null;
  sentAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  /** Set when the original was removed under the retention rule; facts stay. */
  rawDeletedAt: string | null;
  door: MailDoor;
  /** Who the conversation is with, as stored on the letter. */
  kind: MailPersonKind;
  /** Null on a letter stored before the address was kept. */
  fromAddress: string | null;
  /** To and Cc; empty on a letter stored before they were kept. */
  toAddresses: string[];
  /**
   * r114 mail-r113-8: who was copied, kept apart from To. Null when it is not
   * known (a letter stored before Mail kept it, mail that came by the address
   * webhook) and for a caller whose house letters are withheld (staff), who
   * reads the house's addresses only as To and Cc together. Empty when the
   * letter copied nobody. `toAddresses` still holds To and Cc together.
   */
  ccAddresses: string[] | null;
  /**
   * Mail a machine wrote — an auto-reply or a bounce. Shown on the thread,
   * never counted as a letter, never the reason anyone is waiting (M-5).
   */
  automatic: boolean;
  /**
   * When an owner or manager said this letter needs no reply (r28 mail gap
   * 4); null when nobody did. Only a letter the house received is marked.
   */
  noReplyMarkedAt: string | null;
  /**
   * The files the letter carried, as stored when it arrived (r28 mail gap
   * 13): a price list, an invoice, a photo. Empty when it carried none, or
   * when the page's `attachmentsRead` is false.
   */
  attachments: MailAttachment[];
  /**
   * Set when a person filed this letter from Who is writing after it was
   * held, because the receiving server could not confirm its sender (r37
   * walk w3 M-F2; written by `fileHeldLetter` as
   * `email_headers.filed_from_held`). Null for every other letter, and when
   * the page's `heldMarksRead` is false.
   */
  filedFromHeld: MailFiledFromHeld | null;
  /**
   * Details (r108 mail-gap g8): the house mailbox a mirrored letter arrived
   * in. The connected account's address for an owner or manager; for staff,
   * or when the grant is not this house's, "a connected mailbox", never a
   * person's address. Null for every other door.
   */
  mailbox: string | null;
  /**
   * Whether an email letter's sender was checked when it arrived: DKIM or
   * DMARC passed, or neither did. Null when no check was kept (a letter stored
   * before it was), and for anything that is not inbound email.
   */
  senderCheck: "passed" | "failed" | null;
  /** The domain that signed it, when DKIM passed and named one. */
  signedBy: string | null;
  /**
   * r109 mail-gap g1: what a checked delivery notice said of a letter the
   * house sent. `did_not_arrive` for a failure (5.x.x), `delayed` while the
   * receiving side is still trying (4.x.x). Null on every other letter.
   */
  delivery: MailDelivery | null;
}

/** Who vouched for a held letter, when, and why it had been held. */
export interface MailFiledFromHeld {
  /** Why it was held, as stored: today only "sender_unconfirmed". */
  heldReason: string | null;
  /** The person's name; null when the account has no name or is gone. */
  byName: string | null;
  /** True when a person was recorded at all (a name may still be missing). */
  byRecorded: boolean;
  at: string | null;
}

export interface MailDelivery {
  state: "did_not_arrive" | "delayed";
  /** When the notice arrived. */
  at: string;
  /** The address the notice named. */
  recipient: string;
  /** The RFC 3463 status, e.g. 5.1.1. */
  status: string;
  /** The receiving server's own words, at most 300 characters. */
  said: string | null;
}

/** One file a letter carried. Opened through GET /mail/attachments/:id/link. */
export interface MailAttachment {
  id: string;
  filename: string;
  mimeType: string | null;
  sizeBytes: number | null;
  /** When the file itself was removed under the retention rule; its name stays. */
  removedAt: string | null;
  /**
   * What Receipts did with a file that arrived (r115 mail-gap g5), as the
   * intake sweep stored it. Null on a file the house sent or forwarded, whose
   * row waits for nobody, and when no outcome is stored.
   */
  fate: MailFileFate | null;
}

/** `conversation_attachments.ingest_state`, migration 20270729100800. */
export const MAIL_FILE_STATES = [
  "pending",
  "ingested",
  "duplicate",
  "failed",
  "not_a_document",
  "backlog",
] as const;

export interface MailFileFate {
  state: (typeof MAIL_FILE_STATES)[number];
  /**
   * The paper in Receipts it became, or the one already on file that holds
   * it. Null when there is none, or when it is not this house's.
   */
  documentId: string | null;
  /** False when that paper could not be read just now: no id, and not "none". */
  documentRead: boolean;
  /** Why it was not filed, in the intake's words; only when `state` is failed. */
  reason: string | null;
}

/** The answer to GET /mail/attachments/:id/link: a short-lived address. */
export interface MailAttachmentLink {
  id: string;
  filename: string;
  mimeType: string | null;
  url: string;
  /** How long `url` works, from when it was made. */
  expiresInSeconds: number;
}

/**
 * One file on a person's Files list (GET /mail/person/files, r113 g2). It
 * carries no `fate`: what Receipts did with a file (r115 mail-gap g5) is said
 * on the letter's thread page, and this read does not fetch it.
 */
export interface MailPersonFile extends Omit<MailAttachment, "fate"> {
  /** When the file was stored, else its letter's time: the list's order. */
  at: string | null;
  /** The letter that carried it: its thread is one tap away. */
  letter: {
    id: string;
    at: string | null;
    direction: "inbound" | "outbound";
    threadKey: string | null;
  };
}

/** One page of a person's files, newest first; `next` is the next page's link. */
export interface MailPersonFiles {
  key: string;
  /** The house's time zone, for the letters' dates; null when unset. */
  zone: string | null;
  files: MailPersonFile[];
  next: string | null;
}

export interface MailOrderRef {
  id: string;
  number: string | null;
  status: string | null;
}

/**
 * The house's own note on a thread (r110 mail-gap g5): read by the house,
 * never sent, never part of a letter.
 */
export interface MailThreadNote {
  id: string;
  /** At most 1000 characters, trimmed. */
  body: string;
  createdAt: string;
  /** public.users.user_id; name null when it could not be read. */
  writtenBy: { id: string; name: string | null };
  /** True when the caller wrote it: only then may they delete it. */
  mine: boolean;
}

export interface MailThreadPage {
  /** Who of the house has this thread (r111 mail-gap g2). */
  heldBy?: MailHeldBy | null;
  key: string;
  subject: string | null;
  person: MailPersonRef | null;
  order: MailOrderRef | null;
  /** Oldest to newest within the page; at most 50. */
  messages: MailMessage[];
  /** Pass as `before=` for the older page; null when this page is the oldest. */
  before: string | null;
  /**
   * The house owes this thread a reply: its newest letter is one it received
   * that nobody has answered or marked as needing no reply. Over the whole
   * thread, not this page.
   */
  waiting: boolean;
  /**
   * False when the letters' files could not be read with this page: the
   * letters are shown, and the page must say their files could not be read,
   * never that they carried none.
   */
  attachmentsRead: boolean;
  /**
   * False when whether a person filed these letters from Who is writing
   * could not be read: the page must say so, never show them as plain mail.
   */
  heldMarksRead: boolean;
  /**
   * "Not now" on a vendor thread: `on` until `until` (the thread is not
   * waiting meanwhile), or `back` once its time came. Null when not put off,
   * when the vendor wrote again since, or for a team or guest thread.
   */
  notNow: MailNotNow | null;
  /**
   * The house's notes written between this page's letters, oldest first: the
   * newest page holds every note since its oldest letter, an older page those
   * from its oldest letter up to the newer page's, and the oldest page every
   * earlier one. A thread whose letters are all gone still holds its notes.
   */
  notes: MailThreadNote[];
  /** False when the notes could not be read: say so, never "no notes". */
  notesRead: boolean;
  /**
   * The others the letter a reply answers went to (r112 g1), for an owner or a
   * manager on the newest page; absent or empty otherwise. Offered, never chosen.
   */
  alsoTo?: string[];
  /**
   * Who else in the house has seen this thread (r112 g2): current owners and managers, the viewer
   * left out, on the newest page. `[]` for a staff viewer; null when it could not be read.
   */
  seenBy?: MailSeenBy[] | null;
}

/** One owner's or manager's mark on a thread (r112 g2). */
export interface MailSeenBy {
  name: string;
  /**
   * When they were last shown the thread (mail_thread_seen.updated_at), never the
   * time of the letter they were shown through. Null when the database did not
   * say: the line then names them without a time rather than claim one.
   */
  at: string | null;
  /** Their mark reaches the thread's newest letter a person wrote in. */
  current: boolean;
}

/** The answer to POST /mail/thread/seen. */
export interface MailSeenAnswer {
  key: string;
  /** `vendor:<provider uuid>`, the thread's person. */
  with: string;
  /**
   * The newest letter of this thread now kept as seen by this person; null
   * when the thread has no letter between the house and this vendor.
   */
  seenThrough: string | null;
}

export interface MailNotNow {
  until: string;
  state: "on" | "back";
}

/** The answer to POST/DELETE /mail/thread/not-now. */
export interface MailNotNowAnswer {
  key: string;
  with: string;
  /** When it comes back; null once taken back. */
  until: string | null;
}

/** The answer to POST/DELETE /mail/letters/:id/no-reply-needed. */
export interface MailNoReplyAnswer {
  id: string;
  /** True when the letter now carries the mark. */
  marked: boolean;
}

export interface MailDoorState {
  /** The last letter stored from this door; null when none ever was. */
  lastStoredAt: string | null;
}

export interface MailSummary {
  waitingPeople: number;
  oldestWaitAt: string | null;
  /**
   * Letters in and out on the house's own day: in its own zone, else its
   * country's only zone (common/house-day.ts). NULL when the house has
   * neither — the day has no midnight, so the count is unknown, never a UTC
   * day's count (D7).
   */
  inToday: number | null;
  outToday: number | null;
  /** The zone "today" was counted in, and where it came from. */
  zone: { zone: string | null; source: "house" | "country" | "none" };
  /**
   * Letters in over the last 30 days, counted like inToday: a bounce, an
   * auto-reply or a second copy of one letter is not a letter. The Letters
   * strip's "Vendor replies · 30 days" (D6).
   */
  inLast30: number;
  /**
   * Letters held at a door. Always null today: no intake record exists until
   * the durable intake store (proposal L2), so it cannot be told — never 0.
   */
  heldAtDoor: null;
  doors: {
    houseMailbox: MailDoorState;
    whatsapp: MailDoorState;
    mudavymMail: MailDoorState;
  };
  address: {
    /** INBOUND_EMAIL_DOMAIN is set on this deployment. */
    configured: boolean;
    /** The house's active Mudavym address, if one was ever made. Never made here. */
    address: string | null;
  };
}

/** GET /mail/reminders (r112 g3): one of the caller's "Remind me if silent" letters, still unanswered. */
export type { SilentReminder as MailReminder } from "./mail.reminders";
