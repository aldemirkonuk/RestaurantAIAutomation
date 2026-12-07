/**
 * "Made here" (r113 inventory g4): the house's made components -- the dishes
 * with a yield, a syrup, a stock, a batch mix -- on their own table beside the
 * goods. They are not goods: nothing here is counted on the shelf, so the view
 * never enters goods totals, the count sheet or an export. What a component is
 * made from is what is counted.
 *
 * Reads, each said when it fails (ADR 0020): the dish list (which dishes have a
 * yield), the dishes' figures (allergens, and the cost for an owner or manager),
 * and each component's drawn-by (how many recipes draw it). A read that did not
 * answer says so in its cell; it is never read as none.
 *
 * Pressing a row opens the component's recipe sheet in the stock Sheet, over
 * this page. Its entrance is the Sheet's own; there is no exit animation and no
 * row stagger here.
 */
import { lazy, Suspense } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Sheet } from '@/components/mudavym';
import { dishesApi, type DishFigureRow, type DishListRow, type RowAllergens } from '../../../services/api/recipes';
import { cellMoney, EM, fmtCount, type HouseCurrency } from './useInventoryNextData';

const RecipeSheet = lazy(() => import('../../cellar/next/recipe/RecipeSheet'));

export const MADE_NOT_COUNTED = 'Not counted on the shelf: what it is made from is';
export const MADE_LIST_UNREAD = 'The made components could not be read just now. That is not a claim that there are none.';
export const NOT_KNOWN = 'Not known';
export const UNREAD_CELL = 'Could not be read';

export const madeKey = (rid: string | null, part: string, id?: string) => ['inventory-next', 'made-here', rid, part, ...(id ? [id] : [])] as const;

export type MadeDish = DishListRow & { madeBatch: { qtyBase: number; baseUnit: string } };

/** The list read, and from it the dishes that carry a yield. */
export function useMadeList(rid: string | null) {
  return useQuery({
    queryKey: madeKey(rid, 'list'),
    queryFn: async () => {
      const list = await dishesApi.list(rid as string);
      if (!Array.isArray(list)) throw new Error('The dish list came back without its rows.');
      return list.filter((d): d is MadeDish => Boolean(d.madeBatch)).sort((a, b) => a.name.localeCompare(b.name));
    },
    enabled: Boolean(rid),
    staleTime: 60_000,
    retry: false,
  });
}

/** One batch's yield in words: 2,000 ml is 2 l; a unit the house has no word for says its base unit. */
export function sayBatch(b: { qtyBase: number; baseUnit: string }): string {
  if (b.baseUnit === 'ml' && b.qtyBase >= 1000) return `${fmtCount(b.qtyBase / 1000)} l`;
  if (b.baseUnit === 'g' && b.qtyBase >= 1000) return `${fmtCount(b.qtyBase / 1000)} kg`;
  return `${fmtCount(b.qtyBase)} ${b.baseUnit}`;
}

/** What the allergen cell says: a count of what it contains, or that it is not stated, or that it could not be read. */
export function sayAllergens(a: RowAllergens | null | undefined): string {
  if (a === undefined || a === null) return 'Not stated';
  if (!a.readable) return UNREAD_CELL;
  const n = Object.values(a.status).filter((s) => s === 'contains').length;
  if (n > 0) return `Contains ${fmtCount(n)}`;
  return a.unstatedBy.length > 0 ? 'Not stated' : 'Contains none';
}

/** Cost of one whole batch: a serve's exact cost times the serves a batch makes, only when every line is priced. */
export function batchCost(f: DishFigureRow | undefined): number | null {
  const c = f?.cost;
  if (!c || !c.complete || c.perServeExact == null || !f?.yieldServes) return null;
  return c.perServeExact * f.yieldServes;
}

export default function MadeHere({
  rid,
  dishes,
  canManage,
  currency,
  openId,
  onOpen,
  onClose,
}: {
  rid: string | null;
  dishes: MadeDish[];
  canManage: boolean;
  currency: HouseCurrency;
  openId: string | null;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const figures = useQuery({
    queryKey: madeKey(rid, 'figures'),
    queryFn: () => dishesApi.dishFigures(rid as string),
    enabled: Boolean(rid),
    staleTime: 60_000,
    retry: false,
  });
  const drawn = useQueries({
    queries: dishes.map((d) => ({
      queryKey: madeKey(rid, 'drawn-by', d.id),
      queryFn: () => dishesApi.drawnBy(rid as string, d.id),
      enabled: Boolean(rid),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const byId = new Map((figures.data?.dishes ?? []).map((f) => [f.dishId, f]));
  const opened = dishes.find((d) => d.id === openId) ?? null;

  const allergensOf = (id: string) => (figures.isError ? UNREAD_CELL : figures.isPending ? EM : sayAllergens(byId.get(id)?.allergens));
  const costOf = (id: string) => {
    if (figures.isError || figures.data?.costsUnread) return UNREAD_CELL;
    if (figures.isPending) return EM;
    const v = batchCost(byId.get(id));
    return v === null ? NOT_KNOWN : cellMoney(v, currency);
  };

  return (
    <div data-testid="made-here">
      <p className="iv-said">
        {fmtCount(dishes.length)} made {dishes.length === 1 ? 'component' : 'components'}. None is counted on the shelf: what each is made
        from is.
      </p>
      <div className="iv-made-wrap">
        <table className="iv-made" data-testid="made-here-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Makes</th>
              <th scope="col">Drawn by</th>
              <th scope="col">Allergens</th>
              {canManage ? <th scope="col">Cost a batch</th> : null}
            </tr>
          </thead>
          <tbody>
            {dishes.map((d, i) => {
              const q = drawn[i];
              const n = q?.data?.drawers.length;
              return (
                <tr key={d.id} data-testid={`made-row-${d.id}`}>
                  <th scope="row">
                    <button type="button" className="iv-linkish iv-focus iv-made-name" onClick={() => onOpen(d.id)} aria-haspopup="dialog">
                      {d.name}
                    </button>
                    <span className="iv-made-note">{MADE_NOT_COUNTED}</span>
                  </th>
                  <td>{sayBatch(d.madeBatch)}</td>
                  <td data-testid={`made-drawn-${d.id}`}>
                    {q?.isError ? UNREAD_CELL : n === undefined ? EM : `${fmtCount(n)} ${n === 1 ? 'recipe' : 'recipes'}`}
                  </td>
                  <td data-testid={`made-allergens-${d.id}`}>{allergensOf(d.id)}</td>
                  {canManage ? <td data-testid={`made-cost-${d.id}`}>{costOf(d.id)}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {opened ? (
        <Sheet
          open
          onClose={onClose}
          bodyClassName="iv-sheet-body"
          label={`The recipe of ${opened.name}, and the recipes that draw it. Leaving changes nothing that was not saved.`}
          eyebrow="Made here"
          title={opened.name}
        >
          <Suspense fallback={<p className="iv-said">Reading the recipe…</p>}>
            <RecipeSheet dishId={opened.id} />
          </Suspense>
        </Sheet>
      ) : null}
    </div>
  );
}
