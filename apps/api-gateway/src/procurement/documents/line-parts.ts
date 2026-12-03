/**
 * line-parts — a mixed-case paper line split into the goods it holds
 * (r111 invoices-r111-g5).
 *
 * "Mixed case ×1 180.00" covers 6 Malbec and 6 Chardonnay. Without a split the
 * line meets one order line (`line-matcher.ts` is one-to-one): one good gets 12
 * bottles at 15.00, the other's lots keep their estimate, and its order line
 * reads as not invoiced. A split keeps the paper's line as the paper printed it
 * (its `line_no` is what every citation names, ADR 0104) and lays parts under
 * it: each part is a good or an order line plus a bottle count.
 *
 * INVARIANTS, held here and again in `set_procurement_line_parts` (SQL):
 *   1. Σ part bottles = the line's qty_bottles.
 *   2. Σ part amounts = the line's line_total, to the cent, or every amount is
 *      unknown when the line prints no total (unknown is never 0, #1163).
 *   3. A shared amount is line_total × bottles_part / Σ bottles, allocated in
 *      cents by LARGEST REMAINDER, ties to the earlier part. Allowance and
 *      deposit are spread the same way, on read.
 *   4. Printed per-part prices are used as printed, all or none, and must add
 *      up to the line's total; otherwise the split is refused in words.
 *
 * All money is integer cents in BigInt: line_total is numeric(12,2) and
 * qty_bottles numeric(12,3), so total × bottles can pass 2^53.
 *
 * Pure: no I/O.
 */

/** One part as the caller asks for it. */
export interface LinePartRequest {
  inventoryId?: string | null;
  orderLineId?: string | null;
  qtyBottles: number;
  /** The price the paper prints for this part, for the whole part. */
  printedAmount?: number | string | null;
}

/** The paper line being split, as stored. */
export interface SplitLine {
  qtyBottles: number | string | null;
  lineTotal: number | string | null;
  allowance?: number | string | null;
  deposit?: number | string | null;
  uom?: string | null;
}

export interface PlannedPart {
  partNo: number;
  inventoryId: string | null;
  orderLineId: string | null;
  qtyBottles: number;
  /** "15.00", or null when the line prints no total. */
  amount: string | null;
  amountSource: "printed" | "shared" | null;
}

export type PlanResult =
  | { ok: true; parts: PlannedPart[] }
  | { ok: false; reason: string };

/** Units that are not counted in bottles; a split of them is not a case of goods. */
const OPAQUE_UOMS = new Set(["keg", "liter"]);

/**
 * Money to integer cents, or null when it is not a 2-decimal amount.
 * A string is read as written ("180.00"); a number must be within a micro-cent
 * of a whole cent, so 0.1 + 0.2 reads as 30 cents and 1.005 is refused.
 */
export function toCents(value: number | string | null | undefined): bigint | null {
  if (value == null || value === "") return null;
  if (typeof value === "string") {
    const m = value.trim().match(/^(-)?(\d+)(?:\.(\d{1,2}))?$/);
    if (!m) return null;
    const cents = BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0") || "0");
    return m[1] ? -cents : cents;
  }
  if (!Number.isFinite(value)) return null;
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-6) return null;
  return BigInt(rounded);
}

/** Integer cents to "15.00" / "-0.07". */
export function centsToMoney(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/**
 * Share `totalCents` over `weights` so the shares add back to the total exactly.
 *
 * LARGEST REMAINDER: every share starts at floor(total × w / W); the cents the
 * floors leave over go one each to the shares with the largest remainders,
 * ties to the earlier index. A negative total (a credit line) is shared as its
 * magnitude and given back its sign, so a credit splits the way a charge does.
 * Weights must be non-negative integers with a positive sum.
 */
export function allocateCents(totalCents: bigint, weights: readonly number[]): bigint[] {
  if (!weights.length) return [];
  const w = weights.map((x) => {
    if (!Number.isInteger(x) || x < 0)
      throw new RangeError(`a weight must be a whole number of bottles, got ${x}`);
    return BigInt(x);
  });
  const sum = w.reduce((a, b) => a + b, 0n);
  if (sum <= 0n) throw new RangeError("the weights add up to nothing");
  const sign = totalCents < 0n ? -1n : 1n;
  const total = totalCents * sign;
  const shares = w.map((x) => (total * x) / sum);
  const rems = w.map((x, i) => ({ i, r: (total * x) % sum }));
  let left = total - shares.reduce((a, b) => a + b, 0n);
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of rems) {
    if (left <= 0n) break;
    shares[i] += 1n;
    left -= 1n;
  }
  return shares.map((s) => s * sign);
}

/** A whole, positive number of bottles, or null. */
function wholeBottles(v: number | string | null | undefined): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  return Math.abs(n - Math.round(n)) < 1e-9 ? Math.round(n) : null;
}

/**
 * Plan a split, or refuse it in words. Nothing here reads or writes the house:
 * whether each good and order line is this house's is the database's answer
 * (composite keys in the migration), and the service maps it to a 404.
 */
export function planLineParts(line: SplitLine, parts: readonly LinePartRequest[]): PlanResult {
  if (line.uom && OPAQUE_UOMS.has(line.uom))
    return {
      ok: false,
      reason: `This line is counted in ${line.uom}s, not bottles, so it is not a case of goods and cannot be split into them.`,
    };
  const lineBottles = wholeBottles(line.qtyBottles);
  if (lineBottles == null)
    return {
      ok: false,
      reason: `This line reads ${String(line.qtyBottles)} bottles, which is not a whole number of bottles to share out.`,
    };
  if (parts.length < 2)
    return {
      ok: false,
      reason: "A split needs at least two goods. To pair the whole line with one good, link the line instead.",
    };

  const seen = new Set<string>();
  const bottles: number[] = [];
  for (const [i, p] of parts.entries()) {
    const inv = p.inventoryId ?? null;
    const ol = p.orderLineId ?? null;
    if (!inv && !ol)
      return { ok: false, reason: `Part ${i + 1} names no good and no order line, so its bottles would land nowhere.` };
    const key = `${inv ?? ""}|${ol ?? ""}`;
    if (seen.has(key))
      return { ok: false, reason: `Part ${i + 1} names the same good and order line as an earlier part. Put their bottles in one part.` };
    seen.add(key);
    if (ol && parts.some((q, j) => j !== i && (q.orderLineId ?? null) === ol))
      return { ok: false, reason: `Two parts name the same order line. Each part meets its own order line.` };
    const b = wholeBottles(p.qtyBottles);
    if (b == null)
      return { ok: false, reason: `Part ${i + 1} reads ${String(p.qtyBottles)} bottles. A part holds a whole number of bottles, at least one.` };
    bottles.push(b);
  }
  const sumBottles = bottles.reduce((a, b) => a + b, 0);
  if (sumBottles !== lineBottles)
    return {
      ok: false,
      reason: `The parts hold ${sumBottles} bottles and the line holds ${lineBottles}. They must hold the same bottles, no more and no fewer.`,
    };

  const printedGiven = parts.map((p) => p.printedAmount != null && p.printedAmount !== "");
  const anyPrinted = printedGiven.some(Boolean);
  const allPrinted = printedGiven.every(Boolean);
  const totalCents = toCents(line.lineTotal);

  let amounts: (bigint | null)[];
  let source: PlannedPart["amountSource"];
  if (anyPrinted) {
    if (!allPrinted)
      return { ok: false, reason: "Some parts have a printed price and some do not. Give the paper's price for every part, or for none and the total is shared by bottles." };
    if (totalCents == null)
      return { ok: false, reason: "The line prints no total, so the parts' printed prices cannot be checked against it. Correct the line's total first." };
    const printed = parts.map((p) => toCents(p.printedAmount));
    const bad = printed.findIndex((c) => c == null);
    if (bad >= 0)
      return { ok: false, reason: `Part ${bad + 1}'s printed price reads ${String(parts[bad].printedAmount)}, which is not an amount in cents.` };
    const sum = (printed as bigint[]).reduce((a, b) => a + b, 0n);
    if (sum !== totalCents)
      return {
        ok: false,
        reason: `The printed prices add up to ${centsToMoney(sum)} and the line's total is ${centsToMoney(totalCents)}. They must agree to the cent, so nothing was split.`,
      };
    amounts = printed;
    source = "printed";
  } else if (totalCents == null) {
    amounts = parts.map(() => null);
    source = null;
  } else {
    amounts = allocateCents(totalCents, bottles);
    source = "shared";
  }

  return {
    ok: true,
    parts: parts.map((p, i) => ({
      partNo: i + 1,
      inventoryId: p.inventoryId ?? null,
      orderLineId: p.orderLineId ?? null,
      qtyBottles: bottles[i],
      amount: amounts[i] == null ? null : centsToMoney(amounts[i] as bigint),
      amountSource: amounts[i] == null ? null : source,
    })),
  };
}

/** A stored part, as the readers see it. */
export interface StoredPart {
  partNo: number;
  inventoryId: string | null;
  orderLineId: string | null;
  qtyBottles: number;
  amount: number | string | null;
}

export interface PartShares {
  partNo: number;
  allowance: string | null;
  deposit: string | null;
}

/**
 * The line's allowance and deposit, spread over its parts by bottles, the same
 * largest-remainder rule as the amounts. Null stays null: an allowance the
 * paper does not print is unknown, not zero.
 */
export function spreadLineMoney(line: SplitLine, parts: readonly StoredPart[]): PartShares[] {
  const weights = parts.map((p) => Number(p.qtyBottles));
  const spread = (v: SplitLine["allowance"]) => {
    const c = toCents(v ?? null);
    return c == null ? parts.map(() => null) : allocateCents(c, weights).map(centsToMoney);
  };
  const allowance = spread(line.allowance);
  const deposit = spread(line.deposit);
  return parts.map((p, i) => ({ partNo: p.partNo, allowance: allowance[i], deposit: deposit[i] }));
}

/**
 * A part's landed unit cost: (amount + its share of charges) / bottles.
 *
 * `bottles` is the denominator the caller costs on. On main a line is costed
 * per invoiced bottle (`unit_price`), so the verified-cost reader passes the
 * part's own bottles and a split line costs what the same line unsplit would;
 * a charge-landing lane that costs per accepted bottle passes accepted bottles
 * and the part's share of charges. Unknown money, or no bottles, is null: a
 * cost nobody can state is not a cost of 0.
 */
export function partLandedUnit(
  amount: number | string | null,
  chargeShare: number | string | null,
  bottles: number,
): number | null {
  const a = toCents(amount);
  if (a == null || !Number.isFinite(bottles) || bottles <= 0) return null;
  const c = toCents(chargeShare ?? "0") ?? 0n;
  if (!Number.isInteger(bottles)) return null;
  // Four decimals, the scale of unit_price numeric(12,4), half away from zero.
  const total = a + c;
  const mag = total < 0n ? -total : total;
  const d = BigInt(bottles);
  const tenThousandths = (mag * 100n * 2n + d) / (2n * d);
  return (total < 0n ? -1 : 1) * (Number(tenThousandths) / 10000);
}

/**
 * A line's charge share spread over its parts by bottles, so each part's
 * landed unit carries its own cents and the parts add back to the line.
 */
export function shareCharges(lineChargeCents: bigint, parts: readonly StoredPart[]): bigint[] {
  return allocateCents(lineChargeCents, parts.map((p) => Number(p.qtyBottles)));
}

/**
 * A credit on a split line, shared over its parts (r112 invoices-r112-8).
 *
 * A credited price claim gives back part of what the line was billed, so each
 * part takes the credit in proportion to what IT was billed (its amount), by
 * largest remainder in cents, ties to the earlier part. The shares add back to
 * the credit exactly. When any part's amount is unknown (the line printed no
 * total) the bottles are the weights, which is what the shared amounts were.
 */
export function shareCredit(creditCents: bigint, parts: readonly StoredPart[]): bigint[] {
  const amounts = parts.map((p) => toCents(p.amount));
  const byValue = amounts.every((a): a is bigint => a != null && a >= 0n) && amounts.some((a) => (a as bigint) > 0n);
  return allocateCents(
    creditCents,
    byValue ? amounts.map((a) => Number(a)) : parts.map((p) => Number(p.qtyBottles)),
  );
}

/** The columns of an invoice line a split replaces with its parts. */
export interface SplitPaperLine {
  document_id: string;
  line_no: number | null;
  inventory_id: string | null;
  qty?: number | string | null;
  qty_bottles: number | string | null;
  free_goods_qty?: number | string | null;
  unit_price: number | string | null;
  uom?: string | null;
  pack_size?: number | string | null;
  price_base_qty?: number | string | null;
  price_base_uom?: string | null;
  line_total?: number | string | null;
  allowance?: number | string | null;
  deposit?: number | string | null;
  credit?: number | null;
  part_no?: number | null;
}

export type PartRows<T> = { ok: true; rows: T[] } | { ok: false; reason: string };

/**
 * A split line as the lines of its goods, for the landed-cost run (r112
 * invoices-r112-8). Each part becomes one line in bottles: its own good, its
 * own bottles, its own amount as the printed total, and its share of the
 * line's allowance, deposit (by bottles, `spreadLineMoney`) and credit (by
 * value, `shareCredit`). So the paper's charges and discount, which landing
 * shares by line value, reach each good by what it was billed, and the parts'
 * money adds back to the line to the cent.
 *
 * Refused in words, never guessed: free bottles on the line (the split does
 * not say whose they are), and a line whose bottles or total no longer match
 * its parts (it was corrected after the split).
 */
export function partRows<T extends SplitPaperLine>(line: T, parts: readonly StoredPart[]): PartRows<T> {
  const n = line.line_no;
  const free = Number(line.free_goods_qty ?? 0);
  if (Number.isFinite(free) && free > 0)
    return { ok: false, reason: `line ${n} is split into its goods and also lists ${free} free, and the split does not say which good the free bottles are` };
  const bottles = parts.reduce((s, p) => s + Number(p.qtyBottles), 0);
  if (bottles !== Number(line.qty_bottles))
    return { ok: false, reason: `line ${n} now lists ${line.qty_bottles} bottles but its split covers ${bottles}, so it was changed after it was split; split it again` };
  const total = toCents(line.line_total ?? null);
  const amounts = parts.map((p) => toCents(p.amount));
  if (total != null && (amounts.some((a) => a == null) || amounts.reduce<bigint>((s, a) => s + (a ?? 0n), 0n) !== total))
    return { ok: false, reason: `line ${n} now totals ${line.line_total} but its split does not add up to it, so it was changed after it was split; split it again` };
  const money = spreadLineMoney(
    { qtyBottles: line.qty_bottles, lineTotal: line.line_total ?? null, allowance: line.allowance, deposit: line.deposit },
    parts,
  );
  const credit = line.credit == null ? null : toCents(line.credit);
  if (line.credit != null && credit == null)
    return { ok: false, reason: `line ${n} has a credit of ${line.credit}, which is not an amount in cents` };
  const credits = credit == null ? null : shareCredit(credit, parts);
  return {
    ok: true,
    rows: parts.map((p, i) => {
      const a = amounts[i];
      const b = Number(p.qtyBottles);
      return {
        ...line,
        inventory_id: p.inventoryId,
        part_no: p.partNo,
        qty: b,
        qty_bottles: b,
        free_goods_qty: null,
        uom: "bottle",
        pack_size: null,
        price_base_qty: null,
        price_base_uom: null,
        unit_price: a == null ? null : partLandedUnit(centsToMoney(a), null, b),
        line_total: a == null ? null : centsToMoney(a),
        allowance: money[i].allowance,
        deposit: money[i].deposit,
        credit: credits ? Number(centsToMoney(credits[i])) : null,
      };
    }),
  };
}
