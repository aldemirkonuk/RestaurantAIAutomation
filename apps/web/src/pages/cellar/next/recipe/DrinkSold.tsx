/**
 * 'Sold (30 days)' on a drink's sheet (r112 inventory g2): the figure, its
 * sentence and the 30 house days behind it, read from the till by
 * GET .../cocktails/:id/sold (recipe_sales_by_day). Quantities only, so
 * every role that reads the sheet sees it.
 *
 * Unknown is a word, never 0: a dish (its sales are not read from the till
 * yet), a failed read and a read still on its way each say so with no
 * figure. A drink read with no sale is 0, because the till was read.
 *
 * Not counted (r114 drinks g5): ingest stamps a till line with a drink only
 * through a till button that names it. With no such button and no sale,
 * gift or unreadable line in the window, the till cannot say how many were
 * sold, so the figure is 'Not counted' with the reason, never '0 a day', and
 * no days are drawn. A window that holds sales from a button removed since
 * keeps its figures and says the drink has no button now.
 *
 * The days reuse the Usage card's 56 px box (#2757 .iv-ldays): 44 px of
 * bars (sold), a 2 px gap, a 10 px strip (given), drawn from the first frame
 * so nothing shifts. One 200 ms container entrance with `backwards` fill (the
 * animation is released at its end), no per-bar stagger, and under reduced
 * motion nothing moves or fades (ADR 0112).
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { settingsApi } from '../../../../services/api/settings';
import { dishesApi, type RecipeSold } from '../../../../services/api/recipes';
import { formatHouseNumber } from '../../../../lib/house-number';

export const DISH_SALES_NOT_READ = 'A dish’s sales are not read from the till yet.';
export const SOLD_UNREAD_WORDS = 'The till’s sales could not be read';
export const NO_TILL_BUTTON =
  'No till button names this drink, so the till cannot say how many were sold. The till’s own lines by name are under What the rest of this house’s books say.';
export const NO_TILL_BUTTON_NOW = 'No till button names this drink now, so sales from here on are not counted.';

export type SoldState =
  | { status: 'dish' }
  | { status: 'reading' }
  | { status: 'unread'; reason: string }
  | { status: 'notCounted' }
  | { status: 'read'; data: Extract<RecipeSold, { readable: true }> };

/** True when no till button names the drink and the window holds nothing the till stamped with it. */
export function tillCannotCount(data: Extract<RecipeSold, { readable: true }>): boolean {
  return data.buttons === 0 && data.days.every((d) => d.sold === 0 && d.given === 0 && d.unread === 0);
}

export function useDrinkSold(kind: 'cocktail' | 'dish', id: string): SoldState {
  const { activeRestaurantId } = useAuth();
  const q = useQuery({
    queryKey: ['recipes', activeRestaurantId ?? null, 'drink', id, 'sold'] as const,
    queryFn: () => dishesApi.drinkSold(activeRestaurantId as string, id),
    enabled: kind === 'cocktail' && !!activeRestaurantId,
    staleTime: 60_000,
    retry: false,
  });
  if (kind === 'dish') return { status: 'dish' };
  if (q.isError) return { status: 'unread', reason: q.error instanceof Error ? q.error.message : String(q.error) };
  if (!q.data) return { status: 'reading' };
  if (!q.data.readable) return { status: 'unread', reason: q.data.reason };
  if (tillCannotCount(q.data)) return { status: 'notCounted' };
  return { status: 'read', data: q.data };
}

/** A count of serves in the house's number form, one decimal at most (2, 2.5, 0.2). */
export function useSayServes(): (n: number) => string {
  const { activeRestaurantId } = useAuth();
  const q = useQuery({
    queryKey: ['settings', 'currency', activeRestaurantId ?? null],
    enabled: Boolean(activeRestaurantId),
    queryFn: () => settingsApi.houseCurrency(),
    staleTime: 5 * 60_000,
    refetchOnMount: true,
  });
  const code = q.data?.readable ? q.data.code : null;
  return (n: number) => formatHouseNumber(n, code, { max: 1 });
}

export interface SoldFace {
  figure: string;
  said: string;
  known: boolean;
}

/** The card's figure and sentence. */
export function soldFace(state: SoldState, say: (n: number) => string): SoldFace {
  switch (state.status) {
    case 'dish':
      return { figure: 'Not read', said: DISH_SALES_NOT_READ, known: false };
    case 'reading':
      return { figure: 'Reading…', said: 'Reading the till’s sales.', known: false };
    case 'unread':
      return { figure: 'Not read', said: `${SOLD_UNREAD_WORDS}: ${state.reason}`, known: false };
    case 'notCounted':
      return { figure: 'Not counted', said: NO_TILL_BUTTON, known: false };
    case 'read': {
      const { sold, given, unread } = state.data.totals;
      const days = state.data.days.length || 30;
      const parts = [`${say(sold)} in ${days} days`];
      if (given !== 0) parts.push(`${say(given)} given`);
      if (unread > 0) parts.push(`${unread} ${unread === 1 ? 'line' : 'lines'} with no readable quantity, not counted`);
      const note = state.data.buttons === 0 ? ` ${NO_TILL_BUTTON_NOW}` : '';
      return {
        figure: `${say(sold / days)} a day`,
        said: `${parts.join('; ')}. ${state.data.source}${note}`,
        known: true,
      };
    }
  }
}

/** The 30 house days: sold as bars, given as the strip under them. */
export function SoldDays({ data, id, say }: { data: Extract<RecipeSold, { readable: true }>; id: string; say: (n: number) => string }) {
  const top = Math.max(0, ...data.days.map((d) => d.sold));
  const topGiven = Math.max(0, ...data.days.map((d) => d.given));
  const pct = (v: number, of: number) => (of > 0 && v > 0 ? `${Math.round((v / of) * 100)}%` : '0%');
  const best = data.days.reduce((a, d) => (d.sold > a.sold ? d : a), data.days[0]);
  const label =
    top > 0
      ? `Serves sold each house day, ${data.from} to ${data.to}; the most, ${say(best.sold)}, on ${best.day}.`
      : `No serve was sold through the till from ${data.from} to ${data.to}.`;
  return (
    <div className="cl-rcp-sold-days cl-rcp-target" id={id} tabIndex={-1} data-testid="drink-sold-days">
      <div className="cl-rcp-sold-box">
        <div className="cl-rcp-sold-bars-wrap" role="img" aria-label={label}>
          <div className="cl-rcp-sold-bars">
            {data.days.map((d) => (
              <i key={d.day} title={`${d.day}: ${say(d.sold)} sold${d.given ? `, ${say(d.given)} given` : ''}`} data-neg={d.sold < 0 ? 'true' : undefined}>
                <b style={{ height: pct(d.sold, top) }} />
              </i>
            ))}
          </div>
          <div className="cl-rcp-sold-given">
            {data.days.map((d) => (
              <i key={d.day}>
                <b style={{ height: pct(d.given, topGiven) }} />
              </i>
            ))}
          </div>
        </div>
      </div>
      <p className="cl-note" style={{ margin: '4px 0 0' }}>
        Bars: serves sold each day. Strip: serves given. A day below zero (a refund) shows no bar and is netted in the total.
      </p>
    </div>
  );
}
