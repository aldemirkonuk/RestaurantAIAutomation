/**
 * "At the bar" (r114 drinks-g2), pure: which drink is shown, where a step goes, what the ends say, and what a swipe decides.
 * The view reads GET drinks/cards, which carries no money at any key, so it is the same for every role.
 */
import { foldDishText } from '../../../dishes/fold';

export const LAST_DRINK = 'Last drink on the list';
export const FIRST_DRINK = 'First drink on the list';

/** The cards in the list's shown order (its sort and filters), a shown id with no card left out, never an id the list does not show. */
export function inShownOrder<T extends { cocktailId: string }>(cards: T[], shownIds: string[]): T[] {
  const by = new Map(cards.map((c) => [c.cocktailId, c]));
  return shownIds.map((id) => by.get(id)).filter((c): c is T => c !== undefined);
}

/** Opens on the drink the list has open, else the first one. */
export function startAt(cards: Array<{ cocktailId: string }>, openId: string | null | undefined): number {
  const i = openId ? cards.findIndex((c) => c.cocktailId === openId) : -1;
  return i < 0 ? 0 : i;
}

/** One step. It never wraps: the last drink's next is itself. */
export function step(at: number, count: number, dir: 'next' | 'prev'): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, at + (dir === 'next' ? 1 : -1)));
}

export function endStates(at: number, count: number): { canPrev: boolean; canNext: boolean; note: string | null } {
  const canPrev = count > 0 && at > 0;
  const canNext = count > 0 && at < count - 1;
  return { canPrev, canNext, note: count > 0 && !canNext ? LAST_DRINK : null };
}

/** The drinks whose name the typed words are in, folded as /dishes folds (accents and case are no matter). At most `cap`. */
export function findDrinks<T extends { name: string }>(cards: T[], query: string, cap = 6): number[] {
  const q = foldDishText(query.trim());
  if (!q) return [];
  const hits: number[] = [];
  for (let i = 0; i < cards.length && hits.length < cap; i += 1) if (foldDishText(cards[i].name).includes(q)) hits.push(i);
  return hits;
}

export const SWIPE = {
  /** A start this close to the left edge is the phone's own back gesture. */
  edgePx: 24,
  lockPx: 10,
  /** Past a quarter of the width, or a flick of this speed (px per ms), the drag steps. */
  commitShare: 0.25,
  commitVelocity: 0.5,
  /** The finger's drag is followed 1:1 up to here, then a third of it. */
  freePx: 64,
  rubber: 0.3,
  spring: { stiffness: 260, damping: 26, mass: 1 },
} as const;

/** What the content shows for a finger that has moved `x`: 1:1 to 64 px, then x' = 64 + (x - 64) x 0.3, either way. */
export function followed(x: number): number {
  const a = Math.abs(x);
  if (a <= SWIPE.freePx) return x;
  return Math.sign(x) * (SWIPE.freePx + (a - SWIPE.freePx) * SWIPE.rubber);
}

/** A release: the way it steps, or 'back' when it springs home. A drag left is Next. Never a step the list has no drink for. */
export function release(input: { dx: number; width: number; velocity: number; canPrev: boolean; canNext: boolean }): 'next' | 'prev' | 'back' {
  const { dx, width, velocity } = input;
  if (dx === 0) return 'back';
  const dir: 'next' | 'prev' = dx < 0 ? 'next' : 'prev';
  if (!(dir === 'next' ? input.canNext : input.canPrev)) return 'back';
  const far = Math.abs(dx) >= SWIPE.commitShare * width;
  const flick = Math.abs(velocity) >= SWIPE.commitVelocity && Math.sign(velocity) === Math.sign(dx);
  return far || flick ? dir : 'back';
}

/** Where a drag may start: not at the left edge, not in a field or select, not under [data-noswipe]. */
export function mayStartSwipe(clientX: number, target: Element | null): boolean {
  if (clientX < SWIPE.edgePx) return false;
  return !target?.closest?.('input, select, textarea, [contenteditable="true"], [data-noswipe]');
}
