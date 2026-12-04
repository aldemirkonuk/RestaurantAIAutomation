/**
 * Drawn by (r111 inventory g2): on a house-made component's sheet, the dishes
 * and drinks whose current recipe draws it, each with how much a serve (or a
 * batch, when the drawer is itself a component) and a link that opens it.
 * Every role that reads the sheet reads it; it carries no money. No
 * animation: "Reading…" holds one row's height, a failed read says unread.
 */
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../contexts/AuthContext';
import { dishesApi, type Drawer } from '../../../../services/api/recipes';
import { dishesKey } from './useRecipe';
import { yieldWords } from './YieldForm';

const WHY: Record<NonNullable<Drawer['why']>, string> = {
  unit_mismatch: 'how much is not known: it is drawn in another unit than it is made in',
  no_yield: 'how much is not known: what it is drawn through has no batch size',
  no_serves: 'how much is not known: its serves are not stated',
};

function amountWords(d: Drawer): string {
  if (d.why || d.amount === null || d.unit === null) return WHY[d.why ?? 'no_serves'];
  const said = yieldWords({ qtyBase: d.amount, baseUnit: d.unit });
  return `${said} ${d.per === 'batch' ? 'a batch (it is made in batches too)' : 'a serve'}`;
}

export default function DrawnBy({ dishId }: { dishId: string }) {
  const { activeRestaurantId } = useAuth();
  const q = useQuery({
    queryKey: [...dishesKey(activeRestaurantId), dishId, 'drawn-by'] as const,
    queryFn: () => dishesApi.drawnBy(activeRestaurantId as string, dishId),
    enabled: !!activeRestaurantId,
    staleTime: 30_000,
    retry: false,
  });
  return (
    <section className="cl-rcp-drawn" data-testid="drawn-by" aria-label="Drawn by">
      <h4 className="cl-sec" style={{ margin: 0 }}>
        Drawn by
      </h4>
      {q.isPending ? (
        <p className="cl-note" style={{ minHeight: '1.5em' }} data-testid="drawn-by-note">
          Reading…
        </p>
      ) : q.isError ? (
        <p className="cl-note" data-testid="drawn-by-note">
          Which recipes draw this could not be read. This is unread, not none.
        </p>
      ) : q.data.drawers.length === 0 ? (
        <p className="cl-note" data-testid="drawn-by-note">
          No current recipe draws it.
        </p>
      ) : (
        <>
          <ul className="cl-rcp-drawn-list">
            {q.data.drawers.map((d) => (
              <li key={`${d.kind}:${d.id}`}>
                <Link className="cl-focus" to={`${d.kind === 'dish' ? '/dishes' : '/cocktails'}?open=${encodeURIComponent(d.id)}`}>
                  {d.name}
                </Link>{' '}
                <span className="cl-note">
                  {d.through ? `through ${d.through}, ` : ''}
                  {amountWords(d)}
                </span>
              </li>
            ))}
          </ul>
          {q.data.cycle ? (
            <p className="cl-note" data-testid="drawn-by-cycle">
              Some of these recipes draw each other in a loop; each is listed once.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
