/**
 * TryAgain: the word every "couldn’t be read" line on the dashboard ends on
 * (DASH-W19). It reads again only what its own sentence is about and says how
 * that went where it was pressed. The line it sits in goes away when the read
 * lands, so a button still standing after the answer means it failed again.
 */

import { useEffect, useRef } from 'react';
import { ActButton, useAct } from '@/components/mudavym';

export function TryAgain({ onRetry }: { onRetry: () => unknown }) {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const act = useAct(async () => {
    await onRetry();
    await new Promise((r) => setTimeout(r, 0));
    if (alive.current) throw new Error('still unread');
  });

  return (
    <ActButton
      tone="none"
      state={act.state}
      busyLabel="Reading…"
      failedLabel="It couldn’t be read this time either."
      onClick={() => void act.go()}
      className="dn-again"
    >
      Try again
    </ActButton>
  );
}

export default TryAgain;
