/**
 * The desk's money, in the house's own currency (`GET /settings/currency`, the
 * read /menu, /settings and the cellar share). Never a sign nobody stated: a
 * house that has not said its currency, or whose answer could not be read, gets
 * the bare figure and one line on the page saying so (`unsignedNote`).
 *
 * Short figures scale to K and M because a calendar square holds about seven
 * characters; the exact amount is in the square's name and in the opened day.
 */

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { currencyMinorUnits } from '@/lib/currency';
import { houseNumberLocale } from '@/lib/house-number';
import { settingsApi } from '@/services/api/settings';
import { DASH } from './format';

/** `reading` until the house's currency has answered; no figure is drawn before. */
export type MoneyRead = 'reading' | 'stated' | 'not-stated' | 'unreadable';

export interface HouseMoney {
  read: MoneyRead;
  full: (v: number | null | undefined) => string;
  short: (v: number | null | undefined) => string;
}

function write(n: number, code: string | null, digits: number, tail = ''): string {
  const locale = houseNumberLocale(code);
  const opts = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  if (!code) return new Intl.NumberFormat(undefined, opts).format(n) + tail;
  try {
    const parts = new Intl.NumberFormat(locale, { ...opts, style: 'currency', currency: code }).formatToParts(n);
    let last = -1;
    parts.forEach((p, i) => {
      if (p.type === 'integer' || p.type === 'fraction') last = i;
    });
    return parts.map((p, i) => (i === last ? p.value + tail : p.value)).join('');
  } catch {
    return `${new Intl.NumberFormat(undefined, opts).format(n)}${tail} ${code}`;
  }
}

export function moneyIn(code: string | null, read: MoneyRead = code ? 'stated' : 'not-stated'): HouseMoney {
  const say = (v: number | null | undefined, how: (n: number) => string): string =>
    v == null || !Number.isFinite(v) ? DASH : read === 'reading' ? '…' : how(v);
  return {
    read,
    full: (v) => say(v, (n) => write(n, code, Number.isInteger(n) ? 0 : (currencyMinorUnits(code) ?? 2))),
    short: (v) =>
      say(v, (n) => {
        const abs = Math.abs(n);
        if (abs >= 1_000_000) return write(n / 1_000_000, code, 1, 'M');
        if (abs >= 1_000) return write(n / 1_000, code, 1, 'K');
        return write(n, code, 0);
      }),
  };
}

/** Why the amounts carry no sign, or null when they do. */
export function unsignedNote(read: MoneyRead): string | null {
  if (read === 'not-stated') return 'These amounts carry no sign: this house’s currency is not recorded.';
  if (read === 'unreadable') return 'These amounts carry no sign: the house’s currency couldn’t be read just now.';
  return null;
}

export function useHouseMoney(restaurantId: string | null): HouseMoney {
  const q = useQuery({
    queryKey: ['settings', 'currency', restaurantId],
    queryFn: () => settingsApi.houseCurrency(),
    enabled: Boolean(restaurantId),
    staleTime: 5 * 60_000,
  });
  const code = q.data?.readable ? (q.data.code ?? null) : null;
  const read: MoneyRead = code
    ? 'stated'
    : q.isError || q.data?.readable === false
      ? 'unreadable'
      : q.data
        ? 'not-stated'
        : 'reading';
  return useMemo(() => moneyIn(code, read), [code, read]);
}
