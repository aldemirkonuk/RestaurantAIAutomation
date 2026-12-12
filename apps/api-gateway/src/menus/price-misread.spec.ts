import { misreadOf, planMisreads } from "./price-misread";

/** A plan kind as the plan gives it (major units). */
const kind = (k: "bottle" | "glass", menuPrice: number | null, housePrice: number | null) =>
  ({ kind: k, menuPrice, housePrice, result: "change", lastSet: null, setAfterRead: false, lock: null }) as any;
const line = (name: string, bottle: [number | null, number | null], glass: [number | null, number | null] = [null, null]) =>
  ({
    menuItemId: `mi-${name}`,
    name,
    category: "raki",
    bottle: kind("bottle", bottle[0], bottle[1]),
    glass: kind("glass", glass[0], glass[1]),
  }) as any;

describe("misreadOf (r115 menu-g1): a price that looks misread, in integer minor units", () => {
  it("1250.00 against 12.50 is a decimal point 100 lower", () => {
    expect(misreadOf(125000, 1250)).toEqual({ how: "decimal", factor: 100, lower: true });
  });

  it("18.00 against 180.00 on the menu is a decimal point 10 higher", () => {
    expect(misreadOf(1800, 18000)).toEqual({ how: "decimal", factor: 10, lower: false });
  });

  it("a ratio within 0.5% of 100 is a decimal slip (100.4x), and 1000x is one too", () => {
    expect(misreadOf(1000, 100400)).toEqual({ how: "decimal", factor: 100, lower: false });
    expect(misreadOf(1000, 99500)).toEqual({ how: "decimal", factor: 100, lower: false });
    expect(misreadOf(100000, 100)).toEqual({ how: "decimal", factor: 1000, lower: true });
  });

  it("just past 0.5% of 100 is not a decimal slip; it is far", () => {
    expect(misreadOf(1000, 100600)).toEqual({ how: "far", times: 100.6, lower: false });
    expect(misreadOf(1000, 99400)).toEqual({ how: "far", times: 99.4, lower: false });
  });

  it("3.0x is far, 2.99x is nothing", () => {
    expect(misreadOf(16000, 48000)).toEqual({ how: "far", times: 3, lower: false });
    expect(misreadOf(48000, 16000)).toEqual({ how: "far", times: 3, lower: true });
    expect(misreadOf(10000, 29900)).toBeNull();
  });

  it("a blank, a 0, a negative, a fraction of a minor unit or the same price is never flagged", () => {
    expect(misreadOf(null, 1250)).toBeNull();
    expect(misreadOf(125000, null)).toBeNull();
    expect(misreadOf(0, 1250)).toBeNull();
    expect(misreadOf(125000, 0)).toBeNull();
    expect(misreadOf(-125000, 1250)).toBeNull();
    expect(misreadOf(125000, 12.5)).toBeNull();
    expect(misreadOf(1250, 1250)).toBeNull();
  });
});

describe("planMisreads (r115 menu-g1): what the plan says first", () => {
  it("a wine is held against the house's price now, per kind, and named with its row", () => {
    const out = planMisreads({ lines: [line("Rakı Yeni", [12.5, 1250])], kitchenChanges: null });
    expect(out).toEqual([
      {
        menuItemId: "mi-Rakı Yeni",
        name: "Rakı Yeni",
        section: "raki",
        line: "wine",
        kind: "bottle",
        menuMinor: 1250,
        baseMinor: 125000,
        how: "decimal",
        factor: 100,
        times: 100,
        lower: true,
      },
    ]);
  });

  it("a glass is never held against a bottle: a glass at a fifth of the bottle is not flagged", () => {
    // The menu reads a bottle at 1250 and a glass at 250; the house has the same.
    expect(planMisreads({ lines: [line("Rakı Yeni", [1250, 1250], [250, 250])], kitchenChanges: null })).toEqual([]);
    // Only the glass is misread: the glass is flagged, against the house's glass.
    const out = planMisreads({ lines: [line("Rakı Yeni", [1250, 1250], [2.5, 250])], kitchenChanges: null });
    expect(out.map((m) => [m.kind, m.baseMinor, m.menuMinor, m.factor])).toEqual([["glass", 25000, 250, 100]]);
  });

  it("a blank menu price or a house with no price is never flagged", () => {
    expect(planMisreads({ lines: [line("A", [null, 1250]), line("B", [12.5, null]), line("C", [0, 1250])], kitchenChanges: null })).toEqual([]);
  });

  it("a dish is held against the current menu, moved lines only; now/no-longer priced and not compared never are", () => {
    const out = planMisreads({
      lines: [],
      kitchenChanges: {
        changed: [
          { name: "Burrata", section: "starters", priceKind: "bottle", wasMinor: 16000, nowMinor: 48000, how: "moved" },
          { name: "Ayran", section: "drinks", priceKind: "bottle", wasMinor: 2500, nowMinor: 2600, how: "moved" },
          { name: "Mercimek", section: "soups", priceKind: "bottle", wasMinor: null, nowMinor: 180, how: "now_priced" },
          { name: "Künefe", section: "desserts", priceKind: "bottle", wasMinor: 18000, nowMinor: null, how: "no_longer_priced" },
        ],
        added: [],
        gone: [],
        notCompared: [{ name: "Köfte", section: "mains", why: "twice" }],
      },
    });
    expect(out).toEqual([
      {
        menuItemId: null,
        name: "Burrata",
        section: "starters",
        line: "dish",
        kind: "bottle",
        menuMinor: 48000,
        baseMinor: 16000,
        how: "far",
        factor: null,
        times: 3,
        lower: false,
      },
    ]);
  });

  it("wines come before dishes, and nothing in the plan is changed", () => {
    const plan = {
      lines: [line("Rakı Yeni", [12.5, 1250])],
      kitchenChanges: {
        changed: [{ name: "Burrata", section: null, priceKind: "bottle" as const, wasMinor: 1600, nowMinor: 16000, how: "moved" as const }],
        added: [],
        gone: [],
        notCompared: [],
      },
    };
    const before = JSON.stringify(plan);
    expect(planMisreads(plan).map((m) => m.line)).toEqual(["wine", "dish"]);
    expect(JSON.stringify(plan)).toBe(before);
  });
});
