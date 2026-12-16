/** r114 drinks-g2: the order, the steps, the ends and the swipe's decision. */
import { describe, expect, it } from 'vitest';
import { FIRST_DRINK, LAST_DRINK, endStates, findDrinks, followed, inShownOrder, mayStartSwipe, release, startAt, step } from './atTheBarRules';

const cards = ['Negroni', 'Old Fashioned', 'Café Royal', 'Martini'].map((name, i) => ({ cocktailId: `c${i}`, name }));

describe('the order', () => {
  it('follows the list as shown, not the order the cards came in; a hidden drink is not there', () => {
    expect(inShownOrder(cards, ['c3', 'c0', 'c9']).map((c) => c.name)).toEqual(['Martini', 'Negroni']);
  });
  it('opens on the open row, else the first drink', () => {
    expect(startAt(cards, 'c2')).toBe(2);
    expect(startAt(cards, 'gone')).toBe(0);
    expect(startAt(cards, null)).toBe(0);
  });
});

describe('the steps', () => {
  it('never wraps, and the last drink says so', () => {
    expect(step(3, 4, 'next')).toBe(3);
    expect(step(0, 4, 'prev')).toBe(0);
    expect(step(1, 4, 'next')).toBe(2);
    expect(endStates(3, 4)).toEqual({ canPrev: true, canNext: false, note: LAST_DRINK });
    expect(endStates(0, 4)).toEqual({ canPrev: false, canNext: true, note: null });
    expect(FIRST_DRINK).toBe('First drink on the list');
  });
  it('an empty list has no step and no last-drink line', () => {
    expect(step(0, 0, 'next')).toBe(0);
    expect(endStates(0, 0)).toEqual({ canPrev: false, canNext: false, note: null });
  });
  it('finds a drink by its name folded: accents and case are no matter', () => {
    expect(findDrinks(cards, 'cafe')).toEqual([2]);
    expect(findDrinks(cards, 'MARTI')).toEqual([3]);
    expect(findDrinks(cards, '  ')).toEqual([]);
  });
});

describe('the swipe', () => {
  const ok = { width: 400, velocity: 0, canPrev: true, canNext: true };
  it('commits at a quarter of the width or a flick, and a drag left is Next', () => {
    expect(release({ ...ok, dx: -100 })).toBe('next');
    expect(release({ ...ok, dx: -99 })).toBe('back');
    expect(release({ ...ok, dx: 100 })).toBe('prev');
    expect(release({ ...ok, dx: -20, velocity: -0.5 })).toBe('next');
    expect(release({ ...ok, dx: -20, velocity: 0.9 })).toBe('back');
  });
  it('never steps past an end', () => {
    expect(release({ ...ok, dx: -300, canNext: false })).toBe('back');
    expect(release({ ...ok, dx: 300, canPrev: false })).toBe('back');
  });
  it('follows the finger 1:1 to 64 px, then a third of the rest', () => {
    expect(followed(40)).toBe(40);
    expect(followed(64)).toBe(64);
    expect(followed(164)).toBeCloseTo(94, 6);
    expect(followed(-164)).toBeCloseTo(-94, 6);
  });
  it('starts not within 24 px of the left edge, in a field, a select or under [data-noswipe]', () => {
    document.body.innerHTML = '<div id="a"><input id="i"/><select id="s"></select><div data-noswipe><span id="n"></span></div><p id="p"></p></div>';
    expect(mayStartSwipe(23, document.getElementById('p'))).toBe(false);
    expect(mayStartSwipe(24, document.getElementById('p'))).toBe(true);
    expect(mayStartSwipe(100, document.getElementById('i'))).toBe(false);
    expect(mayStartSwipe(100, document.getElementById('s'))).toBe(false);
    expect(mayStartSwipe(100, document.getElementById('n'))).toBe(false);
  });
});
