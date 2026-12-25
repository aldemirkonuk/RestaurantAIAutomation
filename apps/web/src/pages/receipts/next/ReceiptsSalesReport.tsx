/**
 * A TILL REPORT (r114 invoices-r114-5; gateway r113-7, #3025/#3026). A paper
 * read as the till's Z or PLU report shows the day, its lines as read and the
 * total it prints, and one action: "Bring this day in", which POSTs
 * `/pos-hub/import/:rid/day-report/:docId` with no body. The server reads its
 * own stored reading and decides; nothing the page holds is sent.
 *
 * The button is enabled only by the same tie-out the server runs first,
 * |Σ net − printed total| ≤ 0.01 × (lines + 1), so a report the server would
 * hold is not offered. That is all that is computed here. The answer is said
 * verbatim: the server's `said` (plus the rows of 0, as the day import row says
 * them), or its refusal message.
 *
 * Owners and managers only, as the route is. Fixed 44 px rows; the status line
 * is a text swap in space it already holds. No motion under any setting
 * (ADR 0112, MOTIONS.md).
 */
import { ActButton } from '../../../components/mudavym/ActButton';
import { useState } from 'react';
import { apiClient } from '../../../services/api/client';
import { EM, fmtDate, serverMessage } from './rc2-format';

export interface TillReport {
  reportDate: string | null;
  lines: Array<{ name: string | null; qty: number | null; net: number | null }>;
  printedTotal: number | null;
}

const numOrNull = (x: unknown): x is number | null => x === null || (typeof x === 'number' && Number.isFinite(x));

/** `extracted.salesReport` as the extractor stored it, or null when it is not that shape. Nothing is coerced. */
export function readTillReport(extracted: unknown): TillReport | null {
  const v = (extracted as { salesReport?: unknown } | null | undefined)?.salesReport;
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!(o.reportDate === null || typeof o.reportDate === 'string') || !numOrNull(o.printedTotal) || !Array.isArray(o.lines)) return null;
  const lines: TillReport['lines'] = [];
  for (const raw of o.lines) {
    const l = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!l || !(l.name === null || typeof l.name === 'string') || !numOrNull(l.qty) || !numOrNull(l.net)) return null;
    lines.push({ name: l.name as string | null, qty: l.qty as number | null, net: l.net as number | null });
  }
  return { reportDate: o.reportDate as string | null, lines, printedTotal: o.printedTotal as number | null };
}

/** The server's first check, in cents: a day, lines, every amount read, and the sum within a cent a line plus one. */
export function tillReportTies(r: TillReport): boolean {
  if (!r.reportDate || r.lines.length === 0 || r.printedTotal === null) return false;
  if (r.lines.some((l) => l.net === null)) return false;
  const sum = r.lines.reduce((a, l) => a + Math.round((l.net as number) * 100), 0);
  return Math.abs(sum - Math.round(r.printedTotal * 100)) <= r.lines.length + 1;
}

/** What `POST /pos-hub/import/:rid/day-report/:docId` answers when it took the day. */
interface DayAnswer {
  said: string;
  zeroRows?: number;
}

const ROW = { minHeight: 44, display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--paper-2, #EAE4D8)', fontSize: 14 } as const;
const TEXT = { fontSize: 14, lineHeight: 1.55, color: 'var(--ink-2, #4F473C)', margin: '8px 0 0' } as const;
/** Room for the day, a few lines, the total and the button, held while the reading arrives. */
const PENDING_HEIGHT = 220;
const cell = (n: number | null, digits: number) => (n === null ? '' : n.toFixed(digits));

export function ReceiptsSalesReport({
  docId,
  extracted,
  restaurantId,
  ready = true,
  failed = false,
}: {
  docId: string;
  extracted: unknown;
  restaurantId: string | null;
  /** The paper's own reading has arrived; before it, the list row holds no report and absence is not a fact. */
  ready?: boolean;
  /** The read failed: said as a failed read, never as a paper with no report. */
  failed?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState('');
  const r = readTillReport(extracted);
  if (!ready && failed)
    return <p style={{ ...TEXT, marginTop: 0, minHeight: PENDING_HEIGHT }}>This paper's till report could not be read, so nothing can be brought in. Close it and open it again to retry.</p>;
  // A pending read states nothing: a fixed-height blank, no words of absence.
  if (!ready) return <div data-testid="till-report-pending" aria-busy="true" style={{ minHeight: PENDING_HEIGHT }} />;
  if (!r) return <p style={{ ...TEXT, marginTop: 0 }}>This paper holds no till report as read, so there is nothing to bring in.</p>;
  const ties = tillReportTies(r);

  const bring = async () => {
    if (!restaurantId) return;
    setBusy(true);
    setLine('Bringing this day in…');
    try {
      const { data } = await apiClient.post<DayAnswer>(
        `/pos-hub/import/${encodeURIComponent(restaurantId)}/day-report/${encodeURIComponent(docId)}`,
      );
      const z = data.zeroRows ?? 0;
      setLine(`${data.said}${z > 0 ? ` · ${z} ${z === 1 ? 'row' : 'rows'} with a count of 0 left out` : ''}`);
    } catch (e) {
      setLine(serverMessage(e, 'This day could not be brought in.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="till-report">
      <p style={{ ...ROW, borderTop: 'none', margin: 0 }}>Day {r.reportDate ? fmtDate(r.reportDate) : EM}</p>
      <table aria-label="Lines on the till report" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          <tr style={{ textAlign: 'left', color: 'var(--ink-4, #665D50)' }}>
            <th style={{ fontWeight: 500 }}>Item</th>
            <th style={{ fontWeight: 500, textAlign: 'right' }}>Count</th>
            <th style={{ fontWeight: 500, textAlign: 'right' }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l, i) => (
            <tr key={i} style={{ height: 44, borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
              <td>{l.name ?? ''}</td>
              <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{l.qty === null ? '' : String(l.qty)}</td>
              <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{cell(l.net, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={ROW}>
        <span style={{ flex: 1 }}>Printed total</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{cell(r.printedTotal, 2)}</span>
      </p>
      <p style={TEXT}>
        {ties
          ? 'The lines tie to the printed total. Bringing the day in draws stock like a till check.'
          : 'The lines do not tie to the printed total as read, so this day cannot be brought in. Photograph the report again.'}
      </p>
      <ActButton className="bk-link"
        tone="none"
        state={busy ? 'busy' : 'idle'}
        doneLabel=""
        disabled={!ties || !restaurantId}
        onClick={() => void bring()}
        style={{ marginTop: 8 }}
      >
        Bring this day in
      </ActButton>
      <p aria-live="polite" data-testid="till-report-status" style={{ ...TEXT, minHeight: '1.55em' }}>
        {line}
      </p>
    </div>
  );
}
