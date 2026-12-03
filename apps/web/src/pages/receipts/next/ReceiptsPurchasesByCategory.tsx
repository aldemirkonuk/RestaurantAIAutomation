/**
 * PURCHASES BY CATEGORY (r111 invoices-7, the g4 web row; gateway #2661).
 *
 * One 44px row in the Verified header opens, in place, what the house bought
 * in a period: per category, with the papers' charges spread in, deposits kept
 * out of cost, and the line nets per printed VAT rate. Each money is its own
 * block and is never added to another. The row is shown only on the gateway's
 * own money-role answer (the CSV link's `allowed`), so staff get no row; a
 * refusal or a missing period is said in the gateway's words.
 *
 * The total shown is the papers' total from the gateway. The rows are added
 * here too, and if they do not come to that total the page says so instead of
 * printing a total the rows do not make. Text swaps only, no motion (ADR 0112).
 */
import { useState } from 'react';
import { documentsApi, type CurrencyPurchases, type PurchasesByCategory } from '../../../services/api/documents';
import { serverMessage } from './rc2-format';

const LINK = {
  minHeight: 44,
  minWidth: 44,
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 12,
  fontWeight: 600,
  border: 'none',
  background: 'transparent',
  color: 'var(--seal-deep, #14515C)',
  textDecoration: 'underline',
  cursor: 'pointer',
} as const;

/** Integer cents as "1234.56", never through a float sum. */
export function cents(c: number): string {
  const sign = c < 0 ? '-' : '';
  const a = Math.abs(Math.trunc(c));
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}
/** This calendar month so far, in this device's dates. */
export function monthSoFar(now = new Date()): { from: string; to: string } {
  const y = now.getFullYear();
  const m = pad(now.getMonth() + 1);
  return { from: `${y}-${m}-01`, to: `${y}-${m}-${pad(now.getDate())}` };
}

/** Σ classes + deposits, in cents: what the rows printed add up to. */
export function rowsSum(c: CurrencyPurchases): number {
  return Object.values(c.classes).reduce((n, v) => n + v, 0) + c.deposits;
}

function MoneyBlock({ c }: { c: CurrencyPurchases }) {
  const rows = Object.entries(c.classes).filter(([, v]) => v !== 0);
  const sum = rowsSum(c);
  const ties = sum === c.total;
  const vat = c.vat.filter((v) => v.net !== 0);
  return (
    <div data-testid={`purchases-${c.currency}`} style={{ padding: '8px 0', borderTop: '1px solid var(--paper-2, #EAE4D8)' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2, #4F473C)' }}>
        In {c.currency}, from {c.papers} checked {c.papers === 1 ? 'paper' : 'papers'}
      </div>
      <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
        <tbody>
          {rows.length === 0 && c.deposits === 0 && (
            <tr>
              <td colSpan={2}>Nothing was bought in this money in this period.</td>
            </tr>
          )}
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td>{k}</td>
              <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{cents(v)}</td>
            </tr>
          ))}
          {c.deposits !== 0 && (
            <tr>
              <td>Deposits (not cost)</td>
              <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{cents(c.deposits)}</td>
            </tr>
          )}
          <tr style={{ fontWeight: 600 }}>
            <td>Total</td>
            <td data-testid={`purchases-total-${c.currency}`} style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
              {ties ? cents(c.total) : '—'}
            </td>
          </tr>
        </tbody>
      </table>
      {!ties && (
        <p role="alert" style={{ fontSize: 11.5, margin: '4px 0 0' }}>
          The rows come to {cents(sum)} but the papers total {cents(c.total)}, so no total is claimed.
        </p>
      )}
      {vat.length > 0 && (
        <p style={{ fontSize: 11.5, color: 'var(--ink-3, #7C7365)', margin: '4px 0 0' }}>
          Line nets by VAT rate: {vat.map((v) => `${v.rate === 'rate not printed' ? 'rate not printed' : `${v.rate}%`} ${cents(v.net)}`).join(' · ')}.
          {c.taxPrinted !== 0 && ` Tax printed on the papers: ${cents(c.taxPrinted)}.`}
        </p>
      )}
    </div>
  );
}

export function PurchasesByCategoryRow({ allowed }: { allowed: boolean }) {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState(monthSoFar);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<PurchasesByCategory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  if (!allowed) return null;

  // The same verified CSV, one row per line (?lines=1, #2662). It holds every
  // verified line of the house, with no period, so it is named for that: it
  // ties to the panel's Total only when the panel covers every dated paper.
  const linesCsv = async () => {
    setCsvBusy(true);
    setError(null);
    try {
      const body = await documentsApi.verifiedCsv({ lines: true });
      const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'verified-lines.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(serverMessage(e, 'The file could not be made, so nothing was downloaded.'));
    } finally {
      setCsvBusy(false);
    }
  };

  const read = async (p = period) => {
    setBusy(true);
    setError(null);
    setData(null);
    try {
      setData(await documentsApi.purchasesByCategory(p.from, p.to));
    } catch (e) {
      setError(serverMessage(e, 'What the house bought could not be read, so nothing is shown.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        data-testid="purchases-by-category"
        style={LINK}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && !data && !busy) void read();
        }}
      >
        By category
      </button>
      {open && (
        <div style={{ flexBasis: '100%' }} data-testid="purchases-panel">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void read();
            }}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: 12 }}
          >
            <label>
              From{' '}
              <input type="date" aria-label="From" value={period.from} onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))} style={{ minHeight: 44 }} />
            </label>
            <label>
              To{' '}
              <input type="date" aria-label="To" value={period.to} onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))} style={{ minHeight: 44 }} />
            </label>
            <button type="submit" disabled={busy} style={LINK}>
              {busy ? 'Reading' : 'Show'}
            </button>
          </form>
          {error && (
            <p role="alert" data-testid="purchases-error" style={{ fontSize: 11.5, margin: '4px 0' }}>
              {error}
            </p>
          )}
          {data && data.currencies.length === 0 && (
            <p style={{ fontSize: 12 }}>No checked paper in this period.</p>
          )}
          {data?.currencies.map((c) => <MoneyBlock key={c.currency} c={c} />)}
          {data && data.papersWithoutCurrency > 0 && (
            <p style={{ fontSize: 11.5, color: 'var(--ink-3, #7C7365)' }}>
              {data.papersWithoutCurrency} checked {data.papersWithoutCurrency === 1 ? 'paper states' : 'papers state'} no money, so{' '}
              {data.papersWithoutCurrency === 1 ? 'it is' : 'they are'} added to none of these.
            </p>
          )}
          {data && !!data.papersWithoutDate && data.papersWithoutDate > 0 && (
            <p data-testid="purchases-undated" style={{ fontSize: 11.5, color: 'var(--ink-3, #7C7365)' }}>
              {data.papersWithoutDate} checked {data.papersWithoutDate === 1 ? 'paper has' : 'papers have'} no date, so{' '}
              {data.papersWithoutDate === 1 ? 'it is' : 'they are'} in no period.
            </p>
          )}
          {data && (
            <button type="button" style={LINK} disabled={csvBusy} aria-label="Export all verified lines, every period (CSV)" onClick={() => void linesCsv()}>
              {csvBusy ? 'Making the file' : 'All verified lines (CSV)'}
            </button>
          )}
          {data && data.currencies.length > 1 && (
            <p style={{ fontSize: 11.5, color: 'var(--ink-3, #7C7365)' }}>Each money is its own total; they are never added together.</p>
          )}
        </div>
      )}
    </>
  );
}
