/**
 * "Mia is writing a reply" (r114 mail-gap g3): who else has a reply composer
 * open on a Mail thread, by a 20 s heartbeat. A warning, never a lock.
 *
 * A thread is (person, key): one gm: or mid: key sent to two vendors is two
 * threads, so every call names the person too (`with`, parsed as GET
 * /mail/thread parses it) and a writer is only ever seen on that person's thread.
 *
 * - POST /mail/thread/writing {key, with}: the composer beats (owners and managers,
 *   who are the only ones who can reply; staff 403 before any write).
 * - DELETE /mail/thread/writing?key=&with=: closed or sent.
 * - GET /mail/thread/writing?key=&with=: the others whose beat is under 45 s old
 *   (mail_thread_writers_now), named from the house's CURRENT owners and
 *   managers (live membership, read now). Any reader of the house may ask:
 *   staff read the same vendor threads, and a team or guest person's thread
 *   is withheld from them as GET /mail/thread withholds it (an empty answer).
 *   A failed read is `writers: null` ("not
 *   known"), never "nobody", so the page can stay quiet rather than reassure.
 *
 * The house and the person are always the token's.
 */
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { houseMembersInRoles, OWNER_AND_MANAGER } from "../common/tenant/live-membership";
import { UUID_RE, withholdsHouseLetters } from "./mail.read-rules";
import { notePersonKeyOf } from "./mail.thread-notes";

export const WRITING_NOT_YOURS = "Only the house's owner or a manager writes replies from Mail.";
export const WRITING_NO_THREAD = "Name the thread.";
export const WRITING_NO_THREAD_PERSON = "Name the person the thread is with.";
export const WRITING_NO_PERSON = "This session names no person.";
export const WRITING_FAILED = "Could not say you are writing just now.";

type Db = { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };

export interface MailWriter {
  name: string;
  /** When this sitting began. */
  since: string;
}

export interface MailWritersAnswer {
  /** Null when it could not be read: not known, never "nobody". */
  writers: MailWriter[] | null;
}

function threadKeyOf(raw: unknown): string {
  const key = typeof raw === "string" ? raw.trim() : "";
  if (!key || key.length > 500) throw new BadRequestException(WRITING_NO_THREAD);
  return key;
}

function threadPersonOf(raw: unknown): string {
  const person = notePersonKeyOf(raw);
  if (!person) throw new BadRequestException(WRITING_NO_THREAD_PERSON);
  return person;
}

function personOf(userId: unknown): string {
  if (typeof userId !== "string" || !UUID_RE.test(userId)) throw new BadRequestException(WRITING_NO_PERSON);
  return userId;
}

export async function beatWriting(
  db: Db,
  houseId: string,
  role: string | null | undefined,
  userId: unknown,
  rawKey: unknown,
  rawWith: unknown,
  stop: boolean,
): Promise<{ key: string; since: string | null }> {
  if (withholdsHouseLetters(role)) throw new ForbiddenException(WRITING_NOT_YOURS);
  const key = threadKeyOf(rawKey);
  const withKey = threadPersonOf(rawWith);
  const user = personOf(userId);
  const args = { p_restaurant_id: houseId, p_thread_key: key, p_person_key: withKey, p_user_id: user };
  // Two literal names, so check_queried_tables_exist.py can resolve each function.
  const { data, error } = stop
    ? await db.rpc("mail_thread_writing_stop", args)
    : await db.rpc("mail_thread_writing_beat", args);
  if (error) throw new ServiceUnavailableException(WRITING_FAILED);
  return { key, since: !stop && typeof data === "string" ? data : null };
}

export async function writersNow(
  db: Db,
  houseId: string,
  role: string | null | undefined,
  userId: unknown,
  rawKey: unknown,
  rawWith: unknown,
): Promise<MailWritersAnswer> {
  const key = threadKeyOf(rawKey);
  const withKey = threadPersonOf(rawWith);
  // Staff read vendor threads only; a team or guest thread is not theirs to learn about.
  if (withholdsHouseLetters(role) && !withKey.startsWith("vendor:")) return { writers: [] };
  const viewer = typeof userId === "string" && UUID_RE.test(userId) ? userId : null;
  try {
    const { data, error } = await db.rpc("mail_thread_writers_now", {
      p_restaurant_id: houseId,
      p_thread_key: key,
      p_person_key: withKey,
      p_user_id: viewer,
    });
    if (error) throw new Error(error.message);
    const rows = ((data ?? []) as any[]).filter(
      (r) => typeof r?.user_id === "string" && r.user_id !== viewer && typeof r.since === "string",
    );
    if (rows.length === 0) return { writers: [] };
    // Only people who can still reply in this house are named: a demoted or
    // removed person's last beat says nothing.
    const deciders = new Set(await houseMembersInRoles(db, houseId, OWNER_AND_MANAGER));
    const live = rows.filter((r) => deciders.has(r.user_id));
    if (live.length === 0) return { writers: [] };
    const { data: people, error: peopleError } = await db
      .from("users")
      .select("user_id, name, email")
      .in("user_id", live.map((r) => r.user_id));
    if (peopleError) throw new Error(peopleError.message);
    const named = new Map<string, string>();
    for (const u of (people ?? []) as any[]) {
      const n = typeof u.name === "string" && u.name.trim() ? u.name.trim() : typeof u.email === "string" ? u.email : "";
      if (n) named.set(String(u.user_id), n);
    }
    return {
      writers: live.map((r) => ({ name: named.get(r.user_id) ?? "Someone in the house", since: r.since })),
    };
  } catch {
    return { writers: null };
  }
}
