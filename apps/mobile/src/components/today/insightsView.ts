import type { InventoryItem } from "@/api/types";

/** The Insights tab's sums and sentences, apart from the renderer. */

export function cellarDigest(items: readonly InventoryItem[]) {
  const still = items.filter((i) => i.deadStock);
  const costs = still.map((i) =>
    i.wac == null ? null : (i.quantity ?? i.lotLiveQty ?? 0) * i.wac,
  );
  const classed = (c: InventoryItem["abcClass"]) =>
    items.filter((i) => i.abcClass === c).length;
  const mix = [classed("A"), classed("B"), classed("C")];
  return {
    movers: items
      .filter((i) => (i.velocityPerDay ?? 0) > 0)
      .sort((a, b) => (b.velocityPerDay ?? 0) - (a.velocityPerDay ?? 0))
      .slice(0, 5),
    reorder: items.filter((i) => i.reorderSuggested).length,
    still: still.length,
    /** Null while no wine carries a class yet. */
    classes: mix.some((n) => n > 0) ? `A ${mix[0]}, B ${mix[1]}, C ${mix[2]}` : null,
    /**
     * Null when any of these wines carries no cost: the gateway withholds cost
     * from staff, and a sum over the rest is not what sits idle.
     */
    stillValue: costs.includes(null)
      ? null
      : costs.reduce<number>((sum, c) => sum + (c ?? 0), 0),
  };
}

/** A missing figure is said, never written as 0. */
const counted = (one: string) => (n: number | null | undefined) =>
  n == null ? "Not known" : `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
export const wines = counted("wine");
export const bottles = counted("bottle");

/** One entry of `GET /analytics/goals/:restaurantId/progress`. */
export interface GoalEntry {
  goal?: { id?: string; name?: string; direction?: string | null } | null;
  progressPct?: number | null;
  met?: boolean | null;
  onTrack?: boolean | null;
  daysLeft?: number | null;
  unreadable?: boolean;
  withheldForRole?: boolean | string[];
  suggestedActions?: Array<{ sentence?: string }>;
}

export interface GoalView {
  id: string;
  name: string;
  figure: string | null;
  /** 0 to 1, or null for no bar. */
  bar: number | null;
  tone: "good" | "behind" | "plain";
  words: string;
  /** What the house's own numbers suggest for it, or null. */
  advice: string | null;
}

export function goalViews(entries: readonly GoalEntry[]): {
  goals: GoalView[];
  /** Goals this role may not read at all: counted, never "no goals". */
  held: number;
} {
  const goals: GoalView[] = [];
  let held = 0;
  for (const e of entries) {
    if (e.withheldForRole === true) held += 1;
    else if (e.goal?.id) goals.push(goalView(e, e.goal.id, e.goal.name ?? "Goal"));
  }
  // Goals of one kind share their advice. Say it once, where it is needed most.
  const said = new Set<string>();
  for (const g of [...goals].sort((a, b) => urgency(b) - urgency(a))) {
    if (g.advice && said.has(g.advice)) g.advice = null;
    else if (g.advice) said.add(g.advice);
  }
  return { goals, held };
}

const urgency = (g: GoalView) => (g.tone === "behind" ? 1 : 0);

function goalView(e: GoalEntry, id: string, name: string): GoalView {
  const pct = e.progressPct;
  if (pct == null)
    return {
      id,
      name,
      figure: null,
      bar: null,
      tone: "plain",
      words: Array.isArray(e.withheldForRole)
        ? "Its progress is for owners and managers."
        : "Its progress could not be read.",
      advice: null,
    };
  const ceiling = e.goal?.direction === "at_most";
  const days =
    e.daysLeft == null ? "" : `, ${e.daysLeft} day${e.daysLeft === 1 ? "" : "s"} left`;
  const pace =
    ceiling && e.met === false
      ? "Over the limit"
      : !ceiling && e.met === true
        ? "Reached"
        : e.onTrack === false
          ? ceiling
            ? "On course to go over"
            : "Behind pace"
          : e.onTrack === true
            ? "On pace"
            : null;
  return {
    id,
    name,
    figure: `${Math.round(pct * 100)}%${ceiling ? " of limit" : ""}`,
    bar: Math.min(1, Math.max(0, pct)),
    tone:
      e.onTrack === false || (ceiling && e.met === false)
        ? "behind"
        : e.onTrack === true || e.met === true
          ? "good"
          : "plain",
    words: pace ? `${pace}${days}.` : days ? `${days.slice(2)}.` : "",
    advice: pace === "Reached" ? null : e.suggestedActions?.[0]?.sentence?.trim() || null,
  };
}
