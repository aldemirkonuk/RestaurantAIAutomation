/** The Mail tab's few motions (MOTIONS.md, ADR 0112): opacity and one colour step only; reduced motion draws end states. */
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** --dur-hover, for the timer that drops a row once it has faded. */
const INK_MS = 160;
const STAGGER_MS = 24;
const STAGGER_CAP = 6;

export const MAIL_MOTION_CSS = `
  @keyframes mail-fade-in { from { opacity: 0 } to { opacity: 1 } }
  @keyframes mail-fade-out { from { opacity: 1 } to { opacity: 0 } }
  @keyframes mail-ink-step { from { color: var(--ink-4, #665D50) } }
  .mail-fade-in { animation: mail-fade-in var(--dur-hover) var(--ease-house) both }
  .mail-fade-out { animation: mail-fade-out var(--dur-hover) var(--ease-exit) both; pointer-events: none }
  .mail-arrive { animation: mail-fade-in var(--dur-settle) var(--ease-house) both, mail-ink-step var(--dur-hover) var(--ease-house) both }
  .mail-note-in { animation: mail-fade-in var(--dur-hover) var(--ease-house) both }
  .mail-leave { animation: mail-fade-out var(--dur-fade) var(--ease-exit) both; pointer-events: none }
  .mail-chip { transition: background-color var(--dur-hover) var(--ease-house), border-color var(--dur-hover) var(--ease-house), color var(--dur-hover) var(--ease-house) }
  .mail-act { display: inline-flex; align-items: center; min-height: 24px }
  .mail-act.mdv-act { display: inline-grid }
  .mail-act.mail-act-inline { display: inline; min-height: 0; padding-block: 10px; margin-block: -10px }
  .mail-act.mail-act-inline.mdv-act { display: inline-grid; vertical-align: baseline }
  @media (pointer: coarse) { .mail-act:not(.mail-act-inline) { min-height: 44px } }
  mark[data-mail-hit-current] { outline: 2px solid var(--seal-deep, #14515C); outline-offset: 1px }
  @media (max-width: 767px) { .mail-act:not(.mail-act-inline) { min-height: 44px } }
  @media (prefers-reduced-motion: reduce) {
    .mail-fade-in, .mail-fade-out, .mail-arrive, .mail-note-in, .mail-leave { animation: none !important }
    .mail-chip { transition: none !important }
  }
`;

export function MailMotionStyles() {
  return <style>{MAIL_MOTION_CSS}</style>;
}

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Keys that arrived after the first ready list (a new `resetKey` is a different list); value = place among the new.
 * A key stays only while its fade runs: a row still marked once the list reorders is re-inserted by React and would
 * fade in again.
 */
export function useEnteringKeys(keys: string[], resetKey: string, ready: boolean): Map<string, number> {
  const seen = useRef<Set<string> | null>(null);
  const lastReset = useRef(resetKey);
  const [entering, setEntering] = useState<Map<string, number>>(() => new Map());
  const joined = keys.join('\u0000');
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  useEffect(() => {
    const open = timers.current;
    return () => open.forEach(clearTimeout);
  }, []);
  useLayoutEffect(() => {
    if (lastReset.current !== resetKey) {
      lastReset.current = resetKey;
      seen.current = null;
      setEntering((m) => (m.size === 0 ? m : new Map()));
    }
    if (!ready) return;
    if (seen.current === null) {
      seen.current = new Set(keys);
      return;
    }
    const fresh = keys.filter((k) => !seen.current!.has(k));
    if (fresh.length === 0) return;
    fresh.forEach((k) => seen.current!.add(k));
    setEntering((m) => {
      const next = new Map(m);
      fresh.forEach((k, i) => next.set(k, i));
      return next;
    });
    const t = setTimeout(() => {
      timers.current.delete(t);
      setEntering((m) => {
        if (!fresh.some((k) => m.has(k))) return m;
        const next = new Map(m);
        fresh.forEach((k) => next.delete(k));
        return next;
      });
    }, STAGGER_CAP * STAGGER_MS + INK_MS);
    timers.current.add(t);
  }, [joined, resetKey, ready]);
  return entering;
}

export function enterDelay(place: number): { animationDelay: string } {
  return { animationDelay: `${Math.min(place, STAGGER_CAP) * STAGGER_MS}ms` };
}

/** Keeps its children one ink step after `show` turns false, fading; no size animates. Reduced motion: gone at once. */
export function FadeAway({ show, block, children }: { show: boolean; block?: boolean; children: ReactNode }) {
  const last = useRef<ReactNode>(children);
  if (show) last.current = children;
  const [leaving, setLeaving] = useState(false);
  const was = useRef(show);
  useLayoutEffect(() => {
    if (show) {
      setLeaving(false);
    } else if (was.current && !prefersReducedMotion()) {
      setLeaving(true);
      const t = setTimeout(() => setLeaving(false), INK_MS);
      was.current = show;
      return () => clearTimeout(t);
    }
    was.current = show;
  }, [show]);
  if (show) return <>{children}</>;
  if (!leaving) return null;
  return (
    <span className="mail-fade-out" aria-hidden="true" data-testid="fading-away" style={{ display: block ? 'block' : 'inline-flex' }}>
      {last.current}
    </span>
  );
}

/**
 * Keeping the reader's place across the Mail tab's views (r107 mail-gap g2).
 * Going deeper (list, a person, a thread) puts the page at its top at once, no
 * smooth scroll; going back puts the page where it was and focuses the row
 * that was opened. `remember` is called with the row's key as it is opened.
 * `fade` is the one-step opacity-in class for the view that just arrived (none
 * on first draw; the stylesheet zeroes it under prefers-reduced-motion).
 */
export function useViewPlace(view: string, depth: number) {
  const root = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<string, { y: number; key: string | null }>());
  const prev = useRef({ view, depth });
  const changed = useRef(false);
  if (prev.current.view !== view) changed.current = true;
  useLayoutEffect(() => {
    const was = prev.current;
    if (was.view === view) return;
    prev.current = { view, depth };
    const saved = places.current.get(view);
    if (depth < was.depth && saved) {
      window.scrollTo({ top: saved.y, behavior: 'auto' });
      if (saved.key !== null) {
        const row = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-mail-key]') ?? []).find(
          (el) => el.getAttribute('data-mail-key') === saved.key,
        );
        row?.focus({ preventScroll: true });
      }
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [view, depth]);
  const remember = useCallback(
    (key: string) => {
      places.current.set(view, { y: window.scrollY, key });
    },
    [view],
  );
  return { root, remember, fade: changed.current ? 'mail-fade-in' : undefined };
}

/**
 * A ref callback for a view's heading: the first time it mounts it takes focus,
 * unless focus is already on something else outside the view (a reader who has
 * moved on is not pulled back). tabIndex -1 on the heading, no outline.
 */
export function useArriveFocus(): (el: HTMLElement | null) => void {
  const done = useRef(false);
  return useCallback((el: HTMLElement | null) => {
    if (!el || done.current) return;
    const a = document.activeElement;
    if (a && a !== document.body && !el.closest('section')?.contains(a)) return;
    done.current = true;
    el.focus({ preventScroll: true });
  }, []);
}
