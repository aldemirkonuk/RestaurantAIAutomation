import { keepPrintedOptions, optionDelta, optionsWords, moneyOfMark } from "./printed-options";
import { PROMPT_FIELDS, WINE_EXTRACTION_PROMPT } from "./scan-parser.service";

/**
 * r112 menu-g2: the options and add-ons a line prints. "+4", "4" and "1,50"
 * read into integer minor units of the line's money; another money keeps the
 * label only; a size is never an option; an option not on the line is never
 * kept; the reader's field list and prompt name options and the sizes split.
 */

describe("optionDelta", () => {
  it("+4 is an add of 400 minor units in lira", () => {
    expect(optionDelta("+4", "TRY")).toEqual({ delta_minor: 400, price_kind: "add" });
  });

  it("4 with no sign is 400 and its kind is not guessed", () => {
    expect(optionDelta("4", "TRY")).toEqual({ delta_minor: 400, price_kind: null });
    expect(optionDelta(4, "TRY")).toEqual({ delta_minor: 400, price_kind: null });
  });

  it("1,50 and 1.50 are 150; yen has no minor digits", () => {
    expect(optionDelta("1,50", "EUR")).toEqual({ delta_minor: 150, price_kind: null });
    expect(optionDelta("+1.50", "EUR")).toEqual({ delta_minor: 150, price_kind: "add" });
    expect(optionDelta("+300", "JPY")).toEqual({ delta_minor: 300, price_kind: "add" });
  });

  it("the line's own money mark is read through; another money keeps the label only", () => {
    expect(optionDelta("+₺40", "TRY")).toEqual({ delta_minor: 4000, price_kind: "add" });
    expect(optionDelta("40 TL", "TRY")).toEqual({ delta_minor: 4000, price_kind: null });
    expect(optionDelta("+€2", "TRY")).toEqual({ delta_minor: null, price_kind: "add" });
    expect(optionDelta("2 EUR", "TRY")).toEqual({ delta_minor: null, price_kind: null });
  });

  it("an unknown line money, a negative or an unreadable price keeps no delta", () => {
    expect(optionDelta("+4", null)).toEqual({ delta_minor: null, price_kind: "add" });
    expect(optionDelta("-4", "TRY").delta_minor).toBeNull();
    expect(optionDelta("free", "TRY").delta_minor).toBeNull();
    expect(optionDelta(null, "TRY")).toEqual({ delta_minor: null, price_kind: null });
  });

  it("reads printed money marks to their code", () => {
    expect(moneyOfMark("₺")).toBe("TRY");
    expect(moneyOfMark("tl")).toBe("TRY");
    expect(moneyOfMark("€")).toBe("EUR");
    expect(moneyOfMark("chf")).toBe("CHF");
    expect(moneyOfMark("")).toBeNull();
  });
});

describe("keepPrintedOptions", () => {
  const raw = "Burger 14 - add chicken +4, extra cheese 1,50, choice of fries or salad";

  it("keeps each printed option with its delta, in printed order", () => {
    const kept = keepPrintedOptions(
      [{ label: "add chicken", price: "+4" }, { label: "extra cheese", price: "1,50" }, { label: "choice of fries or salad" }],
      raw,
      "USD",
    );
    expect(kept).toEqual([
      { label: "add chicken", delta_minor: 400, price_kind: "add" },
      { label: "extra cheese", delta_minor: 150, price_kind: null },
      { label: "choice of fries or salad", delta_minor: null, price_kind: null },
    ]);
  });

  it("never keeps an option that is not on the line, and keeps none without the line's text", () => {
    expect(keepPrintedOptions([{ label: "add bacon", price: "+3" }], raw, "USD")).toBeNull();
    expect(keepPrintedOptions([{ label: "add chicken", price: "+4" }], null, "USD")).toBeNull();
  });

  it("a size is not an option: a label the line prints as a size is dropped", () => {
    const sized = "Rakı 20 cl 450 / 70 cl 1250, add ice +0";
    const kept = keepPrintedOptions(
      [{ label: "20 cl", price: "450" }, { label: "70 cl", price: "1250" }, { label: "add ice", price: "+0" }],
      sized,
      "TRY",
      [{ label: "20 cl", price: 450 }, { label: "70 cl", price: 1250 }],
    );
    expect(kept).toEqual([{ label: "add ice", delta_minor: null, price_kind: "add" }]);
  });

  it("drops repeats and refuses more than twelve whole", () => {
    expect(keepPrintedOptions([{ label: "add chicken", price: "+4" }, { label: "Add Chicken", price: "+4" }], raw, "USD")).toHaveLength(1);
    const many = Array.from({ length: 13 }, () => ({ label: "add chicken" }));
    expect(keepPrintedOptions(many, raw, "USD")).toBeNull();
  });

  it("says the options in one line of words", () => {
    const kept = keepPrintedOptions([{ label: "add chicken", price: "+4" }, { label: "choice of fries or salad" }], raw, "USD");
    expect(optionsWords(kept, (m) => String(m / 100))).toBe("add chicken +4, choice of fries or salad");
    expect(optionsWords(null, String)).toBeNull();
  });
});

describe("the reader is asked for options, and told sizes are not options", () => {
  it("PROMPT_FIELDS carries options once, after sizes, and the prompt names that list", () => {
    expect(PROMPT_FIELDS.filter((f) => f === "options")).toHaveLength(1);
    expect(PROMPT_FIELDS.indexOf("options")).toBe(PROMPT_FIELDS.indexOf("sizes") + 1);
    expect(WINE_EXTRACTION_PROMPT).toContain(`{ ${PROMPT_FIELDS.join(", ")} }`);
  });

  it("the options clause says sizes go in sizes, and never to add an option not printed", () => {
    expect(WINE_EXTRACTION_PROMPT).toContain("Sizes or portions of the line itself go in sizes, never in options.");
    expect(WINE_EXTRACTION_PROMPT).toContain("Never add an option the menu does not print.");
  });
});
