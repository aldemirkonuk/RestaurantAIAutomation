/**
 * TryAgain: the word every "couldn’t be read" line on the dashboard ends on
 * (DASH-W19). It reads again only what its own sentence is about and says how
 * that went where it was pressed.
 */

import { Answer } from '@/components/house/Answer';

export function TryAgain({ onRetry }: { onRetry: () => unknown }) {
  return (
    <Answer leaves run={onRetry} why={null} busy="Reading…" failed="It couldn’t be read this time either." className="dn-again">
      Try again
    </Answer>
  );
}

export default TryAgain;
