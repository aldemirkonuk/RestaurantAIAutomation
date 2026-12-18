/**
 * The list's own figures on /cocktails (r113 drinks-g1), in place of the strip's one sentence. Owners and
 * managers see four cards: pour cost over the last 30 days weighted by what sold, the margin those serves
 * earned, serves sold (with what was given), and how much of the list is costed. Staff see the serves card
 * and how many drinks are on the list, never money. The sums are listKpi.ts; the face is the drink sheet's
 * CardFace, so a list card and a drink card read alike.
 *
 * MOTION. The grid's room is held from first paint at its final geometry (the same cards, each reading
 * "Reading…"), so the figures landing move nothing. Values snap, never tween (DD-r99-1, DD-r106-31). No entry
 * animation, and none under reduced motion (ADR 0112).
 */
import type { DrinkFigureRow } from '../../../../services/api/recipes';
import { CardFace, type Card } from './DrinkCards';
import { useSayServes } from './DrinkSold';
import { LIST_PRICE_PER_SERVE, NOT_COUNTED_LIST, leftOutSaid, givenSaid, costedCount, weightedFor, type KpiDrink } from './listKpi';
import { useListSold } from './listSold';
import { useLooseLines } from './linkLines';
import type { ListTax } from './listTax';
import type { SayPercent } from './useHousePercent';
import type { SayMoney } from '../useHouseMoney';

const READING = 'Reading…';
/** The margin is today's list price and cost times 30 days of serves; the till's own prices are not read (a happy hour, a discount or a price changed in the window do not show). */
const AT_LIST = 'At today’s price and cost times the serves sold, not what the till charged.';
export const KPI_WITHHELD = 'Withheld: the list was read only in part, so a total over it would not be the list’s.';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export interface ListKpiProps {
  /** The list's drinks; null while the list is read. */
  drinks: KpiDrink[] | null;
  truncated: boolean;
  figures: { byId: Map<string, DrinkFigureRow> | null; costsUnread: boolean; error: string | null };
  tax: ListTax;
  seesMoney: boolean;
  sayPct: SayPercent;
  sayMoney: SayMoney;
  /** Owners and managers: press the left-out sentence to see the drinks behind it. Absent for staff, who see no such sentence. */
  onLeftOut?: () => void;
  /** The list is already narrowed to those drinks. */
  leftOn?: boolean;
}

export default function ListKpiCards({ drinks, truncated, figures, tax, seesMoney, sayPct, sayMoney, onLeftOut, leftOn = false }: ListKpiProps) {
  const sold = useListSold(true);
  const loose = useLooseLines(seesMoney);
  const say = useSayServes();
  const reading = (id: string, label: string): Card => ({ id, label, figure: READING, said: '', known: false });

  // (3) Serves sold, every role: the house's own sum of its list, given on its own line.
  const perDrink = sold.status === 'read' ? Object.values(sold.data.drinks) : [];
  const refundsNet = perDrink.some((d) => d.sold < 0);
  const servesCard: Card =
    sold.status === 'reading'
      ? reading('sold', 'Serves sold, 30 days')
      : sold.status === 'unread'
        ? { id: 'sold', label: 'Serves sold, 30 days', figure: 'Not read', known: false, said: `The till’s sales could not be read: ${sold.reason}` }
        : sold.data.buttons === 0 && sold.data.totals.sold === 0 && sold.data.totals.given === 0 && sold.data.totals.unreadLines === 0
          ? // No till button names any drink and the window shows nothing: the till cannot count, so never "0" (r114 drinks g5).
            { id: 'sold', label: 'Serves sold, 30 days', figure: 'Not counted', known: false, said: NOT_COUNTED_LIST }
          : {
            id: 'sold',
            label: 'Serves sold, 30 days',
            // One rule with the pour and margin cards ("Over X of Y serves sold"): each drink counts at least 0, so a
            // refund nets within its own drink and never takes a serve off another's (r114 drinks). The gateway's
            // total already counts each drink so, retired drinks included (the pour card names those as left out).
            figure: say(sold.data.totals.sold),
            known: true,
            said: [
              `${say(sold.data.totals.given)} given`,
              refundsNet ? 'refunds net within each drink' : null,
              sold.data.totals.unreadLines > 0
                ? `${sold.data.totals.unreadLines} till ${plural(sold.data.totals.unreadLines, 'line', 'lines')} could not be read`
                : null,
            ]
              .filter(Boolean)
              .join('; ') + '.',
          };

  let cards: Card[];
  if (!seesMoney) {
    const onList: Card = !drinks
      ? reading('drinks', 'Drinks on the list')
      : {
          id: 'drinks',
          label: 'Drinks on the list',
          figure: truncated ? `At least ${drinks.length}` : String(drinks.length),
          known: true,
          said: truncated ? 'The list was read only in part.' : 'Every drink this house has recorded.',
        };
    cards = [servesCard, onList];
  } else {
    const w = drinks
      ? weightedFor({
          drinks,
          figures: figures.byId,
          figuresUnread: Boolean(figures.error || figures.costsUnread),
          tax,
          sold: sold.status === 'reading' ? 'reading' : sold.status === 'unread' ? null : sold.data.drinks,
          truncated,
          buttons: sold.status === 'read' ? sold.data.buttons : undefined,
        })
      : ({ kind: 'reading' } as const);
    const pourLabel = 'Pour cost, 30 days';
    const marginLabel = 'Margin at list prices, 30 days';
    let pour: Card;
    let margin: Card;
    switch (w.kind) {
      case 'reading':
        pour = reading('pour', pourLabel);
        margin = reading('margin', marginLabel);
        break;
      case 'withheld':
        pour = { id: 'pour', label: pourLabel, figure: 'Withheld', known: false, said: KPI_WITHHELD };
        margin = { id: 'margin', label: marginLabel, figure: 'Withheld', known: false, said: KPI_WITHHELD };
        break;
      case 'figuresUnread':
        pour = { id: 'pour', label: pourLabel, figure: 'Not read', known: false, said: 'The drinks’ costs could not be read just now.' };
        margin = { id: 'margin', label: marginLabel, figure: 'Not read', known: false, said: 'The drinks’ costs could not be read just now.' };
        break;
      case 'noTaxRate': {
        const said = `No tax rate recorded for your list prices (${w.costed} costed ${plural(w.costed, 'drink', 'drinks')}).`;
        pour = { id: 'pour', label: pourLabel, figure: 'Not known', known: false, warn: true, said };
        margin = { id: 'margin', label: marginLabel, figure: 'Not known', known: false, warn: true, said };
        break;
      }
      case 'weighted': {
        const left = leftOutSaid(w.left, say);
        const gave = givenSaid(w.given, say, sayMoney);
        const retired = sold.status === 'read' && sold.data.retiredSold > 0 ? `${say(sold.data.retiredSold)} ${sold.data.retiredSold === 1 ? 'serve' : 'serves'} of retired drinks left out` : '';
        const over = `Over ${say(w.servesIn)} of ${say(w.servesSold)} serves sold${left ? `; ${left}` : ''}${retired ? `; ${retired}` : ''}${gave ? `; ${gave}` : ''}.${w.several ? ` Counted ${LIST_PRICE_PER_SERVE}` : ''}`;
        const drill = left && onLeftOut ? { text: left, onPress: onLeftOut, pressed: leftOn } : undefined;
        pour = { id: 'pour', label: pourLabel, figure: sayPct(w.pct), known: true, said: over, drill };
        margin = {
          id: 'margin',
          label: marginLabel,
          figure: w.margin < 0 ? `−${sayMoney(-w.margin)}` : sayMoney(w.margin),
          known: true,
          warn: w.margin < 0,
          said: `${over} ${AT_LIST}`,
        };
        break;
      }
      case 'average': {
        const avgLeft = leftOutSaid(w.left, say);
        const why =
          w.why === 'salesUnread'
            ? 'The till’s sales could not be read, so each priced drink counts once'
            : w.why === 'notCounted'
              ? 'No till button names any drink, so each priced drink counts once'
              : w.why === 'nothingSold'
              ? 'Nothing sold in 30 days, so each priced drink counts once'
              : w.servesSold === 0
                ? `Till lines could not be read, so no serve could be counted (${avgLeft}), and each priced drink counts once`
                : `None of the ${say(w.servesSold)} serves sold could be weighed (${avgLeft}), so each priced drink counts once`;
        pour = {
          id: 'pour',
          label: 'Average across the list',
          figure: w.pct == null ? 'Not known' : sayPct(w.pct),
          known: w.pct != null,
          said: `${why}; ${w.priced} priced ${plural(w.priced, 'drink', 'drinks')}.`,
          drill: avgLeft && onLeftOut ? { text: avgLeft, onPress: onLeftOut, pressed: leftOn } : undefined,
        };
        const gave = givenSaid(w.given, say, sayMoney);
        // Nothing sold but drinks poured for nothing: the margin is what those cost, never 0.
        margin =
          w.why === 'notCounted'
            ? { id: 'margin', label: marginLabel, figure: 'Not counted', known: false, said: NOT_COUNTED_LIST }
            : w.why === 'nothingSold' && w.given.serves > 0
            ? { id: 'margin', label: marginLabel, figure: `−${sayMoney(w.given.cost)}`, known: true, warn: true, said: `Nothing sold in 30 days; ${gave}. ${AT_LIST}` }
            : w.why === 'nothingSold' && w.given.left > 0
              ? { id: 'margin', label: marginLabel, figure: 'Not known', known: false, said: `Nothing sold in 30 days; ${gave}.` }
              : w.why === 'nothingSold'
                ? { id: 'margin', label: marginLabel, figure: sayMoney(0), known: true, said: 'Nothing sold in 30 days.' }
                : {
                id: 'margin',
                label: marginLabel,
                figure: 'Not known',
                known: false,
                said:
                  w.why === 'salesUnread'
                    ? 'The till’s sales could not be read.'
                    : w.servesSold === 0
                      ? 'Till lines could not be read, so what the drinks earned is not known.'
                      : 'No serve sold could be weighed.',
              };
        break;
      }
    }
    const done = drinks ? costedCount(drinks, figures.costsUnread || figures.error ? null : figures.byId) : null;
    const waiting = loose.isError ? null : loose.data ? loose.data.lineCount : undefined;
    const costed: Card =
      !drinks || (done == null && !figures.error && !figures.costsUnread)
        ? reading('costed', 'Costed')
        : done == null
          ? { id: 'costed', label: 'Costed', figure: 'Not read', known: false, said: 'The drinks’ costs could not be read just now.' }
          : {
              id: 'costed',
              label: 'Costed',
              figure: `${done} of ${drinks.length}`,
              known: true,
              warn: done < drinks.length,
              said: `${plural(drinks.length, 'drink', 'drinks')} fully costed; ${
                waiting === undefined
                  ? 'reading the lines waiting for a good'
                  : waiting === null
                    ? 'the lines waiting for a good could not be read'
                    : `${waiting} ${plural(waiting, 'line', 'lines')} waiting for a good`
              }.`,
            };
    cards = [pour, margin, servesCard, costed];
  }

  return (
    <ul className="cl-kpi cl-rcp-cards" data-testid="cocktails-kpi" data-cards={cards.length} aria-label="The list in figures">
      {cards.map((c) => (
        <li
          key={c.id}
          className="cl-rcp-card"
          data-testid={`kpi-${c.id}`}
          data-known={c.known ? 'true' : 'false'}
          data-warn={c.warn ? 'true' : 'false'}
        >
          <CardFace c={c} />
        </li>
      ))}
    </ul>
  );
}
