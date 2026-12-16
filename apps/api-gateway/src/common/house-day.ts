/**
 * A sale belongs to the house's day — ADR 0296.
 *
 * THE RULE, IN ONE PLACE
 * ----------------------
 * The founder, 2026-10-04, asked where a house's business day ends:
 * *"Midnight, by close (Recommended)"*. So a check is filed on the date its
 * house's own clock read when it CLOSED, else when it opened, and the day ends
 * at midnight on that clock. `houseDayOf` holds both halves of that rule: a
 * reader files a check by handing it the CHECK (`houseDayOf(row, zone)`),
 * never one of its timestamps, and files any other row (an order's delivery, a
 * consumption line, a goal's creation) by handing it that row's instant. The
 * closed-else-opened choice is not exported on its own, so no reader can file
 * a check by the other half. A later change (a 04:00 close-out, the house's
 * service windows) is a change to this one function.
 *
 * Until this file, every POS reader cut the day on the UTC prefix of a
 * timestamp (`(closed_at || opened_at).substring(0, 10)`). For a house in Los
 * Angeles that files every dinner after 17:00 on the next day: Tuzlu Rüzgar's
 * opening day read 9 checks and $1,636.50 against the 52 and $10,945 it took,
 * and the Wednesday it was shut read the Tuesday's dinner (F-086).
 *
 * THE ZONE: the house's own, else its country's only zone (ADR 0207 question 6,
 * `house-frame.ts`), else NONE. Never UTC: the founder's 2026-09-03 call that
 * an unset value reads as unknown (ADR 0116) and DASH-G2 rule it out, so a
 * caller holding no zone states figures as unknown and says why
 * (`HOUSE_ZONE_UNSET`). A failed read of the house record throws; it is never
 * folded into "no zone", which would make a database fault read as a settings
 * gap.
 *
 * A WINDOW is a range of house dates `[from, to]`, both inclusive.
 * `houseDayBounds` turns it into instants: the read takes rows from
 * `HOUSE_DAY_LOOKBACK_MS` before the first midnight (a check opened the night
 * before and closed after midnight is filed on `from`, so it must be read) up
 * to the midnight that ends `to`, and the fold then drops every row whose house
 * day falls outside the range — so one day's figure no longer changes with the
 * window it is read in (A-027: Aug 23 read $26,564.91 at 43 days and $22,363.81
 * at 42). A check opened more than 24 h before the window and closed inside it
 * is missed; ADR 0296 says so, as ADR 0290 does for the dashboard month.
 *
 * Pure apart from `readHouseZone`, which reads one row by primary key.
 */

import { houseFrame, type ZoneSource } from "./house-frame";
import {
  localMidnight,
  shiftLocalDate,
} from "../notifications/producers/service-day";

/** How far before the window's first midnight a check's open is read. */
export const HOUSE_DAY_LOOKBACK_MS = 24 * 3_600_000;

/**
 * The sentence a reader gives when it withholds a figure because the house has
 * no zone. Gateway copy; the web page that links to Settings says the same
 * thing in its own file. A goal's pace has its own sentence,
 * `HOUSE_ZONE_UNSET_PACE` below.
 */
export const HOUSE_ZONE_UNSET =
  "This house's time zone isn't set, so no sale can be filed on the house's day yet. An owner or manager can set it in Settings, under Time zone.";

/**
 * Why a goal WITH a deadline has no pace in a house with no zone. The deadline
 * is a house date, so with no zone it has no midnight to count down to. The
 * goal's own number may still be known (days of stock is what is on the shelf
 * now), so this is the pace's reason, sent as `paceUnread`, never the goal's.
 * Without it a null pace read as "No deadline" on the pages, which is false of
 * a goal that has one (ADR 0016).
 */
export const HOUSE_ZONE_UNSET_PACE =
  "This house's time zone isn't set, so the deadline has no midnight on the house's clock and the pace is not judged. An owner or manager can set it in Settings, under Time zone.";

export interface HouseZone {
  /** The IANA zone the house's days are read in; null when none is known. */
  zone: string | null;
  source: ZoneSource;
}

/** The subset of a Supabase client this file uses. */
interface ZoneReadClient {
  from: (table: string) => any;
}

/**
 * The house's zone, from its own row (by primary key).
 *
 * A read error THROWS. A missing row and a row with no usable zone both answer
 * `{ zone: null }` — the caller then states its figures as unknown — because
 * neither is a fault of the read.
 */
export async function readHouseZone(
  client: ZoneReadClient,
  restaurantId: string,
): Promise<HouseZone> {
  const { data, error } = await client
    .from("restaurants")
    .select("timezone, country")
    .eq("id", restaurantId)
    .maybeSingle();
  if (error)
    throw new Error(
      `The house's time zone could not be read: ${error.message ?? String(error)}`,
    );
  const frame = houseFrame(
    (data ?? null) as { timezone?: string | null; country?: string | null },
  );
  return { zone: frame.zone, source: frame.zoneSource };
}

/**
 * One formatter per zone. Building an `Intl.DateTimeFormat` costs about 50 µs
 * and formatting with a built one about 1 µs (measured in this Node build,
 * 2026-10-04); a 365-day till folds tens of thousands of checks, so the
 * formatter is built once per zone, not once per row.
 */
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = FORMATTERS.get(zone);
  if (!f) {
    // en-CA renders YYYY-MM-DD — the same choice `service-day.ts`
    // `localDateIn` makes, so the two can never file one instant differently.
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    FORMATTERS.set(zone, f);
  }
  return f;
}

/** The two times a POS check carries. */
export interface CheckTimes {
  closed_at?: string | null;
  opened_at?: string | null;
}

/**
 * The instant a check is filed by: when it closed, else when it opened
 * (founder, 2026-10-04: "Midnight, by close"). Not exported: a reader files a
 * check through `houseDayOf`, so the choice lives in one function.
 */
function checkInstant(row: CheckTimes): string | null {
  return row.closed_at || row.opened_at || null;
}

/**
 * The house date (`YYYY-MM-DD`) a sale falls on — THE rule (ADR 0296).
 *
 * - Given a check (`{ closed_at, opened_at }`), it is filed by when it
 *   closed, else when it opened.
 * - Given an instant, it is filed by that instant.
 *
 * Either way the day ends at midnight on the house's clock. Null when there is
 * no usable time. Throws `RangeError` for a zone this runtime does not know —
 * `readHouseZone` only ever hands out zones it resolved.
 */
export function houseDayOf(
  subject: string | Date | CheckTimes | null | undefined,
  zone: string,
): string | null {
  const instant =
    subject !== null &&
    typeof subject === "object" &&
    !(subject instanceof Date)
      ? checkInstant(subject)
      : subject;
  if (instant === null || instant === undefined || instant === "") return null;
  const t = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(t.getTime())) return null;
  return formatterFor(zone).format(t);
}

/**
 * Where a check sits on the house's clock: its house day, that day's weekday
 * (0 = Monday .. 6 = Sunday) and the hour (0-23) its filing instant read.
 *
 * The same instant `houseDayOf` files a check by (closed, else opened: ADR
 * 0296), read in ONE `formatToParts` call, so the day is always the day
 * `houseDayOf` gives and the hour is the hour of that same instant. A check
 * opened 23:50 and closed 00:20 sits at hour 0 of the next day, as the till
 * files it. The weekday is the calendar weekday of that house date, so a
 * weekday can never disagree with the day. On the night the clock goes back,
 * both 01:xx instants read hour 1, so that hour holds both.
 *
 * Null when the check has no usable time.
 */
export interface HouseSlot {
  day: string;
  weekday: number;
  hour: number;
}

const SLOT_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function slotFormatterFor(zone: string): Intl.DateTimeFormat {
  let f = SLOT_FORMATTERS.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    SLOT_FORMATTERS.set(zone, f);
  }
  return f;
}

export function houseSlotOf(check: CheckTimes, zone: string): HouseSlot | null {
  const instant = checkInstant(check);
  if (!instant) return null;
  const t = new Date(instant);
  if (Number.isNaN(t.getTime())) return null;
  let y = "";
  let m = "";
  let d = "";
  let h = "";
  for (const p of slotFormatterFor(zone).formatToParts(t)) {
    if (p.type === "year") y = p.value;
    else if (p.type === "month") m = p.value;
    else if (p.type === "day") d = p.value;
    else if (p.type === "hour") h = p.value;
  }
  const day = `${y}-${m}-${d}`;
  // getUTCDay: 0 = Sunday; the house's week starts on Monday.
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return { day, weekday, hour: Number(h) % 24 };
}

/** Today on the house's clock. */
export function houseToday(zone: string, now: Date = new Date()): string {
  return formatterFor(zone).format(now);
}

/** A house date moved by whole days, calendar-safe (no clock involved). */
export function shiftHouseDay(day: string, days: number): string {
  return shiftLocalDate(day, days);
}

export interface HouseDayBounds {
  /** Where a read keyed on a check's OPEN starts: `startIso` less the lookback. */
  readFromIso: string;
  /** The midnight that opens `from`, on the house's clock. */
  startIso: string;
  /** The midnight that ends `to` (exclusive), on the house's clock. */
  endIso: string;
}

/**
 * The instants bounding house dates `[from, to]`, from `service-day.ts`
 * `localMidnight` (two-pass). A 23-hour or 25-hour day is bounded by its own
 * two midnights when the clock change misses midnight (Los Angeles, Berlin).
 * When the change happens AT midnight, so the day has no 00:00 (Santiago on
 * 2026-09-06), `localMidnight` answers 23:00 the evening before, an hour early;
 * `houseDayOf` still files each row correctly. ADR 0296 §1 says so.
 */
export function houseDayBounds(
  from: string,
  to: string,
  zone: string,
): HouseDayBounds {
  const start = localMidnight(from, zone).getTime();
  const end = localMidnight(shiftLocalDate(to, 1), zone).getTime();
  return {
    readFromIso: new Date(start - HOUSE_DAY_LOOKBACK_MS).toISOString(),
    startIso: new Date(start).toISOString(),
    endIso: new Date(end).toISOString(),
  };
}
