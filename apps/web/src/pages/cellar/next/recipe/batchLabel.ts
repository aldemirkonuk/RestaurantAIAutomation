/**
 * The bottle label (r111 drinks-r111-g3): what goes on a label for a batch the bar has made into a bottle.
 * Pure, no money, nothing stored. The made day is the house's day (its zone, not the browser's), and the use-by
 * day is that calendar day plus N calendar days, never now + N x 24 h, so a clock change or a late-night
 * print cannot move it by one.
 */
export interface Day {
  y: number;
  m: number;
  d: number;
}

/** The calendar day an instant is in, in the house's zone (the reader's own zone when there is none or it is unknown). */
export function dayIn(at: Date, timeZone: string | undefined): Day {
  const read = (zone: string | undefined): Day | null => {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
      const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
      const day = { y: n('year'), m: n('month'), d: n('day') };
      return Number.isFinite(day.y + day.m + day.d) ? day : null;
    } catch {
      return null;
    }
  };
  return read(timeZone) ?? read(undefined) ?? { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() };
}

/** `n` calendar days after `from`: month and year ends and leap days are the calendar's. */
export function addDays(from: Day, n: number): Day {
  const t = new Date(Date.UTC(from.y, from.m - 1, from.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** "28 Kas 2026": the day written in the house's form. Noon UTC, formatted in UTC, so no zone can move it. */
export function sayDay(day: Day, locale: string | undefined): string {
  const at = new Date(Date.UTC(day.y, day.m - 1, day.d, 12));
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' };
  try {
    return at.toLocaleDateString(locale, opts);
  } catch {
    return at.toLocaleDateString(undefined, opts);
  }
}

export const KEEPS_MAX = 90;
export const KEEPS_SAID = `Keeps for: a whole number of days from 1 to ${KEEPS_MAX}, or leave it empty.`;

/** Empty is fine (a blank line for a pen); a whole number from 1 to 90 is the keep; anything else cannot be read. */
export type Keeps = { kind: 'none' } | { kind: 'days'; days: number } | { kind: 'bad' };
export function readKeeps(text: string): Keeps {
  const t = text.trim();
  if (t === '') return { kind: 'none' };
  if (!/^\d+$/.test(t)) return { kind: 'bad' };
  const n = Number(t);
  return n >= 1 && n <= KEEPS_MAX ? { kind: 'days', days: n } : { kind: 'bad' };
}

export const INITIALS_MAX = 4;
/** At most four characters, as typed; empty is nothing. */
export function readInitials(text: string): string {
  return Array.from(text.trim()).slice(0, INITIALS_MAX).join('');
}

export interface LabelFields {
  name: string;
  /** Null: the house's day could not be read, so a line is left for a pen (the device's zone is never put in its place). */
  made: string | null;
  /** Null: leave a line for a pen. */
  useBy: string | null;
  head: string;
  /** The card's allergen sentence (cardAllergens over the one allergenRule): an unread read says so and is never "free". */
  allergens: string;
  initials: string;
}

/** The lines of the label, in print order. */
export function labelLines(f: LabelFields): string[] {
  return [
    f.name,
    f.made ? `Made ${f.made}` : 'Made ______',
    f.useBy ? `Use by ${f.useBy}` : 'Use by ______',
    f.head,
    f.allergens,
    ...(f.initials ? [`Made by ${f.initials}`] : []),
  ];
}

/** Everything a label says from the pieces the card holds; the day maths lives here, not in the component. */
export function buildLabel(args: {
  name: string;
  now: Date;
  timeZone: string | undefined;
  locale: string | undefined;
  keeps: Keeps;
  head: string;
  allergens: string;
  initialsText: string;
  /** True when the house's zone could not be read: the made and use-by days are left for a pen. */
  dayUnread?: boolean;
}): LabelFields {
  const made = args.dayUnread ? null : dayIn(args.now, args.timeZone);
  return {
    name: args.name,
    made: made ? sayDay(made, args.locale) : null,
    useBy: made && args.keeps.kind === 'days' ? sayDay(addDays(made, args.keeps.days), args.locale) : null,
    head: args.head,
    allergens: args.allergens,
    initials: readInitials(args.initialsText),
  };
}
