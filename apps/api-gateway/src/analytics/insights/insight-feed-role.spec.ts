import { policyFor } from "../../ask-readings/reading-data-classes";
import { INSIGHT_CANDIDATES, MEASURES } from "./insight-catalog";
import { insightReadable } from "./insight-feed-role";

/**
 * Every candidate the catalogue can ever fire, not only today's implemented
 * types (role-reads.spec.ts pins those): a sentence a staff reader may read
 * names no money, no till, no order book and no person (r113 reports-7). A
 * type implemented later inherits the gate from its catalogue row, so this
 * holds the gate for it before anyone writes its generator.
 */
const STAFF = policyFor("staff").sees;
const UNIT = new Map(MEASURES.map((m) => [m.key, m.unit]));

describe("what the catalogue lets staff read, whole", () => {
  const readable = INSIGHT_CANDIDATES.filter((c) => insightReadable(c.key, STAFF));

  it("is not empty, so the checks below are not vacuous", () => {
    expect(readable.length).toBeGreaterThan(0);
  });

  it("[REVERT-FAILS] names no amount of money, no till figure, no supplier and no server", () => {
    const leaks = readable
      .filter(
        (c) =>
          UNIT.get(c.measure) === "currency" ||
          c.requires.includes("checks") ||
          c.requires.includes("orders") ||
          c.dimension === "waiter" ||
          c.dimension === "vendor",
      )
      .map((c) => c.key);
    expect(leaks).toEqual([]);
  });

  it("holds no measure the catalogue does not unit, which would read as no money", () => {
    expect(readable.filter((c) => !UNIT.has(c.measure)).map((c) => c.key)).toEqual([]);
  });
});
