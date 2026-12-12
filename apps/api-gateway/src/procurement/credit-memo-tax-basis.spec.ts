/**
 * r115 invoices-r115-2 (DD-r115-22, DD-r114-35, DD-r113-34 e): the credit
 * memo's own tax basis. Written FIRST, against #2989's head, where a credit
 * is always read in the invoice line's printed terms (D-r110-3e): a memo
 * that prints 110.00 WITH 10 % tax against a before-tax line took 110.00 off
 * a reclaiming house's net instead of 100.00.
 *
 * P: for a VAT house that has answered, on a line whose basis and rate are
 *    proven, the credit comes off cost as the memo's pre-tax amount for a
 *    house that reclaims, and as its with-tax amount for one that does not,
 *    whatever basis the line and the memo each print.
 * U: a memo that proves no basis holds the line, "tax basis unknown".
 * K: a house that charges no VAT (US) and an unset house read exactly as
 *    before, memo or no memo; so does a memo on the line's own basis.
 */
import {
  CostedLine,
  HouseTax,
  LandedCostHeader,
  LandedCostLineInput,
  PrintedTaxBasis,
  UnresolvedLine,
  landedCost,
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
const RECLAIMS: HouseTax = { tax_basis: "prices_exclude_tax", reclaims_input_tax: true };
const KEEPS: HouseTax = { tax_basis: "prices_include_tax", reclaims_input_tax: false };
const US: HouseTax = { tax_basis: "not_vat_charging", reclaims_input_tax: false };
const UNSET: HouseTax = { tax_basis: "unset", reclaims_input_tax: null };

const line = (o: Partial<LandedCostLineInput> = {}): LandedCostLineInput => ({
  line_no: 1,
  qty: 10,
  uom: "bottle",
  pack_size: 1,
  price_base_qty: null,
  unit_price: 100,
  line_total: 1000,
  allowance: null,
  deposit: null,
  price_tax_basis: "excludes_tax",
  vat_rate_percent: 10,
  listed_bottles: 10,
  accepted_bottles: 10,
  ...o,
});
const run = (l: LandedCostLineInput, house: HouseTax) => landedCost({ header: NO_HEADER, lines: [l], house });
const costed = (r: ReturnType<typeof run>) => r.lines[0] as CostedLine;

describe("a credit memo's own tax basis (DD-r115-22)", () => {
  it("a memo of 110.00 with 10 % tax on a before-tax line: a reclaiming house takes 100.00 off net", () => {
    const c = costed(run(line({ credit: 110, credit_tax_basis: "includes_tax" }), RECLAIMS));
    expect(c.status).toBe("costed");
    expect(c.credit_cost).toBeCloseTo(100, 9);
    expect(c.landed_value).toBeCloseTo(900, 9);
    expect(c.basis).toContain("The credit memo prints 110.00 with tax; at 10 % that is 100.00 in this line's terms.");
  });

  it("the same memo for a house that keeps the tax takes the whole 110.00 off gross", () => {
    const c = costed(run(line({ credit: 110, credit_tax_basis: "includes_tax" }), KEEPS));
    expect(c.credit_cost).toBeCloseTo(110, 9);
    expect(c.landed_value).toBeCloseTo(990, 9);
  });

  it("a memo of 100.00 before tax on a with-tax line: a keeping house takes 110.00 off gross", () => {
    const l = line({ unit_price: 110, line_total: 1100, price_tax_basis: "includes_tax", credit: 100, credit_tax_basis: "excludes_tax" });
    expect(costed(run(l, KEEPS)).credit_cost).toBeCloseTo(110, 9);
    expect(costed(run(l, RECLAIMS)).credit_cost).toBeCloseTo(100, 9);
  });

  it("a memo that proves no basis holds the line: tax basis unknown", () => {
    const r = run(line({ credit: 110, credit_tax_basis: null }), RECLAIMS);
    const u = r.lines[0] as UnresolvedLine;
    expect(u.status).toBe("unresolved");
    expect(u.unresolved).toBe(
      "Line 1 was credited 110.00: tax basis unknown. The credit memo does not say whether its amount includes tax, so this line's cost stays open until someone reads the memo.",
    );
    expect(u.cause).toBe("tax_basis");
  });

  it("a memo on the other basis with no proven line rate holds, in words", () => {
    // The paper prints its tax (100.00) but no rate beside the line. A
    // reclaiming house on a before-tax line needs no rate for the line itself,
    // so only the memo's other basis holds it.
    const l = line({ vat_rate_percent: null, credit: 110, credit_tax_basis: "includes_tax" });
    const shown = { ...NO_HEADER, tax: 100 };
    expect(landedCost({ header: shown, lines: [{ ...l, credit_tax_basis: undefined }], house: RECLAIMS }).lines[0].status).toBe("costed");
    const u = landedCost({ header: shown, lines: [l], house: RECLAIMS }).lines[0] as UnresolvedLine;
    expect(u.status).toBe("unresolved");
    expect(u.unresolved).toContain("the line's tax rate is not known");
  });

  it("a US house and an unset house read exactly as before, memo or no memo", () => {
    for (const house of [US, UNSET])
      for (const memo of ["includes_tax", "excludes_tax", null] as (PrintedTaxBasis | null)[]) {
        const before = run(line({ credit: 110 }), house);
        expect(run(line({ credit: 110, credit_tax_basis: memo }), house)).toEqual(before);
      }
  });

  it("a memo on the line's own basis, or on a 0 % line, reads exactly as before", () => {
    expect(run(line({ credit: 110, credit_tax_basis: "excludes_tax" }), RECLAIMS)).toEqual(run(line({ credit: 110 }), RECLAIMS));
    const zero = line({ vat_rate_percent: 0, credit: 50 });
    expect(run({ ...zero, credit_tax_basis: null }, KEEPS)).toEqual(run(zero, KEEPS));
  });

  it("2000 seeded lines: the credit off cost is the memo's pre-tax amount (reclaims) or with-tax amount (keeps)", () => {
    let seed = 5;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const RATES = [1, 8, 10, 18, 20];
    const BASES: PrintedTaxBasis[] = ["includes_tax", "excludes_tax"];
    let checked = 0;
    for (let k = 0; k < 2000; k++) {
      const rate = RATES[Math.floor(rnd() * RATES.length)];
      const r = rate / 100;
      const qty = 1 + Math.floor(rnd() * 48);
      const price = Math.round((1 + rnd() * 400) * 100) / 100;
      const total = Math.round(price * qty * 100) / 100;
      const lineBasis = BASES[Math.floor(rnd() * 2)];
      const memoBasis = BASES[Math.floor(rnd() * 2)];
      const M = Math.round(rnd() * total * 0.8 * 100) / 100;
      const house = rnd() < 0.5 ? RECLAIMS : KEEPS;
      const c = run(
        line({ qty, unit_price: price, line_total: total, listed_bottles: qty, accepted_bottles: qty, price_tax_basis: lineBasis, vat_rate_percent: rate, credit: M, credit_tax_basis: memoBasis }),
        house,
      ).lines[0];
      if (c.status !== "costed") continue;
      checked++;
      const memoPre = memoBasis === "includes_tax" ? M / (1 + r) : M;
      const memoGross = memoBasis === "includes_tax" ? M : M * (1 + r);
      const want = house.reclaims_input_tax ? memoPre : memoGross;
      expect(Math.abs(((c as CostedLine).credit_cost ?? 0) - want)).toBeLessThan(1e-6);
    }
    expect(checked).toBeGreaterThan(1500);
  });
});
