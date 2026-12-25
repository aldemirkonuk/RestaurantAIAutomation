import { useLayoutEffect, useRef, type RefObject } from 'react';
import { animate, ink, prefersReducedMotion, settle } from '../../../lib/mudavym/motion';

/**
 * Is `next` the list `prev` with one row put in, taken out, or moved? That is
 * a thing that happened to one row, and the eye can follow it. A new sort or a
 * search is another list: it is there at once.
 */
export function oneMoved(prev: readonly string[], next: readonly string[]): boolean {
  const grew = next.length - prev.length;
  if (Math.abs(grew) > 1) return false;
  let a = 0;
  while (a < prev.length && a < next.length && prev[a] === next[a]) a++;
  let p = prev.length;
  let n = next.length;
  while (p > a && n > a && prev[p - 1] === next[n - 1]) p--, n--;
  if (grew === 1) return p === a;
  if (grew === -1) return n === a;
  if (p === a) return false;
  const was = prev.slice(a, p);
  const now = next.slice(a, n);
  // One row carried down, or one carried up.
  return was.slice(1).concat(was[0]).every((id, i) => id === now[i]) || [was[was.length - 1], ...was.slice(0, -1)].every((id, i) => id === now[i]);
}

/** The rows of a long table (`data-key`) travel to their new place when one of them has moved group, arrived or left. */
export function useOneMoved<T extends HTMLElement>(order: readonly string[]): RefObject<T> {
  const ref = useRef<T>(null);
  const was = useRef<{ order: readonly string[]; tops: Map<string, number> }>({ order: [], tops: new Map() });
  useLayoutEffect(() => {
    if (!ref.current) return;
    const { order: before, tops } = was.current;
    const move = before !== order && before.length > 0 && oneMoved(before, order) && !prefersReducedMotion();
    const now = new Map<string, number>();
    for (const row of Array.from(ref.current.children) as HTMLElement[]) {
      const key = row.dataset.key;
      if (!key) continue;
      now.set(key, row.offsetTop);
      if (!move) continue;
      const top = tops.get(key);
      if (top === undefined) animate(row, [{ opacity: 0 }, { opacity: 1 }], ink, { fill: 'none' });
      else if (top !== row.offsetTop) animate(row, [{ transform: `translateY(${top - row.offsetTop}px)` }, { transform: 'none' }], settle, { fill: 'none' });
    }
    was.current = { order, tops: now };
  });
  return ref;
}
