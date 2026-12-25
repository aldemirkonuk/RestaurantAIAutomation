/**
 * Two movements a page may make, both on the house curves (ADR 0443).
 *
 *   useArrive  its parts arrive once, in reading order, when data first lands.
 *   useReflow  rows that changed place travel there, so the eye can follow.
 *
 * Neither runs under reduced motion, neither moves layout (transform and
 * opacity only), and neither delays a tap: content is in the page from the
 * first frame.
 */

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { animate, ink, prefersReducedMotion, settle } from './motion';

const STEP_MS = 36;
/** Past this many, the rest arrive together: a long list is never waited for. */
const MOST = 8;

export function useArrive<T extends HTMLElement>(ready = true): RefObject<T> {
  const ref = useRef<T>(null);
  const done = useRef(false);
  useLayoutEffect(() => {
    if (!ready || done.current || !ref.current) return;
    done.current = true;
    if (prefersReducedMotion()) return;
    Array.from(ref.current.children).forEach((child, i) => {
      animate(
        child as HTMLElement,
        [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
        settle,
        { delay: Math.min(i, MOST) * STEP_MS, fill: 'backwards' },
      );
    });
  }, [ready]);
  return ref;
}

/** Children are matched across renders by their `data-key`. */
export function useReflow<T extends HTMLElement>(order: string): RefObject<T> {
  const ref = useRef<T>(null);
  const was = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    if (!ref.current) return;
    const now = new Map<string, number>();
    const still = prefersReducedMotion();
    const known = was.current.size > 0;
    for (const child of Array.from(ref.current.children) as HTMLElement[]) {
      const key = child.dataset.key;
      if (!key) continue;
      now.set(key, child.offsetTop);
      if (still || !known) continue;
      const before = was.current.get(key);
      if (before === undefined) animate(child, [{ opacity: 0 }, { opacity: 1 }], ink, { fill: 'none' });
      else if (before !== child.offsetTop) {
        animate(child, [{ transform: `translateY(${before - child.offsetTop}px)` }, { transform: 'none' }], settle, { fill: 'none' });
      }
    }
    was.current = now;
  }, [order]);
  return ref;
}
