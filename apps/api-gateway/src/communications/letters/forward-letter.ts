/**
 * Forward a letter (r112 mail-gap g5, ADR 0396 note "a forward may go to a
 * member"). The house sends one of its own stored letters on, below the
 * writer's words, to a vendor in the book or to a person who works here.
 *
 * THE BODY IS BUILT HERE, NEVER BY THE CLIENT. The composer sends the writer's
 * words and `forwardOf`; the server reads the stored letter and writes the
 * "Forwarded letter" block from the stored row. A forward therefore cannot
 * claim a vendor wrote words they never wrote, and the seal (over the words
 * and `forwardOf`) binds exactly what is sent.
 *
 * Session's calls (founder delegated 2026-11-07):
 * - The date is the stored instant in UTC, written the way a mail Date line is
 *   ("Thu, 03 Dec 2026 10:00:00 GMT"). Rejected: the house's zone, a second
 *   read on a path that has none today, for a line the recipient reads in
 *   their own zone anyway.
 * - A letter that has not left the house (draft, queued, pulled back) is not
 *   forwarded: it is not yet a letter anyone received.
 * Rejected by the brief: forwarding to any address, and forwarding as .eml.
 */
import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { stripSubjectLine } from "../../conversations/mail.read-rules";
import { isLiveMembership } from "../../common/tenant/live-membership";

export const FORWARD_NOT_FOUND = "No such letter in this house.";
export const FORWARD_RULE_LINE = "---------- Forwarded letter ----------";

export interface ForwardedLetter {
  id: string;
  kind: "vendor" | "team" | "guest";
  providerId: string | null;
  from: string | null;
  at: string | null;
  subject: string | null;
  to: string[];
  text: string;
}

export interface HouseMember {
  userId: string;
  name: string | null;
  email: string;
}

type Db = { client: { from: (t: string) => any } };

const oneLine = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s || null;
};

/** The stored letter, read by id AND house. Another house's letter is the same 404 as none. */
export async function readForwarded(db: Db, restaurantId: string, id: string): Promise<ForwardedLetter> {
  const { data, error } = await db.client
    .from("procurement_conversations")
    .select(
      "id, restaurant_id, provider_id, kind, from_address, to_addresses, direction, status, sent_at, received_at, created_at, raw_deleted_at, message_text, content, email_headers",
    )
    .eq("id", id)
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (error) {
    throw new BadRequestException(
      `The letter to forward could not be read (${error.message}). Nothing was queued and nothing was sent.`,
    );
  }
  const row = data as Record<string, any> | null;
  if (!row || row.restaurant_id !== restaurantId) throw new NotFoundException(FORWARD_NOT_FOUND);
  const inbound = String(row.direction ?? "").toLowerCase() === "inbound";
  if (!inbound && !row.sent_at) {
    throw new UnprocessableEntityException(
      "That letter has not left the house, so there is nothing to forward yet. Nothing was queued and nothing was sent.",
    );
  }
  // Mail retention replaced the words with its own sentence and emptied the
  // headers: forwarding it would send the house's notice as if it were the letter.
  if (row.raw_deleted_at) {
    throw new UnprocessableEntityException(
      "Its words were deleted under the house's mail retention; there is nothing to forward. Nothing was queued and nothing was sent.",
    );
  }
  const h = (row.email_headers ?? {}) as Record<string, unknown>;
  const kind = row.kind === "team" || row.kind === "guest" ? row.kind : "vendor";
  const storedTo = Array.isArray(row.to_addresses)
    ? (row.to_addresses as unknown[]).map(oneLine).filter((x): x is string => !!x)
    : [];
  const at = row.received_at ?? row.sent_at ?? row.created_at;
  const t = typeof at === "string" ? Date.parse(at) : NaN;
  return {
    id: String(row.id),
    kind,
    providerId: typeof row.provider_id === "string" ? row.provider_id : null,
    from: inbound ? (oneLine(h.from) ?? oneLine(row.from_address)) : oneLine(h.sender_address),
    at: Number.isNaN(t) ? null : new Date(t).toUTCString(),
    subject: oneLine(h.subject),
    to: storedTo.length ? storedTo : [oneLine(h.to)].filter((x): x is string => !!x),
    text: stripSubjectLine(String(row.message_text ?? row.content ?? "")).trim(),
  };
}

/** The writer's words, then the stored letter under a "Forwarded letter" line. */
export function forwardedBody(words: string, o: ForwardedLetter): string {
  return [
    (words ?? "").trimEnd(),
    "",
    FORWARD_RULE_LINE,
    `From: ${o.from ?? "not recorded"}`,
    `Date: ${o.at ?? "not recorded"}`,
    `Subject: ${o.subject ?? "(no subject)"}`,
    `To: ${o.to.length ? o.to.join(", ") : "not recorded"}`,
    "",
    o.text,
  ].join("\n");
}

/**
 * The people who work in this house now (live memberships, the one predicate)
 * with their account address. THROWS on a failed read: an unreadable list and
 * an empty one must not look alike to a recipient check.
 */
export async function houseMembers(db: Db, restaurantId: string, now = Date.now()): Promise<HouseMember[]> {
  const access = await db.client
    .from("user_restaurant_access")
    .select("user_id, restaurant_id, is_active, valid_from, valid_until")
    .eq("restaurant_id", restaurantId)
    .eq("is_active", true);
  if (access.error) throw new Error(`user_restaurant_access read failed: ${access.error.message}`);
  const ids = ((access.data ?? []) as any[])
    .filter((r) => r.restaurant_id === restaurantId && isLiveMembership(r, now))
    .map((r) => String(r.user_id));
  if (!ids.length) return [];
  const users = await db.client.from("users").select("user_id, name, email").in("user_id", ids);
  if (users.error) throw new Error(`users read failed: ${users.error.message}`);
  const out: HouseMember[] = [];
  for (const u of (users.data ?? []) as any[]) {
    const email = String(u.email ?? "").trim().toLowerCase();
    if (!email.includes("@") || !ids.includes(String(u.user_id))) continue;
    out.push({ userId: String(u.user_id), name: oneLine(u.name), email });
  }
  return out;
}

/** The member whose account address this is, or a 422 in the house's words. */
export async function memberAt(db: Db, restaurantId: string, address: string): Promise<HouseMember> {
  let members: HouseMember[];
  try {
    members = await houseMembers(db, restaurantId);
  } catch (err) {
    throw new BadRequestException(
      `Who works in this house could not be read (${err instanceof Error ? err.message : String(err)}). Nothing was queued and nothing was sent.`,
    );
  }
  const want = (address ?? "").trim().toLowerCase();
  const hit = members.find((m) => m.email === want);
  if (!hit) {
    throw new UnprocessableEntityException(
      `${address} is not in this house's book and is not the account address of anyone who works here. A letter is forwarded to a vendor in the book or to a member of the house. Nothing was queued and nothing was sent.`,
    );
  }
  return hit;
}
