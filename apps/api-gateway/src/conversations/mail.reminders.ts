/**
 * The caller's "Remind me if silent" letters (r112 mail-gap g3), read and
 * dropped. A reminder is set at queue time on the letter itself
 * (`email_headers.remind_if_silent`, see letters/remind-if-silent.ts) and ends,
 * at read time, when the person writes in after the letter left (an auto-reply
 * or a bounce is not them), when the letter did not arrive, or when its setter
 * drops it. It is the setter's alone.
 */
import type { RemindIfSilent } from "../communications/letters/remind-if-silent";

export const REMIND_NOT_YOURS = "That reminder is not yours, or it is gone.";
export const REMIND_READ_FAILED = "Your reminders could not be read just now. Nothing was changed.";

/** One of the caller's reminders that is still silent. */
export interface SilentReminder {
  letterId: string;
  /** The person, as GET /mail/people keys them: `vendor:<id>` or `<kind>:<address>`. */
  with: string;
  subject: string | null;
  sentAt: string;
  dueAt: string;
  local: string;
  zone: string;
  /** True once the due time has passed. */
  due: boolean;
}

const LEFT = ["SENT", "AUTO_SENT", "SEND_UNCONFIRMED"];
/** The most reminders read at once; the oldest-due come first. */
export const REMINDERS_MAX = 50;

/** An inbound row a machine wrote: an auto-reply or a bounce (the SQL `automatic` rule). */
function automatic(r: Record<string, any>): boolean {
  const h = (r.email_headers ?? {}) as Record<string, any>;
  if (h.transport?.autoSubmitted === true || h.transport?.autoSubmitted === "true") return true;
  return /(^|[<\s"'])(mailer-daemon|postmaster)@/i.test(String(h.from ?? ""));
}

function personOf(r: Record<string, any>): string | null {
  if (typeof r.provider_id === "string" && r.provider_id) return `vendor:${r.provider_id}`;
  if (typeof r.kind === "string" && typeof r.from_address === "string" && r.from_address) {
    return `${r.kind}:${r.from_address}`;
  }
  return null;
}

/**
 * The caller's reminders that are still silent, oldest due first. A failed read
 * throws: "no reminders" is never a guess.
 */
export async function myReminders(
  db: { from: (t: string) => any },
  houseId: string,
  userId: string,
  nowMs: number,
): Promise<SilentReminder[]> {
  const { data, error } = await db
    .from("procurement_conversations")
    .select("id, restaurant_id, provider_id, kind, from_address, status, sent_at, email_headers")
    .eq("restaurant_id", houseId)
    .eq("direction", "outbound")
    .in("status", LEFT)
    .eq("email_headers->remind_if_silent->>set_by", userId)
    .order("email_headers->remind_if_silent->>due_at", { ascending: true })
    .limit(REMINDERS_MAX);
  if (error) throw new Error(error.message);
  const out: SilentReminder[] = [];
  for (const r of (data ?? []) as Record<string, any>[]) {
    const h = (r.email_headers ?? {}) as Record<string, any>;
    const rem = h.remind_if_silent as RemindIfSilent | undefined;
    // Belt and braces over the filters: this house, this setter, a letter that left.
    if (r.restaurant_id !== houseId || !rem || rem.set_by !== userId || !r.sent_at) continue;
    if (h.delivery?.state === "did_not_arrive") continue;
    const person = personOf(r);
    if (!person) continue;
    let q = db
      .from("procurement_conversations")
      .select("id, email_headers")
      .eq("restaurant_id", houseId)
      .eq("direction", "inbound")
      .gt("received_at", r.sent_at);
    q = person.startsWith("vendor:")
      ? q.eq("provider_id", r.provider_id)
      : q.eq("kind", r.kind).eq("from_address", r.from_address);
    // Read a handful, not one: a person's own letter may sit behind auto-replies.
    const back = await q.order("received_at", { ascending: true }).limit(20);
    if (back.error) throw new Error(back.error.message);
    const rows = (back.data ?? []) as Record<string, any>[];
    if (rows.some((x) => !automatic(x))) continue;
    // Twenty machines in a row and nothing else is not proof of silence: say nothing.
    if (rows.length >= 20) continue;
    out.push({
      letterId: String(r.id),
      with: person,
      subject: typeof h.subject === "string" ? h.subject : null,
      sentAt: String(r.sent_at),
      dueAt: rem.due_at,
      local: rem.local,
      zone: rem.zone,
      due: Date.parse(rem.due_at) <= nowMs,
    });
  }
  return out;
}

/**
 * Drop one of the caller's reminders. Only its setter may; any other letter is
 * "not yours, or gone", never a hint that it exists.
 */
export async function dropReminder(
  db: { from: (t: string) => any },
  houseId: string,
  userId: string,
  letterId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("procurement_conversations")
    .select("id, restaurant_id, email_headers")
    .eq("id", letterId)
    .eq("restaurant_id", houseId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const h = ((data as Record<string, any> | null)?.email_headers ?? {}) as Record<string, any>;
  if (!data || (data as Record<string, any>).restaurant_id !== houseId || h.remind_if_silent?.set_by !== userId) {
    return false;
  }
  const { remind_if_silent: _gone, ...rest } = h;
  const upd = await db
    .from("procurement_conversations")
    .update({ email_headers: rest })
    .eq("id", letterId)
    .eq("restaurant_id", houseId);
  if (upd.error) throw new Error(upd.error.message);
  return true;
}
