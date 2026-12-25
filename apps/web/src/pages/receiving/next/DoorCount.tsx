/**
 * DoorCount — the boxes-delivered stepper, the count the founder kept (KEEP+).
 *
 * Buttons rather than a numeric keypad, exactly as the legacy screen argued: a
 * keypad in a stairwell means a typo of ten times the real number, and there
 * is no second person to catch it. 56px minimum targets — the smallest a
 * cold, gloved hand hits reliably (legacy's measured floor; well past 44px).
 *
 * The figure turns over (`Figure`): the counted number is in the page, exact,
 * from the first frame, and no box count that was never true is drawn between.
 */

import { Minus, Plus } from 'lucide-react';
import { Figure } from '@/components/mudavym/Figure';
import { MONO } from './DoorModel';

export interface DoorCountProps {
  value: number;
  /**
   * A setState, not a plain callback, so handlers update functionally —
   * two taps landing in one render must both count (legacy's lost-tap note).
   */
  onChange: React.Dispatch<React.SetStateAction<number>>;
  label: string;
  tone?: 'default' | 'warn';
  uxKey?: string;
  /** Compact variant for the secondary (visibly-broken) count. */
  compact?: boolean;
}

export function DoorCount({ value, onChange, label, tone = 'default', uxKey, compact }: DoorCountProps) {
  const btn =
    'door-press min-h-[56px] min-w-[56px] flex-1 rounded-2xl bg-white/10 ' +
    'flex items-center justify-center text-inkm-1 ' +
    (compact ? 'h-14' : 'h-24');
  return (
    <div data-ux-key={uxKey}>
      <p className="mb-3 text-sm font-semibold text-inkm-2">{label}</p>
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          onClick={() => onChange((v) => Math.max(0, v - 1))}
          className={btn}
        >
          <Minus className={compact ? 'h-6 w-6' : 'h-8 w-8'} />
        </button>
        <span
          aria-live="polite"
          className={`${compact ? 'w-20 text-4xl' : 'w-28 text-6xl'} text-center font-bold ${
            tone === 'warn' && value > 0 ? 'text-amber-300' : 'text-inkm-1'
          }`}
          style={{ fontFamily: MONO, fontVariantNumeric: 'tabular-nums' }}
        >
          <Figure value={value} />
        </span>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          onClick={() => onChange((v) => v + 1)}
          className={btn}
        >
          <Plus className={compact ? 'h-6 w-6' : 'h-8 w-8'} />
        </button>
      </div>
    </div>
  );
}

export default DoorCount;
