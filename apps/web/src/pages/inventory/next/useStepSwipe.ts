/**
 * Swipe between goods in the drawer on a phone (r114 inventory-g3).
 *
 * The drawer steps by its Previous/Next buttons and J/K. On a phone the body
 * also follows a horizontal finger and, past the threshold, steps through the
 * same stepRef as the buttons: a swipe left is the next good, a swipe right
 * the previous one (the Android "swipe views" pattern: the view follows the
 * finger, and you move between detail items without going back to the list).
 *
 * The session's calls (BUILD-inventory-gap-r114):
 *   - Only on a coarse pointer and in the Sheet's phone form; a trackpad's
 *     horizontal wheel is ambiguous with table scroll, so desktop keeps keys
 *     and buttons.
 *   - Pointer events with `touch-action: pan-y`: the page still scrolls
 *     vertically, and the Sheet's own vertical handle drag is untouched.
 *   - The axis locks after 10 px, horizontal only when |dx| > 1.5|dy|.
 *   - Starts within 24 px of the left edge (the iOS back gesture), inside a
 *     field or [data-noswipe], or inside anything that scrolls sideways, are
 *     not swipes.
 *   - The body follows 1:1 by transform translateX only; `will-change` is set
 *     only while dragging. At an end with no neighbour the pull is resisted
 *     (dx x 0.3) and never steps.
 *   - Commit at |dx| >= 30% of the body's width, or a flick of >= 0.5 px/ms
 *     the same way. Otherwise it springs back over 200 ms from where it is.
 *     pointercancel or a second finger springs back too.
 *   - Reduced motion: no follow (no inline transform is ever set) and no
 *     entrance; a release past the threshold swaps the body at once.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { enter } from '../../../lib/mudavym/motion';

/** The Sheet's own phone form (Sheet.tsx PHONE_QUERY); ItemDrawer.swipe.test.tsx pins the two together. */
export const SHEET_PHONE_QUERY = '(max-width: 639px)';
export const COARSE_QUERY = '(pointer: coarse)';

export const SWIPE = {
  lockPx: 10,
  axisRatio: 1.5,
  edgePx: 24,
  commitShare: 0.3,
  commitVelocity: 0.5,
  resist: 0.3,
  springMs: enter.ms,
  ease: enter.easing,
} as const;

/** A media query, live. jsdom and old browsers without matchMedia answer false. */
export function useMedia(query: string): boolean {
  const read = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query)?.matches === true;
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    if (!mql) return;
    const onChange = () => setOn(mql.matches);
    onChange();
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, [query]);
  return on;
}

export interface StepSwipeOptions {
  enabled: boolean;
  reduced: boolean;
  canPrev: boolean;
  canNext: boolean;
  onStep: (d: 'next' | 'prev') => void;
}

const FIELD = 'input, select, textarea, [contenteditable="true"], [data-noswipe]';

/** True when the start is inside something that scrolls sideways, between `target` and the body. */
function insideSideScroll(target: Element | null, body: HTMLElement): boolean {
  for (let n: Element | null = target; n && n !== body.parentElement; n = n.parentElement) {
    // Only a box that scrolls on X counts: clipped text (overflow hidden, an ellipsis) is wider than
    // its box but nothing under the finger moves sideways.
    if (n.scrollWidth > n.clientWidth) {
      const ox = window.getComputedStyle(n).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
    }
  }
  return false;
}

/**
 * Returns a callback ref for the step body. The body is remounted per good,
 * so the listeners follow the element.
 */
export function useStepSwipe(opts: StepSwipeOptions): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const live = useRef(opts);
  live.current = opts;

  useEffect(() => {
    if (!el || !opts.enabled) return;
    let pointer: number | null = null;
    let x0 = 0;
    let y0 = 0;
    let axis: 'x' | 'y' | null = null;
    let dx = 0;
    let samples: Array<{ t: number; x: number }> = [];
    let dragged = false;
    let settle: number | null = null;
    let dragClear: number | null = null;

    const clear = () => {
      el.style.transform = '';
      el.style.transition = '';
      el.style.willChange = '';
    };
    const springBack = () => {
      if (live.current.reduced || dx === 0) {
        clear();
        return;
      }
      el.style.transition = `transform ${SWIPE.springMs}ms ${SWIPE.ease}`;
      el.style.transform = 'translateX(0px)';
      el.style.willChange = '';
      if (settle !== null) window.clearTimeout(settle);
      settle = window.setTimeout(clear, SWIPE.springMs + 20);
    };
    const reset = () => {
      pointer = null;
      axis = null;
      dx = 0;
      samples = [];
    };
    const velocity = (): number => {
      // Over the last 100 ms of the drag; a gap under 16 ms (one frame) is no flick.
      const last = samples[samples.length - 1];
      if (!last) return 0;
      const first = samples.find((s) => last.t - s.t <= 100) ?? last;
      const dt = last.t - first.t;
      return dt >= 16 ? (last.x - first.x) / dt : 0;
    };

    // A touch swipe that springs back fires no click, so `dragged` would outlive its drag and eat
    // the next tap's click. A click that follows a drag arrives at once; give it 400 ms.
    const expireDrag = () => {
      if (dragClear !== null) window.clearTimeout(dragClear);
      dragClear = window.setTimeout(() => {
        dragged = false;
        dragClear = null;
      }, 400);
    };
    const onDown = (e: PointerEvent) => {
      dragged = false;
      if (pointer !== null) {
        // A second finger: this is no swipe.
        springBack();
        reset();
        return;
      }
      if (e.button !== undefined && e.button !== 0) return;
      if (e.clientX < SWIPE.edgePx) return;
      const t = e.target as Element | null;
      if (t?.closest?.(FIELD)) return;
      if (insideSideScroll(t, el)) return;
      if (settle !== null) {
        window.clearTimeout(settle);
        settle = null;
      }
      pointer = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      dragged = false;
      samples = [{ t: performance.now(), x: e.clientX }];
    };
    const onMove = (e: PointerEvent) => {
      if (pointer === null || e.pointerId !== pointer) return;
      const mx = e.clientX - x0;
      const my = e.clientY - y0;
      if (axis === null) {
        if (Math.hypot(mx, my) < SWIPE.lockPx) return;
        axis = Math.abs(mx) > SWIPE.axisRatio * Math.abs(my) ? 'x' : 'y';
        if (axis === 'y') return;
        try {
          el.setPointerCapture?.(e.pointerId);
        } catch {
          /* a pointer already released cannot be captured */
        }
      }
      if (axis !== 'x') return;
      dragged = true;
      dx = mx;
      samples.push({ t: performance.now(), x: e.clientX });
      if (samples.length > 12) samples.shift();
      if (live.current.reduced) return;
      const { canPrev, canNext } = live.current;
      const free = (dx < 0 && canNext) || (dx > 0 && canPrev);
      el.style.transition = 'none';
      el.style.willChange = 'transform';
      el.style.transform = `translateX(${free ? dx : dx * SWIPE.resist}px)`;
    };
    const onUp = (e: PointerEvent) => {
      if (pointer === null || e.pointerId !== pointer) return;
      if (axis !== 'x') {
        reset();
        return;
      }
      if (dragged) expireDrag();
      const width = el.getBoundingClientRect().width || el.clientWidth || 1;
      const v = velocity();
      const d: 'next' | 'prev' = dx < 0 ? 'next' : 'prev';
      const { canPrev, canNext } = live.current;
      const has = d === 'next' ? canNext : canPrev;
      const far = Math.abs(dx) >= SWIPE.commitShare * width;
      const flick = Math.abs(v) >= SWIPE.commitVelocity && Math.sign(v) === Math.sign(dx);
      if (dx !== 0 && has && (far || flick)) {
        clear();
        reset();
        live.current.onStep(d);
        return;
      }
      springBack();
      reset();
    };
    const onCancel = (e: PointerEvent) => {
      if (pointer === null || e.pointerId !== pointer) return;
      if (dragged) expireDrag();
      springBack();
      reset();
    };
    // A drag ends with a click on whatever was under the finger; that click is not a tap.
    const onClick = (e: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      e.stopPropagation();
      e.preventDefault();
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    el.addEventListener('click', onClick, true);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
      el.removeEventListener('click', onClick, true);
      if (settle !== null) window.clearTimeout(settle);
      if (dragClear !== null) window.clearTimeout(dragClear);
      clear();
    };
  }, [el, opts.enabled]);

  return useCallback((node: HTMLElement | null) => setEl(node), []);
}
