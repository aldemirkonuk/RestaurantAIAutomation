/**
 * The guest section bar's two pure measures (r114 menu-7), kept apart so they are proved
 * with numbers: no layout is needed and a right-to-left page is as easy to feed as a left-to-right one.
 */

/** Which section the middle of the screen is in: the last one whose top is at or above it; the first when none is. */
export function sectionAtMiddle(tops: ReadonlyArray<number | null>, middle: number): number {
  let at = 0;
  tops.forEach((top, i) => {
    if (top !== null && top <= middle) at = i;
  });
  return at;
}

/**
 * How far the bar should scroll to bring a chip fully into view, centred; null when it is in view already.
 * Rects are on screen (getBoundingClientRect), so this reads the same either way round, and
 * `scrollLeft += delta` moves the view the same way in every browser's right-to-left model.
 */
export function centreDelta(chip: { left: number; right: number }, bar: { left: number; right: number }): number | null {
  if (chip.left >= bar.left && chip.right <= bar.right) return null;
  return (chip.left + chip.right) / 2 - (bar.left + bar.right) / 2;
}

/**
 * Where the bar has chips beyond its screen edge, so the edge can fade. Physical sides:
 * a right-to-left bar starts at scrollLeft 0 on its right and runs to a negative one.
 */
export function hiddenEdges(bar: { scrollLeft: number; scrollWidth: number; clientWidth: number; rtl: boolean }): { left: boolean; right: boolean } {
  const room = bar.scrollWidth - bar.clientWidth;
  if (room <= 1) return { left: false, right: false };
  const min = bar.rtl ? -room : 0;
  const max = bar.rtl ? 0 : room;
  return { left: bar.scrollLeft - min > 1, right: max - bar.scrollLeft > 1 };
}
