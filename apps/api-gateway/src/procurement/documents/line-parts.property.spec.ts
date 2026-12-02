import {
  allocateCents,
  centsToMoney,
  planLineParts,
  spreadLineMoney,
  toCents,
} from "./line-parts";

/**
 * Property spec for a mixed-case split (r111 invoices-r111-g5).
 *
 * For random lines and random splits, at 2 decimals and with odd cents:
 *   Σ part amounts = line_total, Σ part bottles = qty_bottles,
 *   each shared amount is within one cent of its exact quota,
 *   and the leftover cents go to the largest remainders, ties to the earlier part.
 * Seeded (mulberry32), so a failure names a seed that reproduces it.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RUNS = 2000;

function randomCase(rnd: () => number) {
  const nParts = 2 + Math.floor(rnd() * 7);
  const bottles = Array.from({ length: nParts }, () => 1 + Math.floor(rnd() * 24));
  const qty = bottles.reduce((a, b) => a + b, 0);
  // Odd cents on purpose: 1 cent up to 99,999.99, a tenth of them credits.
  let cents = BigInt(1 + Math.floor(rnd() * 9_999_999));
  if (rnd() < 0.1) cents = -cents;
  return { bottles, qty, cents };
}

describe("a mixed-case split, for random lines (property)", () => {
  it("shares the line's money and bottles exactly, every time", () => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const rnd = mulberry32(seed);
      const { bottles, qty, cents } = randomCase(rnd);
      const plan = planLineParts(
        { qtyBottles: `${qty}.000`, lineTotal: centsToMoney(cents) },
        bottles.map((b, i) => ({ inventoryId: `good-${i}`, qtyBottles: b })),
      );
      if (!plan.ok) throw new Error(`seed ${seed}: refused: ${plan.reason}`);
      const sumAmount = plan.parts.reduce((a, p) => a + (toCents(p.amount) as bigint), 0n);
      const sumBottles = plan.parts.reduce((a, p) => a + p.qtyBottles, 0);
      if (sumAmount !== cents) throw new Error(`seed ${seed}: Σ amounts ${sumAmount} ≠ ${cents}`);
      if (sumBottles !== qty) throw new Error(`seed ${seed}: Σ bottles ${sumBottles} ≠ ${qty}`);
      for (const p of plan.parts) {
        if (!/^-?\d+\.\d{2}$/.test(p.amount as string))
          throw new Error(`seed ${seed}: ${p.amount} is not 2 decimals`);
        // |share × W − total × w| < W  ⇔  within one cent of the exact quota.
        const gap = (toCents(p.amount) as bigint) * BigInt(qty) - cents * BigInt(p.qtyBottles);
        const abs = gap < 0n ? -gap : gap;
        if (abs >= BigInt(qty)) throw new Error(`seed ${seed}: part ${p.partNo} is a cent or more off its quota`);
      }
    }
  });

  it("gives the leftover cents to the largest remainders, ties to the earlier part", () => {
    for (let seed = 1; seed <= RUNS; seed++) {
      const rnd = mulberry32(seed * 7919);
      const { bottles, qty, cents } = randomCase(rnd);
      const mag = cents < 0n ? -cents : cents;
      const shares = allocateCents(mag, bottles);
      const W = BigInt(qty);
      const floors = bottles.map((b) => (mag * BigInt(b)) / W);
      const rems = bottles.map((b) => (mag * BigInt(b)) % W);
      const bumped = shares.map((s, i) => s - floors[i]);
      for (const b of bumped)
        if (b !== 0n && b !== 1n) throw new Error(`seed ${seed}: a share moved ${b} cents off its floor`);
      // Every bumped part outranks every part left at its floor.
      for (let i = 0; i < bottles.length; i++)
        for (let j = 0; j < bottles.length; j++) {
          if (bumped[i] !== 1n || bumped[j] !== 0n) continue;
          const outranks = rems[i] > rems[j] || (rems[i] === rems[j] && i < j);
          if (!outranks) throw new Error(`seed ${seed}: part ${j} has the larger claim on a cent than part ${i}`);
        }
      // And a credit shares as the mirror of the charge.
      const credit = allocateCents(-mag, bottles);
      credit.forEach((c, i) => {
        if (c !== -shares[i]) throw new Error(`seed ${seed}: the credit is not the charge's mirror`);
      });
    }
  });

  it("spreads allowance and deposit by bottles, adding back to the line", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const rnd = mulberry32(seed * 104729);
      const { bottles, qty } = randomCase(rnd);
      const allowance = BigInt(Math.floor(rnd() * 100_000));
      const deposit = BigInt(Math.floor(rnd() * 5_000));
      const parts = bottles.map((b, i) => ({ partNo: i + 1, inventoryId: null, orderLineId: null, qtyBottles: b, amount: null }));
      const spread = spreadLineMoney(
        { qtyBottles: qty, lineTotal: null, allowance: centsToMoney(allowance), deposit: centsToMoney(deposit) },
        parts,
      );
      const sa = spread.reduce((a, s) => a + (toCents(s.allowance) as bigint), 0n);
      const sd = spread.reduce((a, s) => a + (toCents(s.deposit) as bigint), 0n);
      if (sa !== allowance || sd !== deposit) throw new Error(`seed ${seed}: allowance/deposit do not add back`);
    }
  });

  it("takes printed prices that add up, and refuses any that miss by a cent", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const rnd = mulberry32(seed * 31337);
      const { bottles, qty, cents } = randomCase(rnd);
      const shares = allocateCents(cents, bottles.map(() => 1)); // printed, not by bottles
      const line = { qtyBottles: qty, lineTotal: centsToMoney(cents) };
      const ok = planLineParts(
        line,
        bottles.map((b, i) => ({ orderLineId: `ol-${i}`, qtyBottles: b, printedAmount: centsToMoney(shares[i]) })),
      );
      if (!ok.ok || ok.parts.some((p, i) => p.amount !== centsToMoney(shares[i]) || p.amountSource !== "printed"))
        throw new Error(`seed ${seed}: printed prices that add up were not used as printed`);
      const off = shares.map((s, i) => (i === 0 ? s + 1n : s));
      const refused = planLineParts(
        line,
        bottles.map((b, i) => ({ orderLineId: `ol-${i}`, qtyBottles: b, printedAmount: centsToMoney(off[i]) })),
      );
      if (refused.ok) throw new Error(`seed ${seed}: printed prices a cent off were accepted`);
    }
  });
});
