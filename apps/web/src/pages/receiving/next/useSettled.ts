import { useEffect, useState } from 'react';

/**
 * True once `ready` has been true, or after `cap` ms. A section below a list
 * waits for it, so the list lands before anything under it can be pushed; the
 * cap is there because a slow read must not keep the rest of the page back.
 */
export function useSettled(ready: boolean, cap = 600): boolean {
  const [settled, setSettled] = useState(ready);
  useEffect(() => {
    if (settled) return;
    if (ready) {
      setSettled(true);
      return;
    }
    const t = setTimeout(() => setSettled(true), cap);
    return () => clearTimeout(t);
  }, [ready, settled, cap]);
  return settled || ready;
}
