/**
 * CLOSE A MONTH (r112 invoices-r112-1, DD-r111-40; gateway #2804, SQL #2761).
 *
 * The first rows of the Verified lane. The owner closes the next month that
 * is over on the house clock; that month's cost of goods never moves again,
 * and a later correction lands in the first open month, which says so.
 *
 * - Staff never call: the block renders nothing and the read is not made.
 * - Managers read the months; the close row shows only when the gateway says
 *   `canClose`, which it says only to the owner. The gate is the server's word,
 *   never a role guess here.
 * - The close is a HoldToApprove hold of 700 ms: the fill is a transform
 *   (scaleX), and under reduced motion the hold becomes press-then-press, with
 *   nothing animated (ADR 0112). Not SwipeToConfirm: its track is 140 px tall
 *   and moves `bottom`, so it fits neither a 44 px row nor transform-only.
 * - When the month closes, the row's words swap in place. No tween, no fade,
 *   no exit animation: the closed month leaves on refetch.
 * - A 403 or 409 prints the gateway's own sentence.
 * - Money is the gateway's exact decimal string, printed as sent.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { HoldToApprove } from '../../../components/mudavym/HoldToApprove';
import { documentsApi } from '../../../services/api/documents';
import { MONO, SANS } from './rc2-format';

/** "2026-10" -> "October 2026", on no clock but the month's own name. */
export function monthWords(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const said = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

const ROW = { minHeight: 44, display: 'flex', alignItems: 'center', gap: 8 } as const;
const quiet = { fontSize: 12, color: 'var(--ink-3, #5C5347)', fontFamily: SANS, margin: 0 } as const;

export function ReceiptsCloseMonth() {
  const { activeRole, activeRestaurantId, user } = useAuth();
  const role = String(activeRole ?? user?.role ?? '').toLowerCase();
  const canRead = role === 'owner' || role === 'manager';
  const qc = useQueryClient();
  const key = ['receipts', 'cost-periods', activeRestaurantId ?? null];
  const q = useQuery({
    queryKey: key,
    queryFn: () => documentsApi.costPeriods(),
    enabled: canRead,
  });
  const [refusal, setRefusal] = useState<string | null>(null);
  const [closedNow, setClosedNow] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);

  if (!canRead) return null;

  // The slot is 44 px from the first paint, so the answer moves nothing.
  if (q.isLoading) {
    return (
      <div style={ROW} data-testid="close-month">
        <p style={quiet}>Reading the months…</p>
      </div>
    );
  }
  if (q.isError) {
    return (
      <div style={ROW} data-testid="close-month">
        <p role="alert" style={quiet}>The months could not be read: {said(q.error)}</p>
      </div>
    );
  }
  const d = q.data;
  if (!d) return null;
  if (d.timeZoneMissing) {
    return (
      <div style={ROW} data-testid="close-month">
        <p role="status" style={quiet}>{d.message}</p>
      </div>
    );
  }

  const next = d.canClose ? d.nextToClose : null;
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const close = async () => {
    if (!next) return;
    setRefusal(null);
    try {
      await documentsApi.closeMonth(next);
    } catch (e) {
      setRefusal(said(e));
      throw e; // the hold does not stamp a month that did not close
    }
    setClosedNow(next);
    void refresh();
  };

  const reopen = async (month: string) => {
    setRefusal(null);
    setReopening(true);
    try {
      await documentsApi.reopenMonth(month);
      setClosedNow(null);
      void refresh();
    } catch (e) {
      setRefusal(said(e));
    } finally {
      setReopening(false);
    }
  };

  return (
    <div data-testid="close-month" style={{ fontFamily: SANS, padding: '4px 8px' }}>
      {next && (
        <div style={ROW} data-testid="close-month-row">
          <HoldToApprove
            key={next}
            label={`Close ${monthWords(next)}`}
            approvedLabel={`${monthWords(next)} closed`}
            holdMs={700}
            copy={{
              armed: `Press again to close ${monthWords(next)}`,
              armedHint: 'Press again to close it. Esc cancels.',
              pending: `Closing ${monthWords(next)}…`,
              unconfirmed: `${monthWords(next)} was not closed.`,
            }}
            onApprove={close}
          />
        </div>
      )}
      {closedNow && closedNow !== next && (
        <p role="status" style={{ ...quiet, ...ROW }}>
          {monthWords(closedNow)} closed
        </p>
      )}
      {refusal && (
        <p role="alert" style={{ ...quiet, color: 'var(--ink-1, #211C16)', margin: '4px 0' }}>
          {refusal}
        </p>
      )}
      {d.canReopen && d.latestClosed && (
        <button
          type="button"
          onClick={() => void reopen(d.latestClosed as string)}
          disabled={reopening}
          style={{
            ...ROW,
            border: 'none',
            background: 'transparent',
            padding: 0,
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--seal-deep, #14515C)',
            cursor: reopening ? 'default' : 'pointer',
            transition: 'none',
          }}
        >
          Reopen {monthWords(d.latestClosed)}
        </button>
      )}
      {d.months.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }} aria-label="Cost of goods by month">
          {d.months.map((m) => (
            <li key={m.month} style={{ padding: '4px 0', borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
              <span style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
                {monthWords(m.month)} · {m.closed ? 'closed' : 'open'} · cost of goods{' '}
                <span style={{ fontFamily: MONO }}>{m.costOfGoods ?? 'not known'}</span>
              </span>
              {m.note && <span style={{ ...quiet, display: 'block', fontSize: 11.5 }}>{m.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
