/**
 * Words the browser's find (Cmd/Ctrl+F) can reach inside a fold (r113 mail-gap g4).
 * A folded letter, a stack of earlier letters and a quoted history draw no words
 * until they are opened, so find never saw them. Where the browser supports
 * hidden="until-found" (it fires `beforematch` before it reveals a match), the
 * words are also drawn in a container carrying that value, and the owner opens
 * the fold when a match lands in it. React 18 coerces `hidden` to a boolean, so
 * the value is set through a ref. A browser without support gets nothing at all:
 * no hidden text is added for it.
 */
import { useEffect, useRef } from 'react';

export function canFindInFolds(): boolean {
  return typeof HTMLElement !== 'undefined' && 'onbeforematch' in HTMLElement.prototype;
}

export function FindableWords({ text, onMatch, testId }: { text: string; onMatch: () => void; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const matched = useRef(onMatch);
  matched.current = onMatch;
  const supported = canFindInFolds();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.setAttribute('hidden', 'until-found');
    const on = () => matched.current();
    el.addEventListener('beforematch', on);
    return () => el.removeEventListener('beforematch', on);
  }, [supported]);
  if (!supported || text.trim() === '') return null;
  return (
    <div ref={ref} data-testid={testId} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12.5 }}>
      {text}
    </div>
  );
}
