import { BadRequestException } from "@nestjs/common";
import type { MailDoor, MailPersonKind, MailPersonRef } from "./mail.types";

/**
 * The pure rules of the Mail read model (founder /goal 2026-11-07): who sees
 * withheld letters, what a page cursor is, how big a page is, which door a
 * letter came by, and the "Subject:" line the bridge writes on top of a
 * letter. No database here; MailService applies these to what it reads.
 */

export const MAIL_PAGE_DEFAULT = 50;
export const MAIL_PAGE_MAX = 100;
/** G9: a thread is read 50 letters at a time, however long it is. */
export const MAIL_THREAD_PAGE = 50;

const OWNER_MANAGER_ROLES = new Set(["owner", "manager"]);

/** The least trusted reading of a missing or unknown role, never the most. */
export function withholdsHouseLetters(
  role: string | null | undefined,
): boolean {
  return !(
    typeof role === "string" && OWNER_MANAGER_ROLES.has(role.toLowerCase())
  );
}

// Copied from conversations.service.ts (not exported there): `status` is
// nullable, so each test keeps the NULL rows a bare `neq` would drop.
export const WITHHOLD_HOUSE_DRAFT = "status.is.null,status.neq.HOUSE_DRAFT";
export const WITHHOLD_HOUSE_CANCELLED =
  "status.is.null,status.neq.HOUSE_CANCELLED";

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A Postgres timestamptz as PostgREST prints it (microseconds kept). */
const PG_TIME_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;
export const PERSON_KEY_RE =
  /^vendor:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** A team or guest person: the address is the rest of the key, lower-cased. */
const OTHER_PERSON_KEY_RE = /^(team|guest):([^\s:@]+@[^\s:@]+)$/i;
const SUBJECT_LINE_RE = /^\s*subject:[^\n]*(\r?\n|$)\s*/i;

export const BAD_CURSOR =
  "That page link is not one this list made. Open the mail list again from the top.";
export const READ_FAILED =
  "The mail could not be read just now. Nothing was changed; try again in a moment.";

/** One page boundary: the time and key of the last row the caller saw. */
export interface MailCursor {
  at: string;
  key: string;
}

export function encodeMailCursor(at: string, key: string): string {
  return Buffer.from(JSON.stringify([at, key]), "utf8").toString("base64url");
}

/**
 * Only for checking the date is real: Postgres may print the offset as `+00`
 * or `+0000`, which Date.parse refuses, so it is widened to `+00:00`. The
 * cursor itself keeps the string exactly as Postgres printed it.
 */
function isoForDateParse(pgTime: string): string {
  return pgTime
    .replace(" ", "T")
    .replace(
      /([+-]\d{2}):?(\d{2})?$/,
      (_m, h: string, m?: string) => `${h}:${m ?? "00"}`,
    );
}

/** Throws a 400 in words for anything this service did not make. */
export function decodeMailCursor(raw: string): MailCursor {
  let parsed: unknown;
  try {
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(raw)) throw new Error("charset");
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw new BadRequestException(BAD_CURSOR);
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 2 ||
    typeof parsed[0] !== "string" ||
    typeof parsed[1] !== "string" ||
    !PG_TIME_RE.test(parsed[0]) ||
    Number.isNaN(Date.parse(isoForDateParse(parsed[0]))) ||
    parsed[1].length === 0 ||
    parsed[1].length > 500
  ) {
    throw new BadRequestException(BAD_CURSOR);
  }
  return { at: parsed[0], key: parsed[1] };
}

/** The most a Mail search reads of what was typed (r28 mail gap 16). */
export const MAIL_SEARCH_MAX = 100;
export const SEARCH_TOO_LONG = `A search is at most ${MAIL_SEARCH_MAX} characters.`;

/**
 * What was typed into the Mail search, trimmed; null for no search. A
 * repeated `q` (an array) or one past the limit is a 400 in words, never a
 * search the caller did not ask for.
 */
export function mailSearchOf(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new BadRequestException("Search for one thing at a time.");
  }
  const q = raw.trim();
  if (!q) return null;
  if (q.length > MAIL_SEARCH_MAX) throw new BadRequestException(SEARCH_TOO_LONG);
  return q;
}

/**
 * `?kind=` on the people list: one of vendor, team, guest, or nothing (every kind). Anything else is a 400,
 * never an unfiltered list that reads as the kind being empty.
 */
export function mailKindFilterOf(raw: unknown): MailPersonKind | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (raw === "vendor" || raw === "team" || raw === "guest") return raw;
  throw new BadRequestException("Kind is vendor, team or guest.");
}

/** Default 50, clamped to 1..100. Anything that is not a whole number is a 400. */
export function clampMailLimit(
  raw: string | number | undefined | null,
): number {
  if (raw === undefined || raw === null || raw === "") return MAIL_PAGE_DEFAULT;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new BadRequestException("The page size must be a whole number.");
  }
  return Math.min(MAIL_PAGE_MAX, Math.max(1, n));
}

/** The letter without the "Subject: ..." line the bridge writes on top. */
export function stripSubjectLine(text: string | null | undefined): string {
  return (text ?? "").replace(SUBJECT_LINE_RE, "");
}

/** Which door a stored letter came by, from stored columns alone. */
export function mailDoorOf(row: {
  direction?: string | null;
  channel?: string | null;
  mirrored_by_grant_id?: string | null;
}): MailDoor {
  if ((row.direction ?? "").toLowerCase() !== "inbound") return "from_house";
  if (row.mirrored_by_grant_id) return "house_mailbox";
  if ((row.channel ?? "").toLowerCase() === "whatsapp") return "whatsapp";
  return "mudavym_mail";
}

/**
 * The channels a person's letters came by, as the list shows them. The column
 * is nullable (a letter from before it existed was mail), and the SQL's
 * array_agg keeps a NULL as an element, which the page cannot say a word for.
 * A missing or blank channel is mail, and each channel appears once.
 */
export function mailChannelsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const c of raw) {
    const name =
      typeof c === "string" && c.trim() !== "" ? c.trim().toLowerCase() : "email";
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

export function mailDirectionOf(v: unknown): "inbound" | "outbound" | null {
  const d = typeof v === "string" ? v.toLowerCase() : "";
  return d === "inbound" || d === "outbound" ? d : null;
}

export function personRef(providerId: string, name: unknown): MailPersonRef {
  return {
    key: `vendor:${providerId}`,
    kind: "vendor",
    providerId,
    name: typeof name === "string" ? name : null,
  };
}

export const SEEN_BAD_TIME =
  "Name the newest letter the thread showed, as the thread gave its time.";

/**
 * The time of the newest letter a screen showed, for POST /mail/thread/seen.
 * Kept exactly as given (Postgres keeps microseconds; a JavaScript Date would
 * drop them, and the thread would then never read as seen). Anything that is
 * not a real Postgres time is a 400 in words.
 */
export function mailSeenThroughOf(raw: unknown): string {
  if (
    typeof raw !== "string" ||
    !PG_TIME_RE.test(raw.trim()) ||
    Number.isNaN(Date.parse(isoForDateParse(raw.trim())))
  ) {
    throw new BadRequestException(SEEN_BAD_TIME);
  }
  return raw.trim();
}

/**
 * Is this row new to the person reading it (r36 mail gap 6)? Only when its
 * newest letter came from the vendor and is later than the newest letter of
 * it they were shown. A row never opened is new. `seenKnown` false means the
 * marks could not be read: then nobody can say, and the answer is null,
 * never false.
 */
export function newToYou(
  lastDirection: "inbound" | "outbound" | null,
  lastAt: unknown,
  seenThrough: unknown,
  seenKnown: boolean,
): boolean | null {
  if (!seenKnown) return null;
  if (lastDirection !== "inbound" || typeof lastAt !== "string") return false;
  if (typeof seenThrough !== "string") return true;
  const last = Date.parse(isoForDateParse(lastAt));
  const seen = Date.parse(isoForDateParse(seenThrough));
  if (Number.isNaN(last)) return false;
  if (Number.isNaN(seen)) return true;
  return last > seen;
}

/**
 * The person key a seen mark is kept under (r111 mail-gap g4):
 * `vendor:<uuid>`, `team:<address>` or `guest:<address>`, lower-cased; null
 * for anything else, so a key the list never drew (or a null provider) is
 * never sent to the marks.
 */
export function seenKeyOf(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  const vendor = PERSON_KEY_RE.exec(s)?.[1];
  if (vendor) return `vendor:${vendor.toLowerCase()}`;
  const other = otherPersonOf(s);
  return other ? `${other.kind}:${other.address}` : null;
}

/** The team or guest person a `with=` names, or null when it names none. */
export function otherPersonOf(
  raw: unknown,
): { kind: "team" | "guest"; address: string } | null {
  const m = OTHER_PERSON_KEY_RE.exec(typeof raw === "string" ? raw.trim() : "");
  if (!m || m[2].length > 320) return null;
  return {
    kind: m[1].toLowerCase() as "team" | "guest",
    address: m[2].toLowerCase(),
  };
}

/** A team or guest person as the list draws one: the address is the name. */
export function otherPersonRef(
  person: { kind: "team" | "guest"; address: string },
  name?: string | null,
): MailPersonRef {
  return {
    key: `${person.kind}:${person.address}`,
    kind: person.kind,
    providerId: null,
    // Display only (r104 mail-gap g3): the key stays kind:address; an unnamed
    // person is shown by the address.
    name: name || person.address,
  };
}

/**
 * The display name in a From header ("Jane Roe <j@x.example>") when it names
 * `address`, else null. A name that is itself an address is no name.
 */
export function fromDisplayName(from: unknown, address: string): string | null {
  if (typeof from !== "string") return null;
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (!m || m[2].trim().toLowerCase() !== address.toLowerCase()) return null;
  const name = m[1].trim();
  return name && !name.includes("@") && name.length <= 80 ? name : null;
}

/** A stored kind, read as one of the three; anything else is a vendor's. */
export function mailKindOf(raw: unknown): MailPersonKind {
  return raw === "team" || raw === "guest" ? raw : "vendor";
}
