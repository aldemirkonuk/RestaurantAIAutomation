/**
 * The guest's section bar (r113 menu-r113-g4): chips for the menu's headed sections, shown from
 * three of them up. A tap scrolls to the section (smooth, or at once under reduced motion); the
 * section crossing the middle of the screen marks its chip aria-current and the one underline
 * follows it. The chips are in DOM order, so a right-to-left page runs the reading way.
 *
 * r114 menu-7: the first chip is the active one until the page is scrolled (an observer's first report
 * would name whichever section sits on the middle line of a page that fits the screen); a tap sets its
 * chip and holds it until the scroll it began has settled (a smooth scroll crosses every section on its
 * way, and a short last section never reaches the middle); and the bar fades, as a still overlay
 * (the bar's own colour to transparent, over the scroller, so the bar's background and rule stay whole), at
 * the edge where chips are cut off. The fade and the underline are measured again whenever the track changes
 * size (the page's web font swaps in after the first measure and moves every chip).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { centreDelta, hiddenEdges, sectionAtMiddle } from './menu-guest-bar-scroll';
import './menu-guest-bar.css';

/** How long the page must be still before a tapped chip stops being held. */
export const GUEST_BAR_SETTLE_MS = 160;

export const GUEST_BAR_MIN_SECTIONS = 3;
export const sectionAnchor = (prefix: string, index: number) => `${prefix}-${index}`;

export function MenuGuestBar({ headings, prefix }: { headings: Array<string | null>; prefix: string }) {
  const chips = headings.flatMap((h, i) => (h ? [{ heading: h, index: i }] : []));
  const [active, setActive] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const [edges, setEdges] = useState({ left: false, right: false });
  const shown = chips.length >= GUEST_BAR_MIN_SECTIONS;
  const key = chips.map((c) => `${c.index}:${c.heading}`).join('|');
  // The page has been scrolled (or a chip tapped): until then the first chip stands.
  const scrolled = useRef(false);
  // The chip a tap chose, held while the scroll it began goes on.
  const held = useRef<number | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hold = (at: number) => {
    held.current = at;
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      held.current = null;
      settle.current = null;
    }, GUEST_BAR_SETTLE_MS);
  };

  useEffect(() => {
    if (!shown) return;
    scrolled.current = typeof window !== 'undefined' && window.scrollY > 0;
    const onScroll = () => {
      if (held.current !== null) {
        hold(held.current);
        return;
      }
      if (scrolled.current) return;
      // The first scroll: the observer only speaks when a section crosses the line, so read where the line is now.
      scrolled.current = true;
      setActive(
        sectionAtMiddle(
          chips.map((c) => document.getElementById(sectionAnchor(prefix, c.index))?.getBoundingClientRect().top ?? null),
          window.innerHeight / 2,
        ),
      );
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (settle.current) clearTimeout(settle.current);
      settle.current = null;
      held.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, key, prefix]);

  useEffect(() => {
    if (!shown || typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<Element, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const at = seen.get(e.target);
          if (e.isIntersecting && at !== undefined && scrolled.current && held.current === null) setActive(at);
        }
      },
      { rootMargin: '-50% 0px -50% 0px' },
    );
    chips.forEach((c, at) => {
      const el = document.getElementById(sectionAnchor(prefix, c.index));
      if (el) {
        seen.set(el, at);
        io.observe(el);
      }
    });
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, key, prefix]);

  const activeRef = useRef(active);
  activeRef.current = active;
  // The underline sits under the active chip: its left edge and width, from where the chip is now.
  const placeRule = () => {
    const chip = refs.current[activeRef.current];
    const rule = line.current;
    if (!chip || !rule) return;
    rule.style.transform = `translateX(${chip.offsetLeft}px) scaleX(${chip.offsetWidth})`;
  };

  useLayoutEffect(() => {
    const chip = refs.current[active];
    const scroller = bar.current;
    if (!chip || !scroller) return;
    placeRule();
    // Bring the active chip into view inside the bar only; the page itself is not scrolled.
    const delta = centreDelta(chip.getBoundingClientRect(), scroller.getBoundingClientRect());
    if (delta !== null) scroller.scrollLeft += delta;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);

  useLayoutEffect(() => {
    const scroller = bar.current;
    if (!shown || !scroller) return;
    const read = () => {
      const next = hiddenEdges({
        scrollLeft: scroller.scrollLeft,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        rtl: getComputedStyle(scroller).direction === 'rtl',
      });
      setEdges((was) => (was.left === next.left && was.right === next.right ? was : next));
    };
    // Chips change width after the first measure (a web font swaps in): measure again, and move the underline.
    const remeasure = () => {
      read();
      placeRule();
    };
    read();
    scroller.addEventListener('scroll', read, { passive: true });
    window.addEventListener('resize', read);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(remeasure);
      ro.observe(scroller);
      if (scroller.firstElementChild) ro.observe(scroller.firstElementChild);
    }
    let gone = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!gone) remeasure();
      });
    }
    return () => {
      gone = true;
      ro?.disconnect();
      scroller.removeEventListener('scroll', read);
      window.removeEventListener('resize', read);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, key, active]);

  if (!shown) return null;
  const go = (at: number, index: number) => {
    scrolled.current = true;
    hold(at);
    setActive(at);
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(sectionAnchor(prefix, index))?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <nav
      className="mdv-gbar"
      aria-label="Menu sections"
      data-testid="menu-guest-bar"
      data-fade-left={edges.left ? 'true' : undefined}
      data-fade-right={edges.right ? 'true' : undefined}
    >
      <div className="mdv-gbar__scroll" data-testid="menu-guest-bar-scroll" ref={bar}>
        <div className="mdv-gbar__track">
          {chips.map((c, at) => (
            <button
              key={c.index}
              type="button"
              className="mdv-gbar__chip"
              ref={(el) => {
                refs.current[at] = el;
              }}
              aria-current={at === active ? 'true' : undefined}
              onClick={() => go(at, c.index)}
            >
              {c.heading}
            </button>
          ))}
          <span className="mdv-gbar__line" ref={line} aria-hidden="true" data-testid="menu-guest-bar-line" />
        </div>
      </div>
    </nav>
  );
}
