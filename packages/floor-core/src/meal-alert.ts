import { freshnessOf, minutesSince, type FreshnessStatus } from "./freshness";

/**
 * Pre-delivery run alerts (Food up).
 *
 * The pass knows the food is up; the waiter knows the table. This composes the
 * short brief that lands on the waiter's device: what's ready, the pass's own
 * message, and the table insights that change how the plates get dropped
 * (party size, dwell, how stale the last visit is).
 *
 * Ported from the Floor Checker's `lib/meal-alert.ts` (uncommitted Food-up
 * work, frozen 2026-10-31 at p4-scratch/floor-checker-freeze-2026-10-31).
 * Pure — no database, no React, no clock: `now` is required. Behaviour is the
 * checker's, except:
 * - the status comes from the ported `freshnessOf`, so ADR 0346 D4 (d)'s
 *   boundary applies (a table at exactly the warn minute is on time);
 * - `seats` may be null (ADR 0347 D4: unknown seats print no "N-top"; the
 *   checker already omitted it unless seats > 0);
 * - a seated party with no visit is measured from `seatedAt`, not read as
 *   idle. The checker never saw that case: its `seatings.last_check_in_at` was
 *   `not null default now()` and a trigger bumped it (checker
 *   `supabase/migrations/0001_init.sql:96`, `:119-130`). PR3 stores no
 *   last-visit column and no seated visit row, so the caller's natural input
 *   for an unvisited party is null. Reading that as idle ("Run it now", normal
 *   priority) past the late minute is silence read as health, which ADR 0346
 *   D4 (b) removes from the score; the brief follows it. This departs from the
 *   checker's `scripts/test-meal-brief.mjs:174-178` (see the parity spec);
 * - notes and labels are cut on code points, never mid-pair, and lose bidi
 *   controls (which can reorder what the waiter reads) and invisible format
 *   characters before they reach a lock screen; labels are capped. The
 *   checker cut on UTF-16 units, kept both, and printed labels as given.
 */

export type MealCourse = "drinks" | "starters" | "mains" | "dessert" | "other";

export const MEAL_COURSES: {
  key: MealCourse;
  /** Chip label on the manager composer. */
  label: string;
  /** Reads as "<subject> ready for Table 12". */
  subject: string;
}[] = [
  { key: "drinks", label: "Drinks", subject: "Drinks" },
  { key: "starters", label: "Starters", subject: "Starters" },
  { key: "mains", label: "Mains", subject: "Mains" },
  { key: "dessert", label: "Dessert", subject: "Dessert" },
  { key: "other", label: "Other", subject: "Order" },
];

export const DEFAULT_MEAL_COURSE: MealCourse = "mains";

/** Notes are read on a lock screen — keep them one glance long. */
export const MEAL_NOTE_MAX = 140;

/** Push bodies get ellipsised by the OS; cap before it does. */
export const MEAL_BODY_MAX = 180;

/** A table or merge-group label in the title, headline and insights. */
export const MEAL_LABEL_MAX = 32;

/** The notification title, "Food up · Table <label>". */
export const MEAL_TITLE_MAX = 64;

/** Minutes as "<1m", "38m", "1h 5m"; "—" for unknown (checker `lib/format.ts:20-27`). */
export function durationText(min: number | null): string {
  if (min === null || !Number.isFinite(min)) return "—";
  if (min < 1) return "<1m";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function isMealCourse(value: unknown): value is MealCourse {
  return MEAL_COURSES.some((c) => c.key === value);
}

export function courseLabel(course: MealCourse): string {
  return MEAL_COURSES.find((c) => c.key === course)?.label ?? "Order";
}

function courseSubject(course: MealCourse): string {
  return MEAL_COURSES.find((c) => c.key === course)?.subject ?? "Order";
}

/**
 * Cut `text` to at most `max` UTF-16 units, ending in "…" when cut. The cut
 * falls on a code-point boundary, so an emoji at the edge is dropped whole
 * instead of leaving a lone surrogate (rendered U+FFFD on the push).
 */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max - 1) break;
    out += ch;
  }
  return `${out.trimEnd()}…`;
}

/**
 * Collapse whitespace to single spaces; turn C0/C1 controls into spaces; drop
 * bidi controls (U+061C, U+200E-200F, U+202A-202E, U+2066-2069) and invisible
 * format characters (U+00AD, U+180E, U+200B, U+2060-2064, U+FEFF); replace a
 * lone surrogate with U+FFFD. ZWJ and ZWNJ (U+200C-200D) stay: emoji
 * sequences and some scripts need them, and they reorder nothing.
 */
function cleanText(raw: string): string {
  return (
    raw
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .replace(/[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, "")
      .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** Clean as `cleanText`, then cap at MEAL_NOTE_MAX. */
export function sanitizeMealNote(raw: string | null | undefined): string {
  if (!raw) return "";
  return clip(cleanText(raw), MEAL_NOTE_MAX);
}

/** A label cleaned as a note and capped at MEAL_LABEL_MAX. */
function sanitizeLabel(raw: string | null | undefined): string {
  if (!raw) return "";
  return clip(cleanText(raw), MEAL_LABEL_MAX);
}

export interface MealBriefInput {
  tableLabel: string;
  /** Merge group label like "12+13" when the party spans tables. */
  groupLabel?: string | null;
  course: MealCourse;
  note?: string | null;
  /** Typed seat count; null when nobody typed one (ADR 0347 D4). */
  seats: number | null;
  partySize: number | null;
  /** `floor_seatings.seated_at`; null only when the table has no open seating. */
  seatedAt: string | null;
  /**
   * The last visit (`floor_visits.visited_at`), or `paid_undone_at` when that
   * is later (ADR 0347 D7: the late clock restarts from an undo); null when
   * neither exists. With null, the status is measured from `seatedAt`.
   */
  lastCheckInAt: string | null;
  /** Honor check-ins logged on this seating, all actors. */
  checkInCount: number;
  warnAfterMin: number;
  lateAfterMin: number;
  now: number;
}

export interface MealBrief {
  /** Notification title, e.g. "Food up · Table 12". */
  title: string;
  /** In-app heading, e.g. "Mains ready for Table 12". */
  headline: string;
  courseLabel: string;
  /** The pass's own words, sanitized — null when they didn't type any. */
  note: string | null;
  /** What to do with the table while you're standing there. */
  cue: string;
  /** Table insights, most decision-relevant first. */
  insights: string[];
  /** Flattened note + insights for the push body. */
  body: string;
  /** From the last visit, else the seat time; idle only with no seat time. */
  status: FreshnessStatus;
  /** high → the table is already overdue; ask the OS to keep the alert up. */
  priority: "normal" | "high";
  minsSinceCheckIn: number | null;
  dwellMin: number | null;
}

const CUE: Record<FreshnessStatus, string> = {
  late: "Table is overdue — log the visit when you drop the plates.",
  warn: "Visit is due soon — this drop can count as it.",
  fresh: "Run it now — tap Delivered once the plates are down.",
  idle: "Run it now — tap Delivered once the plates are down.",
};

/** Compose the brief the waiter's device shows. */
export function buildMealBrief(input: MealBriefInput): MealBrief {
  const now = input.now;
  const tableLabel = sanitizeLabel(input.tableLabel);
  const groupLabel = sanitizeLabel(input.groupLabel);
  const name = groupLabel || tableLabel;
  const merged = Boolean(groupLabel && groupLabel !== tableLabel);

  const minsSinceCheckIn = minutesSince(input.lastCheckInAt, now);
  const dwellMin = minutesSince(input.seatedAt, now);
  // The last anchor: the last visit, else the seat time. Idle only when there
  // is no seat time either (no open seating). See the header.
  const status = freshnessOf(
    minsSinceCheckIn ?? dwellMin,
    input.warnAfterMin,
    input.lateAfterMin,
  );

  const insights: string[] = [];

  const seatsPart =
    input.seats !== null && input.seats > 0 ? `${input.seats}-top` : null;
  if (input.partySize && input.partySize > 0) {
    insights.push(
      seatsPart
        ? `Party of ${input.partySize} · ${seatsPart}`
        : `Party of ${input.partySize}`,
    );
  } else if (seatsPart) {
    insights.push(seatsPart);
  }

  if (merged) {
    insights.push(`Merged party — ${groupLabel} share one ticket`);
  }

  if (dwellMin !== null) {
    insights.push(`Seated ${durationText(dwellMin)} ago`);
  }

  if (minsSinceCheckIn === null) {
    insights.push("No visit logged yet this party");
  } else {
    const word =
      status === "late" ? "overdue" : status === "warn" ? "due soon" : "on time";
    insights.push(
      `Last visit ${durationText(minsSinceCheckIn)} ago · ${word}`,
    );
  }

  if (input.checkInCount > 0) {
    insights.push(
      `${input.checkInCount} check-in${input.checkInCount === 1 ? "" : "s"} this party`,
    );
  }

  const note = sanitizeMealNote(input.note) || null;
  const parts = note ? [`“${note}”`, ...insights] : insights;

  const body = clip(parts.join(" · "), MEAL_BODY_MAX);

  return {
    title: clip(`Food up · Table ${name}`, MEAL_TITLE_MAX),
    headline: `${courseSubject(input.course)} ready for Table ${name}`,
    courseLabel: courseLabel(input.course),
    note,
    cue: CUE[status],
    insights,
    body,
    status,
    priority: status === "late" ? "high" : "normal",
    minsSinceCheckIn,
    dwellMin,
  };
}
