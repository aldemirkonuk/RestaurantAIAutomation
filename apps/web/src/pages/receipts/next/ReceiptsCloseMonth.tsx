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
 * - Cost of goods counts a sale with no cost as 0 (the gateway reports how
 *   many as `salesUncosted`). A month with such sales says so beside its
 *   figure, under the close row before the hold, and on the closed line.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { HoldToApprove } from '../../../components/mudavym/HoldToApprove';
import { documentsApi, type CostPeriodMonth } from '../../../services/api/documents';
import { useReducedMotion } from '../../../lib/mudavym/motion';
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

/** "3 sales have no cost", for the sales the cost of goods counts at 0. */
export const uncostedWords = (n: number) => `${n} sale${n === 1 ? '' : 's'} ${n === 1 ? 'has' : 'have'} no cost`;

/** An open month with nothing in it: no cost, no sale without a cost, no correction, no note. */
export const isEmptyMonth = (m: CostPeriodMonth) =>
  !m.closed && m.costOfGoods === '0.00' && m.salesUncosted === 0 && m.adjustments === '0.00' && !m.note;

const MONTH_ENTER_MS = 160;
const MONTH_STAGGER_MS = 30;
const MONTH_STAGGER_CAP = 6;

const said = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

const ROW = { minHeight: 44, display: 'flex', alignItems: 'center', gap: 8 } as const;
const quiet = { fontSize: 12, color: 'var(--ink-4, #665D50)', fontFamily: SANS, margin: 0 } as const;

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
  const [closedNow, setClosedNow] = useState<{ month: string; uncosted: number } | null>(null);
  const [reopening, setReopening] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const reduced = useReducedMotion();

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
  const nextRow = next ? d.months.find((m) => m.month === next) : undefined;

  const close = async () => {
    if (!next) return;
    setRefusal(null);
    let done: Awaited<ReturnType<typeof documentsApi.closeMonth>>;
    try {
      done = await documentsApi.closeMonth(next);
    } catch (e) {
      setRefusal(said(e));
      throw e; // the hold does not stamp a month that did not close
    }
    setClosedNow({ month: next, uncosted: done?.salesUncosted ?? 0 });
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

  const emptyCount = d.months.filter(isEmptyMonth).length;
  let revealed = 0;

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
      {nextRow && nextRow.salesUncosted > 0 && (
        <p role="status" style={{ ...quiet, margin: '2px 0 4px' }} data-testid="close-month-uncosted">
          Cost of goods for {monthWords(nextRow.month)} counts {nextRow.salesUncosted} sale{nextRow.salesUncosted === 1 ? '' : 's'} with no cost at 0. Closing freezes that.
        </p>
      )}
      {closedNow && closedNow.month !== next && (
        <p role="status" style={{ ...quiet, ...ROW }}>
          {monthWords(closedNow.month)} closed
          {closedNow.uncosted > 0 ? ` · ${uncostedWords(closedNow.uncosted)}` : ''}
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
          {!showEmpty && emptyCount > 0 && (
            <li style={{ borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
              <button
                type="button"
                onClick={() => setShowEmpty(true)}
                style={{
                  ...ROW,
                  width: '100%',
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  fontSize: 12,
                  color: 'var(--ink-2, #4F473C)',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                {emptyCount} earlier month{emptyCount === 1 ? '' : 's'} with no cost of goods ·{' '}
                <span style={{ fontWeight: 600, color: 'var(--seal-deep, #14515C)' }}>Show</span>
              </button>
            </li>
          )}
          {showEmpty && <style>{`@keyframes rc-month-in { from { opacity: 0 } to { opacity: 1 } }`}</style>}
          {d.months.map((m) => {
            if (!showEmpty && isEmptyMonth(m)) return null;
            // Revealed rows fade in (opacity only), 30 ms apart, the first 6 only.
            const at = showEmpty && isEmptyMonth(m) ? revealed++ : -1;
            const animation =
              at >= 0 && at < MONTH_STAGGER_CAP && !reduced
                ? `rc-month-in ${MONTH_ENTER_MS}ms cubic-bezier(0.16, 1, 0.3, 1) ${at * MONTH_STAGGER_MS}ms both`
                : undefined;
            return (
            <li key={m.month} style={{ padding: '4px 0', borderTop: '1px solid var(--paper-2, #EAE4D8)', animation }}>
              <span style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
                {monthWords(m.month)} · {m.closed ? 'closed' : 'open'} · cost of goods{' '}
                <span style={{ fontFamily: MONO }}>{m.costOfGoods ?? 'not known'}</span>
                {m.salesUncosted > 0 && ` ${m.closed ? '' : 'so far '}· ${uncostedWords(m.salesUncosted)}`}
              </span>
              {m.note && <span style={{ ...quiet, display: 'block', fontSize: 11.5 }}>{m.note}</span>}
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
