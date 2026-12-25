/**
 * The page column of the shell, and how one room becomes the next.
 *
 * The URL answers at once: the rail, the header and the title move on the same
 * frame as the tap. The page itself is held for the moment its code needs,
 * then handed over:
 *
 *   it has been open before   a crossfade (View Transitions), the new page
 *                             laid over the old with a 12 px shift
 *   first visit, a page too heavy to draw in one frame, or a browser
 *   without that API
 *                             the new page fades in as soon as it is ready
 *   not ready after 180 ms    a skeleton, so a slow page is never a dead tap
 *
 * The held page keeps its own location, so it never reads the next page's
 * address. A tap is never blocked and reduced motion swaps at once.
 */
import {
  Suspense,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { UNSAFE_LocationContext as LocationContext, useNavigationType, useOutlet } from 'react-router-dom';
import { ErrorBoundary } from '../ErrorBoundary';
import { HouseErrorScreen } from './HouseErrorScreen';
import { HouseRoomLoader } from './HousePageLoader';
import { drawCost, roomSwap, seenRooms, swapDirection } from './roomSwap';
import { openStack } from './overlayState';
import { announceGuidance } from '../../guidance/announce';
import { roomNameFor } from '../../lib/mudavym/rooms';
import { animate, enter, prefersReducedMotion } from '../../lib/mudavym/motion';
import './room-stage.css';

const SLOW_MS = 180;
/** A crossfade draws the new page in one go. Past this, a room fades in instead, drawn in slices. */
const ONE_FRAME_MS = 24;
/** Where each history entry was scrolled to, for the way back. */
const scrolled = new Map<string, number>();

type Transition = { finished: Promise<void>; ready: Promise<void>; updateCallbackDone: Promise<void> };
type TransitionDocument = Document & { startViewTransition?: (update: () => void) => Transition };

function mayCrossfade(path: string): boolean {
  return (
    seenRooms.has(path) &&
    (drawCost.get(path) ?? 0) <= ONE_FRAME_MS &&
    typeof (document as TransitionDocument).startViewTransition === 'function' &&
    document.visibilityState === 'visible' &&
    !prefersReducedMotion() &&
    // The crossfade is painted above everything: never over a sheet or a toast.
    openStack.length === 0 &&
    !document.querySelector('[data-sonner-toast]')
  );
}

/** Looking for a fixed bar costs a style read per element; past this many the page only fades. */
const SCAN_MAX = 300;

/** A transform would drag a fixed bar along with the block that holds it. */
function mayShift(page: HTMLElement): boolean {
  const all = page.getElementsByTagName('*');
  if (all.length > SCAN_MAX) return false;
  for (const el of Array.from(all)) if (getComputedStyle(el).position === 'fixed') return false;
  return true;
}

function arrive(room: HTMLElement | null, dir: number): void {
  if (!room || prefersReducedMotion() || typeof room.animate !== 'function') return;
  const page = room.querySelector<HTMLElement>('.mudavym') ?? room;
  const from = mayShift(page) ? { opacity: 0, transform: `translateY(${dir * 12}px)` } : { opacity: 0 };
  const to = 'transform' in from ? { opacity: 1, transform: 'none' } : { opacity: 1 };
  for (const part of Array.from(page.children)) animate(part, [from, to], enter, { fill: 'none' });
}

/** Mounts with the page itself, so it says when the first one is really here. */
function Landed({ onLand }: { onLand: () => void }) {
  useLayoutEffect(onLand, [onLand]);
  return null;
}

export function RoomStage({ head, children }: { head?: ReactNode; children?: ReactNode }) {
  const live = useContext(LocationContext);
  const outlet = useOutlet();
  const type = useNavigationType();
  const path = live.location.pathname;
  const [shown, setShown] = useState(path);
  const [slow, setSlow] = useState<string | null>(null);
  // Until the first page is here its skeleton stands alone: the strips and the
  // page then come together, and nothing already on screen is pushed down.
  const [landedOnce, setLandedOnce] = useState(false);
  const onLand = useCallback(() => setLandedOnce(true), []);
  const room = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);

  const now = { node: children ?? outlet, live };
  const last = useRef(now);
  const holding = shown !== path;
  const view = holding ? last.current : now;
  const target = useRef(path);
  target.current = path;

  /** The new page is in the document: put the reader at its top, say its name. */
  const landed = useCallback(
    (to: string, key: string) => {
      roomSwap.holding = false;
      const top = type === 'POP' ? scrolled.get(key) : 0;
      if (top !== undefined && Math.abs(window.scrollY - top) > 1) window.scrollTo({ top, left: 0, behavior: 'instant' as ScrollBehavior });
      if (document.activeElement === document.body || document.activeElement === null) main.current?.focus({ preventScroll: true });
      const name = roomNameFor(to);
      if (name) announceGuidance(name);
    },
    [type],
  );

  useLayoutEffect(() => {
    if (!holding) last.current = now;
  });

  const crossfading = useRef(false);
  useLayoutEffect(() => {
    if (!holding) return;
    roomSwap.holding = true;
    if (!mayCrossfade(path)) {
      startTransition(() => setShown(path));
      const t = setTimeout(() => setSlow(path), SLOW_MS);
      return () => clearTimeout(t);
    }
    const root = document.documentElement;
    const from = main.current?.getBoundingClientRect().top ?? 0;
    root.dataset.roomSwap = 'true';
    root.style.setProperty('--room-dir', String(swapDirection(shown, path)));
    crossfading.current = true;
    const run = (document as TransitionDocument).startViewTransition!(() => {
      const began = performance.now();
      flushSync(() => setShown(target.current));
      drawCost.set(target.current, performance.now() - began);
      crossfading.current = false;
      const box = main.current?.getBoundingClientRect();
      if (!box) return;
      const bar = document.querySelector('.mdv-hdr')?.getBoundingClientRect().bottom ?? 0;
      const doors = document.querySelector('.mdv-doors')?.getBoundingClientRect().top ?? window.innerHeight;
      root.style.setProperty('--room-from', `${from - box.top}px`);
      root.style.setProperty('--room-cut-top', `${Math.max(0, bar - box.top)}px`);
      root.style.setProperty('--room-cut-bottom', `${Math.max(0, box.bottom - doors)}px`);
    });
    // A skipped or overtaken crossfade rejects; the page itself has already changed.
    const settle = () => {
      if (crossfading.current) return;
      delete root.dataset.roomSwap;
      for (const p of ['--room-dir', '--room-from', '--room-cut-top', '--room-cut-bottom']) root.style.removeProperty(p);
    };
    run.ready.catch(() => {});
    run.updateCallbackDone.catch(() => {});
    run.finished.then(settle, settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one swap per address
  }, [path, holding]);

  // Runs once per page actually shown, whichever way it was handed over.
  const drawn = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (drawn.current === shown) return;
    const first = drawn.current === null;
    drawn.current = shown;
    const before = roomSwap.path;
    roomSwap.path = shown;
    seenRooms.add(shown);
    setSlow(null);
    if (first) {
      // The shell itself was mounted again (dashboard to any room and back).
      if (before !== null && before !== shown) arrive(room.current, swapDirection(before, shown));
      return;
    }
    landed(shown, live.location.key);
    if (!crossfading.current && before !== null) arrive(room.current, swapDirection(before, shown));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  const key = view.live.location.key;
  useEffect(() => {
    const save = () => {
      if (!roomSwap.holding) scrolled.set(key, window.scrollY);
    };
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [key]);

  const waiting = holding && slow === path;
  return (
    <LocationContext.Provider value={view.live}>
      <div className="mdv-shell__page bg-gray-50" id="main-content">
        <div hidden={!landedOnce || undefined}>{head}</div>
        {!landedOnce && <HouseRoomLoader />}
        <main ref={main} className="mdv-shell__main" data-landed={landedOnce} tabIndex={-1}>
          {waiting && <HouseRoomLoader />}
          <div ref={room} className="mdv-room" data-leaving={holding ? 'true' : undefined} hidden={waiting || undefined}>
            <Suspense fallback={landedOnce ? <HouseRoomLoader /> : null}>
              <ErrorBoundary key={view.live.location.pathname} fallback={(info) => <HouseErrorScreen {...info} />}>
                {view.node}
              </ErrorBoundary>
              <Landed onLand={onLand} />
            </Suspense>
          </div>
        </main>
      </div>
    </LocationContext.Provider>
  );
}

export default RoomStage;
