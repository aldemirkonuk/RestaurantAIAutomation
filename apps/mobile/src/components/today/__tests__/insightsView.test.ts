import { bottles, cellarDigest, goalViews, wines } from "@/components/today/insightsView";

describe("cellarDigest", () => {
  it("sums what sits still only when every such wine carries a cost", () => {
    const a = { id: "a", deadStock: true, lotLiveQty: 2, wac: 10 };
    expect(cellarDigest([a, { id: "b", deadStock: true, lotLiveQty: 1, wac: 5 }]).stillValue).toBe(25);
    // Staff get no cost at all: that is not "0 idle".
    expect(cellarDigest([a, { id: "b", deadStock: true, lotLiveQty: 1 }]).stillValue).toBeNull();
  });

  it("counts wines by class, and says nothing while none is classed", () => {
    expect(
      cellarDigest([{ id: "a", abcClass: "A" }, { id: "b", abcClass: "C" }, { id: "c", abcClass: "C" }, { id: "d" }])
        .classes,
    ).toBe("A 1, B 0, C 2");
    expect(cellarDigest([{ id: "a" }]).classes).toBeNull();
  });
});

describe("wines and bottles", () => {
  it("never writes a missing count as 0", () => {
    expect([bottles(1240), bottles(1), wines(0)]).toEqual(["1,240 bottles", "1 bottle", "0 wines"]);
    expect([bottles(undefined), wines(null)]).toEqual(["Not known", "Not known"]);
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

  it("carries the suggested action, once, to the goal that needs it most", () => {
    const suggestedActions = [{ sentence: "Offer the Malbec by the glass." }, { sentence: "Second." }];
    const advice = (entries: Parameters<typeof goalViews>[0]) =>
      goalViews(entries).goals.map((g) => g.advice);
    const paced = { goal, progressPct: 0.5, met: false, onTrack: true, suggestedActions };
    const behind = { ...paced, goal: { ...goal, id: "h" }, onTrack: false };
    expect(advice([paced])).toEqual(["Offer the Malbec by the glass."]);
    expect(advice([paced, behind])).toEqual([null, "Offer the Malbec by the glass."]);
    expect(advice([{ ...paced, progressPct: 1, met: true }])).toEqual([null]);
    expect(advice([{ ...paced, suggestedActions: [] }])).toEqual([null]);
  });
});
