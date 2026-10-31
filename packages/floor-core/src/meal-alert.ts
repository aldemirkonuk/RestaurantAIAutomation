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
 * checker's, except that the status comes from the ported `freshnessOf`, so
 * ADR 0346 D4 (d)'s boundary applies (a table at exactly the warn minute is
 * on time), and `seats` may be null (ADR 0347 D4: unknown seats print no
 * "N-top"; the checker already omitted it unless seats > 0).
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

/** Minutes as "<1m", "38m", "1h 5m"; "—" for unknown (checker `lib/format.ts:20-27`). */
export function durationText(min: number | null): string {
  if (min === null) return "—";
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

/** Collapse whitespace, strip control chars, cap at MEAL_NOTE_MAX. */
export function sanitizeMealNote(raw: string | null | undefined): string {
  if (!raw) return "";
  const flat = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= MEAL_NOTE_MAX) return flat;
  return `${flat.slice(0, MEAL_NOTE_MAX - 1).trimEnd()}…`;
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
  seatedAt: string | null;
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
  const name = input.groupLabel?.trim() || input.tableLabel;
  const merged = Boolean(
    input.groupLabel && input.groupLabel.trim() !== input.tableLabel,
  );

  const minsSinceCheckIn = minutesSince(input.lastCheckInAt, now);
  const dwellMin = minutesSince(input.seatedAt, now);
  const status = freshnessOf(
    minsSinceCheckIn,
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
    insights.push(`Merged party — ${input.groupLabel} share one ticket`);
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

  let body = parts.join(" · ");
  if (body.length > MEAL_BODY_MAX) {
    body = `${body.slice(0, MEAL_BODY_MAX - 1).trimEnd()}…`;
  }

  return {
    title: `Food up · Table ${name}`,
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
