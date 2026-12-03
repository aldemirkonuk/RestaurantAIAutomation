/**
 * What an earlier version differs by from the current one (r109 drinks-g4).
 * Pure.
 *
 * Lines are paired, in order of preference:
 *   1. by what they draw: a linked stocked line by its good, a made line by
 *      its component, any other line by its folded name (the gateway's
 *      name-fold rule: case, spaces, the dotless ı and accents). Inside one
 *      key, duplicates pair in position order;
 *   2. a line left over pairs with one left over on the other side that has
 *      the same folded label, whatever its role: the label survives a link and
 *      a switch between counted and not counted, so a line that gained a good
 *      (or lost it) reads as changed, never as one removed and one added;
 *   3. a stocked line left over pairs with a stocked line left over on the
 *      other side of the same amount, in position order: a good swapped for
 *      another reads as changed, never as one removed and one added. Leftovers
 *      of different amounts are not a swap; they stay removed and added.
 * Whatever is still alone is added (only in the current) or taken out (only
 * in the earlier one). Serves, glass, garnish and method are said too.
 *
 * Pairing ignores where a line sits, so a reorder alone would read as all
 * "same". When the paired lines' relative order differs, one more item says
 * the build order changed, earlier names to current names (r111 drinks-g1).
 *
 * A cost difference is said only when both costs are complete, and both are
 * at today's prices (readVersion and getRecipe price alike), so it compares
 * the recipes, never price movement over time.
 */
import type { RecipeCost, RecipeLine, RecipeVersion } from '../../../../services/api/recipes';
import { amountWithUnit } from './units';

type Line = Pick<RecipeLine, 'role' | 'inventoryId' | 'componentId' | 'label' | 'itemName' | 'componentName' | 'qtyEntered' | 'unitCode' | 'position'> & {
  usablePct?: number | null;
};
type Version = Pick<RecipeVersion, 'yieldServes' | 'glass' | 'garnish' | 'method'> & { lines: Line[] };

export type LineDiff =
  | { kind: 'same'; text: string }
  | { kind: 'changed'; text: string }
  | { kind: 'added'; text: string }
  | { kind: 'removed'; text: string };

/** The gateway's name fold (apps/api-gateway/src/recipes/name-fold.ts), so a line pairs by name as it links. */
export function foldName(s: string): string {
  return s
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC');
}

function keyOf(l: Line): string {
  if (l.role === 'stocked' && l.inventoryId) return `g:${l.inventoryId}`;
  if (l.role === 'made' && l.componentId) return `c:${l.componentId}`;
  return `n:${foldName(l.label)}`;
}

const nameOf = (l: Line) => (l.role === 'made' ? l.componentName : l.itemName) ?? l.label;
const amountOf = (l: Line) => amountWithUnit(Number(l.qtyEntered), l.unitCode as never);
const usableOf = (l: Line) => (l.role === 'stocked' && l.usablePct != null && l.usablePct < 100 ? l.usablePct : null);
const usableWords = (u: number | null) => (u == null ? 'all of it' : `${u}%`);

/** A change of role in its own words: made in the house, from the shelf, not counted, or counted. */
function roleWords(was: Line, now: Line): string {
  if (now.role === 'untracked') return 'now not counted';
  if (now.role === 'made') return 'now made in the house';
  return was.role === 'untracked' ? 'now counted' : 'now from the shelf';
}

/** "Gin 50 ml, now 45 ml"; "Plymouth gin 50 ml, now Tanqueray gin"; null when nothing differs. */
function changeWords(was: Line, now: Line): string | null {
  // A change of role is said in its own words (roleWords); the name beside it is the line's own, not a swap.
  const swapped = was.role === now.role && (keyOf(was) !== keyOf(now) || foldName(nameOf(was)) !== foldName(nameOf(now)));
  const moved = amountOf(was) !== amountOf(now);
  const parts: string[] = [];
  if (swapped || moved) {
    parts.push(`${nameOf(was)} ${amountOf(was)}, now ${[swapped ? nameOf(now) : null, moved ? amountOf(now) : null].filter(Boolean).join(' ')}`);
  }
  const u0 = usableOf(was);
  const u1 = usableOf(now);
  if (u0 !== u1) parts.push(`${parts.length ? '' : `${nameOf(now)}: `}usable share ${usableWords(u0)}, now ${usableWords(u1)}`);
  if (was.role !== now.role) {
    parts.push(`${parts.length ? '' : `${nameOf(now)}: `}${roleWords(was, now)}`);
  }
  return parts.length ? parts.join('; ') : null;
}

/** "Build order changed: Gin, Campari, Vermouth → Campari, Gin, Vermouth", over the paired lines only; null when their order holds. */
function buildOrderWords(a: Line[], b: Line[], pairOf: Map<number, number>): string | null {
  const pairs = [...pairOf.entries()].sort(([i], [k]) => i - k);
  const was = pairs.map(([, j]) => j);
  const now = [...was].sort((x, y) => x - y);
  if (was.every((j, n) => j === now[n])) return null;
  return `Build order changed: ${pairs.map(([i]) => nameOf(a[i])).join(', ')} → ${now.map((j) => nameOf(b[j])).join(', ')}`;
}

/** Each line of the earlier version against the current one, then the current's new lines. */
export function diffLines(was: Line[], now: Line[]): LineDiff[] {
  const a = [...was].sort((x, y) => x.position - y.position);
  const b = [...now].sort((x, y) => x.position - y.position);
  const pairOf = new Map<number, number>();
  const taken = new Set<number>();
  // 1. by what the line draws, in position order inside a key.
  a.forEach((l, i) => {
    const j = b.findIndex((m, k) => !taken.has(k) && keyOf(m) === keyOf(l));
    if (j >= 0) (pairOf.set(i, j), taken.add(j));
  });
  // 2. a line left over meets one left over with the same label, whatever its role: it was linked, or its counted state changed.
  a.forEach((l, i) => {
    if (pairOf.has(i)) return;
    const j = b.findIndex((m, k) => !taken.has(k) && foldName(m.label) === foldName(l.label));
    if (j >= 0) (pairOf.set(i, j), taken.add(j));
  });
  // 3. a stocked line left over meets one left over on the other side with the same amount: a swap keeps its amount.
  //    A removal and an addition of different amounts stay a removal and an addition: no swap is said that did not happen.
  a.forEach((l, i) => {
    if (pairOf.has(i) || l.role !== 'stocked') return;
    const j = b.findIndex((m, k) => !taken.has(k) && m.role === 'stocked' && amountOf(m) === amountOf(l));
    if (j >= 0) (pairOf.set(i, j), taken.add(j));
  });
  const out: LineDiff[] = a.map((l, i) => {
    const j = pairOf.get(i);
    if (j === undefined) return { kind: 'removed', text: `Taken out since: ${nameOf(l)} ${amountOf(l)}` };
    const c = changeWords(l, b[j]);
    return c ? { kind: 'changed', text: c } : { kind: 'same', text: `${nameOf(l)} ${amountOf(l)}` };
  });
  b.forEach((m, k) => {
    if (!taken.has(k)) out.push({ kind: 'added', text: `Added since: ${nameOf(m)} ${amountOf(m)}` });
  });
  const order = buildOrderWords(a, b, pairOf);
  if (order) out.push({ kind: 'changed', text: order });
  return out;
}

/** Serves, glass, garnish and method, said where they differ. */
export function diffMeta(was: Version, now: Version, unit: 'serve' | 'plate'): string[] {
  const out: string[] = [];
  if (was.yieldServes !== now.yieldServes) out.push(`Makes ${was.yieldServes} ${unit}s, now ${now.yieldServes}`);
  const field = (name: string, x: string | null, y: string | null) => {
    const p = (x ?? '').trim();
    const q = (y ?? '').trim();
    if (p !== q) out.push(`${name} ${p || 'none'}, now ${q || 'none'}`);
  };
  if (unit === 'serve') field('Glass', was.glass, now.glass);
  field('Garnish', was.garnish, now.garnish);
  if ((was.method ?? '').trim() !== (now.method ?? '').trim()) out.push('The method is worded differently');
  return out;
}

export const NO_COST_DIFFERENCE = 'The cost of one version is not known; no difference is said.';

/** "₺0,12 less a serve than the current, at today's prices", or why none is said. */
export function costDifference(
  was: RecipeCost | null | undefined,
  now: RecipeCost | null | undefined,
  say: (n: number) => string,
  unit: 'serve' | 'plate',
): string {
  // The figures beside this sentence are the rounded per-serve costs (the version's "Would cost" and the cost card),
  // so the difference is theirs: taking the unrounded ones can print 0.11 between 2.55 and 2.67.
  const shown = (c: RecipeCost | null | undefined) => (c?.complete ? c.perServe : null);
  const p = shown(was);
  const q = shown(now);
  if (p == null || q == null) return NO_COST_DIFFERENCE;
  const d = Math.round((p - q) * 100) / 100;
  if (d === 0) return `The same a ${unit} as the current, at today's prices.`;
  return `${say(Math.abs(d))} ${d < 0 ? 'less' : 'more'} a ${unit} than the current, at today's prices.`;
}
