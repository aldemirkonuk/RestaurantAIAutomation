/**
 * "Made here" (r113 inventory g4): the house's made components (dishes with a
 * yield) on their own table beside the goods. They are not goods: never rows,
 * so never in goods totals, the count sheet or an export. A read that fails
 * says so in its cell (ADR 0020). A row opens the component's recipe in the
 * stock Sheet: its own entrance, no exit animation, no row stagger.
 */
import { lazy, Suspense } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Sheet } from '@/components/mudavym';
import { dishesApi, type DishFigureRow, type DishListRow, type RowAllergens } from '../../../services/api/recipes';
import { cellMoney, EM, fmtCount, type HouseCurrency } from './useInventoryNextData';

const RecipeSheet = lazy(() => import('../../cellar/next/recipe/RecipeSheet'));

export const MADE_NOT_COUNTED = 'Not counted on the shelf; the goods it is made from are.';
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

/** The stored base unit (dishes.yield_base_unit CHECK) and what one stored step is, in the unit a person reads. */
const SHOWN: Record<string, { unit: string; per: number }> = { ml10: { unit: 'ml', per: 10 }, mg: { unit: 'g', per: 1000 }, each_milli: { unit: 'each', per: 1000 } };

/** One batch's yield in words: 20,000 ml10 is 2 l, 800,000 mg is 800 g. */
export function sayBatch(b: { qtyBase: number; baseUnit: string }): string {
  const shown = SHOWN[b.baseUnit];
  if (!shown) return `${fmtCount(b.qtyBase)} ${b.baseUnit}`;
  const n = b.qtyBase / shown.per;
  if (shown.unit === 'ml' && n >= 1000) return `${fmtCount(n / 1000)} l`;
  if (shown.unit === 'g' && n >= 1000) return `${fmtCount(n / 1000)} kg`;
  return `${fmtCount(n)} ${shown.unit}`;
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
