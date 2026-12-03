import type { MenuDiff } from "./menu-diff";

/**
 * The words of the bell the floor gets when the menu changes (r111 menu-g5).
 * Counts only, from the same `menuDiff` the plan shows (all line kinds): a bell
 * is one line, and a name or a price in it would be a menu on a lock screen.
 * A line whose bottle and glass both moved is one price changed, not two.
 */
export const MENU_CHANGED_TITLE = "The menu changed";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function menuChangedBody(diff: MenuDiff | null): string {
  if (!diff) return "What changed could not be read. Open the menu to see it.";
  const priced = new Set(diff.changed.map((c) => `${c.name}|${c.section ?? ""}`)).size;
  const parts: string[] = [];
  if (diff.added.length) parts.push(`${diff.added.length} new`);
  if (priced) parts.push(plural(priced, "price changed", "prices changed"));
  if (diff.gone.length) parts.push(`${diff.gone.length} taken off`);
  return parts.length ? parts.join(", ") : "No line or price differs from the last menu.";
}
