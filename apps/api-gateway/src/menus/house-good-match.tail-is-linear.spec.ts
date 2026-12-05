import { nameParts } from "./house-good-match";

/**
 * A size or a year is read off the END of a name. The tail patterns used to be
 * unanchored at the start, so the engine retried them from every position: a
 * long pasted cell of digits or tabs took time quadratic in its length. They
 * now run once on the name read backwards; these pin both the answer and the
 * time.
 */
describe("nameParts: the size and year at a name's end, in linear time", () => {
  it.each([
    ["Barolo 2019 75cl", "2019", 750],
    ["Barolo 75cl 2019", "2019", 750],
    ["Rioja (2018)", "2018", null],
    ["Cava, 1.5 l", null, 1500],
    ["Magnum 1,5L.", null, 1500],
    ["Sake (720ml)", null, 720],
    ["Wine 1975 (750 ml)", "1975", 750],
    ["Brut 3 Liter", null, 3000],
    ["Grill", null, null],
    ["Vintage 20199", null, null],
  ])("%s reads vintage %p, size %p", (raw, vintage, sizeMl) => {
    const parts = nameParts(raw);
    expect(parts.vintage).toBe(vintage);
    expect(parts.sizeMl).toBe(sizeMl);
  });

  it("a long run of digits, tabs or spaces is read in well under a second", () => {
    const started = Date.now();
    nameParts("0".repeat(100_000));
    nameParts("x" + "\t".repeat(100_000) + "x");
    nameParts("x" + " ".repeat(100_000) + "1");
    nameParts("1" + ",".repeat(100_000) + "x");
    // The forward patterns took ~48 s on these four (measured); the reversed ones take ms.
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
