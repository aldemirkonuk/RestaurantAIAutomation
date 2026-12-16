import type { MenuPlan } from "./menus.service";
import { toMinor } from "./menu-diff";

/**
 * A price on the menu that looks misread (r115 menu-g1). Pure: the plan hands
 * its lines and its dish changes here, after the fingerprint was made, and the
 * result is SAID, never decided. It never refuses a make-current (the
 * session's call: it warns, it does not block).
 *
 * The rules, each one a way the warning could lie:
 * - Integer minor units only, so 12.5 and 12.50 are one price and float noise
 *   is never a ratio.
 * - Bottle with bottle, glass with glass: a glass price is never held against a
 *   bottle price, where 5 times is normal.
 * - A wine line: the menu's price against the house's price NOW (the plan's
 *   bottle/glass kinds). A dish line: the new menu's price against the current
 *   menu's (kitchenChanges, `moved` only).
 * - Both prices must be above 0. A blank, a 0, a price that is now priced or no
 *   longer priced, a line not compared (on the menu twice, other money) and a
 *   printed size are never flagged.
 * - "decimal": the larger over the smaller is within 0.5% of 10, 100 or 1000
 *   (a decimal point read one, two or three places off). "far": the ratio is 3
 *   or more and is not decimal.
 */

/** How far a ratio may sit from 10/100/1000 and still read as a decimal slip. */
export const DECIMAL_TOLERANCE = 0.005;
/** The ratio from which two prices are said to be far apart. */
export const FAR_RATIO = 3;
const FACTORS = [10, 100, 1000] as const;

export type Misread =
  | { how: "decimal"; factor: 10 | 100 | 1000; lower: boolean }
  | { how: "far"; times: number; lower: boolean };

export interface MisreadPrice {
  /** The plan row's line, for a wine; null for a dish (it has no plan row). */
  menuItemId: string | null;
  name: string;
  section: string | null;
  /** A wine line (plan row) or a dish line (what changes for the dishes). */
  line: "wine" | "dish";
  kind: "bottle" | "glass";
  /** What this menu reads, integer minor units. */
  menuMinor: number;
  /** The house's price now (a wine) or the current menu's (a dish), integer minor units. */
  baseMinor: number;
  how: "decimal" | "far";
  /** 10, 100 or 1000 for a decimal slip; null when far. */
  factor: number | null;
  /** The ratio, larger over smaller, to one decimal place. */
  times: number;
  /** True when the menu reads LOWER than the price it is held against. */
  lower: boolean;
}

function positiveMinor(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
}

/** The misread a menu price shows against the price it is held against, or null. */
export function misreadOf(baseMinor: unknown, menuMinor: unknown): Misread | null {
  const base = positiveMinor(baseMinor);
  const menu = positiveMinor(menuMinor);
  if (base === null || menu === null || base === menu) return null;
  const lower = menu < base;
  const ratio = Math.max(base, menu) / Math.min(base, menu);
  for (const factor of FACTORS) {
    if (Math.abs(ratio - factor) / factor <= DECIMAL_TOLERANCE) return { how: "decimal", factor, lower };
  }
  if (ratio >= FAR_RATIO) return { how: "far", times: Math.round(ratio * 10) / 10, lower };
  return null;
}

/**
 * Every price on a plan that looks misread: the wines first, in the plan's
 * order (bottle, then glass), then the dishes in kitchenChanges' order.
 */
export function planMisreads(plan: Pick<MenuPlan, "lines" | "kitchenChanges">): MisreadPrice[] {
  const out: MisreadPrice[] = [];
  const push = (m: Misread | null, row: Omit<MisreadPrice, "how" | "factor" | "times" | "lower">) => {
    if (!m) return;
    const times = Math.round((Math.max(row.baseMinor, row.menuMinor) / Math.min(row.baseMinor, row.menuMinor)) * 10) / 10;
    out.push({ ...row, how: m.how, factor: m.how === "decimal" ? m.factor : null, times, lower: m.lower });
  };
  for (const l of plan.lines) {
    for (const k of [l.bottle, l.glass]) {
      const menuMinor = toMinor(k.menuPrice);
      const baseMinor = toMinor(k.housePrice);
      if (menuMinor === null || baseMinor === null) continue;
      push(misreadOf(baseMinor, menuMinor), {
        menuItemId: l.menuItemId,
        name: l.name,
        section: l.category,
        line: "wine",
        kind: k.kind,
        menuMinor,
        baseMinor,
      });
    }
  }
  for (const c of plan.kitchenChanges?.changed ?? []) {
    if (c.how !== "moved" || c.wasMinor === null || c.nowMinor === null) continue;
    push(misreadOf(c.wasMinor, c.nowMinor), {
      menuItemId: null,
      name: c.name,
      section: c.section,
      line: "dish",
      kind: c.priceKind,
      menuMinor: c.nowMinor,
      baseMinor: c.wasMinor,
    });
  }
  return out;
}
