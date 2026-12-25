/**
 * One cutting laid flat — the whole screen given to a single register
 * (founder /goal 2026-11-07: "each graph … with full screen rendering").
 *
 *  1. **A place in history, not a widget state.** `/reports?flat=<id>`, owned
 *     by `Cutting.tsx`: Back closes it, the link shares, landscape works, and
 *     react-grid-layout is never maximised. Not a route in `App.tsx` — open PRs
 *     edit that file, and a route would unmount the sheet underneath; laid over
 *     it, its scroll position and query cache survive for free.
 *  2. **The cutting's own drawing.** `renderBody` is the function the cutting
 *     renders on the sheet, over the same `Register`, so loading, refused,
 *     held-back (ADR 0348) and said-not-drawn read the same here, and no second
 *     request is sent.
 *  3. **View-only (F3).** "Draw as" here never calls `onGraph` and never writes
 *     the sheet, and the line under it says so.
 *  4. **Outside ADR 0112's three shapes and two widths** (`components/mudavym/
 *     Sheet.tsx`, the `wide` note), as the founder's /goal allows when cited.
 *     It keeps the house overlay contract — modal, named by its title, focus in
 *     and back to the opener, Tab held, the counted scroll lock, and a place on
 *     the shared overlay stack (`openStack`) so Escape closes only the topmost
 *     overlay — and it arrives on the house `settle`
 *     (opacity + 6px, 320ms, `rp-flat-in` in MOTIONS.md) so a 1440 card does
 *     not become a full-viewport layer in one frame with no cue. Exit is
 *     instant (ADR 0112: no overlay exit but the dirty-sheet tear); reduced
 *     motion is no animation, the fade included; input and focus are never
 *     held back by it. Rejected: a View Transition card-to-flat morph (a
 *     large-area zoom is a vestibular trigger and it cross-fades two charts).
 *  5. **It steps through the sheet** (r108 g1). Previous and Next, and the Left
 *     and Right keys, lay the neighbouring cutting flat in sheet order; "3 of
 *     9" says where. Each cutting owns its `?flat=`, so a step is a replace of
 *     that one param (`Cutting.tsx`), and the dialog it lands on is a new one.
 *     A step does not replay the arrival (`data-stepped`; MOTIONS.md: a
 *     subject change is not animated).
 *  5b. **"Fill the screen" is the browser's own full screen, asked of the page
 *     element** (`document.documentElement`, which outlives any one cutting's
 *     dialog, so a Previous / Next step keeps the screen and the lock; the fixed
 *     `.rp-flat` layer already covers the viewport, and the focus trap, the
 *     scroll lock stay exactly as they are). Shown only where `document.fullscreenEnabled` and
 *     `requestFullscreen` exist, so none on iPhone Safari. A phone held upright
 *     asks for landscape once it is in (`screen.orientation.lock`, silently
 *     declined where refused). The browser's first Escape leaves its full
 *     screen; the second closes this view. Closing by any road gives the full
 *     screen and the lock back. Nothing animates (MOTIONS.md, non-motions).
 *  6. **"Copy link" shares the view, not the reader's seat.** See `flatShareUrl`.
 *  7. **"Just the drawing" (r112 g5).** A 44 px toggle, and the `D` key, hide the
 *     figures, the notes and the working so the drawing takes the whole screen
 *     under the head. It is the page link's `&only=drawing`, written with
 *     `replace` (state kept, so Back still leaves in one press), so a step, a
 *     reload and "Copy link" keep it. The drawing's slot is a resize, not a new
 *     drawing: the plot stays mounted, so `data-draw` stays `settled` and no
 *     `rp-grow` replays (DD-r99-2). Nothing animates (MOTIONS.md).
 *  8. **`V` leaves** (r112 g6): the key that opened it on the sheet (`ReportsNext.tsx`)
 *     closes it here, by the Back path, so one press is one step of history.
 *  9. **⌘K is the house's, not the page's.** The house `CommandProvider` takes ⌘K / Ctrl-K on
 *     `window` in the capture phase and stops it there, so neither this view nor the page ever
 *     hears it (r113 g6). The page keeps no ⌘K listener of its own: "Ask the book" is its button.
 */

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useContext,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, Link2, Maximize2, Minimize2 } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { AuthContext } from '@/contexts/AuthContext';
import { lockBodyScroll, openStack } from '@/components/mudavym/overlayState';
import { readGroundFromDom, type MudavymGround } from '@/lib/mudavym/shellGround';
import type { ComboPick } from './rp-combo';
import { GRAPH_LABEL, type AnalysisId, type GraphType } from './rp-sheet';
import { BESIDE_PARAM, besideDroppedSentence, setBesideSlot } from './rp-beside';
import './reports-flat.css';

/** The search parameter that lays a cutting flat: `/reports?flat=till`. */
export const FLAT_PARAM = 'flat';

/** The landscape lock is the window's, not a dialog's: a step hands it to the next cutting's dialog. */
let landscapeHeld = false;

/** `&only=drawing`: the figures, notes and working are hidden and the drawing takes the screen. */
export const ONLY_PARAM = 'only';

/** The only parts of the page address a shared link carries: what is open and how it is read.
 * The till window is `days` (`?days=90`); a `window` param is not read anywhere, so it is not carried. */
const SHARE_PARAMS = [FLAT_PARAM, 'days', 'compare', 'grain', 'wd', ONLY_PARAM, BESIDE_PARAM] as const;

/**
 * The link to this view: origin + /reports + flat, days, compare, grain and wd,
 * and nothing else. No house id and no figure: the recipient's own active
 * house and role decide what they read (a staff reader gets the withheld body).
 */
export function flatShareUrl(origin: string, search: string): string {
  const from = new URLSearchParams(search);
  const to = new URLSearchParams();
  for (const k of SHARE_PARAMS) {
    const v = from.get(k);
    if (v !== null) to.set(k, v);
  }
  return `${origin}/reports?${to.toString()}`;
}

/** True where the browser can give one element the whole screen (not iPhone Safari). */
function canFillScreen(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.fullscreenEnabled === true &&
    typeof HTMLElement !== 'undefined' &&
    typeof HTMLElement.prototype.requestFullscreen === 'function'
  );
}

/** A phone-sized touch screen: the one place a landscape lock is asked for. */
function wantsLandscapeLock(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(max-width: 767px)').matches;
  } catch {
    return false;
  }
}

/** `ScreenOrientation.lock` is not in the DOM lib the build types against. */
const orientationOf = () =>
  window.screen.orientation as unknown as { lock?: (o: string) => Promise<void>; unlock?: () => void };

const TABBABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),' +
  'select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function tabbables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (el) => !el.hasAttribute('hidden') && !el.closest('[aria-hidden="true"]'),
  );
}

/** Where this cutting sits in the sheet's read order, and the way to its neighbours. */
export interface FlatStep {
  /** 1-based. */
  position: number;
  total: number;
  /** Titles, or null at an end: the sheet does not wrap. */
  prevTitle: string | null;
  nextTitle: string | null;
  go: (dir: 'prev' | 'next') => void;
}

/** Where Left and Right are the control's own, not a step. The heat map walks its cells with them (r113 g3). */
const OWN_ARROWS =
  'select,input,textarea,[contenteditable="true"],[role="radiogroup"],[role="tablist"],[role="slider"],[role="listbox"],.rp-plot,.rp-heat';

export interface CuttingFlatProps {
  title: string;
  windowLine: string;
  /** `spec.graphs`; the view starts from the sheet's `initialGraph`. */
  graphs: GraphType[];
  initialGraph: GraphType;
  /** The sheet's bars-and-line choice for this cutting, the view's starting point. */
  initialComboPick?: Partial<ComboPick>;
  /**
   * The cutting's own body, drawn as `graph`, with the working open. `combo` is
   * this view's own bars-and-line choice: held here, above the drawing, so
   * flipping "Draw as" away and back keeps it, and never handed to the sheet.
   */
  renderBody: (
    graph: GraphType,
    combo: { pick?: Partial<ComboPick>; onPick: (p: ComboPick) => void },
  ) => ReactNode;
  /** The till's window picker, wired to the page's state. */
  windowControl?: ReactNode;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Absent when the sheet has one cutting to lay flat. */
  step?: FlatStep;
  /** A step lands with focus on the button it came by; any other opening on Back. */
  initialFocus?: 'prev' | 'next';
  /** The other cuttings on the sheet that "Lay beside" offers (r113 g5, `rp-beside.ts`); absent offers none. */
  besideOptions?: Array<{ id: AnalysisId; title: string }>;
  /**
   * False while this cutting is held from the reader (r115 reports-7): its own pane says one sentence,
   * so "Lay beside" is not offered. A pane a link already laid is still honoured, and the select
   * stays while it is open so the reader can take it off.
   */
  offerBeside?: boolean;
  /** Opened where no card of it is on the page (the glance, or a visit by link). */
  fromGlance?: boolean;
}

export default function CuttingFlat({
  title,
  windowLine,
  graphs,
  initialGraph,
  initialComboPick,
  renderBody,
  windowControl,
  anchorRef,
  onClose,
  step,
  initialFocus,
  besideOptions = [],
  offerBeside = true,
  fromGlance = false,
}: CuttingFlatProps) {
  /** A phone keeps the drawing first: the ways to change it wait behind one button (reports-flat.css). */
  const [ways, setWays] = useState(false);
  const [picked, setGraph] = useState<GraphType>(initialGraph);
  // Whether this dialog arrived by a step, latched at mount. The page's window, compare and grain setters
  // replace the entry without the step marker, so reading it live would flip the flag on an open dialog
  // and start the arrival animation mid-read (MOTIONS.md; ADR 0112).
  const [stepped] = useState(() => !!initialFocus);
  // A drawing the data turned out not to carry (the list shrinks when the read lands) is not held on to.
  const graph: GraphType = graphs.length === 0 || graphs.includes(picked) ? picked : graphs[0];
  const [comboPick, setComboPick] = useState<Partial<ComboPick> | undefined>(initialComboPick);
  const [ground, setGround] = useState<MudavymGround | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const backRef = useRef<HTMLButtonElement | null>(null);
  const prevRef = useRef<HTMLButtonElement | null>(null);
  const nextRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const canFill = canFillScreen();
  // A step mounts the next cutting's dialog while the screen is already filled: start from what the browser says.
  const [filled, setFilled] = useState(() => typeof document !== 'undefined' && document.fullscreenElement === document.documentElement);
  const { search, state: locationState } = useLocation();
  const [, setParams] = useSearchParams();
  const only = new URLSearchParams(search).get(ONLY_PARAM) === 'drawing';
  // The press handler below is bound once; it reads the latest toggle through this ref.
  const toggleOnlyRef = useRef<() => void>(() => {});
  toggleOnlyRef.current = () => {
    const next = new URLSearchParams(search);
    if (only) next.delete(ONLY_PARAM);
    else next.set(ONLY_PARAM, 'drawing');
    // replace + the entry's own state: `rpFlat` must survive, or Back would no longer leave in one press.
    setParams(next, { replace: true, state: locationState });
  };
  // `&beside=<id>`: a second cutting's own body is portalled into the pane below (rp-beside.ts).
  const besideAsked = new URLSearchParams(search).get(BESIDE_PARAM);
  const beside = besideOptions.find((o) => o.id === besideAsked) ?? null;
  const [besideGone, setBesideGone] = useState<string | null>(null);
  const setBeside = (id: string) => {
    const next = new URLSearchParams(search);
    if (id) next.set(BESIDE_PARAM, id);
    else next.delete(BESIDE_PARAM);
    setBesideGone(null);
    setParams(next, { replace: true, state: locationState });
  };
  // A link naming a cutting this sheet does not have (or this one) is dropped in place, and said.
  useEffect(() => {
    if (besideAsked === null || beside) return;
    setBesideGone(besideDroppedSentence(besideAsked, title));
    const next = new URLSearchParams(search);
    next.delete(BESIDE_PARAM);
    setParams(next, { replace: true, state: locationState });
  }, [besideAsked, beside, search, title, setParams, locationState]);
  const auth = useContext(AuthContext);
  const houseName =
    auth?.availableRestaurants?.find((r) => r.id === auth.activeRestaurantId)?.name ?? null;
  const shareUrl = flatShareUrl(window.location.origin, search);
  const [said, setSaid] = useState(false);
  const [manual, setManual] = useState(false);
  const manualRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!said) return;
    const t = window.setTimeout(() => setSaid(false), 4000);
    return () => window.clearTimeout(t);
  }, [said]);
  useEffect(() => {
    if (manual) manualRef.current?.select();
  }, [manual]);
  const copyLink = () => {
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clip || typeof clip.writeText !== 'function') {
      setManual(true);
      return;
    }
    let wrote: Promise<void>;
    try {
      wrote = Promise.resolve(clip.writeText(shareUrl));
    } catch {
      setManual(true);
      return;
    }
    wrote.then(
      () => {
        setManual(false);
        setBesideGone(null);
        setSaid(true);
      },
      () => setManual(true),
    );
  };
  const closeRef = useRef(onClose);
  const stepRef = useRef(step);
  useEffect(() => {
    closeRef.current = onClose;
    stepRef.current = step;
  });

  /* Portalled outside the page's `.mudavym` root, so the ground (ADR 0169)
     is read off the opener; until then <html>'s choice applies. */
  useLayoutEffect(() => {
    setGround(readGroundFromDom(anchorRef.current));
  }, [anchorRef]);

  // Focus in, the house's counted scroll lock, a place on the overlay stack,
  // and Escape out when on top.
  useEffect(() => {
    // The button the reader came by, if it is still there (an end has one fewer); else Back.
    const wanted = initialFocus === 'prev' ? prevRef.current : initialFocus === 'next' ? nextRef.current : null;
    (wanted ?? backRef.current)?.focus();
    const release = lockBodyScroll();
    openStack.push(titleId);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (
        (e.key === 'v' || e.key === 'V') &&
        !e.repeat &&
        !e.defaultPrevented &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest('input,select,textarea,[contenteditable="true"],[contenteditable=""]')) return;
        if (openStack[openStack.length - 1] !== titleId) return;
        // The same path as Back, so the entry it pushed is the one that goes and focus returns to the opener.
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (
        (e.key === 'd' || e.key === 'D') &&
        !e.defaultPrevented &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest('input,select,textarea,[contenteditable="true"],[contenteditable=""]')) return;
        if (openStack[openStack.length - 1] !== titleId) return;
        e.preventDefault();
        toggleOnlyRef.current();
        return;
      }
      if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        !e.defaultPrevented &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        const target = e.target instanceof Element ? e.target : null;
        const s = stepRef.current;
        if (!s || target?.closest(OWN_ARROWS)) return;
        if (openStack[openStack.length - 1] !== titleId) return;
        const dir = e.key === 'ArrowLeft' ? 'prev' : 'next';
        if ((dir === 'prev' ? s.prevTitle : s.nextTitle) === null) return;
        e.preventDefault();
        s.go(dir);
        return;
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Only the topmost overlay acts (openStack, overlayState.ts).
      if (openStack[openStack.length - 1] !== titleId) return;
      e.preventDefault();
      closeRef.current();
    };
    // Focus that escapes (a Tab from <body>) comes back to the first control.
    const onFocusIn = (e: FocusEvent) => {
      const root = rootRef.current;
      if (root && e.target instanceof Node && !root.contains(e.target)) backRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
      const idx = openStack.lastIndexOf(titleId);
      if (idx !== -1) openStack.splice(idx, 1);
      release();
    };
  }, [titleId]);

  /* The full screen is the page element's. `filled` follows the browser, so the
     UA's own Escape (which leaves it) puts the label back. Leaving this view
     for good (Back, Escape, popstate) gives the screen and the lock back; a
     step swaps this dialog for the next cutting's in one commit, so the give-back
     waits a microtask and is skipped while a flat dialog is still up. */
  useLayoutEffect(() => {
    const page = document.documentElement;
    const sync = () => setFilled(document.fullscreenElement === page);
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      queueMicrotask(() => {
        if (document.querySelector('.rp-flat')) return;
        if (document.fullscreenElement === page) {
          try {
            void Promise.resolve(document.exitFullscreen()).catch(() => {});
          } catch {
            /* already out */
          }
        }
        if (landscapeHeld) {
          landscapeHeld = false;
          try {
            orientationOf().unlock?.();
          } catch {
            /* nothing was held */
          }
        }
      });
    };
  }, []);

  const toggleFill = () => {
    const page = document.documentElement;
    if (document.fullscreenElement === page) {
      void Promise.resolve(document.exitFullscreen()).catch(() => {});
      return;
    }
    void Promise.resolve(page.requestFullscreen({ navigationUI: 'hide' }))
      .then(() => {
        if (!wantsLandscapeLock()) return;
        try {
          void Promise.resolve(orientationOf().lock?.('landscape'))
            .then(() => {
              landscapeHeld = true;
            })
            .catch(() => {});
        } catch {
          /* the lock is a courtesy; refused is fine */
        }
      })
      .catch(() => {});
  };

  /** Tab and Shift+Tab wrap inside the dialog. */
  const holdTab = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !rootRef.current) return;
    const items = tabbables(rootRef.current);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement as HTMLElement | null;
    const inside = active ? items.includes(active) : false;
    if (e.shiftKey && (active === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      ref={rootRef}
      className="mudavym rp-page rp-flat"
      data-ground={ground ?? undefined}
      // Landed by a step: the arrival (`rp-flat-in`) is for opening full
      // screen, not for a subject change inside it (MOTIONS.md).
      data-stepped={stepped ? 'true' : undefined}
      data-only={only ? 'drawing' : undefined}
      data-beside={beside ? 'true' : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={holdTab}
    >
      <div className="rp-flat__head">
        <div className="rp-flat__bar">
          <button
            ref={backRef}
            type="button"
            className="rp-btn rp-ink rp-focus rp-flat__back"
            onClick={onClose}
          >
            <ArrowLeft size={14} strokeWidth={1.8} aria-hidden />
            <span className="rp-flat__back-label">{fromGlance ? 'Back to Reports' : 'Back to the sheet'}</span>
          </button>
          {step && (
            <div className="rp-flat__steps" role="group" aria-label="Move through the sheet">
              <span className="rp-flat__step-slot">
                {step.prevTitle !== null && (
                  <button
                    ref={prevRef}
                    type="button"
                    className="rp-btn rp-ink rp-focus rp-flat__step"
                    aria-label={`Previous: ${step.prevTitle}`}
                    title={`Previous: ${step.prevTitle}`}
                    onClick={() => step.go('prev')}
                  >
                    <ChevronLeft size={16} strokeWidth={1.8} aria-hidden />
                  </button>
                )}
              </span>
              <span className="rp-cap rp-flat__step-count">
                {step.position} of {step.total}
              </span>
              <span className="rp-flat__step-slot">
                {step.nextTitle !== null && (
                  <button
                    ref={nextRef}
                    type="button"
                    className="rp-btn rp-ink rp-focus rp-flat__step"
                    aria-label={`Next: ${step.nextTitle}`}
                    title={`Next: ${step.nextTitle}`}
                    onClick={() => step.go('next')}
                  >
                    <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
                  </button>
                )}
              </span>
            </div>
          )}
        </div>
        <div className="rp-flat__row">
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId} className="rp-cut__title rp-flat__title">
              {title}
            </h2>
            <p className="rp-cut__window" title={houseName ? `${houseName} · ${windowLine}` : windowLine}>
              {houseName ? `${houseName} · ${windowLine}` : windowLine}
            </p>
          </div>
          <button
            type="button"
            className="rp-btn rp-ink rp-focus rp-flat__ways"
            aria-expanded={ways}
            onClick={() => setWays((v) => !v)}
          >
            Change this view
          </button>
          <div className="rp-flat__controls" data-open={ways ? 'true' : undefined}>
            {graphs.length > 0 && (
              <label className="rp-field">
                <span className="rp-eyebrow">Draw as</span>
                <select
                  className="rp-select rp-focus"
                  aria-label={`Draw ${title} as`}
                  value={graph}
                  onChange={(e) => setGraph(e.target.value as GraphType)}
                >
                  {graphs.map((g) => (
                    <option key={g} value={g}>
                      {GRAPH_LABEL[g]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {windowControl}
            {besideOptions.length > 0 && (offerBeside || beside) && (
              <label className="rp-field">
                <span className="rp-eyebrow">Lay beside</span>
                <select
                  className="rp-select rp-focus"
                  aria-label={`Lay beside ${title}`}
                  value={beside?.id ?? ''}
                  onChange={(e) => setBeside(e.target.value)}
                >
                  <option value="">Nothing</option>
                  {besideOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" className="rp-btn rp-ink rp-focus rp-flat__fill" onClick={copyLink}>
              <Link2 size={14} strokeWidth={1.8} aria-hidden />
              <span>Copy link</span>
            </button>
            <button
              type="button"
              className="rp-btn rp-ink rp-focus rp-flat__fill rp-flat__only"
              aria-pressed={only}
              aria-keyshortcuts="d"
              title="Just the drawing (D)"
              onClick={() => toggleOnlyRef.current()}
            >
              <Eye size={14} strokeWidth={1.8} aria-hidden />
              <span>Just the drawing</span>
            </button>
            {canFill && (
              <button
                type="button"
                className="rp-btn rp-ink rp-focus rp-flat__fill"
                aria-pressed={filled}
                onClick={toggleFill}
              >
                {filled ? <Minimize2 size={14} strokeWidth={1.8} aria-hidden /> : <Maximize2 size={14} strokeWidth={1.8} aria-hidden />}
                <span>{filled ? 'Leave full screen' : 'Fill the screen'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
      {manual && (
        <label className="rp-flat__manual">
          <span className="rp-cap">Copy it from here</span>
          <input
            ref={manualRef}
            className="rp-select rp-focus"
            readOnly
            value={shareUrl}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
      {/* One tree with or without a pane beside, so the main drawing never remounts (CSS: display: contents). */}
      <div className="rp-flat__pair">
        <div className="rp-flat__body">
          {renderBody(graph, { pick: comboPick, onPick: setComboPick })}
        </div>
        {beside && (
          // Appears at once: it is a subject change (MOTIONS.md). Its own card fills the slot (rp-beside.ts).
          <section className="rp-flat__body rp-flat__beside" aria-label={`Beside: ${beside.title}`}>
            <h3 className="rp-cut__title">{beside.title}</h3>
            <div className="rp-flat__beside-slot" ref={setBesideSlot} />
          </section>
        )}
      </div>
      <p className="rp-cap rp-flat__note">
        {only
          ? 'Figures and working hidden; D shows them'
          : fromGlance
            ? 'The drawing you pick here is not kept.'
            : 'This view is not saved to your sheet.'}
        {!only && windowControl
          ? ' The window and the day, week or month you pick are kept in the page link, so a reload or a shared link opens on them.'
          : ''}
      </p>
      <p className="rp-cap rp-flat__said" role="status" aria-live="polite">
        {said ? 'Link copied.' : (besideGone ?? '')}
      </p>
    </div>,
    document.body,
  );
}
