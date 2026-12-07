/**
 * The drink's nutrition card: what is in one serve of the SAVED recipe, as the
 * gateway summed it (recipes.service whatIsIn). Nothing is added up here.
 * Unknown reads "unknown for <lines>", never 0; a partial sum reads "at least".
 *
 * Allergens come first (inventory proposal S3, the legal floor), then the
 * figures per serve, then pure alcohol from each line's stated strength.
 *
 * Allergens: the rule the list, the card and the spec book say (allergenRule).
 * A line that states nothing is named; "free" only when all 14 are stated free;
 * nothing recorded says not known; a failed read says so. Never free or blank
 * by default (the round-20 rule, r110 drinks-3, DD-r109-36).
 */
import { Fragment } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { inventoryHref } from '../../../../services/api/itemDishes';
import type { CocktailRecipe, ServeFigure, ServeFigureKey, UnstatedGood } from '../../../../services/api/recipes';
import { ALLERGENS_UNREAD, allergenVerdict } from './allergenRule';
import { recipeWords } from './recipeWords';

const ROWS: Array<[ServeFigureKey, string, string]> = [
  ['energyKcal', 'Energy', 'kcal'],
  ['proteinG', 'Protein', 'g'],
  ['fatG', 'Fat', 'g'],
  ['saturatesG', 'of which saturates', 'g'],
  ['carbohydrateG', 'Carbohydrate', 'g'],
  ['sugarsG', 'of which sugars', 'g'],
  ['saltG', 'Salt', 'g'],
];

/** Ethanol's density, g/ml (EU 1169/2011 Annex XIV works energy from it). */
export const ETHANOL_G_PER_ML = 0.789;

export const names = (list: string[]) => [...new Set(list)].join(', ');
/**
 * One decimal, but two under one gram: the gateway sums to the hundredth
 * (recipe-nutrition.ts round2), and 0.06 g of salt read as "0.1 g" was a
 * two-thirds overstatement (browser walk 2026-11-11). EU 1169/2011's rounding
 * guidance also gives salt under 1 g to 0.01 g.
 */
export const num = (n: number, unit: string) =>
  unit === 'g' && Math.abs(n) < 1
    ? (Math.round(n * 100) / 100).toLocaleString('en-US')
    : (Math.round(n * 10) / 10).toLocaleString('en-US');

/** "at least 66.6 kcal", "178.5 kcal", or null when no line states it. */
export function figureAmount(f: ServeFigure, unit: string): string | null {
  if (f.value === null) return null;
  return `${f.atLeast ? 'at least ' : ''}${num(f.value, unit)} ${unit}`;
}

/** "unknown for Campari, Gin", or null when every line states it. */
export function figureUnknown(f: ServeFigure): string | null {
  return f.missing.length > 0 ? `unknown for ${names(f.missing)}` : null;
}

function figureWords(f: ServeFigure, unit: string): string {
  const amount = figureAmount(f, unit);
  const unknown = figureUnknown(f);
  if (amount === null) return unknown ?? 'not known';
  return unknown ? `${amount}, ${unknown}` : amount;
}

/** "at least 20 ml (15.8 g), unknown for Tonic": the grams sit with the amount they convert. */
export function alcoholGrams(f: ServeFigure): string | null {
  return f.value === null ? null : `${num(f.value * ETHANOL_G_PER_ML, 'g')} g`;
}
function alcoholWords(f: ServeFigure): string {
  const amount = figureAmount(f, 'ml');
  const unknown = figureUnknown(f);
  if (amount === null) return unknown ?? 'not known';
  const said = `${amount} (${alcoholGrams(f)})`;
  return unknown ? `${said}, ${unknown}` : said;
}

/** How many goods a batch names before "and N more" (recipe-nutrition.ts NAMED_PER_BATCH). */
const NAMED_PER_BATCH = 2;

/** A recipe line's good, or the goods of one batch it draws (`via`). */
export type UnstatedPhrase = { via?: string; goods: UnstatedGood[] };

/**
 * The goods that leave an allergen unstated, as the gateway words them (r111
 * g5): the ones that say nothing, and the batches that could not be read.
 * An older gateway sends only words; each is then a good of its own.
 */
export function unstatedPhrases(goods: UnstatedGood[] | undefined, words: string[] | undefined) {
  const list: UnstatedGood[] = goods ?? [...new Set(words ?? [])].map((name) => ({ name }));
  const group = (unread: boolean) => {
    const out: UnstatedPhrase[] = [];
    for (const g of list) {
      if (Boolean(g.unread) !== unread) continue;
      const same = g.via ? out.find((p) => p.via === g.via) : undefined;
      if (same) same.goods.push(g);
      else out.push({ via: g.via, goods: [g] });
    }
    return out;
  };
  const silent = group(false);
  return { silent, unread: group(true), silentCount: silent.reduce((n, p) => n + p.goods.length, 0) };
}

/** "House London Dry Gin (in House infused gin)"; a batch's first two, then "and N more". */
export function phraseWords(p: UnstatedPhrase): string {
  const more = p.goods.length - NAMED_PER_BATCH;
  const shown = p.goods.slice(0, NAMED_PER_BATCH).map((g) => g.name).join(', ');
  return `${shown}${more > 0 ? ` and ${more} more` : ''}${p.via ? ` (in ${p.via})` : ''}`;
}

/** A good's name; for those who may state nutrition, it opens the good in Inventory to fill it. */
function GoodName({ g, mayEdit }: { g: UnstatedGood; mayEdit: boolean }) {
  const inRouter = useInRouterContext();
  if (!mayEdit || !g.inventoryId || g.unread) return <>{g.name}</>;
  const href = inventoryHref(g.inventoryId);
  return inRouter ? (
    <Link to={href} className="cl-focus" data-testid="recipe-whatisin-unstated-good">{g.name}</Link>
  ) : (
    <a href={href} className="cl-focus" data-testid="recipe-whatisin-unstated-good">{g.name}</a>
  );
}

function Phrases({ phrases, mayEdit }: { phrases: UnstatedPhrase[]; mayEdit: boolean }) {
  return (
    <>
      {phrases.map((p, i) => {
        const more = p.goods.length - NAMED_PER_BATCH;
        return (
          <Fragment key={`${p.via ?? ''}:${p.goods[0].name}`}>
            {i > 0 ? ', ' : null}
            {p.goods.slice(0, NAMED_PER_BATCH).map((g, j) => (
              <Fragment key={g.name}>
                {j > 0 ? ', ' : null}
                <GoodName g={g} mayEdit={mayEdit} />
              </Fragment>
            ))}
            {more > 0 ? ` and ${more} more` : null}
            {p.via ? ` (in ${p.via})` : null}
          </Fragment>
        );
      })}
    </>
  );
}

function Allergens({ w, mayEdit }: { w: Extract<NonNullable<CocktailRecipe['whatIsIn']>, { readable: true }>; mayEdit: boolean }) {
  const v = allergenVerdict({ readable: true, status: w.allergens, unstatedBy: w.allergensUnstatedBy });
  if (v.kind === 'free')
    return <p className="cl-note" data-testid="recipe-whatisin-allergens-free">Every ingredient states it is free of the 14 allergens.</p>;
  if (v.kind !== 'stated')
    return (
      <p className="cl-note cl-rcp-note-warn" data-testid="recipe-whatisin-allergens-unknown">
        Allergens not known: nothing is recorded.
      </p>
    );
  // The goods that say nothing, and the batches that could not be read (r111 g5).
  const { silent, unread, silentCount } = unstatedPhrases(w.allergensUnstatedGoods, v.unstatedBy);
  return (
    <>
      {v.stated.length > 0 ? (
        <p className="cl-note" data-testid="recipe-whatisin-allergens">
          {v.stated.map(([a, s]) => `${s === 'contains' ? 'Contains' : 'May contain'} ${a.replace('_', ' ')}`).join('. ')}.
        </p>
      ) : null}
      {silent.length > 0 || unread.length > 0 ? (
        <p className="cl-note cl-rcp-note-warn" data-testid="recipe-whatisin-allergens-unstated">
          No allergen can be ruled out:{' '}
          {silent.length > 0 ? (
            <>
              <Phrases phrases={silent} mayEdit={mayEdit} /> {silentCount === 1 ? 'does' : 'do'} not say what{' '}
              {silentCount === 1 ? 'it contains' : 'they contain'}
            </>
          ) : null}
          {silent.length > 0 && unread.length > 0 ? '; ' : null}
          {unread.length > 0 ? (
            <>
              <Phrases phrases={unread} mayEdit={mayEdit} /> could not be read
            </>
          ) : null}
          .
        </p>
      ) : null}
    </>
  );
}

/**
 * `id` lets the energy and pure-alcohol cards above open this card (r36
 * recipes audit, gap 9): it lands on the section, or on the sentence that
 * says it could not be read, and either takes the focus (tabIndex -1). The
 * ring shows whether the card was opened by key or by mouse (`cl-rcp-target`,
 * r39 walk: a click moved the focus with no ring to show where it went).
 */
/**
 * "Counted through House orgeat, as the house makes it.": a made line's
 * figures and allergens come from its component's recipe (r110 g2). A line
 * named otherwise than its component names the line too.
 */
export function throughWords(through: Array<{ label: string; componentName: string }>): string {
  const parts = [...new Set(through.map((t) => (t.label === t.componentName ? t.componentName : `${t.componentName} (for ${t.label})`)))];
  return `Counted through ${parts.join('; ')}, as the house makes ${parts.length === 1 ? 'it' : 'them'}.`;
}

export default function WhatIsInAServe({
  data,
  unsaved,
  id,
  mayEdit = false,
}: {
  data: CocktailRecipe;
  unsaved: boolean;
  id?: string;
  /** May state a good's nutrition (owner or manager, as PUT item nutrition): a silent good's name opens it. */
  mayEdit?: boolean;
}) {
  if (!data.current) return null;
  const words = recipeWords(data.kind);
  const title = `What is in a ${words.unit}`;
  const w = data.whatIsIn;
  if (w === undefined || w === null || !w.readable) {
    return (
      <p className={id ? 'cl-note cl-rcp-target' : 'cl-note'} role="status" data-testid="recipe-whatisin-unread" id={id} tabIndex={id ? -1 : undefined}>
        {/* Allergens first even here: a failed read is never free and never blank (DD-r109-36). */}
        <span data-testid="recipe-whatisin-allergens-unread">{ALLERGENS_UNREAD}</span>{' '}
        {w && !w.readable && w.sentence ? w.sentence : `${title} was not read here, so nothing about it is shown as known.`}
      </p>
    );
  }
  // A dish says its alcohol only when it has some (a wine sauce); "none" and
  // "unknown for flour" on every plate would be noise (integ/drinks, 1add0f0f9).
  const alcohol = !words.alcohol && !(w.figures.alcoholMl && (w.figures.alcoholMl.value ?? 0) > 0) ? undefined : w.figures.alcoholMl;
  return (
    <section className={id ? 'cl-rcp-nutrition cl-rcp-target' : 'cl-rcp-nutrition'} data-testid="recipe-whatisin" aria-label={title} id={id} tabIndex={id ? -1 : undefined}>
      <h5 className="cl-sec" style={{ margin: '0 0 4px' }}>{title}</h5>
      {unsaved ? <p className="cl-note">This is the saved recipe. Save to count your changes.</p> : null}
      <Allergens w={w} mayEdit={mayEdit} />
      <dl style={{ margin: '6px 0 0', fontSize: 12.5, lineHeight: 1.7 }}>
        {ROWS.map(([k, label, unit]) => (
          <div key={k} data-testid={`recipe-whatisin-${k}`}>
            <dt style={{ display: 'inline' }}>{label}: </dt>
            <dd style={{ display: 'inline', margin: 0 }}>{figureWords(w.figures[k], unit)}</dd>
          </div>
        ))}
        {/* An older gateway sends no alcohol figure: then the row is absent, not 0. */}
        {alcohol ? (
          <div data-testid="recipe-whatisin-alcoholMl">
            <dt style={{ display: 'inline' }}>Pure alcohol: </dt>
            <dd style={{ display: 'inline', margin: 0 }}>{alcoholWords(alcohol)}</dd>
          </div>
        ) : null}
      </dl>
      {w.through && w.through.length > 0 ? (
        <p className="cl-note" data-testid="recipe-whatisin-through">
          {throughWords(w.through)}
        </p>
      ) : null}
      {w.notCounted.length > 0 ? (
        <p className="cl-note" data-testid="recipe-whatisin-notcounted">
          Not counted: {w.notCounted.map((n) => `${n.label} (${n.why})`).join('; ')}.
        </p>
      ) : null}
    </section>
  );
}
