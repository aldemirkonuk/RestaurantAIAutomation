/**
 * Batch for a bottle (r109 drinks-g2): how many serves of a drink fit in one
 * bottle once water stands in for the ice a shake or stir would melt, and
 * what goes in it.
 *
 *   V = a serve's batched volume: the ml-family lines (qty_base in tenths of
 *       a ml) that are not added at service, divided by the serves the
 *       recipe makes.
 *   W = V x p, the water, p from 0 to 40 %.
 *   S = V + W, one pour from the bottle.
 *   serves = floor(C / S), C the bottle in ml.
 *
 * Invariant: serves x S <= C, and the parts as printed (each floored to a
 * whole ml, water included) sum to <= C; what is left is said as spare. In US
 * oz the serves said are re-derived from the printed figures (batchServes).
 * Lines in g or each, and lines the owner leaves out, are added at service.
 *
 * Session's calls (r109): p is an input with presets, because the published
 * ranges disagree (10-25 %); a batched line prints in whole ml, because a
 * batch is measured in a jug and the sum can only be held to C in one unit,
 * with the typed amount beside it when the line was typed in another unit.
 *
 * Measures (r111 drinks-r111-4, the session's call): the sentences follow the
 * card's chip. A share of a piece (r112 drinks-g2, "1 of 12 from one Orange") is a
 * line in each, so it is added at service and printed as its share in every measure.
 * US oz reads every bottle figure at the true US ounce (a batch,
 * measureDialect.ts) and FLOORS it to the eighth, so the invariant above holds
 * in ounces too; a figure under ⅛ oz stays in ml. The bottle keeps its own
 * size ("1 l bottle"), the way it is sold. A line added at service is one
 * serve, so it reads at the jigger like the card. Nothing saved changes.
 *
 * The pour in ml (r113 drinks-r113-1, the session's call): Math.round said
 * 63.6 ml in 700 ml as "11 serves, pour 64 ml", 704 ml against the 699 printed.
 * The serves stay the plan's, and the pour printed is the largest whole ml the
 * printed contents hold that many times, never above the figured pour (batchPourMl),
 * so serves x the printed pour <= the printed contents <= the bottle. It is the
 * figured pour floored unless the parts' own flooring ate into the last serve;
 * then it is a ml under (30/30/27.5 at 20 % in a litre: 9 x 104, not 9 x 105 = 945
 * against 944 printed). Rejected: the oz rule of re-deriving the serves from the
 * printed figures (in ml it drops a serve for a 1 ml loss: 8 serves, not 9, in
 * 11 of 80 common specs); flooring the pour alone (still 1 ml over the printed
 * contents in those specs); a pour in tenths (a jug is not read in tenths). A
 * pour under 1 ml floors to the thousandth instead, since a whole ml would print 0.
 */
import { amountWithUnit, qtyText } from './units';
import { US_FL_OZ_ML, inMeasure, inMlFamily, ozText, type Measure } from './measureDialect';
import { pieceAmount } from './pieceShare';

export interface BatchLine {
  id: string;
  name: string;
  qtyEntered: number;
  unitCode: string;
  qtyBase: number;
  baseUnit: string;
}

export const BOTTLES = [700, 750, 1000, 1750] as const;
export const WATER_PRESETS = [
  { pct: 0, label: 'Shaken to order 0%' },
  { pct: 20, label: 'Stirred 20%' },
  { pct: 25, label: 'Shaken 25%' },
] as const;
export const WATER_MAX = 40;
export const BOTTLE_MAX = 20_000;
export const WATER_SAID = `Water is a percent from 0 to ${WATER_MAX}.`;
export const BOTTLE_SAID = `A bottle is a whole number of ml from 1 to ${BOTTLE_MAX.toLocaleString('en-US')}.`;

/** Float slack: qty_base is whole tenths and p one decimal, so a true value is never this close below an integer. */
const EPS = 1e-9;

/** "45" or "12,5" to a percent from 0 to 40, else null. */
export function readWater(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,2}(?:[.,]\d)?$/.test(s)) return null;
  const n = Number(s.replace(',', '.'));
  return n >= 0 && n <= WATER_MAX ? n : null;
}

/** A bottle typed in whole ml, else null. */
export function readBottle(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,5}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= BOTTLE_MAX ? n : null;
}

/** "70 cl", "1 l", "1.75 l", "900 ml". */
export function bottleWords(ml: number): string {
  if (ml % 1000 === 0) return `${ml / 1000} l`;
  if (ml > 1000 && ml % 10 === 0) return `${ml / 1000} l`;
  if (ml % 10 === 0) return `${ml / 10} cl`;
  return `${ml} ml`;
}

export interface BatchPart {
  id: string;
  name: string;
  /** Whole ml in the bottle, floored. */
  ml: number;
  /** The typed amount for the batch when the line was not typed in ml ("18 dashes"), else null. */
  typed: string | null;
  /** The unit the line was typed in. */
  unit: string;
}

export interface BatchPlan {
  bottleMl: number;
  waterPct: number;
  /** One pour, in ml, unrounded. */
  pourMl: number;
  serves: number;
  parts: BatchPart[];
  waterMl: number;
  spareMl: number;
  /** Lines not in the bottle, with their amount for one serve. */
  atService: { id: string; name: string; amount: string; qty: number; unit: string; piece?: boolean }[];
}

export type BatchAnswer =
  | { kind: 'plan'; plan: BatchPlan }
  | { kind: 'nothing' }
  | { kind: 'too-big'; pourMl: number };

/**
 * The batch, or why there is none: nothing batched by volume, or one pour is
 * more than the bottle holds. `leftOut` holds the ids added at service.
 */
export function planBatch(
  lines: BatchLine[],
  yieldServes: number,
  leftOut: ReadonlySet<string>,
  waterPct: number,
  bottleMl: number,
): BatchAnswer {
  const per = Math.max(1, yieldServes);
  const kept = lines.filter((l) => l.baseUnit === 'ml10' && !leftOut.has(l.id) && Number.isFinite(l.qtyBase) && l.qtyBase > 0);
  const keptIds = new Set(kept.map((l) => l.id));
  const atService = lines
    .filter((l) => !keptIds.has(l.id))
    .map((l) => {
      const share = l.unitCode === 'each' ? pieceAmount(l.qtyEntered, 1 / per) : null;
      const amount = share ? `${share} ${l.name}` : amountWithUnit(l.qtyEntered / per, l.unitCode as never);
      return { id: l.id, name: l.name, amount, qty: l.qtyEntered / per, unit: l.unitCode, ...(share ? { piece: true } : {}) };
    });
  const v = kept.reduce((s, l) => s + l.qtyBase / 10 / per, 0);
  if (v <= 0) return { kind: 'nothing' };
  const w = (v * waterPct) / 100;
  const pour = v + w;
  let serves = Math.floor(bottleMl / pour + EPS);
  while (serves > 0 && serves * pour > bottleMl + EPS) serves -= 1;
  if (serves < 1) return { kind: 'too-big', pourMl: pour };
  const parts = kept.map((l) => ({
    id: l.id,
    name: l.name,
    ml: Math.floor(((l.qtyBase / 10) * serves) / per + EPS),
    typed: l.unitCode === 'ml' ? null : amountWithUnit((l.qtyEntered * serves) / per, l.unitCode as never),
    unit: l.unitCode,
  }));
  const waterMl = Math.floor(w * serves + EPS);
  const used = parts.reduce((s, p) => s + p.ml, 0) + waterMl;
  return {
    kind: 'plan',
    plan: { bottleMl, waterPct, pourMl: pour, serves, parts, waterMl, spareMl: bottleMl - used, atService },
  };
}

/** A bottle figure in the chosen measure: whole ml, or US oz floored to the eighth (under ⅛ oz stays ml). */
export function batchMl(ml: number, m: Measure = 'as_written'): string {
  if (m !== 'oz' || ml < US_FL_OZ_ML / 8) return `${qtyText(ml)} ml`;
  return ozText(ml, US_FL_OZ_ML, true);
}

/** The ml a bottle figure prints as in `m`, as a number: what `batchMl` says, so the sentences can be checked against each other. */
function printedMl(ml: number, m: Measure): number {
  if (m !== 'oz' || ml < US_FL_OZ_ML / 8) return ml;
  return (Math.max(1, Math.floor((ml / US_FL_OZ_ML) * 8 + EPS)) / 8) * US_FL_OZ_ML;
}

/**
 * The serves the sentences say. In ml they are the plan's. In US oz each part, the water and the pour floor to an eighth on
 * their own, so the bottle filled as printed can hold less than the plan's serves x the printed pour; the serves said are then
 * what the printed contents hold of the printed pour (never more than the plan's), so "N serves" is true of the figures beside it.
 */
export function batchServes(p: BatchPlan, m: Measure = 'as_written'): number {
  if (m !== 'oz') return p.serves;
  const held = p.parts.reduce((s, x) => s + printedMl(x.ml, m), 0) + printedMl(p.waterMl, m);
  return Math.min(p.serves, Math.floor(held / printedMl(p.pourMl, m) + EPS));
}

/** The pour said in ml: the largest whole ml (a thousandth under 1 ml) that is <= the figured pour and that the printed contents hold the plan's serves times. */
export function batchPourMl(p: BatchPlan): number {
  const held = p.parts.reduce((s, x) => s + x.ml, 0) + p.waterMl;
  // Each printed part is floored, so held <= serves x the figured pour, and x is never above it.
  const x = held / p.serves;
  return x >= 1 ? Math.floor(x + EPS) : Math.floor(x * 1000 + EPS) / 1000;
}

/** "1 l bottle: 9 serves, pour 108 ml." */
export function batchHead(p: BatchPlan, m: Measure = 'as_written'): string {
  const pour = m === 'oz' ? batchMl(p.pourMl, m) : `${qtyText(batchPourMl(p))} ml`;
  const n = batchServes(p, m);
  return `${bottleWords(p.bottleMl)} bottle: ${n} ${n === 1 ? 'serve' : 'serves'}, pour ${pour}.`;
}

/** "Gin 270 ml, Bitters 8 ml (18 dashes), Water 162 ml. 28 ml spare." Outside As written, a typed volume is not repeated. */
export function batchParts(p: BatchPlan, m: Measure = 'as_written'): string {
  const typed = (x: BatchPart) => (x.typed && (m === 'as_written' || !inMlFamily(x.unit)) ? ` (${x.typed})` : '');
  const parts = p.parts.map((x) => `${x.name} ${batchMl(x.ml, m)}${typed(x)}`);
  if (p.waterMl > 0) parts.push(`Water ${batchMl(p.waterMl, m)}`);
  return `${parts.join(', ')}.${p.spareMl > 0 ? ` ${batchMl(p.spareMl, m)} spare.` : ''}`;
}

/** "Add at service: Soda 60 ml, Orange twist 1 each." for one serve; null when nothing is. */
export function batchAtService(p: BatchPlan, m: Measure = 'as_written'): string | null {
  if (!p.atService.length) return null;
  return `Add at service, each serve: ${p.atService.map((x) => (x.piece ? x.amount : `${x.name} ${m === 'as_written' ? x.amount : inMeasure(x.qty, x.unit, m)}`)).join(', ')}.`;
}

/** True when the chosen measure changes any batch sentence: the box then carries the card's "Converted" foot. */
export const batchConverts = (p: BatchPlan, m: Measure) =>
  m !== 'as_written' && (batchHead(p, m) !== batchHead(p) || batchParts(p, m) !== batchParts(p) || batchAtService(p, m) !== batchAtService(p));
