import { useQuery } from '@tanstack/react-query';
import { documentsApi, type RecipeImpact } from '../../../services/api/documents';
import { serverMessage } from './rc2-format';
import { useActiveRestaurantId } from './useReceiptsNextData';

/**
 * WHICH DRINKS' COST SEALING THIS PAPER MOVES (r114 invoices-r114-4, the web
 * half of r113-3a; gateway #3010 `GET /procurement/documents/:id/recipe-impact`).
 *
 * Shown under the price-moves note on a paper that is not verified yet, to
 * owners and managers only: the page mounts it behind `canSeeCreditLedger`, the
 * rule PriceMovesNote reads, so staff are never sent (the route is RolesGuard'd;
 * asking would be refused and then read as a failure that did not happen).
 *
 * Every word is the server's: its sentence, one sentence per drink, each held
 * good's `why`, then `scope`. The page does no arithmetic on `before`/`after`.
 * A 403 renders nothing (a role the server refuses is not a failed read); any
 * other failure says the server's words.
 *
 * Motion (MOTIONS.md, ADR 0112): none, under any setting. The figures arrive
 * as a text swap with no tween, and the reserve holds the height of the common
 * answer (a sentence, two drinks, the scope line: 4 lines at 11.5 / 10.5 px plus
 * the list's and scope's 4 px gaps, about 84 px) while it reads. An answer with
 * more drinks or a held good is taller and moves what is below by the
 * difference; the reserve is not a claim of CLS 0 for every paper.
 */
export const RECIPE_IMPACT_RESERVE = 84;

export const recipeImpactKey = (rid: string | null, docId: string) => ['receipts-next', 'recipe-impact', rid, docId] as const;

const P = { fontSize: 11.5, color: 'var(--ink-1, #211C16)', margin: 0 } as const;
const MUTED = { ...P, color: 'var(--ink-4, #665D50)', marginTop: 4 } as const;

function refused(e: unknown): boolean {
  return (e as { response?: { status?: number } } | null)?.response?.status === 403;
}

export function RecipeImpactNote({ docId }: { docId: string }) {
  const rid = useActiveRestaurantId();
  const q = useQuery<RecipeImpact>({
    queryKey: recipeImpactKey(rid, docId),
    queryFn: () => documentsApi.recipeImpact(docId),
    staleTime: 60_000,
    retry: false,
  });
  if (q.isError && refused(q.error)) return null;
  return (
    <div data-testid="recipe-impact" style={{ minHeight: RECIPE_IMPACT_RESERVE, marginTop: 8 }} aria-busy={q.isPending || undefined}>
      {q.isError ? (
        <p role="status" style={MUTED}>
          {serverMessage(q.error, "Which drinks this paper moves could not be read")}
        </p>
      ) : q.data ? (
        <Said d={q.data} />
      ) : null}
    </div>
  );
}

function Said({ d }: { d: RecipeImpact }) {
  // A body missing either list says nothing about it, as PriceMovesNote reads
  // `lines`; it never takes the page down.
  const drinks = d.drinks ?? [];
  const held = d.held ?? [];
  return (
    <>
      <p style={P}>{d.sentence}</p>
      {drinks.length > 0 && (
        <ul aria-label="Drinks this paper moves" style={{ ...P, margin: '4px 0 0', paddingLeft: 16 }}>
          {drinks.map((x) => (
            <li key={x.cocktailId}>{x.sentence}</li>
          ))}
        </ul>
      )}
      {held.map((h) => (
        <p key={h.inventoryId} style={MUTED}>
          {h.why}
        </p>
      ))}
      <p style={{ ...MUTED, fontSize: 10.5 }}>{d.scope}</p>
    </>
  );
}
