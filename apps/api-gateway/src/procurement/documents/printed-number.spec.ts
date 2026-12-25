import { comparePrinted, decimalMarkOf, readDay, readNumber } from "./printed-number";

describe("readNumber", () => {
  it.each([
    ["12,50", 12.5],
    ["1.704,00", 1704],
    ["1,104.00", 1104],
    ["1.234.567,89", 1234567.89],
    ["1 250,00 TL", 1250],
    ["₺142,00", 142],
    ["1 234,50 ₽", 1234.5],
    ["1 234,50 руб.", 1234.5],
    ["890,00 RUB", 890],
    ["(120,00)", -120],
    ["120.00-", -120],
    ["0,750", 0.75],
    ["7", 7],
  ])("reads %s", (text, value) => {
    expect(readNumber(text)).toEqual({ value, other: null });
  });

  it("says when a figure has two readings, and settles it with the paper's own mark", () => {
    expect(readNumber("1.234")).toEqual({ value: 1.234, other: 1234 });
    expect(readNumber("1.234", ",")).toEqual({ value: 1234, other: null });
    expect(readNumber("1.234", ".")).toEqual({ value: 1.234, other: null });
  });

  it.each(["", "1O", "12 x 5a", "1,23,4", "1.23.456", "12/750", "--5"])("refuses %s", (text) => {
    expect(readNumber(text)).toBeNull();
  });
});

describe("decimalMarkOf", () => {
  it("takes it from the figures with one reading, and from nothing when they disagree", () => {
    expect(decimalMarkOf(["142,00 / KS(12)", "1.704"])).toBe(",");
    expect(decimalMarkOf(["1,104.00"])).toBe(".");
    expect(decimalMarkOf(["1.704", "12"])).toBeNull();
    expect(decimalMarkOf(["142,00", "142.00"])).toBeNull();
  });
});

describe("comparePrinted", () => {
  it("settles a misplaced mark, and nothing else", () => {
    expect(comparePrinted(1.704, "1.704,00", ",")).toEqual({ kind: "misread", value: 1704 });
    expect(comparePrinted(142, "142,00 / KS(12)", null)).toEqual({ kind: "agrees" });
    expect(comparePrinted(1840, "1.480,00", ",")).toEqual({ kind: "differs" });
    expect(comparePrinted(5, "beş", null)).toEqual({ kind: "unknown" });
  });
  it("leaves a text with two readings alone", () => {
    expect(comparePrinted(1.5, "1.500", null)).toEqual({ kind: "agrees" });
    expect(comparePrinted(1500, "1.500", null)).toEqual({ kind: "agrees" });
  });
});

describe("readDay", () => {
  it.each([
    ["2026-08-12", "2026-08-12"],
    ["2026-08-12T10:00:00Z", "2026-08-12"],
    ["12.08.2026", "2026-08-12"],
    ["25/08/2026", "2026-08-25"],
    ["08/25/2026", "2026-08-25"],
  ])("reads %s", (t, iso) => expect(readDay(t)).toBe(iso));
  it.each(["05/08/2026", "2026-02-31", "31.02.2026", "Aug 5", "0026-08-05"])("refuses %s", (t) =>
    expect(readDay(t)).toBeNull(),
  );
});
