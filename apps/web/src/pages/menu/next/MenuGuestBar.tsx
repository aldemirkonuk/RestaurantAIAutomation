/**
 * The guest's section bar (r113 menu-r113-g4): chips for the menu's headed sections, shown from
 * three of them up. A tap scrolls to the section (smooth, or at once under reduced motion); the
 * section crossing the middle of the screen marks its chip aria-current and the one underline
 * follows it. The chips are in DOM order, so a right-to-left page runs the reading way.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './menu-guest-bar.css';

export const GUEST_BAR_MIN_SECTIONS = 3;
export const sectionAnchor = (prefix: string, index: number) => `${prefix}-${index}`;

export function MenuGuestBar({ headings, prefix }: { headings: Array<string | null>; prefix: string }) {
  const chips = headings.flatMap((h, i) => (h ? [{ heading: h, index: i }] : []));
  const [active, setActive] = useState(0);
  const bar = useRef<HTMLElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const shown = chips.length >= GUEST_BAR_MIN_SECTIONS;
  const key = chips.map((c) => `${c.index}:${c.heading}`).join('|');

  useEffect(() => {
    if (!shown || typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<Element, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const at = seen.get(e.target);
          if (e.isIntersecting && at !== undefined) setActive(at);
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

  useLayoutEffect(() => {
    const chip = refs.current[active];
    const rule = line.current;
    const scroller = bar.current;
    if (!chip || !rule || !scroller) return;
    rule.style.transform = `translateX(${chip.offsetLeft}px) scaleX(${chip.offsetWidth})`;
    // Bring the active chip into view inside the bar only; the page itself is not scrolled.
    const left = chip.offsetLeft - scroller.clientWidth / 2 + chip.offsetWidth / 2;
    if (chip.offsetLeft < scroller.scrollLeft || chip.offsetLeft + chip.offsetWidth > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollLeft = left;
    }
  }, [active, key]);

  if (!shown) return null;
  const go = (at: number, index: number) => {
    setActive(at);
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(sectionAnchor(prefix, index))?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <nav className="mdv-gbar" aria-label="Menu sections" data-testid="menu-guest-bar" ref={bar}>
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
    </nav>
  );
}
