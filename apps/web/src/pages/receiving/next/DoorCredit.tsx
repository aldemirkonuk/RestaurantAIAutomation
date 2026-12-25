/**
 * DoorCredit — the credit request, already drafted, explicitly unsent
 * (spec point 4, in --calm).
 *
 * Appears only when the outcome is short-shipped or refused. The receiver
 * never writes an email — the draft is composed from what the door already
 * knows (the count, the delta, the reason, the photo, who signed) and rides
 * to the desk in the receipt's notes; a manager approves and sends it later.
 * The card says "unsent" in plain words because a receiver who believes an
 * email just went to the vendor will start arguing with the driver about it.
 *
 * The card opens on the house `Collapse`, which also takes the closed field out
 * of the tab order; reduced motion swaps instantly.
 */

import { useEffect, useRef, useState } from 'react';
import { Collapse } from '@/components/mudavym/Collapse';

export interface DoorCreditProps {
  /** The drafted sentence — null hides the card. */
  draft: string | null;
  driverName: string;
  onDriverName: (v: string) => void;
}

export function DoorCredit({ draft, driverName, onDriverName }: DoorCreditProps) {
  const open = draft !== null;
  // Keep the last non-null draft while collapsing, so the text doesn't vanish
  // before the row has finished closing.
  const [held, setHeld] = useState(draft);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (draft !== null) {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      setHeld(draft);
    } else {
      closeTimer.current = setTimeout(() => setHeld(null), 360);
    }
    return () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, [draft]);

  return (
    <Collapse open={open}>
      <div className="pt-6">
        <div className="rounded-2xl border border-dashed border-seal-ring bg-paper-1 p-4">
          <p className="text-sm font-semibold text-inkm-1">Credit request: drafted, not sent</p>
          <p
            className="mt-2 text-sm leading-relaxed text-inkm-2"
            data-ux-key="door:credit-draft"
          >
            {held}
          </p>
          <label className="mt-4 block">
            <span className="text-sm font-semibold text-inkm-3">
              Driver's name, if given
            </span>
            <input
              type="text"
              value={driverName}
              onChange={(e) => onDriverName(e.target.value)}
              placeholder="Optional"
              autoComplete="off"
              enterKeyHint="done"
              // door-input: overrides the global white-input !important rule
              // from styles/globals.css — see DOOR_CSS in DoorNext.tsx.
              className="door-input mt-2 w-full min-h-[56px] rounded-xl border border-white/10 px-4 text-base focus:border-seal-ring focus:outline-none"
              data-ux-key="door:driver-name"
            />
          </label>
          <p className="mt-4 text-sm text-inkm-3">
            Nothing goes to the vendor from here. A manager sends it.
          </p>
        </div>
      </div>
    </Collapse>
  );
}

export default DoorCredit;
