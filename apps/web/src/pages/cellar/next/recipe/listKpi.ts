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
 * poured. Given (comped) serves are poured too: each adds given_i x cost_i to the cost and nothing to the revenue
 * (they brought nothing in), for a drink with a complete cost and every line read; a given serve that cannot be
 * costed is named in `given.left`. Unknown is never 0.
 */
import type { DrinkFigureRow, ListDrinkSold, ListSold } from '../../../../services/api/recipes';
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
  /** DRINKS (not serves: they have none to count) that no till button names and that show nothing in the window (r114 drinks g5). */
  noButton: number;
}

<<<<<<< HEAD
/** Said on Serves sold and Margin earned when no till button names any drink on the list (r114 drinks g5): never "nothing sold". */
export const NOT_COUNTED_LIST =
  "No till button names any drink on this list, so the till cannot say how many were sold. The till's own lines by name are under What the rest of this house's books say.";
||||||| 15b996597
=======
/** The comped serves of the list's drinks: those whose cost is in the sums, and those that could not be costed. */
export interface Given {
  /** Given serves whose cost is in the pour cost. */
  serves: number;
  /** What they cost the house, to the cent. */
  cost: number;
  /** Given serves left out of the cost: no complete cost, or a till line unread. */
  left: number;
}
>>>>>>> origin/fix/r113-drinks-serves-total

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
      given: Given;
    }
  /** No serve could be weighed (nothing sold, or the sales were not read): the old unweighted mean, said as such. */
<<<<<<< HEAD
  | { kind: 'average'; pct: number | null; priced: number; why: 'nothingSold' | 'noneWeighed' | 'salesUnread' | 'notCounted'; servesSold: number; left: LeftOut };

/** One drink's 30-day earnings (r114 drinks g3), weightedFor's own term so the Earned column and the card agree:
 * sold x (net price - exact cost), given on neither side; sold 0 earns 0; unknown is 'left' or 'notCounted', never 0. */
export type Earned =
  | { kind: 'known'; serves: number; cost: number; net: number; earned: number }
  | { kind: 'left'; why: 'noCost' | 'noPrice' | 'unread'; serves: number }
  | { kind: 'notCounted' };

export function earnedFor(drink: KpiDrink, f: DrinkFigureRow | undefined, s: ListDrinkSold | undefined, tax: ListTax): Earned {
  if (s && s.buttons === 0 && s.sold === 0 && s.given === 0 && s.unreadLines === 0) return { kind: 'notCounted' };
  // A drink with no line (or a net of refunds) above zero has no serve to weigh.
  const n = s && s.sold > 0 ? s.sold : 0;
  if (n === 0) return { kind: 'known', serves: 0, cost: 0, net: 0, earned: 0 };
  const exact = f?.hasRecipe && f.cost?.complete ? (f.cost.perServeExact ?? f.cost.perServe) : null;
  const share = f?.hasRecipe ? pourCostShare(f.cost, drink.price, tax) : null;
  if (exact == null) return { kind: 'left', why: 'noCost', serves: n };
  if (!(share && 'pct' in share)) return { kind: 'left', why: 'noPrice', serves: n };
  if (s!.unreadLines > 0) return { kind: 'left', why: 'unread', serves: n };
  const net = (priceForShare(drink.price as number, tax) as { price: number }).price;
  return { kind: 'known', serves: n, cost: n * exact, net: n * net, earned: n * (net - exact) };
}
||||||| 15b996597
  | { kind: 'average'; pct: number | null; priced: number; why: 'nothingSold' | 'noneWeighed' | 'salesUnread'; servesSold: number; left: LeftOut };
=======
  | { kind: 'average'; pct: number | null; priced: number; why: 'nothingSold' | 'noneWeighed' | 'salesUnread'; servesSold: number; left: LeftOut; given: Given };
>>>>>>> origin/fix/r113-drinks-serves-total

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

/** Why a drink's serves are left out of the pour cost (null: none are). The ONE precedence (no cost, no price, unread line), shared by the sums and the list. */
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
  /** The house's till buttons naming a drink on the list (r114 drinks g5); absent is not known, never 0. */
  buttons?: number;
}): Weighted {
  const { drinks, figures, tax, sold } = input;
  if (input.truncated) return { kind: 'withheld' };
  if (input.figuresUnread) return { kind: 'figuresUnread' };
  if (!figures || sold === 'reading') return { kind: 'reading' };

  const left: LeftOut = { noCost: 0, noPrice: 0, unread: 0, noButton: 0 };
  let shown = false;
  let costSum = 0;
  let netSum = 0;
  let servesIn = 0;
  let servesSold = 0;
  let costedNoPrice = 0;
  let givenServes = 0;
  let givenCost = 0;
  let givenLeft = 0;
  for (const d of drinks) {
    if (costedWithoutPrice(d, figures.get(d.id), tax)) costedNoPrice += 1;
    if (!sold) continue;
    const s = sold[d.id];
<<<<<<< HEAD
    const nothing = !s || (s.sold === 0 && s.given === 0 && s.unreadLines === 0);
    if (!nothing) shown = true;
    // The per-drink term is earnedFor's, the same as the list's Earned column (r114 drinks g3).
    const e = earnedFor(d, figures.get(d.id), s, tax);
    // No till button names it and the window shows nothing: the till cannot count it, so it is not "sold none" (r114 drinks g5).
    if (e.kind === 'notCounted') {
      left.noButton += 1;
      continue;
    }
    servesSold += e.serves;
    if (e.kind === 'left') left[e.why] += e.serves;
||||||| 15b996597
    // A drink with no line (or a net of refunds) above zero has no serve to weigh.
    const n = s && s.sold > 0 ? s.sold : 0;
    if (n === 0) continue;
    servesSold += n;
    if (exact == null) left.noCost += n;
    else if (!(share && 'pct' in share)) left.noPrice += n;
    else if (s.unreadLines > 0) left.unread += n;
=======
    // Comped serves cost what they cost: into the cost, never into the revenue.
    const g = s && s.given > 0 ? s.given : 0;
    if (g > 0) {
      if (exact != null && s.unreadLines === 0) {
        givenServes += g;
        givenCost += g * exact;
        costSum += g * exact;
      } else givenLeft += g;
    }
    // A drink with no line (or a net of refunds) above zero has no serve to weigh.
    const n = s && s.sold > 0 ? s.sold : 0;
    if (n === 0) continue;
    servesSold += n;
    if (exact == null) left.noCost += n;
    else if (!(share && 'pct' in share)) left.noPrice += n;
    else if (s.unreadLines > 0) left.unread += n;
>>>>>>> origin/fix/r113-drinks-serves-total
    else {
      costSum += e.cost;
      netSum += e.net;
      servesIn += e.serves;
    }
  }
  if (tax.basis === 'prices_include_tax' && tax.ratePct == null && costedNoPrice > 0) return { kind: 'noTaxRate', costed: costedNoPrice };
<<<<<<< HEAD
  const tidy = { noCost: r3(left.noCost), noPrice: r3(left.noPrice), unread: r3(left.unread), noButton: left.noButton };
||||||| 15b996597
  const tidy = { noCost: r3(left.noCost), noPrice: r3(left.noPrice), unread: r3(left.unread) };
=======
  const given: Given = { serves: r3(givenServes), cost: r2(givenCost), left: r3(givenLeft) };
  const tidy = { noCost: r3(left.noCost), noPrice: r3(left.noPrice), unread: r3(left.unread) };
>>>>>>> origin/fix/r113-drinks-serves-total
  if (!sold || servesIn === 0 || !(netSum > 0)) {
    const mean = unweighted(drinks, figures, tax);
<<<<<<< HEAD
    // A house no till button can count, with nothing in the window, is "not counted", never "nothing sold".
    const why = !sold ? 'salesUnread' : input.buttons === 0 && !shown ? 'notCounted' : servesSold === 0 ? 'nothingSold' : 'noneWeighed';
    return { kind: 'average', ...mean, why, servesSold: r3(servesSold), left: tidy };
||||||| 15b996597
    const why = !sold ? 'salesUnread' : servesSold === 0 ? 'nothingSold' : 'noneWeighed';
    return { kind: 'average', ...mean, why, servesSold: r3(servesSold), left: tidy };
=======
    const why = !sold ? 'salesUnread' : servesSold === 0 ? 'nothingSold' : 'noneWeighed';
    return { kind: 'average', ...mean, why, servesSold: r3(servesSold), left: tidy, given };
>>>>>>> origin/fix/r113-drinks-serves-total
  }
  return {
    kind: 'weighted',
    pct: r1((costSum / netSum) * 100),
    margin: r2(netSum - costSum),
    servesIn: r3(servesIn),
    servesSold: r3(servesSold),
    left: tidy,
    given,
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
  const serves = parts.length ? `${say(k)} ${k === 1 ? 'serve' : 'serves'} left out (${parts.join(', ')})` : '';
  // The fourth reason is counted in drinks: a drink no till button names has no serves to count.
  const b = left.noButton ?? 0;
  const noButton = b > 0 ? `${b} ${b === 1 ? 'drink' : 'drinks'} left out (no till button)` : '';
  return [serves, noButton].filter(Boolean).join('; ');
}

/** "N given, cost X" (plus "M given serves not costed"), or '' when nothing was given. */
export function givenSaid(g: Given, say: (n: number) => string, sayMoney: (n: number) => string): string {
  const parts = [
    g.serves > 0 ? `${say(g.serves)} given, cost ${sayMoney(g.cost)}` : null,
    g.left > 0 ? `${say(g.left)} given ${g.left === 1 ? 'serve' : 'serves'} not costed` : null,
  ].filter((p): p is string => p !== null);
  return parts.join('; ');
}

/** Fully costed drinks on the list: a recipe and every counted line priced. */
export function costedCount(drinks: KpiDrink[], figures: Map<string, DrinkFigureRow> | null): number | null {
  if (!figures) return null;
  return drinks.filter((d) => {
    const f = figures.get(d.id);
    return Boolean(f?.hasRecipe && f.cost?.complete);
  }).length;
}
