/**
 * Swap a good in every drink (r108 drinks-g10). On /cocktails an owner or
 * manager picks the good a set of recipes pours from, then the one to pour
 * instead; each drink that uses it shows what a serve would cost before and
 * after, from the gateway's own cost preview (four requests at a time), and
 * Confirm saves each drink through its own PUT with `expectedVersionId`
 * (linkLines.ts), so each one keeps its earlier version.
 *
 * Each line keeps its quantity, unit and usable share: only `inventoryId`
 * changes. A line measured another way than the new good is counted (ml by
 * volume, g by weight, a piece) is never sent: converting across those would
 * invent a density, so that drink is listed as not swapped. An incomplete
 * cost says how many lines are priced, never a partial sum or 0 (ADR 0051).
 *
 * Dishes too (r110 inventory g4): the drawer's Used in opens this sheet with
 * its good chosen. Which dishes use it is GET /items/:id/dishes; each dish's
 * current version is its own read (GET /dishes/:id), saved back through its
 * own PUT the same way, priced by the dish cost-preview route.
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import '../cellar-next.css';
import { Sheet } from '../../../../components/mudavym/Sheet';
import { useAuth } from '../../../../contexts/AuthContext';
import {
  recipesApi,
  type CostPreview,
  type LooseDrink,
  type PreviewCostBody,
  type RecipeOwner,
  type RecipeVersion,
  type SaveRecipeBody,
  type ShelfItem,
} from '../../../../services/api/recipes';
import { getItemDishes } from '../../../../services/api/itemDishes';
import { useHouseMoney, dishesKey, drinkFiguresKey, recipeKey } from './useRecipe';
import ShelfPicker from './ShelfPicker';
import { invalidateItemReads } from '../../../inventory/next/item-queries';
import { count, linkBody, looseLinesKey, saveEach, type LinkOutcome } from './linkLines';

type Family = 'ml10' | 'mg' | 'each_milli';

/** How a good is counted, by its unit, in the base units a recipe line is stored in (recipe-cost.ts). */
export function familyOf(uom: string | null | undefined): Family {
  if (uom === 'ml' || uom === 'l' || uom === 'bottle' || uom === 'keg') return 'ml10';
  if (uom === 'mg' || uom === 'g' || uom === 'kg') return 'mg';
  return 'each_milli';
}
const COUNTED: Record<Family, string> = { ml10: 'by volume', mg: 'by weight', each_milli: 'in pieces' };

/** The draft a cost preview takes, or null when a line cannot be previewed (a made line: the preview route takes none). */
export function previewBody(b: SaveRecipeBody): PreviewCostBody | null {
  if (b.lines.some((l) => l.role === 'made')) return null;
  return {
    yieldServes: b.yieldServes,
    lines: b.lines.map((l) => ({ role: l.role, inventoryId: l.inventoryId, qtyEntered: l.qty, unitCode: l.unit, usablePct: l.usablePct ?? null })),
  };
}

/** A plan line whose cost before or after could not be previewed (a made line, or the preview failed). */
export const UNPREVIEWED = 'its cost could not be previewed';

/** A previewed cost a serve: the figure when every line is priced, else how many are; never a partial sum. */
export function costWords(c: CostPreview | null | undefined, say: (n: number) => string): string {
  if (!c) return 'not known';
  if (c.complete && c.perServe != null) return say(c.perServe);
  return `${c.priced} of ${c.of} priced`;
}

/** Runs thunks with at most `width` in flight. */
export async function inFours<T>(jobs: Array<() => Promise<T>>, width = 4): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  const lane = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, lane));
  return out;
}

/** A dish's current version in the shape the loose-lines queue sends a drink: the save takes it back unchanged but for the swap. */
export function dishAsRead(dishId: string, name: string, cur: RecipeVersion): LooseDrink {
  return {
    cocktailId: dishId,
    name,
    versionId: cur.versionId,
    yieldServes: cur.yieldServes,
    method: cur.method,
    glass: cur.glass,
    garnish: cur.garnish,
    lines: cur.lines.map((l) => ({
      role: l.role,
      inventoryId: l.inventoryId,
      label: l.label,
      qty: l.qtyEntered,
      unit: l.unitCode,
      componentId: l.componentId ?? null,
      usablePct: l.usablePct ?? null,
    })),
  };
}

interface Plan {
  owner: RecipeOwner;
  drink: LooseDrink;
  body: SaveRecipeBody;
  refused: string | null;
  /** The usable shares the swapped lines carry over: a share is the yield of the good bought, so it is said, not silent. */
  keeps: number[];
}

/** The sheet itself; `initialFrom` is the good the drawer opened it for. */
export function SwapSheet({ onClose, initialFrom = null }: { onClose: () => void; initialFrom?: ShelfItem | null }) {
  const { activeRestaurantId } = useAuth();
  const rid = activeRestaurantId as string;
  const say = useHouseMoney();
  const qc = useQueryClient();
  const [from, setFrom] = useState<ShelfItem | null>(initialFrom);
  const [to, setTo] = useState<ShelfItem | null>(null);
  const [same, setSame] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [costUnread, setCostUnread] = useState<ReadonlySet<string>>(new Set());
  const [outcomes, setOutcomes] = useState<LinkOutcome[]>([]);
  const [busy, setBusy] = useState(false);
  const uses = useQuery({
    queryKey: [...looseLinesKey(activeRestaurantId), 'linked', from?.id ?? null],
    queryFn: () => recipesApi.looseLines(rid, from!.id),
    enabled: Boolean(from && activeRestaurantId),
    retry: false,
  });
  // The dishes that use it, then each one's current version, four reads at a time; one that fails is named, never swapped.
  const dishUses = useQuery({
    queryKey: [...dishesKey(activeRestaurantId), 'swap', from?.id ?? null],
    queryFn: async () => {
      const list = await getItemDishes(from!.id, rid);
      return inFours(
        list.dishes.map((d) => () =>
          recipesApi.get(rid, { kind: 'dish', id: d.dishId }).then(
            (r) => ({ dishId: d.dishId, name: d.name, cur: r.current }),
            () => ({ dishId: d.dishId, name: d.name, cur: null }),
          ),
        ),
      );
    },
    enabled: Boolean(from && activeRestaurantId),
    retry: false,
  });
  const dishRead = (dishUses.data ?? []).flatMap((d) => {
    const at = d.cur ? d.cur.lines.flatMap((l, i) => (l.inventoryId === from?.id ? [i] : [])) : [];
    return d.cur && at.length ? [{ ...d, cur: d.cur, at }] : [];
  });
  const dishUnread = (dishUses.data ?? []).filter((d) => !d.cur).map((d) => d.name);

  const plans: Plan[] = useMemo(() => {
    if (!to) return [];
    const want = familyOf(to.uom);
    const dishPlans: Plan[] = dishRead.map(({ dishId, name, cur, at }) => {
      const drink = dishAsRead(dishId, name, cur);
      const keeps = [...new Set(at.map((i) => drink.lines[i].usablePct).filter((u): u is number => u != null))];
      const off = at.some((i) => cur.lines[i].baseUnit !== want);
      return { owner: { kind: 'dish' as const, id: dishId }, drink, body: linkBody(drink, at, to.id), refused: off ? `not swapped: counted ${COUNTED[want]}` : null, keeps };
    });
    if (!uses.data) return dishPlans;
    const at = new Map<string, Array<{ index: number; baseUnit?: string }>>();
    for (const g of uses.data.groups) for (const l of g.lines) at.set(l.cocktailId, [...(at.get(l.cocktailId) ?? []), l]);
    return uses.data.drinks.flatMap((drink): Plan[] => {
      const lines = at.get(drink.cocktailId);
      if (!lines) return [];
      const off = lines.some((l) => l.baseUnit !== want);
      const keeps = [...new Set(lines.map((l) => drink.lines[l.index]?.usablePct).filter((u): u is number => u != null))];
      const owner = { kind: 'cocktail' as const, id: drink.cocktailId };
      return [{ owner, drink, body: linkBody(drink, lines.map((l) => l.index), to.id), refused: off ? `not swapped: counted ${COUNTED[want]}` : null, keeps }];
    }).concat(dishPlans);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uses.data, dishUses.data, to, from]);

  // Each drink to be swapped: its cost a serve now and after, from the same preview route, four requests at a time.
  useEffect(() => {
    setPreviews({});
    const go = plans.filter((p) => !p.refused);
    if (!go.length) return;
    let live = true;
    const jobs = go.flatMap((p) => {
      const ask = (b: PreviewCostBody | null) => () =>
        b ? recipesApi.previewCost(rid, p.owner, b).catch(() => null) : Promise.resolve(null);
      return [ask(previewBody({ ...p.body, lines: p.drink.lines })), ask(previewBody(p.body))];
    });
    void inFours(jobs).then((r) => {
      if (!live) return;
      const out: Record<string, string> = {};
      go.forEach((p, i) => {
        const [a, b] = [r[2 * i], r[2 * i + 1]];
        out[p.drink.cocktailId] = a && b ? `cost a serve ${costWords(a, say)} -> ${costWords(b, say)}` : UNPREVIEWED;
      });
      setPreviews(out);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plans, rid]);

  const go = plans.filter((p) => !p.refused);
  // Saved without a cost check (r112 inventory-6): named before Confirm, and
  // said again on each saved outcome. Confirm waits until every preview has
  // answered, so a line not yet read is never saved as if it had been.
  const reading = go.some((p) => previews[p.drink.cocktailId] === undefined);
  const unpreviewed = go.filter((p) => previews[p.drink.cocktailId] === UNPREVIEWED).map((p) => p.drink);
  const confirm = async () => {
    if (!from || !to) return;
    setBusy(true);
    setCostUnread(new Set(unpreviewed.map((d) => d.cocktailId)));
    const out = await saveEach(
      rid,
      go.map(({ owner, drink, body }) => ({ owner, drink, body })),
      `${from.name} swapped for ${to.name}`,
      'swap this good',
    );
    setOutcomes(out);
    setBusy(false);
    const ownerOf = new Map(go.map((p) => [p.drink.cocktailId, p.owner]));
    await Promise.all([
      qc.invalidateQueries({ queryKey: looseLinesKey(activeRestaurantId) }),
      qc.invalidateQueries({ queryKey: drinkFiguresKey(activeRestaurantId) }),
      qc.invalidateQueries({ queryKey: dishesKey(activeRestaurantId) }),
      // The drawer's Used in, its dishes and drinks, and the item's figures.
      qc.invalidateQueries({ queryKey: ['inventory', 'item', rid] }),
      // The list's use counts: a swap moves every use off one good and onto another.
      invalidateItemReads(qc, rid),
      ...out.filter((o) => o.ok).map((o) => qc.invalidateQueries({ queryKey: recipeKey(activeRestaurantId, ownerOf.get(o.cocktailId) ?? o.cocktailId) })),
    ]);
  };

  const goDrinks = go.filter((p) => p.owner.kind === 'cocktail').length;
  const goDishes = go.length - goDrinks;
  const swapIn = [goDrinks ? count(goDrinks, 'drink', 'drinks') : null, goDishes ? count(goDishes, 'dish', 'dishes') : null].filter(Boolean).join(' and ');
  return (
    <Sheet
      open
      onClose={onClose}
      label="Swap one shelf good for another in every drink and dish that uses it. Confirm saves a new version of each; closing saves nothing."
      eyebrow="Recipes"
      title="Swap a good"
      closeLabel="Close"
    >
      <p className="cl-note">Each drink and dish keeps its earlier version.</p>
      {!from ? (
        <>
          <p className="cl-said">The good your drinks pour from now</p>
          <ShelfPicker initial="" onPick={(i) => setFrom(i)} onClose={onClose} />
        </>
      ) : (
        <p className="cl-said" data-testid="swap-from">
          Swap out {from.name}{' '}
          <button type="button" className="cl-btn cl-focus" onClick={() => (setFrom(null), setTo(null), setOutcomes([]))} disabled={busy}>
            Choose another
          </button>
        </p>
      )}
      {from && uses.isError ? <p className="cl-note" role="alert">Which drinks use {from.name} could not be read just now.</p> : null}
      {from && uses.data ? (
        <>
          <p className="cl-said" data-testid="swap-uses">
            {uses.data.lineCount
              ? `${count(uses.data.lineCount, 'line', 'lines')} in ${count(uses.data.drinkCount, 'drink', 'drinks')} pour from it.`
              : `No drink's current recipe uses ${from.name}.`}
          </p>
        </>
      ) : null}
      {from && dishUses.isError ? (
        <p className="cl-note" role="alert" data-testid="swap-dishes">
          Which dishes use {from.name} could not be read just now; none is changed here.
        </p>
      ) : from && dishUses.data ? (
        <p className="cl-said" data-testid="swap-dishes">
          {dishRead.length ? `${count(dishRead.length, 'dish uses', 'dishes use')} it.` : `No dish's current recipe uses ${from.name}.`}
          {dishUnread.length ? ` ${dishUnread.join(', ')}: the recipe could not be read, so it is not changed.` : ''}
        </p>
      ) : null}
      {from && (uses.data?.lineCount || dishRead.length) && !to ? (
        <>
          <p className="cl-said">The good to pour instead</p>
          {same ? <p className="cl-note" role="status">That is the good being swapped out; choose another.</p> : null}
          <ShelfPicker
            initial=""
            onPick={(i) => {
              setSame(i.id === from.id);
              if (i.id !== from.id) setTo(i);
            }}
            onClose={onClose}
          />
        </>
      ) : null}
      {to ? (
        <>
          <p className="cl-said" data-testid="swap-to">
            Pour {to.name} instead{' '}
            <button type="button" className="cl-btn cl-focus" onClick={() => (setTo(null), setOutcomes([]))} disabled={busy}>
              Choose another
            </button>
          </p>
          <ul data-testid="swap-plan" style={{ listStyle: 'none', padding: 0 }}>
            {plans.map((p) => (
              <li key={p.drink.cocktailId} data-refused={p.refused ? 'true' : 'false'}>
                {p.drink.name}: {p.refused ?? previews[p.drink.cocktailId] ?? 'reading its cost…'}
                {!p.refused && p.keeps.length ? <span data-testid="swap-keeps">, keeps usable {p.keeps.map((u) => `${u}%`).join(' and ')}</span> : null}
              </li>
            ))}
          </ul>
          {unpreviewed.length ? (
            <p className="cl-note" role="status" data-testid="swap-unpreviewed">
              {unpreviewed.map((d) => d.name).join(', ')}: {unpreviewed.length === 1 ? 'its' : 'their'} cost after the swap could not be
              previewed. Confirm still saves {unpreviewed.length === 1 ? 'it' : 'them'}; what a serve costs is not read until{' '}
              {unpreviewed.length === 1 ? 'it is' : 'they are'} opened.
            </p>
          ) : null}
          <button type="button" className="cl-btn cl-focus" data-testid="swap-confirm" disabled={!go.length || busy || reading} onClick={() => void confirm()}>
            Swap in {swapIn || count(0, 'drink', 'drinks')}
          </button>
        </>
      ) : null}
      {outcomes.length ? (
        <ul role="status" data-testid="swap-outcomes" style={{ listStyle: 'none', padding: 0, margin: '8px 0' }}>
          {outcomes.map((o) => (
            <li key={o.cocktailId} data-ok={o.ok ? 'true' : 'false'}>
              {o.said}
              {o.ok && costUnread.has(o.cocktailId) ? ' Its cost after the swap is not read.' : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </Sheet>
  );
}

/** "Swap a good" on /cocktails, for owners and managers only. */
export default function SwapGood({ manages }: { manages: boolean }) {
  const [open, setOpen] = useState(false);
  if (!manages) return null;
  return (
    <>
      <button type="button" className="cl-btn cl-focus" data-testid="swap-open" onClick={() => setOpen(true)} style={{ marginTop: 8 }}>
        Swap a good
      </button>
      {open ? <SwapSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}
