/** r109 drinks-g3: a shift's pull list. Summed exactly per (good, unit), rounded once and up; unlinked lines never summed. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { CardComponent, DrinkCard } from '../../../../services/api/recipes';
import { houseDay, keepPlan, makeWords, planKey, planPrep, planWas, pullWords, readPlan, readServes } from './prepPlan';

type L = DrinkCard['lines'][number];
const stocked = (label: string, inventoryId: string | null, qtyBase: number, extra: Partial<L> = {}): L => ({
  label, qty: qtyBase / 10, unit: 'ml', name: inventoryId ? `${label} (shelf)` : null, role: 'stocked', inventoryId, componentId: null, qtyBase, baseUnit: 'ml10', usablePct: null, ...extra,
});
const card = (cocktailId: string, name: string, lines: L[], yieldServes = 1): DrinkCard => ({
  cocktailId, name, section: null, glass: null, method: null, garnish: null, yieldServes, version: 1, versionDate: null, lines, allergens: { readable: false },
});

const negroni = card('n', 'Negroni', [stocked('Gin', 'gin', 300), stocked('Lime juice', null, 250), stocked('Syrup', null, 100, { role: 'made', componentId: 'syr' })]);
const sling = card('s', 'Red Sling', [stocked('Gin', 'gin', 450), stocked('lime  juice', null, 200), stocked('Soda', null, 600, { role: 'untracked' })]);
const syrup: CardComponent = { id: 'syr', name: 'House syrup', yieldQtyBase: 2500, yieldBaseUnit: 'ml10' };

describe('planPrep', () => {
  it('2 drinks x 12 serves: gin summed across drinks, the syrup in whole batches', () => {
    const p = planPrep([negroni, sling], [syrup], { n: 12, s: 12 });
    expect(p.planned).toBe(24);
    expect(p.pull.map((r) => [r.name, pullWords(r.base, r.baseUnit), r.drinks])).toEqual([['Gin (shelf)', '900 ml', ['Negroni', 'Red Sling']]]);
    expect(makeWords(p.make[0])).toBe('House syrup: 1 batch (120 ml needed, one makes 250 ml)');
    expect(planPrep([negroni], [syrup], { n: 30 }).make[0].batches).toBe(2);
  });

  it('an unlinked line is never summed into a good, and is named once with its drinks', () => {
    const p = planPrep([negroni, sling], [syrup], { n: 12, s: 12 });
    expect(p.notLinked).toEqual([{ label: 'Lime juice', drinks: ['Negroni', 'Red Sling'], firstDrinkId: 'n' }]);
    expect(p.pull.every((r) => !/lime/i.test(r.name))).toBe(true);
    expect(p.notCounted).toEqual([{ label: 'Soda', drinks: ['Red Sling'], firstDrinkId: 's' }]);
  });

  it('a good in two families stays two rows', () => {
    const weighed = card('w', 'Sugar rim', [stocked('Sugar', 'sug', 5000, { baseUnit: 'mg', unit: 'g' })]);
    const poured = card('p', 'Sugar water', [stocked('Sugar', 'sug', 100)]);
    const p = planPrep([weighed, poured], [], { w: 2, p: 2 });
    expect(p.pull.map((r) => pullWords(r.base, r.baseUnit)).sort()).toEqual(['10 g', '20 ml']);
  });

  it('45% usable pulls 2.22 times the amount', () => {
    const p = planPrep([card('l', 'Gimlet', [stocked('Limes', 'lime', 250, { usablePct: 45 })])], [], { l: 4 });
    expect(p.pull[0].base / 1000).toBeCloseTo(100 / 45, 6);
    expect(pullWords(p.pull[0].base, 'ml10')).toBe('223 ml');
  });

  it('rounds once at the end and up, never per line: 10.2 ml twice is 21 ml, not 22', () => {
    const a = card('a', 'A', [stocked('Bitters', 'bit', 102)]);
    const b = card('b', 'B', [stocked('Bitters', 'bit', 102)]);
    expect(pullWords(planPrep([a, b], [], { a: 1, b: 1 }).pull[0].base, 'ml10')).toBe('21 ml');
  });

  it('a recipe making 4 is planned per serve; a component with no yield, or one in another family, says so', () => {
    const big = card('b', 'Punch', [stocked('Rum', 'rum', 4000), stocked('Syrup', null, 1000, { role: 'made', componentId: 'syr' })], 4);
    const p = planPrep([big], [{ ...syrup, yieldQtyBase: null, yieldBaseUnit: null }], { b: 12 });
    expect(pullWords(p.pull[0].base, 'ml10')).toBe('1200 ml');
    expect(makeWords(p.make[0])).toBe('House syrup: yield not set: 300 ml needed');
    expect(planPrep([big], [{ ...syrup, yieldBaseUnit: 'mg' }], { b: 12 }).make[0].batches).toBeNull();
  });

  it('a drink planned at 0 adds nothing; serves read 0 to 999', () => {
    expect(planPrep([negroni], [syrup], { n: 0 }).pull).toEqual([]);
    expect([readServes(''), readServes('12'), readServes('1000'), readServes('1.5')]).toEqual([0, 12, null, null]);
  });
});

describe('the house day (r110 drinks-g5)', () => {
  it('23:30 UTC on the 27th is already the 28th in an Istanbul house, and still the 27th in New York', () => {
    const at = new Date('2026-11-27T23:30:00Z');
    expect(houseDay('Europe/Istanbul', at)).toBe('2026-11-28');
    expect(houseDay('America/New_York', at)).toBe('2026-11-27');
  });

  it('with no zone, or one this device cannot resolve, it is the browser day, never none', () => {
    const at = new Date('2026-11-27T12:00:00Z');
    const local = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
    expect(houseDay(undefined, at)).toBe(local);
    expect(houseDay(null, at)).toBe(local);
    expect(houseDay('Not/AZone', at)).toBe(local);
  });
});

describe('a plan kept under the browser day (r110 drinks-g5)', () => {
  const house = planKey('h1', '2026-11-28');
  const browser = planKey('h1', '2026-11-27');
  beforeEach(() => window.localStorage.clear());

  it('is read once for the house day, then moved to it', () => {
    keepPlan(browser, { n: '12' });
    expect(readPlan(house, browser)).toEqual({ n: '12' });
    expect(planWas(house)).toEqual({ n: '12' });
    expect(planWas(browser)).toEqual({});
    expect(window.localStorage.getItem(browser)).toBeNull();
  });

  it('never overwrites serves already kept for the house day', () => {
    keepPlan(house, { n: '3' });
    keepPlan(browser, { n: '12' });
    expect(readPlan(house, browser)).toEqual({ n: '3' });
    expect(planWas(browser)).toEqual({ n: '12' });
  });

  it('is left alone when the two days are one', () => {
    keepPlan(browser, { n: '5' });
    expect(readPlan(browser, browser)).toEqual({ n: '5' });
    expect(planWas(browser)).toEqual({ n: '5' });
  });
});

describe('a share of a piece pulls whole fruit rounded up (r112 drinks-g2)', () => {
  const twist = (qtyBase: number, qty: number): L => ({ ...stocked('Orange twist', 'orange', qtyBase), qty, unit: 'each', baseUnit: 'each_milli', name: 'Orange' });
  it('20 twists at 12 a fruit pull 2 oranges, for 20 serves at 1 of 12', () => {
    const p = planPrep([card('o', 'Old Fashioned', [twist(83, 1 / 12)])], [], { o: 20 });
    expect(p.pull).toEqual([expect.objectContaining({ inventoryId: 'orange', baseUnit: 'each_milli', pieces: 20, shareOf: 12 })]);
    expect(pullWords(p.pull[0].base, p.pull[0].baseUnit)).toBe('2 each');
  });
  it('two drinks cutting the same fruit differently name no single N (the 1 of N is dropped, never guessed)', () => {
    const p = planPrep([card('a', 'A', [twist(83, 1 / 12)]), card('b', 'B', [twist(125, 1 / 8)])], [], { a: 6, b: 8 });
    expect(p.pull[0].pieces).toBe(14);
    expect(p.pull[0].shareOf).toBeNull();
    expect(planPrep([card('a', 'A', [twist(83, 1 / 12)]), card('c', 'C', [twist(83, 1 / 12)])], [], { a: 6, c: 8 }).pull[0].shareOf).toBe(12);
  });
  it('sums from the exact 1/N, not qty_base: 12 twists are 1 orange, 3000 are 250 (qty_base would say 249)', () => {
    expect(pullWords(planPrep([card('o', 'Old Fashioned', [twist(83, 1 / 12)])], [], { o: 12 }).pull[0].base, 'each_milli')).toBe('1 each');
    const many = planPrep([card('a', 'A', [twist(83, 1 / 12)]), card('b', 'B', [twist(83, 1 / 12)]), card('c', 'C', [twist(83, 1 / 12)]), card('d', 'D', [twist(83, 1 / 12)])], [], { a: 750, b: 750, c: 750, d: 750 });
    expect(pullWords(many.pull[0].base, 'each_milli')).toBe('250 each');
    expect(many.pull[0].pieces).toBe(3000);
  });
  it('a share made on the sheet carries no usable share: 12 twists are 1 orange', () => {
    const p = planPrep([card('o', 'Old Fashioned', [{ ...twist(83, 1 / 12), usablePct: null }])], [], { o: 12 });
    expect(pullWords(p.pull[0].base, 'each_milli')).toBe('1 each');
  });
  it('a half lime at 80% usable pulls what the cost buys: 40 serves are 25 limes, a 0.6 line 30', () => {
    const half = planPrep([card('m', 'Mojito', [{ ...twist(500, 0.5), label: 'Lime', usablePct: 80 }])], [], { m: 40 });
    expect(pullWords(half.pull[0].base, 'each_milli')).toBe('25 each');
    const six = planPrep([card('m', 'Mojito', [{ ...twist(600, 0.6), label: 'Lime', usablePct: 80 }])], [], { m: 40 });
    expect(pullWords(six.pull[0].base, 'each_milli')).toBe('30 each');
  });
  it('a whole piece line has no pieces count and pulls as before', () => {
    const p = planPrep([card('o', 'Old Fashioned', [twist(1000, 1)])], [], { o: 3 });
    expect(p.pull[0]).not.toHaveProperty('pieces');
    expect(pullWords(p.pull[0].base, 'each_milli')).toBe('3 each');
  });
});
