/**
 * The options and add-ons a menu PRINTS on one line (r112 menu-g2, decision
 * D2 of GAP-menu-gap-r112): "add chicken +4", "choice of fries or salad",
 * "extra shot 1,50". Kept as printed text beside the line and NEVER carried
 * into a house price, the carry, the plan fingerprint or menuDiff pairing.
 *
 * Sizes are not options: "Small 8 / Large 12" is printed_sizes (#2349); an
 * option whose label is one of the line's printed sizes is dropped here.
 *
 * Never invented: an option is kept only when its label is on the line's raw
 * text, and a line whose raw text did not come back keeps none. A delta is
 * read by the one menu price reader (menu-price.ts) into integer minor units
 * of the line's money; an option priced in another money, or in a money whose
 * digits are unknown, keeps its label only. A delta is 'add' only when a "+"
 * is printed; otherwise its kind is not guessed (null).
 *
 * Rejected: modifier groups with min/max rules (POS configuration the menu
 * does not print); options as their own menu lines (doubles lines, breaks the
 * carry and menuDiff pairing).
 */
import { markIsPrinted } from "./printed-marks";
import { readMenuPrice } from "./menu-price";

export const MAX_PRINTED_OPTIONS = 12;
export const MAX_OPTION_LABEL_CHARS = 60;

export interface PrintedOption {
  label: string;
  /** Integer minor units of the line's money; null when no price is printed or it is in another money. */
  delta_minor: number | null;
  price_kind: "add" | "replace" | null;
}

/** Money marks and codes a menu prints, to ISO 4217. */
const MONEY_MARKS: Record<string, string> = {
  "₺": "TRY", TL: "TRY", TRY: "TRY",
  $: "USD", USD: "USD",
  "€": "EUR", EUR: "EUR",
  "£": "GBP", GBP: "GBP",
  "¥": "JPY", JPY: "JPY",
};

/** The ISO code a printed money mark or code names, or null. */
export function moneyOfMark(mark: unknown): string | null {
  if (typeof mark !== "string") return null;
  const m = mark.trim();
  return MONEY_MARKS[m] ?? MONEY_MARKS[m.toUpperCase()] ?? (/^[A-Za-z]{3}$/.test(m) ? m.toUpperCase() : null);
}

/** Minor digits of an ISO money (JPY 0, TRY 2, KWD 3), or null. */
export function minorDigits(currency: string | null): number | null {
  if (!currency) return null;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? null;
  } catch {
    return null;
  }
}

const MARK_AT_END = /^(?:([₺$€£¥]|TL|TRY|USD|EUR|GBP|JPY)\s*)?([\d.,\s]+?)(?:\s*([₺$€£¥]|TL|TRY|USD|EUR|GBP|JPY))?$/i;

/** One option's printed price as a delta, in the line's money. */
export function optionDelta(price: unknown, lineCurrency: string | null): { delta_minor: number | null; price_kind: "add" | null } {
  if (price === null || price === undefined || price === "") return { delta_minor: null, price_kind: null };
  let text = typeof price === "number" ? String(price) : typeof price === "string" ? price.trim() : "";
  if (!text) return { delta_minor: null, price_kind: null };
  const add = text.startsWith("+");
  if (add) text = text.slice(1).trim();
  const kind = add ? ("add" as const) : null;
  if (/^[-−]/.test(text)) return { delta_minor: null, price_kind: kind };
  const m = MARK_AT_END.exec(text);
  if (!m) return { delta_minor: null, price_kind: kind };
  const printedMoney = moneyOfMark(m[1] ?? m[3] ?? null);
  if (printedMoney && printedMoney !== lineCurrency) return { delta_minor: null, price_kind: kind };
  const digits = minorDigits(lineCurrency);
  if (digits === null) return { delta_minor: null, price_kind: kind };
  const read = readMenuPrice(m[2]);
  if (read.amount === null || read.amount <= 0) return { delta_minor: null, price_kind: kind };
  return { delta_minor: Math.round(read.amount * 10 ** digits), price_kind: kind };
}

const fold = (s: string) => s.replace(/\s+/g, " ").trim().toLocaleLowerCase();

/** The options of one line that may be stored, or null when none is kept. */
export function keepPrintedOptions(
  options: unknown,
  rawText: string | null | undefined,
  lineCurrency: string | null,
  sizes: unknown = null,
): PrintedOption[] | null {
  if (!Array.isArray(options) || options.length === 0 || options.length > MAX_PRINTED_OPTIONS) return null;
  if (!rawText) return null;
  const sizeLabels = new Set(
    (Array.isArray(sizes) ? sizes : []).map((s) => (typeof s?.label === "string" ? fold(s.label) : "")).filter(Boolean),
  );
  const seen = new Set<string>();
  const kept: PrintedOption[] = [];
  for (const o of options) {
    if (!o || typeof o !== "object" || Array.isArray(o)) continue;
    const entry = o as Record<string, unknown>;
    if (typeof entry.label !== "string") continue;
    const label = entry.label.replace(/\s+/g, " ").trim();
    if (!label || label.length > MAX_OPTION_LABEL_CHARS) continue;
    if (!markIsPrinted(label, rawText)) continue;
    const key = fold(label);
    if (sizeLabels.has(key) || seen.has(key)) continue;
    seen.add(key);
    kept.push({ label, ...optionDelta(entry.price, lineCurrency) });
  }
  return kept.length > 0 ? kept : null;
}

/** "add chicken +4, choice of fries or salad": the options as one line of words. */
export function optionsWords(options: PrintedOption[] | null, format: (minor: number) => string): string | null {
  if (!options || options.length === 0) return null;
  return options
    .map((o) => (o.delta_minor === null ? o.label : `${o.label} ${o.price_kind === "add" ? "+" : ""}${format(o.delta_minor)}`))
    .join(", ");
}
