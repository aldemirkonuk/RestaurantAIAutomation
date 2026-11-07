/**
 * /floor/builder — draw the floor (ADR 0347), owners and managers.
 *
 * - The tray holds every table not yet on the plan, the till's among them
 *   (pick 9: "from the till"). Pick one, tap the plan where it stands.
 * - A placed table drags; letting go saves its plan units (0–100, D6).
 * - The selected table's label, shape and seats are edited beside the plan.
 *   Seats are optional and never defaulted (E9): blank saves nothing, and
 *   Clear saves null. Shape is optional too.
 * - Hide takes a table off the floor without deleting its history.
 *
 * What the gateway does not take yet, the page says rather than pretends:
 * there is no create-a-table route that leaves seats unset (D3), so Add a
 * table waits; and until the D6 PATCH fields land, a placement, shape or
 * seats save answers with the gateway's error, shown in place, and the
 * table goes back where the server has it.
 */

import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Wordmark } from '../../components/mudavym/Wordmark';
import { getErrorMessage } from '../../services/api/client';
import { floorTables, planUnit, type FloorTableRow, type TablePatch } from '../../services/api/floor';
import { EM } from './floor-format';
import { floorKeys, useFloorTables, useHouseId } from './useFloorData';

type XY = { x: number; y: number };

const round1 = (n: number) => Math.round(n * 10) / 10;

function posOf(row: FloorTableRow): XY | null {
  const x = planUnit(row.x_pos);
  const y = planUnit(row.y_pos);
  return x !== null && y !== null ? { x, y } : null;
}

function Editor({ row, onSave, busy }: { row: FloorTableRow; onSave: (p: TablePatch, said: string) => Promise<boolean>; busy: boolean }) {
  const [label, setLabel] = useState(row.label);
  const [seats, setSeats] = useState(row.seats == null ? '' : String(row.seats));
  const seatsN = seats === '' ? null : Number(seats);
  const seatsBad = seatsN !== null && (!Number.isInteger(seatsN) || seatsN < 1 || seatsN > 40);
  return (
    <div className="fl-panel fl-arrive" style={{ display: 'grid', gap: 10 }} aria-label={`Table ${row.label}`}>
      <p className="fl-panel__title" style={{ margin: 0 }}>
        Table {row.label}
      </p>
      <form
        className="fl-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim() && label.trim() !== row.label) void onSave({ label: label.trim() }, 'Renamed');
        }}
      >
        <label className="fl-field" style={{ flex: '1 1 120px' }}>
          <span>Label</span>
          <input className="fl-input" value={label} maxLength={20} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <button type="submit" className="fl-ctl fl-ctl--sm" disabled={busy || !label.trim() || label.trim() === row.label}>
          Rename
        </button>
      </form>
      <div className="fl-row" role="group" aria-label="Shape">
        <span className="fl-quiet">Shape</span>
        {(['round', 'rect'] as const).map((s) => (
          <button key={s} type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" aria-pressed={row.shape === s} disabled={busy} onClick={() => onSave({ shape: row.shape === s ? null : s }, 'Shape saved')}>
            {s === 'round' ? 'Round' : 'Square'}
          </button>
        ))}
      </div>
      <form
        className="fl-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!seatsBad && seatsN !== null) void onSave({ seats: seatsN }, 'Seats saved');
        }}
      >
        <label className="fl-field">
          <span>Seats (optional)</span>
          <input className="fl-input fl-input--num" inputMode="numeric" value={seats} placeholder={EM} onChange={(e) => setSeats(e.target.value.replace(/\D/g, ''))} />
        </label>
        <button type="submit" className="fl-ctl fl-ctl--sm" disabled={busy || seatsN === null || seatsBad || seatsN === row.seats}>
          Save seats
        </button>
        {row.seats != null && (
          <button type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" disabled={busy} onClick={async () => { if (await onSave({ seats: null }, 'Seats cleared')) setSeats(''); }}>
            Clear
          </button>
        )}
      </form>
      {seatsBad && <p className="fl-alarm">Seats is a whole number, 1 to 40, or blank.</p>}
      <p className="fl-quiet">Seats stay blank until someone counts them; nothing fills them in.</p>
      <div className="fl-row">
        {posOf(row) && (
          <button type="button" className="fl-ctl fl-ctl--sm fl-ctl--quiet" disabled={busy} onClick={() => onSave({ x_pos: null, y_pos: null }, 'Back in the tray')}>
            Back to the tray
          </button>
        )}
        <button type="button" className="fl-ctl fl-ctl--sm fl-ctl--alarm" disabled={busy} onClick={() => onSave({ hidden: true }, 'Hidden')}>
          Hide from the floor
        </button>
      </div>
    </div>
  );
}

export default function FloorBuilder() {
  const rid = useHouseId();
  const qc = useQueryClient();
  const q = useFloorTables();
  const planRef = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; at: XY } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => (q.data ?? []).filter((r) => !r.hidden_at), [q.data]);
  const tray = rows.filter((r) => !posOf(r)).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  const onPlan = rows.filter((r) => posOf(r));
  const hiddenCount = (q.data ?? []).length - rows.length;
  const sel = rows.find((r) => r.id === selected) ?? null;

  const save = async (id: string, patch: TablePatch, said: string) => {
    setBusy(true);
    setError(null);
    try {
      await floorTables.patch(id, patch);
      toast(said);
      if (patch.hidden) setSelected(null);
      return true;
    } catch (e) {
      setError(getErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
      await qc.invalidateQueries({ queryKey: floorKeys.tables(rid) });
      void qc.invalidateQueries({ queryKey: floorKeys.board(rid) });
    }
  };

  const unitsAt = (clientX: number, clientY: number): XY | null => {
    const r = planRef.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return null;
    return {
      x: round1(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100))),
      y: round1(Math.min(100, Math.max(0, ((clientY - r.top) / r.height) * 100))),
    };
  };

  return (
    <div className="fl-page mudavym">
      <main className="fl-wrap">
        <header className="fl-head">
          <div>
            <Wordmark size={12} />
            <h1 className="fl-title">Floor builder</h1>
            <p className="fl-sub">Pick a table from the tray, then tap the plan where it stands. Drag a placed table to move it.</p>
          </div>
          <Link to="/floor" className="fl-ctl fl-ctl--sm">
            Back to the floor
          </Link>
        </header>

        {q.isLoading ? (
          <p className="fl-quiet" role="status">
            Reading the tables…
          </p>
        ) : q.error ? (
          <div className="fl-panel" role="alert">
            <p className="fl-alarm">The tables could not be read: {getErrorMessage(q.error)}</p>
            <button type="button" className="fl-ctl fl-ctl--sm" onClick={() => q.refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <div className="fl-body">
            <section className="fl-panel" style={{ display: 'grid', gap: 12 }} aria-label="The plan">
              <div
                ref={planRef}
                className={`fl-plan${picked ? ' fl-plan--placing' : ''}`}
                role="group"
                aria-label={picked ? 'Tap where the table stands' : 'The floor plan'}
                onClick={(e) => {
                  if (!picked || e.target !== e.currentTarget) return;
                  const at = unitsAt(e.clientX, e.clientY);
                  if (!at) return;
                  const id = picked;
                  setPicked(null);
                  setSelected(id);
                  void save(id, { x_pos: at.x, y_pos: at.y }, 'Placed');
                }}
              >
                {onPlan.map((r) => {
                  const p = moving?.id === r.id ? moving.at : posOf(r)!;
                  const shape = r.shape === 'round' ? 'fl-dot--round' : r.shape === 'rect' ? 'fl-dot--rect' : 'fl-dot--plain';
                  return (
                    <button
                      key={r.id}
                      type="button"
                      className={`fl-dot fl-dot--drag ${shape}`}
                      style={{ left: `${p.x}%`, top: `${p.y}%` }}
                      aria-pressed={selected === r.id}
                      aria-label={`Table ${r.label}${r.seats != null ? `, ${r.seats} seats` : ''}`}
                      onPointerDown={(e) => {
                        if (picked) return;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setSelected(r.id);
                        setMoving({ id: r.id, at: posOf(r)! });
                      }}
                      onPointerMove={(e) => {
                        if (moving?.id !== r.id) return;
                        const at = unitsAt(e.clientX, e.clientY);
                        if (at) setMoving({ id: r.id, at });
                      }}
                      onPointerUp={() => {
                        if (moving?.id !== r.id) return;
                        const from = posOf(r)!;
                        const to = moving.at;
                        setMoving(null);
                        if (Math.abs(from.x - to.x) + Math.abs(from.y - to.y) >= 0.5) void save(r.id, { x_pos: to.x, y_pos: to.y }, 'Moved');
                      }}
                      onPointerCancel={() => setMoving(null)}
                    >
                      <span>
                        {r.label}
                        <span className="fl-dot__sub">{r.seats != null ? `${r.seats} seats` : ''}</span>
                      </span>
                    </button>
                  );
                })}
                {onPlan.length === 0 && !picked && (
                  <div className="fl-plan__empty">
                    <p className="fl-note">The plan is empty. Pick a table from the tray, then tap here.</p>
                  </div>
                )}
              </div>
              {error && (
                <p className="fl-alarm" role="alert">
                  Not saved: {error}
                </p>
              )}
              <p className="fl-quiet">
                Positions are saved in plan units, so the plan looks the same on a phone and a wall screen.
              </p>
            </section>

            <aside style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
              <div className="fl-panel" style={{ display: 'grid', gap: 8 }}>
                <p className="fl-panel__title" style={{ margin: 0 }}>
                  Tray
                </p>
                {tray.length === 0 ? (
                  <p className="fl-quiet">Every table is on the plan.</p>
                ) : (
                  <div className="fl-tray" role="group" aria-label="Tables not on the plan">
                    {tray.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="fl-chip"
                        aria-pressed={picked === r.id}
                        onClick={() => {
                          setPicked(picked === r.id ? null : r.id);
                          setSelected(r.id);
                        }}
                      >
                        {r.label}
                        {r.learned_at ? <span className="fl-chip__tag">from the till</span> : null}
                      </button>
                    ))}
                  </div>
                )}
                {picked && <p className="fl-note">Now tap the plan where table {rows.find((r) => r.id === picked)?.label} stands.</p>}
                <p className="fl-quiet">
                  Adding a new table waits on the gateway: today’s create route fills in a seat count, and seats are never guessed here.
                </p>
                {hiddenCount > 0 && <p className="fl-quiet">{hiddenCount} hidden {hiddenCount === 1 ? 'table is' : 'tables are'} off the floor.</p>}
              </div>
              {sel && <Editor key={`${sel.id}:${sel.label}:${sel.seats}:${sel.shape}`} row={sel} busy={busy} onSave={(p, said) => save(sel.id, p, said)} />}
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
