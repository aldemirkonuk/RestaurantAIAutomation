/** The allergen column's words and the check's rule (r36 recipes audit, gap 8). */
import { describe, expect, it } from 'vitest';
import { ALLERGEN_KEYS, allergenSentence, keptFor } from './ListAllergens';
import type { RowAllergens, UnstatedGood } from '../../../../services/api/recipes';

const all = (s: string) => Object.fromEntries(ALLERGEN_KEYS.map((k) => [k, s]));
const row = (status: Record<string, string>, unstatedBy: string[] = []): RowAllergens =>
  ({ readable: true, status: { ...all('free'), ...status }, unstatedBy }) as RowAllergens;

describe('allergenSentence', () => {
  it('names what it contains and may contain, in the sheet’s words', () => {
    expect(allergenSentence(row({ gluten: 'contains', tree_nuts: 'contains', sesame: 'may_contain' }))).toBe(
      'Contains gluten, tree nuts; May contain sesame',
    );
  });

  it('a line that states nothing is named, never read as free', () => {
    expect(allergenSentence(row({ milk: 'not_stated' }, ['Lemons']))).toBe('Not known: Lemons says nothing');
    expect(allergenSentence(row({ milk: 'not_stated' }, ['Lemons', 'Ice']))).toBe('Not known: Lemons, Ice say nothing');
    expect(allergenSentence(row({ gluten: 'contains', milk: 'not_stated' }, ['Lemons']))).toBe('Contains gluten; not known for Lemons');
  });

  it('free of all 14 only when every one is stated free', () => {
    expect(allergenSentence(row({}))).toBe('Free of all 14');
    // No line names itself, yet one allergen is not stated (a recipe with no lines).
    expect(allergenSentence(row({ lupin: 'not_stated' }))).toBe('Not known');
  });

  it('a failed read says so; no recipe says nothing', () => {
    expect(allergenSentence({ readable: false })).toBe('Could not be read');
    expect(allergenSentence(null)).toBeNull();
    expect(allergenSentence(undefined)).toBeNull();
  });
});

describe('keptFor', () => {
  it('hides only a row that states the allergen free', () => {
    expect(keptFor(row({}), 'milk')).toBe(false);
    expect(keptFor(row({ milk: 'contains' }), 'milk')).toBe(true);
    expect(keptFor(row({ milk: 'may_contain' }), 'milk')).toBe(true);
    expect(keptFor(row({ milk: 'not_stated' }, ['Lemons']), 'milk')).toBe(true);
  });

  it('keeps a row with no recipe, an unread row and every row when nothing is checked', () => {
    expect(keptFor(null, 'milk')).toBe(true);
    expect(keptFor(undefined, 'milk')).toBe(true);
    expect(keptFor({ readable: false }, 'milk')).toBe(true);
    expect(keptFor(row({}), '')).toBe(true);
  });
});

describe('allergenSentence through a made line (r111 g5)', () => {
  const goods = (unstatedGoods: UnstatedGood[]) =>
    ({ readable: true, status: all('free'), unstatedBy: ['ignored when goods come'], unstatedGoods }) as RowAllergens;
  it('names the good inside the batch, not the batch', () => {
    expect(allergenSentence(goods([{ name: 'House London Dry Gin', via: 'House infused gin', inventoryId: 'g' }]))).toBe(
      'Not known: House London Dry Gin (in House infused gin) says nothing',
    );
  });
  it('two goods of a batch, then and N more; after what it contains, not known for', () => {
    const stock = ['Carrot', 'Onion', 'Celery'].map((name) => ({ name, via: 'House lamb stock' }));
    expect(allergenSentence(goods(stock))).toBe('Not known: Carrot, Onion and 1 more (in House lamb stock) say nothing');
    const withGluten = { ...goods(stock), status: { ...all('free'), gluten: 'contains' } } as RowAllergens;
    expect(allergenSentence(withGluten)).toBe('Contains gluten; not known for Carrot, Onion and 1 more (in House lamb stock)');
  });
  it('a batch that could not be read says so', () => {
    expect(allergenSentence(goods([{ name: 'Their syrup', unread: true }]))).toBe('Not known: Their syrup could not be read');
    expect(allergenSentence(goods([{ name: 'Salt' }, { name: 'Their syrup', unread: true }]))).toBe('Not known: Salt says nothing; Their syrup could not be read');
  });
});
