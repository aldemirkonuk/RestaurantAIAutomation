/**
 * Drinks that pour a good off the shelf (r112 drinks-g1). Deleting a good in /inventory archives it and checks
 * no recipe; a drink line linked to it is then refused on save until it is linked again. The figures say which
 * goods are gone (`DrinkGood.gone`), so /cocktails can list those drinks and Swap can take a gone good as "from".
 *
 * Only a drink's own line (no `via`) blocks its save. A good reached through a made component blocks the
 * component's save, not the drink's, so it is relinked by opening the component, never swapped here.
 */
import type { DrinkGood } from '../../../../services/api/recipes';

export type Gone = 'archived' | 'deleted';
export type GoneGood = DrinkGood & { inventoryId: string; gone: Gone };

/** The goods off the shelf a drink pours, in recipe order: its own lines and those reached through a made line. */
export function goneIn(goods: DrinkGood[] | undefined | null): GoneGood[] {
  return (goods ?? []).filter((g): g is GoneGood => Boolean(g.inventoryId && g.gone));
}

/** "pours House Gin (archived), Demerara through Demerara syrup (deleted)". */
export function sayGone(goods: GoneGood[]): string {
  return `pours ${goods.map((g) => `${g.name}${g.via ? ` through ${g.via}` : ''} (${g.gone})`).join(', ')}`;
}

/**
 * The gone goods a drink pours on its own lines, other than `fromId`: a save of that drink is refused by the
 * database while any of them is still linked, so a swap of `fromId` alone cannot save it.
 */
export function alsoGone(goods: DrinkGood[] | undefined | null, fromId: string): GoneGood[] {
  return goneIn(goods).filter((g) => !g.via && g.inventoryId !== fromId);
}

export interface OffShelf {
  id: string;
  name: string;
  gone: Gone;
  /** How many drinks pour it on their own lines (these can be swapped). */
  drinks: number;
  /** The made components it is reached through, by name (relinked by opening the component). */
  made: string[];
}

/** Every gone good the drinks pour, once each, by name: the "Off the shelf" list of Swap's 'from' step. */
export function offShelf(rows: Array<{ cocktailId: string; goods?: DrinkGood[] }>): OffShelf[] {
  const by = new Map<string, OffShelf & { seen: Set<string> }>();
  for (const r of rows) {
    for (const g of goneIn(r.goods)) {
      const o = by.get(g.inventoryId) ?? { id: g.inventoryId, name: g.name, gone: g.gone, drinks: 0, made: [], seen: new Set<string>() };
      if (g.via) {
        if (!o.made.includes(g.via)) o.made.push(g.via);
      } else if (!o.seen.has(r.cocktailId)) {
        o.seen.add(r.cocktailId);
        o.drinks += 1;
      }
      by.set(g.inventoryId, o);
    }
  }
  return [...by.values()]
    .map(({ seen: _seen, ...o }) => o)
    .sort((a, b) => a.name.localeCompare(b.name));
}
