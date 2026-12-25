import { localDate } from "@/lib/weekStart";

/** The Team tab's reading of the gateway's rows, apart from the renderer. */

/** A row of `shifts` as `/team/week` and `/team/my-week` send it. */
export interface ShiftRow {
  id?: string;
  member_id?: string | null;
  shift_date?: string;
  start_time?: string;
  end_time?: string;
  role?: string | null;
  state?: string;
}

/** `CalendarEventResponseDto`: camelCase, a date and a separate time. */
export interface EventRow {
  id: string;
  title?: string;
  eventDate?: string;
  eventTime?: string;
  allDay?: boolean;
  status?: string;
}

/** "18:30" or "18:30:00" as the phone writes a time. */
export function clock(value: string | null | undefined, locale?: string): string {
  const hm = /^(\d{1,2}):(\d{2})/.exec(value ?? "");
  if (!hm) return "";
  return new Date(2000, 0, 1, Number(hm[1]), Number(hm[2])).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A calendar date in words. Never through UTC: "2026-12-25" is that day here. */
export function dayWords(date: string | undefined, locale?: string): string {
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!ymd) return "";
  return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])).toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function shiftHours(s: ShiftRow, locale?: string): string {
  const start = clock(s.start_time, locale);
  const end = clock(s.end_time, locale);
  return start && end ? `${start} – ${end}` : start || end || "Hours not set";
}

/**
 * Today's rota. A call-out keeps its row (state `callout`) beside the open
 * slot that replaces it, so the person who called out is not on.
 */
export function shiftsOn(shifts: readonly ShiftRow[], now: Date) {
  const today = localDate(now);
  const rows = shifts
    .filter((s) => (s.shift_date ?? "").slice(0, 10) === today && s.state !== "callout")
    .sort((a, b) => (a.start_time ?? "").localeCompare(b.start_time ?? ""));
  const open = rows.filter((s) => s.state === "open" || !s.member_id);
  return { on: rows.filter((s) => !open.includes(s)), open };
}

export function memberNames(members: readonly any[]): Map<string, string> {
  return new Map(
    members.map((m) => [
      String(m.id),
      m.display_name || m.linkedUser?.name || m.linkedUser?.email || "Name not recorded",
    ]),
  );
}

/** The whole screen's answer for whoever may read the full week. */
export function rotaHeadline(on: number, open: number): string {
  // One person can hold two shifts in a day, so this counts people upstream.
  const people = on === 0 ? "Nobody is on today" : on === 1 ? "One person on today" : `${on} people on today`;
  if (open === 0) return people;
  return `${people}, ${open} shift${open === 1 ? "" : "s"} open`;
}

export function splitEvents(events: readonly EventRow[], now: Date) {
  const today = localDate(now);
  const live = events
    .filter((e) => e.status !== "cancelled" && e.status !== "dismissed")
    .sort((a, b) =>
      `${a.eventDate ?? ""}T${a.allDay ? "" : (a.eventTime ?? "")}`.localeCompare(
        `${b.eventDate ?? ""}T${b.allDay ? "" : (b.eventTime ?? "")}`,
      ),
    );
  const dateOf = (e: EventRow) => (e.eventDate ?? "").slice(0, 10);
  return {
    today: live.filter((e) => dateOf(e) === today),
    later: live.filter((e) => dateOf(e) > today),
  };
}

/** The days the Team tab asks the calendar for, by the phone's own clock. */
export function eventWindow(now: Date, days = 30): { startDate: string; endDate: string } {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return { startDate: localDate(now), endDate: localDate(end) };
}
