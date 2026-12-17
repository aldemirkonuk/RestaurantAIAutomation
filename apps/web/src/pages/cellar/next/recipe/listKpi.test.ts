/**
 * r113 drinks-g1: the list's sums. Pour cost and margin are weighted by what sold, over only the drinks with a
 * complete cost, a usable price and every till line read.
 */
import { describe, expect, it } from 'vitest';
import type { DrinkFigureRow, ListDrinkSold } from '../../../../services/api/recipes';
import { weightedFor, leftOutSaid, costedCount, givenSaid, earnedFor, leftOutReason, soldBySeveral, type Given } from './listKpi';

const cost = (perServe: number, complete = true) => ({ perServe, perServeExact: perServe, priced: 1, of: 1, complete, partial: 0 });
const fig = (id: string, c: ReturnType<typeof cost> | null, hasRecipe = true): DrinkFigureRow =>
  ({ cocktailId: id, price: 10, hasRecipe, yieldServes: 1, lineCount: 1, cost: c }) as DrinkFigureRow;
const s = (sold: number, given = 0, unreadLines = 0, buttons = 1): ListDrinkSold => ({ sold, given, unreadLines, added: null, recent: [], buttons });
const ex = { basis: 'prices_exclude_tax' } as const;
const say = (n: number) => String(n);

// A: 10% pour cost, 1 serve. B: 30%, 99 serves.
const two = [
  { id: 'a', price: 10 },
  { id: 'b', price: 10 },
];
const twoFigs = new Map([
  ['a', fig('a', cost(1))],
  ['b', fig('b', cost(3))],
]);

describe('the weighted pour cost', () => {
  it('weights each drink by what it sold: 1 serve at 10% and 99 at 30% is 29.8%, not the mean 20%', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(1), b: s(99) }, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 29.8, servesIn: 100, servesSold: 100 });
    // 1 x (10 - 1) + 99 x (10 - 3)
    expect(w.kind === 'weighted' && w.margin).toBe(702);
  });

  it('an unknown cost, a missing price and an unread line never enter the ratio; each is named', () => {
    const drinks = [...two, { id: 'c', price: 10 }, { id: 'd', price: null }, { id: 'e', price: 10 }, { id: 'f', price: 10 }];
    const figs = new Map([...twoFigs, ['c', fig('c', cost(9, false))], ['d', fig('d', cost(1))], ['e', fig('e', cost(9))], ['f', fig('f', null, false)]]);
    const sold = { a: s(1), b: s(99), c: s(50), d: s(20), e: s(7, 0, 1), f: s(3) };
    const w = weightedFor({ drinks, figures: figs, figuresUnread: false, tax: ex, sold, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 29.8, servesIn: 100, servesSold: 180, left: { noCost: 53, noPrice: 20, unread: 7 } });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    expect(leftOutSaid(w.left, say)).toBe('80 serves left out (53 no cost, 20 no price, 7 unread)');
  });

  it('given serves are poured: they add their cost and no revenue (100 sold at 30% plus 100 given is 60%, 400)', () => {
    const one = [{ id: 'b', price: 10 }];
    const figs = new Map([['b', fig('b', cost(3))]]);
    const none = weightedFor({ drinks: one, figures: figs, figuresUnread: false, tax: ex, sold: { b: s(100) }, truncated: false });
    expect(none).toMatchObject({ kind: 'weighted', pct: 30, margin: 700, given: { serves: 0, cost: 0, left: 0 } });
    const w = weightedFor({ drinks: one, figures: figs, figuresUnread: false, tax: ex, sold: { b: s(100, 100) }, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 60, margin: 400, servesIn: 100, given: { serves: 100, cost: 300, left: 0 } });
    expect(givenSaid((w as { given: Given }).given, say, (n) => `£${n}`)).toBe('100 given, cost £300');
  });

  it('given serves with no cost, or with an unread line, are named and never read as free', () => {
    const drinks = [...two, { id: 'c', price: 10 }, { id: 'e', price: 10 }];
    const figs = new Map([...twoFigs, ['c', fig('c', null, false)], ['e', fig('e', cost(9))]]);
    const w = weightedFor({ drinks, figures: figs, figuresUnread: false, tax: ex, sold: { a: s(1), b: s(99), c: s(0, 4), e: s(0, 6, 1) }, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 29.8, margin: 702, given: { serves: 0, cost: 0, left: 10 } });
    expect(givenSaid((w as { given: Given }).given, say, (n) => `£${n}`)).toBe('10 given serves not costed');
  });

  it('only comps poured: the cost is there, never "nothing sold"', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { b: s(0, 50) }, truncated: false });
    expect(w).toMatchObject({ kind: 'average', why: 'nothingSold', given: { serves: 50, cost: 150, left: 0 } });
  });

  it('takes the share against the price less tax, the same rule as the table column', () => {
    const tax = { basis: 'prices_include_tax', ratePct: 25 } as const;
    // net 8; (1 + 3 x 99) / (8 x 100) = 37.25%
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax, sold: { a: s(1), b: s(99) }, truncated: false });
    expect(w).toMatchObject({ kind: 'weighted', pct: 37.3 });
  });

  it('with nothing sold, falls back to the unweighted mean and says why', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: {}, truncated: false });
    expect(w).toMatchObject({ kind: 'average', pct: 20, priced: 2, why: 'nothingSold' });
    const unread = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: null, truncated: false });
    expect(unread).toMatchObject({ kind: 'average', why: 'salesUnread' });
  });

  it('a list read only in part is withheld, never a total over part of it', () => {
    expect(weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(1), b: s(99) }, truncated: true }).kind).toBe('withheld');
  });

  it('prices including tax with no rate say so rather than weigh', () => {
    const tax = { basis: 'prices_include_tax', ratePct: null } as const;
    expect(weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax, sold: { a: s(1) }, truncated: false })).toEqual({ kind: 'noTaxRate', costed: 2 });
  });

  it('counts the fully costed drinks', () => {
    expect(costedCount([...two, { id: 'c', price: 1 }], new Map([...twoFigs, ['c', fig('c', cost(1, false))]]))).toBe(2);
    expect(costedCount(two, null)).toBeNull();
  });
});

/* r114 drinks g5 part B: no till button is "not counted", never "nothing sold". */
describe('till buttons (r114 drinks g5)', () => {
  const none = { a: s(0, 0, 0, 0), b: s(0, 0, 0, 0) };
  it('a house total of 0 with nothing in the window is notCounted, never nothingSold', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: none, truncated: false, buttons: 0 });
    expect(w).toMatchObject({ kind: 'average', why: 'notCounted' });
  });
  it('the same window with buttons on the house is nothingSold', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(0, 0, 0, 1), b: s(0, 0, 0, 0) }, truncated: false, buttons: 1 });
    expect(w).toMatchObject({ kind: 'average', why: 'nothingSold' });
  });
  it('a house total of 0 whose window still holds sales (a button removed later) keeps its figures', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(3, 0, 0, 0), b: s(0, 0, 0, 0) }, truncated: false, buttons: 0 });
    expect(w.kind).toBe('weighted');
  });
  it('a drink with no button and no sale is a fourth left-out reason, counted in drinks', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(4, 0, 0, 1), b: s(0, 0, 0, 0) }, truncated: false, buttons: 1 });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    expect(w.left.noButton).toBe(1);
    expect(leftOutSaid(w.left, (n) => String(n))).toBe('1 drink left out (no till button)');
  });
});

/* r114 drinks g3: the list's Earned column is earnedFor, the Margin earned card's own per-drink term. */
describe('Earned per drink sums to the card (r114 drinks g3)', () => {
  // a: cost 1, sold 3 (+1 given); b: cost 3, sold 7; c: no cost; d: no price; e: an unread line; f: sold 0; g: given only.
  const six = [
    { id: 'a', price: 10 },
    { id: 'b', price: 10 },
    { id: 'c', price: 10 },
    { id: 'd', price: null },
    { id: 'e', price: 10 },
    { id: 'f', price: 10 },
    { id: 'g', price: 10 },
  ];
  const figs = new Map([
    ['a', fig('a', cost(1))],
    ['b', fig('b', cost(3))],
    ['c', fig('c', cost(2, false))],
    ['d', fig('d', cost(2))],
    ['e', fig('e', cost(2))],
    ['f', fig('f', cost(2))],
    ['g', fig('g', cost(2))],
  ]);
  const sold = { a: s(3, 1), b: s(7), c: s(2), d: s(4), e: s(2, 0, 1), f: s(0), g: s(0, 5) };

  it('INVARIANT: the known Earned, less what the given serves cost, sum to the weighted margin', () => {
    const w = weightedFor({ drinks: six, figures: figs, figuresUnread: false, tax: ex, sold, truncated: false, buttons: 7 });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    const known = six.map((d) => earnedFor(d, figs.get(d.id), sold[d.id as keyof typeof sold], ex)).filter((e) => e.kind === 'known');
    const sum = known.reduce((a, e) => a + (e.kind === 'known' ? e.earned : 0), 0);
    // By hand: 3 x (10 - 1) + 7 x (10 - 3) = 76 earned by the drinks sold; a drink's Earned holds no given serve.
    expect(Math.round(sum * 100) / 100).toBe(76);
    // The card's margin also pays for what was given (main's comped-serves rule): 1 x 1 (a) + 5 x 2 (g) = 11.
    expect(w.given.cost).toBe(11);
    expect(Math.round((sum - w.given.cost) * 100) / 100).toBe(w.margin);
    expect(w.margin).toBe(65);
  });

  it('says why an Earned is not known, and a drink that sold 0 earned 0', () => {
    const e = (id: keyof typeof sold) => earnedFor(six.find((d) => d.id === id)!, figs.get(id), sold[id], ex);
    expect(e('c')).toEqual({ kind: 'left', why: 'noCost', serves: 2 });
    expect(e('d')).toEqual({ kind: 'left', why: 'noPrice', serves: 4 });
    expect(e('e')).toEqual({ kind: 'left', why: 'unread', serves: 2 });
    expect(e('f')).toEqual({ kind: 'known', serves: 0, cost: 0, net: 0, earned: 0 });
    expect(earnedFor({ id: 'z', price: 10 }, figs.get('a'), s(0, 0, 0, 0), ex)).toEqual({ kind: 'notCounted' });
  });
});

/* r114 drinks g3 fix: a drink whose only till lines are unreadable is not known, never 0. */
describe('Earned of a drink with only unread lines', () => {
  const figs = new Map([['u', fig('u', cost(1))]]);
  const d = { id: 'u', price: 10 };
  it('is left (unread), not known 0, and the card names the drink', () => {
    expect(earnedFor(d, figs.get('u'), s(0, 0, 2), ex)).toEqual({ kind: 'left', why: 'unread', serves: 0 });
    const w = weightedFor({ drinks: [d, { id: 'k', price: 10 }], figures: new Map([...figs, ['k', fig('k', cost(1))]]), figuresUnread: false, tax: ex, sold: { u: s(0, 0, 2), k: s(4) }, truncated: false, buttons: 2 });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    expect(leftOutSaid(w.left, (n) => String(n))).toBe('1 drink left out (till lines unread)');
  });
});

/* r114 drinks: unread lines hide serves, so a window with none readable is never "nothing sold". */
describe('every till line unreadable (r114 drinks)', () => {
  it('never nothingSold: the unread-only drink makes it noneWeighed', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(0, 0, 3), b: s(0) }, truncated: false });
    expect(w).toMatchObject({ kind: 'average', why: 'noneWeighed', servesSold: 0, left: { unreadDrinks: 1 } });
  });
  it('a window with really nothing sold stays nothingSold', () => {
    const w = weightedFor({ drinks: two, figures: twoFigs, figuresUnread: false, tax: ex, sold: { a: s(0), b: s(0) }, truncated: false });
    expect(w).toMatchObject({ kind: 'average', why: 'nothingSold' });
  });
});

/* r115 drinks walk: the Earned column (g3), the left-out drill (g4) and the "Not counted" rule (g5) came from three PRs.
 * They must say one thing about a drink, or the card, the column and the list disagree. */
describe('Earned column, left-out list and Not counted agree on every drink (r115 drinks walk)', () => {
  const drinks = [
    { id: 'a', price: 10 }, // known
    { id: 'c', price: 10 }, // no cost
    { id: 'd', price: null }, // no price
    { id: 'e', price: 10 }, // unread line
    { id: 'n', price: 10 }, // no till button names it, nothing in the window
    { id: 'z', price: 10 }, // a button names it, sold 0
  ];
  const figs = new Map([
    ['a', fig('a', cost(1))],
    ['c', fig('c', cost(2, false))],
    ['d', fig('d', cost(2))],
    ['e', fig('e', cost(2))],
    ['n', fig('n', cost(2))],
    ['z', fig('z', cost(2))],
  ]);
  const sold = { a: s(3), c: s(2), d: s(4), e: s(2, 0, 1), n: s(0, 0, 0, 0), z: s(0) };

  it('a left-out serve has the same reason in the list as in the Earned column', () => {
    for (const d of drinks) {
      const e = earnedFor(d, figs.get(d.id), sold[d.id as keyof typeof sold], ex);
      const why = leftOutReason(d, figs, sold, ex);
      expect(why, d.id).toBe(e.kind === 'left' ? e.why : null);
    }
  });

  it('a drink no till button names is "Not counted", never 0, and is not in the left-out list', () => {
    expect(earnedFor(drinks[4], figs.get('n'), sold.n, ex)).toEqual({ kind: 'notCounted' });
    expect(leftOutReason(drinks[4], figs, sold, ex)).toBeNull();
    // ...whereas a drink a button names that sold nothing is a true 0.
    expect(earnedFor(drinks[5], figs.get('z'), sold.z, ex)).toEqual({ kind: 'known', serves: 0, cost: 0, net: 0, earned: 0 });
    const w = weightedFor({ drinks, figures: figs, figuresUnread: false, tax: ex, sold, truncated: false, buttons: 5 });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    expect(w.left.noButton).toBe(1);
    expect(w.servesSold).toBe(11); // a 3 + c 2 + d 4 + e 2; n and z add none
    expect(w.margin).toBe(27); // 3 x (10 - 1): the only fully known drink
  });
});

/* r115 drinks-r115-2: sold is serves, so a pitcher's serves are valued at the list price and the card says so. */
describe('a till button that is not 1 serve a sale (r115 drinks-r115-2)', () => {
  // a: 2 pitchers of 4 = 8 serves, list 10, cost 2, whatever the pitcher button charged; b: 5 single serves, cost 3.
  const figs = new Map([['a', fig('a', cost(2))], ['b', fig('b', cost(3))]]);
  const sum = (sold: Record<string, ListDrinkSold>) =>
    two.reduce((t, d) => { const e = earnedFor(d, figs.get(d.id), sold[d.id], ex); return t + (e.kind === 'known' ? e.earned : 0); }, 0);

  it('INVARIANT: 2 sales of a 4-serve button are 8 serves; Earned still sums to the margin, and the note is due', () => {
    const sold = { a: { ...s(8), severalServeLines: 1 }, b: s(5) };
    const w = weightedFor({ drinks: two, figures: figs, figuresUnread: false, tax: ex, sold, truncated: false, buttons: 2 });
    if (w.kind !== 'weighted') throw new Error(w.kind);
    expect(w).toMatchObject({ several: true, servesIn: 13, margin: 99 }); // 8 x (10 - 2) + 5 x (10 - 3)
    expect(sum(sold)).toBe(w.margin);
    expect(w.pct).toBe(23.8); // (16 + 15) / 130
  });

  it('no such button, or an older gateway that does not say: no note; a drink not on the list never raises it', () => {
    expect(soldBySeveral(two, { a: { ...s(8), severalServeLines: 0 }, b: s(5) })).toBe(false);
    expect(soldBySeveral(two, { a: s(8), z: { ...s(4), severalServeLines: 1 } })).toBe(false);
  });
});
