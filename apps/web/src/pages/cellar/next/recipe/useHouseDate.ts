/**
 * A date written in the house's form, as its money and shares are: "7 Kas 2026"
 * in a lira house, "7 Nov 2026" in a British one. The locale is the one the
 * house's currency names (`houseNumberLocale`, lib/house-number.ts), never the
 * reader's browser, so two people looking at one house read one date. While the
 * currency is read, or when it could not be, it falls back to the reader's own
 * form: a date carries no sign, so nothing is guessed.
 *
 * The DAY is the house's too: a version saved at 22:30 UTC is the 25th in an
 * Istanbul house and the 24th on a laptop in New York, so the date is cut in the
 * house's own zone (`GET /settings/time-zone`). Until that is read, when the
 * house has stated none, or when it cannot be resolved, the day is the reader's
 * own, as the form is.
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { settingsApi } from '../../../../services/api/settings';
import { houseNumberLocale } from '../../../../lib/house-number';

/** Writes an ISO timestamp as "7 Nov 2026" (with `withTime`, the hour and minute too); null when it is not a date. */
export type SayDate = (iso: string | null | undefined, withTime?: boolean) => string | null;

/**
 * "en-Latn-GB" is read by some runtimes as plain "en" and written "Nov 7, 2026"; the date wants language and
 * region only ("en-GB": "7 Nov 2026"). Numbers do not mind the script, dates do.
 */
function dateLocale(tag: string | undefined): string | undefined {
  if (!tag) return undefined;
  try {
    const l = new Intl.Locale(tag);
    return l.region ? `${l.language}-${l.region}` : l.language;
  } catch {
    return undefined;
  }
}

/** The zone the house states for itself, or undefined while it is read, when none is stated, or when it could not be read. */
export function useHouseZone(): string | undefined {
  const { activeRestaurantId } = useAuth();
  const z = useQuery({
    queryKey: ['settings', 'time-zone', activeRestaurantId ?? null],
    enabled: Boolean(activeRestaurantId),
    queryFn: () => settingsApi.houseTimeZone(),
    staleTime: 5 * 60_000,
    refetchOnMount: true,
  });
  return z.data?.readable && z.data.zone ? z.data.zone : undefined;
}

/**
 * The house's zone and date locale, undefined while unread or when none is stated (then the reader's own). `zoneState` says
 * which: 'reading' while the zone is being read, 'unread' when the read failed or the row could not be read, else 'read'
 * (a house that states no zone is read, and takes the reader's own day, as above). A caller that prints a day on paper
 * waits out 'reading' and never lets the reader's zone stand in for the house's after 'unread'.
 */
export function useHouseDateForm(): { timeZone: string | undefined; locale: string | undefined; zoneState: 'reading' | 'read' | 'unread' } {
  const { activeRestaurantId } = useAuth();
  const q = useQuery({
    queryKey: ['settings', 'currency', activeRestaurantId ?? null],
    enabled: Boolean(activeRestaurantId),
    queryFn: () => settingsApi.houseCurrency(),
    staleTime: 5 * 60_000,
    refetchOnMount: true,
  });
  const z = useQuery({
    queryKey: ['settings', 'time-zone', activeRestaurantId ?? null],
    enabled: Boolean(activeRestaurantId),
    queryFn: () => settingsApi.houseTimeZone(),
    staleTime: 5 * 60_000,
    refetchOnMount: true,
  });
  const timeZone = z.data?.readable && z.data.zone ? z.data.zone : undefined;
  const locale = dateLocale(houseNumberLocale(q.data?.readable ? q.data.code : null));
  const zoneState = z.isLoading ? 'reading' : z.isError || z.data?.readable === false ? 'unread' : 'read';
  return { timeZone, locale, zoneState };
}

export function useHouseDate(): SayDate {
  const { timeZone, locale } = useHouseDateForm();
  return (iso, withTime) => {
    const made = new Date(iso ?? '');
    if (!Number.isFinite(made.getTime())) return null;
    const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
    if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
    // A zone this runtime cannot resolve throws a RangeError: say the day in the reader's zone, never nothing.
    // toLocaleString, not toLocaleDateString, so `withTime` (#2587) prints the hour in the house's zone (#2468).
    for (const [loc, zone] of [[locale, timeZone], [locale, undefined], [undefined, undefined]] as const) {
      try {
        return made.toLocaleString(loc, zone ? { ...opts, timeZone: zone } : opts);
      } catch {
        /* try the next, plainer form */
      }
    }
    return null;
  };
}
