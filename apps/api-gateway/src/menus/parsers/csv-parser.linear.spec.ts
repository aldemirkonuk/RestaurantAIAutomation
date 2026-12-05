import { CsvParserService, readRecords } from "./csv-parser.service";
import { ROUND_AND_SQUARE, bracketGroups, replaceBracketGroups } from "./bracket-groups";
import { excelFormatMark, headerMoneyMark } from "./price-mark";

/**
 * A sheet is read in time linear in its size (merge train B2 gate).
 *
 * Three reads grew with the square of a cell's length:
 *   - readRecords trimmed the growing cell at every `"` outside quotes, so a
 *     cell `a"""…` (400,000 quotes) took seconds;
 *   - the header readers (headerKey, readHeader's bracket, headerMoneyMark)
 *     and excelFormatMark used `/\(([^)]*)\)|…/g`-shaped expressions, which
 *     rescan to the end of the cell from every opener that never closes: a
 *     20,000-character `((((…` header took about a second.
 * A request may carry 15 MB (main.ts), so each was a way to hold the gateway.
 *
 * Only shapes that were quadratic are timed: each takes tens of ms on the fix
 * and seconds or more on the pre-fix code, so a slow runner cannot flip either
 * verdict. Wide and long sheets (columns, rows, unclosed quotes per row) were
 * already linear and are not timed here: their cost is real work, and a wall
 * clock bound on it failed on CI (1.8 s for 100,000 columns under load). The
 * bound is generous (a linear read of these takes tens of ms here); the
 * pre-fix code takes seconds on the quote run and minutes on the headers.
 * PRE-FIX PROOF: with readRecords back on `cell.trim() === ""`, the quote-run
 * cases exceed the bound; with headerKey back on its expression, the header
 * cases do.
 *
 * Parity: the new code must read every sheet exactly as before. The
 * differential cases below run the pre-fix algorithms (copied here verbatim)
 * against the new ones on thousands of generated inputs over the characters
 * that matter (quotes, delimiters, line breaks, every kind of space, brackets).
 */

const BOUND_MS = 1000;
const read = (csv: string) => new CsvParserService().read(csv);
const timed = (f: () => unknown) => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};

describe("CsvParserService.read is linear in the sheet's size", () => {
  it.each<[string, string]>([
    ["a cell of 'a' and 400,000 quotes", "Name,Price\nWine,1\na" + '"'.repeat(400_000) + ",2\n"],
    ["the same in the header", "a" + '"'.repeat(400_000) + ",Name\nWine,1\n"],
    ["400,000 spaces, a letter, 400,000 quotes", "Name,Price\n" + " ".repeat(400_000) + "a" + '"'.repeat(400_000) + ",1\n"],
    ["400,000 quoted blank cells then a quote", "Name,Price\n" + ' "  "'.repeat(400_000) + ",1\n"],
    ["a header of 60,000 '(' never closed", "Name," + "(".repeat(60_000) + "\nWine,1\n"],
    ["a header of 60,000 '[' never closed", "Name," + "[".repeat(60_000) + "\nWine,1\n"],
    ["a price header of 60,000 '(' never closed", "Name,Price " + "(".repeat(60_000) + "\nWine,1\n"],
    ["a price header of 60,000 '[' and a money mark", "Name,Fiyat " + "[".repeat(60_000) + "$\nWine,1\n"],
    ["a header of 60,000 '( ' pairs", "Name," + "( ".repeat(60_000) + "\nWine,1\n"],
    ["a quoted header of 60,000 '(' over line breaks", 'Name,"' + "(\n".repeat(60_000) + '"\nWine,1\n'],
  ])("%s reads in well under a second", (_name, csv) => {
    const ms = timed(() => read(csv));
    expect(ms).toBeLessThan(BOUND_MS);
  });

  it("a number format of 150,000 '[' never closed is read in well under a second", () => {
    expect(timed(() => excelFormatMark("[".repeat(150_000) + "$"))).toBeLessThan(BOUND_MS);
    expect(timed(() => excelFormatMark('"' + "[".repeat(150_000) + "€"))).toBeLessThan(BOUND_MS);
  });

  it("a header money read of 60,000 '(' never closed is read in well under a second", () => {
    expect(timed(() => headerMoneyMark("(".repeat(60_000) + "€"))).toBeLessThan(BOUND_MS);
  });

  it("still reads the line the long cell sits beside", () => {
    const items = read("Name,Price\nWine,1\na" + '"'.repeat(400_000) + ",2\n").items;
    expect(items[0]).toEqual(expect.objectContaining({ name: "Wine", bottle_price: 1 }));
    expect(items[1].name).toBe("a" + '"'.repeat(400_000));
  });
});

// ---------------------------------------------------------------------------
// Parity with the pre-fix code
// ---------------------------------------------------------------------------

type Rec = { cells: string[]; raw: string; row: number };

/** readRecords as it was at a05dec6ce, verbatim but for its name. */
function readRecordsBefore(
  text: string,
  delimiter: string,
  opts: { lineBound?: boolean; firstRow?: number } = {},
): { records: Rec[]; unclosed: { at: number; row: number } | null } {
  const records: Rec[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let start = 0;
  let row = opts.firstRow ?? 1;
  let startRow = row;

  const endRecord = (end: number) => {
    cells.push(cell);
    records.push({ cells, raw: text.slice(start, end), row: startRow });
    cells = [];
    cell = "";
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes && opts.lineBound && (ch === "\n" || ch === "\r"))
      inQuotes = false;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) row++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      cell = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      endRecord(i);
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row++;
      start = i + 1;
      startRow = row;
    } else {
      cell += ch;
    }
  }
  if (inQuotes) return { records, unclosed: { at: start, row: startRow } };
  if (start < text.length || cells.length > 0 || cell !== "")
    endRecord(text.length);
  return { records, unclosed: null };
}

/** A small seeded generator, so a failure names an input that can be replayed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function gen(alphabet: string[], next: () => number, max: number): string {
  const n = Math.floor(next() * max);
  let out = "";
  for (let i = 0; i < n; i++) out += alphabet[Math.floor(next() * alphabet.length)];
  return out;
}

// Every kind of character readRecords treats differently, and every space
// String.prototype.trim removes (including the ones `\s` must agree on).
const CSV_ALPHABET = ['"', '"', '"', ",", ";", "\t", "\n", "\r", " ", "a", "b", "\u00a0", "\u2028", "\u2029", "\ufeff", "\u3000", "\u200b", "\u180e"];
const BRACKET_ALPHABET = ["(", ")", "[", "]", '"', "\n", "\r", "\u2028", " ", "a", "$", "€", "T", "L"];

describe("the linear reads say exactly what the old ones said", () => {
  it("readRecords agrees with the pre-fix code on 20,000 generated sheets, both modes, every delimiter", () => {
    const next = rng(20261204);
    for (let k = 0; k < 20_000; k++) {
      const text = gen(CSV_ALPHABET, next, 40);
      for (const delimiter of [",", ";", "\t"]) {
        for (const opts of [{}, { lineBound: true, firstRow: 3 }]) {
          const want = readRecordsBefore(text, delimiter, opts);
          const got = readRecords(text, delimiter, opts);
          if (JSON.stringify(got) !== JSON.stringify(want)) {
            expect({ text, delimiter, opts, got }).toEqual({ text, delimiter, opts, got: want });
          }
        }
      }
    }
  });

  it("bracketGroups agrees with the expressions it replaces on 20,000 generated strings", () => {
    const next = rng(7);
    for (let k = 0; k < 20_000; k++) {
      const s = gen(BRACKET_ALPHABET, next, 30);
      // headerKey's expression: `.` stops at a line break.
      expect(replaceBracketGroups(s, ROUND_AND_SQUARE, " ", true)).toBe(s.replace(/\(.*?\)|\[.*?\]/g, " "));
      // readHeader's and headerMoneyMark's: a group may span lines.
      expect(bracketGroups(s, ROUND_AND_SQUARE).map((g) => g.inner)).toEqual(
        Array.from(s.matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g), (m) => m[1] ?? m[2]),
      );
      expect(replaceBracketGroups(s, ROUND_AND_SQUARE, " ")).toBe(s.replace(/\(([^)]*)\)|\[([^\]]*)\]/g, " "));
      // excelFormatMark's: locale tags and quoted literals.
      expect(replaceBracketGroups(s, { "[": "]", '"': '"' }, "")).toBe(s.replace(/\[[^\]]*\]|"[^"]*"/g, ""));
    }
  });

  it("headerMoneyMark and excelFormatMark still read the shapes their own specs name", () => {
    expect(headerMoneyMark("Şişe Fiyatı (TL)")).toBe("TL");
    expect(headerMoneyMark("Bottle [EUR]")).toBe("EUR");
    expect(headerMoneyMark("Fiyat (kadeh) €")).toBe("€");
    expect(headerMoneyMark("Price (glass)")).toBeNull();
    expect(excelFormatMark('#,##0.00 "TL"')).toBe("TL");
    expect(excelFormatMark("[$€-x-euro2] #,##0.00")).toBe("€");
    expect(excelFormatMark("[$-41F]$#,##0")).toBe("$");
  });
});
