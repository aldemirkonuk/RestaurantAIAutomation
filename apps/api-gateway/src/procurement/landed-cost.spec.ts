/**
 * Lane 1.2 of the cost-math proposal: the one landed-cost rule.
 * Every fixture here is SYNTHETIC, not a real supplier paper (proposal §6).
 */
import {
  CHARGE_FIELDS,
  CostedLine,
  HouseTax,
  LandedCostHeader,
  LandedCostLineInput,
  LandedCostResult,
  UnresolvedLine,
  landedCost,
  shareByLargestRemainder,
} from "./landed-cost";

const NO_HEADER: LandedCostHeader = {
  subtotal: null,
  discount_total: null,
  freight: null,
  fuel_surcharge: null,
  split_case_fee: null,
  delivery_fee: null,
  other_charges: null,
  deposit_total: null,
  tax: null,
  charges_tax_basis: null,
  charges_vat_rate_percent: null,
};

const UNSET: HouseTax = { tax_basis: "unset", reclaims_input_tax: null };
const RECLAIMS: HouseTax = {
  tax_basis: "prices_include_tax",
  reclaims_input_tax: true,
};
const DOES_NOT_RECLAIM: HouseTax = {
  tax_basis: "prices_include_tax",
  reclaims_input_tax: false,
};

const line = (o: Partial<LandedCostLineInput> = {}): LandedCostLineInput => ({
  line_no: 1,
  qty: 12,
  uom: "bottle",
  pack_size: 1,
  price_base_qty: null,
  unit_price: 10,
  line_total: 120,
  allowance: null,
  deposit: null,
  price_tax_basis: null,
  vat_rate_percent: null,
  listed_bottles: 12,
  accepted_bottles: 12,
  ...o,
});

const cost = (
  h: Partial<LandedCostHeader>,
  lines: LandedCostLineInput[],
  house: HouseTax = UNSET,
) => landedCost({ header: { ...NO_HEADER, ...h }, lines, house });

// Two lines worth 600 (12 @ 50) and 400 (10 @ 40).
const sixFour = () => [
  line({ qty: 12, unit_price: 50, line_total: 600 }),
  line({
    line_no: 2,
    qty: 10,
    unit_price: 40,
    line_total: 400,
    listed_bottles: 10,
    accepted_bottles: 10,
  }),
];

const costed = (l: unknown): CostedLine => {
  expect((l as CostedLine).status).toBe("costed");
  return l as CostedLine;
};
const open = (l: unknown): UnresolvedLine => {
  expect((l as UnresolvedLine).status).toBe("unresolved");
  return l as UnresolvedLine;
};

describe("landedCost: charges and discount shared by net line value (F3)", () => {
  it("freight 100 on lines worth 600 and 400 is shared 60 / 40", () => {
    const [a, b] = cost({ freight: 100 }, sixFour()).lines.map(costed);
    expect(a.charge_share).toBeCloseTo(60, 6);
    expect(b.charge_share).toBeCloseTo(40, 6);
    expect(a.landed_value).toBeCloseTo(660, 6);
    expect(b.landed_value).toBeCloseTo(440, 6);
    expect(a.landed_cost_per_bottle).toBeCloseTo(55, 6);
    expect(a.basis).toContain(
      "60.00 of the paper's freight, shared by line value",
    );
  });

  it("a header discount of 50 on the same lines is shared like a charge: -30 / -20", () => {
    const [a, b] = cost({ discount_total: 50 }, sixFour()).lines.map(costed);
    expect(a.discount_share).toBeCloseTo(-30, 6);
    expect(b.discount_share).toBeCloseTo(-20, 6);
    expect(a.landed_value).toBeCloseTo(570, 6);
    expect(b.landed_value).toBeCloseTo(380, 6);
  });

  it("every charge column counts, and a line that is not stock carries none", () => {
    const r = cost(
      {
        freight: 40,
        fuel_surcharge: 10,
        split_case_fee: 20,
        delivery_fee: 15,
        other_charges: 15,
      },
      [
        ...sixFour(),
        line({
          line_no: 3,
          stocked: false,
          qty: 1,
          unit_price: 500,
          line_total: 500,
        }),
      ],
    );
    expect(r.charges_total).toBe(100);
    expect(costed(r.lines[0]).charge_share).toBeCloseTo(60, 6);
    expect(r.lines[2].status).toBe("not_stocked");
  });
});

describe("landedCost: the reconcile step", () => {
  it("a line_total already net of its allowance is not reduced twice", () => {
    // 12 x 10 = 120 gross; allowance 10; the paper prints 110, already net.
    const a = costed(
      cost({}, [line({ allowance: 10, line_total: 110 })]).lines[0],
    );
    expect(a.net_line_value).toBeCloseTo(110, 6);
    expect(a.basis).toContain("not taken off again");
  });

  it("a line_total that is the gross has its allowance taken off once", () => {
    const a = costed(
      cost({}, [line({ allowance: 10, line_total: 120 })]).lines[0],
    );
    expect(a.net_line_value).toBeCloseTo(110, 6);
  });

  it("with no line_total printed, value = qty x price / price base - allowance", () => {
    // 24 bottles at 142.00 per 12 = 284.00, less 4.00.
    const a = costed(
      cost({}, [
        line({
          qty: 24,
          unit_price: 142,
          price_base_qty: 12,
          line_total: null,
          allowance: 4,
          listed_bottles: 24,
          accepted_bottles: 24,
        }),
      ]).lines[0],
    );
    expect(a.net_line_value).toBeCloseTo(280, 6);
    expect(a.basis).toContain("no line total is printed");
  });

  it("a line whose qty x price, allowance and line_total do not reconcile is unresolved", () => {
    const lines = [
      line({ line_no: 4, allowance: 10, line_total: 105 }),
      line({ line_no: 5 }),
    ];
    const quiet = cost({}, lines);
    expect(open(quiet.lines[0]).unresolved).toContain("Line 4 does not add up");
    expect(open(quiet.lines[0]).unresolved).toContain("prints 105.00");
    // With nothing to share, the other line's cost does not depend on it.
    expect(costed(quiet.lines[1]).net_line_value).toBeCloseTo(120, 6);
    // With freight to share, nothing on the paper can be final.
    expect(open(cost({ freight: 20 }, lines).lines[1]).unresolved).toContain(
      "Line 4 could not be priced",
    );
  });

  it("a total with an allowance but no quantity and price is unresolved, not guessed", () => {
    const r = cost({}, [
      line({ qty: null, unit_price: null, allowance: 5, line_total: 115 }),
    ]);
    expect(open(r.lines[0]).unresolved).toContain("before or after");
  });
});

describe("landedCost: deposits are never value (F14)", () => {
  it("deposit_total and a line deposit never reach any value; a reclaimed tax added outside the price does not either", () => {
    const taxed = {
      price_tax_basis: "excludes_tax" as const,
      vat_rate_percent: 20,
    };
    const r = cost(
      { deposit_total: 30, tax: 48 },
      [
        line({ deposit: 6, line_total: 126, ...taxed }), // the total folds in its deposit
        line({ line_no: 2, deposit: 6, line_total: 120, ...taxed }), // printed beside it
      ],
      RECLAIMS,
    );
    for (const l of r.lines.map(costed)) {
      expect(l.net_line_value).toBeCloseTo(120, 6);
      expect(l.landed_value).toBeCloseTo(120, 6);
      expect(l.landed_cost_per_bottle).toBeCloseTo(10, 6);
    }
    expect(r.charges_total).toBe(0);
    expect(r.left_out).toBe(
      "Not cost: a deposit of 30.00, line deposits of 12.00. Deposits come back.",
    );
    expect(r.tax_said).toBe("Cost is before tax, since the house reclaims it.");
    expect(r.house).toBe(RECLAIMS);
  });

  it("a 7161 deposit filed on deposit_total stays out of cost (pinned to deposit_total)", () => {
    // Synthetic TR paper: 7161 is a returnable-crate deposit, filed on deposit_total.
    const [a, b] = cost({ deposit_total: 24, tax: 21.6 }, sixFour()).lines.map(
      costed,
    );
    expect(a.landed_value).toBeCloseTo(600, 6);
    expect(b.landed_value).toBeCloseTo(400, 6);
    expect(CHARGE_FIELDS).not.toContain("deposit_total");
    expect(CHARGE_FIELDS).not.toContain("tax");
    // The guard's other half: the same 24 filed as other_charges IS cost, so
    // the column intake files a 7161 on is the contract.
    expect(
      costed(cost({ other_charges: 24 }, sixFour()).lines[0]).landed_value,
    ).toBeCloseTo(614.4, 6);
  });
});

describe("landedCost: bottles", () => {
  it("12 paid at 10 plus 1 free dilute to 9.2308 a bottle for the item", () => {
    const r = cost({}, [
      line({ item_key: "wine-a" }),
      line({
        line_no: 2,
        item_key: "wine-a",
        qty: 1,
        unit_price: 0,
        line_total: 0,
        listed_bottles: 1,
        accepted_bottles: 1,
      }),
    ]);
    expect(costed(r.lines[1]).basis).toContain("free goods");
    const item = r.items[0];
    expect(item.status === "costed" && item.accepted_bottles).toBe(13);
    expect(item.status === "costed" && item.landed_cost_per_bottle).toBeCloseTo(
      9.2308,
      4,
    );
  });

  it("billed 12 x 22 with 10 accepted costs 22.00 a bottle, not 26.40 (F2)", () => {
    const a = costed(
      cost({}, [
        line({ unit_price: 22, line_total: 264, accepted_bottles: 10 }),
      ]).lines[0],
    );
    expect(a.accepted_landed_value).toBeCloseTo(220, 6);
    expect(a.landed_cost_per_bottle).toBeCloseTo(22, 6);
    expect(a.basis).toContain("the 2 not accepted are left out of cost");
  });

  it("more bottles accepted than the line lists is unresolved", () => {
    const r = cost({}, [line({ accepted_bottles: 13 })]);
    expect(open(r.lines[0]).unresolved).toContain(
      "have no price on this paper",
    );
  });
});

describe("landedCost: tax follows the line's basis and the house's reclaim (ADR 0359 C3)", () => {
  // The same 10 bottles, printed two ways: 10 at 11.80 with 18 % KDV inside,
  // or 10 at 10.00 with 18 % KDV added on the paper. Header tax 18 either way.
  const inside = () =>
    line({
      qty: 10,
      unit_price: 11.8,
      line_total: 118,
      listed_bottles: 10,
      accepted_bottles: 10,
      price_tax_basis: "includes_tax",
      vat_rate_percent: 18,
    });
  const outside = () =>
    line({
      qty: 10,
      unit_price: 10,
      line_total: 100,
      listed_bottles: 10,
      accepted_bottles: 10,
      price_tax_basis: "excludes_tax",
      vat_rate_percent: 18,
    });

  it("KDV printed inside the price is taken out for a house that reclaims it: 10.00 a bottle, stamped net (QA round 4, #780)", () => {
    const r = cost({ tax: 18 }, [inside()], RECLAIMS);
    const a = costed(r.lines[0]);
    expect(a.net_line_value).toBeCloseTo(118, 6);
    expect(a.cost_value).toBeCloseTo(100, 6);
    expect(a.tax_taken_out).toBeCloseTo(18, 6);
    expect(a.landed_cost_per_bottle).toBeCloseTo(10, 6);
    expect(a.cost_tax_basis).toBe("net");
    expect(a.basis).toContain(
      "the 18.00 of tax inside its price is taken out, since the house reclaims it",
    );
    expect(r.tax_said).toBe(
      "Tax of 18.00 printed inside the prices is taken out of cost, since the house reclaims it.",
    );
    // The false sentence QA found: nothing may say the tax was simply "not cost".
    expect(r.left_out).not.toContain("tax");
  });

  it("KDV printed outside the price gives the same 10.00 a bottle for a house that reclaims it", () => {
    const r = cost({ tax: 18 }, [outside()], RECLAIMS);
    const a = costed(r.lines[0]);
    expect(a.cost_value).toBeCloseTo(100, 6);
    expect(a.tax_taken_out).toBeCloseTo(0, 6);
    expect(a.landed_cost_per_bottle).toBeCloseTo(10, 6);
    expect(a.cost_tax_basis).toBe("net");
    expect(r.tax_said).toBe("Cost is before tax, since the house reclaims it.");
  });

  it("a house that does not reclaim keeps the KDV in cost either way: 11.80 a bottle, stamped gross_cost", () => {
    for (const l of [inside(), outside()]) {
      const r = cost({ tax: 18 }, [l], DOES_NOT_RECLAIM);
      const a = costed(r.lines[0]);
      expect(a.cost_value).toBeCloseTo(118, 6);
      expect(a.tax_in_cost).toBeCloseTo(18, 6);
      expect(a.landed_cost_per_bottle).toBeCloseTo(11.8, 6);
      expect(a.cost_tax_basis).toBe("gross_cost");
      expect(r.tax_said).toBe(
        "Tax of 18.00 is in cost, since the house does not reclaim it.",
      );
    }
  });

  it("a house that does not charge VAT cannot reclaim it, whatever its reclaim answer says", () => {
    const a = costed(
      cost({ tax: 18 }, [inside()], {
        tax_basis: "not_vat_charging",
        reclaims_input_tax: true,
      }).lines[0],
    );
    expect(a.landed_cost_per_bottle).toBeCloseTo(11.8, 6);
    expect(a.cost_tax_basis).toBe("gross_cost");
  });

  it("a house with no answer costs as printed and its stamp is null, with the reason", () => {
    const unset = cost({ tax: 18 }, [inside()], UNSET);
    expect(costed(unset.lines[0]).landed_cost_per_bottle).toBeCloseTo(11.8, 6);
    expect(costed(unset.lines[0]).cost_tax_basis).toBeNull();
    expect(unset.tax_said).toContain("the house has not set its tax basis");
    const noReclaimAnswer = cost({ tax: 18 }, [outside()], {
      tax_basis: "prices_include_tax",
      reclaims_input_tax: null,
    });
    expect(costed(noReclaimAnswer.lines[0]).cost_value).toBeCloseTo(100, 6);
    expect(costed(noReclaimAnswer.lines[0]).cost_tax_basis).toBeNull();
    expect(noReclaimAnswer.tax_said).toContain(
      "has not said whether it reclaims the tax it pays",
    );
  });

  it("a reclaiming house's line with no rate is costed as printed and not stamped net; one that shows a rate but no basis is held (r103)", () => {
    const noRate = costed(
      cost({}, [{ ...inside(), vat_rate_percent: null }], RECLAIMS).lines[0],
    );
    expect(noRate.cost_value).toBeCloseTo(118, 6);
    expect(noRate.cost_tax_basis).toBeNull();
    expect(noRate.basis).toContain("the paper prints no tax rate for it");
    // The paper shows 18 % and cannot say whether the price holds it: held in
    // words, never booked as printed (DD-r102-17).
    const noBasis = open(
      cost({}, [{ ...inside(), price_tax_basis: null }], RECLAIMS).lines[0],
    );
    expect(noBasis.unresolved).toContain("tax basis unknown");
  });

  it("a line printed at rate 0 is not held beside a line whose basis is unknown (r103)", () => {
    const r = cost(
      {},
      [
        { ...inside(), line_no: 1, vat_rate_percent: 0, price_tax_basis: null },
        { ...inside(), line_no: 2, price_tax_basis: null },
      ],
      RECLAIMS,
    );
    expect(costed(r.lines[0]).cost_value).toBeCloseTo(118, 6);
    expect(open(r.lines[1]).unresolved).toContain("tax basis unknown");
  });

  it("a paper that prints tax but no rate and no basis is held for an answered house, and costed as printed for an unset one (r103)", () => {
    const l = [{ ...inside(), vat_rate_percent: null, price_tax_basis: null }];
    for (const house of [RECLAIMS, DOES_NOT_RECLAIM]) {
      const r = cost({ tax: 18 }, l, house);
      expect(open(r.lines[0]).unresolved).toContain("tax basis unknown");
    }
    const unset = cost({ tax: 18 }, l, UNSET);
    expect(costed(unset.lines[0]).cost_tax_basis).toBeNull();
  });

  it("a header tax that the lines' rates do not reach leaves every line unresolved", () => {
    const r = cost({ tax: 20 }, [inside()], RECLAIMS);
    expect(open(r.lines[0]).unresolved).toBe(
      "The paper prints tax of 20.00, but its lines' rates come to 18.00, so no line's cost can be final.",
    );
    expect(r.tax_said).toBe(
      "The paper's tax could not be treated, since none of its lines could be costed.",
    );
    // The audit's probe: tax 25 on a 100.00 line at 20 % excluded.
    const probe = cost(
      { tax: 25 },
      [
        line({
          line_total: 100,
          unit_price: 100 / 12,
          price_tax_basis: "excludes_tax",
          vat_rate_percent: 20,
        }),
      ],
      RECLAIMS,
    );
    expect(open(probe.lines[0]).unresolved).toContain(
      "The paper prints tax of 25.00, but its lines' rates come to 20.00",
    );
    expect(probe.tax_said).toBe(
      "The paper's tax could not be treated, since none of its lines could be costed.",
    );
  });

  it("the tax on freight that the paper states is counted in what tax_said reports (audit, #815)", () => {
    const keeps = cost(
      {
        freight: 10,
        charges_tax_basis: "excludes_tax",
        charges_vat_rate_percent: 20,
      },
      [
        line({
          line_total: 100,
          unit_price: 100 / 12,
          price_tax_basis: "excludes_tax",
          vat_rate_percent: 20,
        }),
      ],
      DOES_NOT_RECLAIM,
    );
    expect(costed(keeps.lines[0]).landed_value).toBeCloseTo(132, 6);
    expect(keeps.tax_said).toBe(
      "Tax of 22.00 is in cost, since the house does not reclaim it.",
    );
    const reclaims = cost(
      {
        freight: 12,
        charges_tax_basis: "includes_tax",
        charges_vat_rate_percent: 20,
        tax: 22,
      },
      [line({ price_tax_basis: "includes_tax", vat_rate_percent: 20 })],
      RECLAIMS,
    );
    expect(costed(reclaims.lines[0]).landed_value).toBeCloseTo(110, 6);
    expect(reclaims.tax_said).toBe(
      "Tax of 22.00 printed inside the prices is taken out of cost, since the house reclaims it.",
    );
    // Only the freight carries a rate, and no line can be costed.
    const untreated = cost(
      {
        freight: 10,
        discount_total: 500,
        charges_tax_basis: "excludes_tax",
        charges_vat_rate_percent: 20,
      },
      [line({ vat_rate_percent: 0 })],
      RECLAIMS,
    );
    open(untreated.lines[0]);
    expect(untreated.tax_said).toBe(
      "The paper's tax could not be treated, since none of its lines could be costed.",
    );
  });

  it("freight printed with KDV inside is shared before tax for a house that reclaims", () => {
    const lines = sixFour().map((l) => ({
      ...l,
      price_tax_basis: "excludes_tax" as const,
      vat_rate_percent: 18,
    }));
    const r = cost(
      {
        freight: 11.8,
        charges_tax_basis: "includes_tax",
        charges_vat_rate_percent: 18,
        tax: 181.8,
      },
      lines,
      RECLAIMS,
    );
    const [a, b] = r.lines.map(costed);
    expect(a.charge_share).toBeCloseTo(6, 6);
    expect(b.charge_share).toBeCloseTo(4, 6);
    expect(a.cost_tax_basis).toBe("net");
  });

  it("a line that carries a share of freight whose tax the paper does not state is not stamped", () => {
    const r = cost({ freight: 10 }, [outside()], RECLAIMS);
    const a = costed(r.lines[0]);
    expect(a.landed_value).toBeCloseTo(110, 6);
    expect(a.cost_tax_basis).toBeNull();
    expect(r.tax_said).toBe(
      "The price of 1 line is costed before tax, since the house reclaims it. 1 line carries a share of the paper's charges or discount whose tax is not known, so what its cost holds is not stated.",
    );
  });

  it("a line whose own tax is treated is never said to be costed as printed because its freight's tax is not known (audit, #812)", () => {
    // 120.00 with 20 % inside, plus freight 10 with no tax stated.
    const inclusive = line({
      price_tax_basis: "includes_tax",
      vat_rate_percent: 20,
    });
    const reclaims = cost({ freight: 10 }, [inclusive], RECLAIMS);
    const a = costed(reclaims.lines[0]);
    expect(a.cost_value).toBeCloseTo(100, 6);
    expect(a.tax_taken_out).toBeCloseTo(20, 6);
    expect(a.cost_tax_basis).toBeNull();
    expect(a.basis).toContain("the 20.00 of tax inside its price is taken out");
    expect(reclaims.tax_said).toBe(
      "Tax of 20.00 printed inside the prices is taken out of cost, since the house reclaims it. 1 line carries a share of the paper's charges or discount whose tax is not known, so what its cost holds is not stated.",
    );
    const keeps = cost(
      { freight: 10 },
      [
        {
          ...inclusive,
          price_tax_basis: "excludes_tax",
          line_total: 100,
          unit_price: 100 / 12,
        },
      ],
      DOES_NOT_RECLAIM,
    );
    expect(costed(keeps.lines[0]).tax_in_cost).toBeCloseTo(20, 6);
    expect(keeps.tax_said).toBe(
      "Tax of 20.00 is in cost, since the house does not reclaim it. 1 line carries a share of the paper's charges or discount whose tax is not known, so what its cost holds is not stated.",
    );
  });

  it("a paper none of whose lines could be costed never says nothing on it carries tax (audit, #812)", () => {
    const badRate = cost(
      {},
      [{ ...inside(), vat_rate_percent: 118 }],
      RECLAIMS,
    );
    open(badRate.lines[0]);
    expect(badRate.tax_said).toBe(
      "The paper's tax could not be treated, since none of its lines could be costed.",
    );
    const bigDiscount = cost(
      { discount_total: 500, tax: 18 },
      [outside()],
      RECLAIMS,
    );
    open(bigDiscount.lines[0]);
    expect(bigDiscount.tax_said).toBe(
      "The paper's tax could not be treated, since none of its lines could be costed.",
    );
    // A paper with no tax anywhere still says so.
    const untaxed = cost(
      {},
      [{ ...outside(), vat_rate_percent: 0 }],
      DOES_NOT_RECLAIM,
    );
    expect(untaxed.tax_said).toBe("Nothing on this paper carries tax.");
  });

  it("an item whose lines do not agree on what their cost holds is stamped null", () => {
    // r103: line 1 is rate 0, so the paper shows no tax and line 2 (rate
    // unknown, before tax, a house that keeps its tax) is still costed as
    // printed. Were the paper to show tax, line 2 would be held instead.
    const r = cost(
      {},
      [
        { ...outside(), item_key: "wine-a", vat_rate_percent: 0 },
        {
          ...outside(),
          line_no: 2,
          item_key: "wine-a",
          vat_rate_percent: null,
        },
      ],
      DOES_NOT_RECLAIM,
    );
    expect(costed(r.lines[0]).cost_tax_basis).toBe("gross_cost");
    expect(costed(r.lines[1]).cost_tax_basis).toBeNull();
    const item = r.items[0];
    expect(item.status === "costed" && item.cost_tax_basis).toBeNull();
  });

  it("a paper that shows tax, a keeping house, before-tax prices and no rate for the line is held (r103)", () => {
    const r = cost(
      {},
      [
        { ...outside(), item_key: "wine-a" },
        { ...outside(), line_no: 2, item_key: "wine-b", vat_rate_percent: null },
      ],
      DOES_NOT_RECLAIM,
    );
    expect(open(r.lines[1]).unresolved).toContain("tax rate unknown");
    expect(costed(r.lines[0]).cost_tax_basis).toBe("gross_cost");
  });

  it("a tax rate that is not a rate is unresolved", () => {
    const r = cost({}, [{ ...inside(), vat_rate_percent: 118 }], RECLAIMS);
    expect(open(r.lines[0]).unresolved).toContain(
      "prints a tax rate that is not a rate",
    );
  });
});

describe("shareByLargestRemainder (QA round 15, finding 3)", () => {
  it("adds back to the total in cents and moves no part more than a cent", () => {
    expect(shareByLargestRemainder(1, [30, 30, 30])).toEqual([0.34, 0.33, 0.33]);
    expect(shareByLargestRemainder(4.9, [10000])).toEqual([4.9]);
    const parts = shareByLargestRemainder(10.07, [3, 7, 11, 13]);
    expect(Math.round(parts.reduce((s, p) => s + p, 0) * 100)).toBe(1007);
    parts.forEach((p, i) =>
      expect(Math.abs(p - (10.07 * [3, 7, 11, 13][i]) / 34)).toBeLessThan(0.01),
    );
  });
  it("gives nothing to a line of no value and nothing out of nothing", () => {
    expect(shareByLargestRemainder(1, [0, 50, 50])).toEqual([0, 0.5, 0.5]);
    expect(shareByLargestRemainder(0, [1, 2])).toEqual([0, 0]);
  });
});

describe("landedCost: per-truck charges shared by bottles (r112 invoices-r112-g5)", () => {
  const byBottles = (
    h: Partial<LandedCostHeader>,
    lines: LandedCostLineInput[],
    house: HouseTax = UNSET,
  ) =>
    landedCost({
      header: { ...NO_HEADER, ...h },
      lines,
      house,
      charge_share_rule: "bottles",
    });
  // 6 bottles at 20 and 6 bottles at 200 on one truck.
  const cheapDear = () => [
    line({ qty: 6, unit_price: 20, line_total: 120, listed_bottles: 6, accepted_bottles: 6 }),
    line({
      line_no: 2,
      qty: 6,
      unit_price: 200,
      line_total: 1200,
      listed_bottles: 6,
      accepted_bottles: 6,
    }),
  ];

  it("the worked case: 44.00 freight on 6 x 20 and 6 x 200 is 3.67 a bottle on each", () => {
    const r = byBottles({ freight: 44 }, cheapDear());
    const [a, b] = r.lines.map(costed);
    expect(r.charge_share_rule).toBe("bottles");
    expect(a.charge_share).toBe(22);
    expect(b.charge_share).toBe(22);
    expect(a.landed_cost_per_bottle as number).toBeCloseTo(20 + 22 / 6, 6);
    expect(b.landed_cost_per_bottle as number).toBeCloseTo(200 + 22 / 6, 6);
    expect(a.basis).toContain("22.00 of the paper's freight, shared by bottles");
    expect(a.basis).not.toContain("line value");
  });

  it("the same paper stamped value (or not stamped) still gives 0.67 and 6.67 a bottle", () => {
    for (const rule of [undefined, null, "value"] as const) {
      const r = landedCost({
        header: { ...NO_HEADER, freight: 44 },
        lines: cheapDear(),
        house: UNSET,
        charge_share_rule: rule,
      });
      const [a, b] = r.lines.map(costed);
      expect(r.charge_share_rule).toBe("value");
      expect(a.charge_share).toBe(4);
      expect(b.charge_share).toBe(40);
      expect(a.basis).toContain("shared by line value");
    }
  });

  it("fuel, delivery and split-case go by bottles; other charges and the discount stay by value", () => {
    const r = byBottles(
      {
        freight: 10,
        fuel_surcharge: 4,
        delivery_fee: 6,
        split_case_fee: 4,
        other_charges: 13.2,
        discount_total: 6.6,
      },
      cheapDear(),
    );
    const [a, b] = r.lines.map(costed);
    // Truck pool 24.00 by 6 / 6; other charges 13.20 and discount 6.60 by 120 / 1200.
    expect(a.charge_share).toBeCloseTo(12 + 1.2, 6);
    expect(b.charge_share).toBeCloseTo(12 + 12, 6);
    expect(a.discount_share).toBeCloseTo(-0.6, 6);
    expect(b.discount_share).toBeCloseTo(-6, 6);
    expect(a.basis).toContain(
      "12.00 of the paper's freight, fuel, split case, delivery, shared by bottles",
    );
    expect(a.basis).toContain("1.20 of the paper's other charges, shared by line value");
    expect(a.basis).toContain("0.60 of the paper's discount, shared by line value");
  });

  it("free goods carry their bottles' share of the freight, and dilute their item", () => {
    const r = byBottles({ freight: 12 }, [
      line({ qty: 10, unit_price: 10, line_total: 100, listed_bottles: 10, accepted_bottles: 10, item_key: "x" }),
      line({
        line_no: 2,
        qty: 2,
        unit_price: 0,
        line_total: 0,
        listed_bottles: 2,
        accepted_bottles: 2,
        item_key: "x",
      }),
    ]);
    const [paid, free] = r.lines.map(costed);
    expect(paid.charge_share).toBe(10);
    expect(free.charge_share).toBe(2);
    expect(free.basis).toContain("2.00 of the paper's freight, shared by bottles");
    const item = r.items[0];
    expect(item.status).toBe("costed");
    // (100 + 12) over 12 bottles.
    if (item.status === "costed")
      expect(item.landed_cost_per_bottle as number).toBeCloseTo(112 / 12, 6);
  });

  it("only free goods and freight: the freight still lands on their bottles", () => {
    const r = byBottles({ freight: 5 }, [
      line({ qty: 5, unit_price: 0, line_total: 0, listed_bottles: 5, accepted_bottles: 5 }),
    ]);
    expect(costed(r.lines[0]).charge_share).toBe(5);
  });

  it("short bottles: the share is by bottles listed, and only the accepted ones carry cost", () => {
    const lines = cheapDear();
    lines[0].accepted_bottles = 3;
    const [a] = byBottles({ freight: 44 }, lines).lines.map(costed);
    expect(a.charge_share).toBe(22);
    expect(a.accepted_landed_value).toBeCloseTo((120 + 22) / 2, 6);
    expect(a.landed_cost_per_bottle as number).toBeCloseTo(20 + 22 / 6, 6);
  });

  it("lines counted in two units are shared by value, and say why", () => {
    const r = byBottles({ freight: 44 }, [
      cheapDear()[0],
      line({
        line_no: 2,
        qty: 3000,
        unit_price: 0.4,
        line_total: 1200,
        listed_bottles: 3000,
        accepted_bottles: 3000,
        unit: "g",
      }),
    ]);
    const [a, b] = r.lines.map(costed);
    expect(r.charge_share_rule).toBe("value");
    expect(a.charge_share).toBe(4);
    expect(b.charge_share).toBe(40);
    expect(a.basis).toContain(
      "shared by line value, since this paper's lines count in bottles and grams",
    );
  });

  it("one unit that is not a bottle is shared by that unit and said in it", () => {
    const keg = (n: number, o: Partial<LandedCostLineInput>) =>
      line({ listed_bottles: n, accepted_bottles: n, unit: "keg", ...o });
    const r = byBottles({ freight: 30 }, [
      keg(1, { qty: 1, unit_price: 100, line_total: 100 }),
      keg(2, { line_no: 2, qty: 2, unit_price: 300, line_total: 600 }),
    ]);
    const [a, b] = r.lines.map(costed);
    expect(a.charge_share).toBe(10);
    expect(b.charge_share).toBe(20);
    expect(a.basis).toContain("shared by kegs");
  });

  it("a line that cannot be priced still holds the whole paper", () => {
    const lines = cheapDear();
    lines[1].unit_price = null;
    lines[1].line_total = null;
    const r = byBottles({ freight: 44 }, lines);
    expect(open(r.lines[0]).unresolved).toContain("could not be priced");
  });

  it("freight printed with tax inside is shared before tax for a house that reclaims, still by bottles", () => {
    const inside = (o: Partial<LandedCostLineInput>) =>
      line({ price_tax_basis: "includes_tax", vat_rate_percent: 20, ...o });
    const r = byBottles(
      { freight: 52.8, charges_tax_basis: "includes_tax", charges_vat_rate_percent: 20 },
      [
        inside({ qty: 6, unit_price: 24, line_total: 144, listed_bottles: 6, accepted_bottles: 6 }),
        inside({ line_no: 2, qty: 6, unit_price: 240, line_total: 1440, listed_bottles: 6, accepted_bottles: 6 }),
      ],
      RECLAIMS,
    );
    const [a, b] = r.lines.map(costed);
    // 52.80 with 20 % inside is 44.00 before tax: 22.00 each.
    expect(a.charge_share).toBe(22);
    expect(b.charge_share).toBe(22);
  });

  // r113 (invoices-r113-2): the credit chain and the bottles pool on one paper.
  it("a credited line on a bottles paper: freight by bottles, then the credit off in cost terms", () => {
    const lines = cheapDear();
    lines[1] = { ...lines[1], credit: 120 };
    const r = byBottles({ freight: 44 }, lines, DOES_NOT_RECLAIM);
    const [a, b] = r.lines.map(costed);
    // The truck charge is shared as the paper billed it: 22.00 each.
    expect(a.charge_share).toBe(22);
    expect(b.charge_share).toBe(22);
    expect(a.credit_cost ?? 0).toBe(0);
    expect(b.credit_cost).toBe(120);
    expect(a.landed_value).toBe(142);
    expect(b.landed_value).toBe(1102);
    expect(b.landed_cost_per_bottle as number).toBeCloseTo(1102 / 6, 6);
    expect(b.basis).toContain("22.00 of the paper's freight, shared by bottles");
    expect(b.basis).toContain("The vendor credited 120.00 on this line");
    // To the cent: stock 1320.00 + freight 44.00 - credit 120.00.
    expect(Math.round((a.landed_value + b.landed_value) * 100)).toBe(124400);
  });

  it("a credit with a house whose tax answers are unknown holds the paper, bottles or not", () => {
    const lines = cheapDear();
    lines[1] = { ...lines[1], credit: 120 };
    const r = byBottles({ freight: 44 }, lines, UNSET);
    expect(r.lines.every((l) => l.status === "unresolved")).toBe(true);
    expect(open(r.lines[1]).unresolved).toContain("before or after tax is not known");
  });

  // Property (r113): with credits and a discount too, every line's landed
  // value adds back to the paper to the cent, and a credit never moves a share.
  it("2000 seeded papers with credits and a discount: the landed values add back to the paper", () => {
    let seed = 11;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const cents = (n: number) => Math.round(n * 100);
    let checked = 0;
    for (let k = 0; k < 2000; k++) {
      const n = 1 + Math.floor(rnd() * 6);
      const plain = Array.from({ length: n }, (_, i) => {
        const bottles = 1 + Math.floor(rnd() * 48);
        const price = rnd() < 0.15 ? 0 : Math.round(rnd() * 50000) / 100;
        const total = Math.round(price * bottles * 100) / 100;
        return line({
          line_no: i + 1,
          qty: bottles,
          unit_price: price,
          line_total: total,
          listed_bottles: bottles,
          accepted_bottles: bottles,
        });
      });
      const credited = plain.map((l) =>
        rnd() < 0.4 ? { ...l, credit: Math.round(rnd() * (l.line_total as number) * 100) / 100 } : l,
      );
      const stock = plain.reduce((s, l) => s + cents(l.line_total as number), 0);
      const h: Partial<LandedCostHeader> = {
        freight: Math.round(rnd() * 9999) / 100,
        split_case_fee: rnd() < 0.3 ? Math.round(rnd() * 999) / 100 : null,
        other_charges: rnd() < 0.5 ? Math.round(rnd() * 999) / 100 : null,
        discount_total: rnd() < 0.5 ? Math.round(rnd() * stock * 0.2) / 100 : null,
      };
      const r = byBottles(h, credited, DOES_NOT_RECLAIM);
      const r0 = byBottles(h, plain, DOES_NOT_RECLAIM);
      if (r.lines.some((l) => l.status !== "costed")) continue;
      checked++;
      const got = r.lines.map(costed);
      const before = r0.lines.map(costed);
      const charges = cents(h.freight ?? 0) + cents(h.split_case_fee ?? 0) + cents(h.other_charges ?? 0);
      const credit = credited.reduce((s, l) => s + cents(l.credit ?? 0), 0);
      // A credit never moves a share: the shares are as the paper billed them.
      got.forEach((l, i) => {
        expect(l.charge_share).toBe(before[i].charge_share);
        expect(l.discount_share).toBe(before[i].discount_share);
      });
      expect(got.reduce((s, l) => s + cents(l.charge_share), 0)).toBe(charges);
      expect(got.reduce((s, l) => s + cents(-l.discount_share), 0)).toBe(cents(h.discount_total ?? 0));
      expect(cents(got.reduce((s, l) => s + l.landed_value, 0))).toBe(
        stock + charges - cents(h.discount_total ?? 0) - credit,
      );
    }
    expect(checked).toBeGreaterThan(1500);
  });

  // Property: whatever the paper, the shares add back to each pool to the cent.
  it("2000 seeded papers: the truck pool and the value pool each add back to the cent", () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const cents = (n: number) => Math.round(n * 100);
    for (let k = 0; k < 2000; k++) {
      const n = 1 + Math.floor(rnd() * 6);
      const lines = Array.from({ length: n }, (_, i) => {
        const bottles = 1 + Math.floor(rnd() * 48);
        const free = rnd() < 0.15;
        const price = free ? 0 : Math.round(rnd() * 50000) / 100;
        return line({
          line_no: i + 1,
          qty: bottles,
          unit_price: price,
          line_total: Math.round(price * bottles * 100) / 100,
          listed_bottles: bottles,
          accepted_bottles: Math.floor(rnd() * (bottles + 1)),
        });
      });
      const h: Partial<LandedCostHeader> = {
        freight: Math.round(rnd() * 9999) / 100,
        fuel_surcharge: rnd() < 0.5 ? Math.round(rnd() * 999) / 100 : null,
        delivery_fee: rnd() < 0.5 ? Math.round(rnd() * 999) / 100 : null,
        other_charges: rnd() < 0.5 ? Math.round(rnd() * 999) / 100 : null,
      };
      const r: LandedCostResult = byBottles(h, lines);
      if (r.lines.some((l) => l.status !== "costed")) continue;
      const truck = cents((h.freight ?? 0) + (h.fuel_surcharge ?? 0) + (h.delivery_fee ?? 0));
      const all = truck + cents(h.other_charges ?? 0);
      const got = r.lines.map(costed);
      expect(got.reduce((s, l) => s + cents(l.charge_share), 0)).toBe(all);
      // The truck pool alone, by bottles: each share within a cent of exact.
      const listed = got.reduce((s, l) => s + l.listed_bottles, 0);
      if (!h.other_charges) {
        for (const l of got)
          expect(Math.abs(cents(l.charge_share) - (truck * l.listed_bottles) / listed)).toBeLessThan(1);
      }
    }
  });
});
