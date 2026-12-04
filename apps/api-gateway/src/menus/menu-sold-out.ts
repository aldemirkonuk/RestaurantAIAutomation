import { ConflictException, InternalServerErrorException, NotFoundException } from "@nestjs/common";

/**
 * "86" a line of the CURRENT menu for today (r112 menu-g1, decision D1 of
 * GAP-menu-gap-r112). The mark lives on the line (`menu_items.sold_out_until`,
 * `sold_out_by`), never on the house good or the till, and ends by itself at
 * the house's next service-day start: 05:00 on the house's clock, not
 * midnight, so a service running past 00:00 is not un-86ed half way through.
 * A house with no readable time zone gets now + 12 hours, and the reply says
 * so. Any member of the house may set or clear it. Setting a live mark again
 * writes nothing; clearing a mark that is not live writes nothing.
 *
 * The guest link keeps the line and says "Sold out today" in place of its
 * prices; the printed menu ignores the mark; copying the current menu into a
 * draft (edit, reprice, replace sections) never carries it (menu-copy.ts).
 */

/** The house-clock hour a service day starts. */
export const SERVICE_DAY_START_HOUR = 5;
/** Used when the house's clock is unknown. */
export const NO_ZONE_HOURS = 12;
/** The guest reply's Cache-Control max-age (menu-guest-link.controller.ts). */
export const GUEST_CACHE_SECONDS = 60;

type Db = { from: (table: string) => any };

/** True while a mark ends after `now`. Anything not a readable time is no mark. */
export function soldOutLive(until: unknown, now: Date): boolean {
  if (typeof until !== "string" || until.trim() === "") return false;
  const t = Date.parse(until);
  return Number.isFinite(t) && t > now.getTime();
}

function wall(tz: string, utcMs: number): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: n("year"), m: n("month"), d: n("day"), h: n("hour"), mi: n("minute"), s: n("second") };
}

/** How far the zone's wall clock is ahead of UTC at one instant, in ms. */
function offsetAt(tz: string, utcMs: number): number {
  const w = wall(tz, utcMs);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(utcMs / 1000) * 1000;
}

/**
 * The first 05:00 on the house's clock strictly after `now`. Before 05:00 it
 * is the same calendar day's; from 05:00 on, the next day's. Worked out on the
 * zone's offset AT that 05:00 (checked twice), so a day the clocks change on
 * still ends at 05:00 on the wall.
 */
export function nextServiceDayStart(now: Date, tz: string): Date {
  const w = wall(tz, now.getTime());
  const dayAhead = w.h >= SERVICE_DAY_START_HOUR ? 1 : 0;
  const guess = Date.UTC(w.y, w.m - 1, w.d + dayAhead, SERVICE_DAY_START_HOUR, 0, 0);
  const first = offsetAt(tz, guess);
  let at = guess - first;
  const second = offsetAt(tz, at);
  if (second !== first) at = guess - second;
  return new Date(at);
}

export interface SoldOutReply {
  menuItemId: string;
  soldOut: boolean;
  /** When the mark ends, or null when there is none. */
  until: string | null;
  /** False when the line already was what was asked: nothing was written. */
  changed: boolean;
  /** What happened, in the house's words. */
  said: string;
}

const GUESTS = "Guests see it within a minute.";

export async function setLineSoldOut(
  sb: Db,
  input: {
    restaurantId: string;
    menuItemId: string;
    userId: string;
    soldOut: boolean;
    timezone: string | null;
    timezoneReason: string | null;
  },
  now: Date = new Date(),
): Promise<SoldOutReply> {
  const { restaurantId, menuItemId, userId, soldOut } = input;
  const { data: line, error: lineErr } = await sb
    .from("menu_items")
    .select("id, restaurant_id, menu_id, status, sold_out_until")
    .eq("id", menuItemId)
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (lineErr) {
    throw new InternalServerErrorException(`The menu line could not be read just now, so nothing was changed. Try again (${lineErr.message}).`);
  }
  // Another house's line is the same 404 as a missing one (ADR 0147): the
  // reply never says that some other house has a line with this id.
  if (!line || line.restaurant_id !== restaurantId) throw new NotFoundException("This house's menu has no line with that id.");
  if (line.status === "discarded") {
    throw new ConflictException("That line was taken off the menu, so it cannot be marked sold out. Nothing was changed.");
  }
  const { data: menu, error: menuErr } = await sb
    .from("restaurant_menus")
    .select("id, status")
    .eq("id", line.menu_id)
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (menuErr) {
    throw new InternalServerErrorException(`The line's menu could not be read just now, so nothing was changed. Try again (${menuErr.message}).`);
  }
  if (!menu || menu.status !== "active") {
    throw new ConflictException(
      "That line is on a menu that is not the current one, and guests only see the current menu. Mark the line on the current menu. Nothing was changed.",
    );
  }

  const live = soldOutLive(line.sold_out_until, now);
  if (soldOut && live) {
    return { menuItemId, soldOut: true, until: String(line.sold_out_until), changed: false, said: "This line is already sold out. Nothing was changed." };
  }
  if (!soldOut && !live) {
    return { menuItemId, soldOut: false, until: null, changed: false, said: "This line is not sold out. Nothing was changed." };
  }

  let until: string | null = null;
  let said: string;
  if (soldOut) {
    if (input.timezone) {
      until = nextServiceDayStart(now, input.timezone).toISOString();
      said = `Sold out until 05:00. ${GUESTS}`;
    } else {
      until = new Date(now.getTime() + NO_ZONE_HOURS * 3600_000).toISOString();
      said = `Sold out for the next ${NO_ZONE_HOURS} hours: ${input.timezoneReason ?? "the house has no time zone set"}, so 05:00 could not be worked out. ${GUESTS}`;
    }
  } else {
    said = `Back on the menu. ${GUESTS}`;
  }

  // The house and the line's menu again on the write: the write must never land
  // on another house's line, or on a line of a different menu than the one read.
  // It does not check the menu's status: if another menu is made current between
  // the read above and this write, the line of the now-archived menu is marked
  // and the reply below is not true for that moment. Guests never see an
  // archived menu's lines, so nothing shows; a single statement joining
  // restaurant_menus.status = 'active' (an RPC) would close it.
  const { error: writeErr } = await sb
    .from("menu_items")
    .update({ sold_out_until: until, sold_out_by: soldOut ? userId : null })
    .eq("id", menuItemId)
    .eq("restaurant_id", restaurantId)
    .eq("menu_id", line.menu_id);
  if (writeErr) {
    throw new InternalServerErrorException(`The line could not be marked just now, so nothing was changed. Try again (${writeErr.message}).`);
  }
  return { menuItemId, soldOut, until, changed: true, said };
}
