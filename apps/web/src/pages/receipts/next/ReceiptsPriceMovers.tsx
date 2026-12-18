/**
 * PRICE MOVERS (r112 invoices-r112-2, DD-r111-43; gateway #2794, exact impact #2833).
 *
 * The Verified lane says what price changes cost the house over the last 90
 * days: the five biggest increases and the five biggest decreases, one 44 px
 * row each (name, first price -> last price, signed impact). "See all" opens
 * the house sheet with every compared good, the totals per currency and tax
 * basis, and every line that could not be compared, each cause in words.
 *
 * - Staff never call: the block renders nothing and the read is not made.
 * - Money is the gateway's exact decimal string with its currency code,
 *   printed as sent: never parseFloat, never added here.
 * - A credit in another currency is not taken off a price (the gateway counts
 *   them in `creditsNotApplied`); the sheet says how many, under the totals.
 * - No count-up, no entrance, no exit animation: rows are text.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { Sheet } from '@/components/mudavym/Sheet';
import {
  documentsApi,
  type PriceMover,
  type PriceMoverCause,
} from '../../../services/api/documents';
import { MONO, SANS } from './rc2-format';

export const TOP = 5;
export const WINDOW_DAYS = 90;

export const CAUSE_WORDS: Record<PriceMoverCause, string> = {
  no_currency: 'the paper does not say what currency it is in',
  no_tax_basis: 'the paper does not say if its prices include tax',
  no_price: 'the line has no price per bottle',
  unit_differs: 'the line is sold in a different unit from the good’s other lines',
};

/** The last 90 days as YYYY-MM-DD on this device's calendar. */
export function lastDays(today: Date, days = WINDOW_DAYS): { from: string; to: string } {
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  return { from: iso(start), to: iso(today) };
}

/** "12.40" -> "+12.40", "-3.10" stays, zero has no sign. String work only. */
export function signed(s: string): string {
  if (s.startsWith('-')) return s;
  return /^0+(\.0+)?$/.test(s) ? s : `+${s}`;
}

const said = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));
const quiet = { fontSize: 12, color: 'var(--ink-4, #665D50)', fontFamily: SANS, margin: 0 } as const;
const heading = {
  fontFamily: MONO,
  fontSize: 9,
  letterSpacing: '0.12em',
  textTransform: 'uppercase',
  color: 'var(--ink-4, #665D50)',
  margin: '8px 0 2px',
} as const;

function MoverRow({ m }: { m: PriceMover }) {
  return (
    <li
      data-testid="mover-row"
      style={{ minHeight: 44, display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--paper-2, #EAE4D8)' }}
    >
      <span style={{ flex: 1, fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>{m.name}</span>
      <span style={{ fontFamily: MONO, fontSize: 11.5, color: 'var(--ink-4, #665D50)' }}>
        {m.first} → {m.last}
      </span>
      <span style={{ fontFamily: MONO, fontSize: 12, color: 'var(--ink-1, #211C16)' }}>
        {m.currency} {signed(m.impact)}
      </span>
    </li>
  );
}

export function ReceiptsPriceMovers({ today }: { today?: Date } = {}) {
  const { activeRole, activeRestaurantId, user } = useAuth();
  const role = String(activeRole ?? user?.role ?? '').toLowerCase();
  const canRead = role === 'owner' || role === 'manager';
  const { from, to } = lastDays(today ?? new Date());
  const q = useQuery({
    queryKey: ['receipts', 'price-movers', activeRestaurantId ?? null, from, to],
    queryFn: () => documentsApi.priceMovers(from, to),
    enabled: canRead,
  });
  const [seeAll, setSeeAll] = useState(false);

  if (!canRead) return null;
  if (q.isLoading) {
    return (
      <div data-testid="price-movers" style={{ minHeight: 44, display: 'flex', alignItems: 'center', padding: '0 8px' }}>
        <p style={quiet}>Reading what price changes cost…</p>
      </div>
    );
  }
  if (q.isError) {
    return (
      <div data-testid="price-movers" style={{ minHeight: 44, display: 'flex', alignItems: 'center', padding: '0 8px' }}>
        <p role="alert" style={quiet}>What price changes cost could not be read: {said(q.error)}</p>
      </div>
    );
  }
  const d = q.data;
  if (!d) return null;
  const up = d.increases.slice(0, TOP);
  const down = d.decreases.slice(0, TOP);

  return (
    <div data-testid="price-movers" style={{ fontFamily: SANS, padding: '4px 8px' }}>
      <p style={heading}>Price changes · last {WINDOW_DAYS} days</p>
      {up.length === 0 && down.length === 0 && (
        <p style={{ ...quiet, minHeight: 44, display: 'flex', alignItems: 'center' }}>
          No price moved enough to matter in the last {WINDOW_DAYS} days.
        </p>
      )}
      {up.length > 0 && (
        <ul aria-label="Biggest increases" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {up.map((m) => <MoverRow key={`${m.inventoryId}|${m.formatMl}|${m.currency}|${m.taxBasis}`} m={m} />)}
        </ul>
      )}
      {down.length > 0 && (
        <ul aria-label="Biggest decreases" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {down.map((m) => <MoverRow key={`${m.inventoryId}|${m.formatMl}|${m.currency}|${m.taxBasis}`} m={m} />)}
        </ul>
      )}
      <button
        type="button"
        onClick={() => setSeeAll(true)}
        style={{
          minHeight: 44,
          minWidth: 44,
          border: 'none',
          background: 'transparent',
          padding: '0 6px',
          fontSize: 12,
          fontWeight: 600,
          color: 'var(--seal-deep, #14515C)',
          cursor: 'pointer',
        }}
      >
        See all
      </button>
      {seeAll && (
        <Sheet
          open
          onClose={() => setSeeAll(false)}
          label={`What every price change cost the house from ${d.from} to ${d.to}. Reading only; closing changes nothing.`}
          eyebrow="Price changes"
          title={`${d.from} to ${d.to}`}
          closeLabel="Close"
        >
          <p style={heading}>Totals</p>
          <ul aria-label="Totals" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {d.totals.map((t) => (
              <li key={`${t.currency}|${t.taxBasis}`} style={{ fontSize: 12, padding: '4px 0' }}>
                {t.currency}, prices {t.taxBasis === 'inclusive' ? 'with' : 'before'} tax:{' '}
                <span style={{ fontFamily: MONO }}>{signed(t.impact)}</span>
              </li>
            ))}
          </ul>
          {(d.creditsNotApplied ?? 0) > 0 && (
            <p role="status" style={quiet} data-testid="credits-not-applied">
              {d.creditsNotApplied === 1
                ? '1 credit is in another money and is not taken off these prices.'
                : `${d.creditsNotApplied} credits are in another money and are not taken off these prices.`}
            </p>
          )}
          <p style={heading}>Every good compared</p>
          <ul aria-label="Every good compared" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {d.all.map((m) => <MoverRow key={`${m.inventoryId}|${m.formatMl}|${m.currency}|${m.taxBasis}`} m={m} />)}
          </ul>
          {d.hiddenUnderThreshold > 0 && (
            <p style={quiet}>
              {d.hiddenUnderThreshold} more moved by under a cent or 0.1%, so they are not listed.
            </p>
          )}
          {d.notCompared.length > 0 && (
            <>
              <p style={heading}>Not compared · {d.notCompared.length}</p>
              <ul aria-label="Not compared" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {d.notCompared.map((n) => (
                  <li key={n.lineId} style={{ fontSize: 12, padding: '4px 0' }}>
                    {n.goodName}: {CAUSE_WORDS[n.cause] ?? n.cause}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}
