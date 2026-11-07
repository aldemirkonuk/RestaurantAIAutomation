/**
 * The board between reads. The gateway computes each table's status at the
 * moment of the read (floor-core, E1); a minute later a Due-soon table may be
 * Overdue. Rather than re-read every minute, the board ages the gateway's own
 * `minutesSinceVisit` by the time elapsed since the read and asks floor-core's
 * `freshnessOf` again, with the house's own warn/late minutes — the same
 * function, so the board and the gateway cannot disagree on a boundary.
 *
 * A Paid table stays as the gateway said (Paid stops the clock, ADR 0353), and
 * an empty one stays Empty.
 */

import { freshnessOf, STATUS_LABEL, STATUS_RANK, type FreshnessStatus } from '@wineops/floor-core';
import type { Board, BoardTable } from '../../services/api/floor';

export interface LiveTable extends BoardTable {
  /** Minutes since the last visit (or the seating), aged to `now`. */
  sinceMin: number | null;
}

export function liveTables(board: Board | undefined, readAt: number, now: number): LiveTable[] {
  if (!board) return [];
  const elapsedMin = Math.max(0, (now - readAt) / 60000);
  return board.tables.map((t) => {
    if (!t.seatingId || t.minutesSinceVisit == null) return { ...t, sinceMin: null };
    const sinceMin = t.minutesSinceVisit + elapsedMin;
    if (t.paidAt) return { ...t, sinceMin };
    const status: FreshnessStatus = freshnessOf(sinceMin, board.warnAfterMin, board.lateAfterMin);
    return { ...t, sinceMin, status, statusLabel: STATUS_LABEL[status] };
  });
}

export function countByStatus(tables: LiveTable[]): Record<FreshnessStatus, number> {
  const c: Record<FreshnessStatus, number> = { late: 0, warn: 0, fresh: 0, idle: 0 };
  for (const t of tables) c[t.status] += 1;
  return c;
}

export type AlertKind = 'late' | 'warn' | 'unheld' | 'food_up';

export interface Alert {
  key: string;
  kind: AlertKind;
  tableId: string | null;
  label: string;
  /** What the alert says, in words. */
  says: string;
  at?: number;
}

/**
 * The alerts rail: tables Overdue, then Due soon, then seated tables nobody
 * holds (pick 5's "unassigned"), then Food up raised while the board is open.
 * A Food up's list is not a gateway read — no route lists open Food ups yet —
 * so it holds only what the socket said since the page opened, and says so.
 */
export function buildAlerts(tables: LiveTable[], foodUps: Array<{ at: number; tableId: string | null }>): Alert[] {
  const out: Alert[] = [];
  const seated = tables.filter((t) => t.seatingId && !t.paidAt);
  for (const t of [...seated].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status])) {
    if (t.status === 'late' || t.status === 'warn') {
      out.push({
        key: `${t.status}:${t.tableId}`,
        kind: t.status,
        tableId: t.tableId,
        label: t.label,
        says: t.status === 'late' ? 'Overdue for a visit' : 'Due a visit soon',
      });
    }
  }
  for (const t of tables) {
    if (t.seatingId && t.holders.length === 0) {
      out.push({ key: `unheld:${t.tableId}`, kind: 'unheld', tableId: t.tableId, label: t.label, says: 'Seated, and nobody holds it' });
    }
  }
  const labelOf = new Map(tables.map((t) => [t.tableId, t.label]));
  for (const f of [...foodUps].reverse()) {
    out.push({
      key: `food:${f.at}:${f.tableId}`,
      kind: 'food_up',
      tableId: f.tableId,
      label: (f.tableId && labelOf.get(f.tableId)) || '—',
      says: 'Food up',
      at: f.at,
    });
  }
  return out;
}

export const ALERT_STATUS: Record<AlertKind, FreshnessStatus> = {
  late: 'late',
  warn: 'warn',
  unheld: 'warn',
  food_up: 'fresh',
};
