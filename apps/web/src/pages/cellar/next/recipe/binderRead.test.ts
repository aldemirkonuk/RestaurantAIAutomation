/** r111 drinks-g4: a pasted spec binder read into proposed drinks. Pure. */
import { describe, expect, it } from 'vitest';
import { BINDER_MAX, matchGroups, readBinder, splitBinder, unreadable } from './binderRead';

const BINDER = `Negroni
30 ml gin
30 ml Campari
30 ml sweet vermouth
Glass: Rocks
Garnish: Orange peel
Method: Stir over ice.
Price: 14

Bitter Sour:
45 ml Campari
25 ml lemon juice
1 dash Angostura`;

describe('readBinder', () => {
  it('a blank line splits drinks; the first line is the name, a trailing colon dropped', () => {
    expect(splitBinder('a\nb\n\n\n c \n')).toEqual([['a', 'b'], ['c']]);
    expect(readBinder(BINDER, []).drinks.map((d) => d.name)).toEqual(['Negroni', 'Bitter Sour']);
  });

  it('Method, Glass and Garnish become fields; every other line goes through parseSpec', () => {
    const [n] = readBinder(BINDER, []).drinks;
    expect(n).toMatchObject({ glass: 'Rocks', garnish: 'Orange peel', method: 'Stir over ice.' });
    expect(n.lines.map((l) => [l.qty, l.unit, l.label, l.confirmed])).toEqual([
      [30, 'ml', 'gin', false],
      [30, 'ml', 'Campari', false],
      [30, 'ml', 'sweet vermouth', false],
    ]);
  });

  it('no price is read: a Price line is neither a field nor a recipe line', () => {
    const [n] = readBinder(BINDER, []).drinks;
    expect(JSON.stringify(n)).not.toMatch(/price|14/i);
    expect(n.lines).toHaveLength(3);
  });

  it('a name whose folded form is on the list, or earlier in the binder, is left out and named, never read over', () => {
    const r = readBinder(`${BINDER}\n\nNEGRONİ\n20 ml gin\n\nbitter  sour\n10 ml gin`, ['  negroni ']);
    expect(r.drinks.map((d) => d.name)).toEqual(['Bitter Sour']);
    expect(r.taken).toEqual(['Negroni', 'NEGRONİ', 'bitter  sour']);
  });

  it(`reads at most ${BINDER_MAX} drinks and counts the rest`, () => {
    const text = Array.from({ length: 43 }, (_, i) => `Drink ${i}\n30 ml gin`).join('\n\n');
    const r = readBinder(text, []);
    expect(r.drinks).toHaveLength(40);
    expect(r.over).toBe(3);
  });

  it('keeps at most 40 lines a drink and says how many were cut', () => {
    const text = `Big\n${Array.from({ length: 43 }, (_, i) => `${i + 1} ml thing${i}`).join('\n')}`;
    const [d] = readBinder(text, []).drinks;
    expect(d.lines).toHaveLength(40);
    expect(d.cut).toBe(3);
  });

  it('keeps parseSpec\'s no-guess rules: a mistyped unit is flagged and cannot be saved as read', () => {
    const [d] = readBinder('Odd\n30 mll gin\n2 limes', []).drinks;
    expect(unreadable(d.lines[0])).toBe(true);
    expect(d.lines[1]).toMatchObject({ qty: 2, unit: 'each' });
    expect(unreadable(d.lines[1])).toBe(false);
  });

  it('asks the shelf once per 60 distinct counted labels', () => {
    const text = Array.from({ length: 3 }, (_, k) => `D${k}\n${Array.from({ length: 40 }, (_, i) => `30 ml good ${k * 40 + i}`).join('\n')}\n30 ml gin`).join('\n\n');
    const groups = matchGroups(readBinder(text, []).drinks);
    expect(groups.map((g) => g.length)).toEqual([60, 60]);
    expect(new Set(groups.flat()).size).toBe(120);
  });
});
