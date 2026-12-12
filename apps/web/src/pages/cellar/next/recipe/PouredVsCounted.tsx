/**
 * What the drinks poured against what was counted, per good (r114
 * drinks-r114-1, DD-r113-48). Above the /cocktails list an owner or manager
 * opens one sheet: for each good a drink draws, what the shelf counts say went
 * between two counts, what the book took off (sales less voids, waste, comps),
 * and the gap in the good's unit and at cost when its cost is known. A good
 * that cannot be measured says why and carries no figure.
 *
 * BY THE GLASS (r115 drinks-r115-3). A spirit or wine poured by the glass is
 * kept in whole bottles, and the till books a bottle when a pour opens one, so
 * its row is in bottles: sealed bottles gone against bottles the till opened.
 * The row says so; the sheet says how many goods it measured of how many.
 *
 * The figure is the database's (drinks_poured_vs_counted); the cost is the
 * inventory list's one unit cost, priced by the gateway. Nothing here adds,
 * prices or rounds a figure of its own.
 *
 * The read happens when the sheet opens, not with the page: nobody pays for
 * it who does not ask.
 *
 * MOTION (MOTIONS.md, ADR 0112). The sheet opens on the shared Sheet's `tuck`
 * (300 ms). Rows and figures snap: a figure that tweens reads as moving
 * stock. Under reduced motion nothing animates.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sheet } from '../../../../components/mudavym/Sheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { recipesApi, type PouredGood, type PouredWithheld } from '../../../../services/api/recipes';
import { useHouseMoney, type SayMoney } from '../useHouseMoney';
import { useHouseZone } from './useHouseDate';

export const POURED_UNREAD = 'What the drinks poured against what was counted could not be read just now.';
export const POURED_SIGN =
  'A gap above 0 left the shelf without the book (over-pours, spills, drinks not rung up); below 0, the book took off more than the counts show.';

export const pouredKey = (rid: string | null | undefined) => ['recipes', 'poured-vs-counted', rid ?? null] as const;

const NUM = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
/** A count's day in the HOUSE's zone: a 22:30 close in Detroit is 03:30Z the next day, and is the earlier day. No zone yet: no day, never a UTC one. */
function dayIn(iso: string, zone: string | undefined): string | null {
  if (!zone) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: zone }).format(new Date(iso));
  } catch {
    return null;
  }
}

const WHOLE = new Set(['bottle', 'keg']);
/** An amount in the good's own unit; a whole container is said in the plural past one ("4 bottles"). */
export function inUnit(n: number, uom: string | null): string {
  if (!uom) return NUM.format(n);
  return `${NUM.format(n)} ${uom}${WHOLE.has(uom) && n !== 1 ? 's' : ''}`;
}

/** A by-the-glass row's note: its figures are in whole containers, and what that can and cannot show. */
export function byTheGlassNote(uom: string | null): string {
  const unit = uom === 'keg' ? 'kegs' : 'bottles';
  return `Poured by the glass, so counted in whole ${unit}: sealed ones gone against the ones the till opened. An over-pour shows once a ${unit.slice(0, -1)} runs out early.`;
}

/** A signed gap: + above 0, a true minus below, a bare 0. */
export function signed(n: number, say: (abs: number) => string): string {
  if (n > 0) return `+${say(n)}`;
  if (n < 0) return `−${say(-n)}`;
  return say(0);
}

/** Why a good carries no figure, in the house's words. */
export function withheldSentence(g: Pick<PouredGood, 'withheld' | 'dishes' | 'waiting'>): string {
  const why: Record<PouredWithheld, string> = {
    by_the_glass: 'Poured by the glass but not kept in whole bottles: set its unit to bottle to measure it.',
    few_counts: 'Needs two counts at least 3 days apart, the later one in the last 30 days.',
    found_more: 'The counts found more than arrived: a delivery may not be booked.',
    on_a_dish: `Also in ${g.dishes === 1 ? '1 dish' : `${g.dishes} dishes`}, which the till does not draw.`,
    till_waiting: `${g.waiting === 1 ? '1 till line' : `${g.waiting} till lines`} for its drinks ${g.waiting === 1 ? 'is' : 'are'} waiting to be matched.`,
  };
  return g.withheld ? why[g.withheld] : '';
}

function MeasuredRow({ g, say, zone }: { g: PouredGood; say: SayMoney; zone: string | undefined }) {
  const gap = g.gap as number;
  const drawn = g.byDrink.filter((d) => d.qty > 0);
  return (
    <tr data-testid={`poured-row-${g.inventoryId}`}>
      <td style={{ padding: '8px 8px 8px 0', verticalAlign: 'top' }}>
        <strong>{g.name}</strong>
        {g.since && g.until && dayIn(g.since, zone) && dayIn(g.until, zone) ? (
          <span className="cl-dim" style={{ display: 'block' }} data-testid="poured-counted-days">
            Counted {dayIn(g.since, zone)} and {dayIn(g.until, zone)}
          </span>
        ) : null}
        {g.byTheGlass ? (
          <span className="cl-dim" style={{ display: 'block' }} data-testid="poured-by-glass">
            {byTheGlassNote(g.uom)}
          </span>
        ) : null}
        {drawn.length ? (
          <span className="cl-dim" style={{ display: 'block' }} data-testid="poured-by-drink">
            Drawn by{' '}
            {drawn.map((d, i) => (
              <span key={d.cocktailId ?? `gone-${i}`}>
                {i ? ', ' : ''}
                {d.name ?? 'a drink no longer on the list'} {inUnit(d.qty, g.uom)}
              </span>
            ))}
          </span>
        ) : null}
      </td>
      <td style={{ padding: '8px 8px 8px 0', verticalAlign: 'top', textAlign: 'right' }} data-testid="poured-counted">
        {inUnit(g.countedUse as number, g.uom)}
      </td>
      <td style={{ padding: '8px 8px 8px 0', verticalAlign: 'top', textAlign: 'right' }} data-testid="poured-booked">
        {inUnit(g.booked as number, g.uom)}
      </td>
      <td style={{ padding: '8px 8px 8px 0', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }} data-testid="poured-gap">
        {signed(gap, (n) => inUnit(n, g.uom))}
      </td>
      <td style={{ padding: '8px 0', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }} data-testid="poured-cost">
        {g.gapCost != null ? signed(g.gapCost, (n) => say(n)) : <span className="cl-dim">no price yet</span>}
      </td>
    </tr>
  );
}

function PouredSheet({ onClose }: { onClose: () => void }) {
  const { activeRestaurantId } = useAuth();
  const say = useHouseMoney();
  const zone = useHouseZone();
  const q = useQuery({
    queryKey: pouredKey(activeRestaurantId),
    queryFn: () => recipesApi.pouredVsCounted(activeRestaurantId as string),
    enabled: Boolean(activeRestaurantId),
    retry: false,
  });
  const goods = q.data?.goods ?? [];
  const measured = goods.filter((g) => !g.withheld && g.gap != null);
  const held = goods.filter((g) => g.withheld);
  return (
    <Sheet
      open
      onClose={onClose}
      label="What your drinks poured against what was counted, per good. Reading this writes nothing."
      eyebrow="Recipes"
      title="Poured against counted"
      className="cl-sheet"
      closeLabel="Close"
    >
      {q.isError ? (
        <p className="cl-said" role="status" data-testid="poured-unread" style={{ color: 'var(--warn)' }}>
          {POURED_UNREAD}
        </p>
      ) : q.isLoading ? (
        <p className="cl-said" role="status" data-testid="poured-reading">
          Reading the counts and the book…
        </p>
      ) : !goods.length ? (
        <p className="cl-said" data-testid="poured-none">
          No drink draws a good from your shelf yet.
        </p>
      ) : (
        <div style={{ padding: '12px 16px 16px' }} data-testid="poured-body">
          <p className="cl-note" data-testid="poured-sign">
            {POURED_SIGN}
          </p>
          <p className="cl-dim" data-testid="poured-tally">
            Measured {measured.length} of {goods.length} {goods.length === 1 ? 'good' : 'goods'}.
          </p>
          {measured.length ? (
            <table style={{ width: '100%', borderCollapse: 'collapse' }} data-testid="poured-measured">
              <thead>
                <tr className="cl-dim">
                  <th scope="col" style={{ textAlign: 'left', fontWeight: 'normal' }}>Good</th>
                  <th scope="col" style={{ textAlign: 'right', fontWeight: 'normal' }}>Counted use</th>
                  <th scope="col" style={{ textAlign: 'right', fontWeight: 'normal' }}>Booked</th>
                  <th scope="col" style={{ textAlign: 'right', fontWeight: 'normal' }}>Gap</th>
                  <th scope="col" style={{ textAlign: 'right', fontWeight: 'normal' }}>At cost</th>
                </tr>
              </thead>
              <tbody>
                {measured.map((g) => (
                  <MeasuredRow key={g.inventoryId} g={g} say={say} zone={zone} />
                ))}
              </tbody>
            </table>
          ) : (
            <p className="cl-said" data-testid="poured-none-measured">
              No good can be measured yet; each one below says why.
            </p>
          )}
          {held.length ? (
            <>
              <h3 className="cl-dim" style={{ fontSize: 'inherit', fontWeight: 'normal', margin: '16px 0 4px' }}>
                Not measured
              </h3>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="poured-held">
                {held.map((g) => (
                  <li key={g.inventoryId} data-testid={`poured-held-${g.inventoryId}`} style={{ padding: '4px 0' }}>
                    <strong>{g.name}</strong> <span className="cl-dim">{withheldSentence(g)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}

/** The button above the /cocktails list, and its sheet; for owners and managers only. */
export default function PouredVsCounted({ manages }: { manages: boolean }) {
  const [open, setOpen] = useState(false);
  if (!manages) return null;
  return (
    <>
      <p className="cl-said" style={{ marginTop: 12 }}>
        <button type="button" className="cl-btn cl-focus" data-testid="poured-open" onClick={() => setOpen(true)}>
          Poured against counted
        </button>
      </p>
      {open ? <PouredSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}
