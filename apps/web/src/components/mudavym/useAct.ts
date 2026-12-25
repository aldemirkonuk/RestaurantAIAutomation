import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActState } from './ActGlyph';

/** How long "done" stands before the control is itself again. */
const DONE_MS = 1600;

/**
 * One act and how it stands. `go` runs it; a second press while it is out is
 * ignored, so one tap is one request. "Failed" stays until the next try, and
 * `error` is what the caller puts into words beside the control.
 *
 * `run` must reject (or throw) when the act did not happen: a tick is drawn
 * for nothing less than an answer. Return `false` for an act the person
 * called off: it goes back to rest and claims nothing.
 */
export function useAct<A extends unknown[]>(run: (...args: A) => unknown) {
  const [state, setState] = useState<ActState>('idle');
  const [error, setError] = useState<unknown>(null);
  const out = useRef(false);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const latest = useRef(run);
  latest.current = run;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const go = useCallback(async (...args: A): Promise<boolean> => {
    if (out.current) return false;
    out.current = true;
    clearTimeout(timer.current);
    setError(null);
    setState('busy');
    let went = false;
    try {
      went = (await latest.current(...args)) !== false;
      if (alive.current) {
        setState(went ? 'done' : 'idle');
        if (went) timer.current = setTimeout(() => setState('idle'), DONE_MS);
      }
    } catch (e) {
      if (alive.current) {
        setError(e);
        setState('failed');
      }
    } finally {
      out.current = false;
    }
    return went;
  }, []);

  const reset = useCallback(() => {
    clearTimeout(timer.current);
    setError(null);
    setState('idle');
  }, []);

  return { state, error, go, reset };
}
