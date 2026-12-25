import { cellarDigest, goalViews } from "@/components/today/insightsView";

describe("cellarDigest", () => {
  it("sums what sits still only when every such wine carries a cost", () => {
    const a = { id: "a", deadStock: true, quantity: 2, wac: 10 };
    expect(cellarDigest([a, { id: "b", deadStock: true, quantity: 1, wac: 5 }]).stillValue).toBe(25);
    // Staff get no cost at all: that is not "0 idle".
    expect(cellarDigest([a, { id: "b", deadStock: true, quantity: 1 }]).stillValue).toBeNull();
  });
});

describe("goalViews", () => {
  const goal = { id: "g", name: "Wine revenue", direction: "at_least" };

  it("reads a half-done goal as half done", () => {
    const [view] = goalViews([
      { goal, progressPct: 0.5, met: false, onTrack: true, daysLeft: 1 },
    ]).goals;
    expect(view).toMatchObject({ figure: "50%", bar: 0.5, tone: "good", words: "On pace, 1 day left." });
  });

  it("reads a spending limit passed as over, not as reached", () => {
    const [view] = goalViews([
      {
        goal: { ...goal, direction: "at_most" },
        progressPct: 1.2,
        met: false,
        onTrack: false,
        daysLeft: 4,
      },
    ]).goals;
    expect(view).toMatchObject({
      figure: "120% of limit",
      bar: 1,
      tone: "behind",
      words: "Over the limit, 4 days left.",
    });
  });

  it("draws no bar for a goal that could not be read or is not this role's", () => {
    const { goals } = goalViews([
      { goal, unreadable: true },
      { goal: { ...goal, id: "h" }, progressPct: null, withheldForRole: ["till"] },
    ]);
    expect(goals.map((g) => [g.bar, g.words])).toEqual([
      [null, "Its progress could not be read."],
      [null, "Its progress is for owners and managers."],
    ]);
  });

  it("counts goals held back from a role instead of calling the list empty", () => {
    expect(goalViews([{ goal: { id: "x" }, withheldForRole: true }])).toEqual({ goals: [], held: 1 });
  });
});
