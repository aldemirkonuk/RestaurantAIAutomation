/**
 * The five-stage order spine — pending · approved · ordered · delivered ·
 * recurring — the structure the founder kept ("it shows clearly what's going
 * on"). Each station is a filter: press it and the ledger narrows to that
 * stage; press it again and the whole book returns.
 *
 * A count turns (Figure) only when it *changes*, never on first paint. An
 * unknown count is an em dash, never zero.
 */

import { Figure } from '@/components/mudavym';
import { EM } from './format';
import { STAGES, STAGE_LABEL, type Stage } from './useOrdersNextData';
import './orders.css';

export type SpineStation = Stage | 'recurring';

export interface StageSpineProps {
  counts: Record<Stage, number | null>;
  recurringCount: number | null;
  active: SpineStation | null;
  onSelect: (station: SpineStation | null) => void;
}

const STATIONS: SpineStation[] = [...STAGES, 'recurring'];

export function StageSpine({ counts, recurringCount, active, onSelect }: StageSpineProps) {
  return (
    <div role="tablist" aria-label="Order stages" className="od-stages">
      {STATIONS.map((station) => {
        const value = station === 'recurring' ? recurringCount : counts[station];
        return (
          <button
            key={station}
            type="button"
            role="tab"
            aria-selected={active === station}
            data-tour={`orders-stage-${station}`}
            data-none={value === 0 || undefined}
            onClick={() => onSelect(active === station ? null : station)}
            className="od-stage"
          >
            <Figure value={value} empty={EM} className="od-stage__n" />
            <span>{STAGE_LABEL[station]}</span>
          </button>
        );
      })}
    </div>
  );
}

export default StageSpine;
