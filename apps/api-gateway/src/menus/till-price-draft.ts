import { ConflictException, InternalServerErrorException, NotFoundException } from "@nestjs/common";
import { copyIntoDraft, houseDayWords } from "./menu-copy";
import { toMinor, type MenuLineIn, type TillPriceLine, type TillPrices } from "./till-price-check";

/**
 * "Put the till's prices into a new draft" (r113 menu-g2, decision D2 of
 * GAP-menu-gap-r113). The client names the current menu and the lines it
 * ticked; it never sends a price. The server reads the till again (tillPrices)
 * and copies the current menu into a NEW draft (copyIntoDraft; a sold-out mark
 * still live is copied, because the plan opens inline for a same-day Make
 * current and must not put an 86ed dish back on sale), named "Till prices, <house day>", where a chosen line
 * takes the till's modal price only when the line has exactly one price (a
 * bottle or a glass, no printed sizes). Every other chosen line is copied as
 * it is and said in `skipped`. Nothing else in the copy changes, and nothing
 * on the current menu or the house is written: prices move only when the
 * draft is made current through its plan (ADR 0193).
 */

export const TILL_DRAFT_MAX_LINES = 200;

export const SKIP_TWO_PRICES = "the till's price fits neither its glass nor its bottle; change it by hand";
export const SKIP_SIZES = "the line prints sizes, so the till's one price fits none of them; change it by hand";
export const SKIP_ITEMS = "the till rings this good under more than one item; change it by hand";
export const SKIP_AGREES = "no longer differs: the till's price is one the menu prints";
export const SKIP_UNPAIRED = "no longer paired: the till has not rung it at one price often enough to say one";
export const SKIP_GONE = "no longer on the current menu";
export const SKIP_MOVED = "its prices changed while the draft was made; change it by hand";
export const NOTHING_TAKES_IT = "None of the chosen lines can take the till's price now, so no draft was made.";

type Db = { from: (table: string) => any };

export interface TillDraftChange {
  menuItemId: string;
  name: string;
  field: "bottle_price" | "by_glass_price";
  /** Major units of the house money. */
  from: number;
  to: number;
}

export interface TillDraftSkip {
  menuItemId: string;
  name: string | null;
  why: string;
}

export interface TillDraftReply {
  menuId: string;
  name: string;
  lines: number;
  copiedAt: string;
  timezone: string | null;
  changed: TillDraftChange[];
  skipped: TillDraftSkip[];
}

const priced = (v: unknown) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) > 0;

/** The one price field a line has, or the reason it has not exactly one. */
export function onePriceField(line: Record<string, unknown>): { field: "bottle_price" | "by_glass_price" } | { why: string } {
  if (Array.isArray(line.printed_sizes) && line.printed_sizes.length > 0) return { why: SKIP_SIZES };
  const bottle = priced(line.bottle_price);
  const glass = priced(line.by_glass_price);
  if (bottle && !glass) return { field: "bottle_price" };
  if (glass && !bottle) return { field: "by_glass_price" };
  return { why: SKIP_TWO_PRICES };
}

/**
 * Which chosen lines take which till price. `probe` compares a line whose
 * printed prices can match nothing: a line it still returns is paired at a
 * clear price (so "no longer differs"); one it does not is "no longer paired".
 */
export function planTillDraft(input: {
  chosen: string[];
  lines: Array<Record<string, unknown>>;
  till: TillPriceLine[];
  exponent: number;
  probe: ((lines: MenuLineIn[]) => TillPriceLine[]) | null;
}): { updates: Map<string, { field: "bottle_price" | "by_glass_price"; from: number; to: number; name: string }>; skipped: TillDraftSkip[] } {
  const byId = new Map(input.lines.map((l) => [String(l.id), l]));
  const tillOf = new Map(input.till.map((t) => [t.menuItemId, t]));
  const updates = new Map<string, { field: "bottle_price" | "by_glass_price"; from: number; to: number; name: string }>();
  const skipped: TillDraftSkip[] = [];
  for (const id of [...new Set(input.chosen)]) {
    const line = byId.get(id);
    if (!line) {
      skipped.push({ menuItemId: id, name: null, why: SKIP_GONE });
      continue;
    }
    const name = String(line.name ?? "");
    const hit = tillOf.get(id);
    if (!hit) {
      const unprintable = { ...line, by_glass_price: null, bottle_price: null, printed_sizes: [{ price: 1e9 }] } as MenuLineIn;
      const paired = input.probe ? input.probe([unprintable]).length > 0 : false;
      skipped.push({ menuItemId: id, name, why: paired ? SKIP_AGREES : SKIP_UNPAIRED });
      continue;
    }
    const one = onePriceField(line);
    if ("why" in one) {
      skipped.push({ menuItemId: id, name, why: one.why });
      continue;
    }
    if (hit.pairedBy === "good" && (hit.tillItems ?? 0) > 1) {
      skipped.push({ menuItemId: id, name, why: SKIP_ITEMS });
      continue;
    }
    const from = toMinor(line[one.field], input.exponent);
    updates.set(id, { field: one.field, from: (from ?? 0) / 10 ** input.exponent, to: hit.tillMinor / 10 ** input.exponent, name });
  }
  return { updates, skipped };
}

export async function tillPricesIntoDraft(
  sb: Db,
  input: {
    restaurantId: string;
    userId: string;
    menuId: string;
    lineIds: string[];
    till: TillPrices & { menuId: string | null };
    probe: ((lines: MenuLineIn[]) => TillPriceLine[]) | null;
    timezone: string | null;
    /** r114: the device's zone, only for the draft's name when the house has none (the page then says it uses the device clock). */
    deviceZone?: string | null;
    now?: Date;
  },
  log: { error: (m: string) => void } = { error: () => undefined },
): Promise<TillDraftReply> {
  const { restaurantId, menuId, till } = input;
  const { data: menu, error: menuErr } = await sb
    .from("restaurant_menus")
    .select("id, status")
    .eq("id", menuId)
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (menuErr) throw new InternalServerErrorException(`The menu could not be read just now, so no draft was made (${menuErr.message}).`);
  if (!menu) throw new NotFoundException("Menu not found");
  if (till.reason || till.exponent === null) throw new ConflictException(`${till.reason ?? "The till's prices cannot be read as the house's money."} Nothing was made.`);
  if (menu.status !== "active" || till.menuId !== menuId) {
    throw new ConflictException("This is no longer the current menu, so nothing was made. Read the page again to see the till against the current menu.");
  }

  const { data, error } = await sb
    .from("menu_items")
    .select("id, name, bottle_price, by_glass_price, printed_sizes, inventory_item_id")
    .eq("menu_id", menuId)
    .eq("restaurant_id", restaurantId)
    .neq("status", "discarded")
    .in("id", [...new Set(input.lineIds)]);
  if (error) throw new InternalServerErrorException(`The chosen lines could not be read just now, so no draft was made (${error.message}).`);
  const plan = planTillDraft({ chosen: input.lineIds, lines: (data ?? []) as Array<Record<string, unknown>>, till: till.lines, exponent: till.exponent, probe: input.probe });
  if (plan.updates.size === 0) {
    throw new ConflictException({ statusCode: 409, message: NOTHING_TAKES_IT, skipped: plan.skipped });
  }

  const changed: TillDraftChange[] = [];
  const skipped = [...plan.skipped];
  // r114: with no house zone the page says its dates are on this device's clock, so the name's
  // day is on that clock too, never a UTC day beside it. No usable zone at all still says UTC.
  const day = houseDayWords(input.now ?? new Date(), input.timezone ?? input.deviceZone ?? null);
  const made = await copyIntoDraft(
    sb,
    {
      restaurantId,
      menuId,
      userId: input.userId,
      name: () => `Till prices, ${day}`,
      notCurrent: "This is no longer the current menu, so nothing was made. Read the page again to see the till against the current menu.",
      keepLiveSoldOut: input.now ?? new Date(),
      // r115: the copy reads the lines again, so a planned line may have moved (SKIP_MOVED) or left
      // the menu since the plan. When no planned line still takes the till's price, a draft would
      // change nothing: refuse in words before anything is written, saying each line.
      beforeWrite: () => {
        for (const [id, u] of plan.updates) {
          if (!changed.some((c) => c.menuItemId === id) && !skipped.some((s) => s.menuItemId === id)) skipped.push({ menuItemId: id, name: u.name, why: SKIP_GONE });
        }
        if (changed.length === 0) {
          throw new ConflictException({ statusCode: 409, message: NOTHING_TAKES_IT, skipped });
        }
      },
    },
    (line) => {
      const id = String(line.id);
      const u = plan.updates.get(id);
      if (!u) return {};
      // The copy reads the line again: a line whose prices moved since the plan is copied as it now is.
      const one = onePriceField(line);
      if ("why" in one || one.field !== u.field || toMinor(line[u.field], till.exponent as number) !== Math.round(u.from * 10 ** (till.exponent as number))) {
        skipped.push({ menuItemId: id, name: u.name, why: SKIP_MOVED });
        return {};
      }
      changed.push({ menuItemId: id, name: u.name, field: u.field, from: u.from, to: u.to });
      return { [u.field]: u.to };
    },
    log,
  );
  return { ...made, timezone: input.timezone, changed, skipped };
}
