/**
 * One table, opened from the board (the checker's TablePanel, in a Mudavym
 * Sheet). Owners and managers only.
 *
 * - Facts: status in a word and a colour, seated at, by whom, party size and
 *   seats ("—" when nobody said: E9, never guessed), since the last visit.
 * - Who holds it, and Assign: assigning a table releases its current holder
 *   (the gateway's rule); Release ends one hold.
 * - Paid and Undo Paid (ADR 0353): Paid stops the late clock and never ends
 *   the seating; only a person ends it, with Left.
 * - Visit and Food up, so a manager on the floor taps like anyone else.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { MEAL_COURSES, MEAL_NOTE_MAX, type MealCourse } from '@wineops/floor-core';
import { Sheet } from '../../components/mudavym/Sheet';
import { getErrorMessage } from '../../services/api/client';
import { floorErrorCode, floorManager, floorMe, type Assignment, type Section } from '../../services/api/floor';
import type { LiveTable } from './board-model';
import { EM, clockText, minutesText, nameOr } from './floor-format';
import type { Member } from './useFloorData';

export function TableSheet({
  table,
  sections,
  assignments,
  members,
  onClose,
  onChanged,
}: {
  table: LiveTable;
  sections: Section[];
  assignments: Assignment[];
  members: Member[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [assignTo, setAssignTo] = useState('');
  const [shortStay, setShortStay] = useState(false);
  const [foodUp, setFoodUp] = useState(false);
  const [course, setCourse] = useState<MealCourse | null>(null);
  const [note, setNote] = useState('');

  const section = sections.find((s) => s.id === table.sectionId) ?? null;
  const ownHolds = assignments.filter((a) => a.table_id === table.tableId);

  const run = async (fn: () => Promise<unknown>, said?: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (said) toast(`Table ${table.label} · ${said}`);
      onChanged();
      return true;
    } catch (e) {
      if (floorErrorCode(e) === 'CONFIRM_SHORT_VISIT') setShortStay(true);
      else setError(getErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const s = table.seatingId;

  return (
    <Sheet
      open
      onClose={onClose}
      label={`Table ${table.label}`}
      eyebrow={section ? section.name : 'No section'}
      title={`Table ${table.label}`}
      bodyClassName="fl-in"
    >
      <div className="fl-row" style={{ justifyContent: 'space-between' }}>
        <span className={`fl-badge fl-st-${table.status}`}>{table.paidAt ? `Paid · ${table.statusLabel}` : table.statusLabel}</span>
      </div>
      <dl className="fl-facts">
        <dt>Seated at</dt>
        <dd>{clockText(table.seatedAt)}</dd>
        <dt>Seated by</dt>
        <dd>{table.seatedBy ? nameOr(table.seatedBy.name) : EM}</dd>
        <dt>Party</dt>
        <dd>{table.partySize ?? EM}</dd>
        <dt>Seats</dt>
        <dd>{table.seats ?? EM}</dd>
        <dt>Since last visit</dt>
        <dd>{s ? minutesText(table.sinceMin) : EM}</dd>
        <dt>Paid</dt>
        <dd>{table.paidAt ? `${clockText(table.paidAt)}${table.paidSource ? ` · ${table.paidSource === 'tap' ? 'tapped' : table.paidSource}` : ''}` : EM}</dd>
        <dt>Held by</dt>
        <dd>{table.holders.length ? table.holders.map((h) => nameOr(h.name)).join(', ') : 'Nobody'}</dd>
      </dl>

      {s && !shortStay && !foodUp && (
        <div className="fl-row">
          <button type="button" className="fl-ctl fl-ctl--seal" disabled={busy} onClick={() => run(() => floorMe.visit(s), 'Visited')}>
            Visit
          </button>
          {table.paidAt ? (
            <button type="button" className="fl-ctl" disabled={busy} onClick={() => run(() => floorMe.undoPaid(s), 'Paid undone')}>
              Undo Paid
            </button>
          ) : (
            <button type="button" className="fl-ctl" disabled={busy} onClick={() => run(() => floorMe.paid(s), 'Paid')}>
              Paid
            </button>
          )}
          <button type="button" className="fl-ctl fl-ctl--quiet" disabled={busy} onClick={() => setFoodUp(true)}>
            Food up
          </button>
          <button type="button" className="fl-ctl fl-ctl--quiet" disabled={busy} onClick={() => run(() => floorMe.leave(s), 'Left')}>
            Left
          </button>
        </div>
      )}
      {s && shortStay && (
        <div className="fl-panel fl-arrive" style={{ display: 'grid', gap: 8 }}>
          <p className="fl-note">A very short stay. Confirm the party left, so it is kept as a short stay and not a missed visit.</p>
          <div className="fl-row">
            <button type="button" className="fl-ctl fl-ctl--quiet" onClick={() => setShortStay(false)}>
              Still here
            </button>
            <button
              type="button"
              className="fl-ctl fl-ctl--seal"
              disabled={busy}
              onClick={async () => {
                if (await run(() => floorMe.leave(s, true), 'Left')) setShortStay(false);
              }}
            >
              Yes, they left
            </button>
          </div>
        </div>
      )}
      {foodUp && (
        <div className="fl-panel fl-arrive" style={{ display: 'grid', gap: 8 }}>
          <div className="fl-row" role="group" aria-label="Course">
            {MEAL_COURSES.map((c) => (
              <button key={c.key} type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" aria-pressed={course === c.key} onClick={() => setCourse(course === c.key ? null : c.key)}>
                {c.label}
              </button>
            ))}
          </div>
          <input className="fl-input" aria-label="Food up note" maxLength={MEAL_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" />
          <div className="fl-row">
            <button type="button" className="fl-ctl fl-ctl--quiet" onClick={() => setFoodUp(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="fl-ctl fl-ctl--seal"
              disabled={busy}
              onClick={async () => {
                if (await run(() => floorMe.foodUp(table.tableId, course, note), 'Food up sent')) {
                  setFoodUp(false);
                  setNote('');
                }
              }}
            >
              Send Food up
            </button>
          </div>
        </div>
      )}

      <section style={{ display: 'grid', gap: 8 }}>
        <p className="fl-panel__title" style={{ margin: 0 }}>
          Who holds it
        </p>
        {ownHolds.length > 0 && (
          <ul className="fl-list">
            {ownHolds.map((a) => (
              <li key={a.id} className="fl-item fl-item--static">
                <span className="fl-item__top">
                  <span>{nameOr(members.find((m) => m.userId === a.user_id)?.name ?? table.holders.find((h) => h.userId === a.user_id)?.name)}</span>
                  <button type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" disabled={busy} onClick={() => run(() => floorManager.release(a.id), 'Released')}>
                    Release
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {table.holders.length > 0 && ownHolds.length === 0 && (
          <p className="fl-quiet">Held through its section. Release the section’s hold under Sections, or assign the table to someone directly.</p>
        )}
        <div className="fl-row">
          <select className="fl-select" aria-label="Assign this table to" value={assignTo} onChange={(e) => setAssignTo(e.target.value)} style={{ flex: '1 1 160px' }}>
            <option value="">Choose a member…</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="fl-ctl"
            disabled={busy || !assignTo}
            onClick={async () => {
              if (await run(() => floorManager.assign(assignTo, { tableId: table.tableId }), 'Assigned')) setAssignTo('');
            }}
          >
            Assign
          </button>
        </div>
        <p className="fl-quiet">Assigning a table releases whoever holds it now.</p>
      </section>

      {error && (
        <p className="fl-alarm" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}
