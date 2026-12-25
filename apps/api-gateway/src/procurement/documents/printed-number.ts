/**
 * Numbers and days as a supplier paper prints them: "1.704,00", "1,104.00",
 * "(120,00)", "12.08.2026". Pure. A text that has two honest readings says so
 * instead of choosing one.
 */

export type DecimalMark = "," | ".";

export interface NumberReading {
  value: number;
  /** The other honest reading ("1.234" is 1234 or 1.234), or null. */
  other: number | null;
}

/** A currency word or sign beside a figure. Anything else left over is not a number. */
const CURRENCY_WORDS =
  /(?:₺|\$|€|£|₽|руб(?:\.|лей|ля|ль)?|\b(?:TRY|TL|USD|EUR|GBP|CHF|RUB)\b|(?<=\d)(?:TRY|TL|USD|EUR|GBP|CHF|RUB)\b)/giu;

/** One bare figure, or null when the text is not exactly one figure. */
export function readNumber(
  text: string,
  mark: DecimalMark | null = null,
): NumberReading | null {
  let s = text.slice(0, 64).replace(CURRENCY_WORDS, "").replace(/[\s\u00a0\u202f'’]/g, "");
  let sign = 1;
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  } else if (/^[-−–]/.test(s)) {
    sign = -1;
    s = s.slice(1);
  } else if (/[-−–]$/.test(s)) {
    // "120,00-" on a credit; "120,-" (no cents) is not a minus.
    if (!/[.,][-−–]$/.test(s)) sign = -1;
    s = s.slice(0, -1).replace(/[.,]$/, "");
  } else if (s.startsWith("+")) s = s.slice(1);
  if (!/^(?:\d[\d.,]*|[.,]\d+)$/.test(s) || /[.,]$/.test(s)) return null;

  const plain = (int: string, frac: string): number => sign * Number(`${int || "0"}.${frac || "0"}`);
  const grouped = (int: string, sep: string): string | null => {
    const parts = int.split(sep);
    if (parts.length === 1) return int;
    if (!/^\d{1,3}$/.test(parts[0]) || !parts.slice(1).every((p) => /^\d{3}$/.test(p))) return null;
    return parts.join("");
  };

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? "." : ",";
    const cut = Math.max(lastDot, lastComma);
    if (s.indexOf(dec) !== cut) return null;
    const int = grouped(s.slice(0, cut), dec === "." ? "," : ".");
    return int === null ? null : { value: plain(int, s.slice(cut + 1)), other: null };
  }
  const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : null;
  if (sep === null) return { value: plain(s, ""), other: null };
  if (s.indexOf(sep) !== s.lastIndexOf(sep)) {
    const int = grouped(s, sep);
    return int === null ? null : { value: plain(int, ""), other: null };
  }
  const [int, frac] = s.split(sep);
  const asDecimal = plain(int, frac);
  if (frac.length !== 3 || !/^[1-9]\d{0,2}$/.test(int)) return { value: asDecimal, other: null };
  const asGrouped = plain(int + frac, "");
  if (mark === null) return { value: asDecimal, other: asGrouped };
  return { value: mark === sep ? asDecimal : asGrouped, other: null };
}

/**
 * Which mark this paper writes its decimals with, from the figures that can
 * only be read one way. Null when none says, or when they disagree.
 */
export function decimalMarkOf(texts: Iterable<string>): DecimalMark | null {
  let comma = false;
  let dot = false;
  for (const t of texts)
    for (const token of figuresIn(t)) {
      const r = readNumber(token);
      if (!r || r.other !== null) continue;
      const at = Math.max(token.lastIndexOf(","), token.lastIndexOf("."));
      if (at < 0) continue;
      const both = token.includes(",") && token.includes(".");
      const once = token.indexOf(token[at]) === at;
      // "1.234.567" groups with dots, so its decimals are commas.
      const dec = both || once ? token[at] : token[at] === "." ? "," : ".";
      if (dec === ",") comma = true;
      else dot = true;
    }
  return comma === dot ? null : comma ? "," : ".";
}

/** Every figure inside a printed text: "142,00 / KS(12)" holds "142,00" and "12". */
export function figuresIn(text: string): string[] {
  return (text.slice(0, 200).match(/\d[\d.,]*/g) ?? []).map((t) => t.replace(/[.,]+$/, ""));
}

const digitsOf = (n: number): string =>
  Math.abs(n).toFixed(6).replace(".", "").replace(/^0+/, "").replace(/0+$/, "");

/** True when two numbers are the same digits with the decimal mark elsewhere. */
export function sameDigits(a: number, b: number): boolean {
  return a !== b && a !== 0 && b !== 0 && digitsOf(a) === digitsOf(b);
}

/**
 * The printed text against the number read off it.
 *   agrees   one of the text's figures is that number
 *   misread  same digits, the decimal mark taken for a grouping mark (or the
 *            reverse): the text settles it, and `value` is what it says
 *   differs  the text shows another number
 *   unknown  the text holds no figure to compare
 */
export function comparePrinted(
  value: number,
  printed: string,
  mark: DecimalMark | null,
): { kind: "agrees" | "differs" | "unknown" } | { kind: "misread"; value: number } {
  const readings = figuresIn(printed)
    .map((t) => readNumber(t, mark))
    .filter((r): r is NumberReading => r !== null);
  if (!readings.length) return { kind: "unknown" };
  const near = (n: number) => Math.abs(Math.abs(n) - Math.abs(value)) < 5e-7;
  if (readings.some((r) => near(r.value) || (r.other !== null && near(r.other)))) return { kind: "agrees" };
  const moved = readings.filter((r) => r.other === null && sameDigits(r.value, value));
  if (moved.length === 1) return { kind: "misread", value: Math.sign(value) * Math.abs(moved[0].value) };
  return { kind: "differs" };
}

/**
 * A printed day as ISO, or null. "12.08.2026" is day first wherever dots are
 * used; with slashes "05/08/2026" is two different days, so it is refused.
 */
export function readDay(text: string): string | null {
  const s = text.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(s);
  if (m) return realDay(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  if (m) return realDay(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (!m) return null;
  const [a, b, y] = [+m[1], +m[2], +m[3]];
  if (a === b || a > 12) return realDay(y, b, a);
  return b > 12 ? realDay(y, a, b) : null;
}

function realDay(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}
