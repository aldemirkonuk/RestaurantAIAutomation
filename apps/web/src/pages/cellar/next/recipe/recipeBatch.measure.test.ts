/** r111 drinks-r111-4: the batch box follows the card's measure; the plan, the bottle and the saved spec do not change. */
import { describe, expect, it } from 'vitest';
import { batchAtService, batchConverts, batchHead, batchMl, batchParts, planBatch, type BatchPlan } from './recipeBatch';
import { US_FL_OZ_ML } from './measureDialect';

const ml = (id: string, name: string, qty: number) => ({ id, name, qtyEntered: qty, unitCode: 'ml', qtyBase: qty * 10, baseUnit: 'ml10' });
const plan = (lines: Parameters<typeof planBatch>[0], leftOut: string[] = []): BatchPlan => {
  const a = planBatch(lines, 1, new Set(leftOut), 20, 1000);
  if (a.kind !== 'plan') throw new Error(a.kind);
  return a.plan;
};
// 30 / 30 / 27.5 ml at 20 % water: V 87.5, pour 105 ml, 9 serves in a litre.
const negroni = () => plan([ml('g', 'House London Dry Gin', 30), ml('c', 'Campari', 30), ml('v', 'Vermouth', 27.5)]);
const eighthsOf = (s: string) => {
  const m = /(\d*)([⅛¼⅜½⅝¾⅞]?) oz/.exec(s);
  if (!m) throw new Error(s);
  return Number(m[1] || 0) * 8 + ['', '⅛', '¼', '⅜', '½', '⅝', '¾', '⅞'].indexOf(m[2]);
};

describe('the batch box in the bar\'s measure', () => {
  it('As written and ml read exactly as before', () => {
    const p = negroni();
    for (const m of ['as_written', 'ml'] as const) {
      expect(batchHead(p, m)).toBe('1 l bottle: 9 serves, pour 105 ml.');
      expect(batchParts(p, m)).toBe('House London Dry Gin 270 ml, Campari 270 ml, Vermouth 247 ml, Water 157 ml. 56 ml spare.');
      expect(batchConverts(p, m)).toBe(false);
    }
  });

  it('US oz reads every bottle figure at the true US ounce, floored to the eighth, with ≈ past 0.5 ml', () => {
    const p = negroni();
    // 105 ml is 3.55 US oz: 3½ is 1.49 ml under, so marked. The bottle keeps its own size.
    expect(batchHead(p, 'oz')).toBe('1 l bottle: 9 serves, pour ≈ 3½ oz.');
    // Gin 270 ml: 9⅛ oz is 0.14 ml under, so plain; Vermouth 247 ml floors to 8¼ (not the nearest 8⅜).
    expect(batchParts(p, 'oz')).toBe('House London Dry Gin 9⅛ oz, Campari 9⅛ oz, Vermouth ≈ 8¼ oz, Water ≈ 5¼ oz. ≈ 1⅞ oz spare.');
    expect(batchConverts(p, 'oz')).toBe(true);
    // The plan itself is untouched by the measure.
    expect(p.parts.map((x) => x.ml)).toEqual([270, 270, 247]);
  });

  it('the printed ounces never fill past the bottle', () => {
    const p = negroni();
    const printed = [...p.parts.map((x) => batchMl(x.ml, 'oz')), batchMl(p.waterMl, 'oz')];
    const total = printed.reduce((s, t) => s + (eighthsOf(t) / 8) * US_FL_OZ_ML, 0);
    expect(total).toBeLessThanOrEqual(p.bottleMl);
    for (const [i, x] of p.parts.entries()) expect((eighthsOf(printed[i]) / 8) * US_FL_OZ_ML).toBeLessThanOrEqual(x.ml);
  });

  it('the 0.5 ml threshold, not 0.25: 104 ml is 0.49 ml over 3½ oz and reads plain', () => {
    expect(batchMl(104, 'oz')).toBe('3½ oz');
    expect(batchMl(105, 'oz')).toBe('≈ 3½ oz');
  });

  it('under an eighth stays ml; a dash keeps its typed count; a typed cl is not repeated in oz', () => {
    expect(batchMl(3, 'oz')).toBe('3 ml');
    const p = plan([
      ml('g', 'Gin', 60),
      { id: 'c', name: 'Cointreau', qtyEntered: 2, unitCode: 'cl', qtyBase: 200, baseUnit: 'ml10' },
      { id: 'b', name: 'Bitters', qtyEntered: 2, unitCode: 'dash', qtyBase: 18, baseUnit: 'ml10' },
    ]);
    // 10 serves: Cointreau 200 ml is 6.76 US oz, 6¾ is 0.38 ml under (plain); the dash count stays beside its oz.
    expect(batchParts(p)).toContain('Cointreau 200 ml (20 cl)');
    expect(batchParts(p, 'oz')).toContain('Cointreau 6¾ oz,');
    expect(batchParts(p, 'oz')).toContain('Bitters ≈ ½ oz (20 dashes)');
  });

  it('a line added at service is one serve, read at the jigger like the card', () => {
    const p = plan([ml('g', 'Gin', 45), ml('s', 'Soda', 60)], ['s']);
    expect(batchAtService(p)).toBe('Add at service, each serve: Soda 60 ml.');
    expect(batchAtService(p, 'oz')).toBe('Add at service, each serve: Soda 2 oz.');
  });
});
