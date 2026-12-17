/**
 * Cost the garnish (r112 drinks-g2): "1 of 12 from one Orange". A counted line in `each` whose amount is
 * under one piece is a share of a piece: it is stored as qtyEntered = 1/N, with no new column (the ratio
 * is the quantity). It is read back as N when |1/qty - round(1/qty)| < 1e-6 and N is 2 to 100; any other
 * amount (0.3 each, 1.5 each) is an ordinary amount and prints as one.
 *
 * Rounding, said once: the database turns the amount into qty_base in thousandths of a piece, rounding
 * half-up (recipe_qty_base, each = 1000 each_milli). 1/12 is stored as 83/1000 of a piece, so its cost is
 * 0.4% under the exact twelfth; 1/100 is 10/1000, exact. The worst case over N = 2..100 is +4.5% at N = 95
 * (11/1000 for 1/95), then -3.0% at 97 and +3.4% at 94; it is within 2.0% up to N = 50 and 1.1% up to N = 24.
 * The money is a share of one piece, so the cap stays at 100 (lowering it would strand saved lines); the
 * bound is stated here and pinned by a loop over N (pieceShare.test.ts). N stops at 100 so qty_base is
 * never 0 (the table refuses 0). A prep pull counts whole pieces from the exact 1/N, never from qty_base,
 * and rounds UP.
 *
 * A share line has no usable share of its own (it is already a share of what is bought), so the sheet
 * sends null and nothing is discounted twice. A good bought by weight prices it through its piece weight
 * (piece_grams); with none stated the line waits for a weight, as any piece line does, and is never 0.
 *
 * Session's calls: printed as "1 of 12 from one Orange" in the amount's place; the line's own noun
 * ("twist") is not stored and not guessed from the label. A pasted garnish stays not counted (#910);
 * the sheet only OFFERS to cost it.
 */
export const PIECE_MIN = 1;
export const PIECE_MAX = 100;
export const PIECE_SAID = `A piece is shared 1 to ${PIECE_MAX} ways, in whole numbers.`;

const fold = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/** N when `qty` is 1/N of a piece (N 2 to 100), else null. */
export function pieceN(qty: number | null | undefined): number | null {
  if (qty == null || !Number.isFinite(qty) || qty <= 0 || qty >= 1) return null;
  const inv = 1 / qty;
  const n = Math.round(inv);
  if (Math.abs(inv - n) >= 1e-6) return null;
  return n >= 2 && n <= PIECE_MAX ? n : null;
}

/** A typed N: a whole number from 1 to 100, else null. */
export function readPieceN(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= PIECE_MIN && n <= PIECE_MAX ? n : null;
}

/** A line is a share of a piece: counted, in `each`, and its amount reads back as 1/N. */
export function isPieceShare(l: { role?: string | null; unit?: string | null; qty: number | null | undefined }): boolean {
  return (l.role == null || l.role === 'stocked') && l.unit === 'each' && pieceN(l.qty) != null;
}

/**
 * The amount's words for `times` serves of a share line: "1 of 12 from one", "4 of 12 from one"; the
 * good's name follows it where the amount is printed. Past one piece: "20, 12 from one".
 */
export function pieceAmount(qty: number, times = 1): string | null {
  const n = pieceN(qty);
  if (n == null) return null;
  const k = Math.round(qty * n * times * 1000) / 1000;
  return k <= n ? `${k} of ${n} from one` : `${k}, ${n} from one`;
}

/** Whole pieces to pull for `shares` shares of 1/N, rounded UP: 20 twists at 12 from one is 2. */
export function wholePieces(shares: number, n: number): number {
  return Math.ceil(shares / n - 1e-9);
}

/** The fraction of a piece the database prices for 1/N: thousandths, rounded half-up (1/12 -> 0.083). */
export const pricedShare = (n: number) => Math.round(1000 / n) / 1000;

/**
 * Whether a counted line carries the Garnish text: its folded label holds the whole folded garnish ("Orange twist"
 * carries "orange twist"), or, for a counted line in `each`, the garnish holds its whole label at word boundaries
 * ("Orange twist, expressed" is carried by the "Orange twist" share). A line named only "Lime" in ml does not carry
 * "Lime wheel": that is the lime juice, not the garnish; so the second way needs the unit `each`.
 */
type Counted = { role: string; label: string; unit?: string | null };
const wordsOf = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
function carries(r: Counted, g: string): boolean {
  if (r.role === 'untracked') return false;
  if (fold(r.label).includes(g)) return true;
  const label = wordsOf(r.label);
  return r.unit === 'each' && label !== '' && ` ${wordsOf(g)} `.includes(` ${label} `);
}

export function garnishUncosted(garnish: string, rows: Counted[]): boolean {
  const g = fold(garnish);
  if (!g) return false;
  return !rows.some((r) => carries(r, g));
}

/**
 * "Cost it": the rows with the garnish as a counted share line, its N still to type. A counted line already
 * carrying the garnish is left as it is and its key returned (nothing is appended). A not-counted line
 * already carrying the garnish (a pasted one) is turned counted in place, so it is never listed twice;
 * otherwise a line is appended. Returns the rows and the key of the line to open the shelf on.
 */
export function costGarnish<R extends { key: string; role: string; label: string; unit?: string | null }>(
  rows: R[],
  garnish: string,
  make: (label: string) => R,
): { rows: R[]; key: string } {
  const g = fold(garnish);
  // A counted line already carries it ("Orange twist" under "Orange twist, expressed"): open that one, never a second.
  const carried = g ? rows.find((r) => carries(r, g)) : undefined;
  if (carried) return { rows, key: carried.key };
  const pasted = rows.find((r) => r.role === 'untracked' && fold(r.label).includes(g));
  if (pasted) {
    const turned = { ...make(pasted.label), key: pasted.key };
    return { rows: rows.map((r) => (r.key === pasted.key ? turned : r)), key: pasted.key };
  }
  const added = make(garnish.trim());
  return { rows: [...rows, added], key: added.key };
}
