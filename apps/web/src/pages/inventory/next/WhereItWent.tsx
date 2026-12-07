/**
 * Where it went (r113 inventory g1): the Usage card's 30 house days split by
 * WHAT took the stock: each drink recipe, the till selling the good itself,
 * written off, given away, found short and found over. A void nets the drink
 * (or till) its sale went to; a void of a sale before the window is its own
 * line. Quantities are the stock book's, so the lines add up to the bars.
 *
 * Motion: the rows ride the evidence panel's own entrance (ivd-ev-in, 160 ms);
 * nothing here animates on its own and numbers snap (a figure that tweens
 * reads as moving stock).
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { activityQuery } from './item-queries';
import { fmtQty } from './ItemCards';
import { drinkHref } from './ItemUsedIn';
import type { ItemActivitySplitGroup } from '../../../services/api/inventory';

const WORD: Record<Exclude<ItemActivitySplitGroup['kind'], 'drink'>, string> = {
  dish: "Through a dish's recipe",
  poured: 'Opened for pours (a bottle has no single drink)',
  till: 'Sold as itself at the till',
  void_before_window: 'Given back by a void, sale before the window',
  wasted: 'Written off',
  given: 'Given away',
  short: 'Found short',
  over: 'Found over',
  other: 'Other movements',
};

/** Said only when nothing in the split came through a dish: a true statement of these 30 days, not of what dishes can do. */
export const NO_DISH_SALE = 'No dish sale took this good in these 30 days.';

export function WhereItWent({ restaurantId, id, uom, food }: { restaurantId: string; id: string; uom: string | null; food: boolean }) {
  const q = useQuery(activityQuery(restaurantId, id));
  const split = q.data?.split;
  // The bars' own panel says pending / unread; a door without the split stays quiet.
  if (!split) return null;
  const { groups, total, truncated, namesReadable, pouredBy } = split;
  const viaDish = groups.some((g) => g.kind === 'dish') || Boolean(pouredBy?.some((p) => !p.cocktailId));
  return (
    <div className="iv-wherewent" data-testid="where-it-went">
      <p className="iv-note">
        <strong>Where it went</strong>
        {groups.length === 0
          ? ' — nothing left the shelf in these 30 days.'
          : truncated || total === null
            ? ' — only the newest 50,000 movements were read, so no total is claimed.'
            : ` — ${fmtQty(total, uom)} in the last 30 days.`}
      </p>
      {groups.length > 0 ? (
        <ul className="iv-wherewent-list">
          {groups.map((g) => (
            <li key={g.kind === 'drink' ? `drink:${g.cocktailId}` : g.kind} data-kind={g.kind}>
              <span>
                {g.kind === 'drink' && g.cocktailId ? (
                  g.name ? (
                    <Link className="iv-linkish iv-focus" to={drinkHref(g.cocktailId)}>
                      {g.name}
                    </Link>
                  ) : namesReadable === false ? (
                    'A drink whose name could not be read'
                  ) : (
                    'A drink no longer on the list'
                  )
                ) : (
                  WORD[g.kind as keyof typeof WORD]
                )}
              </span>
              <span className="iv-num">{fmtQty(g.qty, uom)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {groups.some((g) => g.kind === 'poured') ? (
        pouredBy === null || pouredBy === undefined ? (
          <p className="iv-note">Which drinks drew it could not be read. This is unread, not none.</p>
        ) : pouredBy.length > 0 ? (
          <ul className="iv-wherewent-list" data-testid="poured-by">
            {pouredBy.map((p) => (
              <li key={p.cocktailId ?? 'dish'}>
                <span>
                  {!p.cocktailId ? (
                    "A dish's recipes"
                  ) : p.name ? (
                    <Link className="iv-linkish iv-focus" to={drinkHref(p.cocktailId)}>
                      {p.name}
                    </Link>
                  ) : namesReadable === false ? (
                    'A drink whose name could not be read'
                  ) : (
                    'A drink no longer on the list'
                  )}
                </span>
                <span className="iv-num">{fmtQty(p.ml, 'ml')} poured</span>
              </li>
            ))}
          </ul>
        ) : null
      ) : null}
      {food && !viaDish ? <p className="iv-note">{NO_DISH_SALE}</p> : null}
    </div>
  );
}
