/**
 * The bar that steps through a search's words in an open thread (r115 mail-r115-4).
 * "1 of N" counts the marked words drawn on this page; the two acts move to the
 * previous or next one. A step scrolls at once (block: center, behavior: auto),
 * never smoothly, and the word it lands on is outlined. Where the browser has a
 * coarse pointer, or the screen is under 768 px, the acts are 44 px.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { LINK_BUTTON_STYLE } from './mail-hit-style';

const HIT = 'mark[data-mail-hit]';
const CURRENT = 'data-mail-hit-current';

function marksIn(scope: HTMLElement | null): HTMLElement[] {
  return scope ? Array.from(scope.querySelectorAll<HTMLElement>(HIT)) : [];
}

export function ThreadHitBar({
  term,
  scope,
  threadKey,
  earlierNotOpen,
  onClear,
}: {
  term: string;
  /** The thread's section: the marks are looked for inside it. */
  scope: RefObject<HTMLElement | null>;
  threadKey: string;
  /** Earlier letters are not loaded, so their words are not counted. */
  earlierNotOpen: boolean;
  onClear: () => void;
}) {
  const [count, setCount] = useState(0);
  const [at, setAt] = useState(0);
  // Every render: the marks on the page can change with an unfolded letter or a page read.
  useLayoutEffect(() => {
    const n = marksIn(scope.current).length;
    setCount((c) => (c === n ? c : n));
  });
  const go = (to: number) => {
    const marks = marksIn(scope.current);
    if (marks.length === 0) return;
    const i = ((to % marks.length) + marks.length) % marks.length;
    marks.forEach((m) => m.removeAttribute(CURRENT));
    const el = marks[i]!;
    el.setAttribute(CURRENT, '');
    el.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    setAt(i);
  };
  const goRef = useRef(go);
  goRef.current = go;
  const atRef = useRef(at);
  atRef.current = at;
  // The first word is the one the reader lands on, once per thread and term.
  const landed = useRef('');
  useLayoutEffect(() => {
    const id = `${threadKey}|${term}`;
    if (count === 0 || landed.current === id) return;
    landed.current = id;
    goRef.current(0);
  }, [count, threadKey, term]);
  // Enter / Shift+Enter step when nothing else holds the keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target !== document.body) return;
      e.preventDefault();
      goRef.current(atRef.current + (e.shiftKey ? -1 : 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const touch = 'max-md:min-h-[44px] max-md:min-w-[44px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] justify-center';
  return (
    <div
      role="group"
      aria-label="Words found in this thread"
      data-testid="hit-bar"
      className="flex flex-wrap items-center gap-x-3 gap-y-1"
      style={{ fontSize: 12.5, color: 'var(--ink-2, #4F473C)', minHeight: 24 }}
    >
      {count > 0 ? (
        <>
          <span role="status" data-testid="hit-count" style={{ fontFamily: 'var(--mono, ui-monospace, monospace)' }}>
            {Math.min(at, count - 1) + 1} of {count}
          </span>
          <button type="button" data-testid="hit-prev" aria-label="Previous word found" className={`mail-act ${touch}`} style={LINK_BUTTON_STYLE} onClick={() => go(at - 1)}>
            <ChevronUp size={16} strokeWidth={1.75} aria-hidden />
          </button>
          <button type="button" data-testid="hit-next" aria-label="Next word found" className={`mail-act ${touch}`} style={LINK_BUTTON_STYLE} onClick={() => go(at + 1)}>
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </>
      ) : (
        <span role="status" data-testid="hit-none">The words “{term}” are not in the letters shown.</span>
      )}
      {earlierNotOpen && <span data-testid="hit-earlier">More may be in earlier letters.</span>}
      <button type="button" data-testid="hit-clear" className="mail-act max-md:min-h-[44px]" style={LINK_BUTTON_STYLE} onClick={onClear}>
        Stop marking
      </button>
    </div>
  );
}
