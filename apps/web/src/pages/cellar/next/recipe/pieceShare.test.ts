/** r112 drinks-g2: a share of a piece is stored as 1/N and read back as N; nothing else is. */
import { describe, expect, it } from 'vitest';
import { PIECE_MAX, costGarnish, garnishUncosted, isPieceShare, pieceAmount, pieceN, pricedShare, readPieceN, wholePieces } from './pieceShare';

describe('pieceShare', () => {
  it('reads 1/12 back as N = 12, and the stored float of it too', () => {
    expect(pieceN(1 / 12)).toBe(12);
    expect(pieceN(0.08333333333333333)).toBe(12);
    expect(pieceN(0.5)).toBe(2);
  });

  it('N = 100 is the floor of a share; 1/101 and a whole piece are not shares', () => {
    expect(pieceN(1 / 100)).toBe(100);
    expect(pieceN(1 / 101)).toBeNull();
    expect(pieceN(1)).toBeNull();
    expect(pieceN(0)).toBeNull();
    expect(pieceN(null)).toBeNull();
  });

  it('1/0.3 is not a piece share, nor is 0.083 typed by hand', () => {
    expect(pieceN(0.3)).toBeNull();
    expect(pieceN(0.083)).toBeNull();
  });

  it('a typed N is a whole number from 1 to 100', () => {
    expect(readPieceN('12')).toBe(12);
    expect(readPieceN(' 1 ')).toBe(1);
    expect(readPieceN('100')).toBe(100);
    for (const bad of ['0', '101', '1.5', '', 'twelve', '-3']) expect(readPieceN(bad)).toBeNull();
  });

  it('only a counted line in each is a share', () => {
    expect(isPieceShare({ role: 'stocked', unit: 'each', qty: 1 / 12 })).toBe(true);
    expect(isPieceShare({ role: 'untracked', unit: 'each', qty: 1 / 12 })).toBe(false);
    expect(isPieceShare({ role: 'stocked', unit: 'g', qty: 1 / 12 })).toBe(false);
  });

  it('prints "1 of 12 from one", "4 of 12" for four serves, and past one piece', () => {
    expect(pieceAmount(1 / 12)).toBe('1 of 12 from one');
    expect(pieceAmount(1 / 12, 4)).toBe('4 of 12 from one');
    expect(pieceAmount(1 / 12, 20)).toBe('20, 12 from one');
    expect(pieceAmount(0.3)).toBeNull();
  });

  it('pulls whole pieces rounded UP: 20 twists at 12 a fruit is 2, 12 is 1, 250 is 21', () => {
    expect(wholePieces(20, 12)).toBe(2);
    expect(wholePieces(12, 12)).toBe(1);
    expect(wholePieces(250, 12)).toBe(21);
  });

  it('says the database prices 1/12 as 83/1000 of a piece (half-up thousandths)', () => {
    expect(pricedShare(12)).toBe(0.083);
    expect(pricedShare(8)).toBe(0.125);
    expect(pricedShare(100)).toBe(0.01);
  });

  it('states the real rounding bound: worst +4.5% at N = 95 over 2..100, within 2.0% to 50 and 1.1% to 24, never 0', () => {
    const err = (n: number) => pricedShare(n) * n - 1;
    const upTo = (max: number) => Math.max(...Array.from({ length: max - 1 }, (_, i) => Math.abs(err(i + 2))));
    const all = Array.from({ length: PIECE_MAX - 1 }, (_, i) => i + 2);
    const worst = all.reduce((a, n) => (Math.abs(err(n)) > Math.abs(err(a)) ? n : a), 2);
    expect(worst).toBe(95);
    expect(err(95)).toBeCloseTo(0.045, 3);
    expect(err(97)).toBeCloseTo(-0.03, 3);
    expect(err(94)).toBeCloseTo(0.034, 3);
    expect(PIECE_MAX).toBe(100);
    expect(upTo(PIECE_MAX)).toBeLessThan(0.0455);
    expect(upTo(50)).toBeLessThan(0.0205);
    expect(upTo(24)).toBeLessThan(0.0115);
    expect(err(12)).toBeCloseTo(-0.004, 3);
    for (const n of all) expect(pricedShare(n)).toBeGreaterThan(0);
  });

  it('a garnish is uncosted unless a counted line carries the whole of it', () => {
    expect(garnishUncosted('Orange twist', [{ role: 'stocked', label: 'Gin' }])).toBe(true);
    expect(garnishUncosted('Orange  TWIST', [{ role: 'stocked', label: 'orange twist' }])).toBe(false);
    expect(garnishUncosted('Lime wheel', [{ role: 'stocked', label: 'Lime' }])).toBe(true);
    expect(garnishUncosted('Orange twist', [{ role: 'untracked', label: 'Orange twist' }])).toBe(true);
    expect(garnishUncosted('  ', [])).toBe(false);
  });

  it('a counted each line is also carried by a longer garnish that holds its whole label ("Orange twist, expressed")', () => {
    const twist = { role: 'stocked', label: 'Orange twist', unit: 'each' };
    expect(garnishUncosted('Orange twist, expressed', [twist])).toBe(false);
    expect(garnishUncosted('Flamed ORANGE  twist', [twist])).toBe(false);
    // a word boundary, not a prefix: "Orange twisted" does not hold the word "twist"
    expect(garnishUncosted('Orange twisted', [twist])).toBe(true);
    // a Lime juice line in ml is the juice, not the garnish
    expect(garnishUncosted('Lime juice wheel', [{ role: 'stocked', label: 'Lime juice', unit: 'ml' }])).toBe(true);
    expect(garnishUncosted('Orange twist, expressed', [{ ...twist, role: 'untracked' }])).toBe(true);
  });

  it('Cost it appends nothing when a counted each line already carries the garnish; it returns that line', () => {
    const make = (label: string) => ({ key: 'new', role: 'stocked', label, unit: 'each' });
    const rows = [{ key: 't', role: 'stocked', label: 'Orange twist', unit: 'each' }];
    const out = costGarnish(rows, 'Orange twist, expressed', make);
    expect(out.rows).toBe(rows);
    expect(out.key).toBe('t');
  });

  it('Cost it appends a line, or turns a pasted not-counted one counted in place', () => {
    let n = 0;
    const make = (label: string) => ({ key: `new${++n}`, role: 'stocked', label, unit: 'each' });
    const a = costGarnish([{ key: 'g', role: 'stocked', label: 'Gin', unit: 'ml' }], ' Orange twist ', make);
    expect(a.rows.map((r) => [r.key, r.role, r.label, r.unit])).toEqual([['g', 'stocked', 'Gin', 'ml'], ['new1', 'stocked', 'Orange twist', 'each']]);
    expect(a.key).toBe('new1');
    const b = costGarnish([{ key: 'p', role: 'untracked', label: 'Orange twist', unit: 'each' }], 'orange twist', make);
    expect(b.rows).toEqual([{ key: 'p', role: 'stocked', label: 'Orange twist', unit: 'each' }]);
    expect(b.key).toBe('p');
  });
});
