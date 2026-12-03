/**
 * Swap a good in every drink (r108 drinks-g10). On /cocktails an owner or
 * manager picks the good a set of recipes pours from, then the one to pour
 * instead; each drink that uses it shows what a serve would cost before and
 * after, from the gateway's own cost preview (four requests at a time), and
 * Confirm saves each drink through its own PUT with `expectedVersionId`
 * (linkLines.ts), so each one keeps its earlier version.
 *
 * Each line keeps its quantity and unit; `inventoryId` and `label` change. A
 * swapped line with a usable share below 100% is asked about once per swap
 * before Confirm (r111 drinks-g5, the S3 ruling): "Keep it for the new good"
 * (the default, the share is sent unchanged) or "Clear it" (sent as null), and
 * the result says which. Keep is the default because a wrong carried share
 * overstates cost (the margin reads low), while a silent drop understates it
 * (the margin reads high, the dangerous direction). A swap with no such line
 * asks nothing. A line measured another way than the new good is counted (ml by
 * volume, g by weight, a piece) is never sent: converting across those would
 * invent a density, so that drink is listed as not swapped. An incomplete
 * cost says how many lines are priced, never a partial sum or 0 (ADR 0051).
 * Dishes that use the good are counted and left alone.
 *
 * Off the shelf (r112 drinks-g1): the 'from' step also lists the goods the
 * drinks pour that /inventory has archived or deleted, read from the figures,
 * and the existing ?linkedTo= read finds their lines (it matches any
 * inventory_id). The 'to' picker stays the active shelf. A drink that also
 * pours a second gone good on its own lines is not sent: the database refuses
 * its save while that line is linked, so it is named "Also pours X, off the
 * shelf: swap that too". A gone good reached through a made component is not
 * swapped here: "Made in the house: open <component> to relink it".
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Sheet } from '../../../../components/mudavym/Sheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { recipesApi, type CostPreview, type LooseDrink, type PreviewCostBody, type SaveRecipeBody, type ShelfItem } from '../../../../services/api/recipes';
import { useHouseMoney, drinkFiguresKey, recipeKey } from './useRecipe';
import ShelfPicker from './ShelfPicker';
import { count, linkBody, looseLinesKey, saveEach, type LinkOutcome } from './linkLines';
import { alsoGone, offShelf } from './goneGoods';
import type { DrinkGood } from '../../../../services/api/recipes';

/** A drink's goods as the figures read them; null when they were not read. */
export type FiguresGoods = Array<{ cocktailId: string; goods?: DrinkGood[] }> | null;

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

interface Plan {
  drink: LooseDrink;
  body: SaveRecipeBody;
  refused: string | null;
  /** The swapped lines that have a usable share below 100%, said by their old label. */
  shares: Array<{ label: string; pct: number }>;
}

/** What a swap does with a swapped line's usable share below 100%: keep it (the default) or clear it. */
export type ShareChoice = 'keep' | 'clear';

/** The distinct "Lime 45%" pairs across a swap's drinks, in the order first met. */
export function shareWords(plans: Array<Pick<Plan, 'shares' | 'refused'>>): string {
  const seen = new Set<string>();
  for (const p of plans) if (!p.refused) for (const x of p.shares) seen.add(`${x.label} ${x.pct}%`);
  return [...seen].join(', ');
}

function SwapSheet({ onClose, figures }: { onClose: () => void; figures: FiguresGoods }) {
  const { activeRestaurantId } = useAuth();
  const rid = activeRestaurantId as string;
  const say = useHouseMoney();
  const qc = useQueryClient();
  const [from, setFrom] = useState<Pick<ShelfItem, 'id' | 'name'> | null>(null);
  // The register builds its figures afresh each render; keyed by content, so the plans (and their previews) are not redone.
  const sig = JSON.stringify(figures);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const gone = useMemo(() => offShelf(figures ?? []), [sig]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const goodsOf = useMemo(() => new Map((figures ?? []).map((f) => [f.cocktailId, f.goods])), [sig]);
  const madeOf = from ? gone.find((g) => g.id === from.id)?.made ?? [] : [];
  const [to, setTo] = useState<ShelfItem | null>(null);
  const [same, setSame] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [outcomes, setOutcomes] = useState<LinkOutcome[]>([]);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [share, setShare] = useState<ShareChoice>('keep');
  const [shareSaid, setShareSaid] = useState<string | null>(null);
  const uses = useQuery({
    queryKey: [...looseLinesKey(activeRestaurantId), 'linked', from?.id ?? null],
    queryFn: () => recipesApi.looseLines(rid, from!.id),
    enabled: Boolean(from && activeRestaurantId),
    retry: false,
  });
  // Busy holds while a save is in flight, then until a read NEWER than the save has landed. invalidateQueries
  // resolves even when the re-read fails (the old data stays), so its promise is not that proof.
  const waiting = savedAt !== null && uses.dataUpdatedAt < savedAt;
  const busy = saving || waiting;

  const plans: Plan[] = useMemo(() => {
    if (!uses.data || !to) return [];
    const want = familyOf(to.uom);
    const at = new Map<string, Array<{ index: number; baseUnit?: string }>>();
    for (const g of uses.data.groups) for (const l of g.lines) at.set(l.cocktailId, [...(at.get(l.cocktailId) ?? []), l]);
    return uses.data.drinks.flatMap((drink) => {
      const lines = at.get(drink.cocktailId);
      if (!lines) return [];
      const off = lines.some((l) => l.baseUnit !== want);
      const indices = lines.map((l) => l.index);
      const swapped = new Set(indices);
      const linked = linkBody(drink, indices, to.id, to.name);
      const body: SaveRecipeBody =
        share === 'clear' ? { ...linked, lines: linked.lines.map((l, i) => (swapped.has(i) ? { ...l, usablePct: null } : l)) } : linked;
      const shares = indices.flatMap((i) => {
        const pct = drink.lines[i]?.usablePct;
        return pct != null && pct < 100 ? [{ label: drink.lines[i].label, pct }] : [];
      });
      const also = alsoGone(goodsOf.get(drink.cocktailId), from?.id ?? '');
      const refused = off
        ? `not swapped: counted ${COUNTED[want]}`
        : also.length
          ? `Also pours ${[...new Set(also.map((g) => g.name))].join(', ')}, off the shelf: swap that too`
          : null;
      return [{ drink, body, refused, shares }];
    });
  }, [uses.data, to, share, goodsOf, from]);

  // Each drink to be swapped: its cost a serve now and after, from the same preview route, four requests at a time.
  useEffect(() => {
    setPreviews({});
    const go = plans.filter((p) => !p.refused);
    if (!go.length) return;
    let live = true;
    const jobs = go.flatMap((p) => {
      const ask = (b: PreviewCostBody | null) => () =>
        b ? recipesApi.previewCost(rid, p.drink.cocktailId, b).catch(() => null) : Promise.resolve(null);
      return [ask(previewBody({ ...p.body, lines: p.drink.lines })), ask(previewBody(p.body))];
    });
    void inFours(jobs).then((r) => {
      if (!live) return;
      const out: Record<string, string> = {};
      go.forEach((p, i) => {
        const [a, b] = [r[2 * i], r[2 * i + 1]];
        const made = p.drink.lines.some((l) => l.role === 'made');
        out[p.drink.cocktailId] =
          a && b
            ? `cost a serve ${costWords(a, say)} -> ${costWords(b, say)}`
            : made
              ? 'its cost could not be previewed: a line is made in the house'
              : 'its cost could not be previewed';
      });
      setPreviews(out);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plans, rid]);

  const go = plans.filter((p) => !p.refused);
  const asks = shareWords(plans);
  const confirm = async () => {
    if (!from || !to) return;
    setSaving(true);
    setShareSaid(null);
    // Busy holds until the reads land: the plans still carry the versionIds read before the save, so a
    // second Confirm in between would 409 on every drink and call a swap that worked a failure.
    try {
      const out = await saveEach(
        rid,
        go.map(({ drink, body }) => ({ drink, body })),
        `${from.name} swapped for ${to.name}`,
        'swap this good',
      );
      // The share is said after the saves, of the drinks that saved only: a refused save changed nothing, so it claims nothing.
      const kept = new Set(out.filter((o) => o.ok).map((o) => o.cocktailId));
      const saved = go.filter((p) => kept.has(p.drink.cocktailId));
      const said = shareWords(saved);
      const whose = saved.length < go.length ? saved.map((p) => p.drink.name).join(', ') : null;
      setShareSaid(
        said
          ? share === 'keep'
            ? `Usable share kept for ${to.name}${whose ? ` on ${whose}` : ''}: ${said}.`
            : `Usable share cleared on the swapped lines${whose ? ` of ${whose}` : ''} (${said}); ${to.name} is counted whole until one is set.`
          : null,
      );
      setOutcomes(out);
      setSavedAt(Date.now());
      await Promise.all([
        qc.invalidateQueries({ queryKey: looseLinesKey(activeRestaurantId) }),
        qc.invalidateQueries({ queryKey: drinkFiguresKey(activeRestaurantId) }),
        ...out.filter((o) => o.ok).map((o) => qc.invalidateQueries({ queryKey: recipeKey(activeRestaurantId, o.cocktailId) })),
      ]);
    } finally {
      setSaving(false);
    }
  };

  const dishes = uses.data?.dishCount ?? 0;
  return (
    <Sheet
      open
      onClose={onClose}
      label="Swap one shelf good for another in every drink that uses it. Confirm saves a new version of each drink; closing saves nothing."
      eyebrow="Recipes"
      title="Swap a good"
      className="cl-sheet"
      closeLabel="Close"
    >
      <p className="cl-note">Each drink keeps its earlier version.</p>
      {!from ? (
        <>
          {gone.length ? (
            <div data-testid="swap-gone">
              <p className="cl-said">Off the shelf</p>
              <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 8px' }}>
                {gone.map((g) => (
                  <li key={g.id} data-testid={`swap-gone-${g.id}`}>
                    {g.drinks ? (
                      <button type="button" className="cl-btn cl-focus" onClick={() => setFrom({ id: g.id, name: g.name })}>
                        {g.name} ({g.gone}) · {count(g.drinks, 'drink', 'drinks')}
                      </button>
                    ) : (
                      <span>
                        {g.name} ({g.gone})
                      </span>
                    )}
                    {g.made.map((m) => (
                      <span key={m} className="cl-note" style={{ display: 'block' }}>
                        Made in the house: open {m} to relink it
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="cl-said">The good your drinks pour from now</p>
          <ShelfPicker initial="" onPick={(i) => setFrom(i)} onClose={onClose} />
        </>
      ) : (
        <p className="cl-said" data-testid="swap-from">
          Swap out {from.name}{' '}
          <button type="button" className="cl-btn cl-focus" onClick={() => (setFrom(null), setTo(null), setOutcomes([]), setSavedAt(null), setShare('keep'))} disabled={busy}>
            Choose another
          </button>
        </p>
      )}
      {madeOf.length ? (
        <p className="cl-note" data-testid="swap-made">
          {madeOf.map((m) => `Made in the house: open ${m} to relink it.`).join(' ')}
        </p>
      ) : null}
      {from && uses.isError ? <p className="cl-note" role="alert">Which drinks use {from.name} could not be read just now.</p> : null}
      {waiting && uses.isError ? (
        <p className="cl-said" role="status" data-testid="swap-reread-failed">
          The drinks could not be read again; close and reopen before the next swap.
        </p>
      ) : null}
      {from && uses.data ? (
        <>
          <p className="cl-said" data-testid="swap-uses">
            {uses.data.lineCount
              ? `${count(uses.data.lineCount, 'line', 'lines')} in ${count(uses.data.drinkCount, 'drink', 'drinks')} pour from it.`
              : `No drink's current recipe uses ${from.name}.`}
          </p>
          {dishes > 0 ? (
            <p className="cl-note" data-testid="swap-dishes">
              {count(dishes, 'dish uses', 'dishes use')} it too; {dishes === 1 ? 'it is' : 'they are'} not changed here.
            </p>
          ) : null}
        </>
      ) : null}
      {from && uses.data?.lineCount && !to ? (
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
            <button type="button" className="cl-btn cl-focus" onClick={() => (setTo(null), setOutcomes([]), setShare('keep'))} disabled={busy}>
              Choose another
            </button>
          </p>
          <ul data-testid="swap-plan" style={{ listStyle: 'none', padding: 0 }}>
            {plans.map((p) => (
              <li key={p.drink.cocktailId} data-refused={p.refused ? 'true' : 'false'}>
                {p.drink.name}: {p.refused ?? previews[p.drink.cocktailId] ?? 'reading its cost…'}
              </li>
            ))}
          </ul>
          {asks ? (
            <fieldset className="cl-swap-share" data-testid="swap-share" disabled={busy}>
              <legend>{asks} usable:</legend>
              <label>
                <input type="radio" name="swap-share" value="keep" checked={share === 'keep'} onChange={() => setShare('keep')} /> Keep it for the new good
              </label>
              <label>
                <input type="radio" name="swap-share" value="clear" checked={share === 'clear'} onChange={() => setShare('clear')} /> Clear it
              </label>
            </fieldset>
          ) : null}
          <button type="button" className="cl-btn cl-focus" data-testid="swap-confirm" disabled={!go.length || busy} onClick={() => void confirm()}>
            Swap in {count(go.length, 'drink', 'drinks')}
          </button>
        </>
      ) : null}
      {outcomes.length && shareSaid ? (
        <p className="cl-note" data-testid="swap-share-said">
          {shareSaid}
        </p>
      ) : null}
      {outcomes.length ? (
        <ul role="status" data-testid="swap-outcomes" style={{ listStyle: 'none', padding: 0, margin: '8px 0' }}>
          {outcomes.map((o) => (
            <li key={o.cocktailId} data-ok={o.ok ? 'true' : 'false'}>
              {o.said}
            </li>
          ))}
        </ul>
      ) : null}
    </Sheet>
  );
}

/** "Swap a good" on /cocktails, for owners and managers only. */
export default function SwapGood({ manages, figures = null }: { manages: boolean; figures?: FiguresGoods }) {
  const [open, setOpen] = useState(false);
  if (!manages) return null;
  return (
    <>
      <button type="button" className="cl-btn cl-focus" data-testid="swap-open" onClick={() => setOpen(true)} style={{ marginTop: 8 }}>
        Swap a good
      </button>
      {open ? <SwapSheet onClose={() => setOpen(false)} figures={figures} /> : null}
    </>
  );
}
