/**
 * Draws only the rows near the screen; the rest of a long list is empty room of
 * the same height, so the scrollbar, the count and a link into the list stay true.
 *
 * Rows measure themselves (a phone row is taller than a desk row), and one row
 * may be kept wherever it is (`keep`): the one with focus, or the one a record
 * was opened from, so the keyboard never loses its place.
 *
 * Give the list element `listRef`, every row `data-row={index}`, and draw `parts`.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** Rows drawn past each edge of the screen: a fast scroll and a Tab both land on a real row. */
const SPARE = 6;

export type NearPart = { row: number } | { gap: number; at: string };

/** Which rows meet the span `[from, to]`, and the room left around them. */
export function nearParts(heights: number[], from: number, to: number, keep: number | null): NearPart[] {
  let first = -1;
  let last = -1;
  let y = 0;
  for (let i = 0; i < heights.length; i++) {
    if (y + heights[i] > from && y < to) {
      if (first < 0) first = i;
      last = i;
    }
    y += heights[i];
  }
  // A list scrolled past keeps the end nearest the screen, never nothing.
  if (first < 0) first = last = from >= y ? heights.length - 1 : 0;
  first = Math.max(0, first - SPARE);
  last = Math.min(heights.length - 1, last + SPARE);
  const parts: NearPart[] = [];
  let gap = 0;
  const flush = (at: string) => {
    if (gap > 0) parts.push({ gap, at });
    gap = 0;
  };
  heights.forEach((h, i) => {
    if ((i >= first && i <= last) || i === keep) {
      flush(`before-${i > last ? 'kept-below' : i < first ? 'kept-above' : 'near'}`);
      parts.push({ row: i });
    } else gap += h;
  });
  flush('end');
  return parts;
}

export function useNearRows<T extends HTMLElement>(keys: readonly string[], guess: number, keep: number | null = null) {
  const listRef = useRef<T>(null);
  const known = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState(0);
  const [span, setSpan] = useState<[number, number]>([0, typeof window === 'undefined' ? 900 : window.innerHeight]);
  const [focus, setFocus] = useState<number | null>(null);
  const wantsFocus = useRef(false);

  const look = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    // Steps of 80 px: a render per step, not per pixel.
    const from = Math.floor(-top / 80) * 80;
    const to = from + window.innerHeight + 160;
    setSpan((was) => (was[0] === from && was[1] === to ? was : [from, to]));
  }, []);

  useEffect(() => {
    look();
    // Capture: the page scrolls inside the shell or an index of its own, not always the window.
    window.addEventListener('scroll', look, { capture: true, passive: true });
    window.addEventListener('resize', look);
    // Paper has no scrollbar: the whole list is drawn before the page is laid out for print.
    const whole = () => flushSync(() => setSpan([-Infinity, Infinity]));
    window.addEventListener('beforeprint', whole);
    window.addEventListener('afterprint', look);
    return () => {
      window.removeEventListener('beforeprint', whole);
      window.removeEventListener('afterprint', look);
      window.removeEventListener('scroll', look, { capture: true });
      window.removeEventListener('resize', look);
    };
  }, [look, keys]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    let changed = false;
    el.querySelectorAll<HTMLElement>(':scope > [data-row]').forEach((row) => {
      const key = keys[Number(row.dataset.row)];
      // What a row opens under itself is part of its height.
      const under = row.nextElementSibling;
      const h = row.getBoundingClientRect().height + (under?.hasAttribute('data-under') ? under.getBoundingClientRect().height : 0);
      if (key !== undefined && h > 0 && Math.abs((known.current.get(key) ?? 0) - h) >= 1) {
        known.current.set(key, h);
        changed = true;
      }
    });
    if (changed) setMeasured((n) => n + 1);
  });

  const parts = useMemo(() => {
    // The middle height, not the mean: one open record must not stretch every row not drawn yet.
    const seen = [...known.current.values()].sort((a, b) => a - b);
    const typical = seen.length > 0 ? seen[seen.length >> 1] : guess;
    return keys.length === 0 ? [] : nearParts(keys.map((k) => known.current.get(k) ?? typical), span[0], span[1], focus ?? keep);
    // `measured` is why this runs again: the heights live in a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, guess, span, focus, keep, measured]);

  const goTo = useCallback((index: number) => {
    wantsFocus.current = true;
    setFocus(Math.max(0, Math.min(keys.length - 1, index)));
  }, [keys.length]);

  useLayoutEffect(() => {
    if (!wantsFocus.current || focus === null) return;
    const row = listRef.current?.querySelector<HTMLElement>(`:scope > [data-row="${focus}"]`);
    if (!row) return;
    wantsFocus.current = false;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest' });
  }, [focus, parts]);

  /** Up and Down walk the whole list, Home and End jump, whatever is drawn. */
  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row]');
    if (!row || row !== e.target) return;
    const at = Number(row.dataset.row);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    goTo(to);
  }, [goTo, keys.length]);

  const onFocus = useCallback((e: React.FocusEvent) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row]');
    if (row) setFocus(Number(row.dataset.row));
  }, []);
  const onBlur = useCallback((e: React.FocusEvent) => {
    if (!wantsFocus.current && !e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(null);
  }, []);

  return { listRef, parts, listProps: { onKeyDown, onFocus, onBlur } };
}
