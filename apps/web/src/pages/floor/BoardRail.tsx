/**
 * The board's rail: Alerts, Team, Tonight.
 *
 * Team is the per-waiter figures (ADR 0346), owners and managers only:
 * - SORTED, NEVER RANKED (D5, the founder's "No, sort only"): floor-core's
 *   `sortByScore` orders the rows, and no "#1", medal, place number or
 *   "bottom" is printed or derived from the position.
 * - The band is the gateway's word: "Visits on time", "Some late",
 *   "Many late". No evidence prints "—", never 100 (D4 a).
 * - Every figure carries its unit and count (D6), and the list says what
 *   stands behind it (D7).
 */

import { useState } from 'react';
import { sortByScore, type ScoreBand } from '@wineops/floor-core';
import { getErrorMessage } from '../../services/api/client';
import { floorErrorCode, floorManager, type Board, type OutTonight, type WaiterFigures } from '../../services/api/floor';
import { ALERT_STATUS, type Alert } from './board-model';
import { EM, clockText, liveText, nameOr, onTimeText, scoreText } from './floor-format';

export type RailTab = 'alerts' | 'team' | 'tonight';

const BAND_STATUS: Record<ScoreBand, string> = {
  on_time: 'fl-st-fresh',
  some_late: 'fl-st-warn',
  many_late: 'fl-st-late',
};

export function bandClass(band: ScoreBand | null): string {
  return band ? BAND_STATUS[band] : 'fl-st-idle';
}

export function TeamList({
  waiters,
  onOpen,
}: {
  waiters: WaiterFigures[];
  onOpen: (userId: string) => void;
}) {
  const rows = sortByScore(waiters.map((w) => ({ ...w, id: w.userId })));
  if (rows.length === 0) {
    return <p className="fl-quiet">No waiter has a seated table or a visit in today’s window yet.</p>;
  }
  return (
    <>
      <ul className="fl-list" aria-label="Waiters, sorted by score">
        {rows.map((w) => (
          <li key={w.userId}>
            <button type="button" className={`fl-item ${bandClass(w.band)}`} onClick={() => onOpen(w.userId)}>
              <span className="fl-item__top">
                <span className="fl-item__name">{nameOr(w.name)}</span>
                <span className={`fl-band ${bandClass(w.band)}`}>{w.bandLabel ?? EM}</span>
              </span>
              <span className="fl-item__fig">Score {scoreText(w)}</span>
              <span className="fl-item__fig">On time {onTimeText(w)}</span>
              <span className="fl-item__fig">Now {liveText(w.liveOnTimePct)}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="fl-quiet" style={{ marginTop: 8 }}>
        Sorted by score; the order is not a ranking. Self-reported taps; no till check at this house.
      </p>
    </>
  );
}

function Alerts({ alerts, onOpen }: { alerts: Alert[]; onOpen: (tableId: string) => void }) {
  if (alerts.length === 0) return <p className="fl-quiet">Nothing needs anyone right now.</p>;
  return (
    <ul className="fl-list" aria-label="Alerts">
      {alerts.map((a) => (
        <li key={a.key} className="fl-arrive">
          <button
            type="button"
            className={`fl-item fl-st-${ALERT_STATUS[a.kind]}`}
            onClick={() => a.tableId && onOpen(a.tableId)}
            disabled={!a.tableId}
          >
            <span className="fl-item__top">
              <span className="fl-item__name">Table {a.label}</span>
              {a.at ? <span className="fl-item__fig">{clockText(new Date(a.at).toISOString())}</span> : null}
            </span>
            <span className="fl-quiet">{a.says}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Tonight({
  out,
  outError,
  outLoading,
  onChanged,
}: {
  out: OutTonight | undefined;
  outError: unknown;
  outLoading: boolean;
  onChanged: () => void;
}) {
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged();
      return true;
    } catch (e) {
      setError(getErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (floorErrorCode(outError) === 'HOUSE_ZONE_NOT_SET') {
    return <p className="fl-note">Tonight is the house’s day, and the house has no time zone. Set it in Settings › Time zone.</p>;
  }
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <p className="fl-quiet">What waiters must not sell tonight. They see this list on their phones, with no figures.</p>
      <form
        className="fl-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (label.trim() && (await run(() => floorManager.markOut(label.trim())))) setLabel('');
        }}
      >
        <input
          className="fl-input"
          style={{ flex: '1 1 140px' }}
          aria-label="Item out tonight"
          placeholder="Sea bass"
          value={label}
          maxLength={120}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button type="submit" className="fl-ctl" disabled={busy || !label.trim()}>
          Mark out
        </button>
      </form>
      {error && <p className="fl-alarm">{error}</p>}
      {outLoading ? (
        <p className="fl-quiet">Reading…</p>
      ) : outError ? (
        <p className="fl-alarm">Out tonight could not be read: {getErrorMessage(outError)}</p>
      ) : (out?.items.length ?? 0) === 0 ? (
        <p className="fl-quiet">Nothing is marked out tonight.</p>
      ) : (
        <ul className="fl-list">
          {out!.items.map((i) => (
            <li key={i.id} className="fl-item fl-item--static">
              <span className="fl-item__top">
                <span className="fl-item__name">{i.name ?? 'An item with no name'}</span>
                <button type="button" className="fl-ctl fl-ctl--sm" disabled={busy} onClick={() => run(() => floorManager.markBack(i.id))}>
                  Back
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BoardRail({
  tab,
  setTab,
  board,
  alerts,
  out,
  outError,
  outLoading,
  onOpenTable,
  onOpenWaiter,
  onOutChanged,
}: {
  tab: RailTab;
  setTab: (t: RailTab) => void;
  board: Board | undefined;
  alerts: Alert[];
  out: OutTonight | undefined;
  outError: unknown;
  outLoading: boolean;
  onOpenTable: (id: string) => void;
  onOpenWaiter: (id: string) => void;
  onOutChanged: () => void;
}) {
  const high = alerts.filter((a) => a.kind === 'late').length;
  return (
    <aside className="fl-panel" aria-label="Alerts, team and tonight">
      <div className="fl-tabs fl-seg" role="tablist">
        <button type="button" role="tab" className="fl-ctl fl-ctl--sm" aria-pressed={tab === 'alerts'} aria-selected={tab === 'alerts'} onClick={() => setTab('alerts')}>
          Alerts{high > 0 ? ` · ${high} overdue` : ''}
        </button>
        <button type="button" role="tab" className="fl-ctl fl-ctl--sm" aria-pressed={tab === 'team'} aria-selected={tab === 'team'} onClick={() => setTab('team')}>
          Team
        </button>
        <button type="button" role="tab" className="fl-ctl fl-ctl--sm" aria-pressed={tab === 'tonight'} aria-selected={tab === 'tonight'} onClick={() => setTab('tonight')}>
          Tonight
        </button>
      </div>
      {tab === 'alerts' && (
        <>
          <Alerts alerts={alerts} onOpen={onOpenTable} />
          <p className="fl-quiet" style={{ marginTop: 8 }}>
            Food up shows what was raised while this board was open; no list of open Food ups is kept yet.
          </p>
        </>
      )}
      {tab === 'team' && <TeamList waiters={board?.waiters ?? []} onOpen={onOpenWaiter} />}
      {tab === 'tonight' && <Tonight out={out} outError={outError} outLoading={outLoading} onChanged={onOutChanged} />}
    </aside>
  );
}
