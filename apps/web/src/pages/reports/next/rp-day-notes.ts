/**
 * The house's own day notes laid on the till (r115 reports-g4).
 *
 * Pure on purpose. The notes are the day book's (`calendar_day_notes`, ADR
 * 0111), read by `GET /calendar/day-notes?from&to` and filed there on the
 * house's business day, so a note meets the till's house day by its date key
 * and never by a timestamp. Two rules:
 *
 *  - A note is never lost: one whose day is not a slot of this drawing (a
 *    weekday filtered out) keeps its row in the list with `at: null`.
 *  - A read that has not answered, or failed, is not "no notes". The caller
 *    hands `null` (say nothing) or `'unread'` (say so).
 */
import { shortDay } from './rp-format';
import type { CalendarDayNote } from '@/services/api/calendar';

export type DayNotesRead = CalendarDayNote[] | 'unread' | null;

const KIND: Record<CalendarDayNote['docType'], string> = {
  meeting_memo: 'Meeting note',
  call_log: 'Call log',
  tasting_notes: 'Tasting notes',
  general: 'Note',
};

/** The most of a note's body the hover detail carries. */
export const BODY_CHARS = 60;

/** The first 60 characters, one line, cut by character so an accent or an emoji is never split. */
export function bodyStart(body: string): string {
  const chars = [...body.replace(/\s+/g, ' ').trim()];
  return chars.length <= BODY_CHARS ? chars.join('') : `${chars.slice(0, BODY_CHARS).join('').trimEnd()}…`;
}

/** "Tasting with Kavaklıdere: The 2021 is closed, ask again in March (Ayla)". */
export function noteWords(n: CalendarDayNote): string {
  const head = n.eventTitle?.trim() || KIND[n.docType] || KIND.general;
  const body = bodyStart(n.body ?? '');
  const by = n.authorName?.trim();
  return `${head}${body ? `: ${body}` : ''}${by ? ` (${by})` : ''}`;
}

/** What a slot's tick carries: how many notes, and their words for the hover detail. */
export interface Noted {
  n: number;
  words: string;
}

/** One row of "Notes in this window". `at`: the label of the slot that carries it, null when it is not on the drawing. */
export interface DayNoteRow {
  id: string;
  day: string;
  words: string;
  at: string | null;
}

export interface LaidNotes {
  /** By slot index. */
  bySlot: Map<number, Noted>;
  /** Oldest day first, as the gateway sends them. */
  rows: DayNoteRow[];
}

/**
 * The notes on a drawing's slots. `slots[i]` holds the days slot `i` stands
 * for: one on a day drawing, every day of the bucket by week or month (where
 * the tick says how many first).
 */
export function layNotes(
  notes: readonly CalendarDayNote[],
  slots: ReadonlyArray<{ label: string; days: readonly string[] }>,
  bucketed: boolean,
): LaidNotes {
  const slotOf = new Map<string, number>();
  slots.forEach((s, i) => s.days.forEach((d) => slotOf.set(d, i)));
  const held = new Map<number, CalendarDayNote[]>();
  const rows = notes.map((n): DayNoteRow => {
    const i = slotOf.get(n.businessDate);
    if (i !== undefined) held.set(i, [...(held.get(i) ?? []), n]);
    return { id: n.id, day: shortDay(n.businessDate), words: noteWords(n), at: i === undefined ? null : slots[i].label };
  });
  const bySlot = new Map<number, Noted>();
  for (const [i, list] of held) {
    const first = `${bucketed ? `${shortDay(list[0].businessDate)}, ` : ''}${noteWords(list[0])}`;
    const words = list.length === 1 && !bucketed ? first : `${countNotes(list.length)}. ${first}${list.length > 1 ? `, and ${list.length - 1} more` : ''}`;
    bySlot.set(i, { n: list.length, words });
  }
  return { bySlot, rows };
}

export const countNotes = (n: number): string => `${n} ${n === 1 ? 'day note' : 'day notes'}`;

/** The sentence under the till: what the ticks are, or that the notes could not be read. Nothing while the read is out, or with none. */
export function notesSaid(read: DayNotesRead): string[] {
  if (read === 'unread') return ['The day notes for this window could not be read, so no day is marked as noted.'];
  if (!read || read.length === 0) return [];
  return [`${countNotes(read.length)} in this window, ticked under the axis where it is drawn by day, week or month.`];
}
