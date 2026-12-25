import {
  deltaWords,
  resolvePulseStripView,
  REVENUE_NO_TILL_MESSAGE,
  REVENUE_NOT_TODAY_MESSAGE,
  REVENUE_UNREADABLE_MESSAGE,
  REVENUE_UNAVAILABLE_MESSAGE,
} from "@/components/today/pulseStripView";
import type { TodayPulse } from "@/api/types";

function pulse(overrides: Partial<TodayPulse>): TodayPulse {
  return {
    revenueToday: null,
    checksToday: null,
    revenueLastWeek: null,
    deltaPct: null,
    pendingDecisions: 0,
    criticalCount: 0,
    // Midnight in Istanbul, the zone every suite runs in.
    windowStart: "2026-08-31T21:00:00.000Z",
    windowEnd: "2026-09-01T12:00:00.000Z",
    generatedAt: "2026-09-01T12:00:00.000Z",
    ...overrides,
  };
}

const NOW = new Date(2026, 8, 1, 15, 0);

describe("resolvePulseStripView", () => {
  /**
   * ADR 0020: the strip once read "All clear" over a missing figure. It now
   * speaks of sales alone, so nothing about decisions can leak into it: the
   * gateway sends `pendingDecisions: null` when it could not build the feed.
   */
  it("says a missing figure is missing, whatever the decision count says", () => {
    for (const pendingDecisions of [null, 0, 3])
      expect(resolvePulseStripView(pulse({ pendingDecisions }), NOW)).toEqual({
        status: "unavailable",
        message: REVENUE_UNAVAILABLE_MESSAGE,
        retry: false,
      });
  });

  it("says why there is no figure: no till, or a till that was not read", () => {
    const said = (sales: TodayPulse["sales"]) =>
      resolvePulseStripView(pulse({ sales }), NOW);
    expect(said("no_till")).toEqual({
      status: "unavailable",
      message: REVENUE_NO_TILL_MESSAGE,
      retry: false,
    });
    expect(said("unreadable")).toEqual({
      status: "unavailable",
      message: REVENUE_UNREADABLE_MESSAGE,
      retry: true,
    });
  });

  it("never claims all clear beside a known figure either", () => {
    const view = resolvePulseStripView(pulse({ revenueToday: 4210, checksToday: 62, deltaPct: 8 }), NOW);
    expect(view).toEqual({
      status: "known",
      amount: 4210,
      checksLabel: "62 checks",
      deltaPct: 8,
    });
  });

  it("does not show yesterday's saved takings as today's", () => {
    const saved = pulse({ revenueToday: 4210 });
    expect(resolvePulseStripView(saved, new Date(2026, 8, 2, 0, 5))).toEqual({
      status: "unavailable",
      message: REVENUE_NOT_TODAY_MESSAGE,
      retry: true,
    });
  });

  it("counts one check as one, and stays silent about unknown checks", () => {
    const label = (checksToday: number | null) => {
      const view = resolvePulseStripView(pulse({ revenueToday: 100, checksToday }), NOW);
      return view.status === "known" && view.checksLabel;
    };
    expect(label(1)).toBe("1 check");
    expect(label(null)).toBeNull();
  });

  it("puts the change in words", () => {
    expect([deltaWords(8), deltaWords(-12), deltaWords(0)]).toEqual([
      "8% above last week",
      "12% below last week",
      "level with last week",
    ]);
  });
});
