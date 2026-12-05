/**
 * Bracketed groups in a header or a number format, found in linear time.
 *
 * The header readers used regular expressions of the shape
 * `/\(([^)]*)\)|\[([^\]]*)\]/g`. On a cell with many openers and no closer
 * (`((((…`), each opener scans to the end of the cell and fails, so the work
 * grows with the square of the cell's length: a 20,000-character header took
 * about a second, and a request may carry 15 MB (merge train B2 gate). These
 * scanners return exactly what those expressions matched, left to right and
 * without overlap, remembering the next closer so no stretch is scanned twice.
 */

export interface BracketGroup {
  /** Index of the opener. */
  start: number;
  /** Index just past the closer. */
  end: number;
  /** The text between opener and closer. */
  inner: string;
}

/** JavaScript's `.` (no `s` flag) stops at these. */
const LINE_BREAK = /[\n\r\u2028\u2029]/g;

/**
 * Each group opened by a key of `pairs` and closed by its value, as the
 * alternation of `/<open>([^<close>]*)<close>/` per pair finds them with `g`.
 * With `sameLine`, as `/<open>.*?<close>/` does instead: no line break between
 * opener and closer. An opener with no closer after it opens nothing, and the
 * scan moves on one character, as the expression does.
 */
export function bracketGroups(
  text: string,
  pairs: Readonly<Record<string, string>>,
  sameLine = false,
): BracketGroup[] {
  const groups: BracketGroup[] = [];
  // closer -> the index of its next occurrence at or after the position it was
  // looked up from (-1: none to the end). Valid while that index >= the next start.
  const nextClose = new Map<string, number>();
  let nextBreak = -2; // -2: not looked up yet; -1: none to the end
  const closeAt = (close: string, from: number): number => {
    const known = nextClose.get(close);
    if (known !== undefined && (known === -1 || known >= from)) return known;
    const at = text.indexOf(close, from);
    nextClose.set(close, at);
    return at;
  };
  const breakAt = (from: number): number => {
    if (nextBreak === -1 || nextBreak >= from) return nextBreak;
    LINE_BREAK.lastIndex = from;
    const m = LINE_BREAK.exec(text);
    nextBreak = m ? m.index : -1;
    return nextBreak;
  };
  let i = 0;
  while (i < text.length) {
    const close = pairs[text[i]];
    const j = close === undefined ? -1 : closeAt(close, i + 1);
    const b = j !== -1 && sameLine ? breakAt(i + 1) : -1;
    if (j === -1 || (b !== -1 && b < j)) {
      i++;
      continue;
    }
    groups.push({ start: i, end: j + 1, inner: text.slice(i + 1, j) });
    i = j + 1;
  }
  return groups;
}

/** `text` with every group replaced by `by`, as `text.replace(expression, by)` would. */
export function replaceBracketGroups(
  text: string,
  pairs: Readonly<Record<string, string>>,
  by: string,
  sameLine = false,
): string {
  let out = "";
  let from = 0;
  for (const g of bracketGroups(text, pairs, sameLine)) {
    out += text.slice(from, g.start) + by;
    from = g.end;
  }
  return out + text.slice(from);
}

/** `(…)` and `[…]`: a header's brackets. */
export const ROUND_AND_SQUARE: Readonly<Record<string, string>> = { "(": ")", "[": "]" };
