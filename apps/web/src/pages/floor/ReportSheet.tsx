/**
 * The shift report (pick 2, ADR 0346): one service day, owners and managers.
 *
 * - Waiters: sorted by score, never ranked (D5), the band's word or "—".
 * - Timeline: every seating with its three phases — seated → first visit,
 *   seated → Paid, Paid → left. A phase whose two ends were not both tapped
 *   prints "—", never 0 (pick 2).
 * - CSV: the gateway writes it (seatings, waiters); the page saves the file.
 * - A house with no time zone has no service day: the gateway says
 *   HOUSE_ZONE_NOT_SET and the sheet says how to fix it.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sortByScore } from '@wineops/floor-core';
import { Sheet } from '../../components/mudavym/Sheet';
import { getErrorMessage } from '../../services/api/client';
import { floorErrorCode, floorManager, type CsvKind, type TimelineRow } from '../../services/api/floor';
import { bandClass } from './BoardRail';
import { EM, clockText, minutesText, nameOr, onTimeText, scoreText, saveBlob, todayIso, turnPhases } from './floor-format';
import { floorKeys, useHouseId } from './useFloorData';

function TimelineTable({ rows }: { rows: TimelineRow[] }) {
  if (rows.length === 0) return <p className="fl-quiet">No seating on this day.</p>;
  return (
    <div className="fl-scroll">
      <table className="fl-table">
        <thead>
          <tr>
            <th scope="col">Table</th>
            <th scope="col">Seated</th>
            <th scope="col">By</th>
            <th scope="col">Visits</th>
            <th scope="col">To first visit</th>
            <th scope="col">To Paid</th>
            <th scope="col">Paid to left</th>
            <th scope="col">Left</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const p = turnPhases(r);
            return (
              <tr key={r.seatingId}>
                <td>
                  {r.tableLabel ?? EM}
                  {r.tableHidden ? <span className="fl-quiet"> (hidden)</span> : null}
                </td>
                <td>{clockText(r.seatedAt)}</td>
                <td>{r.seatedBy ? nameOr(r.seatedBy.name) : EM}</td>
                <td>{r.visits.length}</td>
                <td>{minutesText(p.greetMin)}</td>
                <td>{minutesText(p.payMin)}</td>
                <td>{minutesText(p.leaveMin)}</td>
                <td>{clockText(r.leftAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ReportSheet({ onClose }: { onClose: () => void }) {
  const rid = useHouseId();
  const [date, setDate] = useState(todayIso);
  const [saving, setSaving] = useState<CsvKind | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: floorKeys.report(rid, date),
    queryFn: () => floorManager.report(date),
    enabled: rid !== null && /^\d{4}-\d{2}-\d{2}$/.test(date),
    retry: false,
  });

  const csv = async (kind: CsvKind) => {
    setSaving(kind);
    setCsvError(null);
    try {
      saveBlob(await floorManager.csv(kind, date), `floor-${kind}-${date}.csv`);
    } catch (e) {
      setCsvError(getErrorMessage(e));
    } finally {
      setSaving(null);
    }
  };

  const waiters = q.data ? sortByScore(q.data.waiters.map((w) => ({ ...w, id: w.userId }))) : [];

  return (
    <Sheet
      open
      onClose={onClose}
      label="Shift report"
      eyebrow="The floor"
      title="Shift report"
      wide
      bodyClassName="fl-in"
      footer={
        <div className="fl-row">
          <button type="button" className="fl-ctl" disabled={saving !== null || !q.data} onClick={() => csv('seatings')}>
            {saving === 'seatings' ? 'Saving…' : 'Seatings CSV'}
          </button>
          <button type="button" className="fl-ctl" disabled={saving !== null || !q.data} onClick={() => csv('waiters')}>
            {saving === 'waiters' ? 'Saving…' : 'Waiters CSV'}
          </button>
        </div>
      }
    >
      <label className="fl-field">
        <span>Service day</span>
        <input type="date" className="fl-input" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
      </label>
      {csvError && <p className="fl-alarm">The CSV could not be saved: {csvError}</p>}

      {q.isLoading ? (
        <p className="fl-quiet">Reading the shift…</p>
      ) : floorErrorCode(q.error) === 'HOUSE_ZONE_NOT_SET' ? (
        <p className="fl-note">A service day needs the house’s time zone. Set it in Settings › Time zone.</p>
      ) : q.error ? (
        <p className="fl-alarm">The report could not be read: {getErrorMessage(q.error)}</p>
      ) : q.data ? (
        <>
          <p className="fl-quiet">
            Due soon after {q.data.warnAfterMin} min, overdue after {q.data.lateAfterMin} min. Measured to {clockText(q.data.measuredTo)}.
          </p>
          <section style={{ display: 'grid', gap: 8 }}>
            <p className="fl-panel__title" style={{ margin: 0 }}>
              Waiters
            </p>
            {waiters.length === 0 ? (
              <p className="fl-quiet">No waiter visited a table on this day.</p>
            ) : (
              <div className="fl-scroll">
                <table className="fl-table" aria-label="Waiters, sorted by score">
                  <thead>
                    <tr>
                      <th scope="col">Waiter</th>
                      <th scope="col">Band</th>
                      <th scope="col">Score</th>
                      <th scope="col">On time</th>
                      <th scope="col">Average gap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {waiters.map((w) => (
                      <tr key={w.userId}>
                        <td>{nameOr(w.name)}</td>
                        <td>
                          <span className={`fl-band ${bandClass(w.band)}`}>{w.bandLabel ?? EM}</span>
                        </td>
                        <td>{scoreText(w)}</td>
                        <td>{onTimeText(w)}</td>
                        <td>{minutesText(w.avgGapMin)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="fl-quiet">Sorted by score; the order is not a ranking. Self-reported taps; no till check at this house.</p>
          </section>
          <section style={{ display: 'grid', gap: 8 }}>
            <p className="fl-panel__title" style={{ margin: 0 }}>
              Seatings
            </p>
            <TimelineTable rows={q.data.timeline} />
            <p className="fl-quiet">A phase with an end nobody tapped shows “—”.</p>
          </section>
        </>
      ) : null}
    </Sheet>
  );
}
