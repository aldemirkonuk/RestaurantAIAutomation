/**
 * "Remind me if silent", set when a letter is sent (r112 mail-gap g3).
 *
 * A CHOICE on the house's clock, read from the day the letter LEAVES (a letter
 * set to leave on Monday and "in 2 days" is Wednesday, not two days from when
 * it was written). The reminder lives on the letter itself
 * (`email_headers.remind_if_silent`), so a letter pulled back, failed or never
 * sent has no reminder to show: the read only counts letters that left.
 *
 * It ends, at read time, when the person writes in after the letter left (an
 * auto-reply or a bounce is not them writing), when the letter did not arrive
 * (the thread already says "Did not reach"), or when its setter drops it. It is
 * the setter's own: no one else in the house is reminded. Pure; the read
 * and the drop are in conversations/mail.reminders.ts.
 */
import { houseWall, houseWallToInstant } from "./send-at";

export const REMIND_CHOICES = ["in_2_days_0900", "monday_0900", "in_a_week_0900"] as const;
export type RemindChoice = (typeof REMIND_CHOICES)[number];

/** What the letter records (`email_headers.remind_if_silent`). */
export interface RemindIfSilent {
  choice: RemindChoice;
  /** The instant it is due, ISO UTC. */
  due_at: string;
  /** The house's wall time it is due at, `YYYY-MM-DD HH:mm`. */
  local: string;
  zone: string;
  /** Who asked: the only person it reminds. */
  set_by: string;
}

export const REMIND_ROLE =
  "Only the house's owner or a manager can ask to be reminded about a letter. Nothing was queued and nothing was sent.";
export const REMIND_NO_ZONE =
  "This house's time zone isn't set, so a reminder cannot be set on the house's clock. An owner or manager can set it in Settings, under Time zone. Nothing was queued and nothing was sent.";

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function weekday(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * When a reminder is due: 09:00 on the house's clock, counted from the day the
 * letter leaves. Monday is the next Monday after that day, never the day itself.
 */
export function houseClockRemind(
  choice: RemindChoice,
  leaveMs: number,
  zone: string,
): Omit<RemindIfSilent, "set_by"> {
  const day = houseWall(leaveMs, zone).date;
  const ahead =
    choice === "in_2_days_0900" ? 2 : choice === "in_a_week_0900" ? 7 : (1 - weekday(day) + 7) % 7 || 7;
  const at = houseWallToInstant(addDays(day, ahead), "09:00", zone);
  const wall = houseWall(at, zone);
  return { choice, due_at: new Date(at).toISOString(), local: `${wall.date} ${wall.time}`, zone };
}

export function isRemindChoice(v: unknown): v is RemindChoice {
  return typeof v === "string" && (REMIND_CHOICES as readonly string[]).includes(v);
}
