/**
 * How a plot arrives (N-15, r58). Two small facts the drawings share and one
 * hook, kept out of `rp-plot.tsx` so the reduced-motion branch is one place:
 *
 *  - `reducedMotion()` — the reader's own setting, read once per use;
 *  - `tipMotion()` — what recharts' hover detail does when it moves: it slides
 *    to the next point in 120 ms, or, for a reader who asked for no motion,
 *    not at all;
 *  - `useDrawIn()` — bars rise from the baseline ONCE, when 40% of the plot
 *    has come into view, so a chart below the fold does not spend its entrance
 *    where nobody can see it.
 *
 * Only transform and opacity ever move (reports-next.css, `rp-grow`), so none
 * of this touches layout.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react';

/** The reader asked their system for less motion. A browser that cannot say is read as "no preference". */
export function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** The tooltip's own motion: a 120 ms slide on the house curve, off under reduced motion. */
export function tipMotion(): { isAnimationActive: boolean; animationDuration: number; animationEasing: 'ease-out' } {
  return { isAnimationActive: !reducedMotion(), animationDuration: 120, animationEasing: 'ease-out' };
}

/**
 * Bars hold flat and lines unseen (`pending`) until in view, then rise or draw once (`drawn`), then rest
 * (`settled`: painted where they are, nothing animates). `still` never moves:
 * reduced motion, or no way to tell what is in view.
 */
export type DrawState = 'still' | 'pending' | 'drawn' | 'settled';

/** The rise, in ms: the longest stagger sweep (160) plus one bar's own rise (320). The stylesheet's numbers, kept in step by a test. */
export const RISE_MS = 480;

/**
 * Which cutting and drawing a plot belongs to (`<cutting id>:<graph>`). A plot
 * whose key has already risen this page session starts `settled`, so a rotate,
 * a resize or a remount of the same drawing does not replay the entrance.
 */
export const DrawKey = createContext<string | null>(null);

const risen = new Set<string>();
/** Forget what has risen (tests only). */
export function forgetRisen(): void {
  risen.clear();
}

/** How much of the plot must be on screen before the bars rise. */
export const DRAW_AT = 0.4;

export function canDraw(): boolean {
  return typeof IntersectionObserver !== 'undefined' && !reducedMotion();
}

export function useDrawIn() {
  const ref = useRef<HTMLDivElement>(null);
  const key = useContext(DrawKey);
  const startOf = (k: string | null): DrawState =>
    k != null && risen.has(k) ? 'settled' : canDraw() ? 'pending' : 'still';
  const [state, setState] = useState<DrawState>(() => startOf(key));
  // Draw as Area -> Bars keeps this same plot mounted (one tree position), so
  // a new key is read here, not only on mount: a drawing never seen rises.
  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    setState(startOf(key));
  }
  useEffect(() => {
    if (state !== 'drawn') return;
    if (key != null) risen.add(key);
    // Not `animationend`: a stacked or folded drawing may have nothing that fires it.
    const t = setTimeout(() => setState('settled'), RISE_MS);
    return () => clearTimeout(t);
  }, [state, key]);
  useEffect(() => {
    if (state !== 'pending') return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setState('drawn');
          io.disconnect();
        }
      },
      { threshold: DRAW_AT },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [state]);
  return { ref, state };
}

/**
 * Hold a heavy mount until the first frame has painted (r103). A reader's tap
 * (a 365-day window, Arrange) must show the page answer in its first frame, so
 * the expensive part (124 bars, ten cards' drag and resize handles) mounts in a
 * later task. Returns true once that task has run for `key`; `null` means
 * nothing is waiting and always answers false. A key that changes waits again;
 * `null` forgets, so the next heavy mount holds a frame once more.
 */
export function useAfterPaint(key: string | null): boolean {
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (key === null) {
      setDone(null);
      return;
    }
    let t: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      t = setTimeout(() => setDone(key), 0);
    };
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(later) : (later(), 0);
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      if (t !== undefined) clearTimeout(t);
    };
  }, [key]);
  return key !== null && done === key;
}

/**
 * True when a card is on screen now. A node with no layout box (jsdom, a card not yet
 * laid out) answers true, so nothing waits where nothing can be measured.
 */
export function onScreenNow(el: Element | null): boolean {
  if (!el || typeof window === 'undefined') return true;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return true;
  return r.bottom > 0 && r.top < window.innerHeight;
}

/**
 * Arrange entry (r111-4): a card's controls row (two selects and their options) mounts in the
 * first frame only for a card the reader can see; the cards below the fold mount theirs a task
 * after the first paint. Decided once per entry, from where the card sat when Arrange was
 * tapped, so scrolling during the wait never changes which frame a card gets. No animation.
 */
export function useArrangeControls(arranging: boolean, root: { current: Element | null }): boolean {
  const seen = useRef<boolean | null>(null);
  if (!arranging) seen.current = null;
  else if (seen.current === null) seen.current = onScreenNow(root.current);
  const later = useAfterPaint(arranging ? 'controls' : null);
  return arranging && (seen.current === true || later);
}
