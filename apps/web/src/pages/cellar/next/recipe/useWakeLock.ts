/**
 * Keeps the screen awake while a view is open (r114 drinks-g2), through the Screen Wake Lock API: asked for on open, asked
 * again when the page becomes visible (the browser lets go of it when a page is hidden), released on close or unmount. A
 * browser without it, or one that refuses, is no error: the view says once, quietly, that the screen may dim.
 */
import { useEffect, useState } from 'react';

export const WAKE_DIM = 'This screen may dim; the phone’s own setting decides.';

interface Sentinel {
  release?: () => Promise<void>;
}
type WakeLockApi = { request?: (type: 'screen') => Promise<Sentinel> };

/** True when the screen may dim: no wake lock here, or it was refused. */
export function useWakeLock(active: boolean): boolean {
  const [dims, setDims] = useState(false);
  useEffect(() => {
    if (!active) {
      setDims(false);
      return;
    }
    let held: Sentinel | null = null;
    let over = false;
    const letGo = (s: Sentinel | null) => {
      try {
        void s?.release?.()?.catch?.(() => undefined);
      } catch {
        /* already released */
      }
    };
    const ask = async () => {
      const api = (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock;
      if (!api?.request) {
        setDims(true);
        return;
      }
      try {
        const next = await api.request('screen');
        if (over) {
          letGo(next);
          return;
        }
        letGo(held);
        held = next;
        setDims(false);
      } catch {
        if (!over) setDims(true);
      }
    };
    void ask();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void ask();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', onVisible);
      letGo(held);
      held = null;
    };
  }, [active]);
  return dims;
}
