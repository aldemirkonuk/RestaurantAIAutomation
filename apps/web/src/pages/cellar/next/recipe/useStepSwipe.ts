/**
 * Swipe between drinks in "At the bar" (r114 drinks-g2). A horizontal drag follows the finger on the element (1:1, then a rubber
 * band past 64 px); a release past a quarter of the width, or a flick, steps; otherwise it springs home on stiffness 260,
 * damping 26, mass 1 (the sampled curve from lib/mudavym/motion). The decision and the numbers are atTheBarRules.ts.
 * Under reduced motion the content never follows and nothing springs: a release that commits still steps.
 * The page still scrolls up and down (`touch-action: pan-y` in the css); the axis locks after 10 px.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { springLinear } from '../../../../lib/mudavym/motion';
import { SWIPE, followed, mayStartSwipe, release } from './atTheBarRules';

export interface StepSwipe {
  reduced: boolean;
  canPrev: boolean;
  canNext: boolean;
  /** `fromPx` is where the content sits under the finger, so the exit starts from there and nothing jumps. */
  onStep: (dir: 'next' | 'prev', fromPx: number) => void;
}

/** Returns a callback ref for the element that follows the finger; the listeners follow the element. */
export function useStepSwipe(opts: StepSwipe): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const live = useRef(opts);
  live.current = opts;

  useEffect(() => {
    if (!el) return;
    let pointer: number | null = null;
    let x0 = 0;
    let y0 = 0;
    let axis: 'x' | 'y' | null = null;
    let dx = 0;
    let samples: Array<{ t: number; x: number }> = [];
    let dragged = false;

    const home = () => {
      const from = el.style.transform;
      el.style.transform = '';
      el.style.willChange = '';
      if (live.current.reduced || !from || typeof el.animate !== 'function') return;
      const s = springLinear(SWIPE.spring.stiffness, SWIPE.spring.damping, SWIPE.spring.mass);
      el.animate([{ transform: from }, { transform: 'translateX(0px)' }], { duration: s.ms, easing: s.easing });
    };
    const velocity = () => {
      const last = samples[samples.length - 1];
      if (!last) return 0;
      const first = samples.find((s) => last.t - s.t <= 100) ?? last;
      const dt = last.t - first.t;
      return dt >= 16 ? (last.x - first.x) / dt : 0;
    };
    const reset = () => {
      pointer = null;
      axis = null;
      dx = 0;
      samples = [];
    };

    const onDown = (e: PointerEvent) => {
      if (pointer !== null) {
        home();
        reset();
        return;
      }
      if (e.button !== undefined && e.button !== 0) return;
      if (!mayStartSwipe(e.clientX, e.target as Element | null)) return;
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
        axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
        if (axis === 'x') {
          try {
            el.setPointerCapture?.(e.pointerId);
          } catch {
            /* a pointer already released cannot be captured */
          }
        }
      }
      if (axis !== 'x') return;
      dragged = true;
      dx = mx;
      samples.push({ t: performance.now(), x: e.clientX });
      if (samples.length > 12) samples.shift();
      if (live.current.reduced) return;
      el.style.willChange = 'transform';
      el.style.transform = `translateX(${followed(dx)}px)`;
    };
    const onUp = (e: PointerEvent) => {
      if (pointer === null || e.pointerId !== pointer) return;
      if (axis !== 'x') {
        reset();
        return;
      }
      const { canPrev, canNext } = live.current;
      const dx0 = dx;
      const verdict = release({ dx, width: el.getBoundingClientRect().width || el.clientWidth || 1, velocity: velocity(), canPrev, canNext });
      reset();
      if (verdict === 'back') {
        home();
        return;
      }
      const fromPx = live.current.reduced ? 0 : followed(dx0);
      el.style.transform = '';
      el.style.willChange = '';
      live.current.onStep(verdict, fromPx);
    };
    const onCancel = (e: PointerEvent) => {
      if (pointer === null || e.pointerId !== pointer) return;
      home();
      reset();
    };
    // The click that ends a drag is not a tap on whatever was under the finger.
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
      el.style.transform = '';
      el.style.willChange = '';
    };
  }, [el]);

  return useCallback((node: HTMLElement | null) => setEl(node), []);
}
