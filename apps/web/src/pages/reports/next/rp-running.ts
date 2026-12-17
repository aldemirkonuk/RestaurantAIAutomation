/**
 * "Running total" (reports-r114-g3): the till's takings or checks summed day
 * by day across the window, with the window before laid beside it slot for
 * slot. Pure: the till register (`rp-registers-trade.tsx`) hands it the days.
 *
 * - Only measures that sum are offered (takings, checks). An average check
 *   summed day on day means nothing, so it is never a running total.
 * - A day with no check adds 0: the line stays flat, which is the truth. A day
 *   whose checks carried no total (null, not absent) is not a quiet day: when
 *   `stopAtUnknown`, the line is null from that day to the end.
 * - The last point is the window's own total; the prior's last point is the
 *   prior's total. Nothing is rounded or re-filed on the way.
 * - The window's last day is today, still trading, so how far ahead or
 *   behind is said at the last WHOLE day, never at today.
 */

/** One running line, and the prior's beside it slot for slot (null: not drawn). */
export interface Running {
  now: Array<number | null>;
  prior: Array<number | null> | null;
}

const add = (vals: Array<number | null | undefined>, stopAtUnknown: boolean): Array<number | null> => {
  let sum = 0;
  let dark = false;
  return vals.map((v) => {
    if (stopAtUnknown && v === null) dark = true;
    return dark ? null : (sum += v ?? 0);
  });
};

/**
 * The running sums of `shown` (every house day of the window, in order), and of
 * `priorSpan` beside it when the two line up slot for slot.
 */
export function runningOf(
  shown: string[],
  valueOf: (date: string) => number | null | undefined,
  priorSpan: string[] | null,
  priorOf: ((date: string) => number | null | undefined) | null,
  stopAtUnknown = false,
): Running {
  const now = add(shown.map(valueOf), stopAtUnknown);
  const prior = priorSpan && priorOf && priorSpan.length === shown.length ? add(priorSpan.map(priorOf), stopAtUnknown) : null;
  return { now, prior };
}

/**
 * How far ahead of the prior the window stands at its last whole day (the slot
 * before today): `day` is 1-based. Null when there is no prior or no whole day.
 */
export function gapAtLastWholeDay(r: Running): { day: number; gap: number } | null {
  const k = r.now.length - 2;
  if (!r.prior || k < 0) return null;
  const [a, b] = [r.now[k], r.prior[k]];
  return a == null || b == null ? null : { day: k + 1, gap: a - b };
}

/** "Ahead of the window before by $1.2K on day 29 (today is left out, still trading)." `before` names what it is set against. */
export function gapWords(g: { day: number; gap: number }, format: (v: number) => string, before = 'the window before'): string {
  const tail = `on day ${g.day} (today is left out, still trading)`;
  if (g.gap === 0) return `Level with ${before} ${tail}.`;
  return `${g.gap > 0 ? 'Ahead of' : 'Behind'} ${before} by ${format(Math.abs(g.gap))} ${tail}.`;
}
