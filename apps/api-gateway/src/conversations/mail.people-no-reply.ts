/**
 * Clear many waiting people at once (r114 mail-gap g4). The Waiting view
 * chooses up to 50 people and says "No reply needed" once; Undo takes back
 * exactly the marks that press made.
 *
 * Session's calls (founder delegated 2026-11-07):
 * - ONE SQL CALL DECIDES WHAT IS MARKED, through the list's own waiting rule
 *   (`mail_thread_states.waiting`), and returns the ids it marked as one value.
 *   Rejected: reading the waiting letter ids over PostgREST and marking them
 *   one by one (the 1000-row cap would silently leave a big vendor waiting,
 *   and a letter that landed between the read and the mark would be silenced).
 * - UNDO NAMES IDS, not "the last press". Rejected: a batch token (a new
 *   column and a second notion of "a mark"); the ids are what the press
 *   returned, and the SQL only takes back this house's marks among them, so a
 *   forged id can do no more than DELETE /mail/letters/:id/no-reply-needed.
 * - Only vendor people can wait (team and guest are never waiting, list SQL
 *   20290406105700); any other key is ignored, not an error, so a stale
 *   choice never fails the whole press.
 * - Owners and managers only, refused before any read.
 */
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { UUID_RE, withholdsHouseLetters } from "./mail.read-rules";

export const PEOPLE_NO_REPLY_RPC = "mail_people_mark_no_reply";
export const PEOPLE_UNMARK_RPC = "mail_people_unmark_no_reply";
export const PEOPLE_NO_REPLY_MAX = 50;
/** 50 people, each with many waiting threads; the body is still well under the JSON limit. */
export const PEOPLE_UNDO_MAX = 20_000;

export const PEOPLE_NO_REPLY_NOT_YOURS =
  "Only the house's owner or a manager can say people need no reply.";
export const PEOPLE_NO_REPLY_BAD =
  "Choose between one and 50 people.";
export const PEOPLE_UNDO_BAD = "Nothing to take back.";
export const PEOPLE_NO_REPLY_FAILED =
  "The marks could not be saved just now, so nothing changed. Try again.";
export const PEOPLE_UNDO_FAILED =
  "The marks could not be taken back just now. Try again.";

type Db = { rpc: (fn: string, args: Record<string, unknown>) => any };

export interface MailPeopleNoReplyAnswer {
  /** Per person key, the letter ids this press marked; a person with none is left out. */
  marked: Record<string, string[]>;
  /** How many people stopped waiting. */
  people: number;
}

export interface MailPeopleUndoAnswer {
  /** The marks taken back (only this house's, only among those named). */
  unmarked: string[];
}

const VENDOR = "vendor:";

/** The vendor ids named by `vendor:<uuid>` keys, lower case, each once; other keys dropped. */
export function vendorIdsOf(keys: unknown): string[] | null {
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > PEOPLE_NO_REPLY_MAX) {
    return null;
  }
  const out = new Set<string>();
  for (const k of keys) {
    if (typeof k !== "string" || !k.startsWith(VENDOR)) continue;
    const id = k.slice(VENDOR.length).trim().toLowerCase();
    if (UUID_RE.test(id)) out.add(id);
  }
  return [...out];
}

function idList(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string" && UUID_RE.test(x))
    : [];
}

export async function markPeopleNoReply(
  db: Db,
  houseId: string,
  callerRole: string | null | undefined,
  userId: string | null | undefined,
  body: { keys?: unknown },
): Promise<MailPeopleNoReplyAnswer> {
  if (withholdsHouseLetters(callerRole)) {
    throw new ForbiddenException(PEOPLE_NO_REPLY_NOT_YOURS);
  }
  const ids = vendorIdsOf(body?.keys);
  if (ids === null) throw new BadRequestException(PEOPLE_NO_REPLY_BAD);
  if (ids.length === 0) return { marked: {}, people: 0 };
  const { data, error } = await db.rpc(PEOPLE_NO_REPLY_RPC, {
    p_restaurant_id: houseId,
    p_provider_ids: ids,
    p_marked_by: typeof userId === "string" && UUID_RE.test(userId) ? userId : null,
  });
  if (error) throw new ServiceUnavailableException(PEOPLE_NO_REPLY_FAILED);
  const raw = Array.isArray(data) ? data[0] : data;
  const marked: Record<string, string[]> = {};
  if (raw && typeof raw === "object") {
    for (const [pid, list] of Object.entries(raw as Record<string, unknown>)) {
      // Only the vendors asked for: an answer naming another is not believed.
      if (!ids.includes(pid.toLowerCase())) continue;
      const got = idList(list);
      if (got.length > 0) marked[`${VENDOR}${pid.toLowerCase()}`] = got;
    }
  }
  return { marked, people: Object.keys(marked).length };
}

export async function unmarkPeopleNoReply(
  db: Db,
  houseId: string,
  callerRole: string | null | undefined,
  body: { ids?: unknown },
): Promise<MailPeopleUndoAnswer> {
  if (withholdsHouseLetters(callerRole)) {
    throw new ForbiddenException(PEOPLE_NO_REPLY_NOT_YOURS);
  }
  const raw = body?.ids;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PEOPLE_UNDO_MAX) {
    throw new BadRequestException(PEOPLE_UNDO_BAD);
  }
  const ids = [...new Set(idList(raw).map((x) => x.toLowerCase()))];
  if (ids.length === 0) throw new BadRequestException(PEOPLE_UNDO_BAD);
  const { data, error } = await db.rpc(PEOPLE_UNMARK_RPC, {
    p_restaurant_id: houseId,
    p_conversation_ids: ids,
  });
  if (error) throw new ServiceUnavailableException(PEOPLE_UNDO_FAILED);
  const out = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : data;
  return { unmarked: idList(out) };
}
