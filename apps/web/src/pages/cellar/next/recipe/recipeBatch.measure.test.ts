/** r111 drinks-r111-4: the batch box follows the card's measure; the plan, the bottle and the saved spec do not change. */
import { describe, expect, it } from 'vitest';
import { batchAtService, batchConverts, batchHead, batchMl, batchParts, batchPourMl, batchServes, planBatch, type BatchPlan } from './recipeBatch';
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
  it('As written and ml read alike; the pour is what the printed contents hold 9 times (r113: 944 ml printed, so 104, not 105)', () => {
    const p = negroni();
    for (const m of ['as_written', 'ml'] as const) {
      expect(batchHead(p, m)).toBe('1 l bottle: 9 serves, pour 104 ml.');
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

  // Walk W (r111): each oz figure floors on its own, so the bottle filled as printed can hold less than the ml plan's
  // serves x the printed pour. The serves said in oz come from the printed figures.
  it('the serves said in oz are held by the printed ounces: serves x printed pour never passes the printed contents', () => {
    const ozMl = (t: string) => (eighthsOf(t) / 8) * US_FL_OZ_ML;
    const specs: Array<[number[], number, number]> = [];
    for (const parts of [[22.5, 22.5, 22.5], [45, 22.5, 22.5], [30, 30, 27.5], [50, 25, 20], [60, 15, 15]]) {
      for (const pct of [0, 10, 20, 25]) for (const bottle of [700, 750, 1000, 1750]) specs.push([parts, pct, bottle]);
    }
    for (const [parts, pct, bottle] of specs) {
      const a = planBatch(parts.map((q, i) => ml(`l${i}`, `P${i}`, q)), 1, new Set(), pct, bottle);
      if (a.kind !== 'plan') continue;
      const p = a.plan;
      const held = [...p.parts.map((x) => batchMl(x.ml, 'oz')), ...(p.waterMl > 0 ? [batchMl(p.waterMl, 'oz')] : [])].reduce((t, x) => t + ozMl(x), 0);
      const pour = ozMl(batchMl(p.pourMl, 'oz'));
      const n = batchServes(p, 'oz');
      expect(n * pour, `${parts} @${pct}% in ${bottle}`).toBeLessThanOrEqual(held + 1e-6);
      expect(n).toBeLessThanOrEqual(p.serves);
      expect(batchHead(p, 'oz')).toContain(`${n} ${n === 1 ? 'serve' : 'serves'}`);
      // ml readings keep the plan's serves; the ml pour fits the printed ml (r113 drinks-r113-1) and is at most a ml or so under.
      expect(batchServes(p, 'ml')).toBe(p.serves);
      expect(batchServes(p)).toBe(p.serves);
      const heldMl = p.parts.reduce((t, x) => t + x.ml, 0) + p.waterMl;
      const pourMl = batchPourMl(p);
      expect(p.serves * pourMl, `ml ${parts} @${pct}% in ${bottle}`).toBeLessThanOrEqual(heldMl);
      expect(pourMl).toBeLessThanOrEqual(p.pourMl);
      expect(pourMl).toBeGreaterThanOrEqual(Math.floor(p.pourMl) - Math.ceil((p.parts.length + 1) / p.serves));
      expect(batchHead(p, 'ml')).toContain(`${p.serves} ${p.serves === 1 ? 'serve' : 'serves'}, pour ${pourMl} ml.`);
    }
  });

  it('22.5 / 22.5 / 22.5 ml at 10 % in a litre says 12 serves in oz (13 would leave the last one short), 13 in ml', () => {
    const a = planBatch([ml('a', 'A', 22.5), ml('b', 'B', 22.5), ml('c', 'C', 22.5)], 1, new Set(), 10, 1000);
    if (a.kind !== 'plan') throw new Error(a.kind);
    expect(batchHead(a.plan)).toBe('1 l bottle: 13 serves, pour 74 ml.');
    expect(batchHead(a.plan, 'oz')).toBe('1 l bottle: 12 serves, pour 2½ oz.');
  });
});
