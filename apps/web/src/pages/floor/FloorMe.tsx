/**
 * /floor/me — the waiter's phone (ADR 0345 E8, Role map).
 *
 * Chrome-free, like the door (App.tsx's `/receiving/:orderId/door`): one
 * hand, a tray in the other, no rail and no header to tap past.
 *
 * NO FIGURE OF ANY KIND (the founder's "Nothing for now"; ADR 0346 D2). The
 * gateway's `/floor/me/tables` carries none, and this page adds none: no
 * minutes since a visit, no score, no percentage, no count of anything — not
 * even the party size it was told (it is the manager's record, not a number
 * for the phone). A table says its state in a word: On time, Due soon,
 * Overdue, Empty — and Paid.
 *
 * Taps: Seat (party size optional, never defaulted — E9), Visit, Paid and
 * Undo (ADR 0353: Paid stops the clock; only a person ends a seating),
 * Leave (with the short-stay confirm), Food up, Clock in / Clock out, On
 * break with a cover, Back. After clocking in, the manager's notes (pick 7).
 * Always, Out tonight (pick 11).
 *
 * The page's install identity is the `/floor/`-scoped manifest, linked here
 * and nowhere else (E8).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { MEAL_COURSES, MEAL_NOTE_MAX, type MealCourse } from '@wineops/floor-core';
import { Wordmark } from '../../components/mudavym/Wordmark';
import { getErrorMessage, getErrorStatus } from '../../services/api/client';
import { floorErrorCode, floorMe, type MyTable } from '../../services/api/floor';
import { useFloorLive } from '../../lib/floor/useFloorLive';
import { floorKeys, useHouseId, useMembers, useOutTonight } from './useFloorData';

const FLOOR_MANIFEST = '/floor/manifest.json';

/** Swap the page's manifest to the /floor/-scoped one while mounted (E8). */
function useFloorManifest() {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    const before = link.getAttribute('href');
    link.setAttribute('href', FLOOR_MANIFEST);
    return () => {
      if (before) link.setAttribute('href', before);
    };
  }, []);
}

type Clock = 'unknown' | 'in' | 'break' | 'out';

function StatusBadge({ t }: { t: MyTable }) {
  return (
    <span className={`fl-badge fl-st-${t.status}`}>{t.paid ? `Paid · ${t.statusLabel}` : t.statusLabel}</span>
  );
}

function FoodUpForm({
  table,
  onDone,
}: {
  table: MyTable;
  onDone: () => void;
}) {
  const [course, setCourse] = useState<MealCourse | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await floorMe.foodUp(table.tableId, course, note);
      toast(`Food up · Table ${table.label}`, {
        description: r.pushed.sentTo > 0 ? 'Sent to the table’s phone.' : 'No phone could be reached; managers see it.',
      });
      onDone();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fl-arrive" style={{ display: 'grid', gap: 8 }}>
      <div className="fl-row" role="group" aria-label="Course">
        {MEAL_COURSES.map((c) => (
          <button
            key={c.key}
            type="button"
            className="fl-ctl fl-ctl--sm fl-ctl--quiet"
            aria-pressed={course === c.key}
            onClick={() => setCourse(course === c.key ? null : c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <label className="fl-field">
        Note (optional)
        <input
          className="fl-input"
          value={note}
          maxLength={MEAL_NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          placeholder="No onions on one"
        />
      </label>
      {error && <p className="fl-alarm">{error}</p>}
      <div className="fl-taps">
        <button type="button" className="fl-ctl fl-ctl--quiet fl-tap" onClick={onDone} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="fl-ctl fl-ctl--seal fl-tap" onClick={send} disabled={busy}>
          Send Food up
        </button>
      </div>
    </div>
  );
}

function TableCard({ t, refresh }: { t: MyTable; refresh: () => void }) {
  const [party, setParty] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmShort, setConfirmShort] = useState(false);
  const [foodUp, setFoodUp] = useState(false);

  const act = useCallback(
    async (fn: () => Promise<unknown>, said: string) => {
      setBusy(true);
      setError(null);
      try {
        await fn();
        toast(`Table ${t.label} · ${said}`);
        refresh();
        return true;
      } catch (e) {
        setError(getErrorMessage(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [t.label, refresh],
  );

  const partyValue = party.trim() === '' ? null : Number(party);
  const partyBad = partyValue !== null && (!Number.isInteger(partyValue) || partyValue < 1 || partyValue > 200);

  const leave = async (sure: boolean) => {
    if (!t.seatingId) return;
    setBusy(true);
    setError(null);
    try {
      await floorMe.leave(t.seatingId, sure);
      setConfirmShort(false);
      toast(`Table ${t.label} · Left`);
      refresh();
    } catch (e) {
      if (floorErrorCode(e) === 'CONFIRM_SHORT_VISIT') setConfirmShort(true);
      else setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const paid = async () => {
    if (!t.seatingId) return;
    const seatingId = t.seatingId;
    setBusy(true);
    setError(null);
    try {
      await floorMe.paid(seatingId);
      refresh();
      toast(`Table ${t.label} · Paid`, {
        description: 'The table stops asking for visits. It stays seated until they leave.',
        action: {
          label: 'Undo',
          onClick: () => {
            floorMe.undoPaid(seatingId).then(refresh, (e) => toast(getErrorMessage(e)));
          },
        },
      });
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`fl-mecard fl-arrive fl-st-${t.status}`} aria-label={`Table ${t.label}`}>
      <div className="fl-mecard__top">
        <span className="fl-mecard__label">{t.label}</span>
        <StatusBadge t={t} />
      </div>

      {!t.seatingId ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <label className="fl-field">
            Party size (optional)
            <input
              className="fl-input fl-input--num"
              inputMode="numeric"
              value={party}
              onChange={(e) => setParty(e.target.value.replace(/[^0-9]/g, ''))}
              aria-invalid={partyBad}
            />
          </label>
          <button
            type="button"
            className="fl-ctl fl-ctl--seal fl-tap"
            disabled={busy || partyBad}
            onClick={() => act(() => floorMe.seat(t.tableId, partyValue), 'Seated')}
          >
            Seat
          </button>
        </div>
      ) : confirmShort ? (
        <div className="fl-arrive" style={{ display: 'grid', gap: 8 }}>
          <p className="fl-note">
            They are leaving very soon after sitting down. Confirm they left, so it is kept as a
            short stay and not a missed visit.
          </p>
          <div className="fl-taps">
            <button type="button" className="fl-ctl fl-ctl--quiet fl-tap" onClick={() => setConfirmShort(false)}>
              They are still here
            </button>
            <button type="button" className="fl-ctl fl-ctl--seal fl-tap" disabled={busy} onClick={() => leave(true)}>
              Yes, they left
            </button>
          </div>
        </div>
      ) : foodUp ? (
        <FoodUpForm table={t} onDone={() => setFoodUp(false)} />
      ) : (
        <div className="fl-taps">
          <button
            type="button"
            className="fl-ctl fl-ctl--seal fl-tap"
            disabled={busy}
            onClick={() => act(() => floorMe.visit(t.seatingId!), 'Visited')}
          >
            Visit
          </button>
          {t.paid ? (
            <button
              type="button"
              className="fl-ctl fl-tap"
              disabled={busy}
              onClick={() => act(() => floorMe.undoPaid(t.seatingId!), 'Paid undone')}
            >
              Undo Paid
            </button>
          ) : (
            <button type="button" className="fl-ctl fl-tap" disabled={busy} onClick={paid}>
              Paid
            </button>
          )}
          <button type="button" className="fl-ctl fl-ctl--quiet fl-tap" disabled={busy} onClick={() => setFoodUp(true)}>
            Food up
          </button>
          <button type="button" className="fl-ctl fl-ctl--quiet fl-tap" disabled={busy} onClick={() => leave(false)}>
            Left
          </button>
        </div>
      )}
      {error && (
        <p className="fl-alarm" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

function ClockBar({ clock, setClock }: { clock: Clock; setClock: (c: Clock) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [cover, setCover] = useState('');
  const { members, isError: membersRefused } = useMembers(picking);

  const run = async (fn: () => Promise<unknown>, next: Clock, said: string, conflictMeans?: Clock) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setClock(next);
      setPicking(false);
      toast(said);
    } catch (e) {
      if (getErrorStatus(e) === 409 && conflictMeans) {
        setClock(conflictMeans);
        setError(getErrorMessage(e));
      } else setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Your shift" style={{ display: 'grid', gap: 8 }}>
      <div className="fl-row">
        {(clock === 'unknown' || clock === 'out') && (
          <button
            type="button"
            className="fl-ctl fl-ctl--seal fl-tap"
            disabled={busy}
            onClick={() => run(() => floorMe.clockIn(), 'in', 'Clocked in', 'in')}
          >
            Clock in
          </button>
        )}
        {clock === 'in' && (
          <button type="button" className="fl-ctl fl-tap" disabled={busy} onClick={() => setPicking((p) => !p)}>
            On break
          </button>
        )}
        {clock === 'break' && (
          <button
            type="button"
            className="fl-ctl fl-ctl--seal fl-tap"
            disabled={busy}
            onClick={() => run(() => floorMe.back(), 'in', 'Back from break', 'in')}
          >
            Back
          </button>
        )}
        {(clock === 'unknown' || clock === 'in') && (
          <button
            type="button"
            className="fl-ctl fl-ctl--quiet fl-tap"
            disabled={busy}
            onClick={() => run(() => floorMe.clockOut(), 'out', 'Clocked out', 'out')}
          >
            Clock out
          </button>
        )}
      </div>
      {clock === 'unknown' && (
        <p className="fl-quiet">This phone has not read your punch yet. Tap the one that is true.</p>
      )}
      {picking && clock === 'in' && (
        <div className="fl-panel fl-arrive" style={{ display: 'grid', gap: 8 }}>
          <label className="fl-field">
            Who covers your tables?
            <select className="fl-select" value={cover} onChange={(e) => setCover(e.target.value)}>
              <option value="">Nobody named</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          {membersRefused && <p className="fl-quiet">The house list could not be read; you can still go on break.</p>}
          <p className="fl-quiet">
            Your tables’ alerts go to the cover until you tap Back. Your break is not written to
            your hours; a manager records it on your shift.
          </p>
          <button
            type="button"
            className="fl-ctl fl-ctl--seal fl-tap"
            disabled={busy}
            onClick={() => run(() => floorMe.onBreak(cover || null), 'break', 'On break')}
          >
            Go on break
          </button>
        </div>
      )}
      {error && (
        <p className="fl-alarm" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export default function FloorMe() {
  useFloorManifest();
  const rid = useHouseId();
  const qc = useQueryClient();
  const [clock, setClock] = useState<Clock>('unknown');
  const [foodUps, setFoodUps] = useState<Array<{ key: number; tableId: string | null }>>([]);

  const tablesQ = useQuery({
    queryKey: floorKeys.mine(rid),
    queryFn: () => floorMe.tables(),
    enabled: rid !== null,
    refetchInterval: 60_000,
  });
  const notesQ = useQuery({
    queryKey: floorKeys.notes(rid),
    queryFn: () => floorMe.notes(),
    enabled: rid !== null && clock === 'in',
  });
  const outQ = useOutTonight();

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: floorKeys.mine(rid) });
  }, [qc, rid]);

  const mine = useMemo(() => new Set((tablesQ.data ?? []).map((t) => t.tableId)), [tablesQ.data]);
  useFloorLive({
    keys: [floorKeys.mine(rid), floorKeys.outTonight(rid)],
    onWord: (word, tableId) => {
      if (word === 'food_up' && tableId && mine.has(tableId)) {
        setFoodUps((f) => [...f, { key: Date.now(), tableId }]);
      }
    },
  });

  const labelOf = (id: string | null) => tablesQ.data?.find((t) => t.tableId === id)?.label ?? null;
  const zoneMissing = floorErrorCode(outQ.error) === 'HOUSE_ZONE_NOT_SET';

  return (
    <div className="fl-page mudavym">
      <main className="fl-me">
        <div className="fl-me__bar">
          <div>
            <Wordmark size={12} />
            <h1 className="fl-title" style={{ fontSize: 26 }}>
              Your floor
            </h1>
          </div>
        </div>

        <ClockBar clock={clock} setClock={setClock} />

        {foodUps.length > 0 && (
          <div style={{ display: 'grid', gap: 6, marginTop: 14 }} aria-live="polite">
            {foodUps.map((f) => (
              <div key={f.key} className="fl-banner fl-arrive">
                <span>
                  <strong>Food up</strong> · Table {labelOf(f.tableId) ?? '—'}
                </span>
                <button
                  type="button"
                  className="fl-ctl fl-ctl--sm"
                  onClick={() => setFoodUps((all) => all.filter((x) => x.key !== f.key))}
                >
                  Seen
                </button>
              </div>
            ))}
          </div>
        )}

        {clock === 'in' && (notesQ.data?.length ?? 0) > 0 && (
          <section className="fl-me__section" aria-label="Notes from your manager">
            <p className="fl-eyebrow" style={{ marginBottom: 8 }}>
              From your manager
            </p>
            <div className="fl-me__notes">
              {notesQ.data!.map((n) => (
                <p key={n.noteId} className="fl-me__note fl-arrive">
                  {n.body}
                </p>
              ))}
            </div>
          </section>
        )}

        <section className="fl-me__section" aria-label="Your tables">
          <p className="fl-eyebrow" style={{ marginBottom: 8 }}>
            Your tables
          </p>
          {tablesQ.isLoading ? (
            <p className="fl-quiet" role="status">
              Reading your tables…
            </p>
          ) : tablesQ.isError ? (
            <div role="alert" style={{ display: 'grid', gap: 8 }}>
              <p className="fl-alarm">Your tables could not be read: {getErrorMessage(tablesQ.error)}</p>
              <button type="button" className="fl-ctl" onClick={() => tablesQ.refetch()}>
                Try again
              </button>
            </div>
          ) : (tablesQ.data ?? []).length === 0 ? (
            <p className="fl-note">
              No table is yours yet. A manager assigns your section or tables from the floor board.
            </p>
          ) : (
            <div className="fl-me__tables">
              {tablesQ.data!.map((t) => (
                <TableCard key={t.tableId} t={t} refresh={refresh} />
              ))}
            </div>
          )}
        </section>

        <section className="fl-me__section" aria-label="Out tonight">
          <p className="fl-eyebrow" style={{ marginBottom: 8 }}>
            Out tonight
          </p>
          {outQ.isLoading ? (
            <p className="fl-quiet">Reading…</p>
          ) : zoneMissing ? (
            <p className="fl-quiet">The house has no time zone set, so tonight cannot be read yet.</p>
          ) : outQ.isError ? (
            <p className="fl-alarm">Out tonight could not be read: {getErrorMessage(outQ.error)}</p>
          ) : (outQ.data?.items.length ?? 0) === 0 ? (
            <p className="fl-quiet">Nothing is marked out tonight.</p>
          ) : (
            <ul className="fl-list">
              {outQ.data!.items.map((i) => (
                <li key={i.id} className="fl-item fl-item--static">
                  <span className="fl-item__name">{i.name ?? 'An item with no name'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
