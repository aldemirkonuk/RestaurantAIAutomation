import { useEffect, useRef, useState } from 'react';
import type { ActState } from '@/components/mudavym';

/** As long as useAct lets "done" stand. */
const DONE_MS = 1600;

/**
 * An `ActButton`'s state for a write that already keeps its own: a mutation's
 * `isPending` and `isSuccess`. `went` is read when `busy` ends, and only a
 * true one is ever a tick.
 */
export function useActed(busy: boolean, went: boolean): ActState {
  const [last, setLast] = useState<'idle' | 'done' | 'failed'>('idle');
  const was = useRef(false);
  const ok = useRef(went);
  ok.current = went;
  useEffect(() => {
    const ended = was.current && !busy;
    was.current = busy;
    if (busy) {
      setLast('idle');
      return;
    }
    if (!ended) return;
    if (!ok.current) {
      setLast('failed');
      return;
    }
    setLast('done');
    const t = setTimeout(() => setLast('idle'), DONE_MS);
    return () => clearTimeout(t);
  }, [busy]);
  return busy ? 'busy' : last;
}
