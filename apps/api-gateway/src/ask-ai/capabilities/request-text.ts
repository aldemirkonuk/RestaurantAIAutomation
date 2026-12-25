/**
 * Reading a typed request without a model: words folded so English and Turkish
 * compare the same way, endings and small typos forgiven, and dates understood.
 * Pure, so the improvement loop grades exactly what the gateway runs.
 */

export interface Token {
  /** As typed, for anything handed back to a page (a search, an item, a title). */
  raw: string;
  /** Lower case, accents folded, apostrophe endings cut. */
  norm: string;
}

const FOLD: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", æ: "ae", ø: "o", ß: "ss" };

export function fold(text: string): string {
  return text
    .replace(/İ/g, "i")
    .toLowerCase()
    .replace(/[çğıöşüæøß]/g, (c) => FOLD[c])
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const [chunk] of text.replace(/[’‘`]/g, "'").matchAll(/[\p{L}\p{N}][\p{L}\p{N}'\-./]*/gu)) {
    const raw = chunk.replace(/['\-./]+$/, "");
    const [head, tail] = fold(raw).split("'");
    const norm = tail === "t" && head.endsWith("n") ? `${head}t` : head;
    // "Metro'ya" is about Metro: the ending belongs to the sentence, not the name.
    out.push({ raw: tail === undefined || tail === "t" ? raw : raw.slice(0, raw.indexOf("'")), norm });
  }
  return out;
}

const TR_SUFFIXES = [
  "larimizi", "lerimizi", "larimiz", "lerimiz", "larini", "lerini", "larin", "lerin", "lari", "leri", "lar", "ler",
  "imizin", "imizi", "umuz", "imiz", "miz", "muz", "nin", "nun", "sini", "sunu", "sina", "sine",
  "yi", "yu", "ya", "ye", "ni", "nu", "na", "ne", "si", "su", "da", "de", "ta", "te", "dan", "den", "tan", "ten",
  "daki", "deki", "taki", "teki", "in", "un", "im", "um", "i", "u", "a", "e",
];
const EN_SUFFIXES = ["ies", "es", "s", "ing"];

const stems = new Map<string, string>();
/** A crude stem, the same for every spelling of one word. Never shown to anyone. */
export function stem(word: string): string {
  const known = stems.get(word);
  if (known !== undefined) return known;
  let w = word;
  if (!/\d/.test(w)) {
    for (const s of EN_SUFFIXES) {
      if (w.endsWith(s) && w.length - s.length >= 4 && !w.endsWith("ss")) {
        w = w.slice(0, -s.length) + (s === "ies" ? "y" : "");
        break;
      }
    }
    for (let i = 0; i < 3; i++) {
      const s = TR_SUFFIXES.find((x) => w.endsWith(x) && w.length - x.length >= 4);
      if (!s) break;
      w = w.slice(0, -s.length);
    }
  }
  if (stems.size > 20_000) stems.clear();
  stems.set(word, w);
  return w;
}

/** Edits to turn a into b, a swap of two neighbours counting as one; gives up past `max`. */
export function edits(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1] + 1, last[j] + 1, last[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}

/** How well one typed word is one known word: 1 the same, 0.95 another ending, 0.8 a typo, 0 not it. */
export function wordMatch(typed: string, known: string, allowTypo = true): number {
  if (typed === known) return 1;
  const a = stem(typed), b = stem(known);
  if (a === b || (Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) === 1 && (a.startsWith(b) || b.startsWith(a)))) return 0.95;
  if (!allowTypo || /\d/.test(typed) || a[0] !== b[0]) return 0;
  const len = Math.min(typed.length, known.length);
  if (len < 4) return 0;
  const max = len >= 8 ? 2 : 1;
  return edits(typed, known, max) <= max || edits(a, b, max === 2 ? 2 : a.length >= 4 && b.length >= 4 ? 1 : 0) <= max ? 0.8 : 0;
}

/* ─────────────────────────────────────────────── dates ───── */

export type When =
  /** `week` when the words said a week and this is only its first day. */
  | { type: "day"; date: string; week?: true }
  /** `guessed` when no year was said, so a capability that looks ahead may take the next one. */
  | { type: "month"; month: string; guessed?: true }
  | { type: "days"; days: number };

const MONTHS: string[][] = [
  ["january", "jan", "ocak"], ["february", "feb", "subat"], ["march", "mar", "mart"], ["april", "apr", "nisan"],
  ["may", "mayis"], ["june", "jun", "haziran"], ["july", "jul", "temmuz"], ["august", "aug", "agustos"],
  ["september", "sep", "sept", "eylul"], ["october", "oct", "ekim"], ["november", "nov", "kasim"], ["december", "dec", "aralik"],
];
const WEEKDAYS: string[][] = [
  ["sunday", "pazar"], ["monday", "pazartesi", "mon", "pzt"], ["tuesday", "sali", "tue", "tues"], ["wednesday", "carsamba", "wed", "weds"],
  ["thursday", "persembe", "thu", "thur", "thurs"], ["friday", "cuma", "fri"], ["saturday", "cumartesi", "cmt"],
];
/** Short names that are also other words ("sat" is Turkish for sell): a weekday only after a word that says when. */
const SHORT_WEEKDAY: Record<string, number> = { sun: 0, sat: 6 };
/** Feasts on the same date every year, as month and day. */
const FEAST: Record<string, [number, number]> = { christmas: [12, 25], xmas: [12, 25], noel: [12, 25], valentine: [2, 14], valentines: [2, 14], halloween: [10, 31] };
const feastOf = (w: string) => FEAST[w] ?? (w.startsWith("noel") ? FEAST.noel : undefined);
const at = (names: string[][], word: string | undefined, loose: boolean) =>
  word === undefined ? -1 : names.findIndex((n) => n.some((x) => x === word || (loose && x.length > 3 && new RegExp(`^${x}(da|de|ta|te|dan|den|tan|ten|a|e|i|u|ya|ye|yi|in|un|nin|ki|s)$`).test(word))));

export const shiftDay = (iso: string, by: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};
export const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
/** The first and last day of a YYYY-MM. */
export const monthSpan = (month: string): [string, string] => {
  const [y, m] = month.split("-").map(Number);
  return [`${month}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
};
const real = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
};
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

const one = (words: string) => new Set(words.split(" "));
const TODAY = one("today todays tonight tonights bugun bugunku bugunun");
const TOMORROW = one("tomorrow tomorrows tomorow tommorow yarin yarinki yarinin yarina");
const YESTERDAY = one("yesterday yesterdays dun dunku dunun");
const LAST = one("last past previous gecen son");
const NEXT = one("next coming gelecek onumuzdeki haftaya");
const THIS = one("this bu");
const DAYWORD = one("day days gun gunun gunde gunluk gunku gunki");
const WEEKWORD = one("week weeks weeks hafta haftanin haftaki haftada");
const MONTHWORD = one("month months ay aydaki ayin ayda ayki");
const YEARWORD = one("year years yil yilin sene senenin");
const YEARLY = one("yearly annual yillik senelik");
const EVENING = one("evening morning night aksam aksamki sabah gece");
const AGO = one("ago once");
const SINCE = one("since beri");
const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6 };
const PERIOD = one("daily gunluk lunch lunchtime dinner brunch breakfast evening morning night evenings mornings nights aksam sabah gece oglen ogle ogleden easter thanksgiving holiday holidays bayram ramazan ramadan tatil tatilde paskalya hour hours saat ago once since beri until before after between quarter ceyrek weekend weekends haftasonu day days week weeks month months year years gun hafta ay yil sene onceki evvelki");
const LINK = one("on for from of in at the icin gunu gunku gunki");

export interface Dated { when: When | null; rest: Token[] }

/**
 * Takes the first date or period out of the request. A bare day without a year
 * is the next one to come, or for `past` questions the last one gone by.
 */
export function takeWhen(tokens: Token[], today: string, past = false): Dated {
  const since = tokens.findIndex((t) => SINCE.has(t.norm));
  if (since < 0) return takeOne(tokens, today, past);
  // "Since Monday" is a span up to today, not Monday.
  const dated = takeOne(tokens.filter((_, i) => i !== since), today, true);
  if (!dated.when || dated.when.type === "days") return { when: null, rest: tokens };
  const from = dated.when.type === "day" ? dated.when.date : `${dated.when.month}-01`;
  const days = Math.round((Date.parse(today) - Date.parse(from)) / 86_400_000) + 1;
  return days >= 1 && days <= 365 ? { when: { type: "days", days }, rest: dated.rest } : { when: null, rest: tokens };
}

/** Words of time still standing after the date was taken out: a second date, or a period not understood here. */
export function timeLeft(rest: Token[], today: string, years = true): boolean {
  return takeOne(rest, today, true).when !== null || rest.some((t) => PERIOD.has(t.norm) || /^(bayram|ramazan)/.test(t.norm) || /^\d{1,2}(st|nd|rd|th|am|pm)$/.test(t.norm) || (years && /^(20\d\d|q[1-4])$/.test(t.norm)));
}

function takeOne(tokens: Token[], today: string, past: boolean): Dated {
  const n = tokens.map((t) => t.norm);
  const cut = (i: number, len: number, when: When): Dated => {
    let from = i, to = i + len;
    while (from > 0 && LINK.has(n[from - 1]) && !(n[from - 1] === "on" && (n[from - 2] === "what" || n[from - 2] === "whats"))) from--;
    while (to < n.length && (DAYWORD.has(n[to]) || EVENING.has(n[to]) || n[to] === "gunu" || n[to] === "icin")) to++;
    return { when, rest: [...tokens.slice(0, from), ...tokens.slice(to)] };
  };
  const [y, m, d] = today.split("-").map(Number);
  const dayMonth = (day: number, month: number, year?: number): string | null => {
    if (year) return real(iso(year, month, day)) ? iso(year, month, day) : null;
    let best = iso(y, month, day);
    if (past && best > today) best = iso(y - 1, month, day);
    if (!past && best < today) best = iso(y + 1, month, day);
    return real(best) ? best : null;
  };
  for (let i = 0; i < n.length; i++) {
    const w = n[i], next = n[i + 1];
    if (/^\d{4}-\d{2}-\d{2}$/.test(w) && real(w)) return cut(i, 1, { type: "day", date: w });
    const dotted = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?$/.exec(w);
    if (dotted) {
      const date = dayMonth(+dotted[1], +dotted[2], dotted[3] ? +dotted[3] : undefined);
      if (date) return cut(i, 1, { type: "day", date });
    }
    if (w === "new" && next === "year") {
      const eve = n[i + 2] === "eve";
      const day = eve ? iso(y, 12, 31) : iso(y + 1, 1, 1);
      return cut(i, eve ? 3 : 2, { type: "day", date: day });
    }
    const feast = feastOf(w);
    if (feast) {
      const eve = next === "eve" ? 1 : 0;
      const last = LAST.has(n[i - 1] ?? "") ? 1 : 0;
      const day = dayMonth(feast[1] - eve, feast[0])!;
      const date = last && day >= today ? iso(y - 1, feast[0], feast[1] - eve) : day;
      return cut(i - last, 1 + eve + last + (n[i + 1 + eve] === "day" ? 1 : 0), { type: "day", date });
    }
    if (w.startsWith("yilbasi")) return cut(i, 1, { type: "day", date: dayMonth(31, 12)! });
    if (TODAY.has(w)) return cut(i, 1, { type: "day", date: today });
    if (TOMORROW.has(w)) return cut(i, 1, { type: "day", date: shiftDay(today, 1) });
    if (YESTERDAY.has(w)) return cut(i, 1, { type: "day", date: shiftDay(today, -1) });
    const back = /^\d{1,3}$/.test(w) ? +w : COUNT[w];
    if (back && back <= 365 && DAYWORD.has(next ?? "") && AGO.has(n[i + 2] ?? "")) return cut(i, 3, { type: "day", date: shiftDay(today, -back) });
    if (LAST.has(w) && /^\d{1,3}$/.test(next ?? "")) {
      const k = +next, unit = n[i + 2];
      const days = DAYWORD.has(unit) ? k : WEEKWORD.has(unit) ? k * 7 : MONTHWORD.has(unit) ? k * 30 : YEARWORD.has(unit) ? k * 365 : 0;
      if (days >= 1 && days <= 365) return cut(i, 3, { type: "days", days });
    }
    if (THIS.has(w) || LAST.has(w) || NEXT.has(w)) {
      if (WEEKWORD.has(next ?? "")) {
        if (THIS.has(w)) return cut(i, 2, { type: "days", days: ((weekdayOf(today) + 6) % 7) + 1 });
        if (LAST.has(w)) return cut(i, 2, { type: "days", days: 7 });
        return cut(i, 2, { type: "day", date: shiftDay(today, 7 - ((weekdayOf(today) + 6) % 7)), week: true });
      }
      if (MONTHWORD.has(next ?? "")) {
        if (THIS.has(w)) return cut(i, 2, { type: "days", days: d });
        if (LAST.has(w)) return cut(i, 2, { type: "month", month: iso(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1, 1).slice(0, 7) });
        return cut(i, 2, { type: "month", month: iso(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1).slice(0, 7) });
      }
      if (YEARWORD.has(next ?? "") && !NEXT.has(w)) {
        const days = Math.round((Date.parse(today) - Date.parse(iso(y, 1, 1))) / 86_400_000) + 1;
        return cut(i, 2, { type: "days", days: LAST.has(w) ? 365 : days });
      }
      if (EVENING.has(next ?? "") && THIS.has(w)) return cut(i, 2, { type: "day", date: today });
      if (EVENING.has(next ?? "") && LAST.has(w)) return cut(i, 2, { type: "day", date: shiftDay(today, -1) });
    }
    if (w === "weekly" || w === "haftalik") return cut(i, 1, { type: "days", days: 7 });
    if (w === "monthly" || w === "aylik") return cut(i, 1, { type: "days", days: 30 });
    if (YEARLY.has(w)) return cut(i, 1, { type: "days", days: 365 });
    const month = at(MONTHS, w, true);
    if (month >= 0 && !(w === "may" && !/^\d/.test(n[i - 1] ?? "") && !/^\d/.test(next ?? "")) && w !== "mar") {
      const before = /^(\d{1,2})(st|nd|rd|th)?$/.exec(n[i - 1] ?? ""), after = /^(\d{1,2})(st|nd|rd|th)?$/.exec(next ?? "");
      if (before) {
        const year = /^20\d\d$/.test(next ?? "") ? +next : undefined;
        const date = dayMonth(+before[1], month + 1, year);
        if (date) return cut(i - 1, year ? 3 : 2, { type: "day", date });
      }
      if (after) {
        const date = dayMonth(+after[1], month + 1);
        if (date) return cut(i, 2, { type: "day", date });
      }
      const last = LAST.has(n[i - 1] ?? "");
      const year = /^20\d\d$/.test(next ?? "") ? +next : month + 1 > m || (last && month + 1 === m) ? y - 1 : y;
      if (last) return cut(i - 1, 2, { type: "month", month: iso(year, month + 1, 1).slice(0, 7) });
      const said = /^20\d\d$/.test(next ?? "");
      return cut(i, said ? 2 : 1, { type: "month", month: iso(year, month + 1, 1).slice(0, 7), ...(said ? {} : { guessed: true as const }) });
    }
    // "On the 28th", "ayın 28'i": the day of this month, or of the next one that still has it to come.
    const ordinal = /^(\d{1,2})(st|nd|rd|th)$/.exec(w) ?? (w === "ayin" ? /^(\d{1,2})()$/.exec(next ?? "") : null);
    if (ordinal && !(at(MONTHS, next === undefined ? undefined : next, true) >= 0 && w !== "ayin")) {
      for (let k = 0; k < 3; k++) {
        const at0 = new Date(Date.UTC(y, m - 1 + (past ? -k : k), 1));
        const date = iso(at0.getUTCFullYear(), at0.getUTCMonth() + 1, +ordinal[1]);
        if (real(date) && (past ? date <= today : date >= today)) return cut(i, w === "ayin" ? 2 : 1, { type: "day", date });
      }
    }
    const short = LINK.has(n[i - 1] ?? "") || LAST.has(n[i - 1] ?? "") || NEXT.has(n[i - 1] ?? "") || THIS.has(n[i - 1] ?? "") ? SHORT_WEEKDAY[w] : undefined;
    const wd = short ?? at(WEEKDAYS, w, true);
    if (wd >= 0) {
      const back = past || LAST.has(n[i - 1] ?? "");
      const ahead = (wd - weekdayOf(today) + 7) % 7 || 7;
      const start = LAST.has(n[i - 1] ?? "") || NEXT.has(n[i - 1] ?? "") || THIS.has(n[i - 1] ?? "") ? i - 1 : i;
      return cut(start, i - start + 1, { type: "day", date: shiftDay(today, back ? ahead - 7 || -7 : ahead) });
    }
  }
  return { when: null, rest: tokens };
}

/** Days from a `When` back to today, for a figure that reads a window ending today; null when it is not one. */
export function windowDays(when: When | null, today: string): number | null {
  if (!when) return null;
  if (when.type === "days") return when.days;
  if (when.type === "day" && when.date === today) return 1;
  return null;
}
