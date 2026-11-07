/**
 * The floor's words and figures, one place (ADR 0345, 0346, 0051).
 *
 * - No figure is "—" (ADR 0051), never 0 and never 100 (ADR 0346 D4 a).
 * - Every figure prints with its unit and its count (ADR 0346 D6).
 * - Durations use floor-core's own `durationText`, so the board and the
 *   gateway's CSV say a duration the same way.
 * - Nothing here is used by /floor/me: the phone prints no figure.
 */

import { durationText, STATUS_LABEL, type FreshnessStatus } from '@wineops/floor-core';
import type { TimelineRow, WaiterFigures } from '../../services/api/floor';

export const EM = '—';

export const STATUS_ORDER: FreshnessStatus[] = ['late', 'warn', 'fresh', 'idle'];

export function statusWord(s: FreshnessStatus): string {
  return STATUS_LABEL[s];
}

/** Minutes (possibly fractional) as floor-core prints them; null → "—". */
export function minutesText(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return EM;
  return durationText(Math.floor(min));
}

/** A clock time in the reader's locale; null or unparseable → "—". */
export function clockText(iso: string | null | undefined): string {
  if (!iso) return EM;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return EM;
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "82 of 100, over 14 visit gaps" — or "—" with no evidence (D4 a). */
export function scoreText(w: Pick<WaiterFigures, 'score' | 'gaps'>): string {
  if (w.score == null) return EM;
  return `${Math.round(w.score)} of 100, over ${plural(w.gaps, 'visit gap')}`;
}

export function onTimeText(w: Pick<WaiterFigures, 'onTimePct' | 'gaps'>): string {
  if (w.onTimePct == null) return EM;
  return `${Math.round(w.onTimePct)}% of ${plural(w.gaps, 'visit gap')}`;
}

export function liveText(pct: number | null | undefined): string {
  if (pct == null) return EM;
  return `${Math.round(pct)}% of seated tables`;
}

export function nameOr(name: string | null | undefined, fallback = 'Unnamed member'): string {
  return name && name.trim() ? name : fallback;
}

/* ── the seating timeline (pick 2) ─────────────────────────────────────── */

function msBetween(a: string | null | undefined, b: string | null | undefined): number | null {
  if (!a || !b) return null;
  const x = Date.parse(a);
  const y = Date.parse(b);
  if (!Number.isFinite(x) || !Number.isFinite(y) || y < x) return null;
  return y - x;
}

export interface TurnPhases {
  /** Seated → first visit. */
  greetMin: number | null;
  /** Seated → Paid. */
  payMin: number | null;
  /** Paid → left. */
  leaveMin: number | null;
}

/**
 * The three phases of one turn. A phase whose two ends were not both
 * recorded is unknown — null, printed "—", never 0 (pick 2: "Unknown phases
 * show a dash, never a zero").
 */
export function turnPhases(row: TimelineRow): TurnPhases {
  const first = row.visits.length > 0 ? row.visits[0].at : null;
  const toMin = (ms: number | null) => (ms == null ? null : ms / 60000);
  return {
    greetMin: toMin(msBetween(row.seatedAt, first)),
    payMin: toMin(msBetween(row.seatedAt, row.paidAt)),
    leaveMin: toMin(msBetween(row.paidAt, row.leftAt)),
  };
}

/** Today's date in the reader's calendar, YYYY-MM-DD. */
export function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Save a Blob the gateway answered as a file. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
