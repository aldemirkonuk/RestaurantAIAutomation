/**
 * The phone sheet under a finger, and the picture a sheet leaves behind.
 *
 * Dragging the grabber or the sheet's head moves the sheet with the hand; the
 * release is read from where it was let go and how fast: the nearest height,
 * or closed. A tap on the grabber still cycles the heights and the arrows
 * still step them, so the drag is never the only way (WCAG 2.2 SC 2.5.7).
 */
import { useCallback, useRef, type PointerEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { animate, depart, prefersReducedMotion, tuck } from '../../lib/mudavym/motion';

/** The heights of sheet.css, as parts of the window. */
const PART = { peek: 0.34, half: 0.58, full: 0.92 } as const;
type Rest = keyof typeof PART;

/** Less than this is a tap, not a drag. */
const TAP_PX = 8;
/** How far ahead a release looks, in ms of its own speed. */
const LOOK_AHEAD_MS = 140;
/** How long a close may take before it counts as refused. */
const REFUSED_MS = 120;
const CONTROL = 'a,button,input,select,textarea,label,[role="button"],[contenteditable]';

export interface SheetHand {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
}

/**
 * A tap that makes the sheet shorter is followed by a click where the finger
 * was: by then that is the scrim, and the scrim closes the sheet.
 */
function eatClick(): void {
  const eat = (c: MouseEvent) => {
    if (c.detail === 0) return; // a keyboard's click
    c.stopPropagation();
    c.preventDefault();
    done();
  };
  const done = () => window.removeEventListener('click', eat, true);
  window.addEventListener('click', eat, true);
  setTimeout(done, 300);
}

/** Where the panel is drawn now, in px below its resting place. */
function offsetNow(panel: HTMLElement): number {
  if (!panel.style.transform && !panel.getAnimations?.().length) return 0;
  const m = getComputedStyle(panel).transform;
  return m && m !== 'none' && typeof DOMMatrix === 'function' ? new DOMMatrix(m).m42 : 0;
}

export function useSheetHand({
  panelRef,
  rests,
  detent,
  setDetent,
  onTap,
  onClose,
}: {
  panelRef: RefObject<HTMLElement | null>;
  rests: readonly Rest[];
  detent: Rest;
  setDetent: (d: Rest) => void;
  /** A tap on the grabber. */
  onTap: () => void;
  /** Let go below the lowest height. */
  onClose: () => void;
}): { hand: SheetHand; comeBackIfRefused: (back?: () => void) => void } {
  const grip = useRef<{ y: number; dy: number; lastY: number; lastT: number; speed: number; head: boolean } | null>(null);
  const moving = useRef<Animation | null>(null);

  const place = useCallback((y: number) => {
    const panel = panelRef.current;
    if (!panel) return;
    panel.style.transform = y === 0 ? '' : `translateY(${y}px)`;
    const scrim = panel.parentElement?.querySelector<HTMLElement>('.mdv-ovl__scrim');
    const h = panel.offsetHeight || 1;
    if (scrim) scrim.style.opacity = y > 0 ? String(Math.max(0, 1 - y / h)) : '';
  }, [panelRef]);

  /** Travel to `to`, then `done`. At once where nothing may move. */
  const travel = useCallback((from: number, to: number, done: () => void) => {
    const panel = panelRef.current;
    const run =
      panel && !prefersReducedMotion()
        ? animate(panel, [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], tuck, { fill: 'forwards' })
        : null;
    if (!run) return done();
    moving.current = run;
    run.onfinish = () => {
      if (moving.current !== run) return;
      moving.current = null;
      done();
      run.cancel();
    };
  }, [panelRef]);

  /**
   * Called after a leave gesture has asked the owner to close. An owner with
   * work out refuses, and then the sheet goes back to its height: what the work
   * answers must not land below the edge of the screen.
   */
  const comeBackIfRefused = useCallback((back?: () => void) => {
    const panel = panelRef.current;
    if (!panel) return;
    setTimeout(() => {
      if (panelRef.current !== panel) return;
      back?.();
      if (grip.current) return;
      const at = offsetNow(panel);
      moving.current = null;
      panel.getAnimations?.().forEach((a) => a.cancel());
      place(0);
      if (at > 0) travel(at, 0, () => {});
    }, REFUSED_MS);
  }, [panelRef, place, travel]);

  const rest = (dy: number, to: Rest) => {
    const tall = (d: Rest) => PART[d] * window.innerHeight;
    const grow = tall(to) - tall(detent);
    if (grow < 0) {
      // Shorter: go down first, then take the height, so no gap opens below.
      travel(dy, -grow, () => {
        flushSync(() => setDetent(to));
        place(0);
      });
      return;
    }
    if (grow > 0) flushSync(() => setDetent(to));
    place(0);
    travel(dy + grow, 0, () => {});
  };

  const hand: SheetHand = {
    onPointerDown: (e) => {
      const head = !e.currentTarget.matches('button');
      if (e.button > 0 || (head && (e.target as Element).closest(CONTROL))) return;
      // Caught mid-travel (settling, or still opening): carry on from where it is.
      let at = 0;
      const panel = panelRef.current;
      if (panel) {
        at = offsetNow(panel);
        moving.current = null;
        panel.getAnimations?.().forEach((a) => a.cancel());
        place(at);
      }
      grip.current = { y: e.clientY - at, dy: at, lastY: e.clientY, lastT: e.timeStamp, speed: 0, head };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e) => {
      const g = grip.current;
      if (!g) return;
      const dt = e.timeStamp - g.lastT;
      if (dt > 0) g.speed = 0.6 * ((e.clientY - g.lastY) / dt) + 0.4 * g.speed;
      g.lastY = e.clientY;
      g.lastT = e.timeStamp;
      g.dy = e.clientY - g.y;
      if (prefersReducedMotion()) return;
      // Never off its bottom edge: pulled up, it gets taller on release.
      place(Math.max(0, g.dy));
    },
    onPointerUp: (e) => {
      const g = grip.current;
      grip.current = null;
      if (!g) return;
      const dy = e.clientY - g.y;
      if (Math.abs(dy) < TAP_PX) {
        place(0);
        if (!g.head) {
          eatClick();
          onTap();
        }
        return;
      }
      const speed = e.timeStamp - g.lastT > 80 ? 0 : g.speed;
      const tall = PART[detent] * window.innerHeight;
      const ahead = tall - dy - speed * LOOK_AHEAD_MS;
      const heights = rests.map((d) => PART[d] * window.innerHeight);
      const lowest = Math.min(...heights);
      if (dy > 0 && ahead < lowest * 0.6) {
        onClose();
        return;
      }
      let to = detent;
      rests.forEach((d, i) => {
        if (Math.abs(heights[i] - ahead) < Math.abs(PART[to] * window.innerHeight - ahead)) to = d;
      });
      rest(Math.max(0, dy), to);
    },
    onPointerCancel: () => {
      const g = grip.current;
      grip.current = null;
      if (g) rest(g.dy > 0 ? g.dy : 0, detent);
    },
  };
  return { hand, comeBackIfRefused };
}

/**
 * The sheet has closed: the caller knows, focus is home, the page is live. This
 * is only its picture leaving, the way it came. `overlay` is the element React
 * has just taken out of the document; it is put back for 160 ms, inert and out
 * of the accessibility tree, and removed.
 */
export function leavePicture(overlay: HTMLElement, bottom: boolean, scrollTop: number): void {
  const panel = overlay.querySelector<HTMLElement>('.mdv-ovl__panel');
  if (overlay.isConnected || !panel || prefersReducedMotion() || typeof panel.animate !== 'function') return;
  overlay.querySelector('.mdv-ovl__scrim')?.remove();
  overlay.setAttribute('aria-hidden', 'true');
  overlay.setAttribute('inert', '');
  overlay.dataset.leaving = 'true';
  overlay.style.pointerEvents = 'none';
  panel.setAttribute('role', 'presentation');
  panel.removeAttribute('aria-label');
  // A reopened sheet is in the document at the same time: a lookup, a label or a
  // radio group must only ever find the real one. (An SVG keeps the ids it paints with.)
  overlay.querySelectorAll('[data-testid],[id],input[name]').forEach((el) => {
    el.removeAttribute('data-testid');
    if (el instanceof HTMLElement) el.removeAttribute('id');
    if (el instanceof HTMLInputElement) el.removeAttribute('name');
  });
  document.body.appendChild(overlay);
  panel.scrollTop = scrollTop;
  const dragged = panel.style.transform;
  const to = bottom ? (dragged ? 'translateY(100%)' : 'translateY(28px)') : 'translateX(28px)';
  animate(panel, [{ transform: dragged || 'none', opacity: 1 }, { transform: to, opacity: dragged ? 1 : 0 }], depart, { fill: 'forwards' });
  setTimeout(() => overlay.remove(), depart.ms);
}
