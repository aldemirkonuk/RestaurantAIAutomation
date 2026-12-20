/**
 * Reading a vendor's email with a fixed set of words (ADR 0440).
 *
 * The model only points: it copies a phrase and picks what the phrase DOES and
 * what it is ABOUT, from two closed lists. How sure the vendor sounds is not
 * asked of the model. It is read here from the small words people use for it
 * ("could", "about", "unless"), so the same phrase always gets the same answer.
 */

export const ACTS = [
  "offers",
  "asks",
  "agrees",
  "refuses",
  "promises",
  "changes",
  "complains",
  "informs",
] as const;
export type Act = (typeof ACTS)[number];

export const TOPICS = [
  "price",
  "quantity",
  "wine",
  "stock",
  "delivery",
  "payment",
  "paperwork",
  "relationship",
] as const;
export type Topic = (typeof TOPICS)[number];

export type Sure = "firm" | "soft" | "conditional";
export type Seen = "email" | "attachment";

export interface ReadItem {
  quote: string;
  act: Act;
  about: Topic;
  sure: Sure;
  /** The small words that decided `sure`, as written in our list. */
  words: string[];
  /** It says when, but not a date: "soon", "shortly". */
  vagueWhen: boolean;
  /** An agreement with a "not" in it: never treated as a yes. */
  mixed: boolean;
  seen: Seen;
}

export interface Reading {
  items: ReadItem[];
  /** Phrases the model claimed that are not in the email. They are not used. */
  notFound: number;
}

export const MAX_ITEMS = 6;

/** Lower case, no accents, one kind of quote and space, so "İ" and "i" meet. */
export function fold(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Which of `words` occur in folded `text` as whole words. */
export function wordsIn(text: string, words: readonly string[]): string[] {
  return words.filter((w) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`, "u").test(
      text,
    ),
  );
}

/** Words that make a statement less than certain. English, then Turkish. */
export const SOFT_WORDS = [
  "about",
  "around",
  "roughly",
  "approximately",
  "approx",
  "maybe",
  "perhaps",
  "probably",
  "possibly",
  "might",
  "may",
  "could",
  "should",
  "hope",
  "hopefully",
  "expect",
  "i think",
  "we think",
  "i believe",
  "looks like",
  "try to",
  "will try",
  "see what i can do",
  "see what we can do",
  "in principle",
  "as far as i know",
  "a few",
  "a couple",
  "some",
  "belki",
  "sanirim",
  "galiba",
  "muhtemelen",
  "yaklasik",
  "civarinda",
  "umarim",
  "birkac",
] as const;

/** Words that hang a statement on something else. */
export const CONDITION_WORDS = [
  "if",
  "unless",
  "provided",
  "as long as",
  "subject to",
  "depending on",
  "depends on",
  "on condition",
  "only for",
  "minimum",
  "at least",
  "when you order",
  "eger",
  "sartiyla",
  "kosuluyla",
  "en az",
] as const;

export const NOT_WORDS = [
  "not",
  "no",
  "never",
  "none",
  "cannot",
  "can't",
  "won't",
  "don't",
  "isn't",
  "unable",
  "no longer",
  "degil",
  "yok",
  "maalesef",
] as const;

export const VAGUE_WHEN_WORDS = [
  "soon",
  "shortly",
  "asap",
  "as soon as possible",
  "in due course",
  "later",
  "yakinda",
  "en kisa surede",
] as const;

/**
 * Set phrases whose small words do not mean what they say. "No problem" is a
 * yes and "if you have any questions" is a goodbye. Removed before the lists
 * are read.
 */
const SET_PHRASES = [
  /\bif you (have|need|want) any(thing)?( \w+)?/g,
  /\bif possible\b/g,
  /\b(no|not a) (problem|worries|issue)\b/g,
  /\bwhy not\b/g,
  /\bmore or less\b/g,
  // "May" the month, and "about" the subject.
  /\b(in|by|on|until|from|early|mid|late|end of) may\b/g,
  /\bmay \d/g,
  /\b\d{1,2}(st|nd|rd|th)? may\b/g,
  /\b(think|thinking|talk|talking|ask|asking|know|information|info|details|question|questions|email|write|writing) about\b/g,
  /\bwhat about\b/g,
];

export function sureOf(
  quote: string,
  act: Act,
): Pick<ReadItem, "sure" | "words" | "vagueWhen" | "mixed"> {
  let t = fold(quote);
  for (const p of SET_PHRASES) t = t.replace(p, " ");
  const conditions = wordsIn(t, CONDITION_WORDS);
  // "Could you send it?" is politeness, not doubt.
  const soft = act === "asks" ? [] : wordsIn(t, SOFT_WORDS);
  return {
    sure: conditions.length ? "conditional" : soft.length ? "soft" : "firm",
    words: [...conditions, ...soft],
    vagueWhen: wordsIn(t, VAGUE_WHEN_WORDS).length > 0,
    mixed: act === "agrees" && wordsIn(t, NOT_WORDS).length > 0,
  };
}

/**
 * Turn the model's raw `reading` into checked items. A phrase that is not in
 * the email is dropped and counted; with an attachment it is kept but marked,
 * because the words may be inside the file, which code cannot search.
 */
export function readLetter(
  raw: unknown,
  vendorText: string,
  hasAttachment: boolean,
): Reading | null {
  if (!Array.isArray(raw)) return null;
  const text = fold(vendorText);
  const items: ReadItem[] = [];
  const seenQuotes = new Set<string>();
  let notFound = 0;
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const { quote, act, about } = r as Record<string, unknown>;
    if (typeof quote !== "string" || !quote.trim()) continue;
    if (!ACTS.includes(act as Act) || !TOPICS.includes(about as Topic))
      continue;
    const q = fold(quote);
    if (q.length < 2) continue;
    const inEmail = text.includes(q);
    if (!inEmail && !hasAttachment) {
      notFound++;
      continue;
    }
    const key = `${act}|${about}|${q}`;
    if (seenQuotes.has(key)) continue;
    seenQuotes.add(key);
    if (items.length < MAX_ITEMS)
      items.push({
        quote: quote.trim().slice(0, 200),
        act: act as Act,
        about: about as Topic,
        ...sureOf(quote, act as Act),
        seen: inEmail ? "email" : "attachment",
      });
  }
  return { items, notFound };
}

/** Every number written in the text, read both as 1,200.50 and as 1.200,50. */
export function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.match(/\d[\d.,]*/g) ?? []) {
    const s = m.replace(/[.,]+$/, "");
    for (const n of [
      Number(s.replace(/,/g, "")),
      Number(s.replace(/\./g, "").replace(",", ".")),
    ])
      if (Number.isFinite(n)) out.add(n);
  }
  return out;
}

/** Is this bottle price in the text, on its own or as the price of a case? */
export function priceIsWritten(
  price: number,
  text: string,
  bottlesPerCase?: number | null,
): boolean {
  const packs = new Set([
    1,
    3,
    6,
    12,
    ...(bottlesPerCase ? [bottlesPerCase] : []),
  ]);
  for (const n of numbersIn(text))
    for (const p of packs)
      if (Math.abs(n - price * p) <= 0.005 * p) return true;
  return false;
}
