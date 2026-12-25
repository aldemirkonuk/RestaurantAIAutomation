import type { InventoryItem } from "@/api/types";

/** The Insights tab's sums and sentences, apart from the renderer. */

export function cellarDigest(items: readonly InventoryItem[]) {
  const still = items.filter((i) => i.deadStock);
  const costs = still.map((i) =>
    i.wac == null ? null : (i.quantity ?? i.lotLiveQty ?? 0) * i.wac,
  );
  return {
    movers: items
      .filter((i) => (i.velocityPerDay ?? 0) > 0)
      .sort((a, b) => (b.velocityPerDay ?? 0) - (a.velocityPerDay ?? 0))
      .slice(0, 5),
    reorder: items.filter((i) => i.reorderSuggested).length,
    still: still.length,
    /**
     * Null when any of these wines carries no cost: the gateway withholds cost
     * from staff, and a sum over the rest is not what sits idle.
     */
    stillValue: costs.includes(null)
      ? null
      : costs.reduce<number>((sum, c) => sum + (c ?? 0), 0),
  };
}

export const wines = (n: number) => `${n} wine${n === 1 ? "" : "s"}`;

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
  return { goals, held };
}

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
  };
}
