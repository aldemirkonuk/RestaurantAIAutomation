/**
 * Allergen reach (r111 inventory g3). On the nutrition card: which current
 * dishes and drinks each allergen the good carries ends up in, directly or
 * through a house-made component. In the edit form: before Save, which
 * recipes' allergens the save would change. Both are worked out by the
 * gateway with the /dishes list column's own rule, so the three agree.
 *
 * An unread reach, or a recipe that could not be read, says so and never reads as "in no recipe". A failed
 * preview says so and never blocks the save. Nothing here animates.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ALLERGENS,
  getAllergenReach,
  inventoryItemKeys,
  previewAllergenReach,
  type Allergen,
  type AllergenStatus,
} from '../../../services/api/inventory';
import { failureReason } from './iv-failure';
import { ALLERGEN_WORDS } from './nutrition-words';

export const PREVIEW_DEBOUNCE_MS = 300;

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const STATUS_WORDS: Record<AllergenStatus, string> = { contains: 'contains', may_contain: 'may contain', free: 'free', not_stated: 'not stated' };
const hrefOf = (r: { kind: 'dish' | 'cocktail'; id: string }) => `${r.kind === 'dish' ? '/dishes' : '/cocktails'}?open=${encodeURIComponent(r.id)}`;

/** The card's lines: "Gluten is in Bread plate and Walk Sour (through Thick syrup)." */
export function ReachLines({ restaurantId, itemId }: { restaurantId: string; itemId: string }) {
  const q = useQuery({
    queryKey: inventoryItemKeys.allergenReach(restaurantId, itemId),
    queryFn: () => getAllergenReach(itemId, restaurantId),
    staleTime: 60_000,
    retry: false,
  });
  if (q.isError) {
    return (
      <p className="iv-note" data-testid="ivn-reach-unread">
        Which recipes its allergens reach could not be read: {failureReason(q.error)}.
      </p>
    );
  }
  if (!q.data || q.data.reach.length === 0) return null;
  return (
    <ul className="ivn-allergens" data-testid="ivn-reach">
      {q.data.reach.map((r) => {
        const head = `${cap(ALLERGEN_WORDS[r.allergen])} ${r.status === 'contains' ? 'is' : 'may be'} in`;
        const unread =
          r.unread > 0 ? `${r.unread} ${r.unread === 1 ? 'recipe' : 'recipes'} could not be read, so where it ends up is not fully known.` : null;
        if (r.recipes.length === 0) {
          // Never "no current recipe" while some recipe could not be read.
          return <li key={r.allergen}>{unread ? `${cap(ALLERGEN_WORDS[r.allergen])}: ${unread}` : `${head} no current recipe.`}</li>;
        }
        return (
          <li key={r.allergen}>
            {head}{' '}
            {r.recipes.map((x, i) => (
              <span key={`${x.kind}:${x.id}`}>
                {i === 0 ? '' : i === r.recipes.length - 1 ? ' and ' : ', '}
                <Link className="iv-focus" to={hrefOf(x)}>
                  {x.name}
                </Link>
                {x.through ? ` (through ${x.through})` : ''}
              </span>
            ))}
            .{unread ? ` ${unread}` : ''}
          </li>
        );
      })}
    </ul>
  );
}

/** The whole stated set as a save sends it, and its key: the preview and the save agree on it. */
export function proposedSet(allergens: Partial<Record<Allergen, AllergenStatus>>) {
  return ALLERGENS.map((a) => ({ allergen: a, status: allergens[a] ?? 'not_stated' }));
}

/** The preview the person is looking at: the set it was read for, and its token. */
export type SeenPreview = { key: string; token: string } | null;

/** The form's save-impact preview, read 300 ms after the last allergen change. */
export function SavePreview({
  restaurantId,
  itemId,
  saved,
  allergens,
  onSeen,
}: {
  restaurantId: string;
  itemId: string;
  saved: ReadonlyArray<{ allergen: Allergen; status: AllergenStatus }>;
  allergens: Partial<Record<Allergen, AllergenStatus>>;
  /** Told which preview is on screen (r112): the save sends its token, so a recipe changed meanwhile is a 409. */
  onSeen?: (seen: SeenPreview) => void;
}) {
  const proposed = proposedSet(allergens);
  const was = new Map(saved.map((s) => [s.allergen, s.status]));
  const changed = proposed.some((p) => (was.get(p.allergen) ?? 'not_stated') !== p.status);
  const key = changed ? JSON.stringify(proposed) : null;
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettled(key), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [key]);
  const q = useQuery({
    queryKey: [...inventoryItemKeys.allergenReach(restaurantId, itemId), 'preview', settled],
    queryFn: () => previewAllergenReach(itemId, JSON.parse(settled as string), restaurantId),
    enabled: settled !== null && settled === key,
    staleTime: 30_000,
    retry: false,
  });
  const shown = key !== null && settled === key && q.data?.token ? q.data.token : null;
  useEffect(() => {
    onSeen?.(shown && key ? { key, token: shown } : null);
  }, [shown, key, onSeen]);
  if (key === null || settled !== key) return null;
  if (q.isError) {
    return (
      <p role="status" className="iv-note" data-testid="ivn-preview-unread">
        Which recipes change could not be checked: {failureReason(q.error)}. Saving still works.
      </p>
    );
  }
  if (!q.data) return null;
  const { changes, unread, recipes } = q.data;
  const names = new Set(changes.map((c) => `${c.kind}:${c.recipeId}`));
  return (
    <div role="status" data-testid="ivn-preview">
      <p className="iv-note">
        {recipes === 0
          ? 'No current recipe uses this item, so saving changes no recipe.'
          : changes.length === 0
            ? "Saving changes no recipe's allergens."
            : `Saving changes the allergens of ${names.size} ${names.size === 1 ? 'recipe' : 'recipes'}:`}
      </p>
      {changes.length > 0 ? (
        <ul className="ivn-allergens">
          {changes.map((c) => (
            <li key={`${c.kind}:${c.recipeId}:${c.allergen}`}>
              {c.name}: {ALLERGEN_WORDS[c.allergen]}, {STATUS_WORDS[c.before]} to {STATUS_WORDS[c.after]}
            </li>
          ))}
        </ul>
      ) : null}
      {unread > 0 ? <p className="iv-note">{unread} {unread === 1 ? 'recipe' : 'recipes'} could not be checked, so what changes there is not known.</p> : null}
    </div>
  );
}
