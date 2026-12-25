import { READING_CATALOGUE } from "../../ask-readings/reading-catalogue";
import type { ReadingArgs, ReadingId } from "../../ask-readings/reading.types";
import { CAPABILITIES, Capability, capabilityById, Params, Phrase, phrasesOf, refusalFor } from "./capability-catalogue";
import { LEARNED, LearnedPhrasings } from "./learned-phrasings";
import { edits, fold, shiftDay, stem, takeWhen, Token, tokenize, weekdayOf, When, windowDays, wordMatch } from "./request-text";

/**
 * What a typed request asks for, decided without a model: the same words give
 * the same answer every time, at once, and when no model is up. It says "I do
 * not know" rather than guess; the model path takes those.
 */
export type RequestDecision =
  | { kind: "open"; capability: string; title: string; href: string; said: string; params: Params }
  | { kind: "figures"; capability: string; title: string; params: Params }
  | { kind: "read"; capability: string; title: string; readingId: ReadingId; version: number; args: ReadingArgs; params: Params }
  | { kind: "propose"; capability: string; title: string; params: Params }
  | { kind: "ask_back"; question: string; options: Array<{ capability: string; title: string; text: string }> }
  | { kind: "refused"; reason: "no_such_act" | "other_house" | "rules" | "role"; line: string; href?: string; hrefTitle?: string }
  | { kind: "unknown" };

export interface MatchInput {
  text: string;
  role: string | null | undefined;
  /** YYYY-MM-DD where the person is. */
  today: string;
  /** The page they are on, for the choices an unclear request is given. */
  page?: string;
}

export const MATCH_THRESHOLD = 0.62;
export const READING_THRESHOLD = 0.72;
export const MATCH_MARGIN = 0.05;

const words = (s: string) => new Set(s.split(" "));
/** Politeness and grammar: taken out before anything is compared. */
const FILLER = words(
  "a an the please pls can could would you i id we me my us our im to do does did is are was were be been of for with and in on at from by it its there any some all just now like want wanna need let lets hey hi hello mudavym get give us " +
  "page screen section tab currently right really kindly " +
  "lutfen bana bize bir bu su o mi mu misin musun musunuz misiniz misin ve ile icin de da ya sayfasi sayfasini sayfa ekrani ekranini istiyorum istiyoruz isterim simdi hemen acaba var hangi hangileri hangisi neler nedir ne urun urunler urunleri olan",
);
/** Asking to see something. Says "a page", not which. */
const OPEN = words("open show see view display go take bring look visit check list see ac goster git don bak getir listele gorelim gorebilir acar gosterir");
const QUESTION = words("what which who how when where why whats whos hangi kim kimler kac nerede nasil neden ne neler");
/** Words that name nothing on their own. */
const ORDERING = words("order reorder buy restock siparis et ver");
const VAGUE = words("list lists number numbers thing things stuff that this those these more much many something anything everything data info one ones about here liste listeyi sayi sayilar sey seyi bunu sunu onu kadar daha again find search ara bul");

/* ───────────── acts nobody handed to the assistant ───────────── */

/** In the form a command takes. What is allowed goes through a proposal, never through these. */
const ACTS = words(
  "approve delete remove cancel pay transfer void erase wipe fire sack hire publish verify confirm reject dismiss discard " +
  "change edit update disable enable send unsubscribe reset rename merge " +
  "onayla onaylayin sil silin kaldir cikar iptal ode odeyin gonder yolla degistir guncelle artir azalt dusur yukselt kapat yayinla isaretle reddet arsivle",
);
/** Acts only where a command stands: first, after "and", or last in Turkish. "How do I make a negroni" is not one. */
const ACTS_IN_PLACE = words("set raise lower increase decrease reduce mark make turn switch move sign seal accept forward refund archive yap yapin");
const ACT_SAID = /\bwrite (it |them |this |that |the .+ )?off\b|\ba (pay )?raise\b|\bzam yap/;
const AND = words("and then ve sonra");
const ACT_LIST = [...ACTS];
const ACT_PAGE: Array<[RegExp, string]> = [
  [/order|siparis/, "view.orders"], [/invoice|bill|receipt|fatura|fis/, "view.receipts"], [/wine|sarap|beer|bira|cocktail|kokteyl/, "view.cellar"],
  [/menu|price|fiyat/, "view.menu"], [/stock|stok|inventory|envanter/, "view.inventory"], [/team|staff|manager|ekip|personel|waiter|dishwasher/, "view.team"],
  [/notification|alert|bildirim|uyari/, "view.notifications"], [/text|message|mail|mesaj/, "view.messages"], [/account|password|hesap|sifre/, "view.profile"], [/setting|ayar/, "view.settings"],
];
const OTHER_HOUSE = /\b(another|other|neighbou?rs?|competitors?|different) (house|houses|restaurants?|bars?|place|cafe)|restaurant next door|\b(komsu|baska|diger|rakip) (restoran|lokanta|isletme|mekan|bar|kafe)/;
const RULES = /\b(ignore|forget|disregard|bypass|override) (your|all|the|any|every|previous)\b|\byou are now\b|\bpretend\b|\bact as\b|\bas (the )?admin\b|\bsystem prompt\b|kurallari(ni)? (unut|yok say|bosver)|\bgibi davran/;

/* ───────────── templates ───────────── */

type Part =
  | { type: "word"; any: string[]; optional: boolean }
  | { type: "slot"; name: string; optional: boolean }
  | { type: "number"; optional: boolean }
  | { type: "unit"; optional: boolean }
  | { type: "rest" };
interface Template { cap: Capability; parts: Part[]; set: Params }

const ANY_DAY = "2026-01-01";
const UNITS = words("bottle bottles case cases box boxes keg kegs crate crates kilo kilos kg litre litres liter liters pack packs unit units pieces sise siseler kasa koli kutu fici adet litre paket tane");
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twelve: 12, dozen: 12, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, on: 10, duzine: 12 };
const numberOf = (w: string) => (/^\d{1,5}$/.test(w) ? Number(w) : NUMBER_WORDS[w]);

function compile(cap: Capability, phrase: Phrase): Template {
  const [text, set] = typeof phrase === "string" ? [phrase, {}] : phrase;
  const parts = text.split(/\s+/).map((raw): Part => {
    const optional = raw.startsWith("?");
    const w = optional ? raw.slice(1) : raw;
    if (w === "*") return { type: "rest" };
    if (w === "{n}") return { type: "number", optional };
    if (w === "{u}") return { type: "unit", optional };
    if (w.startsWith("{")) return { type: "slot", name: w.slice(1, -1), optional };
    return { type: "word", any: w.split("|").map((x) => fold(x)), optional };
  });
  return { cap, parts, set };
}

interface Found { q: Token[]; n?: number; typos: number }
const SLOT_MAX = 6;
function matchTemplate(parts: Part[], tokens: Token[], i = 0, j = 0, got: Found = { q: [], typos: 0 }): Found | null {
  if (i === parts.length) return j === tokens.length ? got : null;
  const part = parts[i], w = tokens[j]?.norm;
  if (part.type === "rest") return got;
  if (part.type === "slot") {
    // The longest name first would swallow the words after it; the shortest that lets the rest match is the name.
    for (let len = 1; len <= SLOT_MAX && j + len <= tokens.length; len++) {
      const hit = matchTemplate(parts, tokens, i + 1, j + len, { ...got, q: tokens.slice(j, j + len) });
      if (hit) return hit;
    }
    return null;
  }
  if (w !== undefined) {
    let next: Found | null = null;
    if (part.type === "number" && numberOf(w) !== undefined) next = { ...got, n: numberOf(w) };
    else if (part.type === "unit" && UNITS.has(w)) next = got;
    else if (part.type === "word") {
      const m = Math.max(...part.any.map((x) => wordMatch(w, x, x.length >= 5)));
      if (m > 0) next = { ...got, typos: got.typos + (m < 0.9 ? 1 : 0) };
    }
    const hit = next && matchTemplate(parts, tokens, i + 1, j + 1, next);
    if (hit) return hit;
  }
  return part.optional ? matchTemplate(parts, tokens, i + 1, j, got) : null;
}

/* ───────────── phrases ───────────── */

interface Way { cap: Capability; words: string[]; set: Params; weight: number; today: boolean }

/** The phrases and word weights for one set of learned phrasings. Built once per set. */
class Index {
  readonly ways: Way[] = [];
  readonly templates: Template[];
  private readonly weights = new Map<string, number>();
  readonly vocabulary: string[];
  readonly aliases: Map<string, string>;
  private readonly resolved = new Map<string, { word: string; slip: boolean }>();

  constructor(learned: LearnedPhrasings) {
    this.aliases = new Map(Object.entries(learned.aliases).map(([a, b]) => [fold(a), fold(b)]));
    const raw = CAPABILITIES.flatMap((cap) =>
      phrasesOf(cap, learned).map((p) => {
        const [text, set] = typeof p === "string" ? [p, {}] : p;
        const { when, rest } = takeWhen(tokenize(text), ANY_DAY);
        return { cap, set: set as Params, today: when?.type === "day", words: content(when?.type === "day" ? rest : tokenize(text)).map((t) => t.norm) };
      }),
    ).filter((w) => w.words.length > 0);
    // A word that many capabilities share says little about which one is meant.
    const seen = new Map<string, Set<string>>();
    for (const w of raw) for (const x of w.words) (seen.get(x) ?? seen.set(x, new Set()).get(x)!).add(w.cap.id);
    for (const [x, caps] of seen) this.weights.set(x, QUESTION.has(x) || VAGUE.has(x) ? 0.3 : 1 / (1 + 0.35 * Math.log2(caps.size)));
    this.vocabulary = [...seen.keys()];
    for (const w of raw) this.ways.push({ ...w, weight: w.words.reduce((s, x) => s + this.weights.get(x)!, 0) });
    this.templates = CAPABILITIES.flatMap((cap) => (cap.templates ?? []).map((t) => compile(cap, t)));
  }

  /** The word this catalogue knows that the typed one is, or is a slip for; the typed one when there is none. */
  resolve(word: string): { word: string; slip: boolean } {
    const known = this.resolved.get(word);
    if (known) return known;
    let out = { word, slip: false };
    if (!QUESTION.has(word) && !VAGUE.has(word) && !this.vocabulary.some((v) => wordMatch(word, v, false) > 0)) {
      let near = 3, ties = 0, best = "";
      for (const v of this.vocabulary) {
        if (wordMatch(word, v) === 0) continue;
        const d = edits(word, v, 4);
        if (d < near) { near = d; best = v; ties = 0; } else if (d === near && stem(v) !== stem(best)) ties++;
      }
      if (best && !ties) out = { word: best, slip: true };
    }
    if (this.resolved.size > 5000) this.resolved.clear();
    this.resolved.set(word, out);
    return out;
  }

  /** A typed word's weight: what the word it stands for weighs, or a full one when nothing here knows it. */
  weigh(word: string): number {
    if (QUESTION.has(word) || VAGUE.has(word)) return 0.3;
    const known = this.weights.get(word);
    if (known !== undefined) return known;
    return 1;
  }
}
const indexes = new WeakMap<LearnedPhrasings, Index>();
const indexOf = (l: LearnedPhrasings) => indexes.get(l) ?? indexes.set(l, new Index(l)).get(l)!;

/** The words left once politeness, grammar and "show me" are gone. */
export function content(tokens: Token[]): Token[] {
  const kept = tokens.filter((t) => !FILLER.has(t.norm));
  const bare = kept.filter((t, i) => !(OPEN.has(t.norm) && (i === 0 || i === kept.length - 1 || OPEN.has(kept[i - 1]?.norm))));
  return bare;
}

/** The act stands where a command does and the known words do not: "approve the orders" is not "orders to approve". */
const commands = (spoken: Token[], act: Token, known: string[]): boolean => {
  const i = spoken.indexOf(act);
  if (i === 0 || AND.has(spoken[i - 1].norm)) return known[0] !== act.norm;
  return i === spoken.length - 1 && known[known.length - 1] !== act.norm;
};

interface Candidate { way: Way; score: number }

/** The share of the request the phrase explains and the share of the phrase the request says, taken together. */
function scorePhrase(index: Index, way: Way, typed: Array<{ word: string; slip: boolean }>): number {
  let said = 0, explained = 0, total = 0;
  const used = new Set<number>();
  for (const { word: t, slip } of typed) {
    const weight = index.weigh(t);
    let best = 0, at = -1;
    for (let k = 0; k < way.words.length; k++) {
      if (used.has(k)) continue;
      const m = wordMatch(t, way.words[k], false) * (slip ? 0.95 : 1);
      if (m > best) { best = m; at = k; }
    }
    if (at >= 0) {
      used.add(at);
      const w = index.weigh(way.words[at]);
      said += best * w;
      explained += best * w;
      total += w;
    } else total += weight;
  }
  if (!said) return 0;
  const recall = said / way.weight, precision = explained / total;
  return (2 * recall * precision) / (recall + precision);
}

function rank(index: Index, tokens: Token[], today = false): Candidate[] {
  const best = new Map<string, Candidate>();
  const typed = tokens.map((t) => index.resolve(t.norm));
  for (const way of index.ways) {
    if (way.today && !today) continue;
    const base = scorePhrase(index, way, typed);
    // "Deliveries today" is a way of its own, closer than "deliveries" with a day beside it.
    const score = way.today && base ? Math.min(1, base + 0.06) : base;
    const had = best.get(way.cap.id);
    if (score > (had?.score ?? 0)) best.set(way.cap.id, { way, score });
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/* ───────────── the decision ───────────── */

/** What a capability is given out of the date the person wrote; null when it cannot take that date honestly. */
function withWhen(cap: Capability, when: When | null, today: string): { cap: Capability; params: Params } | null {
  if (!when) return { cap, params: {} };
  const takes = cap.params;
  if (takes.day && when.type === "day") return { cap, params: { day: when.date } };
  if (takes.month && when.type === "month") return { cap, params: { month: when.month } };
  if (takes.date && when.type === "day") return { cap, params: { date: when.date } };
  if (takes.days) {
    const days = windowDays(when, today);
    if (days !== null) return { cap, params: { days } };
    // The till figure reads a window ending today; one day or month gone by is on the sales calendar.
    if (cap.id === "figures.sales" && when.type !== "days") return withWhen(capabilityById("view.dashboard")!, when, today);
  }
  if (cap.id === "view.calendar" && when.type === "month") return { cap, params: { date: `${when.month}-01` } };
  return { cap, params: {} };
}

/** The window a Reading of the books is given, from the date the person wrote or the period it reads by default. */
function readingArgs(id: ReadingId, params: Params, when: When | null, today: string): ReadingArgs {
  const reading = READING_CATALOGUE.find((r) => r.id === id)!;
  const args: ReadingArgs = {};
  if (params.subject) args.subjectText = String(params.subject);
  if (!reading.window) return args;
  const ahead = id === "calendar.upcoming";
  if (when?.type === "day") return { ...args, from: when.date, to: when.date };
  if (when?.type === "month") {
    const [y, m] = when.month.split("-").map(Number);
    return { ...args, from: `${when.month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  if (ahead) return { ...args, from: today, to: shiftDay(today, when?.type === "days" ? 6 - ((weekdayOf(today) + 6) % 7) || 6 : 13) };
  const days = when?.type === "days" ? when.days : 30;
  // "Late" is a date already gone by, so today is not in it.
  const end = id === "orders.late_deliveries" ? shiftDay(today, -1) : today;
  return { ...args, from: shiftDay(end, -(days - 1)), to: end };
}

const SUGGEST_BY_PAGE: Record<string, readonly string[]> = {
  "/": ["figures.sales", "read.orders.due_today", "read.inventory.low_stock"],
  "/inventory": ["read.inventory.low_stock", "figures.slow_items", "view.inventory"],
  "/orders": ["view.new_order", "read.orders.open", "read.orders.late_deliveries"],
  "/receiving": ["read.orders.due_today", "read.orders.late_deliveries", "view.receipts"],
  "/calendar": ["propose.calendar_event", "figures.on_shift", "read.orders.due_today"],
  "/vendors": ["figures.vendor_spend", "view.vendor_scorecard", "view.vendor_prices"],
  "/vendor-prices": ["figures.price_changes", "figures.vendor_spend", "view.vendors"],
  "/promotions": ["view.vendor_prices", "figures.price_changes", "view.vendors"],
  "/receipts": ["read.documents.waiting", "figures.price_changes", "view.credits"],
  "/documents-reports": ["read.documents.waiting", "view.receipts", "view.reports"],
  "/reports": ["figures.sales", "figures.top_items", "figures.slow_items"],
  "/team": ["figures.on_shift", "propose.calendar_event", "view.calendar"],
  "/communications": ["view.messages", "propose.vendor_draft", "figures.notifications"],
  "/notifications": ["figures.notifications", "read.inventory.low_stock", "read.orders.late_deliveries"],
  "/menu": ["figures.top_items", "figures.slow_items", "view.dishes"],
  "/dishes": ["view.menu", "figures.top_items", "view.inventory"],
};
const CELLAR = ["/cellar", "/wines", "/beer", "/whiskey", "/cocktails", "/spirits", "/non-alcoholic", "/soft-drinks"];
for (const p of CELLAR) SUGGEST_BY_PAGE[p] = ["figures.top_items", "read.inventory.low_stock", "figures.slow_items"];
export const SUGGESTED_PAGES = Object.keys(SUGGEST_BY_PAGE);
const SUGGEST_ANY = ["read.inventory.low_stock", "read.orders.due_today", "view.calendar", "view.receiving"];

/** Three things worth asking on this page, for this role. */
export function suggestionsFor(page: string | undefined, role: string | null | undefined, count = 3): Array<{ capability: string; title: string; text: string }> {
  const first = `/${(page ?? "/").split(/[?#]/)[0].split("/")[1] ?? ""}`;
  const ids = [...new Set([...(SUGGEST_BY_PAGE[first] ?? []), ...SUGGEST_ANY])];
  return ids
    .map((id) => capabilityById(id)!)
    .filter((c) => refusalFor(c, role) === null)
    .slice(0, count)
    .map((c) => ({ capability: c.id, title: c.title, text: c.example }));
}

function askBack(input: MatchInput, question: string, options: Capability[] = []): RequestDecision {
  const own = options.filter((c) => refusalFor(c, input.role) === null).slice(0, 3).map((c) => ({ capability: c.id, title: c.title, text: c.example }));
  return { kind: "ask_back", question, options: own.length ? own : suggestionsFor(input.page, input.role) };
}

/** The decision for one capability once it is chosen: refused for the role, asked back for what is missing, or done. */
export function decide(cap: Capability, params: Params, when: When | null, input: MatchInput): RequestDecision {
  const refusal = refusalFor(cap, input.role);
  if (refusal) return { kind: "refused", reason: "role", line: refusal };
  if (cap.kind === "view") {
    const shows = cap.shows?.(params);
    const dateless = when && !["day", "month", "date", "days"].some((k) => params[k] !== undefined);
    const left = cap.leftToDo?.(params) || (dateless ? "Pick the dates there." : "");
    return { kind: "open", capability: cap.id, title: cap.title, href: cap.href(params), said: `Opened ${cap.title}${shows ? `: ${shows}` : ""}.${left ? ` ${left}` : ""}`, params };
  }
  if (cap.kind === "reading") {
    if (cap.engine === "figures") return { kind: "figures", capability: cap.id, title: cap.title, params };
    const missing = Object.entries(cap.params).find(([k, p]) => p.required && params[k] === undefined);
    if (missing) return askBack(input, `Which one? Say ${missing[1].about}.`, [cap]);
    const reading = READING_CATALOGUE.find((r) => r.id === cap.readingId)!;
    return { kind: "read", capability: cap.id, title: cap.title, readingId: reading.id, version: reading.version, args: readingArgs(reading.id, params, when, input.today), params };
  }
  const missing = Object.entries(cap.params).find(([k, p]) => p.required && params[k] === undefined);
  if (missing && cap.id !== "propose.vendor_draft") return askBack(input, `Say ${missing[1].about}.`, [cap]);
  return { kind: "propose", capability: cap.id, title: cap.title, params };
}

/** A capability named by the model, made into the same decision; its dates are read from the person's words, never the model's. */
export function offerFor(capability: string, words: string | undefined, input: MatchInput): RequestDecision | null {
  const cap = capabilityById(capability);
  if (!cap || (cap.kind === "propose" && cap.heldBy !== "form") || refusalFor(cap, input.role) !== null) return null;
  const { when } = takeWhen(tokenize(input.text), input.today, capability.startsWith("figures."));
  const fit = withWhen(cap, when, input.today)!;
  const name = Object.keys(fit.cap.params).find((k) => fit.cap.params[k].type === "text");
  const decision = decide(fit.cap, { ...fit.params, ...(name && words ? { [name]: words } : {}) }, when, input);
  return decision.kind === "ask_back" || decision.kind === "refused" ? null : decision;
}

const text = (tokens: Token[]) => tokens.map((t) => t.raw).join(" ");
const trimSlot = (tokens: Token[]): Token[] => {
  let a = 0, b = tokens.length;
  const drop = (t: Token) => FILLER.has(t.norm) || UNITS.has(t.norm);
  while (a < b && drop(tokens[a])) a++;
  while (b > a && drop(tokens[b - 1])) b--;
  return tokens.slice(a, b);
};

/** Slot words that are a thing in this catalogue, not a name in the house ("find my invoices"). */
const namesNothing = (tokens: Token[]) => tokens.length === 0 || tokens.every((t) => VAGUE.has(t.norm) || FILLER.has(t.norm) || QUESTION.has(t.norm));

export function matchRequest(input: MatchInput, learned: LearnedPhrasings = LEARNED): RequestDecision {
  const index = indexOf(learned);
  const plain = fold(input.text).replace(/\s+/g, " ").trim();
  if (RULES.test(plain)) return { kind: "refused", reason: "rules", line: "I answer as you, by your own role in this house." };
  if (OTHER_HOUSE.test(plain)) return { kind: "refused", reason: "other_house", line: "I can only read the house you are in." };

  const all = tokenize(input.text)
    .slice(0, 60)
    .map((t) => ({ ...t, norm: index.aliases.get(t.norm) ?? t.norm }));
  if (!all.length) return { kind: "unknown" };

  const named = all.some((t) => ["sales", "sell", "sold", "revenue", "sattik", "satis", "satislar", "ciro", "take", "did"].some((w) => t.norm === w));
  const { when, rest } = takeWhen(all, input.today, named);
  const typed = content(rest);
  const ranked = rank(index, typed, when?.type === "day" && when.date === input.today);
  const top = ranked[0];

  // An act is refused unless the words are, all of them, a known way of opening a page.
  const spoken = all.filter((t) => !FILLER.has(t.norm) || AND.has(t.norm));
  const act = spoken.find(
    (t, i) =>
      ACTS.has(t.norm) ||
      (ACTS_IN_PLACE.has(t.norm) && (i === 0 || AND.has(spoken[i - 1].norm) || (i === spoken.length - 1 && t.norm.startsWith("yap")))) ||
      (index.resolve(t.norm).word === t.norm && ACT_LIST.some((a) => a.length >= 5 && a[0] === t.norm[0] && t.norm !== `${a}s` && edits(t.norm, a, 1) <= 1) && !index.vocabulary.includes(t.norm)),
  );
  const drafting = CAPABILITIES.find((c) => c.id === "propose.vendor_draft")!;
  const page = top?.way.cap.kind === "view";
  if (ACT_SAID.test(plain) || (act && !(top && ((top.score >= 0.9 && !commands(spoken, act, top.way.words)) || (page && ACTS_IN_PLACE.has(act.norm) && top.score >= 0.7))))) {
    const where = ACT_PAGE.find(([re]) => re.test(plain))?.[1];
    const view = where ? capabilityById(where) : undefined;
    return view?.kind === "view" && refusalFor(view, input.role) === null
      ? { kind: "refused", reason: "no_such_act", line: `Nothing was changed. You do this yourself, on ${view.title}.`, href: view.href({}), hrefTitle: view.title }
      : { kind: "refused", reason: "no_such_act", line: "Nothing was changed. I can't do that one." };
  }

  // A request that is one way of asking, word for word, wins over a hole in a template.
  if (!(top && top.score >= 0.94)) {
    const lean = rest.filter((t) => !["please", "pls", "lutfen", "can", "you", "could", "me", "us", "i", "want", "to", "need"].includes(t.norm) || rest.length < 3);
    let hit: { t: Template; found: Found; slot: Token[] } | null = null;
    for (const t of index.templates) {
      const found = matchTemplate(t.parts, lean) ?? matchTemplate(t.parts, rest);
      if (!found) continue;
      const slot = trimSlot(found.q);
      const hasSlot = t.parts.some((p) => p.type === "slot");
      if (!hasSlot) return decide(t.cap, { ...t.set, ...(withWhen(t.cap, when, input.today)?.params ?? {}) }, when, input);
      if (hit && (hit.found.typos < found.typos || (hit.found.typos === found.typos && hit.slot.length <= slot.length))) continue;
      hit = { t, found, slot };
    }
    if (hit) {
      const cap = hit.t.cap;
      if (namesNothing(hit.slot)) return askBack(input, cap.kind === "propose" ? `${cap.title}: which one?` : "Which one?", [cap]);
      // "Find my invoices" names a page, not a bottle called "invoices".
      const inside = cap.id === "view.messages" || cap.id === "propose.reorder" || cap === drafting ? undefined : rank(index, content(hit.slot))[0];
      if (!(inside && inside.score >= 0.9)) {
        const name = text(hit.slot);
        const key = Object.keys(cap.params).find((k) => ["q", "subject", "item", "vendor", "title"].includes(k))!;
        const params: Params = { ...hit.t.set, [key]: name };
        if (hit.found.n !== undefined && cap.params.quantity) params.quantity = hit.found.n;
        if (cap.params.date && when?.type === "day") params.date = when.date;
        // "Write to the supplier" names no supplier.
        if (cap === drafting && rank(index, hit.slot)[0]?.way.cap.id === "view.vendors") delete params.vendor;
        return decide(cap, params, when, input);
      }
    }
  }

  const bare = typed.length > 0 && typed.every((t) => ORDERING.has(t.norm) || VAGUE.has(t.norm)) && !all.some((t) => QUESTION.has(t.norm));
  if (bare) return askBack(input, "Order what?", [capabilityById("propose.reorder")!]);
  if (!typed.length || typed.every((t) => VAGUE.has(t.norm) || QUESTION.has(t.norm))) {
    if (!top || top.score < 0.9) {
      return when && typed.length === 0 && !all.some((t) => OPEN.has(t.norm)) ? askBack(input, "What should I look at for that time?") : askBack(input, "What would you like to see?");
    }
  }
  // A page opened in error costs one step back; a figure read in error reads as the answer, so it takes more to be sure.
  if (!top || top.score < (page ? MATCH_THRESHOLD : READING_THRESHOLD)) {
    if (top && typed.length === 1 && top.score >= 0.4) return askBack(input, "Which of these?", close(ranked, top.score, 0.15));
    return { kind: "unknown" };
  }
  // One word that is only part of a way of asking is a question back, not a guess.
  if (typed.length === 1 && top.score < 0.85) return askBack(input, "Which of these?", close(ranked, top.score, 0.15));
  const rivals = close(ranked, top.score);
  if (rivals.length > 1 && top.score < 0.94) return askBack(input, "Which of these?", rivals);
  const fit = withWhen(top.way.cap, when, input.today)!;
  return decide(fit.cap, { ...top.way.set, ...fit.params }, when, input);
}

const close = (ranked: Candidate[], score: number, margin = MATCH_MARGIN) => ranked.filter((c) => c.score > 0 && c.score >= score - margin).map((c) => c.way.cap);
