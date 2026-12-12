/**
 * The words the page says a house's goods in.
 *
 * A house that stocks drinks says "cellar", "titles" and "bottles", the way the
 * page always has. A house whose book holds only food and supplies has no
 * cellar and no bottles, so it hears "stock room" and "goods", and the opening
 * sentence does not add kilograms to litres and call the sum bottles. A mixed
 * house (at least one drink and one food or supply) says "goods" and "stock
 * room" but keeps the cellar map and its bottle count, which sums drinks by the
 * bottle only (r111 g4). A house of drinks alone reads exactly as before.
 * Rows not read yet say nothing about the house, so they get the drink words.
 */
import type { GoodKind } from './iv-url';

export type HouseWords = {
  /** "The cellar · Inventory" */
  place: string;
  one: string;
  /** The map view's button. */
  map: string;
  many: string;
  /** The search box's label and hint. */
  search: string;
  /** True when the opening sentence may count bottles. */
  bottles: boolean;
};

export const DRINK_WORDS: HouseWords = {
  place: 'cellar',
  one: 'title',
  map: 'Cellar map',
  many: 'titles',
  search: 'Search titles, producers, grapes, recipes',
  bottles: true,
};

export const GOODS_WORDS: HouseWords = {
  place: 'stock room',
  one: 'good',
  map: 'Stock room map',
  many: 'goods',
  search: 'Search goods, recipes',
  bottles: false,
};

export const MIXED_WORDS: HouseWords = {
  place: 'stock room',
  one: 'good',
  map: 'Cellar map',
  many: 'goods',
  // No "grapes": a house that is mostly food has no grapes to search for. "recipes": the box finds goods by the recipe that uses them.
  search: 'Search goods, producers, recipes',
  bottles: true,
};

/** Goods-only when no listed good is a drink; mixed when drinks and other goods are both listed. */
export function houseWordsFor(kinds: GoodKind[]): HouseWords {
  if (kinds.length === 0) return DRINK_WORDS;
  const drinks = kinds.filter((k) => k === 'drink').length;
  if (drinks === 0) return GOODS_WORDS;
  return drinks === kinds.length ? DRINK_WORDS : MIXED_WORDS;
}
