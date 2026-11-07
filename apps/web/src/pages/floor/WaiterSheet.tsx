/**
 * One waiter, opened from the Team list (owners and managers, ADR 0346 D2).
 *
 * - Figures with their units and counts (D6); "—" when there is no evidence.
 * - Move their tables (pick 8): Propose asks the gateway, which writes
 *   nothing; the manager sees each move and Apply is what moves them.
 *   A table with no one to take it says so, and is left where it is.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { Sheet } from '../../components/mudavym/Sheet';
import { getErrorMessage } from '../../services/api/client';
import { floorManager, type ReassignProposalAnswer, type WaiterFigures } from '../../services/api/floor';
import { bandClass } from './BoardRail';
import { EM, liveText, minutesText, nameOr, onTimeText, scoreText } from './floor-format';
import type { Member } from './useFloorData';

const REASON: Record<string, string> = {
  lightest_in_section: 'fewest tables in the section',
  lightest_on_shift: 'fewest tables on the shift',
  no_one_in_section: 'nobody else is on',
};

export function WaiterSheet({
  waiter,
  labelOf,
  members,
  onClose,
  onChanged,
}: {
  waiter: WaiterFigures;
  labelOf: (tableId: string) => string;
  members: Member[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<ReassignProposalAnswer | null>(null);
  const nameOf = (id: string | null) => (id ? nameOr(members.find((m) => m.userId === id)?.name) : EM);

  const moves = (plan?.proposals ?? []).filter((p) => p.toWaiterId) as Array<{ tableId: string; toWaiterId: string; reason: string }>;
  const stuck = (plan?.proposals ?? []).filter((p) => !p.toWaiterId);

  const propose = async () => {
    setBusy(true);
    setError(null);
    try {
      setPlan(await floorManager.proposeReassign(waiter.userId));
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const done = await floorManager.applyReassign(
        waiter.userId,
        moves.map((m) => ({ tableId: m.tableId, toUserId: m.toWaiterId })),
      );
      toast(`Moved ${done.applied.length} ${done.applied.length === 1 ? 'table' : 'tables'} from ${nameOr(waiter.name)}`);
      setPlan(null);
      onChanged();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} label={nameOr(waiter.name)} eyebrow="Waiter" title={nameOr(waiter.name)} bodyClassName="fl-in">
      <span className={`fl-band ${bandClass(waiter.band)}`}>{waiter.bandLabel ?? EM}</span>
      <dl className="fl-facts">
        <dt>Score</dt>
        <dd>{scoreText(waiter)}</dd>
        <dt>On time</dt>
        <dd>{onTimeText(waiter)}</dd>
        <dt>Seated tables on time now</dt>
        <dd>{liveText(waiter.liveOnTimePct)}</dd>
        <dt>Average gap between visits</dt>
        <dd>{minutesText(waiter.avgGapMin)}</dd>
        <dt>Overdue gaps</dt>
        <dd>{waiter.gaps > 0 ? `${waiter.overdueGaps} of ${waiter.gaps}` : EM}</dd>
      </dl>
      <p className="fl-quiet">Self-reported taps; no till check at this house.</p>

      <section style={{ display: 'grid', gap: 8 }}>
        <p className="fl-panel__title" style={{ margin: 0 }}>
          Move their tables
        </p>
        {!plan ? (
          <>
            <p className="fl-quiet">For a waiter going on break or home. Propose moves nothing; you see each move first.</p>
            <div className="fl-row">
              <button type="button" className="fl-ctl" disabled={busy} onClick={propose}>
                Propose moves
              </button>
            </div>
          </>
        ) : plan.proposals.length === 0 ? (
          <p className="fl-note fl-arrive">{nameOr(waiter.name)} holds no seated table right now. Nothing to move.</p>
        ) : (
          <div className="fl-arrive" style={{ display: 'grid', gap: 8 }}>
            <ul className="fl-list">
              {moves.map((m) => (
                <li key={m.tableId} className="fl-item fl-item--static">
                  <span className="fl-item__top">
                    <span className="fl-item__name">Table {labelOf(m.tableId)}</span>
                    <span>to {nameOf(m.toWaiterId)}</span>
                  </span>
                  <span className="fl-quiet">{REASON[m.reason] ?? m.reason}</span>
                </li>
              ))}
              {stuck.map((m) => (
                <li key={m.tableId} className="fl-item fl-item--static fl-st-warn">
                  <span className="fl-item__top">
                    <span className="fl-item__name">Table {labelOf(m.tableId)}</span>
                    <span>stays</span>
                  </span>
                  <span className="fl-quiet">Nobody else is on to take it. Assign it by hand.</span>
                </li>
              ))}
            </ul>
            <div className="fl-row">
              <button type="button" className="fl-ctl fl-ctl--quiet" disabled={busy} onClick={() => setPlan(null)}>
                Cancel
              </button>
              <button type="button" className="fl-ctl fl-ctl--seal" disabled={busy || moves.length === 0} onClick={apply}>
                Apply {moves.length} {moves.length === 1 ? 'move' : 'moves'}
              </button>
            </div>
          </div>
        )}
      </section>
      {error && (
        <p className="fl-alarm" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}
