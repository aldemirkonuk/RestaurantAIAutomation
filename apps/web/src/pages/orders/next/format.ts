/**
 * OrdersNext formatting — one rule above all others: an unknown renders as an
 * em dash, never as a zero. A zero is a claim; a dash is an admission.
 */

export const EM = '—';

/** A finite number or null. Guards against NaN and the API's occasional string. */
export function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/*
 * Every figure is in the currency its order states. `undefined` = the caller has
 * no reading at all, and keeps the old dollar form; `null` = the order was read
 * and names no currency, so the number stands alone rather than claiming one.
 */
const forms = new Map<string, Intl.NumberFormat>();
function form(currency: string | null | undefined, digits: number): Intl.NumberFormat {
  const key = `${currency}:${digits}`;
  let f = forms.get(key);
  if (!f) {
    const at = { minimumFractionDigits: digits, maximumFractionDigits: digits };
    if (currency === undefined) {
      f = new Intl.NumberFormat('en-US', { ...at, style: 'currency', currency: 'USD' });
    } else if (currency !== null && /^[A-Z]{3}$/.test(currency)) {
      f = new Intl.NumberFormat('en-US', { ...at, style: 'currency', currency, currencyDisplay: 'narrowSymbol' });
    } else {
      f = new Intl.NumberFormat('en-US', at);
    }
    forms.set(key, f);
  }
  return f;
}

export function fmtMoney(v: number | null | undefined, currency?: string | null): string {
  const n = num(v);
  if (n === null) return EM;
  return form(currency, currency !== undefined && Number.isInteger(n) ? 0 : 2).format(n);
}

/** Whole form for the month figure (₺12,480). Unknown stays a dash. */
export function fmtMoneyWhole(v: number | null | undefined, currency?: string | null): string {
  const n = num(v);
  return n === null ? EM : form(currency, 0).format(n);
}

export function fmtInt(v: number | null | undefined): string {
  const n = num(v);
  return n === null ? EM : String(Math.round(n));
}

const sameYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const otherYear = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return EM;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return EM;
  return d.getFullYear() === new Date().getFullYear() ? sameYear.format(d) : otherYear.format(d);
}

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** When a read landed: "17:58" today, "30 Sept, 17:58" on another day (ORD-W15). */
export function fmtReadTime(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return EM;
  return d.toDateString() === new Date().toDateString()
    ? clock.format(d)
    : `${fmtDate(d.toISOString())}, ${clock.format(d)}`;
}

/** m:ss for the auto-send countdown. Clamped at zero — time owed, not negative. */
export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/* Type stacks. Fraunces is not loaded app-wide; Georgia is the honest fallback
   (the OrdersNext stub set this precedent). Figures always sit in the mono. */
export const SERIF = '"Fraunces", Georgia, "Times New Roman", serif';
export const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
export const SANS = '"DM Sans", "Plus Jakarta Sans", system-ui, sans-serif';
