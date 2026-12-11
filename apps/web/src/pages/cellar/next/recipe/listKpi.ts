/**
 * The list's own totals on /cocktails (r113 drinks-g1), pure. They replace the one-line strip, whose pour cost
 * was an unweighted mean of shares: one serve of a 10% drink and 99 of a 30% drink read 20%, where the bar
 * really poured at 29.8%. Here the pour cost is weighted by what sold (Backbar's "weighted sales mix"):
 *
 *   pour cost = sum(sold_i x cost_i) / sum(sold_i x netPrice_i)      margin earned = sum(sold_i x (netPrice_i - cost_i))
 *
 * INVARIANT: a drink enters both sums only with a complete cost, a usable price (the SAME `pourCostShare` rule
 * as the table's column, the list tax included) and every one of its till lines read. A serve that fails any of
 * those is never in the ratio and is named in the left-out line, so the card never reads cheaper than the bar
 * poured. Given (comped) serves sit on neither side: they cost the house and brought nothing in, and they are
 * counted on the serves card instead. Unknown is never 0.
 */
import type { DrinkFigureRow, ListSold } from '../../../../services/api/recipes';
import { pourCostShare } from './DrinkCards';
import { priceForShare, type ListTax } from './listTax';
import { drinkNumbers, stripFor } from '../registerFigures';

type SoldDrinks = Extract<ListSold, { readable: true }>['drinks'];

export interface KpiDrink {
  id: string;
  price: number | null;
}

export interface LeftOut {
  /** Serves of drinks with no recipe or a cost not complete. */
  noCost: number;
  /** Serves of costed drinks with no usable list price (none, 0, or a tax rate missing). */
  noPrice: number;
  /** Serves of drinks with a till line in the window that could not be read. */
  unread: number;
}

export type Weighted =
  | { kind: 'reading' }
  /** The list was read only in part: a total over part of it is not the list's. */
  | { kind: 'withheld' }
  | { kind: 'figuresUnread' }
  /** The prices include tax and no rate is recorded: no drink has a usable price. */
  | { kind: 'noTaxRate'; costed: number }
  | {
      kind: 'weighted';
      /** Pour cost in percent points, one decimal. */
      pct: number;
      /** Margin earned, to the cent. */
      margin: number;
      servesIn: number;
      servesSold: number;
      left: LeftOut;
    }
  /** No serve could be weighed (nothing sold, or the sales were not read): the old unweighted mean, said as such. */
  | { kind: 'average'; pct: number | null; priced: number; why: 'nothingSold' | 'noneWeighed' | 'salesUnread'; servesSold: number; left: LeftOut };

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The unweighted mean of the drinks' shares, the strip's own (`stripFor`): each priced drink once. */
function unweighted(drinks: KpiDrink[], figures: Map<string, DrinkFigureRow>, tax: ListTax): { pct: number | null; priced: number } {
  const s = stripFor(drinks.map((d) => drinkNumbers(d.price, figures.get(d.id), true, tax)), tax);
  return { pct: s.averageShare, priced: s.priced };
}

/** A drink's cost per serve to the exact figure, or null when it has no recipe or a cost not complete. */
function costOf(f: DrinkFigureRow | undefined): number | null {
  return f?.hasRecipe && f.cost?.complete ? (f.cost.perServeExact ?? f.cost.perServe) : null;
}

/** True for a drink with a complete cost and no usable list price (none, 0, or a tax rate missing): its earnings are not known. */
export function costedWithoutPrice(d: KpiDrink, f: DrinkFigureRow | undefined, tax: ListTax): boolean {
  const share = f?.hasRecipe ? pourCostShare(f.cost, d.price, tax) : null;
  return costOf(f) != null && !(share && 'pct' in share);
}

export type LeftOutReason = 'noCost' | 'noPrice' | 'unread';

/**
 * Why a drink's serves are left out of the pour cost, or null when none are: no serve sold, or every one is weighed. The ONE
 * precedence (no cost, then no price, then an unread till line), used by the sums AND by the list the card opens, so the two
 * cannot disagree about a drink.
 */
export function leftOutReason(d: KpiDrink, figures: Map<string, DrinkFigureRow>, sold: SoldDrinks | null, tax: ListTax): LeftOutReason | null {
  const s = sold?.[d.id];
  if (!s || !(s.sold > 0)) return null;
  const f = figures.get(d.id);
  if (costOf(f) == null) return 'noCost';
  if (costedWithoutPrice(d, f, tax)) return 'noPrice';
  return s.unreadLines > 0 ? 'unread' : null;
}

export function weightedFor(input: {
  drinks: KpiDrink[];
  /** null while reading; the figures' own unread flags make `figuresUnread`. */
  figures: Map<string, DrinkFigureRow> | null;
  figuresUnread: boolean;
  tax: ListTax;
  /** 'reading' while the sales are on their way; null when they could not be read. */
  sold: SoldDrinks | 'reading' | null;
  truncated: boolean;
}): Weighted {
  const { drinks, figures, tax, sold } = input;
  if (input.truncated) return { kind: 'withheld' };
  if (input.figuresUnread) return { kind: 'figuresUnread' };
  if (!figures || sold === 'reading') return { kind: 'reading' };

  const left: LeftOut = { noCost: 0, noPrice: 0, unread: 0 };
  let costSum = 0;
  let netSum = 0;
  let servesIn = 0;
  let servesSold = 0;
  let costedNoPrice = 0;
  for (const d of drinks) {
    if (costedWithoutPrice(d, figures.get(d.id), tax)) costedNoPrice += 1;
    if (!sold) continue;
    const s = sold[d.id];
    // A drink with no line (or a net of refunds) above zero has no serve to weigh.
    const n = s && s.sold > 0 ? s.sold : 0;
    if (n === 0) continue;
    servesSold += n;
    const why = leftOutReason(d, figures, sold, tax);
    if (why) left[why] += n;
    else {
      const exact = costOf(figures.get(d.id)) as number;
      const net = (priceForShare(d.price as number, tax) as { price: number }).price;
      costSum += n * exact;
      netSum += n * net;
      servesIn += n;
    }
  }
  if (tax.basis === 'prices_include_tax' && tax.ratePct == null && costedNoPrice > 0) return { kind: 'noTaxRate', costed: costedNoPrice };
  const tidy = { noCost: r3(left.noCost), noPrice: r3(left.noPrice), unread: r3(left.unread) };
  if (!sold || servesIn === 0 || !(netSum > 0)) {
    const mean = unweighted(drinks, figures, tax);
    const why = !sold ? 'salesUnread' : servesSold === 0 ? 'nothingSold' : 'noneWeighed';
    return { kind: 'average', ...mean, why, servesSold: r3(servesSold), left: tidy };
  }
  return {
    kind: 'weighted',
    pct: r1((costSum / netSum) * 100),
    margin: r2(netSum - costSum),
    servesIn: r3(servesIn),
    servesSold: r3(servesSold),
    left: tidy,
  };
}

/** "K serves left out (a no cost, b no price, c unread)", or '' when none is. */
export function leftOutSaid(left: LeftOut, say: (n: number) => string): string {
  const parts = [
    left.noCost > 0 ? `${say(left.noCost)} no cost` : null,
    left.noPrice > 0 ? `${say(left.noPrice)} no price` : null,
    left.unread > 0 ? `${say(left.unread)} unread` : null,
  ].filter((p): p is string => p !== null);
  const k = r3(left.noCost + left.noPrice + left.unread);
  return parts.length ? `${say(k)} ${k === 1 ? 'serve' : 'serves'} left out (${parts.join(', ')})` : '';
}

/** Fully costed drinks on the list: a recipe and every counted line priced. */
export function costedCount(drinks: KpiDrink[], figures: Map<string, DrinkFigureRow> | null): number | null {
  if (!figures) return null;
  return drinks.filter((d) => {
    const f = figures.get(d.id);
    return Boolean(f?.hasRecipe && f.cost?.complete);
  }).length;
}
