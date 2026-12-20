/**
 * Understanding the manager (ADR 0440): what their short notes mean, and how
 * this house writes. Both are read from fixed lists and from letters already
 * sent, so nothing new is stored and the same note always means the same thing.
 */
import { fold, wordsIn } from "./reading";
import type { Move } from "./plan";

interface Meaning {
  phrases: string[];
  means: string;
  move?: Move;
  say?: string[];
}

/** The first meaning with a move decides the move. Style meanings add up. */
export const GLOSSARY: Meaning[] = [
  {
    phrases: [
      "hold off",
      "wait",
      "not yet",
      "park it",
      "leave it for now",
      "bekle",
      "beklesin",
    ],
    means: "Do not agree to anything yet. Buy time.",
    move: "escalate",
    say: ["Thank them", "Say we will come back to them"],
  },
  {
    phrases: [
      "push back",
      "push them",
      "too expensive",
      "too much",
      "too high",
      "get it down",
      "lower",
      "haggle",
      "see what you can do",
      "pahali",
      "indirim iste",
      "pazarlik",
    ],
    means: "Ask for a better price.",
    move: "counter",
    say: ["Ask for our target price", "Give one short reason"],
  },
  {
    phrases: [
      "hold firm",
      "stand firm",
      "don't move",
      "do not move",
      "don't budge",
      "same price",
    ],
    means: "Repeat our price. Do not offer more.",
    move: "counter",
    say: ["Repeat our price", "Do not offer anything higher"],
  },
  {
    phrases: ["ask them", "find out", "check with them", "sor"],
    means: "Ask the vendor before deciding.",
    move: "clarify",
    say: ["Ask what the manager wants to know"],
  },
  {
    phrases: [
      "go ahead",
      "sounds good",
      "take it",
      "happy with that",
      "tamam",
      "olur",
    ],
    means: "You like it. The letter still says you will confirm.",
    move: "accept",
    say: ["Say the offer works for us", "Say the manager will confirm"],
  },
  {
    phrases: ["firmer", "stronger", "be firm", "tougher", "daha sert"],
    means: "Be direct. No softening words.",
  },
  {
    phrases: [
      "warmer",
      "nicer",
      "softer",
      "friendlier",
      "be nice",
      "daha sicak",
    ],
    means: "Be warm. Thank them first.",
  },
  {
    phrases: ["shorter", "short", "keep it brief", "brief", "kisa"],
    means: "Three sentences at most.",
  },
  {
    phrases: ["longer", "more detail", "explain"],
    means: "Explain the reason in full.",
  },
  {
    phrases: ["formal", "more formal", "resmi"],
    means: "Formal words, no contractions.",
  },
  { phrases: ["casual", "less formal", "samimi"], means: "Everyday words." },
];

/** "Don't push back" must not be read as "push back". */
const NEGATED = [
  "don't",
  "do not",
  "dont",
  "never",
  "no need to",
  "stop",
  "not",
];

export interface ManagerNote {
  text: string;
  matched: string[];
  means: string[];
  move: Move | null;
  say: string[];
}

export function readManagerNote(raw?: string | null): ManagerNote | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const t = fold(text);
  const matched: string[] = [];
  const means: string[] = [];
  let move: Move | null = null;
  let say: string[] = [];
  let clash = false;
  for (const g of GLOSSARY) {
    const hit = wordsIn(t, g.phrases).find(
      (p) => !NEGATED.some((n) => t.includes(`${n} ${p}`)),
    );
    if (!hit) continue;
    matched.push(hit);
    means.push(g.means);
    if (!g.move) continue;
    if (move && move !== g.move) clash = true;
    if (!move) {
      move = g.move;
      say = g.say ?? [];
      // Keep the phrase that set the move first: the card quotes matched[0].
      matched.unshift(matched.pop()!);
    }
  }
  // Two different orders in one note: follow the words, let no rule guess.
  if (clash) {
    move = null;
    say = [];
  }
  return { text, matched, means, move, say };
}

export interface SentLetter {
  /** What was sent. */
  content: string | null;
  /** What the AI first wrote, on a letter it drafted. */
  message_text: string | null;
  ai_generated: boolean | null;
}

export interface HouseVoice {
  letters: number;
  edited: number;
  greeting: string | null;
  signOff: string | null;
  words: number;
  contractions: boolean;
  exclamations: boolean;
  /** Phrases people here took out of AI drafts at least twice. */
  avoid: string[];
}

const VOICE_MIN = 3;
const GREETINGS = [
  "hi",
  "hello",
  "dear",
  "hey",
  "good morning",
  "good afternoon",
  "merhaba",
  "sayin",
  "selam",
];
const SIGN_OFFS = [
  "best regards",
  "kind regards",
  "warm regards",
  "regards",
  "best",
  "many thanks",
  "thanks",
  "thank you",
  "cheers",
  "sincerely",
  "saygilarimla",
  "tesekkurler",
  "iyi calismalar",
];

const commonest = (xs: string[]): string | null => {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  const top = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return top && top[1] * 2 > xs.length ? top[0] : null;
};

function phrasesOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const sentence of fold(text).split(/[.!?,;:\n]+/)) {
    const w = sentence.match(/[\p{L}']+/gu) ?? [];
    for (let i = 0; i + 4 <= w.length; i++)
      out.add(w.slice(i, i + 4).join(" "));
  }
  return out;
}

/**
 * How this house writes. Only letters a person wrote or changed count: a draft
 * approved untouched is the AI's voice, and learning from it would teach the
 * AI to copy itself.
 */
export function learnHouseVoice(letters: SentLetter[]): HouseVoice | null {
  const own = letters.filter(
    (l) =>
      l.content?.trim() &&
      !/forwarded message/i.test(l.content) &&
      (l.ai_generated === false ||
        (l.ai_generated === true &&
          l.message_text != null &&
          fold(l.message_text) !== fold(l.content))),
  );
  if (own.length < VOICE_MIN) return null;
  const greetings: string[] = [];
  const signOffs: string[] = [];
  const removed = new Map<string, number>();
  let words = 0;
  let contracted = 0;
  let exclaimed = 0;
  let edited = 0;
  for (const l of own) {
    const text = l.content!.trim();
    const lines = text
      .split(/\n+/)
      .map((x) => fold(x))
      .filter(Boolean);
    const g = GREETINGS.filter(
      (x) => lines[0] && wordsIn(lines[0].slice(0, 20), [x]).length,
    )[0];
    if (g) greetings.push(g);
    const tail = lines.slice(1).slice(-4);
    const s = SIGN_OFFS.find((x) =>
      tail.some((line) => line.replace(/[,.!]+$/, "") === x),
    );
    if (s) signOffs.push(s);
    words += text.split(/\s+/).length;
    if (/\p{L}['’](s|re|ll|ve|t|d|m)\b/u.test(text)) contracted++;
    if (text.includes("!")) exclaimed++;
    if (l.ai_generated && l.message_text) {
      edited++;
      const kept = phrasesOf(text);
      for (const p of phrasesOf(l.message_text))
        if (!kept.has(p)) removed.set(p, (removed.get(p) ?? 0) + 1);
    }
  }
  return {
    letters: own.length,
    edited,
    greeting: commonest(greetings),
    signOff: commonest(signOffs),
    words: Math.round(words / own.length),
    contractions: contracted * 2 > own.length,
    exclamations: exclaimed * 2 > own.length,
    avoid: [...removed]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([p]) => p),
  };
}

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One line each, for the instructions and for the card. */
export function voiceLines(v: HouseVoice | null): string[] {
  if (!v) return [];
  return [
    ...(v.greeting ? [`Starts with "${title(v.greeting)}"`] : []),
    ...(v.signOff ? [`Ends with "${title(v.signOff)}"`] : []),
    `About ${v.words} words long`,
    v.contractions ? 'Uses short forms like "we\'re"' : "Writes words in full",
    ...(v.exclamations ? [] : ["No exclamation marks"]),
    ...v.avoid.map((p) => `Leaves out "${p}"`),
  ];
}
